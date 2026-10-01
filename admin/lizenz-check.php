<?php
/**
 * Taegliche Lizenzschluessel-Hintergrundpruefung (Folgeauftrag "Zweiter
 * Kauf verbinden-Pfad fuer dt-pm.eu-Lizenzschluessel", TEIL D): meldet den
 * eigenen tenant_id per POST /tenants/lizenz-pruefen
 * (admin/tenant_registration.py pruefe_lizenz()) - die eigentliche
 * Ablauf-/Ratenbegrenzungs-Logik passiert DORT, rein anhand von bereits in
 * Supabase gespeicherten Daten (dtpm_lizenzschluessel,
 * lizenz_naechste_pruefung_ab). Ist gar kein Lizenzschluessel verbunden
 * (der Haendler hat ausschliesslich den WooCommerce-Marketplace-Pfad
 * genutzt oder noch gar keinen Kauf verbunden), ist der Server-Aufruf ein
 * reiner No-Op (geprueft=false), siehe dortiger Docstring.
 *
 * Gleiches Grundgeruest wie admin/testmonat-check.php - TAEGLICH (natives
 * WordPress-Intervall), obwohl der Lizenzdienst selbst nur "hoechstens
 * einmal taeglich je Installation" verlangt (siehe
 * ANTWORT-ai-sale-assistant-lizenzpruefung.md Abschnitt 3): die eigentliche
 * Ratenbegrenzung erzwingt pruefe_lizenz() SERVERSEITIG
 * (tenants.lizenz_naechste_pruefung_ab) - ein taeglicher Cron-Aufruf, der
 * serverseitig als "noch nicht faellig" abgelehnt wird, verursacht KEINEN
 * zusaetzlichen Lizenzdienst-Netzwerkaufruf (siehe dort).
 *
 * Kapselungsregel (ARCHITECTURE.md Abschnitt 2): Registrierung
 * (wp_schedule_event()) und Deregistrierung des Cron-Jobs passiert in
 * ki-berater.php bei Plugin-Aktivierung/-Deaktivierung, ruft aber die
 * Funktionen dieser Datei auf - gleiches Prinzip wie bei
 * admin/testmonat-check.php.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const KI_BERATER_LIZENZ_CHECK_CRON_HOOK = 'ki_berater_check_lizenz';

/**
 * Bei Plugin-Aktivierung aufgerufen (siehe ki-berater.php,
 * ki_berater_activate()) - registriert den taeglichen Lizenz-Check-Cron-Job,
 * falls noch nicht geschehen. Gleiches wp_next_scheduled()-Guard-Prinzip wie
 * ki_berater_schedule_testmonat_check() in admin/testmonat-check.php.
 */
function ki_berater_schedule_lizenz_check() {
	if ( ! wp_next_scheduled( KI_BERATER_LIZENZ_CHECK_CRON_HOOK ) ) {
		wp_schedule_event( time(), 'daily', KI_BERATER_LIZENZ_CHECK_CRON_HOOK );
	}
}

/**
 * Bei Plugin-Deaktivierung aufgerufen (siehe ki-berater.php,
 * ki_berater_deactivate()) - Gegenstueck zu ki_berater_schedule_lizenz_check().
 */
function ki_berater_unschedule_lizenz_check() {
	wp_clear_scheduled_hook( KI_BERATER_LIZENZ_CHECK_CRON_HOOK );
}

/**
 * Der eigentliche Cron-Callback (siehe ki-berater.php, add_action() auf
 * KI_BERATER_LIZENZ_CHECK_CRON_HOOK) - meldet den eigenen tenant_id an
 * POST /tenants/lizenz-pruefen. Bricht still ab, OHNE JEDE Netzwerkanfrage
 * zu stellen, falls lokal noch keine vollstaendig eingerichtete Verbindung
 * besteht (siehe ki-berater.php ki_berater_hat_eingerichtete_verbindung()) -
 * gleiches Prinzip wie in JEDEM anderen Cron-Callback dieses Plugins
 * (Folgeauftrag "AK-63, konkreter Fix": vorher wurde hier NUR tenant_id
 * geprueft, ein fehlendes api_secret loeste die Anfrage trotzdem aus, sie
 * scheiterte dann erst serverseitig mit 401).
 */
function ki_berater_run_lizenz_check() {
	if ( ! ki_berater_hat_eingerichtete_verbindung() ) {
		return;
	}
	$tenant_id = get_option( 'ki_berater_tenant_id' );

	wp_remote_post(
		trailingslashit( KI_BERATER_API_URL ) . 'tenants/lizenz-pruefen',
		array(
			// POST /tenants/lizenz-pruefen nimmt tenant_id entgegen, braucht
			// deshalb X-Tenant-Secret (siehe ki-berater.php
			// ki_berater_auth_headers()).
			'headers' => array_merge(
				array( 'Content-Type' => 'application/json' ),
				ki_berater_auth_headers()
			),
			'body'    => wp_json_encode( array( 'tenant_id' => $tenant_id ) ),
			'timeout' => 15,
		)
	);
}
