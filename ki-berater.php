<?php
/**
 * Plugin Name: DT-PM AI Sale Assistant for WooCommerce
 * Description: AI-powered WooCommerce assistant using a merchant-reviewed decision model per category - not keyword search or generic AI chat.
 * Version: 1.5.0
 * Author: DT PM GmbH
 * Author URI: https://dt-pm.eu
 * License: GPLv2 or later
 * License URI: https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain: dtpm-ai-sale-assistant-woocommerce
 * Domain Path: /languages
 * WC requires at least: 8.0
 * WC tested up to: 11.2
 * Requires Plugins: woocommerce
 */

// Kapselungsregel (ARCHITECTURE.md Abschnitt 2): Dieses Plugin gehoert zur
// Integration Layer, nicht zur Kern-Anwendung. Es kennt nur WooCommerce/
// wp-admin und ruft die shopsystem-agnostische Kern-API (admin/ FastAPI-
// Modul) ausschliesslich per HTTP auf - kein direkter Python-Import,
// keine geteilte Datenbankverbindung.

if ( ! defined( 'ABSPATH' ) ) {
	exit; // Kein Direktzugriff.
}

// HPOS-Kompatibilitaet (High-Performance Order Storage, WooCommerce-Marketplace-
// Pflichtangabe): dieses Plugin liest/schreibt an keiner Stelle Bestelldaten
// direkt ueber $wpdb/wp_posts/wp_postmeta, sondern ausschliesslich Produkte
// (wc_get_product() u. Ae.) sowie den regulaeren wc-ajax=add_to_cart-Pfad -
// beides unabhaengig davon, ob HPOS aktiv ist. Mit aktiviertem HPOS in der
// lokalen Testumgebung funktionsgeprueft (Dashboard-/Diagnose-Seite, keine
// Fehler), siehe RUECKMELDUNG-pruefung-woocommerce-marketplace-voraussetzungen.md
// Punkt 2. class_exists()-Absicherung fuer WooCommerce-Versionen vor
// Einfuehrung der Features-API (siehe "WC requires at least" oben).
add_action(
	'before_woocommerce_init',
	function () {
		if ( class_exists( \Automattic\WooCommerce\Utilities\FeaturesUtil::class ) ) {
			\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'custom_order_tables', __FILE__, true );
		}
	}
);

// Basis-URL der Kern-API. Produktiv-Standard (Folgeauftrag "Produktiv-API
// als neuer Standardwert"): https://api.dt-pm.eu - JEDER Haendler (Willenbrock
// und alle kuenftigen) bekommt die richtige Adresse automatisch mit dem
// Plugin-Update, OHNE eigenes Backoffice-Feld und OHNE eigene
// wp-config.php-Anpassung. NUR fuer unsere eigene lokale Entwicklung VOR
// diesem Plugin in wp-config.php ueberschreiben (z. B.
// define('KI_BERATER_API_URL', 'http://localhost:8000');) - diese
// Ueberschreibbarkeit bleibt technisch bestehen, ist aber ausschliesslich
// fuer diesen Zweck gedacht, nicht fuer Haendler.
if ( ! defined( 'KI_BERATER_API_URL' ) ) {
	define( 'KI_BERATER_API_URL', 'https://api.dt-pm.eu' );
}

define( 'KI_BERATER_PLUGIN_DIR', plugin_dir_path( __FILE__ ) );
define( 'KI_BERATER_PLUGIN_URL', plugin_dir_url( __FILE__ ) );
// War lange bei '0.1.0' eingefroren, waehrend der Plugin-Header oben schon
// weiterlief - dient als wp_enqueue_script()/wp_enqueue_style()-Cache-
// Busting-Version, ein veralteter Wert liess den Browser also
// stillschweigend alte JS-Bundles weiterservieren. Ab jetzt synchron mit dem
// Header oben halten, bei jeder Aenderung an admin/js/*.js ODER admin/css/*.css
// BEIDE hochzaehlen (war zuletzt auseinandergelaufen - 0.1.13 im Header,
// 0.1.12 hier - hiermit wieder angeglichen).
define( 'KI_BERATER_VERSION', '1.5.0' );

