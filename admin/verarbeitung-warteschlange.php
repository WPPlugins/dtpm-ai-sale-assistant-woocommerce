<?php
/**
 * Warteschlange fuer die kategorieuebergreifende Produktverarbeitung
 * (Entscheidung DT im Chat 30.11.2026: "Warteschlange per WP-Cron").
 *
 * Ein Klick auf der Produktabdeckung-Seite merkt ALLE Subkategorien mit
 * bestaetigter Kausalkette vor. Dieser Cron (alle 5 Minuten, nur solange
 * die Warteschlange nicht leer ist) verarbeitet sie NACHEINANDER - immer
 * hoechstens eine aktive Subkategorie, damit nie mehrere Hintergrund-
 * verarbeitungen in der Kern-API gleichzeitig laufen. Der Tab darf
 * geschlossen werden.
 *
 * Ablauf je Lauf (ki_berater_run_verarbeitung_warteschlange()):
 * - Fuer die aktive Subkategorie die noch nicht verarbeiteten Produkte
 *   ermitteln - gleiche Grundlage wie der stuendliche Fortsetzungs-Check
 *   (admin/content-processing-resume.php), dessen Hilfsfunktionen hier
 *   wiederverwendet werden.
 * - Nichts mehr offen (oder nur noch, was die Kern-API wegen der Free-
 *   Tarif-Grenze zurueckgestellt hat - deferred_count, holt die Kern-API
 *   selbst nach): erledigt, naechste Subkategorie.
 * - Noch nicht gestartet: POST /content/process-subcategory mit den offenen
 *   Produkten, danach warten.
 * - Gestartet, aber seit KI_BERATER_WARTESCHLANGE_STILLSTAND_SEKUNDEN ohne
 *   Fortschritt (Neustart der Kern-API): einmal neu anstossen; beim
 *   zweiten Stillstand ueberspringen.
 * - Subkategorien mit Variationsprodukten, deren Varianten-Attribute noch
 *   nicht bestaetigt sind, werden uebersprungen - genau wie die Seite selbst
 *   verlangt die Verarbeitung vorher diese Bestaetigung (Varianten-Gate in
 *   js/content.js).
 *
 * Gespeichert wird NUR in einer WordPress-Option (Subkategorie-IDs, Namen,
 * Zaehler) - keine Produktdaten.
 *
 * @package DTPM_AI_Sale_Assistant
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const KI_BERATER_WARTESCHLANGE_CRON_HOOK          = 'ki_berater_verarbeitung_warteschlange';
const KI_BERATER_WARTESCHLANGE_OPTION             = 'ki_berater_verarbeitung_warteschlange';
const KI_BERATER_WARTESCHLANGE_INTERVALL          = 'ki_berater_fuenf_minuten';
const KI_BERATER_WARTESCHLANGE_SPERRE             = 'ki_berater_warteschlange_sperre';
const KI_BERATER_WARTESCHLANGE_STILLSTAND_SEKUNDEN = 1800;

add_filter( 'cron_schedules', 'ki_berater_warteschlange_cron_intervall' );
add_action( KI_BERATER_WARTESCHLANGE_CRON_HOOK, 'ki_berater_run_verarbeitung_warteschlange' );
add_action( 'wp_ajax_ki_berater_warteschlange_starten', 'ki_berater_ajax_warteschlange_starten' );
add_action( 'wp_ajax_ki_berater_warteschlange_stand', 'ki_berater_ajax_warteschlange_stand' );
add_action( 'wp_ajax_ki_berater_warteschlange_abbrechen', 'ki_berater_ajax_warteschlange_abbrechen' );

/**
 * Eigenes 5-Minuten-Intervall - WordPress bringt kuerzer als stuendlich
 * nichts mit.
 *
 * @param array $schedules Bestehende Intervalle.
 * @return array
 */
function ki_berater_warteschlange_cron_intervall( $schedules ) {
	$schedules[ KI_BERATER_WARTESCHLANGE_INTERVALL ] = array(
		'interval' => 5 * MINUTE_IN_SECONDS,
		'display'  => __( 'Every 5 minutes (AI Sale Assistant processing queue)', 'dtpm-ai-sale-assistant-woocommerce' ),
	);
	return $schedules;
}

/**
 * Leerer Ausgangszustand der Warteschlange.
 *
 * @return array
 */
function ki_berater_warteschlange_leer() {
	return array(
		'offen'         => array(),
		'aktiv'         => null,
		'erledigt'      => 0,
		'uebersprungen' => array(),
		'gesamt'        => 0,
	);
}

