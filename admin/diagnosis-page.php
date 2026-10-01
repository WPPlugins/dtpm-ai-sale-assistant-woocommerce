<?php
/**
 * Rendert die Diagnose-Checkliste (ARCHITECTURE.md Abschnitt 4.1 + 5) als
 * HTML-Formular. Enthaelt selbst keine Fachlogik - jede Antwort geht per
 * fetch() in js/diagnosis.js direkt an die Kern-API
 * (POST /diagnosis/{subcategory_id}/answer, GET /diagnosis/{subcategory_id}/result).
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Die 11 Problemklassen aus core/tracking/diagnosis.py. Die 'key'-Werte
 * MUESSEN mit PROBLEM_CLASSES_1_8 / PROBLEM_CLASSES_QUERSCHNITT dort exakt
 * uebereinstimmen, sonst lehnt POST /diagnosis/{id}/answer die Antwort mit
 * 400 ab.
 */
function ki_berater_problem_classes() {
	// 'key' bleibt UNUEBERSETZT - muss exakt mit PROBLEM_CLASSES_1_8/
	// PROBLEM_CLASSES_QUERSCHNITT in core/tracking/diagnosis.py
	// uebereinstimmen (siehe Docblock oben), kein UI-Text. 'label'/'achse'
	// sind die sichtbaren Spaltenwerte - siehe Auftrag "Umstellung auf
	// Englisch als Quelltext-Sprache" (Deutsch wird zur ersten
	// vollstaendigen Uebersetzung, siehe languages/).
	return array(
		array(
			'key'   => 'fehlende_taxonomie_abdeckung',
			'label' => __( 'Missing taxonomy coverage', 'dtpm-ai-sale-assistant-woocommerce' ),
			'achse' => '1-8',
		),
		array(
			'key'   => 'unvollstaendige_daten_mix_unbekannt',
			'label' => __( 'Incomplete data / unknown mix', 'dtpm-ai-sale-assistant-woocommerce' ),
			'achse' => '1-8',
		),
		array(
			'key'   => 'fakt_vs_wahrgenommener_eindruck',
			'label' => __( 'Fact vs. perceived impression', 'dtpm-ai-sale-assistant-woocommerce' ),
			'achse' => '1-8',
		),
		array(
			'key'   => 'konsistenzpruefung_zur_plausibilisierung',
			'label' => __( 'Consistency check for plausibility', 'dtpm-ai-sale-assistant-woocommerce' ),
			'achse' => '1-8',
		),
		array(
			'key'   => 'mischformen_statt_exklusivkategorie',
			'label' => __( 'Mixed forms instead of exclusive category', 'dtpm-ai-sale-assistant-woocommerce' ),
			'achse' => '1-8',
		),
		array(
			'key'   => 'zusaetzliche_unabhaengige_dimension',
			'label' => __( 'Additional independent dimension', 'dtpm-ai-sale-assistant-woocommerce' ),
			'achse' => '1-8',
		),
		array(
			'key'   => 'widersprueche_in_rohdaten',
			'label' => __( 'Contradictions in raw data', 'dtpm-ai-sale-assistant-woocommerce' ),
			'achse' => '1-8',
		),
		array(
			'key'   => 'ableitung_fuer_unbekannte_instanzen',
			'label' => __( 'Inference for unknown instances', 'dtpm-ai-sale-assistant-woocommerce' ),
			'achse' => '1-8',
		),
		array(
			'key'   => 'subjektive_bild_haptik_bewertung',
			'label' => __( 'Subjective image/tactile assessment', 'dtpm-ai-sale-assistant-woocommerce' ),
			'achse' => __( 'Cross-cutting', 'dtpm-ai-sale-assistant-woocommerce' ),
		),
		array(
			'key'   => 'label_realitaet_diskrepanz',
			'label' => __( 'Label-reality discrepancy between manufacturers', 'dtpm-ai-sale-assistant-woocommerce' ),
			'achse' => __( 'Cross-cutting', 'dtpm-ai-sale-assistant-woocommerce' ),
		),
		array(
			'key'   => 'zwingende_kompatibilitaetsbedingungen',
			'label' => __( 'Mandatory compatibility conditions', 'dtpm-ai-sale-assistant-woocommerce' ),
			'achse' => __( 'Cross-cutting', 'dtpm-ai-sale-assistant-woocommerce' ),
		),
	);
}

