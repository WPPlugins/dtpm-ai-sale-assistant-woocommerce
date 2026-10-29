<?php
/**
 * Einstellungen-Seite (ARCHITECTURE.md Abschnitt 4.6 + Punkt 9 der offenen
 * Entscheidungen): Verbindungsstatus (GET /tenants/me), KI-Modell-Verwaltung
 * (Standard vs. BYOK), Support-Kontakt (Eskalationsziel, TEIL B Folgeauftrag
 * "Konfigurierbares Eskalationsziel mit ehrlicherem Linktext") und
 * Wissenspool-Teilnahme (Abschnitt 4.4/7) - alle VIER ueber DENSELBEN
 * globalen PATCH /tenants/settings-Aufruf gespeichert (EIN "Speichern"-Button,
 * siehe js/settings.js handleSaveButtonClick()). Zusaetzlich die Karte
 * Tonalitaet (TEIL A Folgeauftrag "Konfigurierbare Tonalitaet") - eigener
 * "Tonalität speichern"-Button, ANDERER Endpunkt (POST /tonality/save,
 * admin/tonality.py), siehe dortiger Docblock unten. Holt selbst keine
 * Fachlogik - reines fetch() gegen die Kern-API in js/settings.js
 * (admin/tenant_registration.py/admin/tonality.py), kein WooCommerce-Zugriff
 * noetig, deshalb anders als causal-chain-page.php OHNE eigenen
 * WP-AJAX-Endpunkt fuer Fachlogik.
 *
 * AUSNAHME - API-ZUGANGSDATEN EINRICHTEN (Folgeauftrag "Nachtraegliche
 * Geheimnis-Erzeugung fuer Bestandsmandanten" TEIL B): EIN WP-AJAX-Handler
 * (ki_berater_ajax_save_api_secret() unten) ist hier trotzdem noetig -
 * NICHT fuer Fachlogik, sondern weil wp_options NUR serverseitig per PHP
 * beschreibbar ist, js/settings.js also unmoeglich direkt update_option()
 * aufrufen kann. Ablauf: Button "API-Zugangsdaten einrichten" (nur
 * sichtbar, solange KEIN Secret lokal gespeichert ist, siehe
 * #ki-berater-settings-api-secret-row) ruft POST
 * /tenants/{tenant_id}/api-secret-erzeugen (admin/tenant_registration.py)
 * DIREKT gegen die Kern-API auf (bewusst OHNE X-Tenant-Secret-Header - vor
 * der ersten Einrichtung existiert noch keiner), reicht das zurueckgegebene
 * Geheimnis dann per POST-Body (NICHT $_GET wie die uebrigen AJAX-Handler
 * in diesem Plugin - ein echtes Geheimnis gehoert nicht in eine URL-Query,
 * siehe Server-/Access-Logs, Browser-Verlauf) an diesen neuen Handler
 * weiter, der es in ki_berater_api_secret schreibt - identischer
 * Speicherort wie beim urspruenglichen Aktivierungsfluss (siehe
 * ki-berater.php ki_berater_activate()).
 *
 * BYOK-Schluesselfeld (Folgeauftrag "Sichere Schluesselspeicherung", loest
 * den vorherigen dauerhaft deaktivierten Zustand ab): AKTIVES Passwortfeld,
 * speichert per PATCH /tenants/settings, serverseitig sofort verschluesselt
 * (siehe admin/tenant_registration.py, core/tenant/encryption.py). Zeigt
 * NACH dem Laden nur den Status ("Eigener Schluessel hinterlegt ✓"/"Kein
 * eigener Schluessel hinterlegt") an, NIE den tatsaechlichen Wert.
 *
 * KAUF VERBINDEN (Konzept "Vom Kauf zum korrekt eingerichteten Mandanten"
 * TEIL D): eigene Karte mit NUR EINEM Feld - der Vertragsnummer. Korrektur
 * "manuelle Tarifstufen-Auswahl VOLLSTAENDIG entfernt - keine
 * Kundenauswahl, unter keinen Umstaenden": das urspruengliche
 * Tarifstufen-Dropdown (erst primaer, dann Fallback) ist komplett entfernt
 * (inkl. des zugehoerigen JS-Codes, siehe js/settings.js). Die Tarifstufe
 * wird AUSSCHLIESSLICH per exaktem Betragsabgleich bestimmt (siehe
 * admin/tenant_registration.py _tarifstufe_aus_betrag()) - findet sich
 * kein exakter Treffer, liefert POST /tenants/kauf-verbinden einen 422
 * ("bitte kontaktieren Sie den Support"), OHNE dass ein Mandant
 * eingerichtet oder die Vertrags-ID als beansprucht markiert wird (siehe
 * js/settings.js handleKaufVerbindenClick()). Der WooCommerce-Contract-
 * Check selbst bestaetigt weiterhin nur "ist er echt und aktiv" + eigener
 * "Kauf verbinden"-Button, ANDERER Endpunkt (POST /tenants/kauf-verbinden)
 * als der globale "Speichern"-Button, gleiches Prinzip wie die
 * Tonalitaets-Karte oben. Verbindungsstatus-Karte zeigt zusaetzlich die
 * aktuelle Tarifstufe/den Abo-Status an (aktualisiert sich nach einem
 * erfolgreichen Verbinden automatisch mit).
 *
 * Design-System (admin/css/ki-berater-design.css, siehe ki-berater.php
 * ki_berater_enqueue_styles()): Markup + Klassenketten 1:1 aus dem
 * v0-Mockup (dtpm-ai-sale-assistant-woocommerce/design-reference/app/page.tsx, TabsContent
 * value="settings", sowie components/ui/card.tsx, button.tsx, badge.tsx,
 * alert.tsx, input.tsx) uebernommen, dabei NUR die eigentlichen Texte/IDs
 * durch unsere echten (js/settings.js per getElementById() angesprochenen)
 * ersetzt - keine ID/kein name geaendert, keine Kopie fachlich erfundener
 * v0-Platzhalterdaten (z. B. "Zuletzt geprueft: gerade eben" - dafuer gibt
 * es kein echtes Feld).
 *
 * Liefert NUR den Karteninhalt (ohne die aeussere wrap/h1-Seitenhuelle) - wird von
 * admin/dashboard-page.php als EIN Tab-Panel eingebunden, zusammen mit den
 * drei anderen Seiten (siehe dort). admin/partials/tab-nav.php (separate,
 * verlinkte wp-admin-Unterseiten) ist damit ueberholt und nicht mehr
 * eingebunden - echtes clientseitiges Tab-Umschalten uebernimmt jetzt
 * admin/js/tabs.js.
 *
 * Bewusste Abweichungen vom v0-Markup (siehe Zusammenfassung im Chat):
 * - Keine lucide-Icons (kein Icon-Set in reinem PHP verfuegbar) - die
 *   Icon-Slots aus SectionTitle/ActionButton/Badge entfallen ersatzlos,
 *   statt leerer/kaputter Platzhalter-Boxen.
 * - Radio/Checkbox bleiben native <input>-Elemente OHNE die Klassenketten
 *   aus radio-group.tsx/checkbox.tsx: diese sind auf Base-UI-Custom-
 *   Komponenten zugeschnitten (verstecktes echtes Input-Element + separates
 *   Indicator-Element, per data-state/data-checked von React gesteuert) -
 *   auf ein natives <input> uebertragen saehen sie kaputt aus, ohne JS-
 *   Aenderungen (die laut Auftrag ausgeschlossen sind). Die umgebende
 *   Label-/Abstands-Klassen (rein Flexbox/Spacing, kompatibel mit JEDEM
 *   Kindelement) werden dagegen wie im Original uebernommen.
 * - #ki-berater-settings-status-message bleibt EIN Element ohne
 *   AlertTitle/AlertDescription-Kindelemente: js/settings.js setzt
 *   el.textContent direkt auf diesem Element - Kindelemente wuerden bei
 *   jeder Statusmeldung sofort wieder ueberschrieben. Die Alert-
 *   Basisklassen sitzen trotzdem direkt auf dem Element.
 *
 * KARTE "SERVICE ASSISTANT POLICIES" (DT-101, Schreibpfad fuer
 * haendler_richtlinien, KEIN Teil des urspruenglichen v0-Mockups - eigene,
 * daran angelehnte Markup-Struktur): fuenf wp_dropdown_pages()-Dropdowns
 * (Versand/Retoure/Widerruf/Zahlung/FAQ), speichert NUR die Seite-je-Rolle-
 * Zuordnung als wp_option (ki_berater_richtlinien_seiten) per EIGENEM
 * WP-AJAX-Handler (ki_berater_ajax_save_richtlinien_seiten() oben, gleicher
 * Grund wie bei der API-Secret-Karte: wp_options ist nur serverseitig
 * beschreibbar) - der eigentliche Seitentext geht NICHT von hier aus an
 * die Kern-API, sondern ueber den save_post-Hook/taeglichen Cron in
 * admin/richtlinien-sync.php (dortiger Docblock fuer die volle
 * Begruendung/den Ablauf).
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

add_action( 'wp_ajax_ki_berater_save_api_secret', 'ki_berater_ajax_save_api_secret' );

/**
 * Folgeauftrag "Nachtraegliche Geheimnis-Erzeugung fuer Bestandsmandanten"
 * TEIL B - siehe Docblock oben. Nimmt das von POST
 * /tenants/{tenant_id}/api-secret-erzeugen (admin/tenant_registration.py)
 * zurueckgegebene Geheimnis entgegen (js/settings.js
 * handleApiSecretSetupClick()) und speichert es dauerhaft in
 * ki_berater_api_secret. Bewusst PER POST-BODY gelesen (nicht $_GET wie
 * die uebrigen AJAX-Handler in diesem Plugin, siehe Docblock oben).
 */
