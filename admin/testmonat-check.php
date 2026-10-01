<?php
/**
 * Taegliche Testmonat-Hintergrundpruefung (Folgeauftrag "Gratis-Stufe mit
 * Mengengrenze, Testmonat und Vaterprodukt-Staffelung", TEIL B, Punkte 6+7):
 * meldet den eigenen tenant_id per POST /tenants/testmonat-pruefen
 * (admin/tenant_registration.py check_testmonat()) - die eigentliche
 * Ablauf-/Erinnerungs-Logik (30-Tage-Fallback auf tarifstufe='free',
 * 3-Tage-vorher-Erinnerungs-Markierung) passiert DORT, rein anhand von
 * bereits in Supabase gespeicherten Daten (testmonat_start, echtes_abo).
 *
 * Aehnliches Grundgeruest wie der bestehende woechentliche Abdeckungs-Check
 * (admin/availability-sync.php, ki_berater_run_coverage_check()) - ANDERS
 * als dort braucht diese Pruefung aber KEINE WooCommerce-Daten (reiner
 * Supabase-Datenabgleich auf der Kern-API-Seite), der Cron-Callback hier
 * ist deshalb ein einfacher HTTP-Aufruf ohne vorgelagerte
 * wc_get_products()-Ermittlung. TAEGLICH statt woechentlich (natives
 * WordPress-Intervall, kein eigener cron_schedules-Filter noetig) - ein
 * woechentlicher Rhythmus wuerde das 3-Tage-Erinnerungsfenster (Punkt 7)
 * in den meisten Faellen komplett verfehlen.
 *
 * Kapselungsregel (ARCHITECTURE.md Abschnitt 2): Registrierung
 * (wp_schedule_event()) und Deregistrierung des Cron-Jobs passiert in
 * ki-berater.php bei Plugin-Aktivierung/-Deaktivierung, ruft aber die
 * Funktionen dieser Datei auf - gleiches Prinzip wie bei
 * admin/availability-sync.php.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const KI_BERATER_TESTMONAT_CHECK_CRON_HOOK = 'ki_berater_check_testmonat';

/**
 * Bei Plugin-Aktivierung aufgerufen (siehe ki-berater.php,
 * ki_berater_activate()) - registriert den taeglichen Testmonat-Check-
 * Cron-Job, falls noch nicht geschehen. Gleiches wp_next_scheduled()-Guard-
 * Prinzip wie ki_berater_schedule_availability_sync()/
 * ki_berater_schedule_coverage_check() in admin/availability-sync.php.
 */
function ki_berater_schedule_testmonat_check() {
	if ( ! wp_next_scheduled( KI_BERATER_TESTMONAT_CHECK_CRON_HOOK ) ) {
		wp_schedule_event( time(), 'daily', KI_BERATER_TESTMONAT_CHECK_CRON_HOOK );
	}
}

/**
 * Bei Plugin-Deaktivierung aufgerufen (siehe ki-berater.php,
 * ki_berater_deactivate()) - Gegenstueck zu ki_berater_schedule_testmonat_check().
 */
function ki_berater_unschedule_testmonat_check() {
	wp_clear_scheduled_hook( KI_BERATER_TESTMONAT_CHECK_CRON_HOOK );
}

/**
 * Der eigentliche Cron-Callback (siehe ki-berater.php, add_action() auf
 * KI_BERATER_TESTMONAT_CHECK_CRON_HOOK) - meldet den eigenen tenant_id an
 * POST /tenants/testmonat-pruefen. Bricht still ab, OHNE JEDE
 * Netzwerkanfrage zu stellen, falls lokal noch keine vollstaendig
 * eingerichtete Verbindung besteht (siehe ki-berater.php
 * ki_berater_hat_eingerichtete_verbindung()) - gleiches Prinzip wie in
 * JEDEM anderen Cron-Callback dieses Plugins (Folgeauftrag "AK-63,
 * konkreter Fix": vorher wurde hier NUR tenant_id geprueft, ein fehlendes
 * api_secret loeste die Anfrage trotzdem aus, sie scheiterte dann erst
 * serverseitig mit 401).
 */
function ki_berater_run_testmonat_check() {
	if ( ! ki_berater_hat_eingerichtete_verbindung() ) {
		return;
	}
	$tenant_id = get_option( 'ki_berater_tenant_id' );

	wp_remote_post(
		trailingslashit( KI_BERATER_API_URL ) . 'tenants/testmonat-pruefen',
		array(
			// Folgeauftrag "Zugriffsschutz" TEIL A: POST /tenants/testmonat-pruefen
			// nimmt tenant_id entgegen, braucht deshalb X-Tenant-Secret (siehe
			// ki-berater.php ki_berater_auth_headers()).
			'headers' => array_merge(
				array( 'Content-Type' => 'application/json' ),
				ki_berater_auth_headers()
			),
			'body'    => wp_json_encode( array( 'tenant_id' => $tenant_id ) ),
			'timeout' => 10,
		)
	);
}