require_once KI_BERATER_PLUGIN_DIR . 'admin/diagnosis-page.php';
require_once KI_BERATER_PLUGIN_DIR . 'admin/category-analysis-page.php';
require_once KI_BERATER_PLUGIN_DIR . 'admin/causal-chain-page.php';
require_once KI_BERATER_PLUGIN_DIR . 'admin/content-page.php';
require_once KI_BERATER_PLUGIN_DIR . 'admin/settings-page.php';
require_once KI_BERATER_PLUGIN_DIR . 'admin/service-agent-page.php';
require_once KI_BERATER_PLUGIN_DIR . 'admin/status-page.php';
// Sechster Tab "Hilfe" (Folgeauftrag "Onboarding-Funktionen: Hilfe-Reiter +
// einfache Guided Tour" TEIL A) - rein statischer Inhalt, siehe Docblock
// dort.
require_once KI_BERATER_PLUGIN_DIR . 'admin/help-page.php';
// Fasst die vier obigen Seiten als Tab-Panels auf einer gemeinsamen Seite
// zusammen (siehe Docblock dort) - ruft deren ki_berater_render_*_page()-
// Funktionen direkt auf.
require_once KI_BERATER_PLUGIN_DIR . 'admin/dashboard-page.php';
// Taeglicher Lagerstatus-Sync (siehe Docblock dort) - kein UI, aber braucht
// ki_berater_fetch_sample_products() aus category-analysis-page.php oben,
// deshalb erst danach eingebunden.
require_once KI_BERATER_PLUGIN_DIR . 'admin/availability-sync.php';
// Taegliche Testmonat-Hintergrundpruefung (Folgeauftrag "Gratis-Stufe mit
// Mengengrenze, Testmonat und Vaterprodukt-Staffelung", TEIL B) - kein UI,
// eigener Cron-Hook analog zu admin/availability-sync.php.
require_once KI_BERATER_PLUGIN_DIR . 'admin/testmonat-check.php';
// Taegliche Lizenzschluessel-Hintergrundpruefung (Folgeauftrag "Zweiter Kauf
// verbinden-Pfad fuer dt-pm.eu-Lizenzschluessel" TEIL D) - kein UI, eigener
// Cron-Hook analog zu admin/testmonat-check.php.
require_once KI_BERATER_PLUGIN_DIR . 'admin/lizenz-check.php';
// DT-101 (Richtlinientexte fuer den Service-Agent) - kein eigenes UI, aber
// braucht ki_berater_hat_eingerichtete_verbindung()/ki_berater_auth_headers()
// (beide weiter unten in dieser Datei definiert - Funktionsaufloesung
// passiert erst zur Laufzeit, die Require-Reihenfolge ist hier deshalb
// unkritisch) - eigener Cron-Hook analog zu admin/lizenz-check.php,
// zusaetzlich ein save_post-Hook (siehe dortiger Docblock).
require_once KI_BERATER_PLUGIN_DIR . 'admin/richtlinien-sync.php';
// Stuendlicher Fortsetzungs-Check fuer die Produktabdeckung-Verarbeitung
// (Folgeauftrag "Zuverlaessigkeit der Produktabdeckung-Verarbeitung" TEIL B) -
// kein UI, eigener Cron-Hook analog zu admin/availability-sync.php. Braucht
// ki_berater_fetch_sample_products() aus admin/category-analysis-page.php
// oben, deshalb erst danach eingebunden (siehe Docblock dort).
require_once KI_BERATER_PLUGIN_DIR . 'admin/content-processing-resume.php';
// Einmalige Secret-Rotation fuer DT-45 (Folgeauftrag "WooCommerce-Plugin:
// Mandanten-Secret nicht mehr im Quelltext, Token serverseitig beziehen") -
// kein UI, eigener admin_init-Hook (siehe Docblock dort fuer die
// Begruendung, warum kein Cron).
require_once KI_BERATER_PLUGIN_DIR . 'admin/storefront-token-rotation.php';
// Chat-Widget (ARCHITECTURE.md Abschnitt 4.8, Punkt 2): Shop-FRONTEND, kein
// wp-admin - komplett getrennt von den obigen admin/*.php-Dateien (siehe
// Docblock dort), eigener wp_enqueue_scripts()/wp_footer()-Hook statt
// admin_enqueue_scripts()/add_menu_page().
require_once KI_BERATER_PLUGIN_DIR . 'frontend/chat-widget.php';

