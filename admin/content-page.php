<?php
/**
 * Produktabdeckung-Seite (wp-admin-UI fuer die Embedding-Grundlage).
 * Eigene Seite statt Erweiterung der Kausalketten-Seite - gleiche
 * Begruendung wie bei der Kausalketten-Seite gegenueber der
 * Kategorien-Analyse: jeder Baustein bleibt fuer sich uebersichtlich, statt
 * eine Seite mit zwei eigenstaendigen Ablaeufen zu ueberladen.
 *
 * Anders als bei causal-chain-page.php werden hier ALLE Produkte der
 * zugeordneten externen Kategorien geladen (limit=-1 bei wc_get_products,
 * siehe ki_berater_fetch_content_products_for_category() unten), nicht nur
 * eine begrenzte Kandidaten-Auswahl - Ziel ist hier vollstaendige
 * Produktabdeckung fuer die Embedding-Grundlage, kein Kausalketten-Entwurf
 * anhand weniger Beispiele.
 *
 * Liefert NUR den Karteninhalt (ohne die aeussere wrap/h1-Seitenhuelle) -
 * wird von admin/dashboard-page.php als EIN Tab-Panel eingebunden.
 *
 * Design-System (1:1-Klassenketten aus dtpm-ai-sale-assistant-woocommerce/design-reference/
 * components/ui/card.tsx, button.tsx) fuer die statische PHP-Huelle -
 * js/content.js baut hier (anders als causal-chain.js/
 * category-analysis.js) grundsaetzlich KEINE komplexen Karten/Tabellen per
 * document.createElement(), sondern setzt nur textContent/style.display auf
 * bereits bestehenden Elementen. Der v0-Mockup zeigt fuer diesen Tab einen
 * echten Progress-Balken (components/ui/progress.tsx) mit numerischem
 * Prozentwert - das haette eine neue, laufend zu aktualisierende
 * Breiten-Berechnung in js/content.js gebraucht (keine reine Klassen-/
 * Style-Anpassung mehr), hier deshalb bewusst NICHT
 * uebernommen: #ki-berater-content-progress bleibt der bestehende Text
 * "X von Y Produkten verarbeitet", nur typografisch gestylt.
 *
 * Die Varianten-Attribut-Klassifizierung durchbricht das oben beschriebene
 * "keine createElement()-Tabellen"-Muster EINMAL bewusst: das Klassifizierungs-GATE (#ki-berater-content-
 * variation-gate) rendert eine dynamische Zeilenliste (Attribut +
 * Beispielwerte + zwei benannte Zustaende als Radiobuttons - "eigenstaendige
 * Variante" vs. "nur Bestelloption"), deren Zeilenzahl von den tatsaechlich
 * vorkommenden Variationsattributen abhaengt - dafuer reicht kein
 * statisches, nur ein-/ausblendbares Markup mehr, siehe js/content.js,
 * renderVariationGate()/renderVariationGateRow().
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

add_action( 'wp_ajax_ki_berater_fetch_content_products', 'ki_berater_ajax_fetch_content_products' );

/**
 * ALLE Produkte (kein Limit, kein Round-Robin-Kappen wie bei
 * ki_berater_ajax_fetch_causal_chain_sample_products() in
 * causal-chain-page.php) der externen Kategorien EINER Subkategorie - Ziel
 * ist vollstaendige Produktabdeckung fuer die Embedding-Grundlage, nicht
 * eine repraesentative Stichprobe.
 *
 * Anders als ki_berater_fetch_sample_products() aus
 * category-analysis-page.php (immer nur EINE Zeile je Vaterprodukt) wird
 * hier PRO Vaterprodukt entschieden,
 * ob es als EINE Zeile (Vaterprodukt) oder als MEHRERE Zeilen (eine je
 * distinkter Kombination der RELEVANTEN unterscheidenden Attributwerte,
 * repraesentiert durch je eine Variation - siehe
 * ki_berater_expand_variable_product_for_content()) in die
 * Embedding-Grundlage eingeht. Massgeblich ist
 * relevant_attributes: die vom Haendler BESTAETIGTEN (siehe
 * admin/variation_attributes.py, POST /variation-attributes/confirm)
 * relevanten Variationsattribut-Namen dieser Subkategorie - js/content.js
 * ermittelt diese Liste VOR diesem Aufruf direkt gegen die Kern-API (GET
 * /variation-attributes) und reicht sie hier durch, GENAU wie bei den
 * uebrigen Kern-API-Antworten, die js/content.js an anderer Stelle bereits
 * direkt selbst abruft (fetchCausalChainState() usw.) - nicht ueber PHP, das
 * die Kern-API an keiner anderen Stelle in diesem Plugin aufruft (Ausnahme:
 * der serverseitige Cron in availability-sync.php, der keinen Browser hat).
 *
 * Deduplizierung ueber sku statt vaterprodukt_id (ein Produkt, das mehreren
 * zugeordneten Kategorien gleichzeitig angehoert, taucht in der
 * WooCommerce-Antwort entsprechend mehrfach auf) - mit Varianten-Zeilen
 * waeren mehrere echte, unterschiedliche SKUs desselben Vaterprodukts sonst
 * faelschlich als "Duplikat" zusammengefallen.
 */
