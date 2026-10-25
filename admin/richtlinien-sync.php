<?php
/**
 * DT-101 (Richtlinientexte fuer den Service-Agent, Entwurf 19.10.2026
 * 18:07 UTC Punkt 2, Freigabe 19:46 UTC, Umsetzung im Chat freigegeben
 * 21.10.2026): synchronisiert bis zu fuenf vom Haendler zugeordnete
 * WordPress-Seiten (Versand/Retoure/Widerruf/Zahlung/FAQ,
 * ki_berater_richtlinien_seiten, siehe admin/settings-page.php Card
 * "Service Assistant Policies") mit PATCH /tenants/{tenant_id}/richtlinien
 * (admin/tenant_registration.py richtlinien_aktualisieren()).
 *
 * ZWEI Ausloeser, EINE gemeinsame Funktion
 * (ki_berater_richtlinien_synchronisiere() unten):
 * - save_post-Hook (ki_berater_richtlinien_on_save_post()): feuert SOFORT,
 *   wenn eine der fuenf zugeordneten Seiten selbst bearbeitet wird.
 * - Taeglicher Cron (ki_berater_run_richtlinien_sync(), gleiches
 *   Grundgeruest wie admin/lizenz-check.php) als Netz - deckt Faelle ab,
 *   die der Hook verpassen koennte (REST-API-Importe, Seitenaustausch per
 *   Migrationswerkzeug, eine neu zugeordnete Seite, die seit der
 *   Zuordnung selbst nicht mehr gespeichert wurde).
 *
 * Lokaler Pruefsummenvergleich (ki_berater_richtlinien_pruefsummen,
 * sha256 ueber den extrahierten Text, siehe
 * ki_berater_richtlinien_seitentext()): sendet NUR Rollen, deren Text sich
 * seit dem letzten ERFOLGREICHEN Senden geaendert hat - verhindert, dass
 * JEDES Speichern einer zugeordneten Seite (auch Autosaves/Revisionen ohne
 * inhaltliche Aenderung) einen Kern-API-Aufruf ausloest. Ein Fehlschlag
 * beim Senden aktualisiert die gespeicherten Pruefsummen NICHT - der
 * naechste Ausloeser (Hook oder Cron) versucht es dadurch automatisch
 * erneut, kein eigener Retry-Mechanismus noetig.
 *
 * TEXTEXTRAKTION (Hinweis aus der Projektsicht, Entscheidung DT 19.10.2026
 * Punkt 2: "Bitte in der Umsetzung festhalten, welchen Text das Plugin
 * tatsaechlich liest"): ki_berater_richtlinien_seitentext() liest
 * get_post()->post_content durch den 'the_content'-Filter (denselben
 * Filter, den auch die normale Frontend-Darstellung der Seite durchlaeuft)
 * und entfernt danach alle HTML-Tags (wp_strip_all_tags()). Bei Seiten,
 * die mit einem Page-Builder (Block-Editor-Fremdbloecke, Elementor,
 * WPBakery usw.) oder ueber Shortcodes aufgebaut sind, kann das Ergebnis
 * UNVOLLSTAENDIG sein, wenn der jeweilige Builder seinen Inhalt NICHT ueber
 * den Standard-'the_content'-Filter in Text umwandelt (z. B. clientseitig
 * per JS gerendert oder in einem eigenen Post-Meta-Feld statt in
 * post_content gespeichert) - NICHT geprueft, bewusst nicht Teil dieses
 * Auftrags (Entscheidung DT 19.10.2026).
 *
 * Kapselungsregel (ARCHITECTURE.md Abschnitt 2): Registrierung/
 * Deregistrierung des Cron-Jobs passiert in ki-berater.php bei
 * Plugin-Aktivierung/-Deaktivierung, ruft aber die Funktionen dieser Datei
 * auf - gleiches Prinzip wie admin/lizenz-check.php.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const KI_BERATER_RICHTLINIEN_SYNC_CRON_HOOK = 'ki_berater_sync_richtlinien';

// Dieselben fuenf Rollen wie die db/schema.sql-CHECK-Constraint auf
// haendler_richtlinien.seiten_typ (core/tenant/models.py SeitenTyp) -
// zugleich die erlaubten Schluessel von ki_berater_richtlinien_seiten/
// ki_berater_richtlinien_pruefsummen.
const KI_BERATER_RICHTLINIEN_SEITEN_TYPEN = array( 'versand', 'retoure', 'widerruf', 'zahlung', 'faq' );

/**
 * Bei Plugin-Aktivierung aufgerufen (siehe ki-berater.php,
 * ki_berater_activate()) - gleiches wp_next_scheduled()-Guard-Prinzip wie
 * ki_berater_schedule_lizenz_check() in admin/lizenz-check.php.
 */