function ki_berater_ajax_save_api_secret() {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_send_json_error( array( 'message' => __( 'You do not have permission to do this.', 'dtpm-ai-sale-assistant-woocommerce' ) ), 403 );
	}

	check_ajax_referer( 'ki_berater_save_api_secret', 'nonce' );

	$secret = isset( $_POST['api_secret'] ) ? sanitize_text_field( wp_unslash( $_POST['api_secret'] ) ) : '';
	if ( '' === $secret ) {
		wp_send_json_error( array( 'message' => __( 'No secret provided.', 'dtpm-ai-sale-assistant-woocommerce' ) ), 400 );
	}

	update_option( 'ki_berater_api_secret', $secret );

	wp_send_json_success();
}

add_action( 'wp_ajax_ki_berater_dismiss_willkommen', 'ki_berater_ajax_dismiss_willkommen' );

/**
 * Folgeauftrag "Onboarding-Funktionen: Hilfe-Reiter + einfache Guided Tour"
 * TEIL B (siehe admin/dashboard-page.php Docblock fuer den Hinweisblock
 * selbst): merkt sich EINMALIG und dauerhaft, dass der Willkommens-Hinweis
 * geschlossen wurde - analog zu ki_berater_ajax_save_api_secret() oben
 * (gleicher Grund: wp_options ist nur serverseitig per PHP beschreibbar,
 * js/settings.js kann update_option() nicht direkt aufrufen). Aufgerufen
 * von js/settings.js dismissWillkommenBanner(), ausgeloest per Klick auf
 * "Verstanden" im Hinweisblock.
 */
function ki_berater_ajax_dismiss_willkommen() {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_send_json_error( array( 'message' => __( 'You do not have permission to do this.', 'dtpm-ai-sale-assistant-woocommerce' ) ), 403 );
	}

	check_ajax_referer( 'ki_berater_dismiss_willkommen', 'nonce' );

	update_option( 'ki_berater_willkommen_gezeigt', true );

	wp_send_json_success();
}

add_action( 'wp_ajax_ki_berater_save_richtlinien_seiten', 'ki_berater_ajax_save_richtlinien_seiten' );

/**
 * DT-101 (Service-Richtlinien, Card "Service Assistant Policies" unten) -
 * analog zu ki_berater_ajax_save_api_secret()/ki_berater_ajax_dismiss_willkommen()
 * oben (gleicher Grund: wp_options ist nur serverseitig per PHP
 * beschreibbar). Speichert NUR die Seite-je-Rolle-Zuordnung
 * (ki_berater_richtlinien_seiten) - der eigentliche Text wird NICHT hier,
 * sondern ueber den save_post-Hook/taeglichen Cron gesendet (siehe
 * admin/richtlinien-sync.php) - ruft die Synchronisierung aber direkt im
 * Anschluss EINMAL selbst auf, damit eine frisch zugeordnete Seite nicht
 * erst auf deren naechstes eigenes Speichern oder den naechsten taeglichen
 * Cron-Lauf warten muss. Ein Fehlschlag der Synchronisierung selbst (z. B.
 * Kern-API kurz nicht erreichbar) blockiert das Speichern der Zuordnung
 * NICHT - admin/richtlinien-sync.php wiederholt das beim naechsten
 * Ausloeser automatisch (gleiches "kein UI-Fehlerpfad"-Prinzip wie
 * admin/lizenz-check.php).
 */
function ki_berater_ajax_save_richtlinien_seiten() {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_send_json_error( array( 'message' => __( 'You do not have permission to do this.', 'dtpm-ai-sale-assistant-woocommerce' ) ), 403 );
	}

	check_ajax_referer( 'ki_berater_save_richtlinien_seiten', 'nonce' );

	$seiten = array();
	foreach ( KI_BERATER_RICHTLINIEN_SEITEN_TYPEN as $seiten_typ ) {
		$seiten[ $seiten_typ ] = isset( $_POST[ $seiten_typ ] ) ? absint( wp_unslash( $_POST[ $seiten_typ ] ) ) : 0;
	}
	update_option( 'ki_berater_richtlinien_seiten', $seiten );

	// DT-101-NACHTRAG (Entscheidung DT 21.10.2026 - Loeschpfad): fuer JEDE
	// Rolle, deren neuer Wert 0 ist, zusaetzlich die Kern-API-Zeile
	// entfernen - UNABHAENGIG davon, ob sie VORHER zugeordnet war
	// (idempotent auf Kern-API-Seite, siehe
	// ki_berater_richtlinien_entferne_rolle()-Docstring) - kein Diff gegen
	// die alte Zuordnung noetig, einfacher und genauso korrekt.
	foreach ( $seiten as $seiten_typ => $post_id ) {
		if ( 0 === $post_id ) {
			ki_berater_richtlinien_entferne_rolle( $seiten_typ );
		}
	}

	ki_berater_richtlinien_synchronisiere();

	wp_send_json_success();
}

add_action( 'wp_ajax_ki_berater_save_sendungsnummer_meta_key', 'ki_berater_ajax_save_sendungsnummer_meta_key' );

/**
 * DT-108 (Entscheidung DT 23.10.2026, "wir muessen hier flexibel bleiben...
 * der Anwender bestimmt ein Feld") - analog zu den uebrigen lokalen
 * AJAX-Handlern in dieser Datei (wp_options ist nur serverseitig per PHP
 * beschreibbar). Speichert den vom Haendler selbst benannten
 * WooCommerce-Order-Meta-Key, den frontend/chat-widget.php
 * ki_berater_bestellung_sendungsnummern() als FALLBACK liest, falls die
 * offizielle "WooCommerce Shipment Tracking"-Erweiterung
 * (_wc_shipment_tracking_items) nichts liefert - rein lokale
 * Shop-Konfiguration, hat fuer die Kern-API keine Bedeutung, geht deshalb
 * NICHT ueber PATCH /tenants/settings.
 */
function ki_berater_ajax_save_sendungsnummer_meta_key() {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_send_json_error( array( 'message' => __( 'You do not have permission to do this.', 'dtpm-ai-sale-assistant-woocommerce' ) ), 403 );
	}

	check_ajax_referer( 'ki_berater_save_sendungsnummer_meta_key', 'nonce' );

	$meta_key = isset( $_POST['meta_key'] ) ? sanitize_text_field( wp_unslash( $_POST['meta_key'] ) ) : '';
	update_option( 'ki_berater_sendungsnummer_meta_key', $meta_key );

	wp_send_json_success();
}