// Folgeauftrag "Plugin-Check-Einreichungswarnungen beheben": der fruehere
// ki_berater_load_textdomain()-Aufruf (load_plugin_textdomain() auf
// 'plugins_loaded') ist seit WordPress 4.6 fuer im Verzeichnis gelistete
// Plugins ueberfluessig - WordPress laedt die passende .mo-Datei aus
// languages/ dann automatisch selbst, sobald das Plugin auf
// wordpress.org gelistet ist (Uebersetzungen kommen automatisch von
// translate.wordpress.org, sobald dort gepflegt). Betrifft NUR diesen
// manuellen Ladeaufruf - die languages/dtpm-ai-sale-assistant-woocommerce.pot/-de_DE.po/
// -de_DE.mo-Dateien selbst bleiben unveraendert bestehen.

register_activation_hook( __FILE__, 'ki_berater_activate' );
register_deactivation_hook( __FILE__, 'ki_berater_deactivate' );
add_action( 'admin_menu', 'ki_berater_register_menu' );
add_action( 'admin_notices', 'ki_berater_maybe_show_connection_notice' );
add_action( 'admin_enqueue_scripts', 'ki_berater_enqueue_styles' );
// Cron-Callback fuer den in admin/availability-sync.php definierten,
// taeglichen Lagerstatus-Sync - Registrierung/Deregistrierung des Zeitplans
// selbst passiert in ki_berater_activate()/ki_berater_deactivate() unten.
add_action( KI_BERATER_AVAILABILITY_CRON_HOOK, 'ki_berater_run_availability_sync' );
// Cron-Callback fuer den woechentlichen Abdeckungs-Check (KVP Mechanismus 1,
// siehe admin/availability-sync.php) - gleiches Registrierungs-/
// Deregistrierungs-Prinzip wie oben.
add_action( KI_BERATER_COVERAGE_CHECK_CRON_HOOK, 'ki_berater_run_coverage_check' );
// Cron-Callback fuer die taegliche Testmonat-Hintergrundpruefung (siehe
// admin/testmonat-check.php) - gleiches Registrierungs-/Deregistrierungs-
// Prinzip wie oben.
add_action( KI_BERATER_TESTMONAT_CHECK_CRON_HOOK, 'ki_berater_run_testmonat_check' );
// Cron-Callback fuer die taegliche Lizenzschluessel-Hintergrundpruefung
// (siehe admin/lizenz-check.php) - gleiches Registrierungs-/
// Deregistrierungs-Prinzip wie oben.
add_action( KI_BERATER_LIZENZ_CHECK_CRON_HOOK, 'ki_berater_run_lizenz_check' );
// Cron-Callback fuer die taegliche Richtlinientext-Synchronisierung (siehe
// admin/richtlinien-sync.php) - gleiches Registrierungs-/Deregistrierungs-
// Prinzip wie oben. Zusaetzlich der ERSTE save_post-Hook dieses Plugins -
// feuert SOFORT beim Speichern einer zugeordneten Seite, siehe dortiger
// Docblock fuer die Begruendung der Autosave-/Revisions-Wachen.
add_action( KI_BERATER_RICHTLINIEN_SYNC_CRON_HOOK, 'ki_berater_run_richtlinien_sync' );
add_action( 'save_post', 'ki_berater_richtlinien_on_save_post' );
// Cron-Callback fuer den stuendlichen Produktabdeckung-Fortsetzungs-Check
// (siehe admin/content-processing-resume.php) - gleiches Registrierungs-/
// Deregistrierungs-Prinzip wie oben.
add_action( KI_BERATER_CONTENT_PROCESSING_RESUME_CRON_HOOK, 'ki_berater_run_content_processing_resume' );