function ki_berater_schedule_richtlinien_sync() {
	if ( ! wp_next_scheduled( KI_BERATER_RICHTLINIEN_SYNC_CRON_HOOK ) ) {
		wp_schedule_event( time(), 'daily', KI_BERATER_RICHTLINIEN_SYNC_CRON_HOOK );
	}
}

/**
 * Bei Plugin-Deaktivierung aufgerufen (siehe ki-berater.php,
 * ki_berater_deactivate()) - Gegenstueck zu
 * ki_berater_schedule_richtlinien_sync().
 */
function ki_berater_unschedule_richtlinien_sync() {
	wp_clear_scheduled_hook( KI_BERATER_RICHTLINIEN_SYNC_CRON_HOOK );
}

/**
 * Extrahiert den zu sendenden Text einer zugeordneten Seite - siehe
 * Docblock oben (TEXTEXTRAKTION) fuer die Einschraenkung bei Page-Buildern/
 * Shortcodes. null, falls die Seite nicht (mehr) existiert, geloescht/im
 * Papierkorb liegt, nicht veroeffentlicht ist, ODER der extrahierte Text
 * leer ist (ein geloeschtes/entworfenes/leeres Pendant soll keinen
 * veralteten Kern-API-Text durch einen LEEREN ueberschreiben - siehe
 * admin/tenant_registration.py RichtlinieIn._validiere_text(), die einen
 * leeren Text ohnehin mit 422 ablehnen wuerde).
 */
function ki_berater_richtlinien_seitentext( $post_id ) {
	$post = get_post( $post_id );
	if ( ! $post || 'publish' !== $post->post_status ) {
		return null;
	}
	$text = wp_strip_all_tags( apply_filters( 'the_content', $post->post_content ) );
	$text = trim( preg_replace( '/\s+/', ' ', $text ) );
	return '' !== $text ? $text : null;
}

/**
 * Kernfunktion (siehe Docblock oben) - prueft ALLE fuenf zugeordneten
 * Rollen, sendet NUR die, deren Pruefsumme sich seit dem letzten
 * erfolgreichen Senden geaendert hat. Bricht OHNE jede Netzwerkanfrage ab,
 * solange keine vollstaendig eingerichtete Verbindung besteht
 * (ki_berater_hat_eingerichtete_verbindung(), ki-berater.php) - gleiches
 * Prinzip wie JEDER andere Cron-Callback dieses Plugins.
 */
function ki_berater_richtlinien_synchronisiere() {
	if ( ! ki_berater_hat_eingerichtete_verbindung() ) {
		return;
	}

	$seiten = get_option( 'ki_berater_richtlinien_seiten', array() );
	if ( empty( $seiten ) || ! is_array( $seiten ) ) {
		return;
	}
	$gesendete_pruefsummen = get_option( 'ki_berater_richtlinien_pruefsummen', array() );
	if ( ! is_array( $gesendete_pruefsummen ) ) {
		$gesendete_pruefsummen = array();
	}

	$zu_senden        = array();
	$neue_pruefsummen = array();
	foreach ( KI_BERATER_RICHTLINIEN_SEITEN_TYPEN as $seiten_typ ) {
		$post_id = isset( $seiten[ $seiten_typ ] ) ? (int) $seiten[ $seiten_typ ] : 0;
		if ( $post_id <= 0 ) {
			continue;
		}
		$text = ki_berater_richtlinien_seitentext( $post_id );
		if ( null === $text ) {
			continue;
		}
		$pruefsumme = hash( 'sha256', $text );
		if ( isset( $gesendete_pruefsummen[ $seiten_typ ] ) && $gesendete_pruefsummen[ $seiten_typ ] === $pruefsumme ) {
			continue;
		}
		$zu_senden[]                     = array( 'seiten_typ' => $seiten_typ, 'text' => $text );
		$neue_pruefsummen[ $seiten_typ ] = $pruefsumme;
	}

	if ( empty( $zu_senden ) ) {
		return;
	}

	$tenant_id = get_option( 'ki_berater_tenant_id' );
	$response  = wp_remote_request(
		trailingslashit( KI_BERATER_API_URL ) . 'tenants/' . rawurlencode( $tenant_id ) . '/richtlinien',
		array(
			// PATCH, kein POST - admin/tenant_registration.py
			// richtlinien_aktualisieren() ist ausdruecklich als
			// @router.patch(...) deklariert (Teilupdate-Semantik: nur die
			// mitgeschickten Rollen werden angefasst).
			'method'  => 'PATCH',
			'headers' => array_merge(
				array( 'Content-Type' => 'application/json' ),
				ki_berater_auth_headers()
			),
			'body'    => wp_json_encode( array( 'richtlinien' => $zu_senden ) ),
			'timeout' => 15,
		)
	);

	if ( is_wp_error( $response ) || 200 !== wp_remote_retrieve_response_code( $response ) ) {
		// Kein UI-Fehlerpfad (gleiches Prinzip wie admin/lizenz-check.php/
		// admin/availability-sync.php) - der naechste Ausloeser (Hook oder
		// taeglicher Cron) versucht es automatisch erneut, da die
		// Pruefsummen unten NICHT aktualisiert werden.
		return;
	}

	update_option( 'ki_berater_richtlinien_pruefsummen', array_merge( $gesendete_pruefsummen, $neue_pruefsummen ) );
}

