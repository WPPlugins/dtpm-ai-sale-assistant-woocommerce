<?php
/**
 * Taeglicher Lagerstatus-Sync (siehe Auftrag): fuer alle Subkategorien mit
 * bestaetigter Kausalkette wird der aktuelle WooCommerce-Lagerstatus ihrer
 * zugeordneten Produkte ermittelt und per POST /content/availability an die
 * Kern-API gemeldet (admin/content.py, upsert ueber
 * unique(subcategory_id, sku) - siehe db/schema.sql). Grundlage fuer
 * match_product_embeddings() (db/schema.sql): schliesst nicht verfuegbare
 * Produkte direkt in der Datenbank aus der Vektorsuche aus.
 *
 * ZWEITER SCHRITT (Folgeauftrag, TEIL B - "verwaiste" statt nur
 * ausverkaufte Produkte): meldet zusaetzlich die aktuelle, VOLLSTAENDIGE
 * SKU-Liste je Subkategorie per POST /content/prune-orphaned
 * (admin/content.py) - dort werden product_embeddings-/
 * product_availability-Zeilen fuer SKUs geloescht, die NICHT (mehr) in
 * dieser Liste stehen, also DAUERHAFT aus WooCommerce entfernt wurden
 * (nicht nur "ausverkauft", das bleibt Aufgabe des ersten Schritts oben -
 * siehe ki_berater_prune_orphaned_products_for_subcategory()).
 *
 * Kapselungsregel (ARCHITECTURE.md Abschnitt 2): wc_get_product()/
 * is_in_stock() bleiben bewusst hier in der Integration Layer - die
 * Kern-API bekommt nur sku/available, kein WooCommerce-Wissen. Registrierung
 * (wp_schedule_event()) und Deregistrierung des Cron-Jobs passiert in
 * ki-berater.php bei Plugin-Aktivierung/-Deaktivierung, ruft aber die
 * Funktionen dieser Datei auf.
 *
 * Datenfluss analog zu admin/content-page.php (ki_berater_fetch_sample_products()
 * mit limit=-1 fuer vollstaendige Produktabdeckung) - hier zusaetzlich je
 * Produkt ein frischer wc_get_product()->is_in_stock()-Aufruf, da
 * ki_berater_fetch_sample_products() selbst keinen Lagerstatus liefert
 * (wird fuer die Kategorien-Analyse/Kausalketten-Kandidaten/Produktabdeckung
 * gebraucht, dort ist der Lagerstatus irrelevant). KEINE Preis-Meldung
 * hier oder anderswo per Cron (siehe Auftrag) - Preise werden weiterhin
 * ausschliesslich LIVE im finalize-Schritt der Kern-API aus WooCommerce
 * abgefragt, kein zweiter, potenziell veraltender Preis-Datenbestand.
 *
 * DRITTER SCHRITT (Folgeauftrag, KVP Mechanismus 1 "Automatischer
 * Abdeckungs-Check", siehe ARCHITECTURE.md "KVP - Kontinuierlicher
 * Verbesserungsprozess"): eigener WOECHENTLICHER Cron-Job (eigener
 * wp_schedule_event() mit dem hier neu registrierten 'weekly'-Intervall,
 * NICHT im taeglichen Hook mitgezaehlt - andere Zeitsteuerung verdient
 * einen eigenen WP-Cron-Hook statt eines selbstgebauten
 * "sind schon 7 Tage vergangen"-Zaehlers innerhalb des taeglichen Laufs).
 * Meldet je Subkategorie mit bestaetigter Kausalkette die vollstaendige,
 * aktuelle WooCommerce-Produktliste an POST /causal-chains/coverage-check
 * (admin/causal_chains.py) - die eigentliche Stichproben-Auswahl (Haelfte
 * neu seit der letzten Pruefung, Haelfte zufaellig aus dem uebrigen
 * Bestand) passiert dort SERVERSEITIG, nicht hier: PHP kennt weder
 * product_embeddings.updated_at noch den Zeitpunkt der letzten Pruefung
 * (Kapselungsregel) - siehe ki_berater_run_coverage_check_for_subcategory()
 * unten.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const KI_BERATER_AVAILABILITY_CRON_HOOK = 'ki_berater_sync_availability';
const KI_BERATER_COVERAGE_CHECK_CRON_HOOK = 'ki_berater_check_coverage';

/**
 * WordPress kennt von Haus aus nur 'hourly'/'twicedaily'/'daily' - ein
 * eigenes 'weekly'-Intervall muss ueber den cron_schedules-Filter ergaenzt
 * werden (Standard-WordPress-Muster fuer eigene Cron-Intervalle). Guard
 * gegen ein bereits von einem anderen Plugin registriertes 'weekly', um
 * dessen Definition nicht versehentlich zu ueberschreiben.
 */
