<?php
/**
 * Rendert die Kategorien-Analyse-Seite (ARCHITECTURE.md Abschnitt 4.0).
 *
 * Holt die reale WooCommerce-Kategorien-Hierarchie + eine kleine
 * Produktstichprobe serverseitig ueber native WP-/WooCommerce-PHP-API
 * (get_terms()/wc_get_products()) - das ist die "Rohdaten holen"-Haelfte
 * aus Abschnitt 4.0 und gehoert zur Integration Layer, nicht zur Kern-API
 * (Kapselungsregel, Abschnitt 2). Der eigentliche Analyse-Schritt (Claude)
 * und das Anlegen der Subkategorien laufen ueber fetch() in
 * js/category-analysis.js gegen die Kern-API.
 *
 * Liefert NUR den Karteninhalt (ohne die aeussere wrap/h1-Seitenhuelle) -
 * wird von admin/dashboard-page.php als EIN Tab-Panel eingebunden.
 *
 * Design-System (1:1-Klassenketten aus dtpm-ai-sale-assistant-woocommerce/design-reference/
 * components/ui/card.tsx, button.tsx, alert.tsx, input.tsx): NUR fuer die
 * statische PHP-Huelle (Intro, Buttons, Ueberschriften, Statusflaechen).
 * Die Gruppen-Karten und die Kategorie-Zuordnungs-Tabelle werden komplett
 * von js/category-analysis.js per document.createElement() gebaut - dort
 * wurden NUR die className/style-Zeilen auf dieselben v0-Klassen umgestellt
 * (keine Logik/IDs/Events/Datenfluss geaendert), damit kein Stilbruch
 * zwischen statischer Huelle und JS-gebautem Inhalt entsteht. Fuer die
 * Kategorie-Zuordnungs-<table> gibt es KEIN v0-Vorbild (v0 nutzt dafuer
 * durchgaengig Cards, keine Tabelle) - hier wurden generische, zum
 * Design-System passende Klassen (dieselben Farb-/Abstands-Tokens)
 * verwendet, kein woertliches Kopieren moeglich.
 *
 * 401-ohne-Geheimnis-Schutz (Folgeauftrag "401 bei GET /tenants/me" auf
 * Kategorien-Analyse/Kausalketten uebertragen): gleiches Prinzip wie
 * admin/settings-page.php/js/settings.js loadState() - ein Mandant ohne
 * lokal gespeichertes api_secret bekommt von der Kern-API einen erwarteten
 * 401 (kein echtes Problem, siehe dortiger Docblock), zeigt hier aber
 * ANDERS als auf der Einstellungsseite (die den Einrichten-Button/-Ablauf
 * selbst besitzt) nur einen freundlichen Hinweis MIT direktem Tab-Wechsel
 * zur Einstellungsseite (#ki-berater-api-secret-hint unten,
 * js/category-analysis.js loadSavedState()) statt der rohen "(HTTP 401)"-
 * Fehlermeldung.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Kategorien-Hierarchie aus der WooCommerce-Taxonomie 'product_cat' -
 * shopsystem-neutrales Format wie CategoryNode in integration/base.py.
 */
function ki_berater_fetch_category_hierarchy() {
	$terms = get_terms(
		array(
			'taxonomy'   => 'product_cat',
			'hide_empty' => false,
		)
	);

	if ( is_wp_error( $terms ) || empty( $terms ) ) {
		return array();
	}

	$categories = array();
	foreach ( $terms as $term ) {
		$categories[] = array(
			'id'            => (string) $term->term_id,
			'name'          => $term->name,
			'parent_id'     => $term->parent ? (string) $term->parent : null,
			'product_count' => (int) $term->count,
		);
	}
	return $categories;
}

/**
 * Kleine Produktstichprobe je Kategorie (max. 3) mit Attributen -
 * shopsystem-neutrales Format wie ShopProduct in integration/base.py. Ohne
 * Attributmuster koennte Claude nur nach Kategorienamen gruppieren, genau
 * das soll Abschnitt 4.0 verhindern. Liefert ein leeres Array, falls
 * WooCommerce nicht aktiv ist.
 */