function ki_berater_ajax_fetch_content_products() {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_send_json_error( array( 'message' => __( 'You do not have permission to do this.', 'dtpm-ai-sale-assistant-woocommerce' ) ), 403 );
	}

	check_ajax_referer( 'ki_berater_fetch_content_products', 'nonce' );

	// sanitize_text_field()
	// (per array_map()) UND wp_unslash() in DERSELBEN Anweisung wie der
	// $_GET-Zugriff selbst - der Plugin-Check-Sniff erkennt eine Bereinigung
	// erst dann, wenn sie direkt um den Superglobal-Zugriff herum liegt, nicht
	// erst in einer nachfolgenden Zeile (gleiches Muster wie beim Einzelwert-
	// Fall (api_secret) in admin/settings-page.php, hier array-faehig gemacht).
	$category_ids = isset( $_GET['category_ids'] )
		? array_map( 'sanitize_text_field', (array) wp_unslash( $_GET['category_ids'] ) )
		: array();

	if ( empty( $category_ids ) ) {
		wp_send_json_success( array( 'products' => array() ) );
	}

	$relevant_attributes = isset( $_GET['relevant_attributes'] )
		? array_map( 'sanitize_text_field', (array) wp_unslash( $_GET['relevant_attributes'] ) )
		: array();

	$products_by_sku = array();
	foreach ( $category_ids as $category_id ) {
		foreach ( ki_berater_fetch_content_products_for_category( $category_id, $relevant_attributes ) as $product ) {
			$products_by_sku[ $product['sku'] ] = $product;
		}
	}

	wp_send_json_success( array( 'products' => array_values( $products_by_sku ) ) );
}

/**
 * Alle Produktabdeckungs-Zeilen EINER externen Kategorie - jedes einfache
 * Produkt liefert genau eine Zeile, jedes Variationsprodukt eine oder
 * mehrere (siehe ki_berater_expand_variable_product_for_content()).
 * Bewusst NICHT ki_berater_fetch_sample_products() (category-analysis-page.php)
 * wiederverwendet: die liefert nur EINE zusammengefasste Zeile je
 * Vaterprodukt und wird von anderen Stellen (causal-chain-page.php,
 * availability-sync.php) weiterhin genau so gebraucht - eine Verhaltens-
 * aenderung dort wuerde diese anderen Aufrufer mit betreffen.
 */
function ki_berater_fetch_content_products_for_category( $category_id, $relevant_attributes ) {
	if ( ! function_exists( 'wc_get_products' ) ) {
		return array();
	}

	$wc_products = wc_get_products(
		array(
			'limit'     => -1,
			'status'    => 'publish',
			// Standardweg von wc_get_products() fuer eine Kategorie-Filterung, kein rohes SQL/WP_Query;
			// 'limit' => -1 ist hier gewollt (vollstaendige Kategorie fuer Product Coverage), keine
			// unbeabsichtigte unbegrenzte Abfrage.
			// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query -- siehe Kommentar oben
			'tax_query' => array(
				array(
					'taxonomy' => 'product_cat',
					'field'    => 'term_id',
					'terms'    => array( (int) $category_id ),
				),
			),
		)
	);

	$rows = array();
	foreach ( $wc_products as $product ) {
		if ( $product->is_type( 'variable' ) ) {
			$rows = array_merge( $rows, ki_berater_expand_variable_product_for_content( $product, $relevant_attributes ) );
		} else {
			$rows[] = ki_berater_build_content_product_row( $product, $product );
		}
	}
	return $rows;
}

/**
 * Ermittelt zunaechst, welche
 * Attribute die veroeffentlichten Varianten dieses Produkts UEBERHAUPT
 * unterscheiden (mehr als ein distinkter Wert ueber alle Varianten hinweg),
 * und davon wiederum, welche in $relevant_attributes (bestaetigt relevant)
 * enthalten sind. Ist KEINES davon relevant: NUR EINE Zeile fuer das
 * Vaterprodukt, keine Einzelvarianten - fuer die Kundenberatung sind die
 * Varianten dann austauschbar.
 *
 * Ist MINDESTENS EIN unterscheidendes Attribut relevant, wird NICHT
 * jede volle Variantenkombination einzeln embedded (das wuerde bei
 * gleichzeitig vorhandenen NICHT relevanten unterscheidenden Attributen
 * unnoetig viele, aus Beratungssicht redundante Eintraege erzeugen - z. B.
 * 9 Eintraege bei 3 relevanten x 3 nicht-relevanten Auspraegungen, obwohl
 * nur die 3 relevanten Auspraegungen fuer die Empfehlung zaehlen).
 * Stattdessen wird NUR nach der Kombination der RELEVANTEN unterscheidenden
 * Attribute gruppiert (siehe $relevant_differentiating_labels) - nicht
 * relevante Attribute beeinflussen die Gruppierung nicht, auch wenn sie
 * technisch unterschiedliche Variationen sind. Jede so entstehende Gruppe
 * bekommt GENAU EINEN Embedding-Eintrag, repraesentiert durch die ERSTE
 * dort (in WooCommerce-Reihenfolge von get_children()) angetroffene
 * Variation - bewusst nicht "guenstigste" oder aehnliches: das wuerde eine
 * zusaetzliche Vergleichslogik brauchen und bei Preisaenderungen den
 * repraesentierenden Eintrag unnoetig wechseln lassen, waehrend "die
 * erste verfuegbare" deterministisch und ohne weitere Annahmen auskommt.
 *
 * Ein Attribut, das ueberhaupt nicht (mehr) klassifiziert wurde (fehlt
 * komplett in $relevant_attributes), zaehlt hier bewusst wie "nicht
 * relevant" - konservativ, verursacht im Zweifel WENIGER statt mehr
 * Embedding-Aufwand. Das GATE in js/content.js (siehe dort) verhindert im
 * Normalfall ohnehin, dass ueberhaupt verarbeitet wird, solange nicht ALLE
 * tatsaechlich vorkommenden Attribute bestaetigt sind - diese Fallback-
 * Regel greift daher nur als zusaetzliche Absicherung.
 */