function ki_berater_register_weekly_cron_schedule( $schedules ) {
	if ( ! isset( $schedules['weekly'] ) ) {
		$schedules['weekly'] = array(
			'interval' => 7 * DAY_IN_SECONDS,
			'display'  => __( 'Weekly', 'dtpm-ai-sale-assistant-woocommerce' ),
		);
	}
	return $schedules;
}
add_filter( 'cron_schedules', 'ki_berater_register_weekly_cron_schedule' );

/**
 * Bei Plugin-Aktivierung aufgerufen (siehe ki-berater.php,
 * ki_berater_activate()) - registriert den taeglichen Cron-Job, falls noch
 * nicht geschehen. wp_next_scheduled()-Check verhindert doppelte
 * Registrierung bei wiederholter Aktivierung (WordPress ruft den
 * Aktivierungs-Hook bei jeder (Re-)Aktivierung erneut auf).
 */
function ki_berater_schedule_availability_sync() {
	if ( ! wp_next_scheduled( KI_BERATER_AVAILABILITY_CRON_HOOK ) ) {
		wp_schedule_event( time(), 'daily', KI_BERATER_AVAILABILITY_CRON_HOOK );
	}
}

/**
 * Bei Plugin-Deaktivierung aufgerufen (siehe ki-berater.php,
 * ki_berater_deactivate()) - entfernt den Cron-Job wieder, sonst liefe er
 * auch nach der Deaktivierung des Plugins unveraendert weiter.
 */
function ki_berater_unschedule_availability_sync() {
	wp_clear_scheduled_hook( KI_BERATER_AVAILABILITY_CRON_HOOK );
}

/**
 * Bei Plugin-Aktivierung aufgerufen (siehe ki-berater.php,
 * ki_berater_activate()) - registriert den woechentlichen Abdeckungs-Check-
 * Cron-Job (siehe Docblock oben, DRITTER SCHRITT), falls noch nicht
 * geschehen. Gleiches wp_next_scheduled()-Guard-Prinzip wie
 * ki_berater_schedule_availability_sync() oben.
 */
function ki_berater_schedule_coverage_check() {
	if ( ! wp_next_scheduled( KI_BERATER_COVERAGE_CHECK_CRON_HOOK ) ) {
		wp_schedule_event( time(), 'weekly', KI_BERATER_COVERAGE_CHECK_CRON_HOOK );
	}
}

/**
 * Bei Plugin-Deaktivierung aufgerufen (siehe ki-berater.php,
 * ki_berater_deactivate()) - Gegenstueck zu ki_berater_schedule_coverage_check().
 */
function ki_berater_unschedule_coverage_check() {
	wp_clear_scheduled_hook( KI_BERATER_COVERAGE_CHECK_CRON_HOOK );
}

/**
 * Der eigentliche Cron-Callback (siehe ki-berater.php, add_action() auf
 * KI_BERATER_AVAILABILITY_CRON_HOOK). Ermittelt ALLE Subkategorien mit
 * bestaetigter Kausalkette per GET /causal-chains/overview (EIN
 * Sammelaufruf statt N einzelner GET /causal-chains/state - siehe
 * admin/causal_chains.py) und synchronisiert deren Lagerstatus einzeln.
 * Ein Fehlschlag bei EINER Subkategorie darf die uebrigen nicht verhindern
 * (siehe ki_berater_sync_availability_for_subcategory(), gibt nur still
 * zurueck statt zu werfen).
 */
