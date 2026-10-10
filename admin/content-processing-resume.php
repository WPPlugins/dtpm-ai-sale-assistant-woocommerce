<?php
/**
 * Stuendlicher Fortsetzungs-Check fuer die Produktabdeckung-Verarbeitung
 * (Folgeauftrag "Zuverlaessigkeit der Produktabdeckung-Verarbeitung" TEIL B).
 *
 * Ausgangslage (siehe Diagnose desselben Auftrags): POST /content/process-
 * subcategory startet process_all_products() (admin/content.py) als FastAPI
 * BackgroundTask - das uebersteht das Schliessen des anfragenden Browser-Tabs,
 * NICHT aber einen kompletten Prozess-Absturz/-Neustart (Deployment, Crash)
 * mitten im Lauf. TEIL A (admin/content.py) faengt bereits JEDEN Fehler bei
 * EINEM Produkt/Paeckchen ab und macht mit dem Rest weiter - was NICHT
 * abgefangen werden kann, ist der Prozess selbst, der mitten im Lauf
 * verschwindet. Genau DAS faengt dieser Cron ab: er erkennt eine
 * Subkategorie, die sichtbar ANGEFANGEN, aber nicht fertig verarbeitet wurde,
 * und stoesst die Verarbeitung der VERBLEIBENDEN Produkte erneut an - ohne
 * dass der Haendler die Seite erneut oeffnen und selbst klicken muesste.
 *
 * Abgrenzung "angefangen, aber nicht fertig" vs. "noch nie gestartet"
 * (WICHTIG, verhindert unerwuenschtes automatisches Erst-Verarbeiten): eine
 * Subkategorie mit bestaetigter Kausalkette, aber processed_count=0 (GET
 * /content/overview, admin/content.py) wurde noch NIE verarbeitet - der
 * Haendler hat "Verbleibende verarbeiten" schlicht noch nicht geklickt. Ein
 * automatischer Erst-Start waere unerwuenschtes, unangefordertes Verhalten
 * (loest Claude-/Mistral-Kosten fuer eine Subkategorie aus, die der Haendler
 * vielleicht noch gar nicht freigeben wollte). Dieser Cron greift deshalb
 * NUR bei 0 < processed_count < total - ein Anfang ist sichtbar gemacht
 * worden, aber noch nicht abgeschlossen. Einzige (bewusst akzeptierte)
 * Luecke: ein Absturz VOR dem allerersten erfolgreich verarbeiteten Produkt
 * (processed_count bleibt 0) wird dadurch NICHT erkannt - nach TEIL A (jeder
 * Paeckchen-/Produktfehler wird abgefangen, nicht nur ein kompletter
 * Prozess-Absturz) ist das ein sehr viel selteneres Ereignis als vorher, aber
 * theoretisch weiterhin moeglich. Ohne einen eigenen "Verarbeitung X um Y Uhr
 * gestartet"-Zeitstempel (den es aktuell nirgends gibt) laesst sich dieser
 * Fall nicht von "noch nie gestartet" unterscheiden - ein groesserer,
 * eigener Schema-Auftrag, hier bewusst nicht mitgezogen.
 *
 * Kein eigener Endpunkt/keine eigene Zaehl-Logik auf Kern-API-Seite noetig:
 * dieser Cron nutzt ausschliesslich bereits bestehende Endpunkte (GET
 * /content/overview, GET /content/state, POST /content/process-subcategory)
 * exakt so, wie es der "Verbleibende verarbeiten"-Button in js/content.js
 * client-seitig ohnehin schon tut - nur eben automatisch statt auf einen
 * Klick zu warten.
 *
 * Bewusst STUENDLICH (natives WordPress-Intervall, kein eigener
 * cron_schedules-Filter wie beim woechentlichen Abdeckungs-Check noetig) -
 * deutlich haeufiger als der taegliche Lagerstatus-Sync/woechentliche
 * Abdeckungs-Check (admin/availability-sync.php), weil ein stehengebliebener
 * Verarbeitungslauf fuer den Haendler sichtbar unvollstaendige Produktabdeckung
 * bedeutet - je laenger das unbemerkt bleibt, desto laenger liefert die
 * Produktsuche fuer die betroffenen Produkte keine Treffer.
 *
 * Akzeptierter Kompromiss (bewusst KEIN Backoff/Max-Versuche): ein Produkt,
 * das dauerhaft (nicht nur voruebergehend) fehlschlaegt, wird bei JEDEM
 * stuendlichen Lauf erneut versucht, solange die Subkategorie insgesamt noch
 * unvollstaendig ist - kostet wiederholt Claude-/Mistral-Aufrufe fuer
 * denselben Fehlschlag. Das ist die einfachste, robusteste Umsetzung ohne
 * einen weiteren, selbst zu pflegenden Zustand ("wie oft wurde SKU X schon
 * erfolglos versucht") - bei tatsaechlich haeufig wiederkehrenden
 * Dauerfehlern sind die failed_skus-Log-Eintraege in admin/content.py
 * (process_all_products()) die richtige Stelle, das zu bemerken.
 *
 * Kapselungsregel (ARCHITECTURE.md Abschnitt 2): Registrierung
 * (wp_schedule_event()) und Deregistrierung des Cron-Jobs passiert in
 * ki-berater.php bei Plugin-Aktivierung/-Deaktivierung, ruft aber die
 * Funktionen dieser Datei auf - gleiches Prinzip wie admin/availability-sync.php/
 * admin/testmonat-check.php. Braucht ki_berater_fetch_content_products_for_category()
 * aus admin/content-page.php (Fund 09.10.2026, siehe
 * ki_berater_resume_content_processing_for_subcategory() unten fuer die volle
 * Begruendung) - deshalb erst NACH dieser Datei in ki-berater.php eingebunden
 * (siehe dort).
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const KI_BERATER_CONTENT_PROCESSING_RESUME_CRON_HOOK = 'ki_berater_resume_content_processing';

/**
 * Bei Plugin-Aktivierung aufgerufen (siehe ki-berater.php,
 * ki_berater_activate()) - registriert den stuendlichen Fortsetzungs-Check-
 * Cron-Job, falls noch nicht geschehen. Gleiches wp_next_scheduled()-Guard-
 * Prinzip wie die uebrigen ki_berater_schedule_*()-Funktionen.
 */
