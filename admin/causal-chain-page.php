<?php
/**
 * Rendert die Kausalketten-Seite (NUR die fuzzy Kausalkette/Gewichtung,
 * nicht die harten Kompatibilitaetsregeln oder Komplementaerprodukt-
 * Beziehungen - das sind getrennte Objekte). Anders als der
 * Diagnose-Wizard bewusst NICHT aus dem Menue entfernt - hier ist echte
 * Haendler-Interaktion (Plausibilisierung) vorgesehen, kein rein internes
 * Werkzeug.
 *
 * Holt selbst keine Fachlogik - der eigentliche Entwurfs-/Bestaetigungs-
 * Schritt laeuft ueber fetch() in js/causal-chain.js gegen die Kern-API
 * (admin/causal_chains.py, admin/subcategories.py). Beispielprodukte fuer
 * den Entwurf muessen aber ueber WooCommerce geholt werden (Kapselungsregel:
 * das darf die Kern-API nicht selbst) - dafuer der AJAX-
 * Endpunkt unten, analog zu ki_berater_ajax_fetch_categories() in
 * category-analysis-page.php, aber auf eine gegebene Kategorie-ID-Liste
 * beschraenkt statt auf den kompletten Kategorienbestand.
 *
 * Der AJAX-Endpunkt liefert dabei nur KANDIDATEN, keine bereits final
 * feststehende Auswahl - der Haendler sieht sie als Checkbox-Liste (siehe
 * js/causal-chain.js) und kann vor dem eigentlichen Entwurf einzelne
 * abwaehlen - die Kandidaten-Auswahl ist damit sichtbar und beeinflussbar,
 * statt unsichtbar in den Entwurf einzugehen.
 *
 * Liefert NUR den Karteninhalt (ohne die aeussere wrap/h1-Seitenhuelle) -
 * wird von admin/dashboard-page.php als EIN Tab-Panel eingebunden.
 *
 * Design-System (1:1-Klassenketten aus dtpm-ai-sale-assistant-woocommerce/design-reference/
 * components/ui/card.tsx, button.tsx, input.tsx, textarea.tsx) fuer die
 * statische PHP-Huelle. Die Stufen-Karten (renderStages()) und die
 * Kandidaten-Checkbox-Zeilen (appendCandidateRow()) werden von
 * js/causal-chain.js per document.createElement() gebaut und nutzen dort
 * dieselben v0-Klassen. Das v0-Mockup zeigt fuer diesen
 * Tab zusaetzlich zwei Konzept-Platzhalter-Karten ("Harte
 * Kompatibilitaetsregeln", "Komplementaer-Produkte", beide laut Docblock
 * oben explizit NICHT Teil dieses Bausteins) - hier bewusst NICHT
 * uebernommen, um nichts vorzugaukeln, das noch nicht existiert; die Karte
 * fuellt deshalb nur eine Spalte statt der v0-3-Spalten-Aufteilung.
 *
 * Kurzfassung statt Fliesstext: renderStages() zeigt/
 * bearbeitet pro Stufen-Karte nur eine Stichwort-kurzfassung mit
 * verstaendlicher Ueberschrift statt des internen Stufennamens - die volle
 * fachliche beschreibung bleibt unveraendert im Hintergrund erhalten und
 * wird an core/tracking/agent.py durchgereicht (siehe
 * js/causal-chain.js fuer die Begruendung).
 *
 * Preistoleranz pro Subkategorie: die beiden Zahlenfelder unten im Markup
 * gehoeren zur jeweils ausgewaehlten Subkategorie selbst, nicht zu einer
 * bestimmten Kausalketten-Version - werden aber ueber denselben
 * "Kausalkette speichern"-Button mitgeschickt (kein eigener Speichern-Klick
 * noetig, siehe js/causal-chain.js).
 *
 * Abdeckungs-Check-Hinweis (automatischer Abdeckungs-Check): reiner
 * Anzeigeblock fuer den zuletzt gespeicherten
 * Check (GET /causal-chains/coverage-check, admin/causal_chains.py) - der
 * eigentliche woechentliche Check-Lauf passiert per Cron
 * (dtpm-ai-sale-assistant-woocommerce/admin/availability-sync.php), diese Seite loest ihn
 * NICHT selbst aus, zeigt nur dessen letztes Ergebnis.
 *
 * Kundenfeedback aus dem Chat-Widget (admin/agent.py GET
 * /agent/feedback/negative):
 * reiner Anzeigeblock fuer die juengsten negativ bewerteten Gespraeche,
 * gruppiert nach Subkategorie - gleiches "page-level, unabhaengig von der
 * Subkategorie-Auswahl"-Prinzip wie die "Noch offen"-Uebersicht oben, da
 * Feedback mehrere/keine Subkategorie gleichzeitig betreffen kann.
 * REIN informativ, KEIN automatischer Trigger - der Haendler sieht nur, wo
 * Kunden unzufrieden waren, und entscheidet selbst, was er daraus macht
 * (z. B. ueber das Subkategorie-Dropdown oben die zugehoerige Kausalkette
 * pruefen). js/causal-chain.js (renderNegativeFeedback()/
 * loadNegativeFeedback()) befuellt/blendet ein - bleibt komplett
 * verborgen, wenn kein negatives Feedback vorliegt.
 *
 * 401-ohne-Geheimnis-Schutz: gleiches Prinzip wie
 * admin/settings-page.php/js/settings.js loadState() - ein Mandant ohne
 * lokal gespeichertes api_secret bekommt von der Kern-API einen erwarteten
 * 401 (kein echtes Problem, siehe dortiger Docblock), zeigt hier aber
 * ANDERS als auf der Einstellungsseite (die den Einrichten-Button/-Ablauf
 * selbst besitzt) nur einen freundlichen Hinweis MIT direktem Tab-Wechsel
 * zur Einstellungsseite (#ki-berater-causal-chain-api-secret-hint unten,
 * js/causal-chain.js loadSubcategories()) statt der rohen "(HTTP 401)"-
 * Fehlermeldung.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

// Hoechstens so viele Produkte je zugeordneter externer Kategorie werden
// ueberhaupt als Kandidaten geholt (WooCommerce-Query-Limit) - benannt, da
// die Kandidaten-Auswahl (siehe unten) darauf angewiesen ist, dass jede
// Kategorie mehrere Kandidaten liefert, nicht nur einen.
const KI_BERATER_CAUSAL_CHAIN_PRODUCTS_PER_CATEGORY = 5;

// Standard-Obergrenze fuer die insgesamt angezeigten Kandidaten (Haendler
// kann per Checkbox weiter einschraenken, siehe js/causal-chain.js) - "bis
// zu 10-15 Stueck", hier am oberen Ende, da der Haendler ja
// noch selbst abwaehlen kann.
const KI_BERATER_CAUSAL_CHAIN_MAX_CANDIDATE_PRODUCTS = 15;

add_action( 'wp_ajax_ki_berater_fetch_causal_chain_sample_products', 'ki_berater_ajax_fetch_causal_chain_sample_products' );

/**
 * Verteilt Kandidaten aus mehreren Kategorien (Kategorie-ID -> Produktliste)
 * per Round-Robin (1 Produkt je Kategorie pro Runde) auf $max_total, statt
 * global zu mischen und zu kappen - ein reiner shuffle()+Kappung koennte per
 * Zufall fast alle Slots an eine grosse Kategorie vergeben und andere
 * komplett verdraengen. Round-Robin garantiert, dass jede Kategorie mit
 * Kandidaten auch im Ergebnis vertreten ist, solange $max_total gross genug
 * ist (moeglichst breit gestreut statt nur aus der ersten/groessten
 * Kategorie). Kategorien mit weniger Kandidaten fallen in
 * spaeteren Runden einfach heraus, ohne die Verteilung zu stoeren.
 */