function ki_berater_run_availability_sync() {
	// Folgeauftrag "AK-63, konkreter Fix": OHNE JEDE Netzwerkanfrage
	// abbrechen, falls lokal noch keine vollstaendig eingerichtete
	// Verbindung besteht (siehe ki-berater.php
	// ki_berater_hat_eingerichtete_verbindung()) - vorher wurde hier NUR
	// tenant_id geprueft, ein fehlendes api_secret loeste die Anfrage
	// trotzdem aus, sie scheiterte dann erst serverseitig mit 401.
	if ( ! ki_berater_hat_eingerichtete_verbindung() || ! function_exists( 'wc_get_product' ) ) {
		return;
	}
	$tenant_id = get_option( 'ki_berater_tenant_id' );

	$overview = ki_berater_fetch_causal_chain_overview_for_sync( $tenant_id );

	foreach ( $overview as $item ) {
		// Nur Subkategorien MIT bestaetigter Kausalkette (version gesetzt) -
		// ohne Kette gibt es ohnehin keine product_embeddings-Zeilen fuer
		// diese Subkategorie, ein Sync waere wirkungslos.
		if ( empty( $item['version'] ) || empty( $item['subcategory_id'] ) ) {
			continue;
		}

		ki_berater_sync_availability_for_subcategory( $item['subcategory_id'], $tenant_id );
	}
}

/**
 * GET /causal-chains/overview (admin/causal_chains.py) - liefert version je
 * Subkategorie des Mandanten, null fuer noch nicht bestaetigte. Leeres
 * Array bei jedem Fehler (Netzwerk, Nicht-200, kaputtes JSON) - ein
 * Cron-Lauf, der die Kern-API gerade nicht erreicht, soll den naechsten
 * taeglichen Lauf nicht verhindern, nur diesen einen leer ausfallen lassen.
 */
function ki_berater_fetch_causal_chain_overview_for_sync( $tenant_id ) {
	$response = wp_remote_get(
		trailingslashit( KI_BERATER_API_URL ) . 'causal-chains/overview?tenant_id=' . rawurlencode( $tenant_id ),
		array(
			// Folgeauftrag "Zugriffsschutz" TEIL A: GET /causal-chains/overview
			// nimmt tenant_id entgegen, braucht deshalb X-Tenant-Secret (siehe
			// ki_berater_auth_headers()).
			'headers' => ki_berater_auth_headers(),
			'timeout' => 20,
		)
	);

	if ( is_wp_error( $response ) || 200 !== wp_remote_retrieve_response_code( $response ) ) {
		return array();
	}

	$body = json_decode( wp_remote_retrieve_body( $response ), true );
	return is_array( $body ) ? $body : array();
}

/**
 * GET /subcategories/{id}/external-categories (admin/subcategories.py) -
 * gleiches Fehlerverhalten wie ki_berater_fetch_causal_chain_overview_for_sync()
 * oben (leeres Array statt Exception).
 *
 * Folgeauftrag "Zugriffsschutz fuer die verbleibenden Endpunkte": nimmt
 * jetzt tenant_id entgegen, braucht deshalb X-Tenant-Secret (siehe
 * ki_berater_auth_headers()).
 */
function ki_berater_fetch_external_categories_for_sync( $subcategory_id, $tenant_id ) {
	$response = wp_remote_get(
		trailingslashit( KI_BERATER_API_URL ) . 'subcategories/' . rawurlencode( $subcategory_id )
			. '/external-categories?tenant_id=' . rawurlencode( $tenant_id ),
		array(
			'headers' => ki_berater_auth_headers(),
			'timeout' => 20,
		)
	);

	if ( is_wp_error( $response ) || 200 !== wp_remote_retrieve_response_code( $response ) ) {
		return array();
	}

	$body = json_decode( wp_remote_retrieve_body( $response ), true );
	return is_array( $body ) ? $body : array();
}

