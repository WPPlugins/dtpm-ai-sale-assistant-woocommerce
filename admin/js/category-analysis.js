/**
 * Kategorien-Analyse (ARCHITECTURE.md Abschnitt 4.0): reines Vanilla-JS,
 * kein Framework. Kategorien/Beispielprodukte UND die Tenant-ID (Abschnitt
 * 4.7 - keine manuelle Eingabe) kommen bereits serverseitig aufbereitet aus
 * category-analysis-page.php (wp_localize_script), dieses Skript ruft nur
 * POST /categories/analyze, POST /categories/confirm, POST
 * /categories/aenderungen-speichern und GET /categories/state gegen die
 * Kern-API auf (plus einen WP-AJAX-Aufruf fuer frische Kategorien, siehe
 * fetchFreshCategories()).
 *
 * UI-Modell: Zuordnung ueber ein Dropdown pro Kategorie (statt Drag&Drop),
 * mit "+ Neue Gruppe..." als letzter Option. Gruppen bleiben bestehen, auch
 * wenn ihnen keine Kategorie mehr zugeordnet ist - sie werden erst beim
 * Speichern automatisch herausgefiltert (und loesen dann, falls sie vorher
 * eine echte subcategory_id trugen, eine Loeschbestaetigung aus, siehe
 * handleSaveChangesClick() unten).
 *
 * Beim Laden wird zuerst GET /categories/state geprueft (gespeicherter
 * Stand aus einem frueheren Bestaetigen). Gibt es einen, werden die
 * Gruppen SOFORT gerendert (kein vorgeschalteter Auswahl-Modus mehr) und
 * zusaetzlich zwei Buttons direkt oberhalb der Gruppenliste eingeblendet:
 * "Komplett neu analysieren" (verwirft den Stand nach Rueckfrage, ruft
 * /categories/analyze wie beim ersten Mal auf) und "Nur aktualisieren"
 * (Differenz-Update, siehe handleUpdateOnlyClick()). Ohne gespeicherten
 * Stand bleiben beide Buttons versteckt, es erscheint nur der gewohnte
 * "Analysieren"-Button.
 *
 * DT-61 ("Danach": "WooCommerce-Plugin: eigene Entscheidung DT", hier
 * umgesetzt): EIN sichtbarer Speichern-Button (#ki-berater-confirm-button),
 * dessen Beschriftung/Verhalten je nach Herkunft des aktuell bearbeiteten
 * Standes umschaltet (isEditingSavedState, siehe unten) - NACH einer
 * frischen (Komplett-)Analyse bleibt es wie bisher "Save" -> vollstaendiger
 * Ersatz per POST /categories/confirm (bisheriger, bewusst weiterhin
 * destruktiver Weg). Wird dagegen ein bereits gespeicherter Stand nur
 * bearbeitet (geladen per loadSavedState() oder nach einem vorherigen
 * Speichern selbst), zeigt der Button "Save changes" -> vergleichender
 * Diff per POST /categories/aenderungen-speichern (handleSaveChangesClick()),
 * der bestehende subcategory_id/Kausalketten fuer unveraenderte/umbenannte/
 * verschobene Gruppen erhaelt. Nur echte, dem Nutzer ausdruecklich per
 * window.confirm() bestaetigte Loeschungen (Gruppe geleert oder
 * abgewaehlt) werden dabei an bestaetigte_loeschungen gemeldet - ohne diese
 * Bestaetigung lehnt die Kern-API den Request ab (siehe
 * admin/category_analysis.py aenderungen_speichern()).
 *
 * categoryKey()/computeCategoryAssignment() sind bewusst reine Funktionen
 * ohne DOM-Zugriff (siehe dtpm-ai-sale-assistant-woocommerce/tests/category-analysis.test.js):
 * Kategorie-IDs kommen lokal aus PHP (immer String, siehe
 * category-analysis-page.php) und aus der Kern-API-Antwort
 * (source_category_ids, Pydantic list[str] - ebenfalls String, aber ohne
 * Garantie, dass beide Seiten exakt gleich formatiert sind). Objekt-Keys in
 * JS werden zwar implizit zu Strings konvertiert (obj[12] === obj["12"]),
 * aber das ist leicht zu uebersehen, sobald mal ohne Bracket-Notation
 * verglichen wird - deshalb hier immer explizit normalisieren.
 */