function ki_berater_distribute_candidates_round_robin( $products_per_category, $max_total ) {
	$queues = array_values(
		array_filter(
			$products_per_category,
			function ( $queue ) {
				return ! empty( $queue );
			}
		)
	);
	$distributed = array();

	while ( ! empty( $queues ) && count( $distributed ) < $max_total ) {
		foreach ( $queues as &$queue ) {
			$distributed[] = array_shift( $queue );
			if ( count( $distributed ) >= $max_total ) {
				break;
			}
		}
		unset( $queue );

		$queues = array_values(
			array_filter(
				$queues,
				function ( $queue ) {
					return ! empty( $queue );
				}
			)
		);
	}

	return $distributed;
}

/**
 * Beispielprodukt-KANDIDATEN fuer die externen Kategorien EINER Subkategorie
 * (siehe GET /subcategories/{id}/external-categories, aufgerufen vor diesem
 * AJAX-Request in js/causal-chain.js) - der Haendler waehlt daraus per
 * Checkbox-Liste aus, BEVOR ueberhaupt ein Kausalketten-Entwurf angefordert
 * wird (siehe js/causal-chain.js, loadCandidates()/performDraft()). Nutzt
 * ki_berater_fetch_sample_products() aus category-analysis-page.php wieder
 * (bereits geladen, siehe ki-berater.php) statt die WooCommerce-Abfrage zu
 * duplizieren. Jedes Kandidat-Produkt bekommt zusaetzlich external_category_id
 * mit (fuer die "Herkunftskategorie"-Anzeige im Frontend - kein Teil von
 * ShopProductIn, wird vor POST /causal-chains/draft dort wieder entfernt).
 */
function ki_berater_ajax_fetch_causal_chain_sample_products() {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_send_json_error( array( 'message' => __( 'You do not have permission to do this.', 'dtpm-ai-sale-assistant-woocommerce' ) ), 403 );
	}

	check_ajax_referer( 'ki_berater_fetch_causal_chain_sample_products', 'nonce' );

	// wp_unslash() VOR sanitize_text_field()
	// (WordPress fuegt bei $_GET/$_POST automatisch Slashes vor Anfuehrungszeichen
	// ein - ohne wp_unslash() bliebe ein z. B. per Freitext eingegebener
	// Anfuehrungszeichen-Wert falsch escaped) - gleiches Muster wie bereits beim
	// Einzelwert-Fall weiter unten in dieser Datei (search).
	// Sanitizing erfolgt eine Zeile weiter unten via array_map( 'sanitize_text_field', ... ) fuer das gesamte
	// Array; der Sniff erkennt nur direkt um den $_GET-Zugriff stehende Sanitizing-Aufrufe, nicht die
	// array_map()-Variante fuer Array-Werte.
	// phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- siehe Kommentar oben
	$category_ids = isset( $_GET['category_ids'] ) ? (array) wp_unslash( $_GET['category_ids'] ) : array();
	$category_ids = array_map( 'sanitize_text_field', $category_ids );

	if ( empty( $category_ids ) ) {
		wp_send_json_success( array( 'sampleProducts' => array() ) );
	}

	$categories = array_map(
		function ( $category_id ) {
			return array( 'id' => $category_id );
		},
		$category_ids
	);

	$products_per_category = ki_berater_fetch_sample_products(
		$categories,
		KI_BERATER_CAUSAL_CHAIN_PRODUCTS_PER_CATEGORY
	);

	foreach ( $products_per_category as $category_id => $products ) {
		foreach ( $products as $index => $product ) {
			$products_per_category[ $category_id ][ $index ]['external_category_id'] = $category_id;
		}
	}

	$candidates = ki_berater_distribute_candidates_round_robin(
		$products_per_category,
		KI_BERATER_CAUSAL_CHAIN_MAX_CANDIDATE_PRODUCTS
	);

	wp_send_json_success( array( 'sampleProducts' => $candidates ) );
}