/**
 * Ermittelt fuer EINE Subkategorie den WooCommerce-Lagerstatus aller
 * zugeordneten Produkte und meldet ihn per POST /content/availability,
 * meldet danach zusaetzlich die vollstaendige SKU-Liste per POST
 * /content/prune-orphaned (siehe ki_berater_prune_orphaned_products_for_subcategory()
 * unten - ZWEITER SCHRITT, Folgeauftrag TEIL B). Bricht bei jedem
 * Zwischenschritt still ab (return), statt eine Exception zu werfen - ein
 * Cron-Callback ohne eigenen Aufrufer/Fehlerkanal, ein Abbruch hier wuerde
 * nur den WordPress-Cron-Lauf insgesamt stoeren, ohne dass es jemand sieht.
 */
function ki_berater_sync_availability_for_subcategory( $subcategory_id, $tenant_id ) {
	$external_categories = ki_berater_fetch_external_categories_for_sync( $subcategory_id, $tenant_id );
	if ( empty( $external_categories ) ) {
		return;
	}

	$categories = array_map(
		function ( $category ) {
			return array( 'id' => $category['external_category_id'] );
		},
		$external_categories
	);

	// -1 = kein Limit, gleiche Begruendung wie
	// ki_berater_ajax_fetch_content_products() (admin/content-page.php):
	// vollstaendige Produktabdeckung, keine Stichprobe - der Lagerstatus
	// muss fuer ALLE Produkte gemeldet werden, nicht nur fuer einen Teil.
	$products_per_category = ki_berater_fetch_sample_products( $categories, -1 );

	// Ueber sku dedupliziert (ein Produkt kann mehreren externen Kategorien
	// gleichzeitig angehoeren - dann sind SKU UND vaterprodukt_id identisch,
	// die Zeile soll zusammenfallen). Dient AUCH als Grundlage fuer den
	// zweiten Schritt (existing_skus, siehe unten) - VOR dem
	// is_in_stock()-Filter, denn "ausverkauft" heisst nicht "existiert nicht
	// mehr".
	//
	// DT-43 (Entscheidung DT 24.10.2026): VORHER wurde hier nach
	// vaterprodukt_id dedupliziert - trugen zwei TATSAECHLICH
	// unterschiedliche Produkte (Katalogfehler, nicht dasselbe Produkt in
	// zwei Kategorien) zufaellig dieselbe vaterprodukt_id, verschmolz das
	// sie faelschlich zu einer Zeile, die andere SKU verschwand
	// stillschweigend aus BEIDEN Payloads unten. sku ist der eigentliche
	// Identitaetsschluessel fuer beide Payloads (siehe wp_list_pluck()
	// unten) - vaterprodukt_id bleibt nur die Grundlage fuer den
	// is_in_stock()-Aufruf selbst.
	$products_by_sku = array();
	foreach ( $products_per_category as $products ) {
		foreach ( $products as $product ) {
			$products_by_sku[ $product['sku'] ] = $product;
		}
	}

	// Cache je vaterprodukt_id (DT-43): mehrere SKUs koennen weiterhin
	// dieselbe vaterprodukt_id tragen (z. B. echte Varianten eines
	// Elternprodukts) - ohne diesen Cache wuerde wc_get_product() dafuer
	// mehrfach denselben Datensatz laden.
	$wc_products_by_vaterprodukt_id = array();
	$availability                  = array();
	foreach ( $products_by_sku as $product_data ) {
		$vaterprodukt_id = (int) $product_data['vaterprodukt_id'];
		if ( ! array_key_exists( $vaterprodukt_id, $wc_products_by_vaterprodukt_id ) ) {
			$wc_products_by_vaterprodukt_id[ $vaterprodukt_id ] = wc_get_product( $vaterprodukt_id );
		}
		$wc_product = $wc_products_by_vaterprodukt_id[ $vaterprodukt_id ];
		if ( ! $wc_product ) {
			continue;
		}

		$availability[] = array(
			'sku'       => $product_data['sku'],
			'available' => $wc_product->is_in_stock(),
		);
	}

	if ( ! empty( $availability ) ) {
		wp_remote_post(
			trailingslashit( KI_BERATER_API_URL ) . 'content/availability',
			array(
				// Folgeauftrag "Zugriffsschutz" TEIL A: POST /content/availability
				// nimmt tenant_id entgegen, braucht deshalb X-Tenant-Secret.
				'headers' => array_merge(
					array( 'Content-Type' => 'application/json' ),
					ki_berater_auth_headers()
				),
				'body'    => wp_json_encode(
					array(
						'tenant_id'      => $tenant_id,
						'subcategory_id' => $subcategory_id,
						'products'       => $availability,
					)
				),
				'timeout' => 20,
			)
		);
	}

	// Zweiter Schritt (Folgeauftrag TEIL B) - bewusst NICHT durch das
	// "if (empty($availability))" oben blockiert: existing_skus baut
	// direkt auf $products_by_sku auf (der rohen, vollstaendigen
	// Fetch-Liste), nicht auf $availability (die zusaetzlich vom Erfolg
	// jedes einzelnen wc_get_product()-Aufrufs abhaengt) - ein anderer,
	// unabhaengiger Grund fuer eine leere $availability soll den
	// Verwaisungs-Abgleich nicht verhindern.
	$existing_skus = wp_list_pluck( $products_by_sku, 'sku' );
	ki_berater_prune_orphaned_products_for_subcategory( $subcategory_id, $tenant_id, $existing_skus );
}

