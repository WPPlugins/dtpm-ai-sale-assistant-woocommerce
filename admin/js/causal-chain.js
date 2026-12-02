/**
 * Kausalketten (eines von drei getrennten Ausgabeobjekten - NUR die fuzzy
 * Kausalkette/Gewichtung, nicht die harten
 * Kompatibilitaetsregeln oder Komplementaerprodukt-Beziehungen). Analog zu
 * js/category-analysis.js aufgebaut (gleiche Status-Message-Funktionen,
 * gleicher Ladezustands-Stil per setButtonLoading() - bewusst dupliziert,
 * nicht importiert, kein Build-Step im Plugin), aber bewusst OHNE dessen
 * komplexe Bearbeitungslogik (kein Zusammenfuehren, keine Dropdown-
 * Zuordnung): die
 * Haendler-Rolle hier Plausibilisierung, keine Fachbearbeitung - einfaches
 * Anpassen von Formulierungen reicht.
 *
 * Ablauf: Subkategorie waehlen (Dropdown, GET /subcategories - derselbe
 * Endpunkt wie im Diagnose-Wizard) -> GET /causal-chains/state. Gibt es
 * schon eine gespeicherte Version, wird sie direkt angezeigt (Version +
 * Zeitstempel). Sonst (oder nach "Neu entwerfen") erscheint VOR dem
 * eigentlichen Entwurf ein Zwischenschritt: externe Kategorien der
 * Subkategorie ermitteln (GET /subcategories/{id}/external-categories),
 * dafuer per WP-AJAX Beispielprodukt-KANDIDATEN holen (WooCommerce-Zugriff
 * bleibt Sache von WordPress, nicht der Kern-API - Kapselungsregel; die
 * Verteilung ueber die Kategorien passiert bereits serverseitig, siehe
 * admin/causal-chain-page.php), als editierbare Checkbox-Liste anzeigen
 * (loadCandidates()/renderCandidates()) - erst wenn der Haendler die
 * Auswahl bestaetigt ("Entwurf erstellen", vorher deaktiviert), geht
 * POST /causal-chains/draft NUR mit den angehakten Produkten raus
 * (performDraft()/collectCheckedCandidates()), mit einer sichtbaren
 * Bestaetigung, wie viele der Kandidaten tatsaechlich mitgeschickt werden.
 * "Weitere Produkte suchen" (handleSearchInput(), debounced 400ms) durchsucht
 * per WP-AJAX den kompletten Produktkatalog und haengt Treffer per Klick an
 * dieselbe Kandidaten-Liste an (appendCandidateRow(), dedupliziert ueber
 * vaterprodukt_id). "Speichern" ruft POST /causal-chains/confirm mit dem
 * (ggf. editierten) Stand auf - quellen kommt dabei UNVERAENDERT aus dem
 * geladenen/entworfenen Zustand (currentQuellen, siehe renderState()/
 * renderDraft()), das Feld in causal-chain-page.php ist reiner Anzeigetext,
 * kein Eingabefeld. Nach dem Speichern wird der State neu geladen, damit die
 * neue Versionsnummer sichtbar wird.
 *
 * Kurzfassung statt Fliesstext: renderStages() zeigt/
 * bearbeitet pro Stufen-Karte NUR NOCH kurzfassung direkt im UI (mit
 * verstaendlicher Ueberschrift statt des internen Stufennamens, siehe
 * STAGE_HEADINGS) - die volle fachliche beschreibung bleibt UNVERAENDERT im
 * Hintergrund (currentStages) und wird beim Speichern unangetastet
 * mitgeschickt (collectEditedKausalkette()), damit core/tracking/agent.py
 * weiterhin den vollen Kontext hat. Bewusst KEIN Zwang zur Konsistenz
 * zwischen beiden - der Haendler bestaetigt nur die Kurzfassung.
 *
 * Preistoleranz pro Subkategorie: zwei Zahlenfelder (unten/oben in %),
 * vorbefuellt aus GET /causal-chains/state (Default -30/10, siehe
 * admin/causal_chains.py) - werden zusammen mit der Kausalkette ueber
 * denselben "Speichern"-Button an POST /causal-chains/confirm geschickt.
 */