/**
 * WordPress.org-Review 28.09.2026 (Guideline 7, "automatically contact
 * external servers without explicit and authorized consent"): Bis 1.0.1
 * rief diese Funktion beim reinen Aktivieren des Plugins - OHNE jede
 * Haendlerhandlung ausser dem Aktivieren-Klick selbst - bereits
 * POST /tenants/register auf und uebertrug Shop-URL und -Name. Das ist
 * jetzt entfernt: register_activation_hook() feuert bei JEDER Aktivierung,
 * unabhaengig davon, ob der Haendler das Plugin ueberhaupt nutzen will -
 * kein Ersatz fuer eine ausdrueckliche Einwilligung.
 *
 * Die eigentliche Tenant-Selbstregistrierung (ARCHITECTURE.md Abschnitt
 * 4.7 - der Haendler gibt weiterhin NIEMALS eine Tenant-ID manuell ein)
 * passiert jetzt erst durch einen expliziten Klick auf "Connect this
 * store" im Hinweis, den ki_berater_maybe_show_connection_notice() zeigt,
 * solange keine Tenant-ID lokal gespeichert ist - siehe
 * ki_berater_ajax_connect_store() unten fuer die eigentliche Anfrage
 * (identischer Aufruf/dieselbe Fehlerbehandlung wie zuvor hier, nur durch
 * eine ausdrueckliche Handlung ausgeloest statt automatisch).
 *
 * Registriert weiterhin den taeglichen Lagerstatus-Sync-Cron, den
 * woechentlichen Abdeckungs-Check-Cron (beide siehe
 * admin/availability-sync.php), den taeglichen Testmonat-Check-Cron (siehe
 * admin/testmonat-check.php), den taeglichen Lizenzschluessel-Check-Cron
 * (siehe admin/lizenz-check.php) UND den stuendlichen Produktabdeckung-
 * Fortsetzungs-Check (siehe admin/content-processing-resume.php) - rein
 * lokale wp_schedule_event()-Aufrufe ohne jeden Netzwerkzugriff. Jeder
 * dieser Cron-Callbacks bricht selbst OHNE jede Netzwerkanfrage ab, solange
 * ki_berater_hat_eingerichtete_verbindung() false liefert (Folgeauftrag
 * "AK-63, konkreter Fix", siehe dortige Definition) - vor dem expliziten
 * "Connect this store"-Klick ist das immer der Fall, es geht also
 * weiterhin KEINE automatische Anfrage vom Cron aus.
 */
function ki_berater_activate() {
	ki_berater_schedule_availability_sync();
	ki_berater_schedule_coverage_check();
	ki_berater_schedule_testmonat_check();
	ki_berater_schedule_lizenz_check();
	ki_berater_schedule_content_processing_resume();
	ki_berater_schedule_richtlinien_sync();
}

add_action( 'wp_ajax_ki_berater_connect_store', 'ki_berater_ajax_connect_store' );

/**
 * DT-72 (Entscheidung DT/Infrastruktur 11.10.2026, siehe
 * VORSCHLAG-DT-72-avv-zustimmung-backoffice-2026-10-11.md): liefert die
 * aktuelle AVV-Fassungsnummer (Auftragsverarbeitungsvertrag) + beide
 * Sprachfassungs-URLs von GET /avv/aktuelle-fassung
 * (admin/avv.py, BEWUSST OHNE X-Tenant-Secret - oeffentlicher,
 * mandantenloser Wert, siehe dortiger Docblock). Wird SERVERSEITIG beim
 * Rendern des "Connect this store"-Hinweises aufgerufen (nicht per AJAX
 * aus dem Browser) - zu diesem Zeitpunkt existiert noch keine tenant_id/
 * kein Secret, aber auch kein Grund, einen zusaetzlichen Ajax-Umweg fuer
 * einen rein lesenden, oeffentlichen Wert einzufuehren. null bei jedem
 * Fehler (Netzwerk, falscher Status, unvollstaendige Antwort) - der
 * Aufrufer zeigt dann bewusst GAR KEIN Connect-Formular an: ohne die
 * aktuelle Fassungsnummer gibt es keine informierte Zustimmung.
 */
function ki_berater_fetch_avv_fassung() {
	$response = wp_remote_get(
		trailingslashit( KI_BERATER_API_URL ) . 'avv/aktuelle-fassung',
		array( 'timeout' => 10 )
	);
	if ( is_wp_error( $response ) || 200 !== wp_remote_retrieve_response_code( $response ) ) {
		return null;
	}
	$body = json_decode( wp_remote_retrieve_body( $response ), true );
	if ( empty( $body['fassung'] ) || empty( $body['url_de'] ) || empty( $body['url_en'] ) ) {
		return null;
	}
	return $body;
}