/**
 * Zweiter Schritt des taeglichen Cron-Laufs (Folgeauftrag, TEIL B -
 * "verwaiste" statt nur ausverkaufte Produkte, siehe Docblock oben):
 * meldet existing_skus (die aktuelle, VOLLSTAENDIGE SKU-Liste dieser
 * Subkategorie aus WooCommerce, VOR dem is_in_stock()-Filter des
 * Aufrufers) per POST /content/prune-orphaned (admin/content.py) - dort
 * werden product_embeddings-/product_availability-Zeilen fuer SKUs
 * geloescht, die NICHT (mehr) in dieser Liste stehen (dauerhaft aus dem
 * Sortiment genommen, nicht nur "ausverkauft").
 *
 * Sicherheitsguard hier UND serverseitig (siehe admin/content.py,
 * prune_orphaned_content()): eine leere existing_skus-Liste wird gar
 * nicht erst gemeldet - ein leerer/fehlgeschlagener Fetch soll nicht
 * versehentlich als "alle Produkte dieser Subkategorie sind verwaist"
 * missverstanden werden.
 */
function ki_berater_prune_orphaned_products_for_subcategory( $subcategory_id, $tenant_id, $existing_skus ) {
	if ( empty( $existing_skus ) ) {
		return;
	}

	wp_remote_post(
		trailingslashit( KI_BERATER_API_URL ) . 'content/prune-orphaned',
		array(
			// Folgeauftrag "Zugriffsschutz" TEIL A: POST /content/prune-orphaned
			// nimmt tenant_id entgegen, braucht deshalb X-Tenant-Secret.
			'headers' => array_merge(
				array( 'Content-Type' => 'application/json' ),
				ki_berater_auth_headers()
			),
			'body'    => wp_json_encode(
				array(
					'tenant_id'      => $tenant_id,
					'subcategory_id' => $subcategory_id,
					'existing_skus'  => array_values( $existing_skus ),
				)
			),
			'timeout' => 20,
		)
	);
}

/**
 * Der woechentliche Cron-Callback (siehe Docblock oben, DRITTER SCHRITT UND
 * ki-berater.php, add_action() auf KI_BERATER_COVERAGE_CHECK_CRON_HOOK).
 * Gleiches Grundgeruest wie ki_berater_run_availability_sync() oben (EIN
 * Sammelaufruf GET /causal-chains/overview, nur Subkategorien MIT
 * bestaetigter Kausalkette, ein Fehlschlag bei EINER Subkategorie darf die
 * uebrigen nicht verhindern).
 */