// Mindestlaenge fuer die Freitextsuche ("Weitere Produkte suchen") - JS
// loest den Request ohnehin erst ab dieser Laenge aus (siehe
// js/causal-chain.js, handleSearchInput()), serverseitig hier zusaetzlich
// geprueft, falls der AJAX-Endpunkt direkt aufgerufen wird.
const KI_BERATER_CAUSAL_CHAIN_SEARCH_MIN_LENGTH = 3;
const KI_BERATER_CAUSAL_CHAIN_SEARCH_LIMIT = 10;

add_action( 'wp_ajax_ki_berater_search_causal_chain_products', 'ki_berater_ajax_search_causal_chain_products' );

/**
 * Freitextsuche ueber den KOMPLETTEN Produktkatalog (nicht auf die
 * zugeordneten externen Kategorien beschraenkt, anders als
 * ki_berater_ajax_fetch_causal_chain_sample_products() oben) - fuer
 * "Weitere Produkte suchen" unterhalb der Kandidaten-Checkbox-Liste (siehe
 * js/causal-chain.js). Analoges Muster zu den anderen AJAX-Handlern hier,
 * aber wc_get_products(['s' => ...]) statt Kategorie-Filter. Herkunfts-
 * kategorie wird best-effort mitgeliefert (erste zugeordnete
 * product_cat-Taxonomie, falls vorhanden) - Treffer aus der Volltextsuche
 * muessen keiner der bereits zugeordneten externen Kategorien angehoeren.
 *
 * SKU-Lookup fuer Coverage-Gap-Kandidaten: wc_get_products() mit 's'
 * durchsucht NUR Titel/Inhalt/Auszug - NICHT die Artikelnummer (SKU).
 * syncCoverageGapCandidates() (js/causal-chain.js) sucht hier aber gezielt
 * nach exakten SKUs (z. B. "192433" oder "amont_LUST"), die eine reine
 * Namens-/Inhaltssuche nie findet. Deshalb ZUERST ein exakter SKU-Abgleich per
 * wc_get_product_id_by_sku() (findet SOWOHL einfache Produkte ALS AUCH
 * Variationen, durchsucht postmeta._sku direkt statt post_title/-content) -
 * nur falls das KEINEN Treffer liefert, laeuft die
 * Namens-/Inhaltssuche weiter. "Weitere Produkte suchen" (manuelle
 * Eingabe eines Produktnamens durch den Haendler, siehe Platzhaltertext
 * in causal-chain.js) bleibt dadurch unbeeintraechtigt - ein Produktname trifft
 * praktisch nie zufaellig exakt eine SKU.
 */
function ki_berater_ajax_search_causal_chain_products() {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_send_json_error( array( 'message' => __( 'You do not have permission to do this.', 'dtpm-ai-sale-assistant-woocommerce' ) ), 403 );
	}

	check_ajax_referer( 'ki_berater_search_causal_chain_products', 'nonce' );

	$search_term = isset( $_GET['search'] ) ? sanitize_text_field( wp_unslash( $_GET['search'] ) ) : '';

	if ( strlen( $search_term ) < KI_BERATER_CAUSAL_CHAIN_SEARCH_MIN_LENGTH || ! function_exists( 'wc_get_products' ) ) {
		wp_send_json_success( array( 'products' => array() ) );
	}

	$products = array();
	if ( function_exists( 'wc_get_product_id_by_sku' ) ) {
		$product_id_by_sku = wc_get_product_id_by_sku( $search_term );
		if ( $product_id_by_sku ) {
			$product_by_sku = wc_get_product( $product_id_by_sku );
			if ( $product_by_sku && 'publish' === $product_by_sku->get_status() ) {
				$products = array( $product_by_sku );
			}
		}
	}

	if ( empty( $products ) ) {
		$products = wc_get_products(
			array(
				's'      => $search_term,
				'limit'  => KI_BERATER_CAUSAL_CHAIN_SEARCH_LIMIT,
				'status' => 'publish',
			)
		);
	}

	$results = array();
	foreach ( $products as $product ) {
		$attributes = array();
		foreach ( $product->get_attributes() as $attribute_name => $attribute ) {
			$attributes[ wc_attribute_label( $attribute_name ) ] = $product->get_attribute( $attribute_name );
		}

		$category_names = wp_get_post_terms( $product->get_id(), 'product_cat', array( 'fields' => 'names' ) );
		$category_name  = ( ! is_wp_error( $category_names ) && ! empty( $category_names ) ) ? $category_names[0] : '';

		$results[] = array(
			'sku'             => $product->get_sku() ? $product->get_sku() : (string) $product->get_id(),
			'vaterprodukt_id' => (string) $product->get_id(),
			'name'            => $product->get_name(),
			'attributes'      => (object) $attributes,
			'price'           => (float) $product->get_price(),
			// Kein external_category_id (kommt nicht aus einer der
			// zugeordneten externen Kategorien) - category_name uebernimmt
			// hier die Anzeige-Rolle, siehe js/causal-chain.js.
			'category_name'   => $category_name,
		);
	}

	wp_send_json_success( array( 'products' => $results ) );
}