function ki_berater_render_settings_page() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}

	// Tenant-Selbstregistrierung (ARCHITECTURE.md Abschnitt 4.7): keine
	// manuelle Eingabe, ID kommt aus der Aktivierung - siehe auch
	// admin/causal-chain-page.php fuer dasselbe Muster.
	$tenant_id = get_option( 'ki_berater_tenant_id' );
	if ( ! $tenant_id ) {
		return;
	}

	wp_enqueue_script(
		'ki-berater-settings',
		KI_BERATER_PLUGIN_URL . 'admin/js/settings.js',
		array(),
		KI_BERATER_VERSION,
		true
	);

	wp_localize_script(
		'ki-berater-settings',
		'kiBeraterSettingsConfig',
		array(
			'apiUrl'              => KI_BERATER_API_URL,
			'tenantId'            => $tenant_id,
			// Folgeauftrag "Zugriffsschutz" TEIL A: wird von settings.js als
			// X-Tenant-Secret-Header bei jedem Kern-API-Aufruf mitgeschickt
			// (siehe ki-berater.php ki_berater_auth_headers() fuer dasselbe
			// Prinzip serverseitig) - liegt server-seitig in der WordPress-
			// Options-Tabelle, NICHT im Klartext im JS-Quelltext eingebettet.
			'apiSecret'           => get_option( 'ki_berater_api_secret' ),
			// Folgeauftrag "Sprachweitergabe an admin-seitige Claude-Aufrufe" -
			// siehe admin/causal-chain-page.php fuer dieselbe Begruendung
			// (get_bloginfo('language') statt get_locale()). Fuer
			// admin/js/settings.js analyzeTonality() (POST /tonality/analyze).
			'sprache'             => get_bloginfo( 'language' ),
			// Folgeauftrag "Nachtraegliche Geheimnis-Erzeugung fuer
			// Bestandsmandanten" TEIL B - siehe Docblock oben.
			'ajaxUrl'             => admin_url( 'admin-ajax.php' ),
			'saveApiSecretAction' => 'ki_berater_save_api_secret',
			'saveApiSecretNonce'  => wp_create_nonce( 'ki_berater_save_api_secret' ),
			// Folgeauftrag "Onboarding-Funktionen: Hilfe-Reiter + einfache
			// Guided Tour" TEIL B - siehe admin/dashboard-page.php Docblock
			// fuer den Hinweisblock selbst und ki_berater_ajax_dismiss_willkommen()
			// oben fuer den Speicherpfad. willkommenGezeigt spiegelt exakt den
			// Options-Wert, den auch admin/dashboard-page.php beim
			// serverseitigen Rendern des Ausgangszustands liest.
			'dismissWillkommenAction' => 'ki_berater_dismiss_willkommen',
			'dismissWillkommenNonce'  => wp_create_nonce( 'ki_berater_dismiss_willkommen' ),
			'willkommenGezeigt'       => (bool) get_option( 'ki_berater_willkommen_gezeigt' ),
			// DT-101 - siehe ki_berater_ajax_save_richtlinien_seiten() oben.
			'saveRichtlinienSeitenAction' => 'ki_berater_save_richtlinien_seiten',
			'saveRichtlinienSeitenNonce'  => wp_create_nonce( 'ki_berater_save_richtlinien_seiten' ),
			// DT-108 - siehe ki_berater_ajax_save_sendungsnummer_meta_key() oben.
			'saveSendungsnummerMetaKeyAction' => 'ki_berater_save_sendungsnummer_meta_key',
			'saveSendungsnummerMetaKeyNonce'  => wp_create_nonce( 'ki_berater_save_sendungsnummer_meta_key' ),
			'sendungsnummerMetaKey'           => get_option( 'ki_berater_sendungsnummer_meta_key', '' ),
			// Folgeauftrag "Umstellung auf Englisch als Quelltext-Sprache"
			// TEIL B: ALLE sichtbaren Text-Literale aus admin/js/settings.js
			// extrahiert (siehe frontend/chat-widget.php Docblock fuer dieselbe
			// Begruendung) - JS liest NUR noch aus diesem strings-Objekt.
			// BEWUSST AUSGENOMMEN: der Default-Wert fuer das Widget-Titel-
			// Feld (admin/js/settings.js sendSettings(), 'Frag Nori' seit
			// DT-124, 26.10.2026) bleibt unveraendert hartcodiertes Deutsch,
			// NICHT ueber dieses strings-Objekt uebersetzt - der gespeicherte
			// Wert landet direkt, ohne jede .po-Uebersetzung, auf der
			// Storefront (anders als der Frontend-Fallback in
			// frontend/chat-widget.php defaultWidgetTitle, der ueber die
			// eigene .po/.mo-Uebersetzung laeuft). Bestehende Einschraenkung,
			// nicht neu durch DT-124.
			'strings'                 => array(
				'tonalityPresetFactualLabel'       => __( 'Factual and knowledgeable', 'dtpm-ai-sale-assistant-woocommerce' ),
				'tonalityPresetFactualDesc'        => __( 'Describe products precisely and with technical terms, avoid marketing fluff, and address customers formally.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'tonalityPresetCasualLabel'        => __( 'Casual and personal', 'dtpm-ai-sale-assistant-woocommerce' ),
				'tonalityPresetCasualDesc'         => __( 'Address customers informally, in a warm, everyday tone with the occasional wink.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'tonalityPresetPremiumLabel'       => __( 'Premium and exclusive', 'dtpm-ai-sale-assistant-woocommerce' ),
				'tonalityPresetPremiumDesc'        => __( 'Emphasize quality and exclusivity in refined, understated language, always formal.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'tenantStateLoadFailed'            => __( 'Tenant status could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'contractAlreadyClaimed'           => __( 'This contract number has already been assigned to another shop - please check or contact us.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'amountNoTierMatch'                => __( 'The amount paid could not be clearly matched to a pricing tier - please contact support.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'connectPurchaseFailed'            => __( 'Connecting purchase failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'pleaseEnterContractNumber'        => __( 'Please enter a contract number or license key.', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Folgeauftrag "Zweiter Kauf verbinden-Pfad fuer dt-pm.eu-
				// Lizenzschluessel" TEIL B Punkt 4: eigene, unterscheidbare
				// Fehlermeldungen fuer die vier dokumentierten Fehlerkennungen
				// des Lizenzdienstes (SCHNITTSTELLE-lizenzdienst-v1.md Abschnitt
				// 4) - siehe js/settings.js lizenzVerbinden().
				'licenseKeyInvalid'                => __( 'This license key is not valid - please check for typos.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'licenseKeyUnknown'                => __( 'This license key is not known to us - please check for typos or contact support.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'licenseKeyWrongProduct'            => __( 'This license key belongs to a different product.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'licenseKeyNoSeatsLeft'             => __( 'This license key has no free seats left for another shop.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'licenseKeyNotCurrentlyValid'       => __( 'This license key exists, but is not currently valid.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'licenseServiceUnreachable'         => __( 'The license service is currently unreachable - please try again later.', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Folgeauftrag "Testmonat im Backoffice erreichbar machen":
				// POST /tenants/testmonat-starten existierte bereits
				// vollstaendig, war aber von keiner Stelle im Plugin aus
				// erreichbar - siehe js/settings.js handleStartTestmonatClick().
				'startTrialMonth'                  => __( 'Start trial month', 'dtpm-ai-sale-assistant-woocommerce' ),
				'startingTrialMonth'                => __( 'Starting...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'trialMonthStarted'                 => __( 'Trial month started - pricing tier upgraded for 30 days.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'trialMonthStartFailed'             => __( 'Starting trial month failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'trialMonthStartFailedPrefix'       => __( 'Starting trial month failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'trialMonthAlreadyUsed'             => __( "You've already used your one-time trial month.", 'dtpm-ai-sale-assistant-woocommerce' ),
				'trialDaysRemainingLabel'           => __( 'Trial days remaining', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Folgeauftrag "Gespraechsguthaben" TEIL C Punkt 5: Platzhalter
				// {uebrig}/{gekauft} statt sprintf-Stil (%1$s/%2$s), damit
				// js/settings.js renderGuthabenStatus() einfach per String-
				// Ersetzung arbeiten kann - Wortstellung bleibt trotzdem pro
				// Sprache frei aenderbar (siehe de_DE-Uebersetzung).
				'guthabenStatusTemplate'           => __( '{uebrig} of {gekauft} conversations remaining', 'dtpm-ai-sale-assistant-woocommerce' ),
				'connectingPurchase'               => __( 'Connecting...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'purchaseConnectedSuccess'         => __( 'Purchase connected - pricing tier detected automatically.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'connectPurchaseFailedPrefix'      => __( 'Connecting purchase failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'secretAlreadyExists'              => __( 'A secret is already stored for this tenant - please reload the page.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'setupFailed'                      => __( 'Setup failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'saveCredentialsFailed'            => __( 'Saving the credentials failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'saveCredentialsFailedGeneric'     => __( 'Saving the credentials failed.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'settingUp'                        => __( 'Setting up...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'setupFailedPrefix'                => __( 'Setup failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'saveFailed'                       => __( 'Saving failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'tonalityLoadFailed'               => __( 'Tone of voice could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'tonalityAnalysisFailed'           => __( 'Tone-of-voice analysis failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'connectedBadge'                   => __( 'Active', 'dtpm-ai-sale-assistant-woocommerce' ),
				'disconnectedBadge'                => __( 'Inactive', 'dtpm-ai-sale-assistant-woocommerce' ),
				'unknown'                          => __( '(unknown)', 'dtpm-ai-sale-assistant-woocommerce' ),
				'ownKeyStored'                     => __( 'Own key stored ✓', 'dtpm-ai-sale-assistant-woocommerce' ),
				'noOwnKeyStored'                   => __( 'No own key stored', 'dtpm-ai-sale-assistant-woocommerce' ),
				'currentActiveTonalityPrefix'      => __( 'Currently active tone of voice: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'noTonalitySetYet'                 => __( 'No tone of voice set yet - the default tone applies.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'pleaseEnterExampleUrl'            => __( 'Please enter at least one example URL.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'analyzing'                        => __( 'Analyzing...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'noTonalitySuggestions'            => __( 'No tone-of-voice suggestions received.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'tonalityAnalysisFailedPrefix'     => __( 'Tone-of-voice analysis failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'pleaseSelectSuggestionOrEnter'    => __( 'Please select a suggestion or enter your own tone of voice.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'saving'                           => __( 'Saving...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'tonalitySaved'                    => __( 'Tone of voice saved.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'saveFailedPrefix'                 => __( 'Saving failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'loadingSavedState'                => __( 'Loading saved status...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'connectionStatusLoadFailedPrefix' => __( 'Connection status could not be loaded: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'settingsSaved'                    => __( 'Settings saved.', 'dtpm-ai-sale-assistant-woocommerce' ),
				// DT-72 (admin/dashboard-page.php #ki-berater-avv-banner):
				// Praefix/Suffix statt eines einzelnen Platzhalter-Strings -
				// die Fassungsnummer wird erst nach GET /tenants/me bekannt,
				// gleiches Zusammensetzungs-Prinzip wie ueberall sonst in
				// dieser Datei.
				'avvBannerTextPrefix'              => __( 'Please accept the current Data Processing Agreement (version ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'avvBannerTextSuffix'              => __( ').', 'dtpm-ai-sale-assistant-woocommerce' ),
				'avvBannerFailedPrefix'            => __( 'Saving failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				// DT-101 - siehe js/settings.js handleSaveRichtlinienSeitenClick().
				'richtlinienSeitenSaved'           => __( 'Page selection saved.', 'dtpm-ai-sale-assistant-woocommerce' ),
				// DT-108 - siehe js/settings.js handleSaveSendungsnummerMetaKeyClick().
				'sendungsnummerMetaKeySaved'        => __( 'Tracking key saved.', 'dtpm-ai-sale-assistant-woocommerce' ),
				// DT-112 (BYOK-Modellwahl) - siehe js/settings.js
				// populateByokModellDropdown()/ladeUndBefuelleByokModellDropdowns().
				'byokModellPlatformDefault'         => __( '— Use default —', 'dtpm-ai-sale-assistant-woocommerce' ),
				'byokModellLoadFailed'              => __( '— Could not load models —', 'dtpm-ai-sale-assistant-woocommerce' ),
				// DT-119 (MCP-Bruecke) - siehe js/settings.js
				// erzeugeMcpBrueckeSchluessel()/widerrufeMcpBrueckeSchluessel()/
				// renderMcpBrueckeStatus().
				'mcpBrueckeAktiv'                   => __( 'Key active ✓', 'dtpm-ai-sale-assistant-woocommerce' ),
				'mcpBrueckeInaktiv'                 => __( 'No key generated yet', 'dtpm-ai-sale-assistant-woocommerce' ),
				'mcpBrueckeErzeugenLoading'         => __( 'Generating...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'mcpBrueckeErzeugenSuccess'         => __( 'Key generated - copy it now, it will not be shown again.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'mcpBrueckeErzeugenFailed'          => __( 'Generating the key failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'mcpBrueckeErzeugenFailedPrefix'    => __( 'Generating the key failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'mcpBrueckeWiderrufenLoading'       => __( 'Revoking...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'mcpBrueckeWiderrufenSuccess'       => __( 'Key revoked.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'mcpBrueckeWiderrufenFailed'        => __( 'Revoking the key failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'mcpBrueckeWiderrufenFailedPrefix'  => __( 'Revoking the key failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
			),
		)
	);
	?>
		<div class="kb-scope">
			<div class="mx-auto max-w-[1500px] px-4 py-6 sm:px-6">

				<!-- PageIntro (app/page.tsx, PageIntro()/SectionTitle()) - ohne Icon-Slot, siehe Docblock oben -->
				<div class="flex flex-wrap items-start justify-between gap-4 mb-6">
					<div>
						<h2 class="font-semibold tracking-tight"><?php esc_html_e( 'Settings', 'dtpm-ai-sale-assistant-woocommerce' ); ?></h2>
						<p class="text-sm leading-6 text-muted-foreground"><?php esc_html_e( 'Manage your connection and the knowledge base of DT-PM AI Sale Assistant.', 'dtpm-ai-sale-assistant-woocommerce' ); ?></p>
					</div>
				</div>

				<!-- Statusmeldungen (js/settings.js showStatusMessage()) - Alert-Basisklassen (components/ui/alert.tsx), OHNE AlertTitle/-Description, siehe Docblock oben -->
				<div
					id="ki-berater-settings-status-message"
					class="group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground mb-6"
					style="display:none;"
				></div>

				<div class="grid gap-6 lg:grid-cols-2">

					<!-- Card: Verbindungsstatus (components/ui/card.tsx) -->
					<div
						data-slot="card"
						class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl"
					>
						<div
							data-slot="card-header"
							class="group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)"
						>
							<h2 data-slot="card-title" class="text-base leading-snug font-medium group-data-[size=sm]/card:text-sm">
								<?php esc_html_e( 'Connection Status', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
							</h2>
						</div>
						<div data-slot="card-content" class="px-(--card-spacing) space-y-4">
							<div class="flex items-center justify-between rounded-lg border bg-muted/30 p-4">
								<p class="text-sm font-medium"><?php esc_html_e( 'Status', 'dtpm-ai-sale-assistant-woocommerce' ); ?></p>
								<span
									id="ki-berater-settings-connection-badge"
									class="group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-4xl border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-all border-border text-foreground"
								></span>
							</div>
							<div class="flex items-center justify-between gap-4 border-b pb-3 text-sm last:border-0 last:pb-0">
								<span class="text-muted-foreground"><?php esc_html_e( 'Tenant ID', 'dtpm-ai-sale-assistant-woocommerce' ); ?></span>
								<span id="ki-berater-settings-tenant-id" class="font-mono text-xs"></span>
							</div>
							<div class="flex items-center justify-between gap-4 border-b pb-3 text-sm last:border-0 last:pb-0">
								<span class="text-muted-foreground"><?php esc_html_e( 'Shop URL', 'dtpm-ai-sale-assistant-woocommerce' ); ?></span>
								<span id="ki-berater-settings-shop-url" class="font-mono text-xs"></span>
							</div>

							<!-- Konzept "Vom Kauf zum korrekt eingerichteten Mandanten" TEIL D:
							zeigt die AKTUELLE Tarifstufe/den Abo-Status an (GET /tenants/me,
							siehe js/settings.js renderConnectionStatus()) - aktualisiert sich
							nach einem erfolgreichen "Kauf verbinden" automatisch mit (dort
							wird GET /tenants/me erneut geladen, gleiches Prinzip wie bei
							handleSaveButtonClick()). -->
							<div class="flex items-center justify-between gap-4 border-b pb-3 text-sm last:border-0 last:pb-0">
								<span class="text-muted-foreground"><?php esc_html_e( 'Pricing Tier', 'dtpm-ai-sale-assistant-woocommerce' ); ?></span>
								<span id="ki-berater-settings-tarifstufe-value" class="font-mono text-xs"></span>
							</div>
							<!-- Folgeauftrag "Testmonat im Backoffice erreichbar machen":
							POST /tenants/testmonat-starten existierte bereits vollstaendig
							serverseitig (admin/tenant_registration.py), war aber von KEINER
							Stelle im Plugin aus erreichbar. Nur sichtbar bei tarifstufe='free'
							(js/settings.js renderConnectionStatus()) - unabhaengig davon, ob
							der Testmonat schon einmal genutzt wurde, das faengt der 409-Zweig
							in startTestmonat() mit einer eigenen Meldung ab. -->
							<div
								class="flex items-center justify-between gap-4 border-b pb-3 text-sm last:border-0 last:pb-0"
								id="ki-berater-settings-start-testmonat-row"
								style="display:none;"
							>
								<span class="text-muted-foreground"><?php esc_html_e( 'One-time trial month', 'dtpm-ai-sale-assistant-woocommerce' ); ?></span>
								<button
									type="button"
									id="ki-berater-settings-start-testmonat-button"
									class="button button-secondary group/button inline-flex shrink-0 items-center justify-center rounded-lg border bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 h-8 gap-1.5 px-2.5"
								>
									<?php esc_html_e( 'Start trial month', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</button>
							</div>
							<!-- Nur sichtbar, solange der Testmonat noch laeuft (testmonat_start
							gesetzt, tarifstufe noch 'mittel', KEIN aktives echtes Abo - siehe
							js/settings.js renderConnectionStatus() fuer die exakte Bedingung
							und die Begruendung, warum abo_status statt tenants.echtes_abo
							geprueft wird). -->
							<div
								class="flex items-center justify-between gap-4 border-b pb-3 text-sm last:border-0 last:pb-0"
								id="ki-berater-settings-testmonat-remaining-row"
								style="display:none;"
							>
								<span class="text-muted-foreground"><?php esc_html_e( 'Trial days remaining', 'dtpm-ai-sale-assistant-woocommerce' ); ?></span>
								<span id="ki-berater-settings-testmonat-remaining-value" class="font-mono text-xs"></span>
							</div>
							<!-- Folgeauftrag "Gespraechsguthaben" TEIL C Punkt 5: POST
							/tenants/guthaben-stand (admin/guthaben.py) wird zusaetzlich zu GET
							/tenants/me geladen (siehe js/settings.js loadState()), NUR bei
							tarifstufe='free' - Guthaben wirkt ausschliesslich als Verlaengerung
							der Gratis-Stufe (core/tracking/guthaben.py Docstring), auf einer
							bezahlten Tarifstufe waere die Anzeige bedeutungslos. Der
							"Aufladen"-Link zeigt auf die serverseitig konfigurierte
							DTPM_GUTHABEN_SHOP_URL (aufladen_url im Antwortkoerper), NICHT hart
							verdrahtet - siehe js/settings.js renderGuthabenStatus(). -->
							<div
								class="flex items-center justify-between gap-4 border-b pb-3 text-sm last:border-0 last:pb-0"
								id="ki-berater-settings-guthaben-row"
								style="display:none;"
							>
								<span class="text-muted-foreground"><?php esc_html_e( 'Conversation credit', 'dtpm-ai-sale-assistant-woocommerce' ); ?></span>
								<span class="flex items-center gap-2">
									<span id="ki-berater-settings-guthaben-value" class="font-mono text-xs"></span>
									<a
										id="ki-berater-settings-guthaben-aufladen-link"
										href="#"
										target="_blank"
										rel="noopener noreferrer"
										class="text-xs underline"
									><?php esc_html_e( 'Top up', 'dtpm-ai-sale-assistant-woocommerce' ); ?></a>
								</span>
							</div>
							<!-- Nur sichtbar, wenn abo_status != 'aktiv' und != 'keine' (siehe
							js/settings.js renderConnectionStatus()) - 'keine' ist der
							unauffaellige Normalzustand fuer jeden Gratis-Mandanten ohne
							verbundenen Kauf, dafuer braucht es keine eigene Zeile. -->
							<div
								class="flex items-center justify-between gap-4 border-b pb-3 text-sm last:border-0 last:pb-0"
								id="ki-berater-settings-abo-status-row"
								style="display:none;"
							>
								<span class="text-muted-foreground"><?php esc_html_e( 'Subscription Status', 'dtpm-ai-sale-assistant-woocommerce' ); ?></span>
								<span id="ki-berater-settings-abo-status-value" class="font-mono text-xs"></span>
							</div>

							<!-- Folgeauftrag "Nachtraegliche Geheimnis-Erzeugung fuer
							Bestandsmandanten" TEIL B - siehe Docblock oben. EINMALIG
							befuellbar: solange KEIN Secret lokal gespeichert ist, zeigt
							diese Zeile den Einrichten-Button; ist bereits eines
							hinterlegt, zeigt sie nur noch den Status - gleiches
							Anzeige-Prinzip wie beim BYOK-Schluesselfeld unten
							(js/settings.js renderApiSecretStatus()), NIE der
							tatsaechliche Wert.
							FRUEHER gab es hier zusaetzlich einen "Geheimnis erneuern"-
							Button (TEIL C, rief POST /tenants/{id}/api-secret-erneuern
							auf) - per explizitem Auftrag ("endgueltig aus dem Haendler-
							Backoffice entfernen") entfernt: NUR die sichtbare
							Oberflaeche (dieser Button + die zugehoerigen JS-Funktionen
							renewApiSecret()/handleApiSecretRenewClick() in js/settings.js)
							- der Endpunkt selbst (admin/tenant_registration.py
							erneuere_api_secret()) bleibt im Backend unveraendert
							bestehen, wird hier nicht geloescht. -->
							<div class="flex items-center justify-between gap-4 text-sm last:border-0 last:pb-0" id="ki-berater-settings-api-secret-row">
								<span class="text-muted-foreground"><?php esc_html_e( 'API Credentials', 'dtpm-ai-sale-assistant-woocommerce' ); ?></span>
								<span class="flex items-center gap-2">
									<span id="ki-berater-settings-api-secret-status" class="text-xs" style="display:none;"><?php esc_html_e( 'Set up ✓', 'dtpm-ai-sale-assistant-woocommerce' ); ?></span>
									<button
										type="button"
										id="ki-berater-settings-api-secret-setup-button"
										class="button button-primary group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/80 h-8 gap-1.5 px-2.5"
										style="display:none;"
									>
										<?php esc_html_e( 'Set up API credentials', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
									</button>
								</span>
							</div>
						</div>
					</div>

					<!-- Infra-Notiz "Wenn ein Domainplatz geloest wird" (24.09.2026, siehe
					SCHNITTSTELLE-lizenzdienst-v1.md Abschnitt 2.7, wird von der
					Infrastruktur selbst gepflegt): admin/tenant_registration.py
					pruefe_lizenz() setzt tenants.domain_platz_hinweis_aktiv, sobald der
					Lizenzdienst domain_belegt=false fuer DIESE Domain meldet (der
					Schluessel gilt zwar weiter, aber nicht mehr fuer diesen Shop) -
					GET /tenants/me liefert das Flag, js/settings.js
					renderConnectionStatus() blendet DIESE Karte dann statt eines
					stillen Rueckfalls auf 'free' ein. Direkt vor der "Kauf verbinden"-
					Karte platziert - genau dort traegt der Haendler den Schluessel
					erneut ein. -->
					<div
						id="ki-berater-settings-domain-platz-hinweis"
						class="group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground mb-6"
						style="display:none;"
					>
						<?php esc_html_e( 'This shop is no longer connected to your license. The domain slot was released in your customer account. Enter your license key again below to reconnect this shop - as long as a slot is available.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</div>

					<!-- Card: Kauf verbinden (Konzept "Vom Kauf zum korrekt eingerichteten
					Mandanten" TEIL D) - eigener "Kauf verbinden"-Button, ANDERER
					Endpunkt (POST /tenants/kauf-verbinden) als der globale
					"Speichern"-Button unten, gleiches Prinzip wie die Tonalitaets-Karte
					(eigener Speicherpfad, eigene Statusmeldung/Fehlerbehandlung, siehe
					js/settings.js handleKaufVerbindenClick()). Korrektur "manuelle
					Tarifstufen-Auswahl VOLLSTAENDIG entfernt - keine Kundenauswahl,
					unter keinen Umstaenden": die Tarifstufe wird AUSSCHLIESSLICH per
					exaktem Betragsabgleich bestimmt (siehe admin/tenant_registration.py
					_tarifstufe_aus_betrag()) - kein Dropdown, kein Fallback mehr, nur
					noch die Vertragsnummer-Eingabe. Findet sich kein exakter Treffer,
					liefert der Endpunkt 422 (siehe handleKaufVerbindenClick()).

					Folgeauftrag "Zweiter Kauf verbinden-Pfad fuer dt-pm.eu-
					Lizenzschluessel" TEIL A: EIN Feld fuer BEIDE Formate (WooCommerce-
					Vertrags-ID ODER dt-pm.eu-Lizenzschluessel) - js/settings.js
					detectKaufVerbindenEingabeTyp() erkennt automatisch am Format,
					KEIN zusaetzliches Auswahlfeld. Feld-ID/Platzhalter/Hilfetext
					bewusst UNVERAENDERT gegenueber dem bestehenden WooCommerce-Pfad
					(nur die Beschriftung + der Hilfetext erwaehnen jetzt beide
					Quellen) - siehe handleKaufVerbindenClick() fuer die eigentliche
					Verzweigung auf POST /tenants/kauf-verbinden (WooCommerce,
					UNVERAENDERT) vs. POST /tenants/lizenz-verbinden (neu). -->
					<div
						data-slot="card"
						class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl"
					>
						<div
							data-slot="card-header"
							class="group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)"
						>
							<h2 data-slot="card-title" class="text-base leading-snug font-medium group-data-[size=sm]/card:text-sm">
								<?php esc_html_e( 'Connect Purchase', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
							</h2>
						</div>
						<div data-slot="card-content" class="px-(--card-spacing) space-y-5">
							<div>
								<label for="ki-berater-settings-kauf-vertrags-id-input" class="mb-1.5 block text-sm font-medium">
									<?php esc_html_e( 'Contract number or license key', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</label>
								<input
									type="text"
									id="ki-berater-settings-kauf-vertrags-id-input"
									class="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none placeholder:text-muted-foreground md:text-sm"
									placeholder="<?php echo esc_attr__( 'e.g. 4733be9c-8d6c-4a78-a4f8-268a64770985 or DTPM-XXXXX-XXXXX-XXXXX-XXXXX', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
									autocomplete="off"
								/>
								<p class="mt-1.5 text-xs text-muted-foreground">
									<?php esc_html_e( 'A WooCommerce.com contract number is in your purchase confirmation; a dt-pm.eu license key starts with DTPM-. The format is detected automatically.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</p>
							</div>
						</div>
						<div data-slot="card-footer" class="flex items-center rounded-b-xl border-t bg-muted/50 p-(--card-spacing)">
							<button
								type="button"
								id="ki-berater-settings-kauf-verbinden-button"
								class="button button-primary group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/80 h-8 gap-1.5 px-2.5"
							>
								<?php esc_html_e( 'Connect purchase', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
							</button>
						</div>
					</div>

					<!-- Card: KI-Modell-Verwaltung -->
					<div
						data-slot="card"
						class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl"
					>
						<div
							data-slot="card-header"
							class="group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)"
						>
							<h2 data-slot="card-title" class="text-base leading-snug font-medium group-data-[size=sm]/card:text-sm">
								<?php esc_html_e( 'AI Model Management', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
							</h2>
						</div>
						<div data-slot="card-content" class="px-(--card-spacing) space-y-5">
							<div class="grid w-full gap-3">
								<label class="flex cursor-pointer items-start gap-3 rounded-lg border p-3">
									<input
										type="radio"
										name="ki-berater-settings-llm-sourcing"
										id="ki-berater-settings-llm-platform"
										value="platform"
										class="mt-0.5"
									/>
									<span>
										<span class="block text-sm font-medium"><?php esc_html_e( 'Standard (billed by usage)', 'dtpm-ai-sale-assistant-woocommerce' ); ?></span>
									</span>
								</label>
								<label class="flex cursor-pointer items-start gap-3 rounded-lg border p-3">
									<input
										type="radio"
										name="ki-berater-settings-llm-sourcing"
										id="ki-berater-settings-llm-byok"
										value="byok"
										class="mt-0.5"
										<?php // Folgeauftrag "Tooltips fuer erklaerungsbeduerftige Felder": das Tooltip-Icon unten steht INNERHALB dieses <label> - ohne explizites aria-label wuerde der Tooltip-Text die Barrierefreiheits-Bezeichnung dieses Radios verfaelschen (und Playwright getByLabel(..., {exact:true}) bricht). ?>
										aria-label="<?php echo esc_attr__( 'Own API key (BYOK)', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
									/>
									<span>
										<span class="block text-sm font-medium">
											<?php esc_html_e( 'Own API key (BYOK)', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
											<?php
											// Folgeauftrag "Tooltips fuer erklaerungsbeduerftige Felder"
											// TEIL A Punkt 1: Kosten-/Kontroll-Unterschied zum Standard-
											// Modus oben - siehe ki-berater.php ki_berater_render_tooltip_icon().
											ki_berater_render_tooltip_icon(
												__( 'Standard: usage is billed through us. With your own key, you pay your AI provider directly and keep full control over usage and cost.', 'dtpm-ai-sale-assistant-woocommerce' )
											);
											?>
										</span>
									</span>
								</label>
							</div>

							<!-- DT-100 (Entscheidung DT 19.10.2026): der fruehere Hinweis
							"Only available on paid pricing tiers" ist entfallen - BYOK ist jetzt
							auch in der Gratis-Stufe waehlbar, siehe admin/tenant_registration.py
							update_tenant_settings() und core/tracking/agent.py
							run_agent_turn_stream() (50-Gespraeche-Grenze gilt dort unabhaengig von
							llm_sourcing). -->

							<!--
							Folgeauftrag "Mistral-Adapter" TEIL C: Anbieter-Auswahl, NUR
							sichtbar wenn BYOK ausgewaehlt ist (siehe js/settings.js,
							updateByokRowVisibility()) - bestimmt, welches der beiden
							Schluesselfelder unten gespeichert wird UND auf welchen
							Anbieter sich #ki-berater-settings-byok-key-status (weiterhin
							EIN gemeinsamer Status, siehe dort) bezieht. Gleiches
							Zwei-Felder-Prinzip wie beim Eskalationsziel oben
							(eskalation_typ/eskalation_ziel) - EIN Backend-Wertepaar
							(byok_anbieter + der dazu passende Schluessel), zwei getrennte,
							anbieterspezifisch beschriftete Eingabemoeglichkeiten.
							-->
							<div id="ki-berater-settings-byok-anbieter-row" class="grid w-full gap-3" style="display:none;">
								<label class="flex cursor-pointer items-start gap-3 rounded-lg border p-3">
									<input
										type="radio"
										name="ki-berater-settings-byok-anbieter"
										id="ki-berater-settings-byok-anbieter-anthropic"
										value="anthropic"
										class="mt-0.5"
										<?php // Folgeauftrag "Tooltips fuer erklaerungsbeduerftige Felder": siehe aria-label-Kommentar bei ki-berater-settings-llm-byok oben fuer die Begruendung. ?>
										aria-label="<?php echo esc_attr__( 'Anthropic (Claude)', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
									/>
									<span>
										<span class="block text-sm font-medium">
											<?php esc_html_e( 'Anthropic (Claude)', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
											<?php
											// Folgeauftrag "Tooltips fuer erklaerungsbeduerftige Felder"
											// TEIL A Punkt 2.
											ki_berater_render_tooltip_icon(
												__( 'Get an API key directly from Anthropic at console.anthropic.com.', 'dtpm-ai-sale-assistant-woocommerce' )
											);
											?>
										</span>
									</span>
								</label>
								<label class="flex cursor-pointer items-start gap-3 rounded-lg border p-3">
									<input
										type="radio"
										name="ki-berater-settings-byok-anbieter"
										id="ki-berater-settings-byok-anbieter-mistral"
										value="mistral"
										class="mt-0.5"
										<?php // Folgeauftrag "Tooltips fuer erklaerungsbeduerftige Felder": siehe aria-label-Kommentar bei ki-berater-settings-llm-byok oben fuer die Begruendung. ?>
										aria-label="<?php echo esc_attr__( 'Mistral', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
									/>
									<span>
										<span class="block text-sm font-medium">
											<?php esc_html_e( 'Mistral', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
											<?php
											ki_berater_render_tooltip_icon(
												__( 'Get an API key directly from Mistral at console.mistral.ai.', 'dtpm-ai-sale-assistant-woocommerce' )
											);
											?>
										</span>
									</span>
								</label>
								<!--
								BUGFIX (Infrastruktur-Befund DT-117, Entscheidung DT
								23.10.2026): dritter Anbieter OpenAI - fehlte hier
								bisher komplett, obwohl byok_anbieter='openai' bereits
								db/schema.sql-seitig moeglich ist (DT-101).
								-->
								<label class="flex cursor-pointer items-start gap-3 rounded-lg border p-3">
									<input
										type="radio"
										name="ki-berater-settings-byok-anbieter"
										id="ki-berater-settings-byok-anbieter-openai"
										value="openai"
										class="mt-0.5"
										aria-label="<?php echo esc_attr__( 'OpenAI', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
									/>
									<span>
										<span class="block text-sm font-medium">
											<?php esc_html_e( 'OpenAI', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
											<?php
											ki_berater_render_tooltip_icon(
												__( 'Get an API key directly from OpenAI at platform.openai.com.', 'dtpm-ai-sale-assistant-woocommerce' )
											);
											?>
										</span>
									</span>
								</label>
							</div>

							<!--
							Nur sichtbar, wenn BYOK ausgewaehlt UND Anthropic als Anbieter
							gewaehlt ist (siehe js/settings.js, updateByokRowVisibility()).
							Folgeauftrag "Sichere Schluesselspeicherung": AKTIVES
							Passwortfeld (type="password", damit der Wert nicht im
							Klartext auf dem Bildschirm steht) - speichert per PATCH
							/tenants/settings (js/settings.js handleSaveButtonClick()),
							verschluesselt serverseitig (siehe admin/tenant_registration.py).
							Zeigt NIE den tatsaechlichen Wert an - der gemeinsame Status
							darunter (#ki-berater-settings-byok-key-status, siehe dort) wird
							beim Laden ausschliesslich aus dem booleschen hat_eigenen_
							schluessel-Feld befuellt (GET /tenants/me), das Eingabefeld
							selbst bleibt beim Laden IMMER leer.
							-->
							<p id="ki-berater-settings-byok-key-row" style="display:none;">
								<label for="ki-berater-settings-byok-key-input" class="mb-1.5 block text-sm font-medium">
									<?php esc_html_e( 'Anthropic API key', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
									<?php
									// Folgeauftrag "Tooltips fuer erklaerungsbeduerftige Felder"
									// TEIL A Punkt 3.
									ki_berater_render_tooltip_icon(
										__( 'Your own key, created directly with Anthropic - not the credentials that connect this plugin to our service.', 'dtpm-ai-sale-assistant-woocommerce' )
									);
									?>
								</label>
								<input
									type="password"
									id="ki-berater-settings-byok-key-input"
									class="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none placeholder:text-muted-foreground md:text-sm"
									placeholder="sk-ant-..."
									autocomplete="off"
									<?php // Folgeauftrag "Tooltips fuer erklaerungsbeduerftige Felder": siehe aria-label-Kommentar bei ki-berater-settings-llm-byok oben fuer die Begruendung (hier: das <label for> traegt jetzt zusaetzlich den Tooltip-Text). ?>
									aria-label="<?php echo esc_attr__( 'Anthropic API key', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
								/>
								<?php
								/**
								 * DT-112 (BYOK-Modellwahl, Entscheidung DT 23.10.2026): leer
								 * beim Rendern (admin/js/settings.js ladeUndBefuelleByokModellDropdowns()
								 * befuellt es per GET /tenants/byok-modelle) - js/settings.js
								 * updateByokRowVisibility() blendet es zusammen mit der Zeile
								 * selbst ein/aus, keine eigene Sichtbarkeits-Logik noetig.
								 */
								?>
								<label for="ki-berater-settings-byok-modell-anthropic" class="mt-3 mb-1.5 block text-sm font-medium">
									<?php esc_html_e( 'Model', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</label>
								<select
									id="ki-berater-settings-byok-modell-anthropic"
									class="flex h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm"
									aria-label="<?php echo esc_attr__( 'Anthropic model', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
								></select>
							</p>

							<!--
							Folgeauftrag "Mistral-Adapter" TEIL C: Mistral-Gegenstueck zur
							Anthropic-Zeile oben - nur sichtbar, wenn BYOK ausgewaehlt UND
							Mistral als Anbieter gewaehlt ist.
							-->
							<p id="ki-berater-settings-byok-key-row-mistral" style="display:none;">
								<label for="ki-berater-settings-byok-key-input-mistral" class="mb-1.5 block text-sm font-medium">
									<?php esc_html_e( 'Mistral API key', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
									<?php
									ki_berater_render_tooltip_icon(
										__( 'Your own key, created directly with Mistral - not the credentials that connect this plugin to our service.', 'dtpm-ai-sale-assistant-woocommerce' )
									);
									?>
								</label>
								<input
									type="password"
									id="ki-berater-settings-byok-key-input-mistral"
									class="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none placeholder:text-muted-foreground md:text-sm"
									placeholder="..."
									autocomplete="off"
									<?php // Folgeauftrag "Tooltips fuer erklaerungsbeduerftige Felder": siehe aria-label-Kommentar bei ki-berater-settings-llm-byok oben. ?>
									aria-label="<?php echo esc_attr__( 'Mistral API key', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
								/>
								<?php // DT-112 (BYOK-Modellwahl) - siehe Kommentar bei der Anthropic-Zeile oben. ?>
								<label for="ki-berater-settings-byok-modell-mistral" class="mt-3 mb-1.5 block text-sm font-medium">
									<?php esc_html_e( 'Model', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</label>
								<select
									id="ki-berater-settings-byok-modell-mistral"
									class="flex h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm"
									aria-label="<?php echo esc_attr__( 'Mistral model', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
								></select>
							</p>

							<!--
							BUGFIX (Infrastruktur-Befund DT-117, Entscheidung DT
							23.10.2026): OpenAI-Gegenstueck zur Anthropic-/Mistral-Zeile
							oben - nur sichtbar, wenn BYOK ausgewaehlt UND OpenAI als
							Anbieter gewaehlt ist.
							-->
							<p id="ki-berater-settings-byok-key-row-openai" style="display:none;">
								<label for="ki-berater-settings-byok-key-input-openai" class="mb-1.5 block text-sm font-medium">
									<?php esc_html_e( 'OpenAI API key', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
									<?php
									ki_berater_render_tooltip_icon(
										__( 'Your own key, created directly with OpenAI - not the credentials that connect this plugin to our service.', 'dtpm-ai-sale-assistant-woocommerce' )
									);
									?>
								</label>
								<input
									type="password"
									id="ki-berater-settings-byok-key-input-openai"
									class="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none placeholder:text-muted-foreground md:text-sm"
									placeholder="sk-..."
									autocomplete="off"
									aria-label="<?php echo esc_attr__( 'OpenAI API key', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
								/>
								<?php // DT-112 (BYOK-Modellwahl) - siehe Kommentar bei der Anthropic-Zeile oben. ?>
								<label for="ki-berater-settings-byok-modell-openai" class="mt-3 mb-1.5 block text-sm font-medium">
									<?php esc_html_e( 'Model', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</label>
								<select
									id="ki-berater-settings-byok-modell-openai"
									class="flex h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm"
									aria-label="<?php echo esc_attr__( 'OpenAI model', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
								></select>
							</p>

							<!--
							Folgeauftrag "Mistral-Adapter" TEIL C (KORRIGIERT gegenueber der
							urspruenglich Anthropic-only-Fassung): aus der Anthropic-Zeile
							oben HERAUSGELOEST - EIN gemeinsamer Status fuer den jeweils
							AKTUELL AUSGEWAEHLTEN Anbieter (admin/tenant_registration.py
							_hat_eigenen_schluessel() liefert bereits den zum ausgewaehlten
							byok_anbieter passenden Wert) - waere er weiterhin Teil NUR der
							Anthropic-Zeile, wuerde er beim Umschalten auf Mistral mit
							verschwinden, obwohl er dort genauso gilt. Sichtbar, sobald
							BYOK ausgewaehlt ist, UNABHAENGIG vom Anbieter (siehe
							js/settings.js updateByokRowVisibility()).
							-->
							<p id="ki-berater-settings-byok-key-status-row" style="display:none;">
								<span id="ki-berater-settings-byok-key-status" class="block text-xs text-muted-foreground"></span>
							</p>
						</div>
					</div>

					<!-- Card: Support-Kontakt / Eskalationsziel (TEIL B, Folgeauftrag
					"Konfigurierbares Eskalationsziel mit ehrlicherem Linktext") -
					eskalation_typ/eskalation_ziel gehen ueber DENSELBEN globalen
					"Speichern"-Button wie KI-Modell-Verwaltung/Wissenspool-Teilnahme
					(EIN gemeinsamer PATCH /tenants/settings-Aufruf, siehe js/settings.js
					handleSaveButtonClick() - kein eigener Button hier, gleiches Prinzip
					wie bei den beiden bestehenden Karten). -->
					<div
						data-slot="card"
						class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl"
					>
						<div
							data-slot="card-header"
							class="group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)"
						>
							<h2 data-slot="card-title" class="text-base leading-snug font-medium group-data-[size=sm]/card:text-sm">
								<?php esc_html_e( 'Support Contact', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
							</h2>
						</div>
						<div data-slot="card-content" class="px-(--card-spacing) space-y-5">
							<div class="grid w-full gap-3">
								<label class="flex cursor-pointer items-start gap-3 rounded-lg border p-3">
									<input
										type="radio"
										name="ki-berater-settings-eskalation-typ"
										id="ki-berater-settings-eskalation-email"
										value="email"
										class="mt-0.5"
									/>
									<span>
										<span class="block text-sm font-medium"><?php esc_html_e( 'Email', 'dtpm-ai-sale-assistant-woocommerce' ); ?></span>
									</span>
								</label>
								<label class="flex cursor-pointer items-start gap-3 rounded-lg border p-3">
									<input
										type="radio"
										name="ki-berater-settings-eskalation-typ"
										id="ki-berater-settings-eskalation-url"
										value="url"
										class="mt-0.5"
									/>
									<span>
										<span class="block text-sm font-medium"><?php esc_html_e( 'Custom URL (form, chat, etc.)', 'dtpm-ai-sale-assistant-woocommerce' ); ?></span>
									</span>
								</label>
							</div>

							<!-- Nur sichtbar bei ausgewaehltem Typ "email" (siehe js/settings.js, updateEskalationZielVisibility()) -->
							<p id="ki-berater-settings-eskalation-email-row" style="display:none;">
								<label for="ki-berater-settings-eskalation-email-ziel-input" class="mb-1.5 block text-sm font-medium">
									<?php esc_html_e( 'Target address', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</label>
								<input
									type="text"
									id="ki-berater-settings-eskalation-email-ziel-input"
									class="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 md:text-sm"
									placeholder="<?php echo esc_attr__( "leave empty to use your website's default sender address", 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
								/>
							</p>

							<!-- Nur sichtbar bei ausgewaehltem Typ "url" (siehe js/settings.js, updateEskalationZielVisibility()) -->
							<p id="ki-berater-settings-eskalation-url-row" style="display:none;">
								<label for="ki-berater-settings-eskalation-url-ziel-input" class="mb-1.5 block text-sm font-medium">
									<?php esc_html_e( 'Target URL', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</label>
								<input
									type="text"
									id="ki-berater-settings-eskalation-url-ziel-input"
									class="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 md:text-sm"
									placeholder="<?php echo esc_attr__( 'https://your-shop.com/contact', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
								/>
							</p>
						</div>
					</div>

					<!-- Card: Chat-Widget (Folgeauftrag "Konfigurierbarer Widget-Titel") -
					eigenes Kartenfeld, aber TEIL des globalen "Speichern"-Buttons wie
					KI-Modell-Verwaltung/Support-Kontakt oben (EIN gemeinsamer PATCH
					/tenants/settings-Aufruf, siehe js/settings.js
					handleSaveButtonClick()) - kein eigener Button hier. -->
					<div
						data-slot="card"
						class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl"
					>
						<div
							data-slot="card-header"
							class="group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)"
						>
							<h2 data-slot="card-title" class="text-base leading-snug font-medium group-data-[size=sm]/card:text-sm">
								<?php esc_html_e( 'Chat Widget', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
							</h2>
						</div>
						<div data-slot="card-content" class="px-(--card-spacing) space-y-5">
							<div>
								<label for="ki-berater-settings-widget-titel-input" class="mb-1.5 block text-sm font-medium">
									<?php esc_html_e( 'Advisory widget title', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</label>
								<!-- DT-124 (26.10.2026): Platzhalter zeigte bisher "Start
								consultation" - ein noch aelterer Wortlaut, der schon bei der
								Umbenennung auf "Start assistant" (Auftrag "Widget Phase 1
								Teil 1", 06.10.2026) uebersehen wurde. Jetzt "Ask Nori",
								konsistent mit dem neuen Standardnamen (frontend/chat-widget.php
								defaultWidgetTitle). -->
								<input
									type="text"
									id="ki-berater-settings-widget-titel-input"
									class="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none placeholder:text-muted-foreground md:text-sm"
									placeholder="<?php echo esc_attr__( 'Ask Nori', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
								/>
								<p class="mt-1.5 text-xs text-muted-foreground">
									<?php esc_html_e( 'Appears as a small label next to the closed chat button and as a heading in the opened consultation window.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</p>
							</div>
							<!-- Folgeauftrag "Diagnose Chat-Widget/Fragevorschlaege/Cookie-
							Banner" TEIL B: zusaetzlicher Sicherheitsabstand vom unteren
							Bildschirmrand, ADDIERT zum bisherigen festen Basisabstand
							(siehe frontend/css/chat-widget.css) - fuer Shops, deren
							eigenes Cookie-Consent-Banner ebenfalls die untere rechte
							Ecke nutzt und sonst vom Chat-Widget ueberlappt wuerde. Keine
							automatische Erkennung fremder Consent-Plugins moeglich (kein
							verlaessliches, generisches Markup), deshalb bewusst ein
							manuell einstellbarer Wert statt einer Heuristik. min/max=0/400
							ist nur die CLIENTSEITIGE Eingabehilfe - die eigentliche
							Begrenzung erzwingt admin/tenant_registration.py
							update_tenant_settings() serverseitig. -->
							<div>
								<label for="ki-berater-settings-widget-bottom-offset-input" class="mb-1.5 block text-sm font-medium">
									<?php esc_html_e( 'Extra spacing above the bottom edge (px)', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</label>
								<input
									type="number"
									id="ki-berater-settings-widget-bottom-offset-input"
									class="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none placeholder:text-muted-foreground md:text-sm"
									min="0"
									max="400"
									step="1"
									placeholder="0"
								/>
								<p class="mt-1.5 text-xs text-muted-foreground">
									<?php esc_html_e( 'Raises the chat widget above the bottom edge - useful if your own cookie consent banner uses the same corner. 0 keeps the default position.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</p>
							</div>
						</div>
					</div>

					<!-- Card: Fragevorschlaege im Chat-Widget (Folgeauftrag "Fragevorschlaege
					im Chat-Widget an-/abschaltbar", TEIL A) - TEIL des globalen
					"Speichern"-Buttons wie die uebrigen Karten oben, kein eigener Button
					hier. Native Checkbox statt eines eigenen Schalter-Bauteils - gleiches
					Prinzip/gleiche Begruendung wie bei der Wissenspool-Teilnahme-Karte
					unten (kein Switch-Komponente im Design-System verfuegbar, siehe
					Docblock oben). -->
					<div
						data-slot="card"
						class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl"
					>
						<div
							data-slot="card-header"
							class="group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)"
						>
							<h2 data-slot="card-title" class="text-base leading-snug font-medium group-data-[size=sm]/card:text-sm">
								<?php esc_html_e( 'Suggested Questions in the Chat Widget', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
							</h2>
						</div>
						<div data-slot="card-content" class="px-(--card-spacing)">
							<label class="flex items-start gap-3">
								<input type="checkbox" id="ki-berater-settings-fragevorschlaege-checkbox" class="mt-0.5" checked />
								<span class="block text-sm leading-6 text-muted-foreground">
									<?php esc_html_e( 'Show clickable example questions about your advisory topics when the chat widget is first opened.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</span>
							</label>
						</div>
					</div>

					<!-- Card: Tonalitaet (lg:col-span-2, TEIL A, Folgeauftrag
					"Konfigurierbare Tonalitaet") - eigener "Tonalitaet speichern"-Button
					(POST /tonality/save), ANDERER Endpunkt als der globale
					"Speichern"-Button unten, siehe Auftrag Punkt 4. -->
					<div
						data-slot="card"
						class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl lg:col-span-2"
					>
						<div
							data-slot="card-header"
							class="group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)"
						>
							<h2 data-slot="card-title" class="text-base leading-snug font-medium group-data-[size=sm]/card:text-sm">
								<?php esc_html_e( 'Tone of Voice', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
							</h2>
						</div>
						<div data-slot="card-content" class="px-(--card-spacing) space-y-5">
							<!-- FIX 2 (Folgeauftrag): zeigt IMMER den tatsaechlich aktiven,
							gespeicherten Zustand (aus GET /tonality, siehe js/settings.js
							renderTonalityCurrent()) - UNABHAENGIG vom Freitextfeld weiter
							unten, das nur fuer eine NEUE manuelle Eingabe gedacht ist, keine
							Anzeige des Ist-Zustands. Startwert hier bewusst der "Noch keine
							Tonalitaet..."-Text statt leer, damit der Bereich waehrend des
							Ladens nicht wie ein kaputtes/leeres Element aussieht. -->
							<div
								id="ki-berater-settings-tonality-current"
								class="rounded-lg border bg-muted/30 p-4 text-sm font-medium"
							>
								<?php esc_html_e( 'No tone of voice set yet - the default tone applies.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
							</div>

							<div>
								<label for="ki-berater-settings-tonality-urls-input" class="mb-1.5 block text-sm font-medium">
									<?php esc_html_e( 'Example pages from your website (up to 3, one URL per line)', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</label>
								<textarea
									id="ki-berater-settings-tonality-urls-input"
									rows="3"
									class="flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm transition-colors outline-none placeholder:text-muted-foreground"
									placeholder="<?php echo esc_attr__( 'https://your-shop.com/about-us', 'dtpm-ai-sale-assistant-woocommerce' ); ?>&#10;<?php echo esc_attr__( 'https://your-shop.com/blog/example-article', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
								></textarea>
								<!-- FIX 1 (Folgeauftrag): "button button-primary" (WordPress-
								eigene Admin-Button-Klassen) ergaenzt - fehlten hier, obwohl die
								analoge primaere Aktion auf einer anderen Registerkarte
								(admin/causal-chain-page.php, "Entwurf erstellen") sie traegt,
								siehe dort fuer den 1:1-Vergleich. -->
								<button
									type="button"
									id="ki-berater-settings-tonality-analyze-button"
									class="button button-primary group/button mt-2 inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/80 h-8 gap-1.5 px-2.5"
								>
									<?php esc_html_e( 'Analyze tone of voice', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
								</button>
							</div>

							<!-- Von js/settings.js renderTonalitySuggestions() dynamisch befuellt (leer/versteckt bis dahin), gleiches Prinzip wie renderStages() in js/causal-chain.js -->
							<div id="ki-berater-settings-tonality-suggestions" class="grid gap-3" style="display:none;"></div>

							<div class="grid w-full gap-3">
								<label class="flex cursor-pointer items-start gap-3 rounded-lg border p-3">
									<input
										type="radio"
										name="ki-berater-settings-tonality-source"
										id="ki-berater-settings-tonality-manual-radio"
										value="manual"
										class="mt-0.5"
									/>
									<span class="block w-full">
										<span class="mb-1.5 block text-sm font-medium"><?php esc_html_e( 'Or set manually', 'dtpm-ai-sale-assistant-woocommerce' ); ?></span>
										<textarea
											id="ki-berater-settings-tonality-manual-input"
											rows="3"
											class="flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm transition-colors outline-none placeholder:text-muted-foreground"
											placeholder="<?php echo esc_attr__( 'e.g. Casual and humorous, addresses customers informally, likes using emojis.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
										></textarea>
									</span>
								</label>
							</div>
						</div>
						<div data-slot="card-footer" class="flex items-center rounded-b-xl border-t bg-muted/50 p-(--card-spacing)">
							<button
								type="button"
								id="ki-berater-settings-tonality-save-button"
								class="button button-primary group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/80 h-8 gap-1.5 px-2.5"
							>
								<?php esc_html_e( 'Save tone of voice', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
							</button>
						</div>
					</div>
					<!-- Card: Wissenspool-Teilnahme (lg:col-span-2, wie im v0-Mockup) -->
					<div
						data-slot="card"
						class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl lg:col-span-2"
					>
						<div
							data-slot="card-header"
							class="group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)"
						>
							<h2 data-slot="card-title" class="text-base leading-snug font-medium group-data-[size=sm]/card:text-sm">
								<?php esc_html_e( 'Knowledge Pool Participation', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
							</h2>
						</div>
						<div data-slot="card-content" class="px-(--card-spacing)">
							<label class="flex items-start gap-3">
								<input type="checkbox" id="ki-berater-settings-wissenspool-checkbox" class="mt-0.5" />
								<span class="block text-sm leading-6 text-muted-foreground">
									<?php
									esc_html_e( 'Share anonymized expertise from your confirmed causal chains (category type and the order of decision factors, with no traceability whatsoever to your shop) to improve recommendation quality for all merchants.', 'dtpm-ai-sale-assistant-woocommerce' );
									?>
								</span>
							</label>
							<!-- TEIL C (Folgeauftrag "Wissenspool als echter Moat"): NUR sichtbar,
							solange tarifstufe === 'free' ist (js/settings.js renderSettingsForm()) -
							erklaert, warum die Checkbox oben dort zusaetzlich deaktiviert ist. -->
							<p id="ki-berater-settings-wissenspool-free-hint" class="text-xs text-muted-foreground mt-2" style="display:none;">
								<?php esc_html_e( 'Mandatory part of the free plan.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
							</p>
						</div>
					</div>

				</div>

				<!-- Nutzer-Feedback (Screenshot der KI-Modell-Verwaltung-Karte):
				"ich wuerde einen Speichern-Knopf erwarten" - der globale
				"Speichern"-Button (s.o., speichert KI-Modell-Verwaltung +
				Support-Kontakt + Wissenspool-Teilnahme gemeinsam) sass bisher
				NUR im Fusszeilenbereich der Wissenspool-Teilnahme-Karte, ganz
				unten auf der Seite - beim Betrachten der KI-Modell-Verwaltung-
				oder Support-Kontakt-Karte (weiter oben) war kein Speichern-
				Button sichtbar, kein erkennbarer Zusammenhang zur Wissenspool-
				Karte. Entscheidung (Rueckfrage im Chat): statt einen zweiten,
				redundanten Button direkt unter KI-Modell-Verwaltung zu
				ergaenzen, wird der EINE bestehende Button in eine sticky
				Fussleiste verschoben, die beim Scrollen am unteren Viewport-
				Rand kleben bleibt - gleiche ID/Klassen/Verhalten wie zuvor,
				js/settings.js handleSaveButtonClick() unveraendert.
				ERSTER VERSUCH war "position: fixed" ueber die VOLLE
				Viewport-Breite mit manuell zentriertem Innenbereich - das
				zentrierte die Leiste bezogen auf die GESAMTE Bildschirmbreite
				statt auf den tatsaechlichen (durch WordPress' linke
				Adminleiste #adminmenuwrap nach rechts versetzten)
				Inhaltsbereich, wodurch der Button teilweise UNTER der
				Adminleiste landete - dort fing #adminmenuwrap alle Klicks ab
				(siehe realer Playwright-Fehlschlag "Test timeout ...
				#adminmenuwrap ... intercepts pointer events" beim BYOK-Save-
				Test). "position: sticky" (siehe .kb-save-bar,
				ki-berater-design.css) vermeidet das Problem strukturell: die
				Leiste bleibt ein normales Kindelement dieses bereits korrekt
				eingerueckten Containers (erbt dessen Position/Breite/
				Padding aus dem normalen Dokumentfluss, statt sie manuell
				nachzubilden) und nimmt dabei weiterhin echten Platz im Fluss
				ein - deshalb auch KEIN separater Platzhalter-Div mehr noetig
				(im Unterschied zu "position: fixed", das Elemente aus dem
				Fluss herausnimmt). -->
				<div class="kb-save-bar">
					<!-- FIX (gleiches Problem wie FIX 1 bei den Tonalitaets-Buttons
					oben): "button button-primary" (WordPress-eigene Admin-Button-
					Klassen) fehlten hier - ohne sie greift WordPress' eigenes
					.button-Grundstyling (schwarzer Hintergrund, kaum lesbarer Text)
					und ueberschreibt/kollidiert mit den bg-primary/text-primary-
					foreground-Tailwind-Klassen weiter unten in derselben Kette. -->
					<button
						type="button"
						id="ki-berater-settings-save-button"
						class="button button-primary group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/80 h-8 gap-1.5 px-2.5"
					>
						<?php esc_html_e( 'Save', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</button>
				</div>
			</div>
		</div>
	<?php
}