function ki_berater_run_coverage_check() {
	// Folgeauftrag "AK-63, konkreter Fix": siehe
	// ki_berater_run_availability_sync() oben fuer die volle Begruendung.
	if ( ! ki_berater_hat_eingerichtete_verbindung() || ! function_exists( 'wc_get_products' ) ) {
		return;
	}
	$tenant_id = get_option( 'ki_berater_tenant_id' );

	$overview = ki_berater_fetch_causal_chain_overview_for_sync( $tenant_id );

	foreach ( $overview as $item ) {
		if ( empty( $item['version'] ) || empty( $item['subcategory_id'] ) ) {
			continue;
		}

		ki_berater_run_coverage_check_for_subcategory( $item['subcategory_id'], $tenant_id );
	}
}

/**
 * Ermittelt fuer EINE Subkategorie die vollstaendige, aktuelle WooCommerce-
 * Produktliste (gleiches Muster wie ki_berater_sync_availability_for_subcategory()
 * oben - ueber sku dedupliziert, -1 = kein Limit) und meldet sie
 * per POST /causal-chains/coverage-check (admin/causal_chains.py). Die
 * eigentliche Stichproben-Auswahl (Haelfte neu seit der letzten Pruefung,
 * Haelfte zufaellig aus dem uebrigen Bestand, insgesamt 15-20 Produkte)
 * passiert DORT, nicht hier - siehe Docblock oben fuer die Begruendung
 * (Kapselungsregel). Bricht bei fehlenden externen Kategorien/Produkten
 * still ab, gleiches Prinzip wie ki_berater_sync_availability_for_subcategory().
 *
 * Folgeauftrag "Zugriffsschutz-Luecke GET /causal-chains/state auf alle
 * verbleibenden subcategory_id-Endpunkte uebertragen": POST
 * /causal-chains/coverage-check nimmt jetzt tenant_id entgegen, braucht
 * deshalb X-Tenant-Secret (siehe ki_berater_auth_headers()) - gleiches
 * Muster wie POST /content/availability/prune-orphaned oben.
 */
function ki_berater_run_coverage_check_for_subcategory( $subcategory_id, $tenant_id ) {
	$external_categories = ki_berater_fetch_external_categories_for_sync( $subcategory_id, $tenant_id );
	if ( empty( $external_categories ) ) {
		return;
	}

	$categories = array_map(
		function ( $category ) {
			return array( 'id' => $category['external_category_id'] );
		},
		$external_categories
	);

	$products_per_category = ki_berater_fetch_sample_products( $categories, -1 );

	// DT-43: ueber sku dedupliziert, nicht ueber vaterprodukt_id - siehe
	// Begruendung in ki_berater_sync_availability_for_subcategory() oben.
	$products_by_sku = array();
	foreach ( $products_per_category as $products ) {
		foreach ( $products as $product ) {
			$products_by_sku[ $product['sku'] ] = $product;
		}
	}

	if ( empty( $products_by_sku ) ) {
		return;
	}

	wp_remote_post(
		trailingslashit( KI_BERATER_API_URL ) . 'causal-chains/coverage-check',
		array(
			'headers' => array_merge(
				array( 'Content-Type' => 'application/json' ),
				ki_berater_auth_headers()
			),
			'body'    => wp_json_encode(
				array(
					'subcategory_id'  => $subcategory_id,
					'tenant_id'       => $tenant_id,
					'sample_products' => array_values( $products_by_sku ),
					// Folgeauftrag "Sprachweitergabe an admin-seitige Claude-
					// Aufrufe": get_bloginfo('language') statt get_locale() -
					// dieser Cron-Callback laeuft ohne eingeloggten Benutzer,
					// get_locale() wuerde hier ohnehin auf die Website-Sprache
					// zurueckfallen, get_bloginfo('language') ist aber das an
					// allen anderen Stellen dieses Folgeauftrags einheitlich
					// genutzte Feld (siehe admin/causal-chain-page.php).
					'sprache'         => get_bloginfo( 'language' ),
				)
			),
			// Laenger als die uebrigen Timeouts in dieser Datei (20s) - dieser
			// Aufruf loest serverseitig einen echten Claude-Aufruf aus
			// (check_coverage()), kein reiner Datenbankzugriff.
			'timeout' => 60,
		)
	);
}