function ki_berater_render_diagnosis_page() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}

	// Tenant-Selbstregistrierung (ARCHITECTURE.md Abschnitt 4.7): keine
	// manuelle Eingabe, ID kommt aus der Aktivierung. Fehlt sie, zeigt
	// ki_berater_maybe_show_connection_notice() (ki-berater.php) bereits
	// den Hinweis - die Seite selbst wird dann nicht geladen.
	$tenant_id = get_option( 'ki_berater_tenant_id' );
	if ( ! $tenant_id ) {
		return;
	}

	wp_enqueue_script(
		'ki-berater-diagnosis',
		KI_BERATER_PLUGIN_URL . 'admin/js/diagnosis.js',
		array(),
		KI_BERATER_VERSION,
		true
	);
	wp_localize_script(
		'ki-berater-diagnosis',
		'kiBeraterConfig',
		array(
			'apiUrl'    => KI_BERATER_API_URL,
			'tenantId'  => $tenant_id,
			// Folgeauftrag "Zugriffsschutz fuer die verbleibenden Endpunkte":
			// GET /subcategories, POST /diagnosis/{id}/answer und
			// GET /diagnosis/{id}/result verlangen jetzt alle X-Tenant-Secret
			// (js/diagnosis.js).
			'apiSecret' => get_option( 'ki_berater_api_secret' ),
			// Folgeauftrag "Verbliebene deutsche String-Fragmente": js/diagnosis.js
			// war die einzige der sechs JS-Dateien, die bei "Umstellung auf Englisch
			// als Quelltext-Sprache" TEIL B (siehe die anderen fuenf strings-Bloecke)
			// NICHT erfasst wurde - komplett sichtbare Text-Literale extrahiert,
			// gleiches Muster wie dort.
			'strings'   => array(
				'pleaseSelect'                 => __( 'Please select...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'subcategoriesLoadFailed'      => __( 'Subcategories could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'progressPrefix'               => __( 'Progress: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'progressMiddle'               => __( ' of ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'progressSuffix'               => __( ' (classes 1-8).', 'dtpm-ai-sale-assistant-woocommerce' ),
				'diagnosisResultRechteck'      => __( 'Rectangle', 'dtpm-ai-sale-assistant-woocommerce' ),
				'diagnosisResultQuadrat'       => __( 'Square', 'dtpm-ai-sale-assistant-woocommerce' ),
				'crossCuttingHitsPrefix'       => __( 'Cross-cutting hits: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'noCrossCuttingHits'           => __( 'no cross-cutting hits', 'dtpm-ai-sale-assistant-woocommerce' ),
				'resultPrefix'                 => __( 'Result: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'answerSaveFailed'             => __( 'Answer could not be saved (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'resultLoadFailed'             => __( 'Result could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'pleaseSelectSubcategoryFirst' => __( 'Please select a subcategory first.', 'dtpm-ai-sale-assistant-woocommerce' ),
			),
		)
	);

	$problem_classes = ki_berater_problem_classes();
	?>
	<div class="wrap">
		<h1><?php echo esc_html__( 'DT-PM AI Sale Assistant — Diagnosis Wizard', 'dtpm-ai-sale-assistant-woocommerce' ); ?></h1>
		<p>
			<?php
			esc_html_e( 'Checklist from ARCHITECTURE.md section 5 (problem classes 1-11). Classes 1-8 determine square/rectangle (section 3.2), classes 9-11 are a second, independent axis (cross-cutting).', 'dtpm-ai-sale-assistant-woocommerce' );
			?>
		</p>

		<p id="ki-berater-subcategory-picker">
			<label for="ki-berater-subcategory-select"><strong><?php esc_html_e( 'Subcategory:', 'dtpm-ai-sale-assistant-woocommerce' ); ?></strong></label><br />
			<select id="ki-berater-subcategory-select" class="regular-text"></select>
		</p>

		<p id="ki-berater-no-subcategories-hint" style="display:none;">
			<em
				><?php esc_html_e( 'No subcategories yet - please run and save the Category Analysis first.', 'dtpm-ai-sale-assistant-woocommerce' ); ?></em
			>
		</p>

		<table class="widefat striped" id="ki-berater-diagnosis-table">
			<thead>
				<tr>
					<th><?php esc_html_e( 'Problem class', 'dtpm-ai-sale-assistant-woocommerce' ); ?></th>
					<th><?php esc_html_e( 'Axis', 'dtpm-ai-sale-assistant-woocommerce' ); ?></th>
					<th><?php esc_html_e( 'Yes', 'dtpm-ai-sale-assistant-woocommerce' ); ?></th>
					<th><?php esc_html_e( 'No', 'dtpm-ai-sale-assistant-woocommerce' ); ?></th>
					<th><?php esc_html_e( 'Unclear', 'dtpm-ai-sale-assistant-woocommerce' ); ?></th>
				</tr>
			</thead>
			<tbody>
				<?php foreach ( $problem_classes as $problem_class ) : ?>
					<tr>
						<td><?php echo esc_html( $problem_class['label'] ); ?></td>
						<td><?php echo esc_html( $problem_class['achse'] ); ?></td>
						<?php foreach ( array( 'ja', 'nein', 'unklar' ) as $answer ) : ?>
							<td>
								<input
									type="radio"
									class="ki-berater-answer"
									name="ki-berater-answer-<?php echo esc_attr( $problem_class['key'] ); ?>"
									data-problem-class="<?php echo esc_attr( $problem_class['key'] ); ?>"
									value="<?php echo esc_attr( $answer ); ?>"
								/>
							</td>
						<?php endforeach; ?>
					</tr>
				<?php endforeach; ?>
			</tbody>
		</table>

		<p id="ki-berater-progress"><?php esc_html_e( 'Progress: 0 of 8 (classes 1-8).', 'dtpm-ai-sale-assistant-woocommerce' ); ?></p>
		<p id="ki-berater-result"></p>
	</div>
	<?php
}