function ki_berater_expand_variable_product_for_content( $product, $relevant_attributes ) {
	$variations = array();
	foreach ( $product->get_children() as $variation_id ) {
		$variation = wc_get_product( $variation_id );
		if ( $variation && 'publish' === $variation->get_status() ) {
			$variations[] = $variation;
		}
	}

	if ( empty( $variations ) ) {
		return array( ki_berater_build_content_product_row( $product, $product ) );
	}

	$values_by_attribute = array();
	foreach ( $variations as $variation ) {
		foreach ( $variation->get_attributes() as $attribute_name => $raw_value ) {
			$value = $variation->get_attribute( $attribute_name );
			if ( '' === $value ) {
				continue; // "Beliebig" - keine konkrete Auspraegung gewaehlt.
			}

			$label = wc_attribute_label( $attribute_name );
			if ( ! isset( $values_by_attribute[ $label ] ) ) {
				$values_by_attribute[ $label ] = array();
			}
			if ( ! in_array( $value, $values_by_attribute[ $label ], true ) ) {
				$values_by_attribute[ $label ][] = $value;
			}
		}
	}

	$relevant_differentiating_labels = array();
	foreach ( $values_by_attribute as $label => $values ) {
		if ( count( $values ) > 1 && in_array( $label, $relevant_attributes, true ) ) {
			$relevant_differentiating_labels[] = $label;
		}
	}

	if ( empty( $relevant_differentiating_labels ) ) {
		return array( ki_berater_build_content_product_row( $product, $product ) );
	}

	// Je Variation einen Gruppen-Schluessel NUR aus den relevanten
	// unterscheidenden Attributen bauen (sortiert, damit eine ggf.
	// abweichende Attribut-Reihenfolge zwischen Variationen den Schluessel
	// nicht verfaelscht) - die erste Variation, die einen Schluessel
	// belegt, bleibt dessen Repraesentant.
	$representative_by_group_key = array();
	foreach ( $variations as $variation ) {
		$group_key_parts = array();
		foreach ( $variation->get_attributes() as $attribute_name => $raw_value ) {
			$label = wc_attribute_label( $attribute_name );
			if ( ! in_array( $label, $relevant_differentiating_labels, true ) ) {
				continue;
			}
			$group_key_parts[] = $label . '=' . $variation->get_attribute( $attribute_name );
		}
		sort( $group_key_parts );
		$group_key = implode( '|', $group_key_parts );

		if ( ! isset( $representative_by_group_key[ $group_key ] ) ) {
			$representative_by_group_key[ $group_key ] = $variation;
		}
	}

	$rows = array();
	foreach ( $representative_by_group_key as $representative_variation ) {
		$rows[] = ki_berater_build_content_product_row( $representative_variation, $product );
	}
	return $rows;
}

/**
 * Eine einzelne Produktabdeckungs-Zeile - $product ist entweder das
 * Vaterprodukt selbst (einfaches Produkt ODER Variationsprodukt ohne
 * relevante unterscheidende Attribute) oder die REPRAESENTATIVE Variation
 * einer Gruppe gleicher relevanter Attributwerte (Variationsprodukt MIT
 * mindestens einem relevanten unterscheidenden Attribut, siehe
 * ki_berater_expand_variable_product_for_content()); $parent_product ist
 * IMMER das Vaterprodukt, fuer vaterprodukt_id. sku-Fallback auf die
 * jeweilige ID (nicht die des Vaterprodukts) - analog zu
 * ki_berater_fetch_sample_products().
 *
 * date_modified_gmt (fuer die inkrementelle Verarbeitung): das EIGENE
 * Aenderungsdatum von $product (bei einer Variation ALSO ihr eigenes, nicht
 * das des Vaterprodukts - eine einzelne Variation kann unabhaengig von den
 * anderen geaendert worden sein, siehe WooCommerce REST-API-Doku,
 * Produktvariations-Eigenschaften). wc_rest_prepare_date_response() ist
 * dieselbe WooCommerce-Kernfunktion, mit der die REST API selbst ihr
 * date_modified_gmt-Feld baut - kein eigenes Timezone-Handling noetig, sie
 * liefert bereits einen UTC-ISO8601-String bzw. null. Kern-API
 * (admin/content.py, ShopProductIn/process_all_products()) haengt daran den
 * Vergleich gegen product_embeddings.updated_at.
 */