/**
 * Fuehrt die Tenant-Selbstregistrierung aus, ausgeloest durch den
 * "Connect this store"-Button in ki_berater_maybe_show_connection_notice()
 * (admin/js/connect.js) - siehe Docblock von ki_berater_activate() oben fuer
 * den Anlass. Inhaltlich identisch zur fruehen, jetzt entfernten
 * Aktivierungslogik: POST /tenants/register mit Shop-URL/-Name/-System,
 * gespeicherte Tenant-ID (und, nur bei einer tatsaechlich NEUEN
 * Registrierung, das API-Secret - siehe admin/tenant_registration.py
 * RegisterResponse, "NUR EINMAL angezeigt, analog zu einem API-Schluessel").
 *
 * DT-72: nimmt zusaetzlich avv_fassung aus dem AJAX-Request entgegen (vom
 * Haken in ki_berater_maybe_show_connection_notice()/connect.js gesetzt)
 * und reicht sie unveraendert an POST /tenants/register weiter - dieser
 * Handler selbst validiert/vergleicht die Fassungsnummer NICHT (das
 * macht die Kern-API, siehe RegisterRequest.avv_fassung-Docstring),
 * ebenso wenig ERZWINGT er sie serverseitig (ein aelteres Plugin-JS ohne
 * dieses Feld registriert weiterhin normal).
 */
function ki_berater_ajax_connect_store() {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_send_json_error( array( 'message' => __( 'You do not have permission to do this.', 'dtpm-ai-sale-assistant-woocommerce' ) ), 403 );
	}

	check_ajax_referer( 'ki_berater_connect_store', 'nonce' );

	$request_body = array(
		'shop_url'    => get_site_url(),
		'shop_name'   => get_bloginfo( 'name' ),
		'shop_system' => 'woocommerce',
	);
	if ( ! empty( $_POST['avv_fassung'] ) ) {
		$request_body['avv_fassung'] = sanitize_text_field( wp_unslash( $_POST['avv_fassung'] ) );
	}

	$response = wp_remote_post(
		trailingslashit( KI_BERATER_API_URL ) . 'tenants/register',
		array(
			'headers' => array( 'Content-Type' => 'application/json' ),
			'body'    => wp_json_encode( $request_body ),
			'timeout' => 10,
		)
	);

	if ( is_wp_error( $response ) || 200 !== wp_remote_retrieve_response_code( $response ) ) {
		wp_send_json_error( array( 'message' => __( 'Connecting to the DT-PM AI Sale Assistant service failed - please try again in a moment.', 'dtpm-ai-sale-assistant-woocommerce' ) ), 502 );
	}

	$body = json_decode( wp_remote_retrieve_body( $response ), true );
	if ( empty( $body['tenant_id'] ) ) {
		wp_send_json_error( array( 'message' => __( 'Connecting to the DT-PM AI Sale Assistant service failed - please try again in a moment.', 'dtpm-ai-sale-assistant-woocommerce' ) ), 502 );
	}

	update_option( 'ki_berater_tenant_id', $body['tenant_id'] );
	if ( ! empty( $body['api_secret'] ) ) {
		update_option( 'ki_berater_api_secret', $body['api_secret'] );
	}

	wp_send_json_success();
}

/**
 * Folgeauftrag "Zugriffsschutz" TEIL A: X-Tenant-Secret-Header fuer JEDEN
 * Aufruf eines tenant_id-tragenden Kern-API-Endpunkts (siehe
 * admin/diagnosis_wizard.py verify_tenant_secret()) - EIN zentraler Helfer
 * statt den Header an jeder einzelnen wp_remote_post()/wp_remote_get()-
 * Stelle von Hand zu wiederholen. Liefert ein leeres Array, falls (noch)
 * kein Secret gespeichert ist (z. B. Aktivierung fehlgeschlagen, siehe
 * ki_berater_maybe_show_connection_notice()) - der jeweilige Aufruf
 * scheitert dann serverseitig mit 401 statt hier still zu verschwinden.
 * POST /tenants/register selbst braucht diesen Header NICHT (siehe
 * admin/tenant_registration.py register_tenant()-Docstring).
 */
function ki_berater_auth_headers() {
	$secret = get_option( 'ki_berater_api_secret' );
	if ( empty( $secret ) ) {
		return array();
	}
	return array( 'X-Tenant-Secret' => $secret );
}