/**
 * @return array
 */
function ki_berater_warteschlange_lesen() {
	$stand = get_option( KI_BERATER_WARTESCHLANGE_OPTION );
	return is_array( $stand ) ? array_merge( ki_berater_warteschlange_leer(), $stand ) : ki_berater_warteschlange_leer();
}

/**
 * @param array $stand Neuer Stand.
 */
function ki_berater_warteschlange_schreiben( $stand ) {
	update_option( KI_BERATER_WARTESCHLANGE_OPTION, $stand, false );
}

/**
 * Laeuft die Warteschlange (offene oder aktive Subkategorie)?
 *
 * @param array $stand Stand.
 * @return bool
 */
function ki_berater_warteschlange_laeuft( $stand ) {
	return ! empty( $stand['aktiv'] ) || ! empty( $stand['offen'] );
}

/**
 * Subkategorie-ID der gerade aktiven Verarbeitung - der stuendliche
 * Fortsetzungs-Check ueberspringt sie, damit dieselben Produkte nicht
 * doppelt angestossen werden.
 *
 * @return string|null
 */
function ki_berater_warteschlange_aktive_subkategorie() {
	$stand = ki_berater_warteschlange_lesen();
	return empty( $stand['aktiv']['subcategory_id'] ) ? null : $stand['aktiv']['subcategory_id'];
}

/**
 * Setzt die Warteschlange aus der Content-Uebersicht der Kern-API neu auf:
 * alle Subkategorien mit bestaetigter Kausalkette (nur diese liefert GET
 * /content/overview). Ob dort noch etwas zu tun ist, entscheidet erst der
 * Cron je Subkategorie - fertige werden dabei sofort als erledigt gezaehlt.
 *
 * @param string $tenant_id Mandant.
 * @return array|WP_Error Neuer Stand.
 */
function ki_berater_warteschlange_aufsetzen( $tenant_id ) {
	$overview = ki_berater_fetch_content_overview_for_resume( $tenant_id );
	$offen    = array();
	foreach ( $overview as $item ) {
		if ( empty( $item['subcategory_id'] ) ) {
			continue;
		}
		$offen[] = array(
			'subcategory_id' => (string) $item['subcategory_id'],
			'name'           => isset( $item['subcategory_name'] ) ? (string) $item['subcategory_name'] : '',
		);
	}
	if ( empty( $offen ) ) {
		return new WP_Error( 'leer', __( 'There are no subcategories with an approved causal chain yet.', 'dtpm-ai-sale-assistant-woocommerce' ) );
	}

	$stand           = ki_berater_warteschlange_leer();
	$stand['offen']  = $offen;
	$stand['gesamt'] = count( $offen );
	ki_berater_warteschlange_schreiben( $stand );

	if ( ! wp_next_scheduled( KI_BERATER_WARTESCHLANGE_CRON_HOOK ) ) {
		wp_schedule_event( time(), KI_BERATER_WARTESCHLANGE_INTERVALL, KI_BERATER_WARTESCHLANGE_CRON_HOOK );
	}
	return $stand;
}

/**
 * Bestaetigte Varianten-Attribute (Kern-API) gegen die tatsaechlich
 * vorkommenden Variationsattribute (WooCommerce) - true, wenn die
 * Verarbeitung laut Varianten-Gate erlaubt ist.
 *
 * @param string $subcategory_id      Subkategorie.
 * @param string $tenant_id           Mandant.
 * @param array  $external_categories Zugeordnete WooCommerce-Kategorien.
 * @return bool
 */
function ki_berater_warteschlange_varianten_bestaetigt( $subcategory_id, $tenant_id, $external_categories ) {
	$kategorien = array_map(
		function ( $category ) {
			return array( 'id' => $category['external_category_id'] );
		},
		$external_categories
	);
	$samples = ki_berater_fetch_variation_attribute_samples( $kategorien );
	if ( empty( $samples ) ) {
		return true;
	}

	$response = wp_remote_get(
		trailingslashit( KI_BERATER_API_URL ) . 'variation-attributes?subcategory_id=' . rawurlencode( $subcategory_id )
			. '&tenant_id=' . rawurlencode( $tenant_id ),
		array(
			'headers' => ki_berater_auth_headers(),
			'timeout' => 20,
		)
	);
	if ( is_wp_error( $response ) || 200 !== wp_remote_retrieve_response_code( $response ) ) {
		return false;
	}
	$body       = json_decode( wp_remote_retrieve_body( $response ), true );
	$bestaetigt = array();
	foreach ( is_array( $body ) ? $body : array() as $entry ) {
		if ( ! empty( $entry['bestaetigt'] ) && isset( $entry['attribut'] ) ) {
			$bestaetigt[ $entry['attribut'] ] = true;
		}
	}
	foreach ( $samples as $sample ) {
		if ( empty( $bestaetigt[ $sample['attribut'] ] ) ) {
			return false;
		}
	}
	return true;
}