function ki_berater_build_content_product_row( $product, $parent_product ) {
	$attributes = array();
	foreach ( $product->get_attributes() as $attribute_name => $attribute ) {
		$attributes[ wc_attribute_label( $attribute_name ) ] = $product->get_attribute( $attribute_name );
	}

	return array(
		'sku'               => $product->get_sku() ? $product->get_sku() : (string) $product->get_id(),
		'vaterprodukt_id'   => (string) $parent_product->get_id(),
		'name'              => $product->get_name(),
		'attributes'        => (object) $attributes,
		'price'             => (float) $product->get_price(),
		'date_modified_gmt' => wc_rest_prepare_date_response( $product->get_date_modified() ),
	);
}

add_action( 'wp_ajax_ki_berater_fetch_variation_attribute_samples', 'ki_berater_ajax_fetch_variation_attribute_samples' );

/**
 * Varianten-Attribut-Klassifizierung: liefert die TATSAECHLICH vorkommenden Variationsattribute
 * + 2-3 Beispielwerte je Attribut fuer die externen Kategorien EINER
 * Subkategorie - Grundlage fuer
 * core/tracking/variation_attributes.py::classify_variation_attributes().
 * Kapselungsregel: die Kern-API darf
 * WooCommerce nicht selbst befragen, deshalb muss PHP diese Werte fertig
 * aufbereitet liefern, aehnliches Muster wie die bestehende
 * Kandidaten-Ermittlung in causal-chain-page.php
 * (ki_berater_ajax_fetch_causal_chain_sample_products()).
 *
 * Bewusst NICHT ueber die Attribut-Werte des VATERPRODUKTS
 * (WC_Product_Variable::get_attribute(), wie in
 * ki_berater_fetch_sample_products() oben) - das koennte auch Werte
 * enthalten, die aktuell an KEINER einzigen veroeffentlichten Variation
 * mehr haengen (z. B. nach dem Loeschen einer Variation stehen geloeschte
 * Taxonomie-Terme aber teils noch am Vaterprodukt). Stattdessen werden die
 * echten Kind-Variationen abgefragt und deren EIGENE Attributwerte
 * gesammelt - "tatsaechlich vorkommend" im Wortsinn. Werte-Ermittlung pro
 * Variation ueber dieselbe get_attribute()-Kombination wie in
 * chat-widget.php::ki_berater_ajax_fetch_products_by_skus() (liefert bereits
 * den korrekt aufgeloesten, menschenlesbaren Wert statt eines rohen
 * Taxonomie-Slugs).
 */
function ki_berater_fetch_variation_attribute_samples( $categories ) {
	if ( ! function_exists( 'wc_get_products' ) ) {
		return array();
	}

	$values_by_attribute = array();

	foreach ( $categories as $category ) {
		$products = wc_get_products(
			array(
				'limit'     => -1,
				'status'    => 'publish',
				'type'      => 'variable',
				// Standardweg von wc_get_products() fuer eine Kategorie-Filterung, kein rohes SQL/WP_Query;
				// 'limit' => -1 ist hier gewollt (vollstaendige Kategorie, nur variable Produkte).
				// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query -- siehe Kommentar oben
				'tax_query' => array(
					array(
						'taxonomy' => 'product_cat',
						'field'    => 'term_id',
						'terms'    => array( (int) $category['id'] ),
					),
				),
			)
		);

		foreach ( $products as $product ) {
			foreach ( $product->get_children() as $variation_id ) {
				$variation = wc_get_product( $variation_id );
				if ( ! $variation || 'publish' !== $variation->get_status() ) {
					continue;
				}

				foreach ( $variation->get_attributes() as $attribute_name => $raw_value ) {
					$value = $variation->get_attribute( $attribute_name );
					if ( '' === $value ) {
						continue; // "Beliebig" - keine konkrete Auspraegung gewaehlt.
					}

					$label = wc_attribute_label( $attribute_name );
					if ( ! isset( $values_by_attribute[ $label ] ) ) {
						$values_by_attribute[ $label ] = array();
					}
					if ( ! in_array( $value, $values_by_attribute[ $label ], true ) ) {
						$values_by_attribute[ $label ][] = $value;
					}
				}
			}
		}
	}

	$samples = array();
	foreach ( $values_by_attribute as $attribute_name => $values ) {
		$samples[] = array(
			'attribut'      => $attribute_name,
			'beispielwerte' => array_slice( $values, 0, 3 ),
		);
	}
	return $samples;
}

function ki_berater_ajax_fetch_variation_attribute_samples() {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_send_json_error( array( 'message' => __( 'You do not have permission to do this.', 'dtpm-ai-sale-assistant-woocommerce' ) ), 403 );
	}

	check_ajax_referer( 'ki_berater_fetch_variation_attribute_samples', 'nonce' );

	// Siehe gleiches Muster weiter oben in dieser Datei (Plugin Check
	// verlangt die Bereinigung direkt am Superglobal-Zugriff).
	$category_ids = isset( $_GET['category_ids'] )
		? array_map( 'sanitize_text_field', (array) wp_unslash( $_GET['category_ids'] ) )
		: array();

	if ( empty( $category_ids ) ) {
		wp_send_json_success( array( 'attributeSamples' => array() ) );
	}

	$categories = array_map(
		function ( $category_id ) {
			return array( 'id' => $category_id );
		},
		$category_ids
	);

	$samples = ki_berater_fetch_variation_attribute_samples( $categories );

	wp_send_json_success( array( 'attributeSamples' => $samples ) );
}

