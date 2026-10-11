<?php
/**
 * Einmalige Secret-Rotation fuer DT-45 (Folgeauftrag "WooCommerce-Plugin:
 * Mandanten-Secret nicht mehr im Quelltext, Token serverseitig beziehen"):
 * das BISHERIGE, bereits im Seitenquelltext oeffentlich gewesene Secret
 * (frontend/chat-widget.php, vor diesem Auftrag) wird beim ersten
 * wp-admin-Aufruf NACH dem Update EINMAL durch ein neues ersetzt (POST
 * /tenants/{tenant_id}/api-secret-erneuern, admin/tenant_registration.py) -
 * ab sofort fordern die sechs Browser-Endpunkte (frontend/js/chat-widget.js)
 * ein kurzlebiges Storefront-Token statt des Secrets selbst an (DT-44
 * Stufe 2), das alte, oeffentlich gewesene Secret wird dadurch SOFORT
 * ungueltig.
 *
 * admin_init statt eines Cron-Jobs: WordPress ruft register_activation_hook()
 * NICHT bei einem reinen Versions-Update auf (nur bei Aktivieren/
 * Deaktivieren) - ein admin_init-Hook laeuft dagegen bei JEDEM wp-admin-
 * Seitenaufruf des Haendlers, ist also der zuverlaessigste Zeitpunkt, "kurz
 * nach dem Update" zu erkennen, ohne auf einen taeglichen Cron warten zu
 * muessen. Bewusst NICHT im Shop-Frontend (kein wp_enqueue_scripts/
 * wp_footer-Hook) - kein zusaetzlicher Kern-API-Aufruf fuer jeden
 * Shop-Besucher.
 *
 * BUGFIX (Befund Infrastruktur 11.10.2026, S1): admin_init laeuft ENTGEGEN
 * der obigen Annahme NICHT nur bei einem echten wp-admin-Seitenaufruf,
 * sondern bei JEDEM Aufruf von admin-ajax.php - also auch beim anonymen
 * Token-Abruf eines Shop-Besuchers (frontend/chat-widget.php
 * ki_berater_ajax_fetch_storefront_token(), wp_ajax_nopriv_-Hook). Im Test
 * loeste bereits der ERSTE Token-Abruf eines nicht angemeldeten Besuchers
 * die Rotation aus - der Changelog versprach dagegen "beim naechsten
 * wp-admin-Seitenaufruf". War die Kern-API dabei kurz nicht erreichbar,
 * versuchte das Plugin die Rotation bei JEDEM weiteren Widget-Aufruf erneut
 * (je bis zu 10 Sekunden Wartezeit, siehe 'timeout' unten) - das Widget
 * haengt dann entsprechend lange, mehrere gleichzeitige Besucher koennen
 * den Austausch parallel anstossen. Zwei Gegenmassnahmen: (1) ein
 * wp_doing_ajax()/current_user_can()-Wächter laesst die Funktion kuenftig
 * NUR bei einem echten wp-admin-Seitenaufruf des angemeldeten Haendlers
 * ueberhaupt starten, admin-ajax.php-Aufrufe (ob angemeldet oder anonym)
 * loesen sie dadurch gar nicht mehr aus; (2) ein kurzer Transient-
 * gestuetzter Sperrfrist-Mechanismus verhindert zusaetzlich einen erneuten
 * Versuch unmittelbar nach einem Fehlschlag, selbst bei mehreren
 * wp-admin-Seitenaufrufen des Haendlers kurz hintereinander.
 *
 * Einmaliger boolescher Flag statt eines Versionsvergleichs
 * (VORSCHLAG-DT-45-plugin-storefront-token-2026-10-10.md, "Offene Fragen",
 * Entscheidung DT 10.10.2026): einfacher als eine fest verdrahtete
 * Schwellenversion, und von Natur aus idempotent - der Flag wird NUR nach
 * einem TATSAECHLICH erfolgreichen Aufruf gesetzt (siehe unten), ein
 * voruebergehend nicht erreichbarer Kern-API-Dienst verzoegert die Rotation
 * nur (naechster admin_init-Aufruf nach Ablauf der Sperrfrist versucht es
 * erneut), bricht sie nicht ab.
 *
 * Downgrade-Fall (auf eine Plugin-Fassung VOR diesem Auftrag) ist
 * ungefaehrlich, braucht keine eigene Behandlung: eine aeltere Fassung
 * liest ki_berater_api_secret weiterhin als rohen X-Tenant-Secret-Wert aus
 * derselben Options-Spalte - die Rotation aendert nur den WERT, nicht die
 * Spalte/das Format.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

add_action( 'admin_init', 'ki_berater_maybe_rotate_secret_fuer_storefront_token' );

// BUGFIX (Befund Infrastruktur 11.10.2026, S1): siehe Datei-Docblock oben -
// wie lange ein Fehlschlag weitere Versuche sperrt.
const KI_BERATER_SECRET_ROTATION_SPERRFRIST_SEKUNDEN = 5 * MINUTE_IN_SECONDS;

/**
 * Siehe Datei-Docblock oben. Still (kein admin_notice bei Erfolg/Fehlschlag) -
 * der Haendler merkt von dieser Rotation nichts, sie ist eine reine
 * Hintergrund-Absicherung, kein Vorgang, der seine Aufmerksamkeit braucht.
 */
function ki_berater_maybe_rotate_secret_fuer_storefront_token() {
	if ( get_option( 'ki_berater_secret_rotiert_fuer_storefront_token' ) ) {
		return;
	}
	// BUGFIX (Befund Infrastruktur 11.10.2026, S1): NUR bei einem echten
	// wp-admin-Seitenaufruf des angemeldeten Haendlers starten - admin_init
	// laeuft sonst auch bei JEDEM admin-ajax.php-Aufruf (ob angemeldet oder
	// anonym), siehe Datei-Docblock oben.
	if ( wp_doing_ajax() || ! current_user_can( 'manage_options' ) ) {
		return;
	}
	if ( get_transient( 'ki_berater_secret_rotation_sperrfrist' ) ) {
		return;
	}
	if ( ! ki_berater_hat_eingerichtete_verbindung() ) {
		return;
	}

	$tenant_id = get_option( 'ki_berater_tenant_id' );
	$response  = wp_remote_post(
		trailingslashit( KI_BERATER_API_URL ) . 'tenants/' . $tenant_id . '/api-secret-erneuern',
		array(
			'headers' => ki_berater_auth_headers(),
			'timeout' => 10,
		)
	);

	if ( is_wp_error( $response ) || 200 !== wp_remote_retrieve_response_code( $response ) ) {
		// Sperrfrist statt eines sofortigen erneuten Versuchs beim naechsten
		// wp-admin-Seitenaufruf - Flag bleibt ungesetzt, nach Ablauf der
		// Sperrfrist versucht es der naechste admin_init-Aufruf erneut.
		set_transient( 'ki_berater_secret_rotation_sperrfrist', true, KI_BERATER_SECRET_ROTATION_SPERRFRIST_SEKUNDEN );
		return;
	}

	$body = json_decode( wp_remote_retrieve_body( $response ), true );
	if ( empty( $body['api_secret'] ) ) {
		set_transient( 'ki_berater_secret_rotation_sperrfrist', true, KI_BERATER_SECRET_ROTATION_SPERRFRIST_SEKUNDEN );
		return;
	}

	update_option( 'ki_berater_api_secret', $body['api_secret'] );
	update_option( 'ki_berater_secret_rotiert_fuer_storefront_token', true );
}