/**
 * Noch nicht verarbeitete Produkte einer Subkategorie.
 *
 * @param string $subcategory_id Subkategorie.
 * @param string $tenant_id      Mandant.
 * @return array|WP_Error array( 'offen' => Produkte, 'zurueckgestellt' => int ) oder Fehler
 *                        ('gate' = Varianten-Attribute unbestaetigt, 'abruf' = Abruf fehlgeschlagen,
 *                        'keine_kategorien' = keine WooCommerce-Kategorie zugeordnet).
 */
function ki_berater_warteschlange_offene_produkte( $subcategory_id, $tenant_id ) {
	$external_categories = ki_berater_fetch_external_categories_for_resume( $subcategory_id, $tenant_id );
	if ( empty( $external_categories ) ) {
		return new WP_Error( 'keine_kategorien' );
	}
	if ( ! ki_berater_warteschlange_varianten_bestaetigt( $subcategory_id, $tenant_id, $external_categories ) ) {
		return new WP_Error( 'gate' );
	}

	$relevant_attributes = ki_berater_fetch_relevant_attribute_names_for_resume( $subcategory_id, $tenant_id );
	$products_by_sku     = array();
	foreach ( $external_categories as $external_category ) {
		foreach ( ki_berater_fetch_content_products_for_category( $external_category['external_category_id'], $relevant_attributes ) as $product ) {
			$products_by_sku[ $product['sku'] ] = $product;
		}
	}

	$state = ki_berater_fetch_content_state_for_resume( $subcategory_id, $tenant_id );
	if ( null === $state ) {
		return new WP_Error( 'abruf' );
	}
	$verarbeitet = array_flip( wp_list_pluck( isset( $state['produkte'] ) ? $state['produkte'] : array(), 'sku' ) );

	$offen = array();
	foreach ( $products_by_sku as $product ) {
		if ( ! isset( $verarbeitet[ $product['sku'] ] ) ) {
			$offen[] = $product;
		}
	}
	return array(
		'offen'           => $offen,
		'zurueckgestellt' => isset( $state['deferred_count'] ) ? (int) $state['deferred_count'] : 0,
	);
}

/**
 * Stoesst die Verarbeitung der offenen Produkte an (antwortet sofort, die
 * Kern-API verarbeitet im Hintergrund).
 *
 * @param string $subcategory_id Subkategorie.
 * @param string $tenant_id      Mandant.
 * @param array  $offen          Offene Produkte.
 * @return bool Angenommen?
 */
function ki_berater_warteschlange_verarbeitung_anstossen( $subcategory_id, $tenant_id, $offen ) {
	$response = wp_remote_post(
		trailingslashit( KI_BERATER_API_URL ) . 'content/process-subcategory',
		array(
			'headers' => array_merge( array( 'Content-Type' => 'application/json' ), ki_berater_auth_headers() ),
			'body'    => wp_json_encode(
				array(
					'subcategory_id'         => $subcategory_id,
					'tenant_id'              => $tenant_id,
					'products'               => array_values( $offen ),
					'vollstaendiger_katalog' => false,
				)
			),
			'timeout' => 20,
		)
	);
	if ( is_wp_error( $response ) ) {
		return false;
	}
	$code = (int) wp_remote_retrieve_response_code( $response );
	return $code >= 200 && $code < 300;
}

/**
 * Reiner Kern eines Cron-Laufs (ohne WordPress-Zugriff, direkt testbar):
 * schaltet die Warteschlange so weit weiter, bis eine Subkategorie
 * tatsaechlich angestossen wurde oder auf Fortschritt gewartet wird -
 * erledigte und uebersprungene werden im selben Lauf weitergeschaltet.
 *
 * @param array    $stand           Aktueller Stand (ki_berater_warteschlange_lesen()).
 * @param callable $offene_produkte fn( subcategory_id ) => array( 'offen', 'zurueckgestellt' ) | WP_Error.
 * @param callable $anstossen       fn( subcategory_id, offen ) => bool (angenommen?).
 * @param int      $jetzt           Zeitstempel.
 * @return array Neuer Stand.
 */