function ki_berater_schedule_content_processing_resume() {
	if ( ! wp_next_scheduled( KI_BERATER_CONTENT_PROCESSING_RESUME_CRON_HOOK ) ) {
		wp_schedule_event( time(), 'hourly', KI_BERATER_CONTENT_PROCESSING_RESUME_CRON_HOOK );
	}
}

/**
 * Bei Plugin-Deaktivierung aufgerufen (siehe ki-berater.php,
 * ki_berater_deactivate()) - Gegenstueck zu
 * ki_berater_schedule_content_processing_resume().
 */
function ki_berater_unschedule_content_processing_resume() {
	wp_clear_scheduled_hook( KI_BERATER_CONTENT_PROCESSING_RESUME_CRON_HOOK );
}

/**
 * Der eigentliche Cron-Callback (siehe ki-berater.php, add_action() auf
 * KI_BERATER_CONTENT_PROCESSING_RESUME_CRON_HOOK). Ermittelt ALLE
 * Subkategorien mit bestaetigter Kausalkette UND bereits begonnener, aber
 * noch nicht abgeschlossener Verarbeitung per GET /content/overview (EIN
 * Sammelaufruf statt N einzelner Abfragen) und stoesst deren Fortsetzung
 * einzeln an. Ein Fehlschlag bei EINER Subkategorie darf die uebrigen nicht
 * verhindern (siehe ki_berater_resume_content_processing_for_subcategory(),
 * gibt nur still zurueck statt zu werfen) - gleiches Prinzip wie
 * ki_berater_run_availability_sync()/ki_berater_run_coverage_check() in
 * admin/availability-sync.php.
 */
function ki_berater_run_content_processing_resume() {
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

	$overview = ki_berater_fetch_content_overview_for_resume( $tenant_id );

	foreach ( $overview as $item ) {
		// empty() auf processed_count schliesst GENAU den Fall aus, den wir
		// nicht wollen: 0 verarbeitete Produkte heisst "noch nie gestartet",
		// siehe Docblock oben - kein automatischer Erst-Start.
		if ( empty( $item['subcategory_id'] ) || empty( $item['processed_count'] ) ) {
			continue;
		}

		ki_berater_resume_content_processing_for_subcategory(
			$item['subcategory_id'],
			$tenant_id,
			(int) $item['processed_count']
		);
	}
}

/**
 * GET /content/overview (admin/content.py) - liefert processed_count je
 * Subkategorie MIT bestaetigter Kausalkette. Leeres Array bei jedem Fehler
 * (Netzwerk, Nicht-200, kaputtes JSON) - gleiches "lieber diesen einen Lauf
 * leer ausfallen lassen als den naechsten verhindern"-Prinzip wie
 * ki_berater_fetch_causal_chain_overview_for_sync() in
 * admin/availability-sync.php.
 */