/**
 * Der taegliche Cron-Callback (siehe ki-berater.php, add_action() auf
 * KI_BERATER_RICHTLINIEN_SYNC_CRON_HOOK) - reiner Aufruf der Kernfunktion
 * oben, dasselbe "Netz"-Prinzip wie admin/lizenz-check.php.
 */
function ki_berater_run_richtlinien_sync() {
	ki_berater_richtlinien_synchronisiere();
}

/**
 * DT-101 (Entscheidung DT 21.10.2026 auf den ersten Schreibpfad-Kommentar:
 * "wird im Backoffice eine Seitenzuordnung entfernt, darf keine veraltete
 * Zeile in haendler_richtlinien zurueckbleiben") - ruft DELETE
 * /tenants/{tenant_id}/richtlinien/{seiten_typ} (admin/tenant_registration.py
 * richtlinie_entfernen()) auf UND entfernt bei Erfolg zusaetzlich die
 * lokal gespeicherte Pruefsumme dieser Rolle - sonst wuerde eine SPAETERE
 * Neuzuordnung derselben Rolle zu einer Seite mit IDENTISCHEM Text
 * faelschlich als "schon gesendet" uebersprungen (ki_berater_richtlinien_synchronisiere()
 * vergleicht nur gegen die gespeicherte Pruefsumme, nicht gegen den
 * tatsaechlichen Datenbankinhalt). Aufgerufen von
 * ki_berater_ajax_save_richtlinien_seiten() (admin/settings-page.php) fuer
 * jede Rolle, deren neuer Wert 0 ist - UNABHAENGIG davon, ob sie vorher
 * zugeordnet war (idempotent, wie richtlinie_entfernen() selbst). Bricht
 * OHNE Netzwerkanfrage ab, solange keine vollstaendig eingerichtete
 * Verbindung besteht - gleiches Prinzip wie ki_berater_richtlinien_synchronisiere().
 */
function ki_berater_richtlinien_entferne_rolle( $seiten_typ ) {
	if ( ! ki_berater_hat_eingerichtete_verbindung() ) {
		return;
	}
	$tenant_id = get_option( 'ki_berater_tenant_id' );
	$response  = wp_remote_request(
		trailingslashit( KI_BERATER_API_URL ) . 'tenants/' . rawurlencode( $tenant_id ) . '/richtlinien/' . rawurlencode( $seiten_typ ),
		array(
			'method'  => 'DELETE',
			'headers' => ki_berater_auth_headers(),
			'timeout' => 15,
		)
	);

	if ( is_wp_error( $response ) || 200 !== wp_remote_retrieve_response_code( $response ) ) {
		// Kein UI-Fehlerpfad (gleiches Prinzip wie ki_berater_richtlinien_synchronisiere()) -
		// die lokale Pruefsumme bleibt dann bewusst bestehen, ein spaeterer
		// erneuter Speicherversuch der Seitenzuordnung wiederholt den
		// Loeschversuch automatisch.
		return;
	}

	$pruefsummen = get_option( 'ki_berater_richtlinien_pruefsummen', array() );
	if ( is_array( $pruefsummen ) && isset( $pruefsummen[ $seiten_typ ] ) ) {
		unset( $pruefsummen[ $seiten_typ ] );
		update_option( 'ki_berater_richtlinien_pruefsummen', $pruefsummen );
	}
}

/**
 * save_post-Hook (siehe ki-berater.php, add_action()) - feuert bei JEDEM
 * gespeicherten Beitrag/jeder gespeicherten Seite, deshalb die ueblichen
 * Autosave-/Revisions-Wachen VOR jeder Arbeit (dieses Plugin hatte vor
 * diesem Auftrag noch KEINEN eigenen save_post-Hook). Ruft die VOLLE
 * Synchronisierung auf (nicht nur fuer $post_id selbst) - fuenf
 * get_post()-Aufrufe sind trivial billig, eine auf GENAU EINE Rolle
 * beschraenkte Variante waere zusaetzliche Komplexitaet ohne echten
 * Nutzen.
 */
function ki_berater_richtlinien_on_save_post( $post_id ) {
	if ( defined( 'DOING_AUTOSAVE' ) && DOING_AUTOSAVE ) {
		return;
	}
	if ( wp_is_post_revision( $post_id ) || wp_is_post_autosave( $post_id ) ) {
		return;
	}
	$seiten = get_option( 'ki_berater_richtlinien_seiten', array() );
	if ( ! is_array( $seiten ) || ! in_array( (int) $post_id, array_map( 'intval', $seiten ), true ) ) {
		return;
	}
	ki_berater_richtlinien_synchronisiere();
}