/**
 * Folgeauftrag "AK-63, konkreter Fix": true, wenn LOKAL (wp_options) sowohl
 * eine tenant_id ALS AUCH ein api_secret hinterlegt sind - erst DANN ist
 * eine Verbindung tatsaechlich eingerichtet. JEDER Cron-Callback (siehe
 * admin/lizenz-check.php, admin/testmonat-check.php,
 * admin/availability-sync.php, admin/content-processing-resume.php) MUSS
 * dies VOR jedem wp_remote_post()/wp_remote_get() pruefen - "keine
 * Verbindung ohne ausdrueckliche Handlung": ein fehlendes api_secret loeste
 * bisher trotzdem eine ECHTE Netzwerkanfrage aus, die serverseitig ohnehin
 * nur mit 401 beantwortet worden waere (ki_berater_auth_headers() liefert
 * dann ein leeres Array, siehe admin/diagnosis_wizard.py
 * verify_tenant_secret()) - die Anfrage haette also GAR NICHT ERST gestellt
 * werden duerfen, statt sie serverseitig ins Leere laufen zu lassen. Bewusst
 * EIN zentraler Helfer statt einer fuenffachen Kopie derselben
 * Zwei-Options-Pruefung - gleiche Ausnahme vom sonst ueblichen "kein
 * gemeinsames Hilfsmodul zwischen admin/*.php-Dateien"-Prinzip wie bei
 * ki_berater_auth_headers() direkt oberhalb, aus demselben Grund (reiner,
 * zustandsloser Zugriffs-Check ohne Fachlogik).
 */
function ki_berater_hat_eingerichtete_verbindung() {
	return (bool) get_option( 'ki_berater_tenant_id' ) && (bool) get_option( 'ki_berater_api_secret' );
}

/**
 * Folgeauftrag "Tooltips fuer erklaerungsbeduerftige Felder": gemeinsamer
 * Ausgabe-Helfer fuer das CSS-only-Tooltip-Muster (siehe admin/css/ki-
 * berater-design.css, .kb-tooltip/-icon/-content dort fuer die volle
 * Begruendung/Markup-Struktur) - EIN Helfer statt fuenffacher Kopie
 * derselben Markup-Zeile ueber die betroffenen admin/*-page.php-Dateien
 * hinweg. Ausnahme vom sonst ueblichen "kein gemeinsames Hilfsmodul
 * zwischen admin/*.php-Dateien"-Prinzip dieses Projekts: reiner,
 * zustandsloser Ausgabe-Helfer ohne jede Fachlogik, kein Analogon zu den
 * pro Datei geringfuegig unterschiedlichen Fachfunktionen (get_llm_client()
 * u. Ae.), die dieses Prinzip eigentlich verhindern soll - ki-berater.php
 * wird ohnehin von JEDER admin/*-page.php vor deren eigenem Code geladen
 * (siehe require_once-Kette weiter unten).
 *
 * $text MUSS bereits am Aufrufort durch __()/_e() gelaufen sein
 * (Folgeauftraege "Sprachweitergabe an admin-seitige Claude-Aufrufe"/
 * "Umstellung auf Englisch als Quelltext-Sprache") - dieser Helfer selbst
 * uebersetzt nichts, escaped nur. Ein echtes <button> (nicht <span>) als
 * Icon-Traeger: per Tastatur fokussierbar, macht den Tooltip per
 * :focus-within sichtbar (siehe CSS) - aria-label traegt denselben Text
 * wie der sichtbare Tooltip-Inhalt fuer Screenreader.
 */
function ki_berater_render_tooltip_icon( $text ) {
	printf(
		'<span class="kb-tooltip"><button type="button" class="kb-tooltip-icon" aria-label="%1$s">i</button><span class="kb-tooltip-content" role="tooltip">%2$s</span></span>',
		esc_attr( $text ),
		esc_html( $text )
	);
}

/**
 * Deregistriert den taeglichen Lagerstatus-Sync-Cron, den woechentlichen
 * Abdeckungs-Check-Cron (beide siehe admin/availability-sync.php), den
 * taeglichen Testmonat-Check-Cron (siehe admin/testmonat-check.php), den
 * taeglichen Lizenzschluessel-Check-Cron (siehe admin/lizenz-check.php) UND
 * den stuendlichen Produktabdeckung-Fortsetzungs-Check (siehe
 * admin/content-processing-resume.php) bei Plugin-Deaktivierung - sonst
 * liefen sie auch nach der Deaktivierung unveraendert weiter, da
 * wp_schedule_event() rein zeitgesteuert und unabhaengig vom Plugin-
 * Aktivierungsstatus ist.
 */