function ki_berater_warteschlange_weiterschalten( $stand, $offene_produkte, $anstossen, $jetzt ) {
	// Hoechstens so viele Schritte wie Eintraege + 1 (Schutz vor Endlosschleifen).
	$schritte = count( $stand['offen'] ) + 1;
	while ( $schritte-- > 0 ) {
		if ( empty( $stand['aktiv'] ) ) {
			if ( empty( $stand['offen'] ) ) {
				break;
			}
			$naechste        = array_shift( $stand['offen'] );
			$stand['aktiv']  = array_merge(
				$naechste,
				array(
					'gestartet_am'     => 0,
					'letzter_stand'    => null,
					'letzte_aenderung' => 0,
					'neustarts'        => 0,
					'fehlversuche'     => 0,
				)
			);
		}

		$aktiv    = $stand['aktiv'];
		$ergebnis = call_user_func( $offene_produkte, $aktiv['subcategory_id'] );

		if ( is_wp_error( $ergebnis ) ) {
			if ( 'abruf' === $ergebnis->get_error_code() && $aktiv['fehlversuche'] < 2 ) {
				// Voruebergehender Fehler: im naechsten Lauf erneut versuchen.
				++$stand['aktiv']['fehlversuche'];
				break;
			}
			$stand['uebersprungen'][] = array(
				'name'  => $aktiv['name'],
				'grund' => $ergebnis->get_error_code(),
			);
			$stand['aktiv'] = null;
			continue;
		}

		$anzahl_offen = count( $ergebnis['offen'] );
		if ( $anzahl_offen <= $ergebnis['zurueckgestellt'] ) {
			// Fertig - Rest (falls vorhanden) holt die Kern-API selbst nach.
			++$stand['erledigt'];
			$stand['aktiv'] = null;
			continue;
		}

		if ( empty( $aktiv['gestartet_am'] ) ) {
			if ( call_user_func( $anstossen, $aktiv['subcategory_id'], $ergebnis['offen'] ) ) {
				$stand['aktiv']['gestartet_am']     = $jetzt;
				$stand['aktiv']['letzter_stand']    = $anzahl_offen;
				$stand['aktiv']['letzte_aenderung'] = $jetzt;
			} else {
				++$stand['aktiv']['fehlversuche'];
				if ( $stand['aktiv']['fehlversuche'] > 2 ) {
					$stand['uebersprungen'][] = array(
						'name'  => $aktiv['name'],
						'grund' => 'abruf',
					);
					$stand['aktiv'] = null;
					continue;
				}
			}
			break;
		}

		if ( null === $aktiv['letzter_stand'] || $anzahl_offen < $aktiv['letzter_stand'] ) {
			$stand['aktiv']['letzter_stand']    = $anzahl_offen;
			$stand['aktiv']['letzte_aenderung'] = $jetzt;
			break;
		}

		if ( $jetzt - (int) $aktiv['letzte_aenderung'] < KI_BERATER_WARTESCHLANGE_STILLSTAND_SEKUNDEN ) {
			break;
		}

		// Stillstand: einmal neu anstossen, beim zweiten Mal ueberspringen.
		if ( $aktiv['neustarts'] >= 1 ) {
			$stand['uebersprungen'][] = array(
				'name'  => $aktiv['name'],
				'grund' => 'stillstand',
			);
			$stand['aktiv'] = null;
			continue;
		}
		call_user_func( $anstossen, $aktiv['subcategory_id'], $ergebnis['offen'] );
		++$stand['aktiv']['neustarts'];
		$stand['aktiv']['letzte_aenderung'] = $jetzt;
		break;
	}

	return $stand;
}

/**
 * Ein Cron-Lauf (siehe Datei-Docblock).
 */