function ki_berater_fetch_content_overview_for_resume( $tenant_id ) {
	$response = wp_remote_get(
		trailingslashit( KI_BERATER_API_URL ) . 'content/overview?tenant_id=' . rawurlencode( $tenant_id ),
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
 * GET /subcategories/{id}/external-categories (admin/subcategories.py) -
 * dupliziert statt aus admin/availability-sync.php importiert (kein
 * gemeinsames Hilfsmodul zwischen admin/*.php-Dateien, gleiches Prinzip wie
 * ueberall sonst in diesem Plugin). Gleiches Fehlerverhalten wie dort.
 */
function ki_berater_fetch_external_categories_for_resume( $subcategory_id, $tenant_id ) {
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
 * GET /content/state (admin/content.py) - liefert die bereits gespeicherten
 * Produkttexte/Dimensionen je SKU fuer EINE Subkategorie. null bei jedem
 * Fehler (statt eines leeren Arrays wie bei den uebrigen Fetch-Helfern hier:
 * ein leeres produkte-Array WAERE inhaltlich gueltig - "noch nichts
 * gespeichert" - und muss von einem tatsaechlichen Abfragefehler
 * unterscheidbar bleiben, siehe ki_berater_resume_content_processing_for_subcategory()
 * unten, das bei null NICHTS unternimmt, bei einem echten leeren Array aber
 * schon).
 */
function ki_berater_fetch_content_state_for_resume( $subcategory_id, $tenant_id ) {
	$response = wp_remote_get(
		trailingslashit( KI_BERATER_API_URL ) . 'content/state?subcategory_id=' . rawurlencode( $subcategory_id )
			. '&tenant_id=' . rawurlencode( $tenant_id ),
		array(
			'headers' => ki_berater_auth_headers(),
			'timeout' => 20,
		)
	);

	if ( is_wp_error( $response ) || 200 !== wp_remote_retrieve_response_code( $response ) ) {
		return null;
	}

	$body = json_decode( wp_remote_retrieve_body( $response ), true );
	return is_array( $body ) ? $body : null;
}

/**
 * GET /variation-attributes (admin/variation_attributes.py) - die
 * bestaetigten RELEVANTEN Variationsattribut-Namen einer Subkategorie,
 * dieselbe Berechnung (bestaetigt UND relevant) wie
 * fetchRelevantAttributeNames() in js/content.js fuer den Browser-Pfad
 * (Fund 09.10.2026, siehe ki_berater_resume_content_processing_for_subcategory()
 * unten). Leeres Array bei jedem Fehler (Netzwerk, Nicht-200, kaputtes
 * JSON) - dieselbe konservative "zaehlt wie nicht relevant"-Regel wie in
 * ki_berater_expand_variable_product_for_content() (admin/content-page.php):
 * erzeugt im Zweifel WENIGER statt mehr Varianten-Zeilen, nie mehr.
 */
function ki_berater_fetch_relevant_attribute_names_for_resume( $subcategory_id, $tenant_id ) {
	$response = wp_remote_get(
		trailingslashit( KI_BERATER_API_URL ) . 'variation-attributes?subcategory_id=' . rawurlencode( $subcategory_id )
			. '&tenant_id=' . rawurlencode( $tenant_id ),
		array(
			'headers' => ki_berater_auth_headers(),
			'timeout' => 20,
		)
	);

	if ( is_wp_error( $response ) || 200 !== wp_remote_retrieve_response_code( $response ) ) {
		return array();
	}

	$body = json_decode( wp_remote_retrieve_body( $response ), true );
	if ( ! is_array( $body ) ) {
		return array();
	}

	$relevant_attributes = array();
	foreach ( $body as $entry ) {
		if ( ! empty( $entry['bestaetigt'] ) && ! empty( $entry['relevant'] ) ) {
			$relevant_attributes[] = $entry['attribut'];
		}
	}
	return $relevant_attributes;
}

/**
 * Ermittelt fuer EINE als "angefangen, aber unvollstaendig" erkannte
 * Subkategorie (processed_count > 0, siehe ki_berater_run_content_processing_resume())
 * die aktuelle, vollstaendige WooCommerce-Produktliste, vergleicht sie gegen
 * die bereits gespeicherten SKUs (GET /content/state) und stoesst
 * POST /content/process-subcategory NUR fuer die tatsaechlich noch
 * fehlenden Produkte erneut an - exakt das, was
 * handleProcessRemainingButtonClick() in js/content.js beim manuellen Klick
 * ebenfalls tut, hier nur automatisch. Bricht bei jedem Zwischenschritt
 * still ab (return), gleiches "kein eigener Aufrufer/Fehlerkanal"-Prinzip
 * wie die uebrigen Cron-Callbacks in diesem Plugin.
 *
 * BUGFIX (Fund 09.10.2026, Abgleich Shopify-Projekt gegen Kern-API): bisher
 * ueber ki_berater_fetch_sample_products() (admin/category-analysis-page.php)
 * ermittelt - die liefert IMMER genau EINE Zeile je WooCommerce-Vaterprodukt
 * mit dessen eigener (oft leerer) SKU/Preis, OHNE jede Varianten-
 * Aufschluesselung. Der Browser-Pfad (ki_berater_fetch_content_products_for_category(),
 * admin/content-page.php) gruppiert dagegen korrekt nach den RELEVANTEN
 * unterscheidenden Attributen (siehe ki_berater_expand_variable_product_for_content()
 * dort). Ein Variationsprodukt mit mehreren relevanten Gruppen wurde dadurch
 * im stuendlichen Cron faelschlich nur als EIN Eintrag mit der falschen
 * SKU/dem falschen Preis (Vaterprodukt statt Variante) gezaehlt/gemeldet -
 * jetzt dieselbe Funktion wie der Browser-Pfad, mit denselben bestaetigten
 * relevant_attributes (siehe ki_berater_fetch_relevant_attribute_names_for_resume()
 * oben). Dedup jetzt ueber sku statt vaterprodukt_id - echte, unterschiedliche
 * Varianten-SKUs desselben Vaterprodukts waeren sonst faelschlich als
 * "Duplikat" zusammengefallen (gleiche Begruendung wie
 * ki_berater_ajax_fetch_content_products() in admin/content-page.php).
 */
function ki_berater_resume_content_processing_for_subcategory( $subcategory_id, $tenant_id, $processed_count ) {
	$external_categories = ki_berater_fetch_external_categories_for_resume( $subcategory_id, $tenant_id );
	if ( empty( $external_categories ) ) {
		return;
	}

	$relevant_attributes = ki_berater_fetch_relevant_attribute_names_for_resume( $subcategory_id, $tenant_id );

	$products_by_sku = array();
	foreach ( $external_categories as $external_category ) {
		$products = ki_berater_fetch_content_products_for_category(
			$external_category['external_category_id'],
			$relevant_attributes
		);
		foreach ( $products as $product ) {
			$products_by_sku[ $product['sku'] ] = $product;
		}
	}

	$total = count( $products_by_sku );
	if ( 0 === $total || $processed_count >= $total ) {
		// Entweder der Katalog ist gerade leer (voruebergehender
		// WooCommerce-Fetch-Fehler? - beim naechsten stuendlichen Lauf erneut
		// versucht) oder die Subkategorie ist laut Zaehlung bereits
		// vollstaendig - in beiden Faellen nichts zu tun.
		return;
	}

	$state = ki_berater_fetch_content_state_for_resume( $subcategory_id, $tenant_id );
	if ( null === $state ) {
		return;
	}

	$already_processed_skus   = wp_list_pluck( isset( $state['produkte'] ) ? $state['produkte'] : array(), 'sku' );
	$already_processed_lookup = array_flip( $already_processed_skus );

	$remaining = array();
	foreach ( $products_by_sku as $product ) {
		if ( ! isset( $already_processed_lookup[ $product['sku'] ] ) ) {
			$remaining[] = $product;
		}
	}

	if ( empty( $remaining ) ) {
		return;
	}

	wp_remote_post(
		trailingslashit( KI_BERATER_API_URL ) . 'content/process-subcategory',
		array(
			'headers' => array_merge(
				array( 'Content-Type' => 'application/json' ),
				ki_berater_auth_headers()
			),
			'body'    => wp_json_encode(
				array(
					'subcategory_id'         => $subcategory_id,
					'tenant_id'              => $tenant_id,
					'products'               => array_values( $remaining ),
					// AUFTRAG "DT-28" (08.10.2026): $remaining ist NUR die noch
					// fehlenden Produkte, NICHT der vollstaendige Katalog -
					// explizit false, auch wenn das bereits der serverseitige
					// Default ist (admin/content.py, ContentProcessSubcategoryRequest).
					// Explizit statt implizit, damit eine spaetere Aenderung des
					// Defaults diesen Aufruf nicht versehentlich wieder
					// gefaehrdet (echter Vorfall, siehe js/content.js
					// handleProcessRemainingButtonClick()).
					'vollstaendiger_katalog' => false,
				)
			),
			// Wie die uebrigen process-subcategory-/availability-Aufrufe in
			// admin/availability-sync.php: die eigentliche Verarbeitung laeuft
			// serverseitig als BackgroundTask, dieser Aufruf wartet NICHT
			// darauf (siehe admin/content.py, process_subcategory_endpoint()) -
			// 20s reichen fuer die rein synchrone Vorab-Pruefung.
			'timeout' => 20,
		)
	);
}