function ki_berater_deactivate() {
	ki_berater_unschedule_availability_sync();
	ki_berater_unschedule_coverage_check();
	ki_berater_unschedule_testmonat_check();
	ki_berater_unschedule_lizenz_check();
	ki_berater_unschedule_content_processing_resume();
	ki_berater_unschedule_richtlinien_sync();
}

/**
 * true, wenn die aktuelle wp-admin-Seite zu diesem Plugin gehoert
 * (Screen-IDs fuer add_menu_page()/add_submenu_page()-Seiten enthalten
 * immer den uebergebenen Menue-Slug).
 */
function ki_berater_is_own_screen() {
	$screen = get_current_screen();
	return $screen && false !== strpos( $screen->id, 'ki-berater' );
}

/**
 * Design-System-CSS (admin/css/ki-berater-design.css, 1:1 aus dem
 * v0-Mockup kompiliert, siehe admin/dashboard-page.php) auf ALLEN
 * DT-PM-AI-Sale-Assistant-Seiten - zentral hier statt in jeder Seiten-Datei einzeln,
 * anders als die bestehenden wp_enqueue_script()-Aufrufe: die laden je
 * Seite nur ihr eigenes JS-Bundle und bleiben deshalb in der jeweiligen
 * Datei (admin/settings-page.php usw.), das CSS gilt dagegen
 * seitenuebergreifend. Gleiche Bedingung wie
 * ki_berater_maybe_show_connection_notice(): nur auf eigenen Screens laden.
 */
function ki_berater_enqueue_styles() {
	if ( ! ki_berater_is_own_screen() ) {
		return;
	}

	wp_enqueue_style(
		'ki-berater-design',
		KI_BERATER_PLUGIN_URL . 'admin/css/ki-berater-design.css',
		array(),
		KI_BERATER_VERSION
	);
}

/**
 * Zeigt auf allen DT-PM-AI-Sale-Assistant-Seiten einen Hinweis mit
 * "Connect this store"-Button, solange keine Tenant-ID gespeichert ist -
 * das ist seit der Entfernung der automatischen Registrierung aus
 * ki_berater_activate() (siehe dortiger Docblock) der NORMALE Zustand
 * direkt nach dem Aktivieren, kein Fehler mehr. Alle anderen
 * DT-PM-AI-Sale-Assistant-Seiten bleiben bis zum Klick unveraendert leer
 * (siehe admin/settings-page.php ki_berater_render_settings_page() u. a.
 * fuer denselben "kein Tenant-ID -> nichts rendern"-Guard) - dieser
 * Hinweis ist der einzige zentrale Einstiegspunkt, keine Aenderung an
 * jeder einzelnen Seiten-Datei noetig.
 */