( function () {
	'use strict';

	var config = ( typeof window !== 'undefined' && window.kiBeraterCategoryConfig ) || {};
	var apiUrl = config.apiUrl || 'https://api.dt-pm.eu';
	var tenantId = config.tenantId || '';
	// Folgeauftrag "Zugriffsschutz" TEIL A: X-Tenant-Secret-Header fuer
	// JEDEN Kern-API-Aufruf dieser Datei (NICHT fuer den admin-ajax.php-
	// Proxy-Aufruf weiter unten - der ist WordPress-intern, per Nonce
	// geschuetzt).
	var apiSecret = config.apiSecret || '';
	// Folgeauftrag "Sprachweitergabe an admin-seitige Claude-Aufrufe": siehe
	// admin/category-analysis-page.php fuer die Herkunft (get_bloginfo('language')).
	var sprache = config.sprache || '';
	var categories = config.categories || [];
	var sampleProducts = config.sampleProducts || {};
	var ajaxUrl = config.ajaxUrl || '';
	var ajaxFetchCategoriesAction = config.fetchCategoriesAction || 'ki_berater_fetch_categories';
	var ajaxFetchCategoriesNonce = config.fetchCategoriesNonce || '';

	// Folgeauftrag "Umstellung auf Englisch als Quelltext-Sprache" TEIL B -
	// siehe frontend/chat-widget.php Docblock fuer dieselbe Begruendung/
	// dasselbe Muster.
	var strings = config.strings || {};
	var STR_NOT_DIAGNOSE_OPTION = strings.notDiagnoseOption || 'Do not diagnose (no advice needed)';
	// Folgeauftrag "Tooltips fuer erklaerungsbeduerftige Felder" TEIL B
	// Punkt 7 - title-Attribut auf der <option> selbst, siehe unten.
	var STR_NOT_DIAGNOSE_TOOLTIP =
		strings.notDiagnoseTooltip ||
		"Use for categories where customers already know exactly what they want and don't need advice - e.g. accessories, gift vouchers, or spare parts.";
	var STR_ANALYSIS_FAILED = strings.analysisFailed || 'Analysis failed (HTTP ';
	var STR_LOAD_SAVED_STATE_FAILED = strings.loadSavedStateFailed || 'Loading saved status failed (HTTP ';
	var STR_CONFIRM_FAILED = strings.confirmFailed || 'Confirming failed (HTTP ';
	var STR_CATEGORIES_FETCH_FAILED = strings.categoriesFetchFailed || 'Category fetch failed (HTTP ';
	var STR_CATEGORIES_FETCH_FAILED_GENERIC = strings.categoriesFetchFailedGeneric || 'Category fetch failed.';
	var STR_MOVE_TO_OTHER_GROUP = strings.moveToOtherGroup || 'Move to another group...';
	// Folgeauftrag "Tooltips fuer erklaerungsbeduerftige Felder" TEIL B
	// Punkt 6 - title-Attribut auf dem <select> selbst, siehe buildMergeSelect().
	var STR_MOVE_TO_OTHER_GROUP_TOOLTIP =
		strings.moveToOtherGroupTooltip || 'Merges all categories from this group into another existing group.';
	var STR_GROUP_MERGED_PREFIX = strings.groupMergedPrefix || 'Group "';
	var STR_GROUP_MERGED_MIDDLE = strings.groupMergedMiddle || '" was merged into "';
	var STR_GROUP_MERGED_SUFFIX = strings.groupMergedSuffix || '".';
	var STR_NO_GROUP_LABEL = strings.noGroupLabel || '(no group)';
	var STR_NEW_GROUP_NAME_PROMPT = strings.newGroupNamePrompt || 'Name of the new group:';
	var STR_MANUALLY_CREATED = strings.manuallyCreated || 'manually created';
	var STR_MANUALLY_MARKED = strings.manuallyMarked || 'manually marked';
	// Folgeauftrag "Sprachweitergabe" Nachtrag (Bugfix): siehe
	// admin/category-analysis-page.php fuer die Begruendung.
	var STR_ALREADY_SAVED_REASONING = strings.alreadySavedReasoning || 'already saved';
	var STR_NO_TENANT_ID_FOUND = strings.noTenantIdFound || 'No tenant ID found - please reactivate the plugin.';
	var STR_NO_WOOCOMMERCE_CATEGORIES_FOUND =
		strings.noWooCommerceCategoriesFound || 'No WooCommerce categories found.';
	var STR_ANALYZING = strings.analyzing || 'Analyzing...';
	var STR_ANALYSIS_RUNNING_LONG =
		strings.analysisRunningLong ||
		'Analysis is running, this can take several minutes for all categories...';
	var STR_ANALYSIS_COMPLETE = strings.analysisComplete || 'Analysis complete.';
	var STR_ANALYSIS_FAILED_PREFIX = strings.analysisFailedPrefix || 'Analysis failed: ';
	var STR_CONFIRM_REANALYZE =
		strings.confirmReanalyze || 'Really re-analyze? All current assignments will be lost.';
	var STR_UPDATING = strings.updating || 'Updating...';
	var STR_NO_NEW_CATEGORIES_FOUND =
		strings.noNewCategoriesFound || 'No new categories found - the catalog is already up to date.';
	var STR_UPDATE_FAILED_PREFIX = strings.updateFailedPrefix || 'Updating failed: ';
	var STR_NO_GROUPS_OR_NOT_DIAGNOSE =
		strings.noGroupsOrNotDiagnose ||
		'No group with assigned categories and no "Do not diagnose" marking present.';
	var STR_SAVING = strings.saving || 'Saving...';
	var STR_SAVE_FAILED_PREFIX = strings.saveFailedPrefix || 'Saving failed: ';
	var STR_LOADING_SAVED_STATE = strings.loadingSavedState || 'Loading saved status...';
	var STR_LOAD_SAVED_STATE_FAILED_PREFIX =
		strings.loadSavedStateFailedPrefix || 'Loading saved status failed: ';
	var STR_UNASSIGNED_HINT_SINGULAR =
		strings.unassignedHintSingular ||
		'category is not yet assigned to a group - please assign it in the table below.';
	var STR_UNASSIGNED_HINT_PLURAL =
		strings.unassignedHintPlural ||
		'categories are not yet assigned to a group - please assign them in the table below.';
	var STR_CATEGORY_LABEL_SINGULAR = strings.categoryLabelSingular || 'category';
	var STR_CATEGORY_LABEL_PLURAL = strings.categoryLabelPlural || 'categories';
	var STR_WITHOUT_ADVISORY_NEED_SUFFIX = strings.withoutAdvisoryNeedSuffix || ' without advisory need:';
	var STR_NEW_CATEGORIES_ADDED_SINGULAR = strings.newCategoriesAddedSingular || 'new category added.';
	var STR_NEW_CATEGORIES_ADDED_PLURAL = strings.newCategoriesAddedPlural || 'new categories added.';
	var STR_EXCLUDED_MARKED_SUFFIX = strings.excludedMarkedSuffix || ' marked as "do not diagnose"';
	var STR_SUBCATEGORY_LABEL_SINGULAR = strings.subcategoryLabelSingular || 'subcategory';
	var STR_SUBCATEGORY_LABEL_PLURAL = strings.subcategoryLabelPlural || 'subcategories';
	var STR_SAVED_COLON_SUFFIX = strings.savedColonSuffix || ' saved: ';
	var STR_SAVED_BUT_DISPLAY_UPDATE_FAILED_SUFFIX =
		strings.savedButDisplayUpdateFailedSuffix || ' saved, but the display could not be updated: ';
	var STR_CREATE_THIS_GROUP_LABEL = strings.createThisGroupLabel || ' Create this group';
	var STR_NAME_EDITABLE_LABEL = strings.nameEditableLabel || 'Name (editable):';
	var STR_REASONING_LABEL = strings.reasoningLabel || 'Reasoning:';
	var STR_ZERO_CATEGORIES_NOTICE =
		strings.zeroCategoriesNotice || '0 categories - will not be created when saving.';
	var STR_TABLE_HEADER_CATEGORY = strings.tableHeaderCategory || 'Category';
	var STR_TABLE_HEADER_GROUP = strings.tableHeaderGroup || 'Group';
	var STR_NEW_GROUP_OPTION_LABEL = strings.newGroupOptionLabel || '+ New group...';
	// DT-61 ("Danach"): Speichern-Button schaltet je nach isEditingSavedState
	// zwischen diesen beiden Beschriftungen um (updateSaveButtonLabel()).
	var STR_SAVE_LABEL = strings.saveLabel || 'Save';
	var STR_SAVE_CHANGES_LABEL = strings.saveChangesLabel || 'Save changes';
	var STR_AENDERN_FAILED = strings.aendernFailed || 'Saving changes failed (HTTP ';
	var STR_AENDERN_FAILED_PREFIX = strings.aendernFailedPrefix || 'Saving changes failed: ';
	var STR_CONFIRM_DELETE_GROUPS_PREFIX =
		strings.confirmDeleteGroupsPrefix ||
		'The following groups will be permanently deleted, including their causal chains and processed products: ';
	var STR_CONFIRM_DELETE_GROUPS_SUFFIX = strings.confirmDeleteGroupsSuffix || '. Continue?';
	var STR_GROUP_LABEL_SINGULAR = strings.groupLabelSingular || 'group';
	var STR_GROUP_LABEL_PLURAL = strings.groupLabelPlural || 'groups';
	var STR_GROUPS_DELETED_SUFFIX = strings.groupsDeletedSuffix || ' deleted.';

	function categoryKey( categoryId ) {
		return String( categoryId );
	}

	var categoriesById = {};
	categories.forEach( function ( category ) {
		categoriesById[ categoryKey( category.id ) ] = category;
	} );

	var NEW_GROUP_VALUE = '__new_group__';
	// Folgeauftrag "'Nicht diagnostizieren' als dritte Vorschlagsart": eigener
	// Sentinel-Wert (String, kollidiert nie mit einem numerischen
	// Gruppenindex) statt einer eigenen zweiten "wo ist diese Kategorie
	// zugeordnet"-Datenstruktur - categoryAssignment bleibt damit die EINZIGE
	// Quelle der Wahrheit ueber den Verbleib jeder Kategorie (Gruppe, nicht
	// diagnostizieren, oder unzugeordnet=null), keine zwei Landkarten, die
	// auseinanderlaufen koennten. countUnassignedCategories() unten
	// funktioniert dadurch unveraendert weiter (der Sentinel ist nie null).
	var NOT_DIAGNOSE_VALUE = '__not_diagnose__';

	// groups: [{ id: string|null, name: string, reasoning: string, included: boolean }]
	// id ist die echte subcategory_id aus einem gespeicherten Stand
	// (initializeState() aus suggestion.subcategory_id, siehe
	// admin/category_analysis.py SuggestedGroup) oder null fuer eine neue,
	// noch nie gespeicherte Gruppe (frische Analyse, manuell per
	// createGroup() angelegt, oder per mergeNewSuggestions() neu
	// hinzugekommen) - entscheidet in handleSaveChangesClick(), welche
	// bestehenden Gruppen durch Abwesenheit im Request geloescht wuerden.
	var groups = [];
	// categoryAssignment: { categoryKey(categoryId): groupIndex|NOT_DIAGNOSE_VALUE|null }
	var categoryAssignment = {};
	// DT-61 ("Danach"): true, solange der aktuell bearbeitete Zustand von
	// einem bereits gespeicherten Stand abstammt (loadSavedState() oder nach
	// einem eigenen erfolgreichen Speichern-Aufruf, EGAL ueber welchen der
	// beiden Endpunkte) - steuert, ob der Speichern-Button per
	// POST /categories/confirm (false, vollstaendiger Ersatz, nur direkt
	// nach einer frischen (Komplett-)Analyse) oder per
	// POST /categories/aenderungen-speichern (true) speichert. "Nur
	// aktualisieren" (handleUpdateOnlyClick()) aendert diesen Wert bewusst
	// NICHT - ein Differenz-Update bleibt im jeweils schon gesetzten Modus.
	var isEditingSavedState = false;
	// notDiagnoseReasoningByKey: { categoryKey(categoryId): reasoning } - NUR
	// fuer Kategorien, die aktuell in categoryAssignment auf NOT_DIAGNOSE_VALUE
	// stehen (siehe handleCategoryAssignmentChange() fuer die Aufraeumregel
	// beim Verlassen des Buckets).
	var notDiagnoseReasoningByKey = {};

	/**
	 * Reine Funktion: baut die Kategorie->Gruppe-Zuordnung aus den
	 * Claude-Vorschlaegen (oder dem gespeicherten Stand, gleiche Form) auf.
	 * Normalisiert IDs auf beiden Seiten ueber categoryKey(), bevor sie
	 * verglichen werden - kein "===" auf rohen IDs, kein Verlass auf
	 * implizite Bracket-Notation-Koerzierung.
	 */
	function computeCategoryAssignment( allCategories, suggestions ) {
		var assignment = {};
		allCategories.forEach( function ( category ) {
			assignment[ categoryKey( category.id ) ] = null;
		} );

		suggestions.forEach( function ( suggestion, groupIndex ) {
			suggestion.source_category_ids.forEach( function ( categoryId ) {
				var key = categoryKey( categoryId );
				if ( Object.prototype.hasOwnProperty.call( assignment, key ) ) {
					assignment[ key ] = groupIndex;
				}
			} );
		} );

		return assignment;
	}

	/**
	 * Reine Funktion, analog zu computeCategoryAssignment() oben (gleiches
	 * categoryKey()-Normalisierungsprinzip, unbekannte IDs werden ignoriert
	 * statt eine Kategorie zu erfinden): baut categoryKey(categoryId) ->
	 * reasoning NUR fuer Kategorien, die tatsaechlich in allCategories
	 * vorkommen. Setzt bewusst NICHT categoryAssignment selbst - das macht
	 * initializeState()/mergeNewSuggestions() mit dem Rueckgabewert, damit
	 * diese Funktion wie computeCategoryAssignment() unabhaengig vom
	 * NOT_DIAGNOSE_VALUE-Sentinel bleibt und einzeln testbar ist (siehe
	 * dtpm-ai-sale-assistant-woocommerce/tests/category-analysis.test.js).
	 */
	function computeNotDiagnoseReasoning( allCategories, notDiagnoseSuggestions ) {
		var knownKeys = {};
		allCategories.forEach( function ( category ) {
			knownKeys[ categoryKey( category.id ) ] = true;
		} );

		var reasoningByKey = {};
		( notDiagnoseSuggestions || [] ).forEach( function ( entry ) {
			var key = categoryKey( entry.category_id );
			if ( Object.prototype.hasOwnProperty.call( knownKeys, key ) ) {
				reasoningByKey[ key ] = entry.reasoning;
			}
		} );

		return reasoningByKey;
	}

	var STATUS_MESSAGE_AUTO_DISMISS_MS = 5000;
	var statusMessageTimer = null;

	/**
	 * Ein Inline-Hinweis oberhalb der Ergebnisliste statt alert() - fuer
	 * Erfolgs-, Info- und Fehlermeldungen aller Hauptaktionen (Analysieren,
	 * gespeicherten Stand laden, Nur aktualisieren, Speichern).
	 * Fehler bleiben bewusst stehen (autoDismiss=false), bis die naechste
	 * Aktion sie ueberschreibt oder hideStatusMessage() sie entfernt -
	 * Erfolg/Info verschwinden nach STATUS_MESSAGE_AUTO_DISMISS_MS von selbst.
	 */
	function showStatusMessage( message, type, autoDismiss ) {
		var el = document.getElementById( 'ki-berater-status-message' );
		if ( ! el ) {
			return;
		}

		if ( statusMessageTimer ) {
			window.clearTimeout( statusMessageTimer );
			statusMessageTimer = null;
		}

		var colors = {
			error: { background: '#fcf0f1', border: '#d63638', text: '#8a2424' },
			success: { background: '#edfaef', border: '#00a32a', text: '#00641c' },
			info: { background: '#f0f6fc', border: '#72aee6', text: '#1d4f76' },
		};
		var palette = colors[ type ] || colors.info;

		el.textContent = message;
		el.style.display = 'block';
		el.style.padding = '10px';
		el.style.marginBottom = '10px';
		el.style.border = '1px solid ' + palette.border;
		el.style.background = palette.background;
		el.style.color = palette.text;

		if ( autoDismiss ) {
			statusMessageTimer = window.setTimeout( hideStatusMessage, STATUS_MESSAGE_AUTO_DISMISS_MS );
		}
	}

	function hideStatusMessage() {
		var el = document.getElementById( 'ki-berater-status-message' );
		if ( el ) {
			el.style.display = 'none';
		}
		if ( statusMessageTimer ) {
			window.clearTimeout( statusMessageTimer );
			statusMessageTimer = null;
		}
	}

	/**
	 * Folgeauftrag "401 bei GET /tenants/me auf Kategorien-Analyse/
	 * Kausalketten uebertragen" - siehe category-analysis-page.php Docblock.
	 * showApiSecretHint()/hideApiSecretHint() sind bewusst GETRENNT von
	 * showStatusMessage()/hideStatusMessage() (eigenes Element, eigene
	 * statische Buttons im Markup) statt den Hinweistext als HTML in die
	 * generische Statuszeile einzufuegen - showStatusMessage() setzt
	 * ausschliesslich textContent (kein HTML-Escaping-Risiko bei
	 * dynamischen Fehlermeldungen), ein klickbarer Tab-Wechsel-Button
	 * braucht deshalb ein eigenes, statisches Element.
	 */
	function showApiSecretHint() {
		hideStatusMessage();
		var el = document.getElementById( 'ki-berater-api-secret-hint' );
		if ( el ) {
			el.style.display = 'block';
		}
	}

	function hideApiSecretHint() {
		var el = document.getElementById( 'ki-berater-api-secret-hint' );
		if ( el ) {
			el.style.display = 'none';
		}
	}

	/**
	 * Deaktiviert einen Button waehrend eines Requests und zeigt einen
	 * Ladetext ("Wird analysiert..." usw.) - stellt danach den urspruenglichen
	 * Text/Zustand wieder her. dataset.originalText wird nur EINMAL gesetzt,
	 * damit verschachtelte/mehrfache Aufrufe den echten Ausgangstext nicht
	 * mit dem Ladetext ueberschreiben.
	 */
	function setButtonLoading( button, isLoading, loadingText ) {
		if ( ! button ) {
			return;
		}
		if ( isLoading ) {
			if ( button.dataset.originalText === undefined ) {
				button.dataset.originalText = button.textContent;
			}
			button.textContent = loadingText || button.dataset.originalText;
			button.disabled = true;
		} else {
			if ( button.dataset.originalText !== undefined ) {
				button.textContent = button.dataset.originalText;
			}
			button.disabled = false;
		}
	}

	function escapeHtml( text ) {
		var div = document.createElement( 'div' );
		div.textContent = text;
		return div.innerHTML;
	}

	function analyzeCategories( categoriesToAnalyze, sampleProductsToSend ) {
		// limit_categories wird bewusst NICHT automatisch mitgeschickt - der
		// Endpunkt unterstuetzt den Parameter weiterhin optional (siehe
		// admin/category_analysis.py), aber der volle Katalog geht jetzt
		// standardmaessig durch.
		var url = apiUrl + '/categories/analyze';

		return fetch( url, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( {
				tenant_id: tenantId,
				categories: categoriesToAnalyze,
				sample_products: sampleProductsToSend,
				sprache: sprache,
			} ),
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_ANALYSIS_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	function fetchState() {
		return fetch( apiUrl + '/categories/state?tenant_id=' + encodeURIComponent( tenantId ), {
			headers: { 'X-Tenant-Secret': apiSecret },
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				// status am Error-Objekt angehaengt (nicht nur im Meldungstext) -
				// gleiches Muster wie fetchTenantMe() in js/settings.js, damit
				// loadSavedState() unten einen 401 OHNE lokal gespeichertes Secret
				// (Bootstrapping-Fall) von jedem anderen Fehlschlag unterscheiden
				// kann, ohne den Meldungstext zu parsen.
				var error = new Error( STR_LOAD_SAVED_STATE_FAILED + response.status + ').' );
				error.status = response.status;
				throw error;
			}
			return response.json();
		} );
	}

	function confirmGroups( groupsToConfirm, notDiagnoseToConfirm ) {
		return fetch( apiUrl + '/categories/confirm', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( {
				tenant_id: tenantId,
				groups: groupsToConfirm,
				nicht_diagnostizieren: notDiagnoseToConfirm,
			} ),
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_CONFIRM_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * Gegenstueck zu confirmGroups() fuer DT-61 ("Danach"): vergleicht statt
	 * zu ersetzen (siehe admin/category_analysis.py aenderungen_speichern()).
	 * groupsToSave traegt pro Gruppe zusaetzlich id (echte subcategory_id
	 * oder null fuer neu, siehe collectAendernGroups()). bestaetigteLoeschungen
	 * sind die subcategory_ids, deren Loeschung der Nutzer bereits per
	 * window.confirm() bestaetigt hat (handleSaveChangesClick()) - ohne sie
	 * lehnt die Kern-API jede implizite Loeschung mit 422 ab.
	 */
	function aendernGroups( groupsToSave, notDiagnoseToSave, bestaetigteLoeschungen ) {
		return fetch( apiUrl + '/categories/aenderungen-speichern', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( {
				tenant_id: tenantId,
				groups: groupsToSave,
				nicht_diagnostizieren: notDiagnoseToSave,
				bestaetigte_loeschungen: bestaetigteLoeschungen,
			} ),
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_AENDERN_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * Frischer Kategorienbestand per WP-AJAX (kein kompletter Seiten-Reload) -
	 * fuer "Nur aktualisieren" (handleUpdateOnlyClick()). Liefert dieselbe
	 * Form wie kiBeraterCategoryConfig: { categories, sampleProducts }.
	 */
	function fetchFreshCategories() {
		var params = new URLSearchParams();
		params.set( 'action', ajaxFetchCategoriesAction );
		params.set( 'nonce', ajaxFetchCategoriesNonce );

		return fetch( ajaxUrl + '?' + params.toString() )
			.then( function ( response ) {
				if ( ! response.ok ) {
					throw new Error( STR_CATEGORIES_FETCH_FAILED + response.status + ').' );
				}
				return response.json();
			} )
			.then( function ( body ) {
				if ( ! body.success ) {
					throw new Error( ( body.data && body.data.message ) || STR_CATEGORIES_FETCH_FAILED_GENERIC );
				}
				return body.data;
			} );
	}

	/**
	 * Baut den Zustand (groups/categoryAssignment/notDiagnoseReasoningByKey)
	 * komplett neu auf - aus einem Claude-Vorschlag (/analyze) oder einem
	 * gespeicherten Stand (/state), beide in derselben Form
	 * (suggested_name/source_category_ids/reasoning bzw.
	 * category_id/reasoning fuer notDiagnoseSuggestions). Ersetzt den
	 * bisherigen Zustand vollstaendig.
	 *
	 * notDiagnoseReasoningByKey wird NACH computeCategoryAssignment()
	 * angewendet (nicht vorher/gemeinsam) - der NOT_DIAGNOSE_VALUE-Sentinel
	 * ueberschreibt so bewusst jede evtl. widerspruechliche Gruppen-
	 * Zuordnung derselben Kategorie (sollte laut Prompt-Anweisung in
	 * core/tracking/category_analysis.py nicht vorkommen, ist hier trotzdem
	 * deterministisch aufgeloest statt vom Objekt-Feld-Iterationsverhalten
	 * abzuhaengen).
	 *
	 * DT-61 ("Danach"): uebernimmt subcategory_id (gesetzt von GET
	 * /categories/state, siehe admin/category_analysis.py SuggestedGroup -
	 * bei einem frischen /analyze-Vorschlag immer undefined/null) als
	 * group.id - das ist die Grundlage fuer handleSaveChangesClick()/
	 * collectAendernGroups().
	 */
	function initializeState( suggestions, notDiagnoseSuggestions ) {
		groups = suggestions.map( function ( suggestion ) {
			return {
				id: suggestion.subcategory_id || null,
				name: suggestion.suggested_name,
				reasoning: suggestion.reasoning,
				included: true,
			};
		} );

		categoryAssignment = computeCategoryAssignment( categories, suggestions );

		notDiagnoseReasoningByKey = computeNotDiagnoseReasoning( categories, notDiagnoseSuggestions );
		Object.keys( notDiagnoseReasoningByKey ).forEach( function ( key ) {
			categoryAssignment[ key ] = NOT_DIAGNOSE_VALUE;
		} );
	}

	function findGroupIndexByName( name ) {
		for ( var i = 0; i < groups.length; i++ ) {
			if ( groups[ i ].name === name ) {
				return i;
			}
		}
		return -1;
	}

	/**
	 * Fuegt neue Vorschlaege in den BESTEHENDEN Zustand ein, ohne ihn zu
	 * ersetzen (anders als initializeState()) - fuer "Nur aktualisieren".
	 * Passt der suggested_name zu einer bereits vorhandenen Gruppe, wird die
	 * neue Kategorie dort einsortiert, sonst entsteht eine neue Gruppe.
	 * Bereits zugeordnete Kategorien (categoryAssignment[key] !== null,
	 * schliesst NOT_DIAGNOSE_VALUE als Nicht-null-Wert automatisch mit ein)
	 * werden nie angefasst - dieselbe Regel gilt fuer notDiagnoseSuggestions.
	 */
	function mergeNewSuggestions( suggestions, notDiagnoseSuggestions ) {
		suggestions.forEach( function ( suggestion ) {
			var groupIndex = findGroupIndexByName( suggestion.suggested_name );
			if ( groupIndex === -1 ) {
				groupIndex = groups.length;
				groups.push( {
					id: null,
					name: suggestion.suggested_name,
					reasoning: suggestion.reasoning,
					included: true,
				} );
			}

			suggestion.source_category_ids.forEach( function ( categoryId ) {
				var key = categoryKey( categoryId );
				if (
					Object.prototype.hasOwnProperty.call( categoryAssignment, key ) &&
					categoryAssignment[ key ] === null
				) {
					categoryAssignment[ key ] = groupIndex;
				}
			} );
		} );

		( notDiagnoseSuggestions || [] ).forEach( function ( entry ) {
			var key = categoryKey( entry.category_id );
			if (
				Object.prototype.hasOwnProperty.call( categoryAssignment, key ) &&
				categoryAssignment[ key ] === null
			) {
				categoryAssignment[ key ] = NOT_DIAGNOSE_VALUE;
				notDiagnoseReasoningByKey[ key ] = entry.reasoning;
			}
		} );
	}

	function categoryIdsForGroup( groupIndex ) {
		return Object.keys( categoryAssignment ).filter( function ( categoryId ) {
			return categoryAssignment[ categoryId ] === groupIndex;
		} );
	}

	function categoryIdsForNotDiagnose() {
		return Object.keys( categoryAssignment ).filter( function ( categoryId ) {
			return categoryAssignment[ categoryId ] === NOT_DIAGNOSE_VALUE;
		} );
	}

	// Folgeauftrag "'Nicht diagnostizieren' als dritte Vorschlagsart": zaehlt
	// unveraendert nur echte null-Werte - NOT_DIAGNOSE_VALUE ist ein
	// eigenstaendiger String-Sentinel (!== null), eine als "nicht
	// diagnostizieren" markierte Kategorie gilt hier also automatisch NICHT
	// mehr als offen, ohne dass diese Funktion selbst etwas davon wissen
	// muss (siehe Auftrag, Punkt 4).
	function countUnassignedCategories() {
		return categories.filter( function ( category ) {
			return categoryAssignment[ categoryKey( category.id ) ] === null;
		} ).length;
	}

	function createGroup( name ) {
		groups.push( { id: null, name: name, reasoning: STR_MANUALLY_CREATED, included: true } );
		return groups.length - 1;
	}

	/**
	 * Verschiebt ALLE Kategorien von sourceGroupIndex zu targetGroupIndex im
	 * lokalen Zustand (categoryAssignment). Die Quellgruppe bleibt als
	 * Gruppe bestehen, wird durch die bestehende "isEmpty"-Logik in
	 * renderGroups() automatisch als "0 Kategorien" markiert, sobald ihr
	 * keine Kategorie mehr zugeordnet ist - hier NICHT geloescht. Kein
	 * renderAll() hier drin, das macht der Aufrufer.
	 */
	function mergeGroupInto( sourceGroupIndex, targetGroupIndex ) {
		categoryIdsForGroup( sourceGroupIndex ).forEach( function ( categoryId ) {
			categoryAssignment[ categoryId ] = targetGroupIndex;
		} );
	}

	/**
	 * "In andere Gruppe zusammenfuehren": Inline-<select> direkt an der
	 * Karte, analog zu buildCategorySelect() aber mit Gruppennamen statt
	 * Kategorien - erste Option ist ein deaktivierter Platzhalter, danach
	 * alle ANDEREN Gruppen (nicht die eigene, siehe otherIndex === groupIndex
	 * unten). Kein separater Auswahlmodus/Bestaetigungsklick mehr noetig -
	 * die Auswahl selbst loest sofort mergeGroupInto() aus.
	 */
	function buildMergeSelect( groupIndex ) {
		var select = document.createElement( 'select' );
		// input.tsx-Box-Modell-Klassen (Border/Radius/Padding) sind auch fuer
		// ein natives <select> kompatibel - anders als select.tsx selbst
		// (Base-UI-Custom-Trigger mit eigenem Popup/Icon, siehe
		// settings-page.php-Begruendung fuer Checkbox/Radio, hier analog).
		select.className =
			'ki-berater-group-merge-select ml-2 h-8 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm';
		// Folgeauftrag "Tooltips fuer erklaerungsbeduerftige Felder" TEIL B
		// Punkt 6: title-Attribut statt des sonst genutzten .kb-tooltip-Musters -
		// <option> erlaubt kein verschachteltes Icon-Markup, ein natives
		// title auf dem <select> selbst ist hier die einfachste barrierefreie
		// Variante (siehe Auftrag: "title-Attribut reicht als einfachste
		// Variante, falls kein aufwendigeres Muster gewuenscht").
		select.title = STR_MOVE_TO_OTHER_GROUP_TOOLTIP;

		var placeholderOption = document.createElement( 'option' );
		placeholderOption.value = '';
		placeholderOption.textContent = STR_MOVE_TO_OTHER_GROUP;
		placeholderOption.disabled = true;
		placeholderOption.selected = true;
		select.appendChild( placeholderOption );

		groups.forEach( function ( otherGroup, otherIndex ) {
			if ( otherIndex === groupIndex ) {
				return;
			}
			var option = document.createElement( 'option' );
			option.value = String( otherIndex );
			option.textContent = otherGroup.name;
			select.appendChild( option );
		} );

		select.addEventListener( 'change', function () {
			handleMergeSelectChange( groupIndex, parseInt( select.value, 10 ) );
		} );

		return select;
	}

	function handleMergeSelectChange( sourceGroupIndex, targetGroupIndex ) {
		var sourceName = groups[ sourceGroupIndex ].name;
		var targetName = groups[ targetGroupIndex ].name;

		mergeGroupInto( sourceGroupIndex, targetGroupIndex );
		renderAll();
		showStatusMessage(
			STR_GROUP_MERGED_PREFIX + sourceName + STR_GROUP_MERGED_MIDDLE + targetName + STR_GROUP_MERGED_SUFFIX,
			'success',
			true
		);
	}

	function renderAll() {
		renderGroups();
		renderNotDiagnoseCard();
		renderCategoryAssignments();
		updateVisibility();
		updateUnassignedHint();
		updateSaveButtonLabel();
	}

	/**
	 * DT-61 ("Danach"): Beschriftung des (einzigen) Speichern-Buttons nach
	 * isEditingSavedState - siehe Modul-Docblock oben fuer die Begruendung,
	 * warum ein Button mit umschaltendem Verhalten statt zwei dauerhaft
	 * nebeneinander sichtbarer Buttons. dataset.originalText wird dabei
	 * bewusst geloescht, damit setButtonLoading() beim naechsten Speichern-
	 * Klick die HIER gerade gesetzte, aktuelle Beschriftung als Ausgangstext
	 * erfasst statt eine evtl. veraltete aus einem fruehen Modus.
	 */
	function updateSaveButtonLabel() {
		var button = document.getElementById( 'ki-berater-confirm-button' );
		if ( ! button ) {
			return;
		}
		button.textContent = isEditingSavedState ? STR_SAVE_CHANGES_LABEL : STR_SAVE_LABEL;
		delete button.dataset.originalText;
	}

	/**
	 * Eigener, PERMANENTER Hinweis (kein autoDismiss, kein Ueberschreiben
	 * durch andere Aktionen) fuer nicht zugeordnete Kategorien - anders als
	 * #ki-berater-status-message, das fuer temporaere Rueckmeldungen einzelner
	 * Aktionen gedacht ist. Wird bei JEDEM renderAll() neu berechnet, damit er
	 * nie veraltet stehen bleibt, egal welche Aktion (Analysieren,
	 * Zusammenfuehren-Dropdown, Kategorie-Dropdown, Nur aktualisieren,
	 * Speichern) categoryAssignment veraendert hat.
	 */
	function updateUnassignedHint() {
		var el = document.getElementById( 'ki-berater-unassigned-hint' );
		if ( ! el ) {
			return;
		}

		var count = countUnassignedCategories();
		if ( count === 0 ) {
			el.style.display = 'none';
			return;
		}

		el.textContent =
			'⚠ ' +
			count +
			' ' +
			( count === 1 ? STR_UNASSIGNED_HINT_SINGULAR : STR_UNASSIGNED_HINT_PLURAL );
		el.style.display = 'block';
		el.style.padding = '10px';
		el.style.marginBottom = '10px';
		el.style.border = '1px solid #dba617';
		el.style.background = '#fcf9e8';
		el.style.color = '#674600';
	}

	function updateVisibility() {
		var hasGroups = groups.length > 0;
		// Folgeauftrag "'Nicht diagnostizieren' als dritte Vorschlagsart": ein
		// Tenant kann ausschliesslich "nicht diagnostizieren"-Markierungen
		// haben, ganz ohne eine einzige Gruppe (siehe admin/category_analysis.py,
		// get_category_state()) - Speichern-Button/Zuordnungstabelle muessen
		// dann trotzdem sichtbar sein, nicht nur bei hasGroups.
		var hasSuggestions = hasGroups || categoryIdsForNotDiagnose().length > 0;

		[ 'ki-berater-suggestions-hint', 'ki-berater-assignments-heading' ].forEach( function ( id ) {
			var el = document.getElementById( id );
			if ( el ) {
				el.style.display = hasSuggestions ? 'block' : 'none';
			}
		} );

		var groupsHeading = document.getElementById( 'ki-berater-groups-heading' );
		if ( groupsHeading ) {
			groupsHeading.style.display = hasGroups ? 'block' : 'none';
		}

		// Die "Nicht diagnostizieren"-Kiste bleibt IMMER sichtbar, sobald
		// ueberhaupt irgendein Vorschlag/Stand existiert - auch mit 0
		// Eintraegen, damit sie durchgaengig als Drop-Ziel im Kategorie-
		// Dropdown erreichbar bleibt (analog zu einer leeren regulaeren
		// Gruppen-Karte, siehe renderNotDiagnoseCard()).
		var notDiagnoseHeading = document.getElementById( 'ki-berater-not-diagnose-heading' );
		if ( notDiagnoseHeading ) {
			notDiagnoseHeading.style.display = hasSuggestions ? 'block' : 'none';
		}
		var notDiagnoseCard = document.getElementById( 'ki-berater-not-diagnose-card' );
		if ( notDiagnoseCard ) {
			notDiagnoseCard.style.display = hasSuggestions ? 'flex' : 'none';
		}

		document.getElementById( 'ki-berater-confirm-button' ).style.display = hasSuggestions
			? 'inline-block'
			: 'none';
	}

	function setAnalyzeButtonVisible( visible ) {
		var button = document.getElementById( 'ki-berater-analyze-button' );
		if ( button ) {
			button.style.display = visible ? 'inline-block' : 'none';
		}
	}

	/**
	 * "Komplett neu analysieren" / "Nur aktualisieren" ergeben nur Sinn, wenn
	 * ueberhaupt schon ein gespeicherter Stand existiert (siehe
	 * loadSavedState()/handleConfirmClick()) - anders als frueher gibt es
	 * dafuer keinen eigenen Auswahl-Modus mehr, den man erst verlassen
	 * muesste, die Buttons sitzen permanent oberhalb der Gruppenliste und
	 * werden hier einfach ein-/ausgeblendet.
	 */
	function setReanalyzeButtonsVisible( visible ) {
		[ 'ki-berater-reanalyze-button', 'ki-berater-update-button' ].forEach( function ( id ) {
			var button = document.getElementById( id );
			if ( button ) {
				button.style.display = visible ? 'inline-block' : 'none';
			}
		} );
	}

	function renderGroups() {
		var container = document.getElementById( 'ki-berater-groups' );
		container.innerHTML = '';

		groups.forEach( function ( group, groupIndex ) {
			var categoryIds = categoryIdsForGroup( groupIndex );
			var isEmpty = categoryIds.length === 0;

			var wrapper = document.createElement( 'div' );
			// Design-System-Klassen (card.tsx) statt der bisherigen Inline-Styles -
			// isEmpty nutzt dieselbe destructive-Darstellung wie die "leere
			// Gruppe"-Karte im v0-Mockup selbst (page.tsx, dort fest verdrahtet
			// fuer !group.count), hier als Modifikator auf derselben Card-Basis.
			// DOM-Reihenfolge/Verschachtelung der Kindelemente bleibt unveraendert -
			// nur className/Inline-Styles wurden angepasst, keine Logik/IDs/Events.
			wrapper.className =
				'ki-berater-group-card flex flex-col gap-3 overflow-hidden rounded-xl bg-card px-4 py-4 text-sm text-card-foreground ring-1 ring-foreground/10' +
				( isEmpty ? ' border border-dashed border-destructive/50 bg-destructive/5' : '' );

			var checkboxLabel = document.createElement( 'label' );
			checkboxLabel.className = 'flex items-center gap-2 text-sm';
			var checkbox = document.createElement( 'input' );
			checkbox.type = 'checkbox';
			checkbox.className = 'ki-berater-group-include size-4';
			checkbox.checked = group.included && ! isEmpty;
			checkbox.disabled = isEmpty;
			checkbox.addEventListener( 'change', function () {
				group.included = checkbox.checked;
			} );
			checkboxLabel.appendChild( checkbox );
			checkboxLabel.appendChild( document.createTextNode( STR_CREATE_THIS_GROUP_LABEL ) );
			wrapper.appendChild( checkboxLabel );

			// Bei nur einer Gruppe gibt es nichts, wohin zusammengefuehrt
			// werden koennte - dann bleibt das Dropdown ganz weg.
			if ( groups.length > 1 ) {
				wrapper.appendChild( buildMergeSelect( groupIndex ) );
			}

			// 1. Gruppenname (editierbar)
			var nameLabel = document.createElement( 'p' );
			nameLabel.className = 'text-sm font-medium';
			nameLabel.innerHTML = '<strong>' + escapeHtml( STR_NAME_EDITABLE_LABEL ) + '</strong>';
			wrapper.appendChild( nameLabel );

			var nameInput = document.createElement( 'input' );
			nameInput.type = 'text';
			// input.tsx-Klassen, siehe buildMergeSelect() oben.
			nameInput.className =
				'regular-text ki-berater-group-name h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm';
			nameInput.value = group.name;
			nameInput.addEventListener( 'change', function () {
				group.name = nameInput.value.trim() || group.name;
				// Dropdown-Optionen (global UND in jeder Gruppen-Karte) zeigen
				// Gruppennamen an - nach Umbenennen beide neu rendern.
				renderAll();
			} );
			wrapper.appendChild( nameInput );

			// 2. Begruendung
			var reasoning = document.createElement( 'p' );
			reasoning.className = 'text-sm text-muted-foreground';
			reasoning.innerHTML =
				'<strong class="text-foreground">' + escapeHtml( STR_REASONING_LABEL ) + '</strong> ' +
				escapeHtml( group.reasoning || STR_ALREADY_SAVED_REASONING );
			wrapper.appendChild( reasoning );

			// 3. Liste der zugeordneten Kategorien - UNTERHALB der Begruendung,
			// jede mit ihrem eigenen Dropdown (nicht nur als Text, nicht nur in
			// der separaten globalen Zuordnungstabelle weiter unten).
			var categoriesHeading = document.createElement( 'p' );
			categoriesHeading.className = 'text-sm font-medium';
			if ( isEmpty ) {
				categoriesHeading.innerHTML = '<strong>' + escapeHtml( STR_ZERO_CATEGORIES_NOTICE ) + '</strong>';
				wrapper.appendChild( categoriesHeading );
			} else {
				categoriesHeading.innerHTML =
					'<strong>' +
					categoryIds.length +
					' ' +
					escapeHtml( categoryIds.length === 1 ? STR_CATEGORY_LABEL_SINGULAR : STR_CATEGORY_LABEL_PLURAL ) +
					':</strong>';
				wrapper.appendChild( categoriesHeading );

				var categoryList = document.createElement( 'ul' );
				categoryList.className = 'ki-berater-group-category-list list-none space-y-1.5 text-sm';
				categoryIds.forEach( function ( categoryId ) {
					var category = categoriesById[ categoryId ];
					var listItem = document.createElement( 'li' );
					listItem.className = 'flex items-center gap-2';

					var label = document.createElement( 'span' );
					label.textContent = category ? category.name : categoryId;
					listItem.appendChild( label );
					listItem.appendChild( document.createTextNode( ' ' ) );

					if ( category ) {
						listItem.appendChild( buildCategorySelect( category ) );
					}

					categoryList.appendChild( listItem );
				} );
				wrapper.appendChild( categoryList );
			}

			container.appendChild( wrapper );
		} );
	}

	/**
	 * Folgeauftrag "'Nicht diagnostizieren' als dritte Vorschlagsart": dritte
	 * Kiste, strukturell aehnlich einer Gruppen-Karte aus renderGroups()
	 * oben, aber mit zwei Unterschieden: (1) es gibt nur EINE Karte, kein
	 * Array wie bei groups - der Container selbst traegt bereits die
	 * gedaempfte "keine Beratung"-Optik (siehe category-analysis-page.php),
	 * hier wird nur ihr INHALT ersetzt statt eine neue Wrapper-Karte
	 * hineinzuschachteln. (2) jede Kategorie hat ihre EIGENE Begruendung
	 * (siehe notDiagnoseReasoningByKey), nicht eine gemeinsame wie bei einer
	 * Gruppe. Bleibt IMMER sichtbar (auch mit 0 Eintraegen, siehe
	 * updateVisibility()) - genau wie eine leere regulaere Gruppe bleibt sie
	 * damit durchgaengig ein gueltiges Drop-Ziel im Kategorie-Dropdown.
	 */
	function renderNotDiagnoseCard() {
		var container = document.getElementById( 'ki-berater-not-diagnose-card' );
		if ( ! container ) {
			return;
		}
		container.innerHTML = '';

		var categoryIds = categoryIdsForNotDiagnose();

		var heading = document.createElement( 'p' );
		heading.className = 'text-sm font-medium text-foreground';
		heading.innerHTML = categoryIds.length
			? '<strong>' +
				categoryIds.length +
				' ' +
				escapeHtml( categoryIds.length === 1 ? STR_CATEGORY_LABEL_SINGULAR : STR_CATEGORY_LABEL_PLURAL ) +
				escapeHtml( STR_WITHOUT_ADVISORY_NEED_SUFFIX ) +
				'</strong>'
			: '<strong>' + escapeHtml( STR_ZERO_CATEGORIES_NOTICE ) + '</strong>';
		container.appendChild( heading );

		if ( ! categoryIds.length ) {
			return;
		}

		var list = document.createElement( 'ul' );
		list.className = 'ki-berater-not-diagnose-category-list list-none space-y-1.5 text-sm';
		categoryIds.forEach( function ( categoryId ) {
			var category = categoriesById[ categoryId ];
			var listItem = document.createElement( 'li' );
			listItem.className = 'flex flex-wrap items-center gap-2';

			var label = document.createElement( 'span' );
			label.className = 'text-foreground';
			label.textContent = category ? category.name : categoryId;
			listItem.appendChild( label );

			var reasoning = document.createElement( 'span' );
			reasoning.className = 'text-xs text-muted-foreground';
			reasoning.textContent = notDiagnoseReasoningByKey[ categoryId ] || '';
			listItem.appendChild( reasoning );

			if ( category ) {
				listItem.appendChild( buildCategorySelect( category ) );
			}

			list.appendChild( listItem );
		} );
		container.appendChild( list );
	}

	function renderCategoryAssignments() {
		var container = document.getElementById( 'ki-berater-category-assignments' );
		container.innerHTML = '';

		// Kein v0-Vorbild fuer eine <table> (das Mockup nutzt fuer alle
		// Datenlisten Cards, keine Tabellen) - generische, zum Design-System
		// passende Klassen (dieselben Farb-/Abstands-Tokens wie ueberall
		// sonst), kein woertliches Kopieren moeglich.
		var table = document.createElement( 'table' );
		table.className = 'widefat striped w-full border-collapse text-sm';

		var thead = document.createElement( 'thead' );
		thead.innerHTML =
			'<tr class="border-b"><th class="px-2.5 py-2 text-left text-muted-foreground">' +
			escapeHtml( STR_TABLE_HEADER_CATEGORY ) +
			'</th><th class="px-2.5 py-2 text-left text-muted-foreground">' +
			escapeHtml( STR_TABLE_HEADER_GROUP ) +
			'</th></tr>';
		table.appendChild( thead );

		var tbody = document.createElement( 'tbody' );

		categories.forEach( function ( category ) {
			var row = document.createElement( 'tr' );
			row.className = 'border-b';

			var nameCell = document.createElement( 'td' );
			nameCell.className = 'px-2.5 py-2';
			nameCell.textContent = category.name;
			row.appendChild( nameCell );

			var selectCell = document.createElement( 'td' );
			selectCell.className = 'px-2.5 py-2';
			selectCell.appendChild( buildCategorySelect( category ) );
			row.appendChild( selectCell );

			tbody.appendChild( row );
		} );

		table.appendChild( tbody );
		container.appendChild( table );
	}

	function buildCategorySelect( category ) {
		var select = document.createElement( 'select' );
		// input.tsx-Box-Modell-Klassen, siehe buildMergeSelect() oben.
		select.className =
			'ki-berater-category-select h-8 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm';

		var unassignedOption = document.createElement( 'option' );
		unassignedOption.value = '';
		unassignedOption.textContent = STR_NO_GROUP_LABEL;
		select.appendChild( unassignedOption );

		// Folgeauftrag "'Nicht diagnostizieren' als dritte Vorschlagsart":
		// gleichwertige, feste Option neben den dynamischen Gruppen - direkt
		// nach "(keine Gruppe)", da sie wie diese ein FESTER Sonderfall ist,
		// keine benannte Gruppe wie die folgenden.
		var notDiagnoseOption = document.createElement( 'option' );
		notDiagnoseOption.value = NOT_DIAGNOSE_VALUE;
		notDiagnoseOption.textContent = STR_NOT_DIAGNOSE_OPTION;
		// Folgeauftrag "Tooltips fuer erklaerungsbeduerftige Felder" TEIL B
		// Punkt 7 - title auf der <option> selbst (siehe STR_MOVE_TO_OTHER_GROUP_TOOLTIP
		// oben fuer dieselbe Begruendung, warum hier kein .kb-tooltip-Icon moeglich ist).
		notDiagnoseOption.title = STR_NOT_DIAGNOSE_TOOLTIP;
		select.appendChild( notDiagnoseOption );

		groups.forEach( function ( group, groupIndex ) {
			var option = document.createElement( 'option' );
			option.value = String( groupIndex );
			option.textContent = group.name;
			select.appendChild( option );
		} );

		var newGroupOption = document.createElement( 'option' );
		newGroupOption.value = NEW_GROUP_VALUE;
		newGroupOption.textContent = STR_NEW_GROUP_OPTION_LABEL;
		select.appendChild( newGroupOption );

		var currentAssignment = categoryAssignment[ categoryKey( category.id ) ];
		select.value =
			currentAssignment === null || currentAssignment === undefined ? '' : String( currentAssignment );

		select.addEventListener( 'change', function () {
			handleCategoryAssignmentChange( category.id, select );
		} );

		return select;
	}

	/**
	 * Bei "+ Neue Gruppe...": window.prompt() fuer den Namen, neue Gruppe mit
	 * leerem source_category_ids-Array (bis die Kategorie zugewiesen wird)
	 * und reasoning "manuell erstellt" anlegen, Kategorie dorthin verschieben.
	 * Ein renderAll() danach sorgt dafuer, dass ALLE anderen Dropdowns die
	 * neue Gruppe sofort als Option bekommen.
	 *
	 * Bei "Nicht diagnostizieren" (Folgeauftrag "'Nicht diagnostizieren' als
	 * dritte Vorschlagsart"): KEIN window.prompt() fuer eine Begruendung -
	 * anders als bei einer neuen Gruppe (die einen Namen BRAUCHT, es gibt
	 * sonst nichts anzuzeigen) reicht hier ein generischer Platzhaltertext
	 * (analog zu createGroup()s "manuell erstellt"), das haelt das manuelle
	 * Verschieben genauso reibungslos wie zwischen zwei regulaeren Gruppen.
	 * Verlaesst eine Kategorie den Bucket wieder (jeder andere Dropdown-Wert),
	 * wird ihre Begruendung aus notDiagnoseReasoningByKey entfernt - sonst
	 * bliebe sie als Karteileiche stehen, falls die Kategorie spaeter erneut
	 * dort landet, mit einer inzwischen u. U. nicht mehr treffenden alten
	 * Begruendung.
	 */
	function handleCategoryAssignmentChange( categoryId, selectEl ) {
		var value = selectEl.value;
		var key = categoryKey( categoryId );

		if ( value === NEW_GROUP_VALUE ) {
			var name = window.prompt( STR_NEW_GROUP_NAME_PROMPT );
			if ( ! name || ! name.trim() ) {
				renderCategoryAssignments(); // Abgebrochen - Dropdown zuruecksetzen.
				return;
			}
			var newGroupIndex = createGroup( name.trim() );
			delete notDiagnoseReasoningByKey[ key ];
			categoryAssignment[ key ] = newGroupIndex;
			renderAll();
			return;
		}

		if ( value === NOT_DIAGNOSE_VALUE ) {
			notDiagnoseReasoningByKey[ key ] = notDiagnoseReasoningByKey[ key ] || STR_MANUALLY_MARKED;
			categoryAssignment[ key ] = NOT_DIAGNOSE_VALUE;
			renderAll();
			return;
		}

		delete notDiagnoseReasoningByKey[ key ];
		categoryAssignment[ key ] = value === '' ? null : parseInt( value, 10 );
		renderAll();
	}

	/**
	 * Gruppen ohne zugeordnete Kategorie werden hier herausgefiltert - VOR
	 * dem Request an /categories/confirm, nicht stillschweigend serverseitig.
	 * Zusaetzlich respektiert das die "Diese Gruppe anlegen"-Checkbox.
	 * source_categories traegt id+name (nicht nur IDs), weil die Kern-API
	 * beide fuer subcategory_category_mappings braucht und die Namen nur
	 * hier lokal bekannt sind.
	 */
	function collectConfirmedGroups() {
		return groups
			.map( function ( group, groupIndex ) {
				return { group: group, categoryIds: categoryIdsForGroup( groupIndex ) };
			} )
			.filter( function ( entry ) {
				return entry.categoryIds.length > 0 && entry.group.included;
			} )
			.map( function ( entry ) {
				return {
					name: entry.group.name,
					source_categories: entry.categoryIds.map( function ( categoryId ) {
						var category = categoriesById[ categoryId ];
						return { id: categoryId, name: category ? category.name : categoryId };
					} ),
				};
			} );
	}

	/**
	 * Gegenstueck zu collectConfirmedGroups() fuer DT-61 ("Danach"): gleiche
	 * Filterung (nur nicht-leere, angehakte Gruppen), zusaetzlich aber mit
	 * group.id (echte subcategory_id oder null fuer eine neue Gruppe) - das
	 * braucht POST /categories/aenderungen-speichern, um bestehende Gruppen
	 * wiederzuerkennen statt sie neu anzulegen (siehe
	 * admin/category_analysis.py AendernGroup). Fuer
	 * handleSaveChangesClick()'s Loeschungs-Erkennung zaehlt JEDE bestehende
	 * Gruppe (group.id gesetzt), die hier NICHT mehr auftaucht (leer
	 * geworden oder abgewaehlt), als implizite Loeschung - exakt dieselbe
	 * Filterung wie oben, nur eben ebenfalls auf diese Weise sichtbar.
	 */
	function collectAendernGroups() {
		return groups
			.map( function ( group, groupIndex ) {
				return { group: group, categoryIds: categoryIdsForGroup( groupIndex ) };
			} )
			.filter( function ( entry ) {
				return entry.categoryIds.length > 0 && entry.group.included;
			} )
			.map( function ( entry ) {
				return {
					id: entry.group.id || null,
					name: entry.group.name,
					source_categories: entry.categoryIds.map( function ( categoryId ) {
						var category = categoriesById[ categoryId ];
						return { id: categoryId, name: category ? category.name : categoryId };
					} ),
				};
			} );
	}

	/**
	 * Folgeauftrag "'Nicht diagnostizieren' als dritte Vorschlagsart":
	 * Gegenstueck zu collectConfirmedGroups() - anders als bei Gruppen gibt
	 * es keine "included"-Checkbox und keine Leer-Filterung noetig (jeder
	 * Eintrag in categoryIdsForNotDiagnose() ist per Definition eine
	 * tatsaechlich zugeordnete Kategorie). reasoning kommt aus
	 * notDiagnoseReasoningByKey - leerer String als Fallback, falls sie aus
	 * irgendeinem Grund fehlen sollte (sollte durch handleCategoryAssignmentChange()/
	 * initializeState() nie passieren, hier trotzdem defensiv statt undefined
	 * an die API zu schicken).
	 */
	function collectConfirmedNotDiagnose() {
		return categoryIdsForNotDiagnose().map( function ( categoryId ) {
			var category = categoriesById[ categoryId ];
			return {
				id: categoryId,
				name: category ? category.name : categoryId,
				reasoning: notDiagnoseReasoningByKey[ categoryId ] || '',
			};
		} );
	}

	/**
	 * Extrahiert aus einem sampleProducts-Objekt nur die Eintraege fuer die
	 * uebergebenen Kategorien - fuer "Nur aktualisieren", das /categories/analyze
	 * nur mit den NEUEN Kategorien aufruft, nicht mit dem vollen Bestand.
	 */
	function pickSampleProducts( categoriesSubset, sourceSampleProducts ) {
		var picked = {};
		categoriesSubset.forEach( function ( category ) {
			if ( Object.prototype.hasOwnProperty.call( sourceSampleProducts, category.id ) ) {
				picked[ category.id ] = sourceSampleProducts[ category.id ];
			}
		} );
		return picked;
	}

	/**
	 * Gemeinsame Logik fuer "Analysieren" und "Komplett neu analysieren" -
	 * initializeState() ersetzt groups/categoryAssignment vollstaendig, das
	 * reicht als "Verwerfen" eines evtl. geladenen Stands. button ist der
	 * jeweils geklickte Button (unterschiedlich sichtbar je nach Zustand),
	 * fuer den (sekundaeren) Ladezustand am Button selbst. Die eigentliche,
	 * verlaessliche Rueckmeldung laeuft aber ueber showStatusMessage() - der
	 * Button, der den Aufruf ausgeloest hat, koennte waehrenddessen
	 * theoretisch nicht mehr sichtbar sein (z. B. nach einem Re-Render),
	 * eine Analyse kann zudem bei vollem Kategorienbestand mehrere Minuten
	 * dauern, das muss unabhaengig vom Button erkennbar bleiben.
	 */
	function performFullAnalyze( button ) {
		if ( ! tenantId ) {
			showStatusMessage( STR_NO_TENANT_ID_FOUND, 'error', false );
			return;
		}
		if ( ! categories.length ) {
			showStatusMessage( STR_NO_WOOCOMMERCE_CATEGORIES_FOUND, 'error', false );
			return;
		}

		setButtonLoading( button, true, STR_ANALYZING );
		showStatusMessage( STR_ANALYSIS_RUNNING_LONG, 'info', false );

		analyzeCategories( categories, sampleProducts )
			.then( function ( result ) {
				initializeState( result.suggestions, result.nicht_diagnostizieren );
				// Frische (Komplett-)Analyse: keine echten subcategory_ids mehr
				// lokal bekannt - der naechste Speichern-Klick MUSS deshalb
				// wieder vollstaendig ersetzen (POST /categories/confirm), siehe
				// Modul-Docblock oben.
				isEditingSavedState = false;
				renderAll();
				showStatusMessage( STR_ANALYSIS_COMPLETE, 'success', true );
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_ANALYSIS_FAILED_PREFIX + error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( button, false );
			} );
	}

	function handleAnalyzeClick() {
		performFullAnalyze( document.getElementById( 'ki-berater-analyze-button' ) );
	}

	function handleFullReanalyzeClick() {
		if ( ! window.confirm( STR_CONFIRM_REANALYZE ) ) {
			return;
		}
		performFullAnalyze( document.getElementById( 'ki-berater-reanalyze-button' ) );
	}

	/**
	 * "Nur aktualisieren": frischen Kategorienbestand holen, nur die bisher
	 * unbekannten (nicht in categoryAssignment vorhandenen) IDs an
	 * /categories/analyze schicken, Ergebnis per mergeNewSuggestions() in
	 * den BESTEHENDEN Zustand einsortieren - bestehende Gruppen/Zuordnungen
	 * bleiben unangetastet.
	 */
	function handleUpdateOnlyClick() {
		if ( ! tenantId ) {
			showStatusMessage( STR_NO_TENANT_ID_FOUND, 'error', false );
			return;
		}

		hideStatusMessage();
		var button = document.getElementById( 'ki-berater-update-button' );
		setButtonLoading( button, true, STR_UPDATING );

		fetchFreshCategories()
			.then( function ( fresh ) {
				var newCategories = fresh.categories.filter( function ( category ) {
					return ! Object.prototype.hasOwnProperty.call( categoryAssignment, categoryKey( category.id ) );
				} );

				if ( ! newCategories.length ) {
					showStatusMessage( STR_NO_NEW_CATEGORIES_FOUND, 'info', true );
					return null;
				}

				var newSampleProducts = pickSampleProducts( newCategories, fresh.sampleProducts || {} );

				return analyzeCategories( newCategories, newSampleProducts ).then( function ( result ) {
					// Erst NACH erfolgreicher Analyse in den lokalen Bestand
					// uebernehmen - sonst wuerden die neuen Kategorien bei
					// einem Fehlschlag als "bereits bekannt" gelten, ohne je
					// einer Gruppe zugeordnet worden zu sein (Retry haette
					// dann faelschlich nichts mehr zu tun gefunden).
					newCategories.forEach( function ( category ) {
						categories.push( category );
						categoriesById[ categoryKey( category.id ) ] = category;
						categoryAssignment[ categoryKey( category.id ) ] = null;
						if ( Object.prototype.hasOwnProperty.call( newSampleProducts, category.id ) ) {
							sampleProducts[ category.id ] = newSampleProducts[ category.id ];
						}
					} );

					mergeNewSuggestions( result.suggestions, result.nicht_diagnostizieren );
					renderAll();
					showStatusMessage(
						newCategories.length +
							' ' +
							( newCategories.length === 1
								? STR_NEW_CATEGORIES_ADDED_SINGULAR
								: STR_NEW_CATEGORIES_ADDED_PLURAL ),
						'success',
						true
					);
				} );
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_UPDATE_FAILED_PREFIX + error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( button, false );
			} );
	}

	function handleConfirmClick() {
		if ( ! tenantId ) {
			showStatusMessage( STR_NO_TENANT_ID_FOUND, 'error', false );
			return;
		}

		var confirmedGroups = collectConfirmedGroups();
		var confirmedNotDiagnose = collectConfirmedNotDiagnose();
		// Folgeauftrag "'Nicht diagnostizieren' als dritte Vorschlagsart": ein
		// Tenant darf AUSSCHLIESSLICH "nicht diagnostizieren"-Markierungen
		// speichern, ganz ohne eine einzige Gruppe - der Guard blockt deshalb
		// nur, wenn BEIDES leer ist.
		if ( ! confirmedGroups.length && ! confirmedNotDiagnose.length ) {
			showStatusMessage( STR_NO_GROUPS_OR_NOT_DIAGNOSE, 'error', false );
			return;
		}

		hideStatusMessage();
		var button = document.getElementById( 'ki-berater-confirm-button' );
		setButtonLoading( button, true, STR_SAVING );

		confirmGroups( confirmedGroups, confirmedNotDiagnose )
			.then( function ( result ) {
				var names = result.created
					.map( function ( item ) {
						return item.name;
					} )
					.join( ', ' );
				var excludedSuffix = result.excluded_count
					? ', ' +
						result.excluded_count +
						' ' +
						( result.excluded_count === 1 ? STR_CATEGORY_LABEL_SINGULAR : STR_CATEGORY_LABEL_PLURAL ) +
						STR_EXCLUDED_MARKED_SUFFIX
					: '';

				// Lokalen Zustand NICHT einfach stehen lassen (der koennte noch
				// leere Gruppen o.ae. zeigen) - stattdessen den Server erneut
				// fragen (dieselbe Funktion wie beim Seitenaufruf) und damit
				// ersetzen, der kennt den tatsaechlich gespeicherten, bereinigten
				// Stand.
				return fetchState()
					.then( function ( stateResult ) {
						initializeState( stateResult.suggestions, stateResult.nicht_diagnostizieren );
						// Ab jetzt existiert ein gespeicherter Stand mit echten
						// subcategory_ids - der naechste Speichern-Klick soll
						// deshalb nicht mehr vollstaendig ersetzen, sondern
						// vergleichend speichern (handleSaveChangesClick()).
						isEditingSavedState = true;
						renderAll();
						setAnalyzeButtonVisible( false );
						setReanalyzeButtonsVisible( true );
						showStatusMessage(
							result.created.length +
								' ' +
								( result.created.length === 1
									? STR_SUBCATEGORY_LABEL_SINGULAR
									: STR_SUBCATEGORY_LABEL_PLURAL ) +
								STR_SAVED_COLON_SUFFIX +
								names +
								excludedSuffix,
							'success',
							true
						);
					} )
					.catch( function ( error ) {
						showStatusMessage(
							result.created.length +
								' ' +
								( result.created.length === 1
									? STR_SUBCATEGORY_LABEL_SINGULAR
									: STR_SUBCATEGORY_LABEL_PLURAL ) +
								STR_SAVED_BUT_DISPLAY_UPDATE_FAILED_SUFFIX +
								error.message,
							'error',
							false
						);
					} );
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_SAVE_FAILED_PREFIX + error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( button, false );
			} );
	}

	/**
	 * DT-61 ("Danach"): vergleichendes Speichern fuer einen bereits
	 * gespeicherten, gerade bearbeiteten Stand (isEditingSavedState true) -
	 * Gegenstueck zu handleConfirmClick() oben, ruft POST
	 * /categories/aenderungen-speichern statt /categories/confirm auf und
	 * erhaelt dadurch subcategory_id/Kausalketten fuer jede unveraenderte/
	 * umbenannte/verschobene Gruppe.
	 *
	 * Ermittelt VOR dem eigentlichen Request lokal, welche bestehenden
	 * Gruppen (group.id gesetzt) im zu sendenden groups-Array fehlen wuerden
	 * (leer geworden durch "In andere Gruppe zusammenfuehren" oder per
	 * Checkbox abgewaehlt) - genau das waeren implizite Loeschungen, die die
	 * Kern-API ohne bestaetigte_loeschungen mit 422 ablehnt (Freigabe-
	 * Bedingung 2, siehe admin/category_analysis.py). Gibt es solche, zeigt
	 * ein window.confirm() mit den betroffenen Namen (analog zum
	 * bestehenden STR_CONFIRM_REANALYZE-Hinweis bei "Komplett neu
	 * analysieren") - erst nach Bestaetigung werden ihre IDs mitgeschickt,
	 * bei Abbruch wird gar nicht erst gespeichert.
	 */
	function handleSaveChangesClick() {
		if ( ! tenantId ) {
			showStatusMessage( STR_NO_TENANT_ID_FOUND, 'error', false );
			return;
		}

		var aendernGroupsPayload = collectAendernGroups();
		var confirmedNotDiagnose = collectConfirmedNotDiagnose();
		if ( ! aendernGroupsPayload.length && ! confirmedNotDiagnose.length ) {
			showStatusMessage( STR_NO_GROUPS_OR_NOT_DIAGNOSE, 'error', false );
			return;
		}

		var submittedIds = {};
		aendernGroupsPayload.forEach( function ( group ) {
			if ( group.id ) {
				submittedIds[ group.id ] = true;
			}
		} );
		var toDelete = groups.filter( function ( group ) {
			return group.id && ! submittedIds[ group.id ];
		} );

		var bestaetigteLoeschungen = [];
		if ( toDelete.length ) {
			var namesToDelete = toDelete
				.map( function ( group ) {
					return group.name;
				} )
				.join( ', ' );
			if ( ! window.confirm( STR_CONFIRM_DELETE_GROUPS_PREFIX + namesToDelete + STR_CONFIRM_DELETE_GROUPS_SUFFIX ) ) {
				return;
			}
			bestaetigteLoeschungen = toDelete.map( function ( group ) {
				return group.id;
			} );
		}

		hideStatusMessage();
		var button = document.getElementById( 'ki-berater-confirm-button' );
		setButtonLoading( button, true, STR_SAVING );

		aendernGroups( aendernGroupsPayload, confirmedNotDiagnose, bestaetigteLoeschungen )
			.then( function ( result ) {
				var names = result.gruppen
					.map( function ( item ) {
						return item.name;
					} )
					.join( ', ' );
				var excludedSuffix = result.excluded_count
					? ', ' +
						result.excluded_count +
						' ' +
						( result.excluded_count === 1 ? STR_CATEGORY_LABEL_SINGULAR : STR_CATEGORY_LABEL_PLURAL ) +
						STR_EXCLUDED_MARKED_SUFFIX
					: '';
				var deletedSuffix = result.geloescht.length
					? ', ' +
						result.geloescht.length +
						' ' +
						( result.geloescht.length === 1 ? STR_GROUP_LABEL_SINGULAR : STR_GROUP_LABEL_PLURAL ) +
						STR_GROUPS_DELETED_SUFFIX
					: '';

				// Gleiches Prinzip wie handleConfirmClick() oben: lokalen
				// Zustand nicht einfach stehen lassen, sondern per fetchState()
				// durch den tatsaechlich gespeicherten, bereinigten Stand
				// ersetzen.
				return fetchState()
					.then( function ( stateResult ) {
						initializeState( stateResult.suggestions, stateResult.nicht_diagnostizieren );
						isEditingSavedState = true;
						renderAll();
						setAnalyzeButtonVisible( false );
						setReanalyzeButtonsVisible( true );
						showStatusMessage(
							result.gruppen.length +
								' ' +
								( result.gruppen.length === 1
									? STR_SUBCATEGORY_LABEL_SINGULAR
									: STR_SUBCATEGORY_LABEL_PLURAL ) +
								STR_SAVED_COLON_SUFFIX +
								names +
								excludedSuffix +
								deletedSuffix,
							'success',
							true
						);
					} )
					.catch( function ( error ) {
						showStatusMessage(
							result.gruppen.length +
								' ' +
								( result.gruppen.length === 1
									? STR_SUBCATEGORY_LABEL_SINGULAR
									: STR_SUBCATEGORY_LABEL_PLURAL ) +
								STR_SAVED_BUT_DISPLAY_UPDATE_FAILED_SUFFIX +
								error.message,
							'error',
							false
						);
					} );
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_AENDERN_FAILED_PREFIX + error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( button, false );
			} );
	}

	/**
	 * DT-61 ("Danach"): einziger an #ki-berater-confirm-button gebundener
	 * Click-Handler - entscheidet nach isEditingSavedState, welcher der
	 * beiden obigen Speichern-Wege tatsaechlich laeuft (siehe Modul-
	 * Docblock oben).
	 */
	function handleSaveButtonClick() {
		if ( isEditingSavedState ) {
			handleSaveChangesClick();
		} else {
			handleConfirmClick();
		}
	}

	/**
	 * Beim Laden zuerst GET /categories/state - gibt es dort Ergebnisse,
	 * direkt damit befuellen (KEIN automatischer /categories/analyze-Aufruf)
	 * und sofort rendern, kein vorgeschalteter Auswahl-Modus mehr. Ohne
	 * gespeicherten Stand bleibt einfach der normale "Analysieren"-Button
	 * aktiv (Default in PHP). Der Ladezustand haengt am "Analysieren"-Button,
	 * da es dafuer noch keinen eigenen sichtbaren Button gibt, solange
	 * unklar ist, ob ein Stand existiert.
	 */
	function loadSavedState() {
		if ( ! tenantId ) {
			return;
		}

		hideApiSecretHint();

		var button = document.getElementById( 'ki-berater-analyze-button' );
		setButtonLoading( button, true, STR_LOADING_SAVED_STATE );

		fetchState()
			.then( function ( result ) {
				// Folgeauftrag "'Nicht diagnostizieren' als dritte
				// Vorschlagsart": ein Tenant kann AUSSCHLIESSLICH "nicht
				// diagnostizieren"-Markierungen bestaetigt haben, ganz ohne
				// eine einzige Gruppe - suggestions.length allein reicht
				// deshalb nicht mehr als "gibt es ueberhaupt einen
				// gespeicherten Stand"-Kriterium.
				if ( ! result.suggestions.length && ! result.nicht_diagnostizieren.length ) {
					return;
				}

				initializeState( result.suggestions, result.nicht_diagnostizieren );
				// Ein gespeicherter Stand wird hier bearbeitet, nicht frisch
				// analysiert - der Speichern-Button soll deshalb vergleichend
				// speichern (handleSaveChangesClick()), siehe Modul-Docblock oben.
				isEditingSavedState = true;
				renderAll();
				setAnalyzeButtonVisible( false );
				setReanalyzeButtonsVisible( true );
			} )
			.catch( function ( error ) {
				// Folgeauftrag "401 bei GET /tenants/me auf Kategorien-Analyse/
				// Kausalketten uebertragen" - siehe category-analysis-page.php
				// Docblock/js/settings.js loadState() fuer dieselbe Begruendung:
				// ein Mandant ohne lokal gespeichertes Secret bekommt hier den
				// ERWARTETEN Ausgangszustand (401), kein echtes Problem - zeigt
				// deshalb den freundlichen Hinweis statt einer rohen
				// Fehlermeldung. Ein 401 TROTZ gespeichertem Secret (apiSecret
				// nicht leer) bleibt dagegen ein echtes Problem.
				if ( 401 === error.status && ! apiSecret ) {
					showApiSecretHint();
					return;
				}
				showStatusMessage( STR_LOAD_SAVED_STATE_FAILED_PREFIX + error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( button, false );
			} );
	}

	// Nur im Browser registrieren - unter Node (siehe module.exports unten,
	// fuer dtpm-ai-sale-assistant-woocommerce/tests/category-analysis.test.js) gibt es kein
	// "document", das Skript soll dort aber trotzdem ladbar bleiben.
	if ( typeof document !== 'undefined' ) {
		document.addEventListener( 'DOMContentLoaded', function () {
			var analyzeButton = document.getElementById( 'ki-berater-analyze-button' );
			var confirmButton = document.getElementById( 'ki-berater-confirm-button' );
			var reanalyzeButton = document.getElementById( 'ki-berater-reanalyze-button' );
			var updateButton = document.getElementById( 'ki-berater-update-button' );

			if ( analyzeButton ) {
				analyzeButton.addEventListener( 'click', handleAnalyzeClick );
			}
			if ( confirmButton ) {
				confirmButton.addEventListener( 'click', handleSaveButtonClick );
			}
			if ( reanalyzeButton ) {
				reanalyzeButton.addEventListener( 'click', handleFullReanalyzeClick );
			}
			if ( updateButton ) {
				updateButton.addEventListener( 'click', handleUpdateOnlyClick );
			}

			loadSavedState();
		} );
	}

	// Fuer Tests (Node, kein Browser/Build-Step) - reine Funktionen ohne
	// DOM-Zugriff, siehe dtpm-ai-sale-assistant-woocommerce/tests/category-analysis.test.js.
	if ( typeof module !== 'undefined' && module.exports ) {
		module.exports = {
			categoryKey: categoryKey,
			computeCategoryAssignment: computeCategoryAssignment,
			computeNotDiagnoseReasoning: computeNotDiagnoseReasoning,
		};
	}
} )();