function ki_berater_render_content_page() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}

	// Tenant-Selbstregistrierung: keine
	// manuelle Eingabe, ID kommt aus der Aktivierung - siehe auch
	// admin/causal-chain-page.php fuer dasselbe Muster.
	$tenant_id = get_option( 'ki_berater_tenant_id' );
	if ( ! $tenant_id ) {
		return;
	}

	wp_enqueue_script(
		'ki-berater-content',
		KI_BERATER_PLUGIN_URL . 'admin/js/content.js',
		array(),
		KI_BERATER_VERSION,
		true
	);

	wp_localize_script(
		'ki-berater-content',
		'kiBeraterContentConfig',
		array(
			'apiUrl'                            => KI_BERATER_API_URL,
			'tenantId'                          => $tenant_id,
			// Siehe admin/settings-page.php fuer die Begruendung.
			'apiSecret'                         => get_option( 'ki_berater_api_secret' ),
			'ajaxUrl'                           => admin_url( 'admin-ajax.php' ),
			'fetchProductsAction'               => 'ki_berater_fetch_content_products',
			'fetchProductsNonce'                => wp_create_nonce( 'ki_berater_fetch_content_products' ),
			// Das Varianten-Attribut-GATE in js/content.js
			// braucht die tatsaechlich vorkommenden Variationsattribute
			// (WP-AJAX/WooCommerce, siehe ki_berater_ajax_fetch_variation_attribute_samples()
			// oben) UND den bestaetigten Klassifizierungsstand (Kern-API,
			// direkt per fetch() wie bei den uebrigen Kern-API-Aufrufen in
			// dieser Datei) - deshalb hier NUR die WP-AJAX-Halbseite
			// konfiguriert, die Kern-API-Endpunkte selbst braucht keine
			// eigene Konfiguration (apiUrl reicht, wie ueberall sonst).
			'fetchVariationAttributeSamplesAction' => 'ki_berater_fetch_variation_attribute_samples',
			'fetchVariationAttributeSamplesNonce'  => wp_create_nonce( 'ki_berater_fetch_variation_attribute_samples' ),
			// Verarbeitungs-Warteschlange (admin/verarbeitung-warteschlange.php).
			'warteschlangeNonce'                   => wp_create_nonce( 'ki_berater_verarbeitung_warteschlange' ),
			// ALLE sichtbaren Text-Literale aus admin/js/content.js
			// extrahiert - siehe frontend/chat-widget.php Docblock fuer
			// dieselbe Begruendung/dasselbe Muster.
			'strings' => array(
				// Verarbeitungs-Warteschlange (30.11.2026), siehe js/content.js.
				'queueStatusRunningPrefix'            => __( 'Running: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'queueStatusDone'                     => __( 'Done: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'queueStatusOf'                       => __( ' of ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'queueStatusIdle'                     => __( 'No processing queue is running.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'queueStatusWaiting'                  => __( 'Starting - the first subcategory follows within a few minutes.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'queueStatusFinished'                 => __( 'Queue finished.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'queueSkippedGate'                    => __( 'variation attributes not yet confirmed', 'dtpm-ai-sale-assistant-woocommerce' ),
				'queueSkippedNoCategories'            => __( 'no WooCommerce category assigned', 'dtpm-ai-sale-assistant-woocommerce' ),
				'queueSkippedStalled'                 => __( 'processing did not progress', 'dtpm-ai-sale-assistant-woocommerce' ),
				'queueSkippedError'                   => __( 'could not be loaded', 'dtpm-ai-sale-assistant-woocommerce' ),
				'queueSkippedPrefix'                  => __( 'Skipped: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'queueActionFailed'                   => __( 'The processing queue could not be updated.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'subcategoriesLoadFailed'             => __( 'Subcategories could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'causalChainStateLoadFailed'          => __( 'Causal chain status could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'relatedCategoriesLoadFailed'         => __( 'Related categories could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'processingStateLoadFailed'           => __( 'Processing status could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'variationAttributesLoadFailed'       => __( 'Variation attributes could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'variationAttributesLoadFailedGeneric' => __( 'Variation attributes could not be loaded.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'classificationStateLoadFailed'       => __( 'Classification status could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'analysisStartFailed'                 => __( 'Analysis could not be started (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'confirmationSaveFailed'              => __( 'Confirmation could not be saved (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'productsLoadFailed'                  => __( 'Products could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'productsLoadFailedGeneric'           => __( 'Products could not be loaded.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'processingStartFailed'               => __( 'Processing could not be started (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'resetFailed'                         => __( 'Reset failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'pleaseSelect'                        => __( 'Please select...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'standaloneVariant'                   => __( 'Standalone variant (recommended individually)', 'dtpm-ai-sale-assistant-woocommerce' ),
				'orderOptionOnly'                     => __( 'Order option only (customer chooses at checkout)', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Siehe admin/js/content.js renderVariationGateRow().
				'variationGateTooltip'                => __( 'Choose "Standalone variant" if the values are different enough to recommend separately in the chat (e.g. different scents or materials). Choose "Order option only" if it\'s just a checkout choice with no advisory relevance (e.g. a color option or package size that doesn\'t change which product fits the customer).', 'dtpm-ai-sale-assistant-woocommerce' ),
				'creatingSuggestion'                  => __( 'Creating suggestion...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'suggestionCreateFailedPrefix'        => __( 'Suggestion could not be created: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'saving'                              => __( 'Saving...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'confirmationFailedPrefix'            => __( 'Confirmation failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'productsLoadFailedPrefix'            => __( 'Products could not be loaded: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'loadingProducts'                     => __( 'Loading products...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'noWooCommerceCategoriesAssigned'     => __( 'No WooCommerce categories assigned to this subcategory - please check the Category Analysis first.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'processingCompletePrefix'            => __( 'Processing complete (', 'dtpm-ai-sale-assistant-woocommerce' ),
				'processingCompleteMiddle'            => __( ' of ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'processing'                          => __( 'Processing...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'processingContinuesInBackground'     => __( 'Processing continues in the background - you can leave this page.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'processingStartFailedPrefix'         => __( 'Processing could not be started: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'allProductsAlreadyProcessed'         => __( 'All products have already been processed.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'confirmReprocessAll'                 => __( 'Reprocess all products? Existing embedding texts for unchanged products are kept - only new or changed products are (re-)processed with AI.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'confirmForceReprocessAll'            => __( 'Really reprocess ALL products from scratch? Existing embedding texts for this subcategory will be deleted and all products reprocessed with AI, regardless of whether they changed.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'resetting'                           => __( 'Resetting...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'resettingExistingData'               => __( 'Resetting existing data...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'resetFailedPrefix'                   => __( 'Reset failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'checkingCausalChainState'            => __( 'Checking causal chain status...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'causalChainStateLoadFailedPrefix'    => __( 'Causal chain status could not be loaded: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'outdatedNoVersionPrefix'             => __( ': currently processed products date from before version tracking or from a since-outdated causal chain (currently: version ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'outdatedNoVersionSuffix'             => __( ').', 'dtpm-ai-sale-assistant-woocommerce' ),
				'outdatedUpdatedPrefix'               => __( ': causal chain was updated (version ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'outdatedUpdatedMiddle'               => __( ' -> ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'outdatedUpdatedSuffix'               => __( ') - ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'outdatedUpdatedProductsSuffix'       => __( ' products are still based on the old version.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'overviewLoadFailed'                  => __( 'Overview could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Fuer renderOpenOverview() und den Fortschrittstext.
				'openOverviewMiddle'                  => __( ' of ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'openOverviewSuffix'                  => __( ' open', 'dtpm-ai-sale-assistant-woocommerce' ),
				'productsProcessedMiddle'             => __( ' of ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'productsProcessedSuffix'             => __( ' products processed.', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Statusmeldung bei hoher Auslastung: siehe js/content.js
				// PROGRESS_STALL_THRESHOLD_MS -
				// erscheint NUR, wenn processedCount ungewoehnlich lange (deutlich
				// laenger als ein einzelnes Paeckchen normalerweise braucht)
				// unveraendert bleibt, bewusst KEINE exakte
				// Warteschlangenposition/ETA.
				'highLoadMessage'                     => __( 'High demand right now - processing is taking longer than usual. It will continue automatically in the background.', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Tarifgrenze ohne dauerhaften Ausschluss, nur Nachrangigkeit:
				// siehe js/content.js deferredCount - hat Vorrang vor
				// highLoadMessage oben, wenn beides zutrifft. Wortlaut bewusst
				// zeitlich neutral ("beim Zurueckstellen", nicht "aktueller
				// Tarif"): ein Posten kann unter einem FRUEHEREN Tarif
				// zurueckgestellt worden sein und nach einem Upgrade (z. B.
				// 'unbegrenzt', ohne Katalog-Obergrenze) noch in dieser
				// Warteschlange stehen.
				'deferredMessageSuffix'               => __( ' product(s) exceeded a plan\'s processing limit when queued and are still waiting their turn - they will be processed automatically, at lower priority, as soon as capacity allows.', 'dtpm-ai-sale-assistant-woocommerce' ),
			),
		)
	);
	?>
		<div class="kb-scope">
			<div class="mx-auto max-w-[1500px] px-4 py-6 sm:px-6">

				<div class="flex flex-wrap items-start justify-between gap-4 mb-6">
					<div>
						<h2 class="font-semibold tracking-tight"><?php esc_html_e( 'Product Coverage', 'dtpm-ai-sale-assistant-woocommerce' ); ?></h2>
						<p class="text-sm leading-6 text-muted-foreground">
							<?php
							esc_html_e( 'Embedding basis per subcategory - processes all assigned products in batches, each batch is saved immediately. Requires an already confirmed causal chain.', 'dtpm-ai-sale-assistant-woocommerce' );
							?>
						</p>
					</div>
				</div>

				<!--
				"Noch offen"-Uebersicht: listet ALLE Subkategorien mit
				bereits bestaetigter Kausalkette, bei denen noch nicht alle Produkte
				verarbeitet sind, direkt beim Aufruf des Tabs sichtbar - noch VOR einer
				Subkategorie-Auswahl. Wird von js/content.js (renderOpenOverview())
				befuellt und nur eingeblendet, wenn mindestens eine Subkategorie zutrifft
				(siehe dort), bleibt sonst komplett leer/versteckt.
				-->
				<div
					id="ki-berater-content-open-overview"
					class="group/alert relative grid w-full gap-1 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground mb-6 max-w-3xl"
					style="display:none;"
				>
					<p class="font-medium"><?php esc_html_e( 'Open', 'dtpm-ai-sale-assistant-woocommerce' ); ?></p>
					<ul id="ki-berater-content-open-overview-list" class="list-disc pl-5 space-y-0.5"></ul>
				</div>

				<!--
				Hinweis auf veraltete Produktabdeckung nach einem
				Kausalketten-Update: DAUERHAFTER Hinweis (kein einmaliger
				Toast) fuer jede Subkategorie, deren bereits verarbeitete
				Produkte ueberwiegend noch auf einer AELTEREN
				Kausalketten-Version basieren als der aktuell aktiven (siehe
				GET /content/overview, admin/content.py). Wird von
				js/content.js (renderOutdatedOverview()) befuellt und bleibt
				so lange sichtbar, bis "Alle neu verarbeiten" fuer die
				betroffene Subkategorie gelaufen ist - anders als ein einmaliger
				Hinweis direkt nach dem Speichern auf der Kausalketten-Seite
				(admin/js/causal-chain.js) bleibt der Fall auch danach sichtbar.
				-->
				<div
					id="ki-berater-content-outdated-overview"
					class="group/alert relative grid w-full gap-1 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground mb-6 max-w-3xl"
					style="display:none;"
				>
					<p class="font-medium"><?php esc_html_e( 'Causal chain updated - product coverage outdated', 'dtpm-ai-sale-assistant-woocommerce' ); ?></p>
					<ul id="ki-berater-content-outdated-overview-list" class="list-disc pl-5 space-y-0.5"></ul>
				</div>

				<!--
				Verarbeitungs-Warteschlange (Entscheidung DT 30.11.2026, siehe
				admin/verarbeitung-warteschlange.php): alle Subkategorien mit
				freigegebener Kausalkette nacheinander im Hintergrund verarbeiten.
				Den Stand fuellt js/content.js (ladeWarteschlange()).
				-->
				<div
					id="ki-berater-content-queue"
					class="group/alert relative grid w-full gap-1 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground mb-6 max-w-3xl"
				>
					<p class="font-medium"><?php esc_html_e( 'Process all subcategories', 'dtpm-ai-sale-assistant-woocommerce' ); ?></p>
					<p class="text-muted-foreground">
						<?php esc_html_e( 'Processes every subcategory with an approved causal chain one after another in the background. You can leave this page. Subcategories whose variation attributes still need confirming are skipped - confirm them below and start again.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</p>
					<p id="ki-berater-content-queue-status" class="text-muted-foreground"></p>
					<ul id="ki-berater-content-queue-skipped" class="list-disc pl-5 space-y-0.5"></ul>
					<div class="flex flex-wrap gap-2">
						<button type="button" class="button button-primary group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/80 h-8 gap-1.5 px-2.5" id="ki-berater-content-queue-start-button">
							<?php esc_html_e( 'Process all', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
						</button>
						<button type="button" class="button group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 border-border bg-background hover:bg-muted hover:text-foreground h-8 gap-1.5 px-2.5" id="ki-berater-content-queue-cancel-button" style="display:none;">
							<?php esc_html_e( 'Stop queue', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
						</button>
					</div>
				</div>

				<div
					data-slot="card"
					class="group/card flex flex-col gap-4 overflow-hidden rounded-xl bg-card py-4 text-sm text-card-foreground ring-1 ring-foreground/10 max-w-3xl"
				>
					<div data-slot="card-header" class="px-4">
						<h3 class="text-base leading-snug font-medium"><?php esc_html_e( 'Coverage by Subcategory', 'dtpm-ai-sale-assistant-woocommerce' ); ?></h3>
						<p class="text-sm text-muted-foreground">
							<?php esc_html_e( 'Choose a subcategory to start processing.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
						</p>
					</div>

					<div data-slot="card-content" class="px-4 space-y-4">
						<p id="ki-berater-content-subcategory-picker" class="max-w-md">
							<label
								for="ki-berater-content-subcategory-select"
								class="mb-1.5 block text-sm font-medium"
							>
								<?php esc_html_e( 'Subcategory', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
							</label>
							<select
								id="ki-berater-content-subcategory-select"
								class="regular-text h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm"
							></select>
						</p>

						<p
							id="ki-berater-content-no-subcategories-hint"
							class="group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground"
							style="display:none;"
						>
							<em
								><?php esc_html_e( 'No subcategories yet - please run and save the Category Analysis first.', 'dtpm-ai-sale-assistant-woocommerce' ); ?></em
							>
						</p>

						<!--
						Anders als der Hinweis oben (GAR KEINE Subkategorien vorhanden): hier
						gibt es Subkategorien, aber keine davon hat eine bestaetigte
						Kausalkette - das Dropdown zeigt nur Subkategorien MIT bestaetigter
						Kette an (siehe js/content.js, loadSubcategories()).
						-->
						<p
							id="ki-berater-content-no-causal-chains-hint"
							class="group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground"
							style="display:none;"
						>
							<em
								><?php
								esc_html_e( 'No subcategory has a confirmed causal chain yet - please create and save a draft on the Causal Chains page first.', 'dtpm-ai-sale-assistant-woocommerce' );
								?></em
							>
						</p>

						<div id="ki-berater-content-status-message" style="display:none;"></div>

						<p
							id="ki-berater-content-no-causal-chain-hint"
							class="group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground"
							style="display:none;"
						>
							<em>
								<?php
								printf(
									/* translators: %s: "Causal Chains" tab name */
									esc_html__( 'A causal chain must be created for this subcategory first (see "%s").', 'dtpm-ai-sale-assistant-woocommerce' ),
									esc_html__( 'Causal Chains', 'dtpm-ai-sale-assistant-woocommerce' )
								);
								?>
							</em>
						</p>

						<!--
						Varianten-Attribut-GATE: blockiert
						ki-berater-content-body, solange fuer diese Subkategorie
						Variationsprodukte existieren, deren tatsaechlich
						vorkommende Attribute noch nicht VOLLSTAENDIG bestaetigt
						sind (siehe js/content.js, loadCoverage()) - bleibt
						komplett unsichtbar, falls die Subkategorie ueberhaupt
						keine Variationsprodukte hat (kein Gate noetig) oder
						bereits alles bestaetigt ist.
						-->
						<div id="ki-berater-content-variation-gate" style="display:none;">
							<p class="group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground">
								<em
									><?php
									esc_html_e( 'This subcategory contains variation products. Please first decide for each variation attribute: does it affect taste, quality, or character of the product (a standalone variant) - or is it just a quantity, packaging, or ordering choice (an order option only)? Only then can the product coverage be processed.', 'dtpm-ai-sale-assistant-woocommerce' );
									?></em
								>
							</p>
							<?php
							/**
							 * Dieselbe Erklaerung wie das Tooltip-Symbol je
							 * Attributzeile (appendTooltipIcon(),
							 * js/content.js renderVariationGateRow()) steht
							 * zusaetzlich EINMAL sichtbar ueber der Tabelle -
							 * wie im Shopify-Adapter. Derselbe
							 * Zeichenketten-Schluessel wie der
							 * variationGateTooltip-Lokalisierungswert
							 * (identischer Text, zweite esc_html_e()-Stelle -
							 * WordPress' i18n loest Uebersetzungen ueber
							 * msgid+Domain auf, nicht ueber die Aufrufstelle,
							 * keine neue Zeichenkette noetig). Tooltip je Zeile
							 * bleibt zusaetzlich bestehen.
							 */
							?>
							<p class="group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground">
								<?php esc_html_e( 'Choose "Standalone variant" if the values are different enough to recommend separately in the chat (e.g. different scents or materials). Choose "Order option only" if it\'s just a checkout choice with no advisory relevance (e.g. a color option or package size that doesn\'t change which product fits the customer).', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
							</p>
							<div id="ki-berater-content-variation-gate-status" style="display:none;"></div>
							<table
								id="ki-berater-content-variation-gate-list"
								class="mt-3 w-full text-sm"
							></table>
							<div class="mt-3 flex flex-wrap items-center gap-2">
								<button
									type="button"
									class="button group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 border-border bg-background hover:bg-muted hover:text-foreground h-8 gap-1.5 px-2.5"
									id="ki-berater-content-variation-gate-reanalyze-button"
								>
									<?php esc_html_e( 'Suggest again', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</button>
								<button
									type="button"
									class="button button-primary group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/80 h-8 gap-1.5 px-2.5"
									id="ki-berater-content-variation-gate-confirm-button"
								>
									<?php esc_html_e( 'Confirm classification', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</button>
							</div>
						</div>

						<div id="ki-berater-content-body" style="display:none;">
							<p id="ki-berater-content-progress" class="text-sm"></p>

							<div class="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-4">
								<button
									type="button"
									class="button button-primary group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/80 h-8 gap-1.5 px-2.5"
									id="ki-berater-content-process-remaining-button"
								>
									<?php esc_html_e( 'Process remaining', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</button>
								<button
									type="button"
									class="button group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 border-border bg-background hover:bg-muted hover:text-foreground h-8 gap-1.5 px-2.5"
									id="ki-berater-content-reprocess-all-button"
								>
									<?php esc_html_e( 'Update changed products', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</button>
								<?php
								// Gleiches Tooltip-Muster wie
								// ki_berater_render_tooltip_icon() ueberall sonst
								// (admin/causal-chain-page.php, admin/settings-page.php) - hier
								// als SIBLING nach dem Button, NICHT als dessen Kindelement,
								// weil js/content.js setButtonLoading() button.textContent beim
								// Ladezustand komplett ersetzt (siehe dort) - ein Tooltip-Icon
								// ALS Button-Kind wuerde dabei mit weggeschrieben und beim
								// Wiederherstellen verloren gehen.
								ki_berater_render_tooltip_icon(
									__( 'Reprocesses only products that are new or have changed in WooCommerce since they were last processed - unchanged products keep their existing text.', 'dtpm-ai-sale-assistant-woocommerce' )
								);
								?>
								<button
									type="button"
									class="button group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 border-border bg-background hover:bg-muted hover:text-foreground h-8 gap-1.5 px-2.5"
									id="ki-berater-content-force-reprocess-all-button"
								>
									<?php esc_html_e( 'Reprocess everything (ignore changes)', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</button>
								<?php
								ki_berater_render_tooltip_icon(
									__( 'Deletes and reprocesses every product from scratch, even ones that have not changed - use this after updating the causal chain itself.', 'dtpm-ai-sale-assistant-woocommerce' )
								);
								?>
							</div>
						</div>
					</div>
				</div>

			</div>
		</div>
	<?php
}