function ki_berater_maybe_show_connection_notice() {
	if ( ! ki_berater_is_own_screen() || get_option( 'ki_berater_tenant_id' ) ) {
		return;
	}

	wp_enqueue_script(
		'ki-berater-connect',
		KI_BERATER_PLUGIN_URL . 'admin/js/connect.js',
		array(),
		KI_BERATER_VERSION,
		true
	);

	// DT-72: ohne die aktuelle Fassungsnummer gibt es keine informierte
	// Zustimmung - siehe ki_berater_fetch_avv_fassung()-Docblock. $avv ist
	// null bei jedem Fehler, der Haken/Button erscheinen dann gar nicht
	// erst (siehe Markup unten).
	$avv = ki_berater_fetch_avv_fassung();

	wp_localize_script(
		'ki-berater-connect',
		'kiBeraterConnectConfig',
		array(
			'ajaxUrl'   => admin_url( 'admin-ajax.php' ),
			'action'    => 'ki_berater_connect_store',
			'nonce'     => wp_create_nonce( 'ki_berater_connect_store' ),
			'avvFassung' => $avv ? $avv['fassung'] : '',
			'strings'   => array(
				'connecting'  => __( 'Connecting…', 'dtpm-ai-sale-assistant-woocommerce' ),
				'failed'      => __( 'Connecting failed - please try again in a moment.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'avvRequired' => __( 'Please accept the Data Processing Agreement first.', 'dtpm-ai-sale-assistant-woocommerce' ),
			),
		)
	);
	?>
	<div class="notice notice-info">
		<p>
			<?php esc_html_e( 'DT-PM AI Sale Assistant is not connected yet. Connecting sends your store\'s web address and store name to our service to set up your account - nothing else, and nothing is sent until you click below.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
		</p>
		<?php if ( $avv ) : ?>
			<p>
				<label>
					<input type="checkbox" id="ki-berater-avv-checkbox" />
					<?php
					printf(
						/* translators: 1: AVV version number, 2: opening link tag (German, legally binding version), 3: closing link tag (shared), 4: opening link tag (English translation) */
						esc_html__( 'I agree to the Data Processing Agreement (version %1$s) - %2$sread the agreement%3$s (German, legally binding) or the %4$sEnglish translation%3$s.', 'dtpm-ai-sale-assistant-woocommerce' ),
						esc_html( $avv['fassung'] ),
						'<a href="' . esc_url( $avv['url_de'] ) . '" target="_blank" rel="noopener noreferrer">',
						'</a>',
						'<a href="' . esc_url( $avv['url_en'] ) . '" target="_blank" rel="noopener noreferrer">'
					);
					?>
				</label>
			</p>
			<p>
				<button type="button" id="ki-berater-connect-button" class="button button-primary" disabled>
					<?php esc_html_e( 'Connect this store', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
				</button>
				<span id="ki-berater-connect-status"></span>
			</p>
		<?php else : ?>
			<p>
				<em><?php esc_html_e( 'Could not load the Data Processing Agreement - please reload this page in a moment.', 'dtpm-ai-sale-assistant-woocommerce' ); ?></em>
			</p>
		<?php endif; ?>
	</div>
	<?php
}

/**
 * Registriert den Hauptmenuepunkt "DT-PM AI Sale Assistant" in wp-admin. Einstellungen,
 * Kategorien-Analyse, Kausalketten und Produktabdeckung sind seit dem
 * Tab-Umbau (siehe admin/dashboard-page.php) keine eigenen Unterseiten mehr,
 * sondern Tab-Panels auf EINER gemeinsamen Seite - deshalb nur noch dieser
 * eine Eintrag statt vorher fuenf. Der Slug bleibt bewusst
 * 'ki-berater-categories' (nicht z. B. 'ki-berater-dashboard'), damit
 * ki_berater_is_own_screen() (strpos auf 'ki-berater') unveraendert
 * funktioniert und keine bestehende Logik an anderer Stelle angepasst
 * werden muss.
 */
function ki_berater_register_menu() {
	add_menu_page(
		'DT-PM AI Sale Assistant',
		'DT-PM AI Sale Assistant',
		'manage_options',
		'ki-berater-categories',
		'ki_berater_render_dashboard_page',
		'dashicons-format-chat',
		56
	);

	add_submenu_page(
		'ki-berater-categories',
		'Diagnose-Wizard',
		'Diagnose-Wizard',
		'manage_options',
		'ki-berater-diagnosis',
		'ki_berater_render_diagnosis_page'
	);

	// Diagnose-Wizard (ARCHITECTURE.md Abschnitt 4.1, "Korrektur: interne
	// Nutzung, kein Haendler-Self-Service"): bleibt regulaer als Submenue
	// registriert (Standard-WP-Technik) - das haelt die URL
	// admin.php?page=ki-berater-diagnosis funktionsfaehig, inklusive der
	// current_user_can()-Pruefung in ki_berater_render_diagnosis_page().
	// remove_submenu_page() entfernt sie NUR aus der sichtbaren Navigation,
	// nicht die Registrierung selbst - Parent-Slug ist 'ki-berater-categories'
	// (Slug des add_menu_page()-Aufrufs oben, NICHT 'ki-berater'), Page-Slug
	// 'ki-berater-diagnosis' wie beim add_submenu_page()-Aufruf direkt davor.
	// Bewusst als einziges NICHT Teil des Tab-Dashboards - siehe Docblock
	// oben und admin/dashboard-page.php.
	remove_submenu_page( 'ki-berater-categories', 'ki-berater-diagnosis' );
}