function ki_berater_render_causal_chain_page() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}

	// Tenant-Selbstregistrierung: keine
	// manuelle Eingabe, ID kommt aus der Aktivierung. Fehlt sie, zeigt
	// ki_berater_maybe_show_connection_notice() (ki-berater.php) bereits
	// den Hinweis - die Seite selbst wird dann nicht geladen.
	$tenant_id = get_option( 'ki_berater_tenant_id' );
	if ( ! $tenant_id ) {
		return;
	}

	wp_enqueue_script(
		'ki-berater-causal-chain',
		KI_BERATER_PLUGIN_URL . 'admin/js/causal-chain.js',
		array(),
		KI_BERATER_VERSION,
		true
	);

	wp_localize_script(
		'ki-berater-causal-chain',
		'kiBeraterCausalChainConfig',
		array(
			'apiUrl'    => KI_BERATER_API_URL,
			'tenantId'  => $tenant_id,
			// Siehe admin/settings-page.php fuer die Begruendung.
			'apiSecret' => get_option( 'ki_berater_api_secret' ),
			// get_bloginfo('language') statt get_locale() - Letzteres liefert im
			// wp-admin-Kontext seit WP 4.7 die persoenliche Spracheinstellung des
			// eingeloggten Benutzers, NICHT die tatsaechliche Website-Sprache
			// (siehe admin/js/causal-chain.js draftCausalChain()).
			'sprache'   => get_bloginfo( 'language' ),
			// Fuer die Beispielprodukt-Beschaffung beim Entwurf (siehe oben) -
			// per AJAX statt direktem WooCommerce-Zugriff aus der Kern-API.
			'ajaxUrl'                   => admin_url( 'admin-ajax.php' ),
			'fetchSampleProductsAction' => 'ki_berater_fetch_causal_chain_sample_products',
			'fetchSampleProductsNonce'  => wp_create_nonce( 'ki_berater_fetch_causal_chain_sample_products' ),
			// Fuer "Weitere Produkte suchen" (siehe oben, ki_berater_ajax_search_causal_chain_products()).
			'searchProductsAction' => 'ki_berater_search_causal_chain_products',
			'searchProductsNonce'  => wp_create_nonce( 'ki_berater_search_causal_chain_products' ),
			// ALLE sichtbaren Text-Literale aus admin/js/causal-chain.js
			// extrahiert - siehe frontend/chat-widget.php Docblock fuer
			// dieselbe Begruendung/dasselbe Muster. stageHeading* sind die
			// verstaendlichen Ueberschriften fuer STAGE_HEADINGS (js) - deren
			// SCHLUESSEL (die rohen LLM-generierten Stufennamen wie
			// "intrinsische Eigenschaft") bleiben bewusst UNUEBERSETZT, die
			// muessen exakt mit dem Output von core/tracking/causal_chain.py
			// uebereinstimmen.
			'strings'              => array(
				'subcategoriesLoadFailed'          => __( 'Subcategories could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'relatedCategoriesLoadFailed'      => __( 'Related categories could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'causalChainStateLoadFailed'       => __( 'Causal chain status could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'coverageCheckLoadFailed'          => __( 'Coverage check could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'customerFeedbackLoadFailed'       => __( 'Customer feedback could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'draftFailed'                      => __( 'Draft failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'draftIncomplete'                  => __( 'The AI draft was incomplete. Please request the draft again.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'questionGenerationFailed'         => __( 'Question generation failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'saveFailed'                       => __( 'Saving failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Stapel-Entwurf (30.11.2026), siehe js/causal-chain.js.
				'batchButton'                      => __( 'Create drafts for all open subcategories', 'dtpm-ai-sale-assistant-woocommerce' ),
				'batchCollectingPrefix'            => __( 'Collecting example products: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'batchStarted'                     => __( 'The drafts are being created in the background. You can leave this page - the review list updates itself.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'batchAlreadyRunning'              => __( 'Drafts are already being created for this shop. Please wait until they are finished.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'batchFailed'                      => __( 'The batch draft could not be started (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'batchNothingToDo'                 => __( 'All open subcategories already have a draft.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'batchSkippedPrefix'               => __( 'Skipped because no example products were found: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'batchSkippedSuffix'               => __( '. Please create these drafts individually.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'batchSummaryReady'                => __( 'Ready for review: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'batchSummaryRunning'              => __( 'Still being drafted: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'batchSummaryFailed'               => __( 'Failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'reviewDraft'                      => __( 'Review', 'dtpm-ai-sale-assistant-woocommerce' ),
				'draftStatusWaiting'               => __( 'waiting', 'dtpm-ai-sale-assistant-woocommerce' ),
				'draftStatusRunning'               => __( 'being drafted', 'dtpm-ai-sale-assistant-woocommerce' ),
				'draftStatusReady'                 => __( 'draft ready', 'dtpm-ai-sale-assistant-woocommerce' ),
				'draftStatusFailed'                => __( 'failed - please create this draft individually', 'dtpm-ai-sale-assistant-woocommerce' ),
				'discardFailed'                    => __( 'The draft could not be discarded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'draftDiscarded'                   => __( 'Draft discarded.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'draftsLoadFailed'                 => __( 'The drafts could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'sampleProductsLoadFailed'         => __( 'Example products could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'sampleProductsLoadFailedGeneric'  => __( 'Example products could not be loaded.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'productSearchFailed'              => __( 'Product search failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'productSearchFailedGeneric'       => __( 'Product search failed.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'productSearchFailedPrefix'        => __( 'Product search failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'pleaseSelect'                     => __( 'Please select...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'withoutSubcategory'               => __( 'Without subcategory', 'dtpm-ai-sale-assistant-woocommerce' ),
				'negativeRatingSingular'           => __( 'negative rating', 'dtpm-ai-sale-assistant-woocommerce' ),
				'negativeRatingPlural'             => __( 'negative ratings', 'dtpm-ai-sale-assistant-woocommerce' ),
				'noShortSummaryYet'                => __( 'No short summary yet - "Redraft" creates one automatically, or enter it here directly.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'stageHeadingIntrinsic'            => __( 'What determines the basic character?', 'dtpm-ai-sale-assistant-woocommerce' ),
				'stageHeadingModifiers'            => __( 'What additionally influences the outcome?', 'dtpm-ai-sale-assistant-woocommerce' ),
				'stageHeadingProcessing'           => __( 'How does it all work together?', 'dtpm-ai-sale-assistant-woocommerce' ),
				'stageHeadingResult'               => __( 'What do we ultimately recommend to the customer?', 'dtpm-ai-sale-assistant-woocommerce' ),
				'versionInfoPrefix'                => __( 'Version ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'versionInfoMiddle'                => __( ', last updated on ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'unknownTime'                      => __( 'an unknown time', 'dtpm-ai-sale-assistant-woocommerce' ),
				'newDraftNotSaved'                 => __( 'New draft - not saved yet.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'noMatches'                        => __( 'No matches.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'searching'                        => __( 'Searching...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'loadingSavedState'                => __( 'Loading saved status...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'stateLoadFailedPrefix'            => __( 'Status could not be loaded: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'loadingSampleProducts'            => __( 'Loading example products...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'noWooCommerceCategoriesAssigned'  => __( 'No WooCommerce categories assigned to this subcategory - please check the Category Analysis first.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'noSampleProductsFound'            => __( 'No example products found in the assigned WooCommerce categories.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'sampleProductsLoadFailedPrefix'   => __( 'Example products could not be loaded: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'pleaseSelectAtLeastOneSampleProduct' => __( 'Please select at least one example product.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'drafting'                         => __( 'Drafting...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'draftingWithPrefix'               => __( 'Creating draft with ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'draftingWithMiddle'               => __( ' of ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'draftingWithSuffix'               => __( ' selected products...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'draftFailedPrefix'                => __( 'Draft failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'confirmRedraft'                   => __( 'Really redraft? Unsaved changes to the current view will be lost.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'noCausalChainToSave'              => __( 'No causal chain available to save.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'saving'                           => __( 'Saving...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'causalChainSavedPrefix'           => __( 'Causal chain saved (version ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'saveFailedPrefix'                 => __( 'Saving failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'generating'                       => __( 'Generating...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'questionGenerationFailedPrefix'   => __( 'Question generation failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'overviewLoadFailed'               => __( 'Overview could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Der Button ersetzt IMMER die bisherigen Fragen (nicht nur beim
				// allerersten Mal) - die Meldung sagt das ausdruecklich, statt
				// nur "generated and saved" zu melden.
				'sampleQuestionsGeneratedSuffix'   => __( ' example question(s) generated - the suggestions above have been updated.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'noSampleQuestionsYet'             => __( 'No example questions saved yet.', 'dtpm-ai-sale-assistant-woocommerce' ),
				// renderCoverageHint() (js/causal-chain.js) haengt die Beleg-SKUs
				// einer Abdeckungsluecke an.
				'coverageGapExamplesPrefix'        => __( ' (examples: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'coverageGapExamplesSuffix'        => __( ')', 'dtpm-ai-sale-assistant-woocommerce' ),
				// handleSearchResultClick(): Duplikat-Warnung.
				'productAlreadyInListSuffix'       => __( '" is already in the list.', 'dtpm-ai-sale-assistant-woocommerce' ),
			),
		)
	);
	?>
		<div class="kb-scope">
			<div class="mx-auto max-w-[1500px] px-4 py-6 sm:px-6">

				<div class="flex flex-wrap items-start justify-between gap-4 mb-6">
					<div>
						<h2 class="font-semibold tracking-tight"><?php esc_html_e( 'Causal Chains', 'dtpm-ai-sale-assistant-woocommerce' ); ?></h2>
						<p class="text-sm leading-6 text-muted-foreground">
							<?php
							esc_html_e( 'Fuzzy causal chain/weighting per subcategory - independent of the hard compatibility rules and complementary-product relationships maintained elsewhere. Only a v1 draft per click, refinable afterwards iteratively over several versions. Your role is plausibility review ("does this match the real products I know?"), not subject-matter editing - small wording adjustments are enough.', 'dtpm-ai-sale-assistant-woocommerce' );
							?>
						</p>
					</div>
				</div>

				<p id="ki-berater-causal-chain-subcategory-picker" class="mb-4 max-w-md">
					<label for="ki-berater-causal-chain-subcategory-select" class="mb-1.5 block text-sm font-medium">
						<?php esc_html_e( 'Subcategory', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</label>
					<select
						id="ki-berater-causal-chain-subcategory-select"
						class="regular-text h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm"
					></select>
				</p>

				<p
					id="ki-berater-causal-chain-no-subcategories-hint"
					class="group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground mb-6"
					style="display:none;"
				>
					<em
						><?php esc_html_e( 'No subcategories yet - please run and save the Category Analysis first.', 'dtpm-ai-sale-assistant-woocommerce' ); ?></em
					>
				</p>

				<!-- 401-ohne-Geheimnis-Hinweis (siehe Docblock oben) - eingeblendet
				statt der Statusmeldung, NIE gleichzeitig mit ihr (siehe
				js/causal-chain.js loadSubcategories()). -->
				<div
					id="ki-berater-causal-chain-api-secret-hint"
					class="group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground mb-6"
					style="display:none;"
				>
					<?php esc_html_e( 'Please set up the API credentials on the settings page first.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					<button
						type="button"
						class="ki-berater-tab-trigger text-primary underline-offset-4 hover:underline font-medium"
						data-tab-target="ki-berater-tab-panel-settings"
					><?php esc_html_e( 'Go to settings page', 'dtpm-ai-sale-assistant-woocommerce' ); ?></button>
				</div>

				<!--
				"Noch offen"-Uebersicht: listet ALLE Subkategorien ohne
				bestaetigte Kausalkette, direkt beim Aufruf des Tabs sichtbar - noch VOR
				einer Subkategorie-Auswahl. Wird von js/causal-chain.js
				(renderOpenOverview()) befuellt und nur eingeblendet, wenn mindestens eine
				Subkategorie zutrifft (siehe dort), bleibt sonst komplett leer/versteckt.
				-->
				<div
					id="ki-berater-causal-chain-open-overview"
					class="group/alert relative grid w-full gap-1 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground mb-6"
					style="display:none;"
				>
					<p class="font-medium"><?php esc_html_e( 'Open', 'dtpm-ai-sale-assistant-woocommerce' ); ?></p>
					<ul id="ki-berater-causal-chain-open-overview-list" class="list-disc pl-5 space-y-0.5"></ul>
					<!--
					Stapel-Entwurf (Entscheidung DT 30.11.2026, siehe js/causal-chain.js):
					nur sichtbar, wenn die Kern-API die Stapel-Endpunkte kennt und offene
					Subkategorien ohne Entwurf existieren. Beschriftung samt Anzahl setzt das JS.
					-->
					<div id="ki-berater-causal-chain-batch" class="mt-2" style="display:none;">
						<button type="button" class="button button-primary group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/80 h-8 gap-1.5 px-2.5" id="ki-berater-causal-chain-batch-button">
							<?php esc_html_e( 'Create drafts for all open subcategories', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
						</button>
						<p class="text-muted-foreground mt-1">
							<?php esc_html_e( 'The drafts are created one after another in the background. You then review and approve each causal chain individually.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
						</p>
					</div>
				</div>

				<!--
				Pruefliste der Stapel-Entwuerfe: je Subkategorie Status und - sobald
				fertig - "Pruefen". Freigabe bleibt einzeln ("Speichern" je Kette).
				-->
				<div
					id="ki-berater-causal-chain-review"
					class="group/alert relative grid w-full gap-1 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground mb-6"
					style="display:none;"
				>
					<p class="font-medium"><?php esc_html_e( 'Drafts awaiting your approval', 'dtpm-ai-sale-assistant-woocommerce' ); ?></p>
					<p id="ki-berater-causal-chain-review-summary" class="text-muted-foreground"></p>
					<ul id="ki-berater-causal-chain-review-list" class="space-y-1"></ul>
				</div>

				<!--
				Kundenfeedback (KVP Mechanismus 2, siehe Docblock oben) - REIN
				informativ, KEIN automatischer "Neu entwerfen"-Trigger, gleiches
				Prinzip wie der Abdeckungs-Check-Hinweis weiter unten. Nur sichtbar,
				wenn tatsaechlich negatives Feedback vorliegt (siehe
				js/causal-chain.js renderNegativeFeedback()) - kein leerer Block.
				-->
				<div
					id="ki-berater-causal-chain-negative-feedback"
					class="group/alert relative grid w-full gap-1 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground mb-6"
					style="display:none;"
				>
					<p class="font-medium"><?php esc_html_e( 'Customer feedback', 'dtpm-ai-sale-assistant-woocommerce' ); ?></p>
					<p class="text-xs text-muted-foreground">
						<em
							><?php
							esc_html_e( 'Recent negatively rated conversations from the last 30 days, grouped by subcategory - purely informational, no automatic action. Select the affected subcategory above if needed to review its causal chain.', 'dtpm-ai-sale-assistant-woocommerce' );
							?></em
						>
					</p>
					<ul id="ki-berater-causal-chain-negative-feedback-list" class="list-disc pl-5 space-y-0.5"></ul>
				</div>

				<div id="ki-berater-causal-chain-status-message" style="display:none;"></div>

				<div id="ki-berater-causal-chain-content" class="max-w-3xl" style="display:none;">
					<div
						data-slot="card"
						class="group/card flex flex-col gap-4 overflow-hidden rounded-xl bg-card py-4 text-sm text-card-foreground ring-1 ring-foreground/10"
					>
						<div data-slot="card-header" class="px-4">
							<h3 class="text-base leading-snug font-medium"><?php esc_html_e( 'Fuzzy Causal Chain', 'dtpm-ai-sale-assistant-woocommerce' ); ?></h3>
							<p id="ki-berater-causal-chain-version-info" class="text-xs text-muted-foreground"></p>
						</div>

						<div data-slot="card-content" class="px-4 space-y-4">
							<p
								id="ki-berater-causal-chain-empty-hint"
								class="text-sm text-muted-foreground"
								style="display:none;"
							>
								<em><?php esc_html_e( 'No draft yet.', 'dtpm-ai-sale-assistant-woocommerce' ); ?></em>
							</p>

							<!--
							Navigations-Hinweis: erscheint NUR direkt nach einem erfolgreichen
							"Speichern" (POST /causal-chains/confirm, siehe js/causal-chain.js
							handleSaveButtonClick()). Dass bereits verarbeitete Produkte noch
							auf der vorherigen Version basieren, erklaert der DAUERHAFTE
							Hinweisblock auf der Produktabdeckung-Seite selbst
							(admin/content-page.php, #ki-berater-content-outdated-overview) -
							der bleibt (anders als dieser Hinweis hier) auch nach einem
							Tab-/Seitenwechsel sichtbar, bis tatsaechlich neu verarbeitet wurde. Die reine
							Direkt-Navigation bleibt trotzdem sinnvoll: der Haendler steht
							gerade schon auf dieser Seite, ein Klick spart das manuelle Suchen
							des richtigen Tabs. Der Link nutzt dieselbe generische
							.ki-berater-tab-trigger/data-tab-target-Kopplung wie die
							eigentlichen Tab-Buttons oben (siehe admin/dashboard-page.php +
							js/tabs.js) - kein Extra-Code in tabs.js noetig, es haengt hier nur
							ein weiteres Element mit derselben Klasse im DOM, tabs.js
							verkabelt es beim DOMContentLoaded automatisch mit.
							-->
							<div
								id="ki-berater-causal-chain-reprocess-hint"
								class="group/alert relative grid w-full gap-1 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground"
								style="display:none;"
							>
								<p class="text-xs text-muted-foreground">
									<?php
									printf(
										/* translators: %s: "Product Coverage" tab link */
										esc_html__( 'Causal chain saved - go to the %s page.', 'dtpm-ai-sale-assistant-woocommerce' ),
										'<button type="button" class="ki-berater-tab-trigger text-primary underline-offset-4 hover:underline font-medium" data-tab-target="ki-berater-tab-panel-content">'
										. esc_html__( 'Product Coverage', 'dtpm-ai-sale-assistant-woocommerce' )
										. '</button>'
									);
									?>
								</p>
							</div>

							<!--
							Abdeckungs-Check-Hinweis: rein informativ, KEIN automatischer "Neu entwerfen"-Trigger. Nur sichtbar,
							wenn der zuletzt gespeicherte Check (GET /causal-chains/coverage-check)
							tatsaechlich Luecken meldet - js/causal-chain.js
							(loadCoverageHint()/renderCoverageHint()) befuellt/blendet ein.
							-->
							<div
								id="ki-berater-causal-chain-coverage-hint"
								class="group/alert relative grid w-full gap-1 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground"
								style="display:none;"
							>
								<p class="font-medium"><?php esc_html_e( 'Possible coverage gaps detected', 'dtpm-ai-sale-assistant-woocommerce' ); ?></p>
								<p class="text-xs text-muted-foreground">
									<em
										><?php
										esc_html_e( 'The last automatic coverage check found product characteristics that this causal chain does not mention anywhere - purely informational, no automatic change.', 'dtpm-ai-sale-assistant-woocommerce' );
										?></em
									>
								</p>
								<ul id="ki-berater-causal-chain-coverage-hint-list" class="list-disc pl-5 space-y-0.5"></ul>
							</div>

							<!--
							Coverage-Gap-Kandidaten, unabhaengig von der
							Produktkandidaten-Sektion: eigenstaendiger, IMMER
							sichtbarer Block (unabhaengig davon, ob eine Kausalkette bereits
							bestaetigt ist oder gerade neu entworfen wird) - die
							Produktkandidaten-Sektion direkt darunter bleibt WEITERHIN nur
							waehrend eines laufenden Neuentwurfs sichtbar, ein bereits
							bestaetigter Stand zeigt sie gar nicht erst an. Haengte dieser
							Block an derselben Sichtbarkeit, waeren die Beispiel-SKUs beim
							(weitaus haeufigeren) "bereits bestaetigt"-Fall nie sichtbar - siehe
							js/causal-chain.js fuer die Aufloesung selbst
							(syncCoverageGapCandidates()/renderCoverageGapCandidates()).
							-->
							<div
								id="ki-berater-causal-chain-coverage-gap-candidates"
								class="group/alert relative grid w-full gap-1 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground mb-6"
								style="display:none;"
							>
								<p class="font-medium"><?php esc_html_e( 'Products affected by the coverage gaps', 'dtpm-ai-sale-assistant-woocommerce' ); ?></p>
								<p class="text-xs text-muted-foreground">
									<em
										><?php
										esc_html_e( 'Example products already looked up from the coverage check above - automatically added to the product candidate list below as soon as you click "Redraft".', 'dtpm-ai-sale-assistant-woocommerce' );
										?></em
									>
								</p>
								<ul id="ki-berater-causal-chain-coverage-gap-candidates-list" class="list-disc pl-5 space-y-0.5"></ul>
							</div>

							<div id="ki-berater-causal-chain-candidates-section" class="space-y-2" style="display:none;">
								<p class="text-sm font-medium"><?php esc_html_e( 'Product candidates', 'dtpm-ai-sale-assistant-woocommerce' ); ?></p>
								<p class="text-xs text-muted-foreground">
									<em
										><?php
										esc_html_e( 'All checked products are used for the causal chain draft - remove checkmarks as needed before clicking "Create draft".', 'dtpm-ai-sale-assistant-woocommerce' );
										?></em
									>
								</p>
								<div id="ki-berater-causal-chain-candidates" class="space-y-1"></div>

								<div>
									<label
										for="ki-berater-causal-chain-search-input"
										class="mb-1.5 block text-sm font-medium"
									>
										<?php esc_html_e( 'Search for more products', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
									</label>
									<input
										type="text"
										id="ki-berater-causal-chain-search-input"
										class="regular-text h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm placeholder:text-muted-foreground"
										placeholder="<?php echo esc_attr__( 'Enter product name (min. 3 characters)...', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
									/>
								</div>
								<div id="ki-berater-causal-chain-search-results" class="space-y-1"></div>
							</div>

							<div class="flex flex-wrap gap-2">
								<button
									type="button"
									class="button button-primary group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/80 h-8 gap-1.5 px-2.5"
									id="ki-berater-causal-chain-draft-button"
									style="display:none;"
								>
									<?php esc_html_e( 'Create draft', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</button>
								<button
									type="button"
									class="button group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 border-border bg-background hover:bg-muted hover:text-foreground h-8 gap-1.5 px-2.5"
									id="ki-berater-causal-chain-redraft-button"
									style="display:none;"
								>
									<?php esc_html_e( 'Redraft', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</button>
							</div>

							<!--
							Preistoleranz pro Subkategorie: eigenstaendige Einstellung der
							Subkategorie, unabhaengig vom Kausalketten-Entwurf selbst - wird
							trotzdem ueber denselben "Kausalkette speichern"-Button
							mitgeschickt (js/causal-chain.js, kein separater Speichern-Klick
							noetig). setPreistoleranzInputs() befuellt die Werte mit dem
							tatsaechlich gespeicherten Stand (Default -30/+10, siehe
							admin/causal_chains.py) - die value-Attribute hier sind nur der
							Ausgangswert, BEVOR ein Stand geladen wurde.
							-->
							<div class="flex flex-wrap gap-4">
								<p class="max-w-[180px]">
									<label
										for="ki-berater-causal-chain-preistoleranz-unten"
										class="mb-1.5 block text-sm font-medium"
									>
										<?php esc_html_e( 'Price tolerance below in %', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
										<?php
										ki_berater_render_tooltip_icon(
											__( 'How far below the price the customer had in mind a recommended product may still be, in percent.', 'dtpm-ai-sale-assistant-woocommerce' )
										);
										?>
									</label>
									<input
										type="number"
										id="ki-berater-causal-chain-preistoleranz-unten"
										class="regular-text h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm"
										value="-30"
										<?php // Das <label for> traegt zusaetzlich den Tooltip-Text - explizites aria-label haelt die Barrierefreiheits-Bezeichnung sauber (siehe admin/settings-page.php fuer dieselbe Begruendung). ?>
										aria-label="<?php echo esc_attr__( 'Price tolerance below in %', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
									/>
								</p>
								<p class="max-w-[180px]">
									<label
										for="ki-berater-causal-chain-preistoleranz-oben"
										class="mb-1.5 block text-sm font-medium"
									>
										<?php esc_html_e( 'Price tolerance above in %', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
										<?php
										ki_berater_render_tooltip_icon(
											__( 'How far above the price the customer had in mind a recommended product may still be, in percent.', 'dtpm-ai-sale-assistant-woocommerce' )
										);
										?>
									</label>
									<input
										type="number"
										id="ki-berater-causal-chain-preistoleranz-oben"
										class="regular-text h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm"
										value="10"
										<?php // Siehe aria-label-Kommentar beim "unten"-Feld oben. ?>
										aria-label="<?php echo esc_attr__( 'Price tolerance above in %', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
									/>
								</p>
							</div>

							<!--
							Entwurfs-Hinweis: erscheint NUR nach einem frischen, noch NICHT
							gespeicherten Entwurf ("Entwurf erstellen"/"Neu entwerfen", siehe
							js/causal-chain.js renderDraft()) - verschwindet automatisch, sobald
							ein tatsaechlich gespeicherter Stand angezeigt wird (renderState(),
							egal ob initial geladen oder direkt nach einem erfolgreichen
							"Speichern"-Klick). Bewusst deutlich sichtbar (border-primary/
							bg-primary statt des unauffaelligeren bg-card der uebrigen
							Hinweis-Bloecke hier) - ein Entwurf, der versehentlich fuer bereits
							aktiv gehalten wird, waere sonst nicht offensichtlich genug.
							-->
							<div
								id="ki-berater-causal-chain-draft-hint"
								class="group/alert relative grid w-full gap-0.5 rounded-lg border border-primary bg-primary/10 px-2.5 py-2 text-left text-sm"
								style="display:none;"
							>
								<?php
								printf(
									/* translators: %s: bold "This is a draft" lead-in */
									esc_html__( '%s - it only becomes active once you click "Save".', 'dtpm-ai-sale-assistant-woocommerce' ),
									'<strong>' . esc_html__( 'This is a draft', 'dtpm-ai-sale-assistant-woocommerce' ) . '</strong>'
								);
								?>
							</div>

							<div
								id="ki-berater-causal-chain-batch-draft-hint"
								class="group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm"
								style="display:none;"
							>
								<?php esc_html_e( 'This draft was created in the batch from automatically selected example products. Check it, adjust the wording if necessary and approve it with "Save" - or create it again with your own product selection via "Redraft".', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
							</div>

							<div id="ki-berater-causal-chain-stages" class="space-y-4"></div>

							<div>
								<button
									type="button"
									class="button button-primary group/button inline-flex w-full shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 border-border bg-background hover:bg-muted hover:text-foreground h-8 gap-1.5 px-2.5"
									id="ki-berater-causal-chain-save-button"
									style="display:none;"
								>
									<?php esc_html_e( 'Save causal chain', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</button>
								<div class="flex flex-wrap gap-2 mt-2">
									<button type="button" class="button group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 border-border bg-background hover:bg-muted hover:text-foreground h-8 gap-1.5 px-2.5" id="ki-berater-causal-chain-discard-draft-button" style="display:none;">
										<?php esc_html_e( 'Discard draft', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
									</button>
									<button type="button" class="button group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 border-border bg-background hover:bg-muted hover:text-foreground h-8 gap-1.5 px-2.5" id="ki-berater-causal-chain-next-draft-button" style="display:none;">
										<?php esc_html_e( 'Next draft', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
									</button>
								</div>
							</div>

							<!--
							Manueller "Fragen jetzt generieren"-Button: IMMER sichtbar, sobald
							eine Kausalkette bereits bestaetigt ist (state.version !== null,
							siehe js/causal-chain.js shouldShowGenerateSampleQuestionsButton()),
							damit ein Haendler bestehende Vorschlaege jederzeit aktualisieren
							kann, nicht nur einmalig fuer eine noch fragen-lose Kette. Die
							Liste oben zeigt IMMER den zuletzt gespeicherten Stand (aus GET
							/causal-chains/state bzw. direkt nach einem Klick aus der
							Server-Antwort, siehe renderSampleQuestionsList()) - ein Klick auf
							den Button ERSETZT sie vollstaendig durch neu generierte Fragen.
							-->
							<div id="ki-berater-causal-chain-sample-questions-row" style="display:none;">
								<p class="mb-1.5 text-sm font-medium">
									<?php esc_html_e( 'Example questions shown proactively in the chat widget', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</p>
								<ul id="ki-berater-causal-chain-sample-questions-list" class="mb-2 list-disc pl-5 space-y-0.5 text-sm"></ul>
								<button
									type="button"
									class="button group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 border-border bg-background hover:bg-muted hover:text-foreground h-8 gap-1.5 px-2.5"
									id="ki-berater-causal-chain-generate-sample-questions-button"
								>
									<?php esc_html_e( 'Generate questions now', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</button>
								<p class="mt-1.5 text-xs text-muted-foreground">
									<?php esc_html_e( 'Generates new clickable example questions for this subcategory, suggested in the chat widget when first opened - replaces the suggestions shown above.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</p>
							</div>
						</div>

						<div data-slot="card-footer" class="flex items-center rounded-b-xl border-t bg-muted/50 p-4 text-xs text-muted-foreground">
							<strong class="mr-1 text-foreground"><?php esc_html_e( 'Sources:', 'dtpm-ai-sale-assistant-woocommerce' ); ?></strong>
							<!-- Reiner Anzeigetext, kein Eingabefeld - siehe js/causal-chain.js: der
							quellen-Wert kommt unveraendert aus dem geladenen/entworfenen Zustand
							(currentQuellen) und wird beim Speichern von DORT mitgeschickt, nicht aus
							einem Formularfeld ausgelesen. updateQuellenDisplay() setzt hier nur
							textContent, keine Inline-Styles - die Klassen bleiben deshalb (anders als
							beim status-message) dauerhaft wirksam. -->
							<span id="ki-berater-causal-chain-quellen-display" class="whitespace-pre-wrap"></span>
						</div>
					</div>
				</div>

			</div>
		</div>
	<?php
}