function ki_berater_fetch_sample_products( $categories, $limit_per_category = 3 ) {
	if ( ! function_exists( 'wc_get_products' ) ) {
		return array();
	}

	$sample_products = array();
	foreach ( $categories as $category ) {
		$products = wc_get_products(
			array(
				'limit'     => $limit_per_category,
				'status'    => 'publish',
				// Standardweg von wc_get_products() fuer eine Kategorie-Filterung, kein rohes SQL/WP_Query;
				// Ergebnis ist durch $limit_per_category (Default 3) auf wenige Beispielprodukte begrenzt.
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

		$sample_products[ $category['id'] ] = array();
		foreach ( $products as $product ) {
			$attributes = array();
			foreach ( $product->get_attributes() as $attribute_name => $attribute ) {
				$attributes[ wc_attribute_label( $attribute_name ) ] = $product->get_attribute( $attribute_name );
			}

			$sample_products[ $category['id'] ][] = array(
				'sku'             => $product->get_sku() ? $product->get_sku() : (string) $product->get_id(),
				'vaterprodukt_id' => (string) $product->get_id(),
				'name'            => $product->get_name(),
				// (object)-Cast, sonst serialisiert ein leeres PHP-Array (Produkt
				// ohne konfigurierte Attribute) via json_encode() als [] statt {} -
				// die Kern-API erwartet fuer attributes immer ein JSON-Objekt
				// (dict[str, str] in ShopProductIn), auch wenn es leer ist.
				'attributes'      => (object) $attributes,
				'price'           => (float) $product->get_price(),
			);
		}
	}
	return $sample_products;
}

add_action( 'wp_ajax_ki_berater_fetch_categories', 'ki_berater_ajax_fetch_categories' );

/**
 * AJAX-Gegenstueck zu ki_berater_fetch_category_hierarchy()/
 * ki_berater_fetch_sample_products() fuer den "Nur aktualisieren"-Weg
 * (siehe js/category-analysis.js) - dort braucht es einen frischen
 * Kategorienbestand OHNE kompletten Seiten-Reload, die Seite selbst laedt
 * ihre Daten sonst nur einmalig beim Rendern (wp_localize_script).
 */
function ki_berater_ajax_fetch_categories() {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_send_json_error( array( 'message' => __( 'You do not have permission to do this.', 'dtpm-ai-sale-assistant-woocommerce' ) ), 403 );
	}

	check_ajax_referer( 'ki_berater_fetch_categories', 'nonce' );

	$categories = ki_berater_fetch_category_hierarchy();
	wp_send_json_success(
		array(
			'categories'     => $categories,
			'sampleProducts' => ki_berater_fetch_sample_products( $categories ),
		)
	);
}

function ki_berater_render_category_analysis_page() {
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
		'ki-berater-category-analysis',
		KI_BERATER_PLUGIN_URL . 'admin/js/category-analysis.js',
		array(),
		KI_BERATER_VERSION,
		true
	);

	$categories      = ki_berater_fetch_category_hierarchy();
	$sample_products = ki_berater_fetch_sample_products( $categories );

	wp_localize_script(
		'ki-berater-category-analysis',
		'kiBeraterCategoryConfig',
		array(
			'apiUrl'    => KI_BERATER_API_URL,
			'tenantId'  => $tenant_id,
			// Folgeauftrag "Zugriffsschutz" TEIL A - siehe admin/settings-page.php
			// fuer dieselbe Begruendung.
			'apiSecret' => get_option( 'ki_berater_api_secret' ),
			// Folgeauftrag "Sprachweitergabe an admin-seitige Claude-Aufrufe" -
			// siehe admin/causal-chain-page.php fuer dieselbe Begruendung
			// (get_bloginfo('language') statt get_locale()).
			'sprache'   => get_bloginfo( 'language' ),
			// 'categories' bleibt ein PHP-Array: es ist eine Liste (list[CategoryNodeIn]
			// auf API-Seite), json_encode() serialisiert das korrekt als [], auch leer.
			'categories'     => $categories,
			// 'sampleProducts' ist dagegen ein dict[str, list[ShopProductIn]] auf
			// API-Seite (Kategorie-ID -> Produktliste) - (object)-Cast noetig,
			// sonst wuerde ein leeres/WooCommerce-loses Ergebnis als [] statt {}
			// serialisiert werden (gleiches Problem wie bei 'attributes' oben).
			'sampleProducts' => (object) $sample_products,
			// Fuer "Nur aktualisieren" (js/category-analysis.js): frischer
			// Kategorienbestand per AJAX statt komplettem Seiten-Reload.
			'ajaxUrl'               => admin_url( 'admin-ajax.php' ),
			'fetchCategoriesAction' => 'ki_berater_fetch_categories',
			'fetchCategoriesNonce'  => wp_create_nonce( 'ki_berater_fetch_categories' ),
			// Folgeauftrag "Umstellung auf Englisch als Quelltext-Sprache"
			// TEIL B: ALLE sichtbaren Text-Literale aus admin/js/category-analysis.js
			// extrahiert - siehe frontend/chat-widget.php Docblock fuer
			// dieselbe Begruendung/dasselbe Muster.
			'strings'               => array(
				'notDiagnoseOption'          => __( 'Do not diagnose (no advice needed)', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Folgeauftrag "Tooltips fuer erklaerungsbeduerftige Felder"
				// TEIL B Punkt 7 - title-Attribut auf der <option> selbst (kein
				// verschachteltes Markup innerhalb von <option> moeglich, siehe
				// admin/js/category-analysis.js). Ton/Beispiele bewusst an die
				// bereits bestehende Claude-Prompt-Formulierung angelehnt (siehe
				// core/tracking/category_analysis.py _build_prompt()).
				'notDiagnoseTooltip'         => __( 'Use for categories where customers already know exactly what they want and don\'t need advice - e.g. accessories, gift vouchers, or spare parts.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'analysisFailed'             => __( 'Analysis failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'loadSavedStateFailed'       => __( 'Loading saved status failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'confirmFailed'              => __( 'Confirming failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'categoriesFetchFailed'      => __( 'Category fetch failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'categoriesFetchFailedGeneric' => __( 'Category fetch failed.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'moveToOtherGroup'           => __( 'Move to another group...', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Folgeauftrag "Tooltips fuer erklaerungsbeduerftige Felder"
				// TEIL B Punkt 6 - title-Attribut auf dem <select> selbst (siehe
				// admin/js/category-analysis.js buildMergeSelect()).
				'moveToOtherGroupTooltip'    => __( 'Merges all categories from this group into another existing group.', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Rueckmeldung Polyglots-Team (02.11.2026, Johannes Juelg): ein
				// zusammenhaengender Satz mit numerierten Platzhaltern statt drei
				// aneinandergeklebter Fragmente - sonst fehlt Uebersetzern der
				// Satzkontext und GlotPress meldet Laengen-Warnungen je Fragment.
				// Plugin-Check-Fund (1.4.3, Infrastruktur): translators-Kommentar
				// fuer die beiden numerierten Platzhalter ergaenzt.
				/* translators: %1$s: name of the group categories were merged from, %2$s: name of the group they were merged into */
				'groupMergedMessage'         => __( 'Group "%1$s" was merged into "%2$s".', 'dtpm-ai-sale-assistant-woocommerce' ),
				'noGroupLabel'               => __( '(no group)', 'dtpm-ai-sale-assistant-woocommerce' ),
				'newGroupNamePrompt'         => __( 'Name of the new group:', 'dtpm-ai-sale-assistant-woocommerce' ),
				'manuallyCreated'            => __( 'manually created', 'dtpm-ai-sale-assistant-woocommerce' ),
				'manuallyMarked'             => __( 'manually marked', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Folgeauftrag "Sprachweitergabe" Nachtrag (Bugfix): Platzhalter
				// fuer bereits bestaetigte Gruppen OHNE eigene gespeicherte
				// Begruendung (admin/category_analysis.py _STATE_REASONING liefert
				// dafuer jetzt bewusst einen leeren String statt fest deutschem
				// Text) - gleiches Prinzip wie manuallyMarked oben: normale
				// WordPress-Uebersetzung statt Kern-API-Text, weil hier gar kein
				// Claude-Aufruf stattfindet.
				'alreadySavedReasoning'      => __( 'already saved', 'dtpm-ai-sale-assistant-woocommerce' ),
				'noTenantIdFound'            => __( 'No tenant ID found - please reactivate the plugin.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'noWooCommerceCategoriesFound' => __( 'No WooCommerce categories found.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'analyzing'                  => __( 'Analyzing...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'analysisRunningLong'        => __( 'Analysis is running, this can take several minutes for all categories...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'analysisComplete'           => __( 'Analysis complete.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'analysisFailedPrefix'       => __( 'Analysis failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'confirmReanalyze'           => __( 'Really re-analyze? All current assignments will be lost.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'updating'                   => __( 'Updating...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'noNewCategoriesFound'       => __( 'No new categories found - the catalog is already up to date.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'updateFailedPrefix'         => __( 'Updating failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'noGroupsOrNotDiagnose'      => __( 'No group with assigned categories and no "Do not diagnose" marking present.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'saving'                     => __( 'Saving...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'saveFailedPrefix'           => __( 'Saving failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'loadingSavedState'          => __( 'Loading saved status...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'loadSavedStateFailedPrefix' => __( 'Loading saved status failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'unassignedHintSingular'     => __( 'category is not yet assigned to a group - please assign it in the table below.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'unassignedHintPlural'       => __( 'categories are not yet assigned to a group - please assign them in the table below.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'categoryLabelSingular'      => __( 'category', 'dtpm-ai-sale-assistant-woocommerce' ),
				'categoryLabelPlural'        => __( 'categories', 'dtpm-ai-sale-assistant-woocommerce' ),
				'withoutAdvisoryNeedSuffix'  => __( ' without advisory need:', 'dtpm-ai-sale-assistant-woocommerce' ),
				'newCategoriesAddedSingular' => __( 'new category added.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'newCategoriesAddedPlural'   => __( 'new categories added.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'excludedMarkedSuffix'       => __( ' marked as "do not diagnose"', 'dtpm-ai-sale-assistant-woocommerce' ),
				'subcategoryLabelSingular'   => __( 'subcategory', 'dtpm-ai-sale-assistant-woocommerce' ),
				'subcategoryLabelPlural'     => __( 'subcategories', 'dtpm-ai-sale-assistant-woocommerce' ),
				'savedColonSuffix'           => __( ' saved: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'savedButDisplayUpdateFailedSuffix' => __( ' saved, but the display could not be updated: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'createThisGroupLabel'       => __( ' Create this group', 'dtpm-ai-sale-assistant-woocommerce' ),
				'nameEditableLabel'          => __( 'Name (editable):', 'dtpm-ai-sale-assistant-woocommerce' ),
				'reasoningLabel'             => __( 'Reasoning:', 'dtpm-ai-sale-assistant-woocommerce' ),
				'zeroCategoriesNotice'       => __( '0 categories - will not be created when saving.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'tableHeaderCategory'        => __( 'Category', 'dtpm-ai-sale-assistant-woocommerce' ),
				'tableHeaderGroup'           => __( 'Group', 'dtpm-ai-sale-assistant-woocommerce' ),
				'newGroupOptionLabel'        => __( '+ New group...', 'dtpm-ai-sale-assistant-woocommerce' ),
				// DT-61 ("Danach"): Speichern-Button schaltet je nach Herkunft
				// des bearbeiteten Standes zwischen diesen Beschriftungen/
				// Meldungen um - siehe admin/js/category-analysis.js Modul-
				// Docblock (isEditingSavedState) fuer den Hintergrund.
				'saveLabel'                  => __( 'Save', 'dtpm-ai-sale-assistant-woocommerce' ),
				'saveChangesLabel'           => __( 'Save changes', 'dtpm-ai-sale-assistant-woocommerce' ),
				'aendernFailed'              => __( 'Saving changes failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'aendernFailedPrefix'        => __( 'Saving changes failed: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'confirmDeleteGroupsPrefix'  => __( 'The following groups will be permanently deleted, including their causal chains and processed products: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'confirmDeleteGroupsSuffix'  => __( '. Continue?', 'dtpm-ai-sale-assistant-woocommerce' ),
				'groupLabelSingular'         => __( 'group', 'dtpm-ai-sale-assistant-woocommerce' ),
				'groupLabelPlural'           => __( 'groups', 'dtpm-ai-sale-assistant-woocommerce' ),
				'groupsDeletedSuffix'        => __( ' deleted.', 'dtpm-ai-sale-assistant-woocommerce' ),
			),
		)
	);

	$category_count = count( $categories );
	?>
		<div class="kb-scope">
			<div class="mx-auto max-w-[1500px] px-4 py-6 sm:px-6">

				<div class="flex flex-wrap items-start justify-between gap-4 mb-6">
					<div>
						<h2 class="font-semibold tracking-tight"><?php esc_html_e( 'Category Analysis', 'dtpm-ai-sale-assistant-woocommerce' ); ?></h2>
						<p class="text-sm leading-6 text-muted-foreground">
							<?php
							esc_html_e( 'Shop categories are meant for navigation/marketing, not automatically identical to meaningful diagnosis subcategories. Claude suggests a grouping based on common attribute patterns of the sample products - please review, correct, and confirm.', 'dtpm-ai-sale-assistant-woocommerce' );
							?>
						</p>
					</div>
				</div>

				<div class="group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground mb-6">
					<div class="font-medium">
						<?php
						echo esc_html(
							sprintf(
								/* translators: %d: number of WooCommerce categories found */
								_n(
									'%d WooCommerce category found.',
									'%d WooCommerce categories found.',
									$category_count,
									'dtpm-ai-sale-assistant-woocommerce'
								),
								$category_count
							)
						);
						?>
					</div>
				</div>

				<div class="flex flex-wrap items-center justify-end gap-2 mb-6">
					<button
						type="button"
						class="button button-primary group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/80 h-8 gap-1.5 px-2.5"
						id="ki-berater-analyze-button"
					>
						<?php esc_html_e( 'Analyze', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</button>
					<button
						type="button"
						class="button group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 border-border bg-background hover:bg-muted hover:text-foreground h-8 gap-1.5 px-2.5"
						id="ki-berater-reanalyze-button"
						style="display:none;"
					>
						<?php esc_html_e( 'Re-analyze completely', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</button>
					<button
						type="button"
						class="button group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 border-border bg-background hover:bg-muted hover:text-foreground h-8 gap-1.5 px-2.5"
						id="ki-berater-update-button"
						style="display:none;"
					>
						<?php esc_html_e( 'Update only', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</button>
				</div>

				<div id="ki-berater-unassigned-hint" style="display:none;"></div>

				<p id="ki-berater-suggestions-hint" class="mb-4 text-xs text-muted-foreground" style="display:none;">
					<em><?php esc_html_e( 'Groups without categories are automatically removed when saving.', 'dtpm-ai-sale-assistant-woocommerce' ); ?></em>
				</p>

				<!-- 401-ohne-Geheimnis-Hinweis (siehe Docblock oben) - eingeblendet
				statt der Statusmeldung, NIE gleichzeitig mit ihr (siehe
				js/category-analysis.js loadSavedState()). -->
				<div
					id="ki-berater-api-secret-hint"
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

				<div id="ki-berater-status-message" style="display:none;"></div>

				<div id="ki-berater-suggestions">
					<h2 id="ki-berater-groups-heading" class="mb-3 font-semibold tracking-tight" style="display:none;">
						<?php esc_html_e( 'Groups', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</h2>
					<div id="ki-berater-groups" class="mb-6 grid gap-4 lg:grid-cols-2"></div>

					<!--
					Folgeauftrag "'Nicht diagnostizieren' als dritte Vorschlagsart":
					dritte Kiste/Karte fuer Kategorien ohne Beratungsbedarf - visuell
					dezenter als die regulaeren Gruppen-Karten (gedaempfte Farbe/
					Rahmen statt der v0-Card-Klassen bg-card/ring-foreground/10, siehe
					Auftrag "visuell klar als 'keine Beratung' gekennzeichnet"). Wird
					von js/category-analysis.js (renderNotDiagnoseCard()) befuellt -
					IMMER gerendert (auch mit 0 Eintraegen), damit sie durchgaengig
					als Drop-Ziel im Kategorie-Dropdown erreichbar bleibt, genau wie
					eine leere regulaere Gruppe.
					-->
					<h2
						id="ki-berater-not-diagnose-heading"
						class="mb-3 font-semibold tracking-tight"
						style="display:none;"
					>
						<?php esc_html_e( 'Do not diagnose', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</h2>
					<div
						id="ki-berater-not-diagnose-card"
						class="mb-6 flex flex-col gap-3 overflow-hidden rounded-xl border border-dashed border-muted-foreground/30 bg-muted/30 px-4 py-4 text-sm text-muted-foreground"
						style="display:none;"
					></div>

					<h2
						id="ki-berater-assignments-heading"
						class="mb-3 font-semibold tracking-tight"
						style="display:none;"
					>
						<?php esc_html_e( 'Assign categories', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</h2>
					<div id="ki-berater-category-assignments"></div>
				</div>

				<p class="mt-6">
					<button
						type="button"
						class="button button-primary group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/80 h-8 gap-1.5 px-2.5"
						id="ki-berater-confirm-button"
						style="display:none;"
					>
						<?php esc_html_e( 'Save', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</button>
				</p>

			</div>
		</div>
	<?php
}