( function () {
	'use strict';

	var config = ( typeof window !== 'undefined' && window.kiBeraterCausalChainConfig ) || {};
	var apiUrl = config.apiUrl || 'https://api.dt-pm.eu';
	var tenantId = config.tenantId || '';
	// X-Tenant-Secret: NUR fuer die drei tenant_id-
	// tragenden Kern-API-Aufrufe dieser Datei noetig (fetchSubcategories(),
	// fetchCausalChainOverview(), fetchNegativeFeedback()) - alle uebrigen
	// Aufrufe hier nehmen subcategory_id statt tenant_id entgegen und
	// bleiben unveraendert (siehe admin/causal_chains.py/subcategories.py).
	var apiSecret = config.apiSecret || '';
	// Shop-Sprache fuer admin-seitige Claude-Aufrufe, Herkunft siehe
	// admin/causal-chain-page.php (get_bloginfo('language')).
	var sprache = config.sprache || '';
	var ajaxUrl = config.ajaxUrl || '';
	var ajaxFetchSampleProductsAction =
		config.fetchSampleProductsAction || 'ki_berater_fetch_causal_chain_sample_products';
	var ajaxFetchSampleProductsNonce = config.fetchSampleProductsNonce || '';
	var ajaxSearchProductsAction = config.searchProductsAction || 'ki_berater_search_causal_chain_products';
	var ajaxSearchProductsNonce = config.searchProductsNonce || '';

	// ALLE sichtbaren Text-Literale kommen aus admin/causal-chain-page.php
	// (dort __()-gewrappt) - siehe frontend/js/chat-widget.js fuer dieselbe
	// Begruendung/dasselbe Muster. Reine Notfall-Fallbacks unten.
	var strings = config.strings || {};
	var STR_SUBCATEGORIES_LOAD_FAILED = strings.subcategoriesLoadFailed || 'Subcategories could not be loaded (HTTP ';
	var STR_RELATED_CATEGORIES_LOAD_FAILED =
		strings.relatedCategoriesLoadFailed || 'Related categories could not be loaded (HTTP ';
	var STR_CAUSAL_CHAIN_STATE_LOAD_FAILED =
		strings.causalChainStateLoadFailed || 'Causal chain status could not be loaded (HTTP ';
	var STR_COVERAGE_CHECK_LOAD_FAILED =
		strings.coverageCheckLoadFailed || 'Coverage check could not be loaded (HTTP ';
	var STR_CUSTOMER_FEEDBACK_LOAD_FAILED =
		strings.customerFeedbackLoadFailed || 'Customer feedback could not be loaded (HTTP ';
	var STR_DRAFT_FAILED = strings.draftFailed || 'Draft failed (HTTP ';
	// DT-297: Kern-API ab v1.7.7 antwortet mit 502, wenn auch der zweite
	// Versuch keinen vollstaendigen KI-Entwurf geliefert hat.
	var STR_DRAFT_INCOMPLETE = strings.draftIncomplete || 'The AI draft was incomplete. Please request the draft again.';
	var STR_QUESTION_GENERATION_FAILED = strings.questionGenerationFailed || 'Question generation failed (HTTP ';
	var STR_SAVE_FAILED = strings.saveFailed || 'Saving failed (HTTP ';
	var STR_SAMPLE_PRODUCTS_LOAD_FAILED =
		strings.sampleProductsLoadFailed || 'Example products could not be loaded (HTTP ';
	var STR_SAMPLE_PRODUCTS_LOAD_FAILED_GENERIC =
		strings.sampleProductsLoadFailedGeneric || 'Example products could not be loaded.';
	var STR_PRODUCT_SEARCH_FAILED = strings.productSearchFailed || 'Product search failed (HTTP ';
	var STR_PRODUCT_SEARCH_FAILED_GENERIC = strings.productSearchFailedGeneric || 'Product search failed.';
	var STR_PRODUCT_SEARCH_FAILED_PREFIX = strings.productSearchFailedPrefix || 'Product search failed: ';
	var STR_PLEASE_SELECT = strings.pleaseSelect || 'Please select...';
	var STR_WITHOUT_SUBCATEGORY = strings.withoutSubcategory || 'Without subcategory';
	var STR_NEGATIVE_RATING_SINGULAR = strings.negativeRatingSingular || 'negative rating';
	var STR_NEGATIVE_RATING_PLURAL = strings.negativeRatingPlural || 'negative ratings';
	var STR_NO_SHORT_SUMMARY_YET =
		strings.noShortSummaryYet ||
		'No short summary yet - "Redraft" creates one automatically, or enter it here directly.';
	var STR_STAGE_HEADING_INTRINSIC = strings.stageHeadingIntrinsic || 'What determines the basic character?';
	var STR_STAGE_HEADING_MODIFIERS =
		strings.stageHeadingModifiers || 'What additionally influences the outcome?';
	var STR_STAGE_HEADING_PROCESSING = strings.stageHeadingProcessing || 'How does it all work together?';
	var STR_STAGE_HEADING_RESULT =
		strings.stageHeadingResult || 'What do we ultimately recommend to the customer?';
	var STR_VERSION_INFO_PREFIX = strings.versionInfoPrefix || 'Version ';
	var STR_VERSION_INFO_MIDDLE = strings.versionInfoMiddle || ', last updated on ';
	// date.toLocaleString('de-DE') bleibt BEWUSST unveraendert (Zeitformat,
	// keine uebersetzbare Text-Zeichenkette) - gleiche Abgrenzung wie beim
	// Euro-Suffix in frontend/js/chat-widget.js.
	var STR_UNKNOWN_TIME = strings.unknownTime || 'an unknown time';
	var STR_NEW_DRAFT_NOT_SAVED = strings.newDraftNotSaved || 'New draft - not saved yet.';
	var STR_NO_MATCHES = strings.noMatches || 'No matches.';
	var STR_SEARCHING = strings.searching || 'Searching...';
	var STR_LOADING_SAVED_STATE = strings.loadingSavedState || 'Loading saved status...';
	var STR_STATE_LOAD_FAILED_PREFIX = strings.stateLoadFailedPrefix || 'Status could not be loaded: ';
	var STR_LOADING_SAMPLE_PRODUCTS = strings.loadingSampleProducts || 'Loading example products...';
	var STR_NO_WOOCOMMERCE_CATEGORIES_ASSIGNED =
		strings.noWooCommerceCategoriesAssigned ||
		'No WooCommerce categories assigned to this subcategory - please check the Category Analysis first.';
	var STR_NO_SAMPLE_PRODUCTS_FOUND =
		strings.noSampleProductsFound || 'No example products found in the assigned WooCommerce categories.';
	var STR_SAMPLE_PRODUCTS_LOAD_FAILED_PREFIX =
		strings.sampleProductsLoadFailedPrefix || 'Example products could not be loaded: ';
	var STR_PLEASE_SELECT_AT_LEAST_ONE_SAMPLE_PRODUCT =
		strings.pleaseSelectAtLeastOneSampleProduct || 'Please select at least one example product.';
	var STR_DRAFTING = strings.drafting || 'Drafting...';
	var STR_DRAFTING_WITH_PREFIX = strings.draftingWithPrefix || 'Creating draft with ';
	var STR_DRAFTING_WITH_MIDDLE = strings.draftingWithMiddle || ' of ';
	var STR_DRAFTING_WITH_SUFFIX = strings.draftingWithSuffix || ' selected products...';
	var STR_DRAFT_FAILED_PREFIX = strings.draftFailedPrefix || 'Draft failed: ';
	var STR_CONFIRM_REDRAFT =
		strings.confirmRedraft || 'Really redraft? Unsaved changes to the current view will be lost.';
	var STR_NO_CAUSAL_CHAIN_TO_SAVE = strings.noCausalChainToSave || 'No causal chain available to save.';
	var STR_SAVING = strings.saving || 'Saving...';
	var STR_CAUSAL_CHAIN_SAVED_PREFIX = strings.causalChainSavedPrefix || 'Causal chain saved (version ';
	var STR_SAVE_FAILED_PREFIX = strings.saveFailedPrefix || 'Saving failed: ';
	var STR_GENERATING = strings.generating || 'Generating...';
	var STR_QUESTION_GENERATION_FAILED_PREFIX =
		strings.questionGenerationFailedPrefix || 'Question generation failed: ';
	var STR_OVERVIEW_LOAD_FAILED = strings.overviewLoadFailed || 'Overview could not be loaded (HTTP ';
	// Der Button ersetzt IMMER die bisherigen Fragen, nicht nur beim
	// allerersten Mal - siehe admin/causal-chain-page.php fuer denselben
	// Hinweis auf PHP-Seite.
	var STR_SAMPLE_QUESTIONS_GENERATED_SUFFIX =
		strings.sampleQuestionsGeneratedSuffix ||
		' example question(s) generated - the suggestions above have been updated.';
	var STR_NO_SAMPLE_QUESTIONS_YET = strings.noSampleQuestionsYet || 'No example questions saved yet.';
	var STR_COVERAGE_GAP_EXAMPLES_PREFIX = strings.coverageGapExamplesPrefix || ' (examples: ';
	var STR_COVERAGE_GAP_EXAMPLES_SUFFIX = strings.coverageGapExamplesSuffix || ')';
	var STR_PRODUCT_ALREADY_IN_LIST_SUFFIX = strings.productAlreadyInListSuffix || '" is already in the list.';

	// Aktuell gewaehlte Subkategorie - steuert, worauf sich Entwurf/Speichern
	// beziehen. Reine UI-Zustandsvariable, kein Gruppen-/Zuordnungsmodell wie
	// in category-analysis.js noetig.
	var selectedSubcategoryId = '';

	// subcategory_id -> name (siehe loadSubcategories()) - GET /agent/feedback/negative
	// (admin/agent.py) liefert Feedback-Gruppen NUR mit subcategory_id, ohne
	// Namen (siehe dortiges NegativeFeedbackGroup) - renderNegativeFeedback()
	// loest den Anzeigenamen ueber diese bereits geladene Zuordnung auf,
	// statt einen zweiten, redundanten Endpunkt-Aufruf zu brauchen.
	var subcategoryNameById = {};

	// Stapel-Entwurf (30.11.2026): zwischengespeicherte Entwuerfe je
	// Subkategorie (GET /causal-chains/entwuerfe), die zuletzt geladene
	// Uebersicht und der Abfrage-Takt, solange ein Stapel laeuft.
	// stapelVerfuegbar bleibt false, wenn die Kern-API die Endpunkte noch
	// nicht kennt (aeltere Fassung als v1.9.0) - dann bleibt alles wie bisher.
	var currentEntwuerfe = {};
	var lastOverviewItems = [];
	var stapelVerfuegbar = false;
	var stapelPollTimer = null;
	var aktuellerEntwurfAusStapel = false;
	var STAPEL_POLL_INTERVAL_MS = 10000;
	var STAPEL_MAX_PRODUKTE = 60;

	// Zuletzt
	// fuer die AKTUELL gewaehlte Subkategorie geladene Abdeckungs-Luecken
	// (siehe renderCoverageHint()) - performDraft() schickt sie automatisch
	// an POST /causal-chains/draft mit, sobald "Neu entwerfen" durchlaufen
	// wurde. Wird bei jedem Subkategorie-Wechsel zurueckgesetzt (siehe
	// handleSubcategoryChange()), damit keine Luecken einer ANDEREN
	// Subkategorie versehentlich mitgeschickt werden.
	var currentCoverageLuecken = [];

	// Dieselbe Kandidaten-Auswahl, die performDraft() zuletzt an
	// POST /causal-chains/draft geschickt hat - handleSaveButtonClick()
	// schickt sie beim "Speichern" ZUSAETZLICH an POST /causal-chains/confirm
	// mit (siehe dort), damit admin/causal_chains.py sofort nach dem
	// Bestaetigen serverseitig pruefen kann, ob bekannte Abdeckungs-Luecken
	// tatsaechlich geschlossen wurden - OHNE dass hier im Frontend etwas
	// Zusaetzliches noetig ist. Bleibt leer, falls "Speichern" OHNE
	// vorherigen Entwurfs-/Neuentwurfs-Durchlauf dieser Sitzung geklickt
	// wurde (z. B. reine Kurzfassungs-Korrektur an einer bereits
	// bestaetigten Kette) - der Server ueberspringt die Pruefung dann
	// mangels Grundlage. Wird bei jedem Subkategorie-Wechsel
	// zurueckgesetzt, gleiches Prinzip wie currentCoverageLuecken oben.
	var currentDraftSampleProducts = [];

	// SKU -> true fuer bereits per syncCoverageGapCandidates()
	// versuchte Luecken-SKUs (Erfolg oder Fehlschlag) - verhindert wiederholte
	// AJAX-Sucheanfragen fuer denselben SKU bei mehrfachen Aufrufen. Wird bei
	// jedem Subkategorie-Wechsel zurueckgesetzt, gleiches Prinzip wie
	// currentCoverageLuecken oben.
	var coverageGapSkusAttempted = {};

	// Bereits per SKU aufgeloeste
	// Produkte aus den aktuell gemeldeten Abdeckungs-Luecken (siehe
	// syncCoverageGapCandidates()/renderCoverageGapCandidates()) - UNABHAENGIG
	// davon, ob die eigentliche Produktkandidaten-Liste (currentCandidates
	// oben) gerade sichtbar ist. Zwei Verwendungen: (1) speist den eigenen,
	// immer sichtbaren Anzeigebereich (#ki-berater-causal-chain-coverage-gap-candidates),
	// (2) wird beim naechsten renderCandidates()-Aufruf (z. B. durch "Neu
	// entwerfen") in die dann sichtbar werdende echte Kandidaten-Liste
	// uebernommen, damit nichts doppelt nachgeschlagen werden muss. Wird bei
	// jedem Subkategorie-Wechsel zurueckgesetzt, gleiches Prinzip wie
	// currentCoverageLuecken oben.
	var coverageGapResolvedCandidates = [];

	// Zuletzt geladene Kandidaten (siehe loadCandidates()) - vollstaendige
	// ShopProductIn-Objekte PLUS category_name (nur fuer die Anzeige, siehe
	// appendCandidateRow()). Index in diesem Array wird als data-Attribut an
	// der jeweiligen Checkbox mitgefuehrt, damit collectCheckedCandidates()
	// beim Klick auf "Entwurf erstellen" die vollstaendigen Objekte der
	// angehakten Kandidaten wiederfindet, ohne sie aus dem DOM
	// rekonstruieren zu muessen. Waechst auch durch "Weitere Produkte
	// suchen" (handleSearchResultClick()), nicht nur durch loadCandidates().
	var currentCandidates = [];

	// quellen-Wert des aktuell angezeigten Standes (geladen oder frisch
	// entworfen) - REIN informativ im UI (siehe causal-chain-page.php,
	// #ki-berater-causal-chain-quellen-display), kein Eingabefeld mehr.
	// handleSaveButtonClick() schickt genau diesen Wert mit, nicht
	// irgendeinen aus einem Formularfeld ausgelesenen.
	var currentQuellen = '';

	var STATUS_MESSAGE_AUTO_DISMISS_MS = 5000;
	var statusMessageTimer = null;

	var SEARCH_DEBOUNCE_MS = 400;
	var SEARCH_MIN_LENGTH = 3;
	var searchDebounceTimer = null;

	/**
	 * Identisches Muster wie showStatusMessage() in js/category-analysis.js:
	 * Fehler bleiben stehen (autoDismiss=false), bis die naechste Aktion sie
	 * ueberschreibt, Erfolg/Info verschwinden nach ein paar Sekunden von
	 * selbst.
	 */
	function showStatusMessage( message, type, autoDismiss ) {
		var el = document.getElementById( 'ki-berater-causal-chain-status-message' );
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
		var el = document.getElementById( 'ki-berater-causal-chain-status-message' );
		if ( el ) {
			el.style.display = 'none';
		}
		if ( statusMessageTimer ) {
			window.clearTimeout( statusMessageTimer );
			statusMessageTimer = null;
		}
	}

	/**
	 * Hinweis bei 401 von GET /tenants/me - siehe causal-chain-page.php
	 * Docblock, identisches Muster wie js/category-analysis.js (dortige
	 * Begruendung, warum GETRENNT von showStatusMessage()/hideStatusMessage()
	 * statt HTML in die generische Statuszeile einzufuegen).
	 */
	function showApiSecretHint() {
		hideStatusMessage();
		var el = document.getElementById( 'ki-berater-causal-chain-api-secret-hint' );
		if ( el ) {
			el.style.display = 'block';
		}
	}

	function hideApiSecretHint() {
		var el = document.getElementById( 'ki-berater-causal-chain-api-secret-hint' );
		if ( el ) {
			el.style.display = 'none';
		}
	}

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

	function updateQuellenDisplay() {
		var el = document.getElementById( 'ki-berater-causal-chain-quellen-display' );
		if ( el ) {
			el.textContent = currentQuellen;
		}
	}

	/**
	 * Entwurfs-Hinweis (siehe causal-chain-page.php): sichtbar NUR
	 * zwischen einem frischen renderDraft()-Aufruf und dem naechsten
	 * renderState()-Aufruf (egal ob initial geladen oder nach einem
	 * erfolgreichen "Speichern").
	 */
	function showDraftHint() {
		var hint = document.getElementById( 'ki-berater-causal-chain-draft-hint' );
		if ( hint ) {
			hint.style.display = 'block';
		}
	}

	function hideDraftHint() {
		var hint = document.getElementById( 'ki-berater-causal-chain-draft-hint' );
		if ( hint ) {
			hint.style.display = 'none';
		}
	}

	/**
	 * Navigations-Hinweis (siehe causal-chain-page.php - VEREINFACHT: die
	 * eigentliche "veraltet"-Erklaerung liefert der dauerhafte Hinweisblock
	 * auf der Produktabdeckung-Seite selbst, hier bleibt nur die
	 * Direkt-Navigation). Sichtbar NUR direkt nach einem erfolgreichen
	 * "Speichern" - wird beim naechsten Subkategorie-Wechsel oder neuen
	 * Entwurfs-Versuch wieder ausgeblendet (der Hinweis bezieht sich auf
	 * EINEN konkreten, bereits abgeschlossenen Speichervorgang, nicht auf
	 * den allgemeinen Bearbeitungszustand).
	 */
	function showReprocessHint() {
		var hint = document.getElementById( 'ki-berater-causal-chain-reprocess-hint' );
		if ( hint ) {
			hint.style.display = 'block';
		}
	}

	function hideReprocessHint() {
		var hint = document.getElementById( 'ki-berater-causal-chain-reprocess-hint' );
		if ( hint ) {
			hint.style.display = 'none';
		}
	}

	function fetchSubcategories() {
		return fetch( apiUrl + '/subcategories?tenant_id=' + encodeURIComponent( tenantId ), {
			headers: { 'X-Tenant-Secret': apiSecret },
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				// status am Error-Objekt angehaengt (nicht nur im Meldungstext) -
				// gleiches Muster wie fetchTenantMe() in js/settings.js, damit
				// loadSubcategories() unten einen 401 OHNE lokal gespeichertes
				// Secret (Bootstrapping-Fall) von jedem anderen Fehlschlag
				// unterscheiden kann, ohne den Meldungstext zu parsen.
				var error = new Error( STR_SUBCATEGORIES_LOAD_FAILED + response.status + ').' );
				error.status = response.status;
				throw error;
			}
			return response.json();
		} );
	}

	// GET /subcategories/{id}/external-categories nimmt tenant_id
	// entgegen, braucht deshalb X-Tenant-Secret (gleiches Muster wie
	// fetchSubcategories() oben).
	function fetchExternalCategories( subcategoryId ) {
		return fetch(
			apiUrl + '/subcategories/' + encodeURIComponent( subcategoryId ) + '/external-categories?tenant_id=' + encodeURIComponent( tenantId ),
			{ headers: { 'X-Tenant-Secret': apiSecret } }
		).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error(
					STR_RELATED_CATEGORIES_LOAD_FAILED + response.status + ').'
				);
			}
			return response.json();
		} );
	}

	/**
	 * Sammelendpunkt (siehe admin/causal_chains.py, GET /causal-chains/overview)
	 * fuer die "Noch offen"-Uebersicht (loadOpenOverview() unten) - EIN Aufruf
	 * statt N einzelner GET /causal-chains/state, ein Eintrag je Subkategorie
	 * des Mandanten mit version=null fuer noch nicht bestaetigte.
	 */
	function fetchCausalChainOverview() {
		return fetch( apiUrl + '/causal-chains/overview?tenant_id=' + encodeURIComponent( tenantId ), {
			headers: { 'X-Tenant-Secret': apiSecret },
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_OVERVIEW_LOAD_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * Der Endpunkt verlangt tenant_id + X-Tenant-Secret (siehe
	 * admin/causal_chains.py) - sonst koennte JEDER mit einer bekannten/
	 * erratenen subcategory_id die Kausalkette eines BELIEBIGEN Mandanten
	 * auslesen, kein Unterschied zu fetchCausalChainOverview() oben.
	 */
	function fetchCausalChainState( subcategoryId ) {
		return fetch(
			apiUrl + '/causal-chains/state?subcategory_id=' + encodeURIComponent( subcategoryId ) +
				'&tenant_id=' + encodeURIComponent( tenantId ),
			{ headers: { 'X-Tenant-Secret': apiSecret } }
		).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_CAUSAL_CHAIN_STATE_LOAD_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * KVP Mechanismus 1 "Automatischer Abdeckungs-Check" - liefert
	 * NUR den zuletzt gespeicherten Check (GET /causal-chains/coverage-check,
	 * admin/causal_chains.py), loest selbst KEINEN neuen Check aus - der
	 * eigentliche Lauf passiert woechentlich per Cron
	 * (dtpm-ai-sale-assistant-woocommerce/admin/availability-sync.php).
	 */
	/**
	 * tenant_id + X-Tenant-Secret, gleiches Muster wie fetchCausalChainState().
	 */
	function fetchCoverageCheck( subcategoryId ) {
		return fetch(
			apiUrl + '/causal-chains/coverage-check?subcategory_id=' + encodeURIComponent( subcategoryId ) +
				'&tenant_id=' + encodeURIComponent( tenantId ),
			{ headers: { 'X-Tenant-Secret': apiSecret } }
		).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_COVERAGE_CHECK_LOAD_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * KVP Mechanismus 2 "Kunden-Feedback im Chat-Widget" (admin/agent.py
	 * GET /agent/feedback/negative) -
	 * liefert NUR die juengsten (server-seitig auf 30 Tage begrenzt, siehe
	 * dort _NEGATIVE_FEEDBACK_LOOKBACK_DAYS) negativ bewerteten Eintraege,
	 * bereits nach subcategory_id gruppiert mit Anzahl. Tenant-weit, KEIN
	 * subcategory_id-Parameter - unabhaengig von der aktuell im Dropdown
	 * gewaehlten Subkategorie, gleiches Prinzip wie fetchCausalChainOverview().
	 */
	function fetchNegativeFeedback() {
		return fetch( apiUrl + '/agent/feedback/negative?tenant_id=' + encodeURIComponent( tenantId ), {
			headers: { 'X-Tenant-Secret': apiSecret },
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_CUSTOMER_FEEDBACK_LOAD_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * bekannteAbdeckungsluecken (siehe core/tracking/causal_chain.py
	 * draft_causal_chain()): optional - null/undefined bedeutet "Feld
	 * weggelassen" und wird bewusst GAR NICHT ins JSON aufgenommen (siehe
	 * unten), damit admin/causal_chains.py es unveraendert als None
	 * durchreicht (kein Bruch bestehender Funktionalitaet, gleiches
	 * Prinzip wie anthropicApiKey in admin/js/settings.js
	 * updateTenantSettings()).
	 *
	 * KEIN negativesFeedbackKontext-Parameter - der Feedback-Kontext wird
	 * SERVERSEITIG frisch aus agent_feedback_kontext geladen (siehe
	 * admin/causal_chains.py _load_negative_feedback_kontext()).
	 */
	/**
	 * tenant_id im Body + X-Tenant-Secret-Header.
	 */
	function draftCausalChain( subcategoryId, sampleProducts, bekannteAbdeckungsluecken ) {
		var body = {
			subcategory_id: subcategoryId,
			tenant_id: tenantId,
			sample_products: sampleProducts,
			sprache: sprache,
		};
		if ( bekannteAbdeckungsluecken && bekannteAbdeckungsluecken.length ) {
			body.bekannte_abdeckungsluecken = bekannteAbdeckungsluecken;
		}

		return fetch( apiUrl + '/causal-chains/draft', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( body ),
		} ).then( function ( response ) {
			// Fehlerantworten werden NIE als JSON gelesen: 502 und jeder
			// andere Fehlerstatus werfen hier sofort mit festem Text, der
			// Antwortkoerper bleibt ungelesen. Nur eine 2xx-Antwort geht an
			// response.json(); scheitert das Parsen, lehnt das Promise ab und
			// der Aufrufer zeigt die Meldung in seinem .catch() an.
			if ( ! response.ok ) {
				throw new Error(
					response.status === 502
						? STR_DRAFT_INCOMPLETE
						: STR_DRAFT_FAILED + response.status + ').'
				);
			}
			return response.json();
		} );
	}

	/**
	 * Manueller Gegenpart zur automatischen Generierung beim Speichern
	 * (siehe admin/causal_chains.py confirm_causal_chain()) - fuer bereits
	 * bestaetigte Kausalketten ohne bisherige Fragen.
	 */
	/**
	 * tenant_id als Query-Parameter + X-Tenant-Secret-Header.
	 *
	 * sprache ebenfalls als Query-Parameter (dieser Endpunkt hat keinen
	 * Request-Body, siehe admin/causal_chains.py
	 * generate_sample_questions_endpoint()) - ohne sie liefen die
	 * Fragevorschlaege unabhaengig von der Shop-Sprache immer auf Deutsch.
	 */
	function generateSampleQuestions( subcategoryId ) {
		return fetch(
			apiUrl + '/causal-chains/' + encodeURIComponent( subcategoryId ) +
				'/generate-sample-questions?tenant_id=' + encodeURIComponent( tenantId ) +
				'&sprache=' + encodeURIComponent( sprache ),
			{
				method: 'POST',
				headers: { 'X-Tenant-Secret': apiSecret },
			}
		).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_QUESTION_GENERATION_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * tenant_id im Body + X-Tenant-Secret-Header.
	 *
	 * sampleProducts zusaetzlich mitgeschickt (siehe
	 * currentDraftSampleProducts/handleSaveButtonClick()) - admin/
	 * causal_chains.py nutzt sie fuer den sofortigen, internen
	 * Selbstheilungs-Check nach dem Bestaetigen (_verify_and_autoheal_coverage()).
	 * Leeres Array bleibt ein gueltiger, vom Server erkannter "keine
	 * Grundlage fuer einen Check"-Fall.
	 *
	 * sprache mitgeschickt (siehe admin/causal_chains.py
	 * CausalChainConfirmRequest.sprache) - wird von confirm_causal_chain()
	 * an die automatische Fragevorschlaege-Generierung durchgereicht;
	 * ohne sie liefen die Fragevorschlaege unabhaengig von der Shop-Sprache
	 * immer auf Deutsch.
	 */
	function confirmCausalChain(
		subcategoryId,
		kausalkette,
		quellen,
		preistoleranzUnten,
		preistoleranzOben,
		sampleProducts
	) {
		return fetch( apiUrl + '/causal-chains/confirm', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( {
				subcategory_id: subcategoryId,
				tenant_id: tenantId,
				kausalkette: kausalkette,
				quellen: quellen,
				preistoleranz_unten_prozent: preistoleranzUnten,
				preistoleranz_oben_prozent: preistoleranzOben,
				sample_products: sampleProducts || [],
				sprache: sprache,
			} ),
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_SAVE_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * Beispielprodukt-KANDIDATEN per WP-AJAX (WooCommerce-Zugriff bleibt
	 * Sache von WordPress, nicht der Kern-API) fuer eine Liste externer
	 * Kategorie-IDs - Vorbild: fetchFreshCategories() in
	 * js/category-analysis.js (gleiches GET-mit-Query-String-Muster, gleiche
	 * success/error-Entpackung). Die Round-Robin-Verteilung ueber die
	 * Kategorien (auf max. 15 Kandidaten) passiert bereits serverseitig
	 * (admin/causal-chain-page.php) - jedes Kandidat-Objekt traegt zusaetzlich
	 * external_category_id fuer die "Herkunftskategorie"-Anzeige.
	 */
	function fetchSampleProducts( externalCategoryIds ) {
		var params = new URLSearchParams();
		params.set( 'action', ajaxFetchSampleProductsAction );
		params.set( 'nonce', ajaxFetchSampleProductsNonce );
		externalCategoryIds.forEach( function ( categoryId ) {
			params.append( 'category_ids[]', categoryId );
		} );

		return fetch( ajaxUrl + '?' + params.toString() )
			.then( function ( response ) {
				if ( ! response.ok ) {
					throw new Error( STR_SAMPLE_PRODUCTS_LOAD_FAILED + response.status + ').' );
				}
				return response.json();
			} )
			.then( function ( body ) {
				if ( ! body.success ) {
					throw new Error(
						( body.data && body.data.message ) || STR_SAMPLE_PRODUCTS_LOAD_FAILED_GENERIC
					);
				}
				return body.data.sampleProducts;
			} );
	}

	/**
	 * Freitextsuche ueber den kompletten Produktkatalog per WP-AJAX (siehe
	 * ki_berater_ajax_search_causal_chain_products() in
	 * admin/causal-chain-page.php) - fuer "Weitere Produkte suchen" unterhalb
	 * der Kandidaten-Liste. Gleiches GET-mit-Query-String-Muster wie
	 * fetchSampleProducts()/fetchFreshCategories() (category-analysis.js).
	 */
	function searchProducts( term ) {
		var params = new URLSearchParams();
		params.set( 'action', ajaxSearchProductsAction );
		params.set( 'nonce', ajaxSearchProductsNonce );
		params.set( 'search', term );

		return fetch( ajaxUrl + '?' + params.toString() )
			.then( function ( response ) {
				if ( ! response.ok ) {
					throw new Error( STR_PRODUCT_SEARCH_FAILED + response.status + ').' );
				}
				return response.json();
			} )
			.then( function ( body ) {
				if ( ! body.success ) {
					throw new Error( ( body.data && body.data.message ) || STR_PRODUCT_SEARCH_FAILED_GENERIC );
				}
				return body.data.products;
			} );
	}

	function populateSubcategorySelect( subcategories ) {
		var select = document.getElementById( 'ki-berater-causal-chain-subcategory-select' );
		if ( ! select ) {
			return;
		}

		select.innerHTML = '';

		var placeholderOption = document.createElement( 'option' );
		placeholderOption.value = '';
		placeholderOption.textContent = STR_PLEASE_SELECT;
		select.appendChild( placeholderOption );

		subcategories.forEach( function ( subcategory ) {
			var option = document.createElement( 'option' );
			option.value = subcategory.id;
			option.textContent = subcategory.name;
			select.appendChild( option );
		} );
	}

	/**
	 * Interner Aufbau wie loadSubcategories() in js/diagnosis.js: ohne
	 * Subkategorien nur ein Hinweistext statt eines leeren Dropdowns.
	 */
	function loadSubcategories() {
		var picker = document.getElementById( 'ki-berater-causal-chain-subcategory-picker' );
		var hint = document.getElementById( 'ki-berater-causal-chain-no-subcategories-hint' );
		// Dieser Aufruf laeuft bei JEDEM Wechsel zu diesem Tab erneut (siehe
		// js/tabs.js "ki-berater-tab-activated") - populateSubcategorySelect()
		// baut die <select>-Optionen dabei komplett neu auf UND wuerde ohne
		// diese Zwischenspeicherung die Auswahl stillschweigend auf "Bitte
		// auswaehlen" zuruecksetzen, selbst wenn der Haendler mitten in der
		// Bearbeitung GENAU dieser Subkategorie war (selectedSubcategoryId
		// selbst bleibt davon unberuehrt, nur die sichtbare <select>-Anzeige
		// wuerde sonst davon abweichen).
		var select = document.getElementById( 'ki-berater-causal-chain-subcategory-select' );
		var previouslySelectedId = select ? select.value : '';

		hideApiSecretHint();

		fetchSubcategories()
			.then( function ( subcategories ) {
				// subcategoryNameById wird HIER befuellt (nicht erst in
				// renderNegativeFeedback() selbst) - loadNegativeFeedback() unten
				// darf sich deshalb darauf verlassen, dass Namen bereits
				// aufloesbar sind, sobald es aufgerufen wird.
				subcategoryNameById = {};
				subcategories.forEach( function ( subcategory ) {
					subcategoryNameById[ subcategory.id ] = subcategory.name;
				} );
				// Die Pruefliste zeigt Namen - kam ladeEntwuerfe() vor dieser
				// Antwort zurueck, jetzt mit Namen neu aufbauen.
				renderPruefliste();

				if ( ! subcategories.length ) {
					if ( picker ) {
						picker.style.display = 'none';
					}
					if ( hint ) {
						hint.style.display = 'block';
					}
				} else {
					// picker/hint hier explizit setzen: loadSubcategories() laeuft bei
					// jedem Tab-Wechsel erneut (siehe js/tabs.js) - sonst blieben picker/hint
					// auf dem "keine Subkategorien"-Stand eines fruehen Aufrufs haengen,
					// obwohl die neue Antwort bereits Subkategorien enthaelt.
					if ( picker ) {
						picker.style.display = 'block';
					}
					if ( hint ) {
						hint.style.display = 'none';
					}
					populateSubcategorySelect( subcategories );
					// Nur wiederherstellen, wenn diese Subkategorie in der
					// FRISCHEN Liste tatsaechlich noch vorkommt - sonst bleibt
					// bewusst der Platzhalter stehen (z. B. tatsaechlich
					// geloescht).
					if ( previouslySelectedId && subcategoryNameById[ previouslySelectedId ] ) {
						select.value = previouslySelectedId;
					}
				}

				loadNegativeFeedback();
			} )
			.catch( function ( error ) {
				// 401: siehe causal-chain-page.php Docblock/js/settings.js
				// loadState() fuer dieselbe Begruendung:
				// ein Mandant ohne lokal gespeichertes Secret bekommt hier den
				// ERWARTETEN Ausgangszustand (401), kein echtes Problem - zeigt
				// deshalb den freundlichen Hinweis statt einer rohen
				// Fehlermeldung. Ein 401 TROTZ gespeichertem Secret (apiSecret
				// nicht leer) bleibt dagegen ein echtes Problem.
				if ( 401 === error.status && ! apiSecret ) {
					showApiSecretHint();
					return;
				}
				showStatusMessage( error.message, 'error', false );
			} );
	}

	/**
	 * "Noch offen"-Uebersicht: listet alle Subkategorien OHNE
	 * bestaetigte Kausalkette (version === null, siehe fetchCausalChainOverview()),
	 * direkt beim Aufruf des Tabs, unabhaengig von einer Subkategorie-Auswahl.
	 * Bleibt komplett versteckt, wenn keine Subkategorie zutrifft - kein leerer
	 * Block.
	 */
	function renderOpenOverview( items ) {
		lastOverviewItems = items || [];
		updateStapelButton();
		var container = document.getElementById( 'ki-berater-causal-chain-open-overview' );
		var list = document.getElementById( 'ki-berater-causal-chain-open-overview-list' );
		if ( ! container || ! list ) {
			return;
		}

		list.innerHTML = '';

		var openItems = items.filter( function ( item ) {
			return item.version === null || item.version === undefined;
		} );

		if ( ! openItems.length ) {
			container.style.display = 'none';
			return;
		}

		openItems.forEach( function ( item ) {
			var listItem = document.createElement( 'li' );
			listItem.textContent = item.subcategory_name;
			list.appendChild( listItem );
		} );

		container.style.display = 'block';
	}

	function loadOpenOverview() {
		fetchCausalChainOverview()
			.then( renderOpenOverview )
			.catch( function () {
				// Nicht fatal - die "Noch offen"-Uebersicht ist ein reiner
				// Zusatzhinweis, ein Fehlschlag darf die eigentliche
				// Subkategorie-Auswahl/den Bearbeitungsablauf nicht blockieren
				// oder mit einer weiteren Fehlermeldung ueberlagern.
			} );
	}

	/**
	 * KVP Mechanismus 1: zeigt den zuletzt gespeicherten
	 * Abdeckungs-Check NUR, wenn er tatsaechlich nicht-leere Luecken meldet -
	 * rein informativ, KEIN automatischer "Neu entwerfen"-Trigger.
	 * Bleibt komplett versteckt, wenn keine Luecken vorliegen (bzw.
	 * noch nie geprueft wurde) - gleiches "kein leerer Block"-Prinzip wie
	 * renderOpenOverview().
	 *
	 * Haelt
	 * die geladenen Luecken zusaetzlich in currentCoverageLuecken fest (auch
	 * im leeren Fall - siehe unten) - performDraft() schickt sie beim
	 * "Neu entwerfen"-Ablauf automatisch an POST /causal-chains/draft mit,
	 * ohne dass der Haendler dafuer etwas zusaetzlich eingeben muesste.
	 */
	function renderCoverageHint( check ) {
		var container = document.getElementById( 'ki-berater-causal-chain-coverage-hint' );
		var list = document.getElementById( 'ki-berater-causal-chain-coverage-hint-list' );
		if ( ! container || ! list ) {
			return;
		}

		list.innerHTML = '';

		var luecken = ( check && check.luecken ) || [];
		currentCoverageLuecken = luecken;
		syncCoverageGapCandidates();
		if ( ! luecken.length ) {
			container.style.display = 'none';
			return;
		}

		luecken.forEach( function ( luecke ) {
			var listItem = document.createElement( 'li' );
			var skuText = ( luecke.beispiel_skus || [] ).join( ', ' );
			listItem.textContent =
				luecke.beschreibung + ( skuText ? STR_COVERAGE_GAP_EXAMPLES_PREFIX + skuText + STR_COVERAGE_GAP_EXAMPLES_SUFFIX : '' );
			list.appendChild( listItem );
		} );

		container.style.display = 'block';
	}

	/**
	 * Reine, DOM-freie Entscheidungsfunktion (Vorbild:
	 * computeCategoryAssignment() in js/category-analysis.js, siehe dortige
	 * tests/category-analysis.test.js) - liefert das an renderCoverageHint()
	 * zu uebergebende Objekt, oder null, falls der BESTEHENDE Hinweis
	 * UNVERAENDERT bleiben soll. confirmResult ist die rohe JSON-Antwort von
	 * POST /causal-chains/confirm (admin/causal_chains.py
	 * CausalChainConfirmResponse) - verbleibende_luecken ist dort BEWUSST
	 * nullable: null bedeutet "es lief gar kein Check" (kein sample_products
	 * mitgeschickt, z. B. reine Kurzfassungs-Korrektur ohne vorherigen
	 * Entwurfs-Durchlauf dieser Sitzung) - der bestehende Hinweis koennte
	 * einen echten, nie geprueften Altbestand zeigen und darf deshalb NICHT
	 * blind geloescht werden. Eine (ggf. leere) Liste bedeutet dagegen
	 * "tatsaechlich frisch geprueft" - dann darf/soll der Hinweis den
	 * frischen Stand zeigen (leer = verschwindet, siehe renderCoverageHint()).
	 */
	function coverageHintUpdateFromConfirmResult( confirmResult ) {
		if (
			! confirmResult ||
			confirmResult.verbleibende_luecken === null ||
			confirmResult.verbleibende_luecken === undefined
		) {
			return null;
		}
		return { luecken: confirmResult.verbleibende_luecken };
	}

	/**
	 * Rendert coverageGapResolvedCandidates
	 * in den eigenstaendigen, IMMER sichtbaren Anzeigebereich
	 * (#ki-berater-causal-chain-coverage-gap-candidates, siehe
	 * causal-chain-page.php) - komplett UNABHAENGIG davon, ob die eigentliche
	 * Produktkandidaten-Sektion gerade sichtbar ist. Gleiches "kein leerer
	 * Block"-Prinzip wie renderCoverageHint()/renderOpenOverview(): bleibt
	 * versteckt, solange noch nichts aufgeloest wurde.
	 */
	function renderCoverageGapCandidates() {
		var container = document.getElementById( 'ki-berater-causal-chain-coverage-gap-candidates' );
		var list = document.getElementById( 'ki-berater-causal-chain-coverage-gap-candidates-list' );
		if ( ! container || ! list ) {
			return;
		}

		list.innerHTML = '';

		if ( ! coverageGapResolvedCandidates.length ) {
			container.style.display = 'none';
			return;
		}

		coverageGapResolvedCandidates.forEach( function ( candidate ) {
			var listItem = document.createElement( 'li' );
			listItem.textContent = candidate.category_name
				? candidate.name + ' (' + candidate.category_name + ')'
				: candidate.name;
			list.appendChild( listItem );
		} );

		container.style.display = 'block';
	}

	/**
	 * Loest die in den gemeldeten Abdeckungs-Luecken genannten beispiel_skus
	 * (siehe renderCoverageHint()) zu echten Produkten auf - nicht nur im
	 * Fliesstext dort erwaehnt, sondern als konkrete Produkte sichtbar.
	 *
	 * Bewusst UNABHAENGIG von der Sichtbarkeit der eigentlichen
	 * Produktkandidaten-Sektion (nur waehrend eines laufenden Neuentwurfs
	 * sichtbar, siehe renderCandidates()): bei einer BEREITS BESTAETIGTEN
	 * Kausalkette (dem HAEUFIGSTEN Fall fuer einen Coverage-Check, siehe
	 * check_coverage()-Docstring in core/tracking/causal_chain.py) existiert
	 * diese Sektion gar nicht. Ergebnisse landen deshalb in
	 * coverageGapResolvedCandidates und werden ueber
	 * renderCoverageGapCandidates() in einem eigenen, IMMER sichtbaren
	 * Bereich angezeigt (siehe dort). Ist die echte Kandidaten-Liste
	 * ZUSAETZLICH gerade sichtbar, wird sofort AUCH dort ergaenzt.
	 *
	 * Uebernahme beim Neuentwurf: renderCandidates() (aufgerufen
	 * durch "Neu entwerfen"/den allerersten Entwurf) uebernimmt am eigenen
	 * Ende zusaetzlich alles bereits in coverageGapResolvedCandidates
	 * Aufgeloeste in die dann sichtbar werdende echte Liste (dedupliziert
	 * ueber isDuplicateCandidate(), siehe dort) - deckt den Fall ab, dass die
	 * Aufloesung hier bereits VOR einem spaeteren Neuentwurf abgeschlossen
	 * war, ohne dass etwas doppelt nachgeschlagen werden muss.
	 *
	 * Nutzt denselben searchProducts()-AJAX-Mechanismus wie "Weitere Produkte
	 * suchen" (WooCommerce durchsucht 's' auch gegen die SKU) - EXAKTER
	 * SKU-Treffer erforderlich (product.sku === sku), da eine Freitextsuche
	 * sonst auch unpassende Teiltreffer liefern koennte. Kein Treffer (z. B.
	 * Produkt zwischenzeitlich geloescht) oder ein Fehlschlag der Suche selbst
	 * werden sauber uebergangen, kein Fehler -
	 * gleiches "nicht fatal"-Prinzip wie loadCoverageHint().
	 */
	function syncCoverageGapCandidates() {
		var skus = [];
		currentCoverageLuecken.forEach( function ( luecke ) {
			( luecke.beispiel_skus || [] ).forEach( function ( sku ) {
				if ( sku && skus.indexOf( sku ) === -1 ) {
					skus.push( sku );
				}
			} );
		} );

		skus.forEach( function ( sku ) {
			if ( coverageGapSkusAttempted[ sku ] ) {
				return;
			}
			coverageGapSkusAttempted[ sku ] = true;

			var alreadyResolved = coverageGapResolvedCandidates.some( function ( candidate ) {
				return candidate.sku === sku;
			} );
			if ( alreadyResolved ) {
				return;
			}

			searchProducts( sku )
				.then( function ( products ) {
					var match = products.filter( function ( product ) {
						return product.sku === sku;
					} )[ 0 ];
					if ( ! match ) {
						return;
					}

					coverageGapResolvedCandidates.push( match );
					renderCoverageGapCandidates();

					// Zusaetzlich sofort in die echte Kandidaten-Liste
					// uebernehmen, FALLS diese gerade (z. B. waehrend eines
					// bereits laufenden Neuentwurfs) sichtbar ist - siehe
					// Docblock oben.
					var section = document.getElementById( 'ki-berater-causal-chain-candidates-section' );
					if ( section && section.style.display === 'block' && ! isDuplicateCandidate( match ) ) {
						appendCandidateRow( match );
					}
				} )
				.catch( function () {
					// Nicht fatal - ein einzelner fehlgeschlagener
					// Zusatz-Lookup darf die restliche Kandidaten-Liste
					// nicht stoeren, siehe Docblock oben.
				} );
		} );
	}

	/**
	 * Laedt den Abdeckungs-Check-Hinweis fuer die aktuell gewaehlte
	 * Subkategorie - unabhaengig von/parallel zu loadState() (eigener
	 * Fehlerkanal, gleiches "nicht fatal"-Prinzip wie loadOpenOverview()).
	 */
	function loadCoverageHint() {
		var container = document.getElementById( 'ki-berater-causal-chain-coverage-hint' );
		if ( container ) {
			container.style.display = 'none';
		}

		fetchCoverageCheck( selectedSubcategoryId )
			.then( renderCoverageHint )
			.catch( function () {
				// Nicht fatal - reiner Zusatzhinweis, gleiches Prinzip wie
				// loadOpenOverview().
			} );
	}

	/**
	 * KVP Mechanismus 2: zeigt die
	 * juengsten negativ bewerteten Gespraeche gruppiert nach Subkategorie -
	 * REIN informativ, KEIN automatischer Trigger (gleiches Prinzip wie
	 * renderCoverageHint() oben - der Haendler entscheidet selbst, was er
	 * daraus macht, z. B. ueber das Dropdown die zugehoerige Kausalkette
	 * pruefen). Bleibt komplett versteckt, wenn keine negativen Eintraege
	 * vorliegen - gleiches "kein leerer Block"-Prinzip wie
	 * renderOpenOverview()/renderCoverageHint(). group.subcategory_id ===
	 * null (siehe admin/agent.py NegativeFeedbackGroup) sind Eintraege OHNE
	 * jede Subkategorie-Zuordnung - werden NICHT weggelassen, sondern als
	 * eigene, klar benannte Zeile gefuehrt (Fakten-Prioritaet, gleiches
	 * Prinzip wie serverseitig). Absteigend nach count vorsortiert liefert
	 * bereits der Endpunkt selbst (admin/agent.py) - hier keine erneute
	 * Sortierung noetig.
	 *
	 * Rein informativ fuer diese Anzeige - fliesst NICHT in
	 * POST /causal-chains/draft ein (siehe performDraft()-Docblock): der
	 * tiefere Feedback-Kontext dafuer kommt serverseitig aus
	 * agent_feedback_kontext (admin/causal_chains.py), diese Zaehl-Uebersicht
	 * hier bleibt eine unabhaengige, reine Anzeige-Funktion.
	 */
	function renderNegativeFeedback( response ) {
		var container = document.getElementById( 'ki-berater-causal-chain-negative-feedback' );
		var list = document.getElementById( 'ki-berater-causal-chain-negative-feedback-list' );
		if ( ! container || ! list ) {
			return;
		}

		list.innerHTML = '';

		var groups = ( response && response.groups ) || [];
		if ( ! groups.length ) {
			container.style.display = 'none';
			return;
		}

		groups.forEach( function ( group ) {
			var listItem = document.createElement( 'li' );
			var name = group.subcategory_id
				? subcategoryNameById[ group.subcategory_id ] || group.subcategory_id
				: STR_WITHOUT_SUBCATEGORY;
			var bewertungText = group.count === 1 ? STR_NEGATIVE_RATING_SINGULAR : STR_NEGATIVE_RATING_PLURAL;
			listItem.textContent = name + ': ' + group.count + ' ' + bewertungText;
			list.appendChild( listItem );
		} );

		container.style.display = 'block';
	}

	/**
	 * Laedt das Kundenfeedback tenant-weit - unabhaengig von der aktuell
	 * gewaehlten Subkategorie, deshalb (anders als loadCoverageHint()) NICHT
	 * aus handleSubcategoryChange() aufgerufen, sondern einmalig aus
	 * loadSubcategories() (siehe dort, braucht subcategoryNameById bereits
	 * befuellt). Eigener Fehlerkanal, gleiches "nicht fatal"-Prinzip wie
	 * loadOpenOverview()/loadCoverageHint().
	 */
	function loadNegativeFeedback() {
		fetchNegativeFeedback()
			.then( renderNegativeFeedback )
			.catch( function () {
				// Nicht fatal - reiner Zusatzhinweis, gleiches Prinzip wie
				// loadOpenOverview()/loadCoverageHint().
			} );
	}

	// Verstaendliche Ueberschriften statt der internen Stufennamen - fehlt eine
	// Zuordnung (z. B. eine zukuenftige, noch unbekannte Stufe), faellt
	// findStageHeading() unten auf den rohen stufe-Namen zurueck.
	//
	// Primaerer Schluessel ist die sprachunabhaengige kategorie (core/tracking/
	// causal_chain.py, IMMER Englisch, NIE uebersetzt): stufe selbst wird von
	// draft_causal_chain() gemaess sprache uebersetzt und taugt deshalb nicht
	// als Schluessel. Die deutsche stufe-Tabelle bleibt als Ruecksicherung fuer
	// aeltere gespeicherte Kausalketten bestehen, deren Stufen noch kein
	// kategorie-Feld tragen (kategorie dann "" bzw. undefined) - ein Neuentwurf
	// ("Neu entwerfen") ersetzt sie automatisch durch eine Version mit kategorie.
	var STAGE_HEADINGS_BY_KATEGORIE = {
		intrinsic: STR_STAGE_HEADING_INTRINSIC,
		modifiers: STR_STAGE_HEADING_MODIFIERS,
		processing: STR_STAGE_HEADING_PROCESSING,
		result: STR_STAGE_HEADING_RESULT,
	};
	var STAGE_HEADINGS_BY_ALTEM_DEUTSCHEN_STUFENNAMEN = {
		'intrinsische Eigenschaft': STR_STAGE_HEADING_INTRINSIC,
		Modifikatoren: STR_STAGE_HEADING_MODIFIERS,
		Verarbeitungsebene: STR_STAGE_HEADING_PROCESSING,
		Ergebnis: STR_STAGE_HEADING_RESULT,
	};

	/**
	 * Nimmt die GANZE Stufe entgegen (nicht mehr nur stufe), weil sie jetzt
	 * ZWEI Felder braucht: kategorie (primaerer, sprachunabhaengiger
	 * Schluessel) und stufe (Ruecksicherung fuer altes Datenmaterial ohne
	 * kategorie - siehe oben).
	 *
	 * Sowohl kategorie als auch stufe kommen aus einem freien LLM-Textfeld
	 * (core/tracking/causal_chain.py) - der Prompt schreibt fuer kategorie
	 * zwar exakte Kleinschreibung vor, fuer stufe gilt das nicht (z. B.
	 * "Intrinsische Eigenschaft" mit Grossbuchstabe I). Case-insensitive
	 * Suche in BEIDEN Tabellen, robust gegen jede Gross-/
	 * Kleinschreibungs-Variante.
	 */
	/**
	 * DT-406: eine feste Ueberschrift nur fuer die ERSTE Stufe ihrer
	 * Kategorie. Vergibt ein (aelterer) Entwurf eine feste Kategorie doppelt,
	 * zeigen weitere Stufen ihren eigenen Stufennamen - sonst stuende z. B.
	 * "Was bestimmt den Grundcharakter?" zweimal untereinander. Die Kern-API
	 * normalisiert neue Entwuerfe seit v1.9.0 selbst; das hier faengt bereits
	 * gespeicherte Ketten ab. Reine Funktion, nur Anzeige.
	 */
	function stageHeadings( stages ) {
		var vergeben = {};
		return ( stages || [] ).map( function ( stage ) {
			var heading = findStageHeading( stage );
			if ( vergeben[ heading ] && stage && stage.stufe ) {
				return stage.stufe;
			}
			vergeben[ heading ] = true;
			return heading;
		} );
	}

	function findStageHeading( stage ) {
		if ( ! stage || ! stage.stufe ) {
			return stage ? stage.stufe : stage;
		}

		if ( stage.kategorie ) {
			var normalizedKategorie = stage.kategorie.toLowerCase();
			var matchingKategorieKey = Object.keys( STAGE_HEADINGS_BY_KATEGORIE ).filter(
				function ( key ) {
					return key.toLowerCase() === normalizedKategorie;
				}
			)[ 0 ];
			if ( matchingKategorieKey ) {
				return STAGE_HEADINGS_BY_KATEGORIE[ matchingKategorieKey ];
			}
		}

		// Kein (bekanntes) kategorie-Feld - entweder eine aeltere gespeicherte
		// Kausalkette ohne kategorie, oder eine bewusst
		// zusaetzliche Stufe mit kategorie="additional" (siehe
		// core/tracking/causal_chain.py _build_prompt()), fuer die es
		// ohnehin keine feste Ueberschrift gibt - in beiden Faellen
		// Ruecksicherung ueber den (zwangslaeufig deutschen) stufe-Text,
		// sonst roher stufe-Text unveraendert.
		var normalizedStufe = stage.stufe.toLowerCase();
		var matchingStufeKey = Object.keys( STAGE_HEADINGS_BY_ALTEM_DEUTSCHEN_STUFENNAMEN ).filter(
			function ( key ) {
				return key.toLowerCase() === normalizedStufe;
			}
		)[ 0 ];
		return matchingStufeKey
			? STAGE_HEADINGS_BY_ALTEM_DEUTSCHEN_STUFENNAMEN[ matchingStufeKey ]
			: stage.stufe;
	}

	// Zuletzt geladene/entworfene Stufen MIT der vollen beschreibung (siehe
	// renderStages()) - die Kurzfassung-Karten zeigen/bearbeiten NUR NOCH
	// kurzfassung direkt im UI, beschreibung bleibt hier unveraendert
	// hinterlegt und wird von collectEditedKausalkette() unangetastet
	// zurueckgegeben (KEIN Zwang zur Konsistenz zwischen beiden - der
	// Haendler bestaetigt nur die Kurzfassung).
	var currentStages = [];

	function clearStages() {
		var container = document.getElementById( 'ki-berater-causal-chain-stages' );
		if ( container ) {
			container.innerHTML = '';
		}
		currentStages = [];
	}

	/**
	 * Jede Stufe als eigene Karte: verstaendliche Ueberschrift (STAGE_HEADINGS)
	 * statt des internen Stufennamens als nicht editierbarer Titel,
	 * kurzfassung als Textarea (keine komplexe Bearbeitungslogik wie in
	 * category-analysis.js, nur Formulierungen anpassen). Die volle
	 * fachliche beschreibung ist hier NICHT mehr sichtbar/editierbar,
	 * bleibt aber unveraendert in currentStages hinterlegt (siehe oben).
	 * Fehlt kurzfassung (leerer String, z. B. bei einer aelteren
	 * gespeicherten Kausalkette), zeigt die Textarea
	 * stattdessen einen erklaerenden Placeholder statt eines
	 * kommentarlos leeren Felds. stufe wird als data-Attribut an der
	 * Textarea mitgefuehrt, damit collectEditedKausalkette() die
	 * zugehoerige beschreibung aus currentStages wiederfindet.
	 */
	function renderStages( stages ) {
		var container = document.getElementById( 'ki-berater-causal-chain-stages' );
		if ( ! container ) {
			return;
		}
		container.innerHTML = '';
		currentStages = stages;
		var headings = stageHeadings( stages );

		stages.forEach( function ( stage, stageIndex ) {
			// Design-System-Klassen (card.tsx/textarea.tsx).
			var card = document.createElement( 'div' );
			card.className =
				'ki-berater-causal-chain-stage-card rounded-lg border border-border p-3 space-y-1.5';

			var title = document.createElement( 'label' );
			title.className = 'block text-sm font-medium';
			title.textContent = headings[ stageIndex ];
			card.appendChild( title );

			var textarea = document.createElement( 'textarea' );
			textarea.className =
				'large-text ki-berater-causal-chain-stage-kurzfassung flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm transition-colors outline-none placeholder:text-muted-foreground';
			textarea.rows = 2;
			textarea.value = stage.kurzfassung || '';
			// Fallback fuer eine aeltere gespeicherte
			// Kausalkette ohne kurzfassung-Feld: ein leeres Feld OHNE jede
			// Erklaerung waere fuer den Haendler verwirrend - Placeholder
			// statt eines dauerhaften Hinweistextes, verschwindet also
			// automatisch, sobald der Haendler etwas eintraegt oder "Neu
			// entwerfen" eine echte Kurzfassung liefert.
			if ( ! stage.kurzfassung ) {
				textarea.placeholder = STR_NO_SHORT_SUMMARY_YET;
			}
			textarea.dataset.stufe = stage.stufe;
			card.appendChild( textarea );

			container.appendChild( card );
		} );
	}

	/**
	 * Liest die im UI editierbaren kurzfassung-Werte aus dem DOM und
	 * kombiniert sie mit der UNVERAENDERTEN beschreibung aus currentStages
	 * (siehe renderStages()) - die volle Fachbeschreibung ist im UI nicht
	 * mehr sichtbar/editierbar, wird aber weiterhin an POST
	 * /causal-chains/confirm mitgeschickt, damit core/tracking/agent.py den
	 * vollen Kontext behaelt. Aendert der Haendler nur die
	 * Kurzfassung, bleibt die beschreibung bewusst UNVERAENDERT stehen -
	 * keine erzwungene Konsistenz zwischen beiden.
	 */
	function collectEditedKausalkette() {
		var textareas = document.querySelectorAll( '.ki-berater-causal-chain-stage-kurzfassung' );
		return Array.prototype.map.call( textareas, function ( textarea ) {
			var stufe = textarea.dataset.stufe;
			var original = currentStages.filter( function ( stage ) {
				return stage.stufe === stufe;
			} )[ 0 ];
			return {
				stufe: stufe,
				// kategorie UNVERAENDERT wie beschreibung durchgereicht (der Haendler
				// bearbeitet nur kurzfassung, siehe Docblock oben) - fehlt es
				// (aeltere Kausalkette ohne kategorie), bleibt
				// es leer, POST /causal-chains/confirm faellt serverseitig auf
				// denselben Default zurueck (admin/causal_chains.py
				// CausalChainStage.kategorie).
				kategorie: original ? original.kategorie : '',
				beschreibung: original ? original.beschreibung : '',
				kurzfassung: textarea.value,
			};
		} );
	}

	function formatTimestamp( isoString ) {
		if ( ! isoString ) {
			return STR_UNKNOWN_TIME;
		}
		var date = new Date( isoString );
		if ( isNaN( date.getTime() ) ) {
			return STR_UNKNOWN_TIME;
		}
		return date.toLocaleString( 'de-DE' );
	}

	/**
	 * UI-Zustand "Kandidaten werden ausgewaehlt, bevor ein Entwurf existiert"
	 * - kein gespeicherter/frischer Entwurf sichtbar, "Entwurf erstellen"
	 * (deaktiviert, bis loadCandidates() fertig ist) statt "Neu entwerfen",
	 * kein "Speichern". Gemeinsam genutzt von renderState() (kein
	 * gespeicherter Stand) und handleRedraftButtonClick().
	 */
	function showCandidateSelectionUi() {
		var draftButton = document.getElementById( 'ki-berater-causal-chain-draft-button' );
		var redraftButton = document.getElementById( 'ki-berater-causal-chain-redraft-button' );
		var saveButton = document.getElementById( 'ki-berater-causal-chain-save-button' );
		var candidatesSection = document.getElementById( 'ki-berater-causal-chain-candidates-section' );
		var searchInput = document.getElementById( 'ki-berater-causal-chain-search-input' );
		var searchResults = document.getElementById( 'ki-berater-causal-chain-search-results' );

		clearStages();
		currentCandidates = [];
		updateSampleQuestionsButtonVisibility( false );
		renderSampleQuestionsList( [] );
		if ( draftButton ) {
			draftButton.style.display = 'inline-block';
			draftButton.disabled = true;
		}
		if ( redraftButton ) {
			redraftButton.style.display = 'none';
		}
		if ( saveButton ) {
			saveButton.style.display = 'none';
		}
		if ( candidatesSection ) {
			candidatesSection.style.display = 'none';
		}
		// Stand von einer vorherigen Subkategorie/einem vorherigen Entwurfs-
		// Versuch nicht stehen lassen - sonst koennten alte Suchtreffer oder
		// ein noch laufender Debounce nach dem Wechsel unerwartet wieder
		// auftauchen.
		if ( searchInput ) {
			searchInput.value = '';
		}
		if ( searchResults ) {
			searchResults.innerHTML = '';
		}
		if ( searchDebounceTimer ) {
			window.clearTimeout( searchDebounceTimer );
			searchDebounceTimer = null;
		}
	}

	/**
	 * UI-Zustand "ein Entwurf/gespeicherter Stand ist sichtbar" - Gegenstueck
	 * zu showCandidateSelectionUi(): "Neu entwerfen" + "Speichern" statt
	 * "Entwurf erstellen", Kandidaten-Liste ausgeblendet. Gemeinsam genutzt
	 * von renderState() (gespeicherter Stand vorhanden) und renderDraft().
	 */
	function showDraftResultUi() {
		var emptyHint = document.getElementById( 'ki-berater-causal-chain-empty-hint' );
		var draftButton = document.getElementById( 'ki-berater-causal-chain-draft-button' );
		var redraftButton = document.getElementById( 'ki-berater-causal-chain-redraft-button' );
		var saveButton = document.getElementById( 'ki-berater-causal-chain-save-button' );
		var candidatesSection = document.getElementById( 'ki-berater-causal-chain-candidates-section' );

		if ( emptyHint ) {
			emptyHint.style.display = 'none';
		}
		if ( draftButton ) {
			draftButton.style.display = 'none';
		}
		if ( redraftButton ) {
			redraftButton.style.display = 'inline-block';
		}
		if ( saveButton ) {
			saveButton.style.display = 'inline-block';
		}
		if ( candidatesSection ) {
			candidatesSection.style.display = 'none';
		}
	}

	/**
	 * Rendert GET /causal-chains/state - entweder eine bereits gespeicherte
	 * Version (version !== null) oder den "Noch kein Entwurf"-Zustand, der
	 * automatisch die Kandidaten-Auswahl anstoesst (loadCandidates()) -
	 * der Zwischenschritt soll direkt nach Auswahl einer
	 * Subkategorie ohne gespeicherten Stand erscheinen, nicht erst nach
	 * einem weiteren Klick.
	 */
	/**
	 * Preistoleranz-Zahlenfelder mit dem TATSAECHLICH gespeicherten
	 * Stand befuellen (GET /causal-chains/state liefert diese Felder IMMER,
	 * auch ohne bestaetigte Kausalkette - siehe admin/causal_chains.py,
	 * Default -30/10) - kein blindes Zuruecksetzen auf -30/10 bei jedem
	 * Laden, das wuerde eine bereits gespeicherte Anpassung verschleiern.
	 */
	/**
	 * Siehe causal-chain-page.php (#ki-berater-causal-chain-sample-questions-row) -
	 * zeigt den manuellen "Fragen jetzt generieren"-Button NUR, wenn eine
	 * Kausalkette bereits bestaetigt ist (renderState() ruft dies NUR im
	 * "es gibt eine gespeicherte Version"-Zweig auf) UND noch keine Fragen
	 * gespeichert sind. showCandidateSelectionUi()/renderDraft() blenden ihn
	 * explizit aus (siehe dort) - ein frischer, noch NICHT gespeicherter
	 * Entwurf hat per Definition noch keine dazugehoerigen Fragen, "Fragen
	 * jetzt generieren" waere dort sinnlos.
	 */
	function updateSampleQuestionsButtonVisibility( visible ) {
		var row = document.getElementById( 'ki-berater-causal-chain-sample-questions-row' );
		if ( row ) {
			row.style.display = visible ? 'block' : 'none';
		}
	}

	/**
	 * Reine Entscheidungsfunktion, kein DOM/fetch - aus renderState()
	 * extrahiert (siehe dort), damit sie direkt testbar ist (gleiches
	 * Prinzip wie coverageHintUpdateFromConfirmResult() oben). Haengt
	 * AUSSCHLIESSLICH am servergelieferten Zustand (GET
	 * /causal-chains/state, IMMER frisch geladen - bei jedem
	 * Subkategorie-Wechsel, Seiten-Reload UND nach jedem "Speichern", siehe
	 * handleSaveButtonClick()) - NICHT an einem In-Memory-Merkflag fuer
	 * einen kuerzlich erfolgten "Neu entwerfen"-Klick der aktuellen
	 * Sitzung. Ein solches Merkflag existiert in diesem Modul nirgends -
	 * handleRedraftButtonClick() setzt keinen eigenen Zustand, sondern
	 * raeumt nur die UI auf und startet die Kandidaten-Auswahl neu (siehe
	 * dort).
	 *
	 * Der Button ist IMMER sichtbar, sobald ueberhaupt eine Kausalkette
	 * bestaetigt ist (nicht nur bei state.anzahl_fragen === 0). Ein Klick
	 * ERSETZT die bisherigen Fragen durch neu generierte (siehe
	 * handleGenerateSampleQuestionsButtonClick()) - der Haendler soll
	 * Vorschlaege jederzeit aktualisieren koennen, nicht nur einmalig fuer
	 * eine noch fragen-lose Kette. Der automatische Weg (Neu-Generierung
	 * bei jedem "Speichern") bleibt davon unberuehrt bestehen - beide Wege
	 * funktionieren nebeneinander.
	 */
	function shouldShowGenerateSampleQuestionsButton( state ) {
		return !! state && state.version !== null && state.version !== undefined;
	}

	/**
	 * Zeigt die
	 * aktuell gespeicherten Fragevorschlaege als einfache Liste - aus
	 * state.fragen (GET /causal-chains/state) beim Laden/Subkategorie-
	 * Wechsel, oder direkt aus der Server-Antwort nach einem Klick auf
	 * "Generate questions now" (siehe handleGenerateSampleQuestionsButtonClick()),
	 * OHNE dafuer extra neu von GET /causal-chains/state zu laden - der
	 * Haendler sieht die Aktualisierung dadurch sofort, nicht erst nach
	 * einem Subkategorie-Wechsel/Reload.
	 */
	function renderSampleQuestionsList( fragen ) {
		var list = document.getElementById( 'ki-berater-causal-chain-sample-questions-list' );
		if ( ! list ) {
			return;
		}
		list.innerHTML = '';

		if ( ! fragen || ! fragen.length ) {
			var emptyItem = document.createElement( 'li' );
			emptyItem.className = 'text-muted-foreground';
			emptyItem.textContent = STR_NO_SAMPLE_QUESTIONS_YET;
			list.appendChild( emptyItem );
			return;
		}

		fragen.forEach( function ( frage ) {
			var item = document.createElement( 'li' );
			item.textContent = frage;
			list.appendChild( item );
		} );
	}

	function setPreistoleranzInputs( unten, oben ) {
		var untenInput = document.getElementById( 'ki-berater-causal-chain-preistoleranz-unten' );
		var obenInput = document.getElementById( 'ki-berater-causal-chain-preistoleranz-oben' );
		if ( untenInput ) {
			untenInput.value = unten;
		}
		if ( obenInput ) {
			obenInput.value = oben;
		}
	}

	function renderState( state ) {
		var versionInfo = document.getElementById( 'ki-berater-causal-chain-version-info' );
		var emptyHint = document.getElementById( 'ki-berater-causal-chain-empty-hint' );

		// Ein tatsaechlich gespeicherter Stand wird angezeigt (egal ob
		// initial geladen oder nach einem erfolgreichen "Speichern") - der
		// Entwurfs-Hinweis bezieht sich nur auf einen noch NICHT
		// gespeicherten Stand (siehe renderDraft()) und darf hier nicht mehr
		// stehen bleiben.
		hideDraftHint();

		setPreistoleranzInputs( state.preistoleranz_unten_prozent, state.preistoleranz_oben_prozent );

		if ( state.version === null || state.version === undefined ) {
			if ( versionInfo ) {
				versionInfo.textContent = '';
			}
			if ( emptyHint ) {
				emptyHint.style.display = 'block';
			}
			currentQuellen = '';
			updateQuellenDisplay();
			var stapelEntwurf = currentEntwuerfe[ selectedSubcategoryId ];
			if ( stapelEntwurf && stapelEntwurf.status === 'fertig' && stapelEntwurf.kausalkette ) {
				// Stapel-Entwurf: direkt zur Pruefung anzeigen, keine
				// Kandidatenauswahl. "Neu entwerfen" fuehrt weiter auf den
				// Einzelweg mit eigener Produktauswahl.
				if ( emptyHint ) {
					emptyHint.style.display = 'none';
				}
				renderDraft( { kausalkette: stapelEntwurf.kausalkette, quellen: stapelEntwurf.quellen } );
				zeigeStapelEntwurfHinweis( true );
				return;
			}
			showCandidateSelectionUi();
			loadCandidates();
			return;
		}

		if ( versionInfo ) {
			versionInfo.textContent =
				STR_VERSION_INFO_PREFIX + state.version + STR_VERSION_INFO_MIDDLE + formatTimestamp( state.updated_at ) + '.';
		}
		currentQuellen = state.quellen || '';
		updateQuellenDisplay();

		showDraftResultUi();
		renderStages( state.kausalkette );
		// Nur hier (echter, gespeicherter Stand) - state.fragen kommt
		// IMMER mit (siehe admin/causal_chains.py CausalChainStateResponse).
		// Sichtbarkeits-Entscheidung selbst in
		// shouldShowGenerateSampleQuestionsButton() (siehe dort) - reine
		// Funktion, direkt testbar.
		updateSampleQuestionsButtonVisibility( shouldShowGenerateSampleQuestionsButton( state ) );
		renderSampleQuestionsList( state.fragen );
	}

	/**
	 * Rendert einen frischen, noch NICHT gespeicherten Entwurf (Antwort von
	 * POST /causal-chains/draft) - unterscheidet sich von renderState() nur
	 * durch den Hinweistext (kein version-Wert vorhanden).
	 */
	function renderDraft( draft ) {
		var versionInfo = document.getElementById( 'ki-berater-causal-chain-version-info' );

		if ( versionInfo ) {
			versionInfo.textContent = STR_NEW_DRAFT_NOT_SAVED;
		}
		currentQuellen = draft.quellen || '';
		updateQuellenDisplay();

		showDraftResultUi();
		renderStages( draft.kausalkette );
		showDraftHint();
		// Ein frischer, noch NICHT gespeicherter Entwurf hat per
		// Definition keine dazugehoerigen Fragen - "Fragen jetzt generieren"
		// bleibt bis zum naechsten "Speichern" (das die Generierung ohnehin automatisch
		// ausloest) ausgeblendet. Liste geleert (statt einfach unsichtbar mit
		// veraltetem Inhalt liegen zu bleiben), fuer den Fall eines spaeteren
		// erneuten Anzeigens.
		updateSampleQuestionsButtonVisibility( false );
		renderSampleQuestionsList( [] );
	}

	/**
	 * Fuegt EINEN Kandidaten sowohl currentCandidates (fuer
	 * collectCheckedCandidates() spaeter) als auch als Checkbox-Zeile im DOM
	 * hinzu - gemeinsam genutzt vom initialen Laden (renderCandidates(), alle
	 * Kandidaten auf einmal) UND von "Weitere Produkte suchen"
	 * (handleSearchResultClick(), ein einzelner Kandidat). candidate.category_name
	 * ist bereits aufgeloest (siehe loadCandidates()/ki_berater_ajax_search_causal_chain_products()
	 * in admin/causal-chain-page.php) - hier nur noch Anzeige, keine weitere
	 * Zuordnungslogik noetig.
	 */
	function appendCandidateRow( candidate ) {
		var container = document.getElementById( 'ki-berater-causal-chain-candidates' );
		if ( ! container ) {
			return;
		}

		var index = currentCandidates.length;
		currentCandidates.push( candidate );

		var label = document.createElement( 'label' );
		label.className = 'flex items-center gap-2 text-sm';

		var checkbox = document.createElement( 'input' );
		checkbox.type = 'checkbox';
		checkbox.className = 'ki-berater-causal-chain-candidate-checkbox size-4';
		checkbox.checked = true;
		checkbox.dataset.index = String( index );
		label.appendChild( checkbox );

		var labelText = candidate.category_name
			? ' ' + candidate.name + ' (' + candidate.category_name + ')'
			: ' ' + candidate.name;
		label.appendChild( document.createTextNode( labelText ) );

		container.appendChild( label );
	}

	/**
	 * Zwischenschritt VOR dem eigentlichen Entwurf: jeder
	 * Kandidat als eigene Checkbox-Zeile, Produktname + Herkunftskategorie
	 * sichtbar, anfaenglich alle angehakt.
	 */
	function renderCandidates( candidates ) {
		var container = document.getElementById( 'ki-berater-causal-chain-candidates' );
		var section = document.getElementById( 'ki-berater-causal-chain-candidates-section' );
		if ( ! container || ! section ) {
			return;
		}
		container.innerHTML = '';
		currentCandidates = [];

		candidates.forEach( function ( candidate ) {
			appendCandidateRow( candidate );
		} );

		section.style.display = 'block';

		// Alles bereits VOR
		// diesem Aufruf per syncCoverageGapCandidates() aufgeloeste (z. B.
		// weil loadCoverageHint() unabhaengig/parallel, siehe
		// handleSubcategoryChange(), schon frueher fertig wurde) jetzt
		// zusaetzlich in die gerade sichtbar werdende echte Liste
		// uebernehmen - dedupliziert ueber isDuplicateCandidate(), damit
		// nichts doppelt nachgeschlagen/angezeigt wird.
		coverageGapResolvedCandidates.forEach( function ( candidate ) {
			if ( ! isDuplicateCandidate( candidate ) ) {
				appendCandidateRow( candidate );
			}
		} );
	}

	/**
	 * Liest die angehakten Kandidaten aus dem DOM zurueck in vollstaendige
	 * ShopProductIn-Objekte (siehe admin/causal_chains.py) - der Checkbox-
	 * Index verweist auf currentCandidates, category_name wird dabei bewusst
	 * NICHT mitgeschickt, das ist nur ein Anzeige-Feld, kein Teil des von der
	 * Kern-API erwarteten Schemas.
	 */
	function collectCheckedCandidates() {
		var checkboxes = document.querySelectorAll( '.ki-berater-causal-chain-candidate-checkbox' );
		var checked = [];

		Array.prototype.forEach.call( checkboxes, function ( checkbox ) {
			if ( ! checkbox.checked ) {
				return;
			}
			var candidate = currentCandidates[ parseInt( checkbox.dataset.index, 10 ) ];
			if ( ! candidate ) {
				return;
			}
			checked.push( {
				sku: candidate.sku,
				vaterprodukt_id: candidate.vaterprodukt_id,
				name: candidate.name,
				attributes: candidate.attributes,
				price: candidate.price,
			} );
		} );

		return checked;
	}

	function isDuplicateCandidate( candidate ) {
		return currentCandidates.some( function ( existing ) {
			return existing.vaterprodukt_id === candidate.vaterprodukt_id;
		} );
	}

	/**
	 * Klick auf einen Suchtreffer: fuegt ihn der bestehenden Kandidaten-Liste
	 * hinzu (bereits angehakt, siehe appendCandidateRow()) - kein Duplikat,
	 * falls das Produkt (per vaterprodukt_id) schon in der Liste steht.
	 */
	function handleSearchResultClick( product ) {
		if ( isDuplicateCandidate( product ) ) {
			showStatusMessage( '"' + product.name + STR_PRODUCT_ALREADY_IN_LIST_SUFFIX, 'info', true );
			return;
		}

		appendCandidateRow( product );

		var resultsContainer = document.getElementById( 'ki-berater-causal-chain-search-results' );
		var searchInput = document.getElementById( 'ki-berater-causal-chain-search-input' );
		if ( resultsContainer ) {
			resultsContainer.innerHTML = '';
		}
		if ( searchInput ) {
			searchInput.value = '';
		}
	}

	function renderSearchResults( products ) {
		var container = document.getElementById( 'ki-berater-causal-chain-search-results' );
		if ( ! container ) {
			return;
		}
		container.innerHTML = '';

		if ( ! products.length ) {
			container.textContent = STR_NO_MATCHES;
			return;
		}

		products.forEach( function ( product ) {
			var button = document.createElement( 'button' );
			button.type = 'button';
			// button.tsx-Klassen (outline-Variante).
			button.className =
				'button ki-berater-causal-chain-search-result group/button flex w-full shrink-0 items-center justify-start rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none border-border bg-background hover:bg-muted hover:text-foreground h-8 gap-1.5 px-2.5 mb-1';
			button.textContent = product.category_name
				? product.name + ' (' + product.category_name + ')'
				: product.name;
			button.addEventListener( 'click', function () {
				handleSearchResultClick( product );
			} );
			container.appendChild( button );
		} );
	}

	function performProductSearch( term ) {
		var container = document.getElementById( 'ki-berater-causal-chain-search-results' );
		if ( container ) {
			container.textContent = STR_SEARCHING;
		}

		searchProducts( term )
			.then( function ( products ) {
				renderSearchResults( products );
			} )
			.catch( function ( error ) {
				if ( container ) {
					container.innerHTML = '';
				}
				showStatusMessage( STR_PRODUCT_SEARCH_FAILED_PREFIX + error.message, 'error', true );
			} );
	}

	/**
	 * Debounce (400ms) - loest erst nach einer kurzen
	 * Tippunterbrechung tatsaechlich eine Suche aus, nicht bei jedem
	 * einzelnen Tastenanschlag. Ab 3 Zeichen (SEARCH_MIN_LENGTH), darunter
	 * wird die Ergebnisliste nur geleert.
	 */
	function handleSearchInput( event ) {
		var term = event.target.value.trim();

		if ( searchDebounceTimer ) {
			window.clearTimeout( searchDebounceTimer );
			searchDebounceTimer = null;
		}

		if ( term.length < SEARCH_MIN_LENGTH ) {
			var container = document.getElementById( 'ki-berater-causal-chain-search-results' );
			if ( container ) {
				container.innerHTML = '';
			}
			return;
		}

		searchDebounceTimer = window.setTimeout( function () {
			performProductSearch( term );
		}, SEARCH_DEBOUNCE_MS );
	}

	function handleSubcategoryChange() {
		var select = document.getElementById( 'ki-berater-causal-chain-subcategory-select' );
		selectedSubcategoryId = select ? select.value : '';

		hideStatusMessage();
		clearStages();
		hideReprocessHint();

		var content = document.getElementById( 'ki-berater-causal-chain-content' );
		var coverageHint = document.getElementById( 'ki-berater-causal-chain-coverage-hint' );
		if ( coverageHint ) {
			coverageHint.style.display = 'none';
		}
		var coverageGapCandidatesBlock = document.getElementById( 'ki-berater-causal-chain-coverage-gap-candidates' );
		if ( coverageGapCandidatesBlock ) {
			coverageGapCandidatesBlock.style.display = 'none';
		}
		// Zuruecksetzen, damit performDraft() nicht versehentlich die
		// Luecken einer VORHER gewaehlten Subkategorie mitschickt - wird
		// gleich unten (loadCoverageHint()) fuer die neue Subkategorie
		// wieder befuellt.
		currentCoverageLuecken = [];
		coverageGapSkusAttempted = {};
		coverageGapResolvedCandidates = [];
		currentDraftSampleProducts = [];
		zeigeStapelEntwurfHinweis( false );

		if ( ! selectedSubcategoryId ) {
			if ( content ) {
				content.style.display = 'none';
			}
			return;
		}

		if ( content ) {
			content.style.display = 'block';
		}

		loadState();
		// Eigener, unabhaengiger Aufruf (nicht Teil von loadState()) - siehe
		// loadCoverageHint()-Docblock: eigener Fehlerkanal, blockiert die
		// eigentliche Kausalketten-Anzeige nicht.
		loadCoverageHint();
	}

	function loadState() {
		showStatusMessage( STR_LOADING_SAVED_STATE, 'info', false );

		fetchCausalChainState( selectedSubcategoryId )
			.then( function ( state ) {
				hideStatusMessage();
				renderState( state );
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_STATE_LOAD_FAILED_PREFIX + error.message, 'error', false );
			} );
	}

	/**
	 * Zwischenschritt: externe Kategorien ermitteln -> per
	 * AJAX Kandidaten holen (bereits round-robin verteilt, siehe
	 * admin/causal-chain-page.php) -> als Checkbox-Liste anzeigen. Aktiviert
	 * "Entwurf erstellen" erst NACH erfolgreichem Laden - vorher ist der
	 * Button sichtbar, aber deaktiviert (siehe showCandidateSelectionUi()).
	 * Ruft NICHT direkt POST /causal-chains/draft auf, das macht erst
	 * performDraft() nach der Haendler-Auswahl.
	 */
	function loadCandidates() {
		if ( ! selectedSubcategoryId ) {
			return;
		}

		var draftButton = document.getElementById( 'ki-berater-causal-chain-draft-button' );
		showStatusMessage( STR_LOADING_SAMPLE_PRODUCTS, 'info', false );

		var externalCategoriesById = {};

		fetchExternalCategories( selectedSubcategoryId )
			.then( function ( externalCategories ) {
				if ( ! externalCategories.length ) {
					throw new Error( STR_NO_WOOCOMMERCE_CATEGORIES_ASSIGNED );
				}

				externalCategories.forEach( function ( category ) {
					externalCategoriesById[ category.external_category_id ] = category.external_category_name;
				} );

				var categoryIds = externalCategories.map( function ( category ) {
					return category.external_category_id;
				} );

				return fetchSampleProducts( categoryIds );
			} )
			.then( function ( candidates ) {
				// category_name hier EINMAL aufloesen (statt bei jedem
				// Render erneut) - appendCandidateRow()/renderSearchResults()
				// lesen danach nur noch candidate.category_name, egal ob der
				// Kandidat aus dieser Kategorie-Abfrage oder aus "Weitere
				// Produkte suchen" stammt.
				candidates.forEach( function ( candidate ) {
					candidate.category_name = externalCategoriesById[ candidate.external_category_id ] || '';
				} );

				renderCandidates( candidates );

				if ( ! candidates.length ) {
					showStatusMessage( STR_NO_SAMPLE_PRODUCTS_FOUND, 'error', false );
					return;
				}

				hideStatusMessage();
				if ( draftButton ) {
					draftButton.disabled = false;
				}
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_SAMPLE_PRODUCTS_LOAD_FAILED_PREFIX + error.message, 'error', false );
			} );
	}

	/**
	 * Ausgeloest durch den (erst nach loadCandidates() aktivierten)
	 * "Entwurf erstellen"-Button - schickt AUSSCHLIESSLICH die angehakten
	 * Kandidaten an POST /causal-chains/draft.
	 *
	 * Schickt ZUSAETZLICH die bereits fuer diese Subkategorie geladenen
	 * Abdeckungs-Luecken (currentCoverageLuecken, siehe renderCoverageHint())
	 * automatisch mit - keine zusaetzliche Nutzerinteraktion noetig, die
	 * Daten liegen ja schon auf der Seite vor. Betrifft NICHT nur "Neu
	 * entwerfen" im engeren Sinn (der Klick dort loest lediglich die
	 * Kandidaten-Auswahl erneut aus, siehe handleRedraftButtonClick()) - der
	 * tatsaechliche POST /causal-chains/draft-Aufruf passiert immer erst
	 * hier, beim anschliessenden "Entwurf erstellen"-Klick. Fuer eine
	 * Subkategorie OHNE bestehende Kausalkette (allererster Entwurf) ist
	 * currentCoverageLuecken leer - draftCausalChain() laesst das Feld dann
	 * wie gewohnt weg, siehe dort.
	 *
	 * Der Feedback-Kontext kommt NICHT von hier - admin/
	 * causal_chains.py laedt die tatsaechlichen, anonymisierten Eintraege
	 * SERVERSEITIG frisch aus agent_feedback_kontext (siehe dort).
	 */
	function performDraft() {
		if ( ! selectedSubcategoryId ) {
			return;
		}

		var sampleProducts = collectCheckedCandidates();
		if ( ! sampleProducts.length ) {
			showStatusMessage( STR_PLEASE_SELECT_AT_LEAST_ONE_SAMPLE_PRODUCT, 'error', false );
			return;
		}

		// Dieselbe Auswahl fuer den spaeteren
		// POST /causal-chains/confirm-Aufruf vorhalten (siehe
		// currentDraftSampleProducts oben/handleSaveButtonClick()).
		currentDraftSampleProducts = sampleProducts;

		hideStatusMessage();
		hideReprocessHint();
		var draftButton = document.getElementById( 'ki-berater-causal-chain-draft-button' );
		var redraftButton = document.getElementById( 'ki-berater-causal-chain-redraft-button' );
		setButtonLoading( draftButton, true, STR_DRAFTING );
		setButtonLoading( redraftButton, true, STR_DRAFTING );
		// Sichtbar machen, dass die Checkbox-Filterung tatsaechlich greift -
		// sonst muesste man nur vermuten, ob wirklich nur die angehakten
		// Produkte mitgeschickt werden.
		showStatusMessage(
			STR_DRAFTING_WITH_PREFIX +
				sampleProducts.length +
				STR_DRAFTING_WITH_MIDDLE +
				currentCandidates.length +
				STR_DRAFTING_WITH_SUFFIX,
			'info',
			false
		);

		draftCausalChain( selectedSubcategoryId, sampleProducts, currentCoverageLuecken )
			.then( function ( draft ) {
				hideStatusMessage();
				renderDraft( draft );
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_DRAFT_FAILED_PREFIX + error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( draftButton, false );
				setButtonLoading( redraftButton, false );
			} );
	}

	function handleDraftButtonClick() {
		performDraft();
	}

	/**
	 * "Neu entwerfen" verwirft die aktuelle (ggf. noch nicht gespeicherte)
	 * Ansicht nach Rueckfrage und startet den Kandidaten-Auswahl-Schritt
	 * erneut - der bereits gespeicherte Stand in Supabase bleibt
	 * davon unberuehrt, bis erneut "Speichern" geklickt wird.
	 */
	function handleRedraftButtonClick() {
		if (
			! window.confirm(
				STR_CONFIRM_REDRAFT
			)
		) {
			return;
		}

		var versionInfo = document.getElementById( 'ki-berater-causal-chain-version-info' );
		var emptyHint = document.getElementById( 'ki-berater-causal-chain-empty-hint' );
		if ( versionInfo ) {
			versionInfo.textContent = '';
		}
		if ( emptyHint ) {
			emptyHint.style.display = 'block';
		}
		hideReprocessHint();

		showCandidateSelectionUi();
		loadCandidates();
	}

	function handleSaveButtonClick() {
		if ( ! selectedSubcategoryId ) {
			return;
		}

		var kausalkette = collectEditedKausalkette();
		if ( ! kausalkette.length ) {
			showStatusMessage( STR_NO_CAUSAL_CHAIN_TO_SAVE, 'error', false );
			return;
		}

		hideStatusMessage();
		var saveButton = document.getElementById( 'ki-berater-causal-chain-save-button' );
		setButtonLoading( saveButton, true, STR_SAVING );

		// currentQuellen kommt aus dem geladenen/entworfenen Zustand (siehe
		// renderState()/renderDraft()), nicht aus einem Formularfeld - das
		// Feld ist reiner Anzeigetext (siehe causal-chain-page.php).
		// Preistoleranz-Felder werden hier direkt aus dem DOM gelesen -
		// anders als currentQuellen gibt es dafuer keinen separaten
		// JS-Zustand, sie sind ja selbst schon direkt editierbare
		// Eingabefelder (siehe setPreistoleranzInputs()).
		var untenInput = document.getElementById( 'ki-berater-causal-chain-preistoleranz-unten' );
		var obenInput = document.getElementById( 'ki-berater-causal-chain-preistoleranz-oben' );
		var preistoleranzUnten = untenInput ? parseInt( untenInput.value, 10 ) : -30;
		var preistoleranzOben = obenInput ? parseInt( obenInput.value, 10 ) : 10;
		if ( isNaN( preistoleranzUnten ) ) {
			preistoleranzUnten = -30;
		}
		if ( isNaN( preistoleranzOben ) ) {
			preistoleranzOben = 10;
		}

		// Zwischengespeichert, weil der zweite .then() unten
		// (fetchCausalChainState()) das JSON von confirmCausalChain() sonst
		// nicht mehr sehen wuerde (jedes .then() bekommt nur den Rueckgabewert
		// des UNMITTELBAR vorherigen).
		var confirmResult;

		confirmCausalChain(
			selectedSubcategoryId,
			kausalkette,
			currentQuellen,
			preistoleranzUnten,
			preistoleranzOben,
			currentDraftSampleProducts
		)
			.then( function ( result ) {
				confirmResult = result;
				// State neu laden statt lokal hochzuzaehlen - der Server
				// kennt die tatsaechliche neue Versionsnummer (gleiches
				// Prinzip wie handleConfirmClick() in category-analysis.js).
				return fetchCausalChainState( selectedSubcategoryId );
			} )
			.then( function ( state ) {
				renderState( state );
				showStatusMessage( STR_CAUSAL_CHAIN_SAVED_PREFIX + state.version + ').', 'success', true );
				// Diese Subkategorie hat jetzt (ggf. erstmals) eine bestaetigte
				// Kausalkette - "Noch offen"-Uebersicht muss das widerspiegeln.
				loadOpenOverview();
				// Navigations-Hinweis (siehe causal-chain-page.php, VEREINFACHT):
				// bietet zusaetzlich zur obigen Erfolgsmeldung einen direkten
				// Sprung zur Produktabdeckung-Seite an - die eigentliche
				// "Produkte basieren noch auf der vorherigen Version"-Erklaerung
				// zeigt deren eigener, dauerhafter
				// Hinweisblock (#ki-berater-content-outdated-overview).
				showReprocessHint();
				// Stapel-Entwurf: die Freigabe hat den Entwurf serverseitig
				// geloescht - Pruefliste und "Naechster Entwurf" neu laden.
				zeigeStapelEntwurfHinweis( false );
				ladeEntwuerfe();
				// Siehe coverageHintUpdateFromConfirmResult() fuer die Begruendung
				// (null = unveraendert lassen). Ruft den
				// bereits bestehenden Rendering-Mechanismus (renderCoverageHint(),
				// sonst nur ueber loadCoverageHint()/fetchCoverageCheck()
				// erreicht) direkt mit dem frischen Ergebnis erneut auf - KEIN
				// erneuter GET /causal-chains/coverage-check-Aufruf, dessen
				// zuletzt gespeicherte Zeile vom Cron/einem manuellen Check
				// stammt und mit DIESEM Speichern nichts zu tun haette.
				var coverageHintUpdate = coverageHintUpdateFromConfirmResult( confirmResult );
				if ( coverageHintUpdate ) {
					renderCoverageHint( coverageHintUpdate );
				}
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_SAVE_FAILED_PREFIX + error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( saveButton, false );
			} );
	}

	/**
	 * Siehe generateSampleQuestions() oben - laeuft NUR fuer die
	 * aktuell ausgewaehlte (bereits bestaetigte) Subkategorie.
	 *
	 * Der Button bleibt IMMER sichtbar (siehe
	 * shouldShowGenerateSampleQuestionsButton()) - ein Klick ERSETZT
	 * stattdessen die angezeigte Liste direkt mit der Server-Antwort
	 * (result.fragen), OHNE dafuer auf einen erneuten GET
	 * /causal-chains/state-Roundtrip zu warten (gleiches "sofortiges
	 * lokales Feedback"-Prinzip wie handleTonalitySaveClick() in
	 * js/settings.js) - ein erneuter Subkategorie-Wechsel/Seiten-Reload
	 * laedt den tatsaechlichen Stand ueber renderState() ohnehin korrekt
	 * neu. Der automatische Weg (Neu-Generierung bei
	 * jedem "Speichern") bleibt unveraendert bestehen - beide Wege
	 * funktionieren nebeneinander.
	 */
	function handleGenerateSampleQuestionsButtonClick() {
		if ( ! selectedSubcategoryId ) {
			return;
		}

		hideStatusMessage();
		var button = document.getElementById( 'ki-berater-causal-chain-generate-sample-questions-button' );
		setButtonLoading( button, true, STR_GENERATING );

		generateSampleQuestions( selectedSubcategoryId )
			.then( function ( result ) {
				renderSampleQuestionsList( result.fragen );
				showStatusMessage(
					result.fragen.length + STR_SAMPLE_QUESTIONS_GENERATED_SUFFIX,
					'success',
					true
				);
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_QUESTION_GENERATION_FAILED_PREFIX + error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( button, false );
			} );
	}

	// -----------------------------------------------------------------------
	// Stapel-Entwurf (Entscheidung DT im Chat 30.11.2026): Entwuerfe fuer
	// alle offenen Subkategorien in EINEM Aufruf (POST
	// /causal-chains/draft-batch). Die Kern-API entwirft im Hintergrund und
	// speichert die Entwuerfe zwischen - die Seite darf dabei geschlossen
	// werden. Die Freigabe bleibt bewusst EINZELN: jede Kette wird ueber die
	// Pruefliste geoeffnet, ggf. angepasst und mit "Speichern" freigegeben.
	// Es gibt absichtlich kein "alle freigeben".
	//
	// Die Beispielprodukte stellt wie im Einzelweg WordPress zusammen (gleiche
	// AJAX-Aktion, bereits ueber die Kategorien verteilt), hier aber ohne
	// Haendler-Auswahl: die ersten STAPEL_MAX_PRODUKTE Kandidaten.
	// -----------------------------------------------------------------------
	var STR_BATCH_BUTTON = strings.batchButton || 'Create drafts for all open subcategories';
	var STR_BATCH_COLLECTING_PREFIX = strings.batchCollectingPrefix || 'Collecting example products: ';
	var STR_BATCH_STARTED =
		strings.batchStarted ||
		'The drafts are being created in the background. You can leave this page - the review list updates itself.';
	var STR_BATCH_ALREADY_RUNNING =
		strings.batchAlreadyRunning ||
		'Drafts are already being created for this shop. Please wait until they are finished.';
	var STR_BATCH_FAILED = strings.batchFailed || 'The batch draft could not be started (HTTP ';
	var STR_BATCH_NOTHING_TO_DO = strings.batchNothingToDo || 'All open subcategories already have a draft.';
	var STR_BATCH_SKIPPED_PREFIX =
		strings.batchSkippedPrefix || 'Skipped because no example products were found: ';
	var STR_BATCH_SKIPPED_SUFFIX = strings.batchSkippedSuffix || '. Please create these drafts individually.';
	var STR_BATCH_SUMMARY_READY = strings.batchSummaryReady || 'Ready for review: ';
	var STR_BATCH_SUMMARY_RUNNING = strings.batchSummaryRunning || 'Still being drafted: ';
	var STR_BATCH_SUMMARY_FAILED = strings.batchSummaryFailed || 'Failed: ';
	var STR_REVIEW_DRAFT = strings.reviewDraft || 'Review';
	var STR_DRAFT_STATUS_WAITING = strings.draftStatusWaiting || 'waiting';
	var STR_DRAFT_STATUS_RUNNING = strings.draftStatusRunning || 'being drafted';
	var STR_DRAFT_STATUS_READY = strings.draftStatusReady || 'draft ready';
	var STR_DRAFT_STATUS_FAILED = strings.draftStatusFailed || 'failed - please create this draft individually';
	var STR_DISCARD_FAILED = strings.discardFailed || 'The draft could not be discarded (HTTP ';
	var STR_DRAFT_DISCARDED = strings.draftDiscarded || 'Draft discarded.';
	var STR_DRAFTS_LOAD_FAILED = strings.draftsLoadFailed || 'The drafts could not be loaded (HTTP ';

	/**
	 * Reine Funktion: offene Subkategorien (ohne bestaetigte Kausalkette), die
	 * in einen neuen Stapel gehoeren - also noch keinen Entwurf haben oder
	 * deren letzter Versuch fehlgeschlagen ist.
	 */
	function stapelKandidaten( overviewItems, entwuerfe ) {
		return ( overviewItems || [] ).filter( function ( item ) {
			if ( item.version !== null && item.version !== undefined ) {
				return false;
			}
			var entwurf = ( entwuerfe || {} )[ item.subcategory_id ];
			return ! entwurf || entwurf.status === 'fehler';
		} );
	}

	/** Reine Funktion: laeuft fuer diesen Shop noch ein Stapel? */
	function stapelLaeuft( entwuerfe ) {
		return Object.keys( entwuerfe || {} ).some( function ( id ) {
			var status = entwuerfe[ id ].status;
			return status === 'wartet' || status === 'laeuft';
		} );
	}

	/**
	 * Reine Funktion: naechster pruefbereiter Entwurf (alphabetisch nach
	 * Subkategorie-Name), ausser der gerade angezeigten Subkategorie.
	 */
	function naechsterFertigerEntwurf( entwuerfe, ausserId, nameById ) {
		var namen = nameById || {};
		var ids = Object.keys( entwuerfe || {} ).filter( function ( id ) {
			return id !== ausserId && entwuerfe[ id ].status === 'fertig';
		} );
		ids.sort( function ( a, b ) {
			return String( namen[ a ] || a ).localeCompare( String( namen[ b ] || b ) );
		} );
		return ids.length ? ids[ 0 ] : null;
	}

	/** Reine Funktion: Zaehlung fuer die Zusammenfassung der Pruefliste. */
	function stapelZusammenfassung( entwuerfe ) {
		var zaehlung = { fertig: 0, laufend: 0, fehler: 0 };
		Object.keys( entwuerfe || {} ).forEach( function ( id ) {
			var status = entwuerfe[ id ].status;
			if ( status === 'fertig' ) {
				zaehlung.fertig++;
			} else if ( status === 'fehler' ) {
				zaehlung.fehler++;
			} else {
				zaehlung.laufend++;
			}
		} );
		return zaehlung;
	}

	/**
	 * GET /causal-chains/entwuerfe. Liefert null, wenn die Kern-API den
	 * Endpunkt noch nicht kennt (404, Fassung vor v1.9.0) - die Seite
	 * arbeitet dann unveraendert ohne Stapel weiter.
	 */
	function fetchEntwuerfe() {
		return fetch( apiUrl + '/causal-chains/entwuerfe?tenant_id=' + encodeURIComponent( tenantId ), {
			headers: { 'X-Tenant-Secret': apiSecret },
		} ).then( function ( response ) {
			if ( response.status === 404 ) {
				return null;
			}
			if ( ! response.ok ) {
				throw new Error( STR_DRAFTS_LOAD_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	function starteStapel( eintraege ) {
		return fetch( apiUrl + '/causal-chains/draft-batch', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( { tenant_id: tenantId, eintraege: eintraege, sprache: sprache } ),
		} ).then( function ( response ) {
			if ( response.status === 409 ) {
				throw new Error( STR_BATCH_ALREADY_RUNNING );
			}
			if ( ! response.ok ) {
				throw new Error( STR_BATCH_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	function verwirfEntwurf( subcategoryId ) {
		return fetch(
			apiUrl +
				'/causal-chains/entwuerfe/' +
				encodeURIComponent( subcategoryId ) +
				'?tenant_id=' +
				encodeURIComponent( tenantId ),
			{ method: 'DELETE', headers: { 'X-Tenant-Secret': apiSecret } }
		).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_DISCARD_FAILED + response.status + ').' );
			}
		} );
	}

	function ladeEntwuerfe() {
		return fetchEntwuerfe()
			.then( function ( liste ) {
				stapelVerfuegbar = liste !== null;
				currentEntwuerfe = {};
				( liste || [] ).forEach( function ( entwurf ) {
					currentEntwuerfe[ entwurf.subcategory_id ] = entwurf;
				} );
				renderPruefliste();
				updateStapelButton();
				updateNaechsterButton();
				planeStapelAbfrage();
			} )
			.catch( function () {
				// Nicht fatal - wie loadOpenOverview(): die Pruefliste ist ein
				// Zusatz, der Einzelweg funktioniert unabhaengig davon.
			} );
	}

	function planeStapelAbfrage() {
		if ( stapelPollTimer || ! stapelLaeuft( currentEntwuerfe ) ) {
			return;
		}
		stapelPollTimer = setTimeout( function () {
			stapelPollTimer = null;
			ladeEntwuerfe();
		}, STAPEL_POLL_INTERVAL_MS );
	}

	function updateStapelButton() {
		var container = document.getElementById( 'ki-berater-causal-chain-batch' );
		var button = document.getElementById( 'ki-berater-causal-chain-batch-button' );
		if ( ! container || ! button ) {
			return;
		}
		var anzahl = stapelKandidaten( lastOverviewItems, currentEntwuerfe ).length;
		var sichtbar = stapelVerfuegbar && anzahl > 0 && ! stapelLaeuft( currentEntwuerfe );
		container.style.display = sichtbar ? 'block' : 'none';
		if ( sichtbar && ! button.disabled ) {
			button.textContent = STR_BATCH_BUTTON + ' (' + anzahl + ')';
		}
	}

	function statusText( entwurf ) {
		if ( entwurf.status === 'fertig' ) {
			return STR_DRAFT_STATUS_READY;
		}
		if ( entwurf.status === 'fehler' ) {
			return STR_DRAFT_STATUS_FAILED;
		}
		return entwurf.status === 'laeuft' ? STR_DRAFT_STATUS_RUNNING : STR_DRAFT_STATUS_WAITING;
	}

	function renderPruefliste() {
		var container = document.getElementById( 'ki-berater-causal-chain-review' );
		var list = document.getElementById( 'ki-berater-causal-chain-review-list' );
		var summary = document.getElementById( 'ki-berater-causal-chain-review-summary' );
		if ( ! container || ! list ) {
			return;
		}

		list.innerHTML = '';
		var ids = Object.keys( currentEntwuerfe ).filter( function ( id ) {
			// Nur Subkategorien, die es (noch) gibt.
			return subcategoryNameById[ id ] !== undefined;
		} );
		if ( ! ids.length ) {
			container.style.display = 'none';
			return;
		}
		ids.sort( function ( a, b ) {
			return String( subcategoryNameById[ a ] ).localeCompare( String( subcategoryNameById[ b ] ) );
		} );

		ids.forEach( function ( id ) {
			var entwurf = currentEntwuerfe[ id ];
			var listItem = document.createElement( 'li' );
			listItem.className = 'flex items-center gap-2';
			var text = document.createElement( 'span' );
			text.textContent = subcategoryNameById[ id ] + ' - ' + statusText( entwurf );
			listItem.appendChild( text );
			if ( entwurf.status === 'fertig' ) {
				var button = document.createElement( 'button' );
				button.type = 'button';
				button.className = 'button button-small';
				button.textContent = STR_REVIEW_DRAFT;
				button.addEventListener( 'click', function () {
					oeffneEntwurf( id );
				} );
				listItem.appendChild( button );
			}
			list.appendChild( listItem );
		} );

		if ( summary ) {
			var zaehlung = stapelZusammenfassung( currentEntwuerfe );
			var teile = [ STR_BATCH_SUMMARY_READY + zaehlung.fertig ];
			if ( zaehlung.laufend ) {
				teile.push( STR_BATCH_SUMMARY_RUNNING + zaehlung.laufend );
			}
			if ( zaehlung.fehler ) {
				teile.push( STR_BATCH_SUMMARY_FAILED + zaehlung.fehler );
			}
			summary.textContent = teile.join( ' · ' );
		}
		container.style.display = 'block';
	}

	function oeffneEntwurf( subcategoryId ) {
		var select = document.getElementById( 'ki-berater-causal-chain-subcategory-select' );
		if ( ! select ) {
			return;
		}
		select.value = subcategoryId;
		handleSubcategoryChange();
		var content = document.getElementById( 'ki-berater-causal-chain-content' );
		if ( content && typeof content.scrollIntoView === 'function' ) {
			content.scrollIntoView( { behavior: 'smooth', block: 'start' } );
		}
	}

	function zeigeStapelEntwurfHinweis( sichtbar ) {
		aktuellerEntwurfAusStapel = sichtbar;
		var hinweis = document.getElementById( 'ki-berater-causal-chain-batch-draft-hint' );
		var verwerfenButton = document.getElementById( 'ki-berater-causal-chain-discard-draft-button' );
		if ( hinweis ) {
			hinweis.style.display = sichtbar ? 'block' : 'none';
		}
		if ( verwerfenButton ) {
			verwerfenButton.style.display = sichtbar ? '' : 'none';
		}
		updateNaechsterButton();
	}

	function updateNaechsterButton() {
		var button = document.getElementById( 'ki-berater-causal-chain-next-draft-button' );
		if ( ! button ) {
			return;
		}
		var naechster = naechsterFertigerEntwurf( currentEntwuerfe, selectedSubcategoryId, subcategoryNameById );
		button.style.display = naechster && selectedSubcategoryId ? '' : 'none';
	}

	function handleNaechsterEntwurfClick() {
		var naechster = naechsterFertigerEntwurf( currentEntwuerfe, selectedSubcategoryId, subcategoryNameById );
		if ( naechster ) {
			oeffneEntwurf( naechster );
		}
	}

	function handleEntwurfVerwerfenClick() {
		if ( ! selectedSubcategoryId || ! aktuellerEntwurfAusStapel ) {
			return;
		}
		var subcategoryId = selectedSubcategoryId;
		var button = document.getElementById( 'ki-berater-causal-chain-discard-draft-button' );
		setButtonLoading( button, true );
		verwirfEntwurf( subcategoryId )
			.then( function () {
				delete currentEntwuerfe[ subcategoryId ];
				zeigeStapelEntwurfHinweis( false );
				showStatusMessage( STR_DRAFT_DISCARDED, 'success', true );
				clearStages();
				loadState();
				ladeEntwuerfe();
			} )
			.catch( function ( error ) {
				showStatusMessage( error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( button, false );
			} );
	}

	/**
	 * Holt NACHEINANDER (nicht parallel - schont den Shop-Server) je
	 * Subkategorie die Beispielprodukte. Subkategorien ohne zugeordnete
	 * Kategorien oder ohne Produkte werden uebersprungen und gezaehlt.
	 */
	function sammleStapelEintraege( kandidaten, onFortschritt ) {
		var eintraege = [];
		var uebersprungen = 0;
		var kette = Promise.resolve();

		kandidaten.forEach( function ( item, index ) {
			kette = kette.then( function () {
				onFortschritt( index + 1, kandidaten.length );
				return fetchExternalCategories( item.subcategory_id )
					.then( function ( kategorien ) {
						if ( ! kategorien.length ) {
							return [];
						}
						return fetchSampleProducts(
							kategorien.map( function ( kategorie ) {
								return kategorie.external_category_id;
							} )
						);
					} )
					.catch( function () {
						return [];
					} )
					.then( function ( produkte ) {
						var auswahl = ( produkte || [] ).slice( 0, STAPEL_MAX_PRODUKTE ).map( function ( produkt ) {
							return {
								sku: produkt.sku,
								vaterprodukt_id: produkt.vaterprodukt_id,
								name: produkt.name,
								attributes: produkt.attributes,
								price: produkt.price,
							};
						} );
						if ( auswahl.length ) {
							eintraege.push( { subcategory_id: item.subcategory_id, sample_products: auswahl } );
						} else {
							uebersprungen++;
						}
					} );
			} );
		} );

		return kette.then( function () {
			return { eintraege: eintraege, uebersprungen: uebersprungen };
		} );
	}

	function handleStapelButtonClick() {
		var kandidaten = stapelKandidaten( lastOverviewItems, currentEntwuerfe );
		if ( ! kandidaten.length ) {
			showStatusMessage( STR_BATCH_NOTHING_TO_DO, 'info', true );
			return;
		}

		var button = document.getElementById( 'ki-berater-causal-chain-batch-button' );
		hideStatusMessage();
		setButtonLoading( button, true, STR_BATCH_COLLECTING_PREFIX );

		var uebersprungenHinweis = '';
		sammleStapelEintraege( kandidaten, function ( nummer, gesamt ) {
			if ( button ) {
				button.textContent = STR_BATCH_COLLECTING_PREFIX + nummer + ' / ' + gesamt;
			}
		} )
			.then( function ( ergebnis ) {
				if ( ergebnis.uebersprungen ) {
					uebersprungenHinweis =
						' ' + STR_BATCH_SKIPPED_PREFIX + ergebnis.uebersprungen + STR_BATCH_SKIPPED_SUFFIX;
				}
				if ( ! ergebnis.eintraege.length ) {
					throw new Error( uebersprungenHinweis.trim() );
				}
				return starteStapel( ergebnis.eintraege );
			} )
			.then( function () {
				showStatusMessage( STR_BATCH_STARTED + uebersprungenHinweis, 'success', false );
				return ladeEntwuerfe();
			} )
			.catch( function ( error ) {
				showStatusMessage( error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( button, false );
				updateStapelButton();
			} );
	}

	if ( typeof document !== 'undefined' ) {
		document.addEventListener( 'DOMContentLoaded', function () {
			var select = document.getElementById( 'ki-berater-causal-chain-subcategory-select' );
			var draftButton = document.getElementById( 'ki-berater-causal-chain-draft-button' );
			var redraftButton = document.getElementById( 'ki-berater-causal-chain-redraft-button' );
			var saveButton = document.getElementById( 'ki-berater-causal-chain-save-button' );
			var searchInput = document.getElementById( 'ki-berater-causal-chain-search-input' );
			var generateSampleQuestionsButton = document.getElementById(
				'ki-berater-causal-chain-generate-sample-questions-button'
			);

			if ( select ) {
				select.addEventListener( 'change', handleSubcategoryChange );
			}
			if ( draftButton ) {
				draftButton.addEventListener( 'click', handleDraftButtonClick );
			}
			if ( redraftButton ) {
				redraftButton.addEventListener( 'click', handleRedraftButtonClick );
			}
			if ( saveButton ) {
				saveButton.addEventListener( 'click', handleSaveButtonClick );
			}
			if ( searchInput ) {
				searchInput.addEventListener( 'input', handleSearchInput );
			}
			if ( generateSampleQuestionsButton ) {
				generateSampleQuestionsButton.addEventListener( 'click', handleGenerateSampleQuestionsButtonClick );
			}

			var stapelButton = document.getElementById( 'ki-berater-causal-chain-batch-button' );
			var naechsterButton = document.getElementById( 'ki-berater-causal-chain-next-draft-button' );
			var verwerfenButton = document.getElementById( 'ki-berater-causal-chain-discard-draft-button' );
			if ( stapelButton ) {
				stapelButton.addEventListener( 'click', handleStapelButtonClick );
			}
			if ( naechsterButton ) {
				naechsterButton.addEventListener( 'click', handleNaechsterEntwurfClick );
			}
			if ( verwerfenButton ) {
				verwerfenButton.addEventListener( 'click', handleEntwurfVerwerfenClick );
			}

			loadSubcategories();
			loadOpenOverview();
			ladeEntwuerfe();

			// Erneut laden bei jedem Tab-Wechsel (siehe js/tabs.js): sonst zeigt
			// dieser Tab nach einem rein client-seitigen Wechsel weiterhin den Stand
			// von VOR einer zwischenzeitlich in "Kategorien-Analyse" bestaetigten
			// Analyse. loadSubcategories()/loadOpenOverview() sind beide
			// idempotent (bauen Auswahl/Uebersicht jedes Mal komplett neu aus der
			// Server-Antwort auf) - ein erneuter Aufruf bei JEDEM Wechsel ist
			// deshalb gefahrlos.
			if ( typeof document.addEventListener === 'function' ) {
				document.addEventListener( 'ki-berater-tab-activated', function ( event ) {
					if ( event.detail && event.detail.panelId === 'ki-berater-tab-panel-causal-chain' ) {
						loadSubcategories();
						loadOpenOverview();
						ladeEntwuerfe();
					}
				} );
			}
		} );
	}

	// Fuer Tests (Node, kein Browser/Build-Step) - reine Funktion ohne
	// DOM-Zugriff, siehe dtpm-ai-sale-assistant-woocommerce/tests/category-analysis.test.js
	// fuer dasselbe Muster und tests/causal-chain.test.js fuer diesen Test.
	// findStageHeading() ebenfalls DOM-frei - braucht nur das Stufen-Objekt,
	// kein echtes Element. shouldShowGenerateSampleQuestionsButton() ebenso.
	if ( typeof module !== 'undefined' && module.exports ) {
		module.exports = {
			coverageHintUpdateFromConfirmResult: coverageHintUpdateFromConfirmResult,
			findStageHeading: findStageHeading,
			stageHeadings: stageHeadings,
			shouldShowGenerateSampleQuestionsButton: shouldShowGenerateSampleQuestionsButton,
			stapelKandidaten: stapelKandidaten,
			naechsterFertigerEntwurf: naechsterFertigerEntwurf,
			stapelZusammenfassung: stapelZusammenfassung,
			stapelLaeuft: stapelLaeuft,
		};
	}
} )();