function ki_berater_run_verarbeitung_warteschlange() {
	$stand = ki_berater_warteschlange_lesen();
	if ( ! ki_berater_warteschlange_laeuft( $stand ) ) {
		wp_clear_scheduled_hook( KI_BERATER_WARTESCHLANGE_CRON_HOOK );
		return;
	}
	if ( ! ki_berater_hat_eingerichtete_verbindung() || ! function_exists( 'wc_get_product' ) ) {
		return;
	}
	// Zwei sich ueberlappende Laeufe (langsamer Shop, WP-Cron per Seitenaufruf)
	// duerfen dieselbe Subkategorie nicht doppelt anstossen.
	if ( get_transient( KI_BERATER_WARTESCHLANGE_SPERRE ) ) {
		return;
	}
	set_transient( KI_BERATER_WARTESCHLANGE_SPERRE, 1, 4 * MINUTE_IN_SECONDS );

	$tenant_id = get_option( 'ki_berater_tenant_id' );
	$stand     = ki_berater_warteschlange_weiterschalten(
		$stand,
		function ( $subcategory_id ) use ( $tenant_id ) {
			return ki_berater_warteschlange_offene_produkte( $subcategory_id, $tenant_id );
		},
		function ( $subcategory_id, $offen ) use ( $tenant_id ) {
			return ki_berater_warteschlange_verarbeitung_anstossen( $subcategory_id, $tenant_id, $offen );
		},
		time()
	);

	ki_berater_warteschlange_schreiben( $stand );
	delete_transient( KI_BERATER_WARTESCHLANGE_SPERRE );
	if ( ! ki_berater_warteschlange_laeuft( $stand ) ) {
		wp_clear_scheduled_hook( KI_BERATER_WARTESCHLANGE_CRON_HOOK );
	}
}

/**
 * Stand fuer die Anzeige auf der Produktabdeckung-Seite.
 *
 * @param array $stand Stand.
 * @return array
 */
function ki_berater_warteschlange_fuer_anzeige( $stand ) {
	return array(
		'laeuft'        => ki_berater_warteschlange_laeuft( $stand ),
		'gesamt'        => (int) $stand['gesamt'],
		'erledigt'      => (int) $stand['erledigt'],
		'offen'         => count( $stand['offen'] ),
		'aktiv'         => empty( $stand['aktiv'] ) ? null : $stand['aktiv']['name'],
		'uebersprungen' => array_values( $stand['uebersprungen'] ),
	);
}

/**
 * Gemeinsame Berechtigungs- und Nonce-Pruefung der drei AJAX-Aktionen.
 */
function ki_berater_warteschlange_ajax_pruefen() {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_send_json_error( array( 'message' => __( 'You do not have permission to do this.', 'dtpm-ai-sale-assistant-woocommerce' ) ), 403 );
	}
	check_ajax_referer( 'ki_berater_verarbeitung_warteschlange', 'nonce' );
}

function ki_berater_ajax_warteschlange_starten() {
	ki_berater_warteschlange_ajax_pruefen();

	if ( ki_berater_warteschlange_laeuft( ki_berater_warteschlange_lesen() ) ) {
		wp_send_json_error( array( 'message' => __( 'The processing queue is already running.', 'dtpm-ai-sale-assistant-woocommerce' ) ), 409 );
	}

	$stand = ki_berater_warteschlange_aufsetzen( get_option( 'ki_berater_tenant_id' ) );
	if ( is_wp_error( $stand ) ) {
		wp_send_json_error( array( 'message' => $stand->get_error_message() ), 400 );
	}

	// Ersten Lauf sofort einplanen, statt bis zu 5 Minuten zu warten.
	wp_schedule_single_event( time(), KI_BERATER_WARTESCHLANGE_CRON_HOOK );
	spawn_cron();

	wp_send_json_success( ki_berater_warteschlange_fuer_anzeige( $stand ) );
}

function ki_berater_ajax_warteschlange_stand() {
	ki_berater_warteschlange_ajax_pruefen();
	wp_send_json_success( ki_berater_warteschlange_fuer_anzeige( ki_berater_warteschlange_lesen() ) );
}

/**
 * Bricht die Warteschlange ab. Eine bereits angestossene Verarbeitung
 * laeuft in der Kern-API zu Ende; es wird nur nichts Neues mehr gestartet.
 */
function ki_berater_ajax_warteschlange_abbrechen() {
	ki_berater_warteschlange_ajax_pruefen();
	ki_berater_warteschlange_schreiben( ki_berater_warteschlange_leer() );
	wp_clear_scheduled_hook( KI_BERATER_WARTESCHLANGE_CRON_HOOK );
	wp_send_json_success( ki_berater_warteschlange_fuer_anzeige( ki_berater_warteschlange_leer() ) );
}

/**
 * Bei Plugin-Deaktivierung den Cron entfernen (die Option bleibt, damit
 * eine Reaktivierung den Stand anzeigen kann; sie startet nichts von selbst).
 */
function ki_berater_unschedule_verarbeitung_warteschlange() {
	wp_clear_scheduled_hook( KI_BERATER_WARTESCHLANGE_CRON_HOOK );
}
