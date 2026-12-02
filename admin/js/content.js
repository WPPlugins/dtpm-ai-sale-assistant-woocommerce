/**
 * Produktabdeckung-Seite (Embedding-Grundlage auf Basis der
 * Kausalketten). Analog zu js/causal-chain.js
 * aufgebaut (gleiche Status-Message-Funktionen, gleicher Ladezustands-Stil
 * per setButtonLoading(), gleiches fetchSubcategories()/
 * fetchExternalCategories()-Muster - bewusst dupliziert, nicht importiert,
 * kein Build-Step im Plugin).
 *
 * Ablauf: Subkategorie waehlen -> GET /causal-chains/state pruefen (ohne
 * bestaetigte Kausalkette kein Fortschritt moeglich) -> externe
 * Kategorien ermitteln -> ALLE zugeordneten Produkte per WP-AJAX laden (siehe
 * admin/content-page.php, KEIN Limit anders als bei den Kausalketten-
 * Kandidaten) -> gegen GET /content/state abgleichen -> "X von Y Produkten
 * verarbeitet".
 *
 * "Verbleibende verarbeiten"/"Alle neu verarbeiten" rufen EINMALIG
 * POST /content/process-subcategory mit der KOMPLETTEN (verbleibenden bzw.
 * vollstaendigen) Produktliste auf - die Kern-API startet die eigentliche
 * Paeckchen-Verarbeitung serverseitig als Hintergrund-Task
 * (admin/content.py, process_all_products()) und antwortet SOFORT, ohne auf
 * Fertigstellung zu warten. Diese Seite steuert die Verarbeitung selbst
 * NICHT - sie pollt nur alle POLL_INTERVAL_MS GET /content/state, um den
 * Fortschritt anzuzeigen, SOLANGE die Seite offen bleibt. Schliessen des
 * Tabs bricht die Hintergrundverarbeitung NICHT ab (laeuft serverseitig
 * unabhaengig weiter) - ein Neustart des uvicorn-Prozesses dagegen schon
 * (siehe admin/content.py, Modul-Docstring: FastAPI BackgroundTasks sind ein
 * bewusst einfacherer Zwischenschritt zu einer echten Job Queue).
 *
 * "Alle neu verarbeiten" schickt die VOLLSTAENDIGE Produktliste an POST
 * /content/process-subcategory, OHNE vorher zu loeschen -
 * process_all_products() (admin/content.py) entscheidet serverseitig selbst
 * je Produkt (per WooCommerce date_modified_gmt gegen das gespeicherte
 * product_embeddings.updated_at), ob es tatsaechlich neu verarbeitet werden
 * muss - unveraenderte Produkte bleiben unangetastet, kein unnoetiger
 * Claude-/Mistral-Aufruf dafuer.
 *
 * "Force: alle vollstaendig neu verarbeiten" ist der Vollstaendig-Fall:
 * loescht zuerst per DELETE
 * /content/{subcategory_id} ALLE bestehenden product_embeddings-Zeilen
 * (siehe admin/content.py, reset_content()) - erst dadurch kann sich die
 * Dimensions-Fixierung (core/tracking/content_draft.py, fixed_dimensions)
 * bei einer neuen Kausalketten-Version neu etablieren, statt an der alten
 * Version festzuhalten - und startet danach dieselbe Hintergrundverarbeitung
 * fuer ALLE Produkte, die serverseitige Inkrementell-Pruefung findet dann
 * mangels gespeichertem Stand ohnehin jedes Produkt als "muss verarbeitet
 * werden" wieder. Fuer den Fall, dass sich die Kausalkette selbst geaendert
 * hat und ALLE Produkte unabhaengig von ihrem eigenen Aenderungsdatum neu
 * bewertet werden muessen.
 *
 * renderOutdatedOverview() zeigt einen DAUERHAFTEN Hinweisblock
 * (analog zur "Noch offen"-Uebersicht) fuer jede Subkategorie, deren
 * bereits verarbeitete Produkte laut admin/content.py (GET
 * /content/overview) ueberwiegend noch auf einer AELTEREN
 * Kausalketten-Version basieren als der aktuell aktiven.
 */
( function () {
	'use strict';

	var config = ( typeof window !== 'undefined' && window.kiBeraterContentConfig ) || {};
	var apiUrl = config.apiUrl || 'https://api.dt-pm.eu';
	var tenantId = config.tenantId || '';
	// X-Tenant-Secret: NUR fuer die tenant_id-
	// tragenden Kern-API-Aufrufe dieser Datei noetig (GET /subcategories,
	// POST /content/process-subcategory, GET /content/overview) - die
	// uebrigen Aufrufe hier nehmen subcategory_id entgegen.
	var apiSecret = config.apiSecret || '';
	var ajaxUrl = config.ajaxUrl || '';
	var ajaxFetchProductsAction = config.fetchProductsAction || 'ki_berater_fetch_content_products';
	var ajaxFetchProductsNonce = config.fetchProductsNonce || '';
	// Varianten-Attribut-Klassifizierung - siehe fetchVariationAttributeSamples() unten.
	var ajaxFetchVariationAttributeSamplesAction =
		config.fetchVariationAttributeSamplesAction || 'ki_berater_fetch_variation_attribute_samples';
	var ajaxFetchVariationAttributeSamplesNonce = config.fetchVariationAttributeSamplesNonce || '';

	// ALLE sichtbaren Text-Literale kommen aus admin/content-page.php
	// (dort __()-gewrappt) - siehe frontend/js/chat-widget.js fuer dieselbe
	// Begruendung/dasselbe Muster. Reine Notfall-Fallbacks unten.
	var strings = config.strings || {};
	var STR_SUBCATEGORIES_LOAD_FAILED = strings.subcategoriesLoadFailed || 'Subcategories could not be loaded (HTTP ';
	var STR_CAUSAL_CHAIN_STATE_LOAD_FAILED =
		strings.causalChainStateLoadFailed || 'Causal chain status could not be loaded (HTTP ';
	var STR_RELATED_CATEGORIES_LOAD_FAILED =
		strings.relatedCategoriesLoadFailed || 'Related categories could not be loaded (HTTP ';
	var STR_PROCESSING_STATE_LOAD_FAILED =
		strings.processingStateLoadFailed || 'Processing status could not be loaded (HTTP ';
	var STR_VARIATION_ATTRIBUTES_LOAD_FAILED =
		strings.variationAttributesLoadFailed || 'Variation attributes could not be loaded (HTTP ';
	var STR_VARIATION_ATTRIBUTES_LOAD_FAILED_GENERIC =
		strings.variationAttributesLoadFailedGeneric || 'Variation attributes could not be loaded.';
	var STR_CLASSIFICATION_STATE_LOAD_FAILED =
		strings.classificationStateLoadFailed || 'Classification status could not be loaded (HTTP ';
	var STR_ANALYSIS_START_FAILED = strings.analysisStartFailed || 'Analysis could not be started (HTTP ';
	var STR_CONFIRMATION_SAVE_FAILED = strings.confirmationSaveFailed || 'Confirmation could not be saved (HTTP ';
	var STR_PRODUCTS_LOAD_FAILED = strings.productsLoadFailed || 'Products could not be loaded (HTTP ';
	var STR_PRODUCTS_LOAD_FAILED_GENERIC = strings.productsLoadFailedGeneric || 'Products could not be loaded.';
	var STR_PROCESSING_START_FAILED = strings.processingStartFailed || 'Processing could not be started (HTTP ';
	var STR_RESET_FAILED = strings.resetFailed || 'Reset failed (HTTP ';
	var STR_PLEASE_SELECT = strings.pleaseSelect || 'Please select...';
	var STR_STANDALONE_VARIANT = strings.standaloneVariant || 'Standalone variant (recommended individually)';
	var STR_ORDER_OPTION_ONLY = strings.orderOptionOnly || 'Order option only (customer chooses at checkout)';
	// Tooltip-Text fuer das Varianten-Gate - siehe renderVariationGateRow() unten.
	var STR_VARIATION_GATE_TOOLTIP =
		strings.variationGateTooltip ||
		'Choose "Standalone variant" if the values are different enough to recommend separately in the chat (e.g. different scents or materials). Choose "Order option only" if it\'s just a checkout choice with no advisory relevance (e.g. a color option or package size that doesn\'t change which product fits the customer).';
	var STR_CREATING_SUGGESTION = strings.creatingSuggestion || 'Creating suggestion...';
	var STR_SUGGESTION_CREATE_FAILED_PREFIX =
		strings.suggestionCreateFailedPrefix || 'Suggestion could not be created: ';
	var STR_SAVING = strings.saving || 'Saving...';
	var STR_CONFIRMATION_FAILED_PREFIX = strings.confirmationFailedPrefix || 'Confirmation failed: ';
	var STR_PRODUCTS_LOAD_FAILED_PREFIX = strings.productsLoadFailedPrefix || 'Products could not be loaded: ';
	var STR_LOADING_PRODUCTS = strings.loadingProducts || 'Loading products...';
	var STR_NO_WOOCOMMERCE_CATEGORIES_ASSIGNED =
		strings.noWooCommerceCategoriesAssigned ||
		'No WooCommerce categories assigned to this subcategory - please check the Category Analysis first.';
	var STR_PROCESSING_COMPLETE_PREFIX = strings.processingCompletePrefix || 'Processing complete (';
	var STR_PROCESSING_COMPLETE_MIDDLE = strings.processingCompleteMiddle || ' of ';
	var STR_PROCESSING = strings.processing || 'Processing...';
	var STR_PROCESSING_CONTINUES_IN_BACKGROUND =
		strings.processingContinuesInBackground ||
		'Processing continues in the background - you can leave this page.';
	var STR_PROCESSING_START_FAILED_PREFIX =
		strings.processingStartFailedPrefix || 'Processing could not be started: ';
	var STR_ALL_PRODUCTS_ALREADY_PROCESSED =
		strings.allProductsAlreadyProcessed || 'All products have already been processed.';
	// "Alle neu verarbeiten" loescht nichts, deshalb keine "wird geloescht"-
	// Warnung in diesem Text - der vollstaendig destruktive Text steht unter
	// STR_CONFIRM_FORCE_REPROCESS_ALL fuer den Force-Button.
	var STR_CONFIRM_REPROCESS_ALL =
		strings.confirmReprocessAll ||
		'Reprocess all products? Existing embedding texts for unchanged products are kept - only new or changed products are (re-)processed with AI.';
	var STR_CONFIRM_FORCE_REPROCESS_ALL =
		strings.confirmForceReprocessAll ||
		'Really reprocess ALL products from scratch? Existing embedding texts for this subcategory will be deleted and all products reprocessed with AI, regardless of whether they changed.';
	var STR_RESETTING = strings.resetting || 'Resetting...';
	var STR_RESETTING_EXISTING_DATA = strings.resettingExistingData || 'Resetting existing data...';
	var STR_RESET_FAILED_PREFIX = strings.resetFailedPrefix || 'Reset failed: ';
	var STR_CHECKING_CAUSAL_CHAIN_STATE = strings.checkingCausalChainState || 'Checking causal chain status...';
	var STR_CAUSAL_CHAIN_STATE_LOAD_FAILED_PREFIX =
		strings.causalChainStateLoadFailedPrefix || 'Causal chain status could not be loaded: ';
	var STR_OUTDATED_NO_VERSION_PREFIX =
		strings.outdatedNoVersionPrefix ||
		': currently processed products date from before version tracking or from a since-outdated causal chain (currently: version ';
	var STR_OUTDATED_NO_VERSION_SUFFIX = strings.outdatedNoVersionSuffix || ').';
	var STR_OUTDATED_UPDATED_PREFIX = strings.outdatedUpdatedPrefix || ': causal chain was updated (version ';
	var STR_OUTDATED_UPDATED_MIDDLE = strings.outdatedUpdatedMiddle || ' -> ';
	var STR_OUTDATED_UPDATED_SUFFIX = strings.outdatedUpdatedSuffix || ') - ';
	var STR_OUTDATED_UPDATED_PRODUCTS_SUFFIX =
		strings.outdatedUpdatedProductsSuffix || ' products are still based on the old version.';
	var STR_OVERVIEW_LOAD_FAILED = strings.overviewLoadFailed || 'Overview could not be loaded (HTTP ';
	var STR_OPEN_OVERVIEW_MIDDLE = strings.openOverviewMiddle || ' of ';
	var STR_OPEN_OVERVIEW_SUFFIX = strings.openOverviewSuffix || ' open';
	var STR_PRODUCTS_PROCESSED_MIDDLE = strings.productsProcessedMiddle || ' of ';
	var STR_PRODUCTS_PROCESSED_SUFFIX = strings.productsProcessedSuffix || ' products processed.';
	var STR_HIGH_LOAD_MESSAGE =
		strings.highLoadMessage ||
		'High demand right now - processing is taking longer than usual. It will continue automatically in the background.';
	var STR_DEFERRED_MESSAGE_SUFFIX =
		strings.deferredMessageSuffix ||
		' product(s) exceeded a plan\'s processing limit when queued and are still waiting their turn - they will be processed automatically, at lower priority, as soon as capacity allows.';

	// Abstand zwischen zwei Fortschritts-Abfragen (GET /content/state),
	// solange eine Hintergrundverarbeitung laeuft - "alle paar Sekunden"
	// an dieser einen Stelle konfigurierbar.
	var POLL_INTERVAL_MS = 5000;
	var pollTimer = null;

	// Statusmeldung bei hoher Auslastung: GET /content/state hat KEINEN
	// eigenen "laeuft noch"/Warteschlangen-
	// Status (siehe startPolling()-Docstring) - ohne jede Erklaerung wirkt
	// ein lange unveraenderter Zaehler wie ein Fehler, nicht wie normale
	// Wartezeit unter hoher plattformweiter Last (siehe core/llm/
	// mistral_client.py _mistral_large_rate_limiter, core/embedding/
	// service.py). 180000ms (3 Minuten) bewusst DEUTLICH ueber der real
	// gemessenen Normaldauer eines einzelnen Paeckchens (echte A/B-Test-
	// Messung: ca. 56-67s je 20er-Paeckchen inkl. aller Embedding-Aufrufe,
	// siehe admin/content.py _MAX_PARALLEL_PACKAGES-Kommentar) - verhindert
	// Fehlalarme im normalen Einzel-Mandanten-Betrieb, greift nur bei
	// tatsaechlich ungewoehnlich langen Stillstaenden (z. B. plattformweite
	// Warteschlange unter hoher Last). Bewusst KEINE exakte Position/ETA -
	// nur eine einordnende Meldung.
	var PROGRESS_STALL_THRESHOLD_MS = 180000;
	var lastProgressChangeTime = null;
	var lastKnownProcessedCount = -1;
	var highLoadMessageShown = false;

	// Free-Tarif-Grenze (Nachrangigkeit statt Ausschluss): GET
	// /content/state liefert deferred_count
	// (admin/content.py) - eigene, PRAEZISERE Meldung als die generische
	// "hohe Nachfrage" oben (die bleibt als Fallback fuer den Fall, dass
	// Fortschritt aus einem ANDEREN Grund stockt, z. B. bezahlter Tarif
	// unter plattformweiter Last). deferredMessageShown verhindert, dass
	// beide Meldungen sich gegenseitig ueberschreiben.
	var deferredMessageShown = false;

	var selectedSubcategoryId = '';

	// Alle Produkte der zugeordneten externen Kategorien der aktuell
	// gewaehlten Subkategorie (siehe loadCoverage()) - vollstaendige
	// ShopProductIn-Objekte, wie sie POST /content/process-subcategory
	// erwartet.
	var currentAllProducts = [];

	// sku -> true fuer bereits verarbeitete (in product_embeddings
	// gespeicherte) Produkte - einfaches Objekt statt Set, gleicher ES5-Stil
	// wie der Rest dieser Datei/js/causal-chain.js.
	var processedSkuLookup = {};

	// true, waehrend eine Hintergrundverarbeitung laeuft (ab dem erfolgreichen
	// POST /content/process-subcategory bis der Poll processedCount>=total
	// erkennt) - renderProgress() darf den Button-Disabled-Zustand dann
	// NICHT anhand des Fortschritts neu berechnen, siehe dort.
	var isProcessing = false;

	// subcategory_id -> bereits bekannte Gesamtproduktzahl (WooCommerce) -
	// befuellt von loadCoverage() (fuer die aktuell ausgewaehlte Subkategorie)
	// UND von loadOpenOverview() selbst, konsultiert von loadOpenOverview()
	// VOR einem erneuten fetchAllProducts()-Aufruf fuer dieselbe Subkategorie
	// (siehe dort) - vermeidet genau den Fall, dass direkt nach einer
	// abgeschlossenen Verarbeitung (startPolling()) dieselbe, gerade erst
	// bekannte Zahl unnoetig ein zweites Mal per WP-AJAX/WooCommerce
	// nachgefragt wird. Bleibt fuer die Dauer des Seitenaufrufs bestehen -
	// kein Invalidierungsmechanismus, falls sich der WooCommerce-Katalog
	// waehrend einer offenen Seite aendert (gleiches, bereits an anderer
	// Stelle in dieser Datei akzeptiertes Mass an Aktualitaets-Toleranz).
	var subcategoryTotalMemo = {};

	var STATUS_MESSAGE_AUTO_DISMISS_MS = 5000;
	var statusMessageTimer = null;

	// Varianten-Attribut-Klassifizierung (GATE): aktueller
	// Klassifizierungs-Entwurf fuer die gewaehlte
	// Subkategorie, waehrend das Gate sichtbar ist - je Eintrag
	// {attribut, beispielwerte, relevant, quelle}. relevant/quelle werden
	// durch renderVariationGate()/handleVariationGateToggle() aktualisiert,
	// bevor "Klassifizierung bestätigen" sie an POST /variation-attributes/confirm
	// schickt (siehe confirmVariationAttributes()).
	var currentVariationGateDraft = [];

	/**
	 * Identisches Muster wie showStatusMessage() in js/causal-chain.js.
	 */
	function showStatusMessage( message, type, autoDismiss ) {
		var el = document.getElementById( 'ki-berater-content-status-message' );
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
		var el = document.getElementById( 'ki-berater-content-status-message' );
		if ( el ) {
			el.style.display = 'none';
		}
		if ( statusMessageTimer ) {
			window.clearTimeout( statusMessageTimer );
			statusMessageTimer = null;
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

	/**
	 * Deaktiviert/aktiviert einen Button OHNE seinen Text zu aendern -
	 * Gegenstueck zu setButtonLoading() fuer den jeweils NICHT geklickten
	 * Button waehrend einer Verarbeitung (siehe startProcessing(): nur der
	 * tatsaechlich geklickte Button bekommt einen Ladetext, der andere bleibt
	 * unveraendert beschriftet, wird aber blockiert, damit kein zweiter,
	 * parallel gestarteter Verarbeitungsversuch ausgeloest werden kann).
	 */
	function setButtonDisabled( button, isDisabled ) {
		if ( ! button ) {
			return;
		}
		button.disabled = isDisabled;
	}

	function fetchSubcategories() {
		return fetch( apiUrl + '/subcategories?tenant_id=' + encodeURIComponent( tenantId ), {
			headers: { 'X-Tenant-Secret': apiSecret },
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_SUBCATEGORIES_LOAD_FAILED + response.status + ').' );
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
	 * Sammelendpunkt (siehe admin/causal_chains.py GET /causal-chains/overview)
	 * statt N einzelner GET /causal-chains/state-Aufrufe pro Subkategorie -
	 * loadSubcategories() unten wertet ausschliesslich version aus, genau das
	 * liefert dieser EINE Aufruf pro Subkategorie als
	 * CausalChainOverviewItem.version. /causal-chains/state ist serverseitig
	 * per Caddy-Konfiguration gesperrt. js/causal-chain.js nutzt denselben
	 * Sammelendpunkt (fetchCausalChainOverview() dort).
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

	// GET /subcategories/{id}/external-categories nimmt tenant_id
	// entgegen, braucht deshalb X-Tenant-Secret (gleiches Muster wie
	// fetchCausalChainOverview() oben).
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
	 * tenant_id + X-Tenant-Secret.
	 */
	function fetchContentState( subcategoryId ) {
		return fetch(
			apiUrl + '/content/state?subcategory_id=' + encodeURIComponent( subcategoryId ) +
				'&tenant_id=' + encodeURIComponent( tenantId ),
			{ headers: { 'X-Tenant-Secret': apiSecret } }
		).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_PROCESSING_STATE_LOAD_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * Tatsaechlich vorkommende Variationsattribute + Beispielwerte fuer die
	 * uebergebenen externen Kategorie-IDs per WP-AJAX (siehe
	 * admin/content-page.php, ki_berater_ajax_fetch_variation_attribute_samples()).
	 * Leeres Ergebnis heisst: diese Subkategorie hat
	 * (aktuell) KEINE Variationsprodukte - das GATE in loadCoverage() greift
	 * dann gar nicht erst.
	 */
	function fetchVariationAttributeSamples( externalCategoryIds ) {
		var params = new URLSearchParams();
		params.set( 'action', ajaxFetchVariationAttributeSamplesAction );
		params.set( 'nonce', ajaxFetchVariationAttributeSamplesNonce );
		externalCategoryIds.forEach( function ( categoryId ) {
			params.append( 'category_ids[]', categoryId );
		} );

		return fetch( ajaxUrl + '?' + params.toString() )
			.then( function ( response ) {
				if ( ! response.ok ) {
					throw new Error(
						STR_VARIATION_ATTRIBUTES_LOAD_FAILED + response.status + ').'
					);
				}
				return response.json();
			} )
			.then( function ( body ) {
				if ( ! body.success ) {
					throw new Error(
						( body.data && body.data.message ) || STR_VARIATION_ATTRIBUTES_LOAD_FAILED_GENERIC
					);
				}
				return body.data.attributeSamples;
			} );
	}

	/**
	 * Bereits bestaetigter Klassifizierungsstand fuer subcategoryId - direkter
	 * Kern-API-Aufruf (GET /variation-attributes, admin/variation_attributes.py),
	 * gleiches Muster wie fetchCausalChainState()/fetchExternalCategories()
	 * oben (die Kern-API wird von dieser Seite immer direkt per fetch()
	 * angesprochen, WP-AJAX nur fuer WooCommerce-Daten, siehe Modul-Docstring).
	 */
	/**
	 * tenant_id + X-Tenant-Secret.
	 */
	function fetchVariationAttributesState( subcategoryId ) {
		return fetch(
			apiUrl + '/variation-attributes?subcategory_id=' + encodeURIComponent( subcategoryId ) +
				'&tenant_id=' + encodeURIComponent( tenantId ),
			{ headers: { 'X-Tenant-Secret': apiSecret } }
		).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_CLASSIFICATION_STATE_LOAD_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * Die bestaetigten RELEVANTEN Variationsattribut-Namen einer Subkategorie -
	 * dieselbe Berechnung (bestaetigt UND relevant), die loadCoverage() fuer
	 * die Detailansicht verwendet (siehe dort), als eigene
	 * Funktion, damit loadOpenOverview() sie ebenfalls nutzen kann. Noch
	 * unbestaetigte Attribute fehlen hier automatisch (nicht Teil des
	 * GET /variation-attributes-Ergebnisses, siehe admin/variation_attributes.py) -
	 * das ist bewusst dieselbe konservative "zaehlt als nicht relevant"-Regel
	 * wie im PHP-Fallback (ki_berater_expand_variable_product_for_content()),
	 * keine gesonderte Behandlung noetig.
	 */
	function fetchRelevantAttributeNames( subcategoryId ) {
		return fetchVariationAttributesState( subcategoryId ).then( function ( state ) {
			return state
				.filter( function ( entry ) {
					return entry.bestaetigt && entry.relevant;
				} )
				.map( function ( entry ) {
					return entry.attribut;
				} );
		} );
	}

	/**
	 * KI-Vorschlag fuer attributeSamples (POST /variation-attributes/analyze) -
	 * speichert NICHT, siehe admin/variation_attributes.py.
	 */
	/**
	 * tenant_id im Body + X-Tenant-Secret-Header.
	 *
	 * Bei einem KI-Dienst-Ausfall liefert admin/variation_attributes.py
	 * HTTPException(502, detail="...") statt eines unbehandelten 500 (siehe
	 * dort) - gleiches Auslesemuster wie settings.js analyzeTonality() fuer
	 * POST /tonality/analyze: response.json() wird versucht, body.detail
	 * bei Erfolg ANSTELLE der generischen STR_ANALYSIS_START_FAILED-Meldung
	 * geworfen. Der .catch() faengt den Fall ab, dass response.json()
	 * selbst fehlschlaegt (z. B. bei einem nicht-JSON-Fehlerkoerper), dann
	 * bleibt es bei der generischen Meldung.
	 */
	function analyzeVariationAttributes( subcategoryId, attributeSamples ) {
		return fetch( apiUrl + '/variation-attributes/analyze', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( {
				subcategory_id: subcategoryId,
				tenant_id: tenantId,
				attribute_samples: attributeSamples,
			} ),
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				return response
					.json()
					.catch( function () {
						return null;
					} )
					.then( function ( body ) {
						var detail = body && body.detail;
						throw new Error( detail || STR_ANALYSIS_START_FAILED + response.status + ').' );
					} );
			}
			return response.json();
		} );
	}

	/**
	 * Persistiert den (ggf. vom Haendler korrigierten) Klassifizierungsstand
	 * (POST /variation-attributes/confirm) - kompletter Ersatz je
	 * subcategory_id, siehe admin/variation_attributes.py.
	 */
	/**
	 * tenant_id im Body + X-Tenant-Secret-Header.
	 */
	function confirmVariationAttributes( subcategoryId, attributes ) {
		return fetch( apiUrl + '/variation-attributes/confirm', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( { subcategory_id: subcategoryId, tenant_id: tenantId, attribute: attributes } ),
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_CONFIRMATION_SAVE_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * ALLE Produkte der uebergebenen externen Kategorie-IDs per WP-AJAX (siehe
	 * admin/content-page.php) - bewusst KEIN Limit/Kappen, anders als
	 * fetchSampleProducts() in js/causal-chain.js. relevantAttributeNames
	 * sind die bereits bestaetigten relevanten
	 * Variationsattribut-Namen dieser Subkategorie (siehe loadCoverage()) -
	 * steuert serverseitig, ob ein Variationsprodukt als eine Zeile
	 * (Vaterprodukt) oder eine Zeile je Variante geliefert wird (siehe
	 * ki_berater_expand_variable_product_for_content() in content-page.php).
	 */
	function fetchAllProducts( externalCategoryIds, relevantAttributeNames ) {
		var params = new URLSearchParams();
		params.set( 'action', ajaxFetchProductsAction );
		params.set( 'nonce', ajaxFetchProductsNonce );
		externalCategoryIds.forEach( function ( categoryId ) {
			params.append( 'category_ids[]', categoryId );
		} );
		( relevantAttributeNames || [] ).forEach( function ( attributeName ) {
			params.append( 'relevant_attributes[]', attributeName );
		} );

		return fetch( ajaxUrl + '?' + params.toString() )
			.then( function ( response ) {
				if ( ! response.ok ) {
					throw new Error( STR_PRODUCTS_LOAD_FAILED + response.status + ').' );
				}
				return response.json();
			} )
			.then( function ( body ) {
				if ( ! body.success ) {
					throw new Error( ( body.data && body.data.message ) || STR_PRODUCTS_LOAD_FAILED_GENERIC );
				}
				return body.data.products;
			} );
	}

	/**
	 * Startet die Hintergrundverarbeitung fuer die uebergebenen Produkte -
	 * antwortet SOFORT ({"status": "started", "total": N}), OHNE auf
	 * Fertigstellung zu warten (siehe admin/content.py,
	 * POST /process-subcategory). Die eigentliche Paeckchen-Verarbeitung
	 * laeuft danach serverseitig unabhaengig von dieser Seite weiter.
	 *
	 * vollstaendigerKatalog MUSS exakt angeben,
	 * ob products der VOLLSTAENDIGE aktuelle Katalog dieser Subkategorie ist
	 * (true, "Alle neu verarbeiten"/"Force") oder nur eine Teilliste (false,
	 * "Verbleibende verarbeiten") - process_all_products() bereinigt sonst
	 * faelschlich alles, was NICHT in products steht, als vermeintlich
	 * verwaist (siehe admin/content.py, ContentProcessSubcategoryRequest.
	 * vollstaendiger_katalog).
	 */
	function processSubcategory( subcategoryId, tenantIdValue, products, vollstaendigerKatalog ) {
		return fetch( apiUrl + '/content/process-subcategory', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( {
				subcategory_id: subcategoryId,
				tenant_id: tenantIdValue,
				products: products,
				vollstaendiger_katalog: vollstaendigerKatalog,
			} ),
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_PROCESSING_START_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * Sammelendpunkt (siehe admin/content.py, GET /content/overview) fuer die
	 * "Noch offen"-Uebersicht (loadOpenOverview() unten) - EIN Aufruf statt N
	 * einzelner GET /content/state, ein Eintrag je Subkategorie MIT bereits
	 * bestaetigter Kausalkette (ohne bestaetigte Kette taucht eine
	 * Subkategorie hier gar nicht erst auf).
	 */
	function fetchContentOverview() {
		return fetch( apiUrl + '/content/overview?tenant_id=' + encodeURIComponent( tenantId ), {
			headers: { 'X-Tenant-Secret': apiSecret },
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_OVERVIEW_LOAD_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * tenant_id als Query-Parameter + X-Tenant-Secret-Header.
	 */
	function resetContent( subcategoryId ) {
		return fetch(
			apiUrl + '/content/' + encodeURIComponent( subcategoryId ) +
				'?tenant_id=' + encodeURIComponent( tenantId ),
			{
				method: 'DELETE',
				headers: { 'X-Tenant-Secret': apiSecret },
			}
		).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_RESET_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	function populateSubcategorySelect( subcategories ) {
		var select = document.getElementById( 'ki-berater-content-subcategory-select' );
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
	 * Nur Subkategorien mit bereits bestaetigter Kausalkette duerfen ins
	 * Dropdown (ohne Kausalkette kann /content/draft ohnehin
	 * nur mit 409 abgelehnt werden, siehe admin/content.py). Filtert anhand
	 * von version (version vorhanden = bestaetigt, siehe
	 * POST /causal-chains/confirm, admin/causal_chains.py).
	 *
	 * Nutzt EINEN Aufruf des Sammelendpunkts GET /causal-chains/overview
	 * (fetchCausalChainOverview() oben) statt N einzelner GET
	 * /causal-chains/state (dieser Pfad ist serverseitig per Caddy-
	 * Konfiguration gesperrt) - liefert version fuer ALLE Subkategorien des
	 * Mandanten in einer Antwort, exakt das einzige Feld, das hier
	 * ausgewertet wird.
	 */
	function loadSubcategories() {
		var picker = document.getElementById( 'ki-berater-content-subcategory-picker' );
		var noSubcategoriesHint = document.getElementById( 'ki-berater-content-no-subcategories-hint' );
		var noCausalChainsHint = document.getElementById( 'ki-berater-content-no-causal-chains-hint' );
		// Dieser Aufruf laeuft bei JEDEM Wechsel zu diesem Tab erneut (siehe
		// js/tabs.js "ki-berater-tab-activated") -
		// populateSubcategorySelect() baut die <select>-Optionen dabei
		// komplett neu auf und wuerde ohne diese Zwischenspeicherung die
		// Auswahl stillschweigend auf "Bitte auswaehlen" zuruecksetzen, selbst
		// wenn der Haendler mitten in der Bearbeitung GENAU dieser
		// Subkategorie war.
		var select = document.getElementById( 'ki-berater-content-subcategory-select' );
		var previouslySelectedId = select ? select.value : '';

		if ( picker ) {
			picker.style.display = 'none';
		}
		if ( noSubcategoriesHint ) {
			noSubcategoriesHint.style.display = 'none';
		}
		if ( noCausalChainsHint ) {
			noCausalChainsHint.style.display = 'none';
		}

		fetchSubcategories()
			.then( function ( subcategories ) {
				if ( ! subcategories.length ) {
					if ( noSubcategoriesHint ) {
						noSubcategoriesHint.style.display = 'block';
					}
					return;
				}

				return fetchCausalChainOverview().then( function ( overviewItems ) {
					var versionBySubcategoryId = {};
					overviewItems.forEach( function ( item ) {
						versionBySubcategoryId[ item.subcategory_id ] = item.version;
					} );

					var subcategoriesWithCausalChain = subcategories.filter( function ( subcategory ) {
						var version = versionBySubcategoryId[ subcategory.id ];
						return version !== null && version !== undefined;
					} );

					if ( ! subcategoriesWithCausalChain.length ) {
						if ( noCausalChainsHint ) {
							noCausalChainsHint.style.display = 'block';
						}
						return;
					}

					if ( picker ) {
						picker.style.display = 'block';
					}
					populateSubcategorySelect( subcategoriesWithCausalChain );
					// Nur wiederherstellen, wenn diese Subkategorie in der
					// FRISCHEN, gefilterten Liste tatsaechlich noch vorkommt.
					var bleibtGueltig = subcategoriesWithCausalChain.some( function ( subcategory ) {
						return subcategory.id === previouslySelectedId;
					} );
					if ( previouslySelectedId && bleibtGueltig ) {
						select.value = previouslySelectedId;
					}
				} );
			} )
			.catch( function ( error ) {
				showStatusMessage( error.message, 'error', false );
			} );
	}

	/**
	 * DAUERHAFTER Hinweisblock bei veralteter Produktabdeckung (nicht nur ein
	 * einmaliger Toast, siehe content-page.php-Docblock am Block selbst) -
	 * listet jede Subkategorie, deren GET /content/overview-Eintrag
	 * veraltet_verarbeitet=true meldet (admin/content.py bestimmt das
	 * bereits serverseitig ueber den Mehrheits-Abgleich, siehe dort - hier
	 * nur noch Text bauen). Bewusst OHNE eigenen fetchContentOverview()-
	 * Aufruf - wird von loadOpenOverview() mit derselben, ohnehin schon fuer
	 * die "Noch offen"-Liste geladenen overview-Antwort aufgerufen, kein
	 * zusaetzlicher Kern-API-Roundtrip. Bleibt komplett versteckt, wenn
	 * keine Subkategorie betroffen ist - verschwindet damit auch automatisch
	 * wieder, sobald "Alle neu verarbeiten" gelaufen ist (der naechste
	 * loadOpenOverview()-Aufruf nach Verarbeitungsende, siehe
	 * startPolling(), liefert dann veraltet_verarbeitet=false).
	 */
	function renderOutdatedOverview( overview ) {
		var container = document.getElementById( 'ki-berater-content-outdated-overview' );
		var list = document.getElementById( 'ki-berater-content-outdated-overview-list' );
		if ( ! container || ! list ) {
			return;
		}

		list.innerHTML = '';

		var outdatedEntries = overview.filter( function ( item ) {
			return Boolean( item.veraltet_verarbeitet );
		} );

		if ( ! outdatedEntries.length ) {
			container.style.display = 'none';
			return;
		}

		outdatedEntries.forEach( function ( item ) {
			var listItem = document.createElement( 'li' );
			// mehrheitlich_verwendete_kausalketten_version ist null, wenn ALLE
			// eingebetteten SKUs von VOR der Versionsverfolgung stammen
			// (admin/content.py behandelt das trotzdem als veraltet, siehe dort) -
			// in diesem Fall gibt es keine "alte Version X", die man nennen
			// koennte, die "Version X -> Y"-Formulierung waere hier schlicht
			// falsch (erfundener Ausgangswert).
			listItem.textContent =
				item.mehrheitlich_verwendete_kausalketten_version === null
					? item.subcategory_name +
					  STR_OUTDATED_NO_VERSION_PREFIX +
					  item.aktuelle_kausalketten_version +
					  STR_OUTDATED_NO_VERSION_SUFFIX
					: item.subcategory_name +
					  STR_OUTDATED_UPDATED_PREFIX +
					  item.mehrheitlich_verwendete_kausalketten_version +
					  STR_OUTDATED_UPDATED_MIDDLE +
					  item.aktuelle_kausalketten_version +
					  STR_OUTDATED_UPDATED_SUFFIX +
					  item.veraltete_sku_anzahl +
					  STR_OUTDATED_UPDATED_PRODUCTS_SUFFIX;
			list.appendChild( listItem );
		} );

		container.style.display = 'block';
	}

	/**
	 * "Noch offen"-Uebersicht: listet alle Subkategorien MIT
	 * bestaetigter Kausalkette, bei denen processedCount < total ist - direkt
	 * beim Aufruf des Tabs, unabhaengig von einer Subkategorie-Auswahl.
	 * Bleibt komplett versteckt, wenn keine Subkategorie zutrifft (z. B. alles
	 * bereits verarbeitet) - kein leerer Block.
	 */
	function renderOpenOverview( entries ) {
		var container = document.getElementById( 'ki-berater-content-open-overview' );
		var list = document.getElementById( 'ki-berater-content-open-overview-list' );
		if ( ! container || ! list ) {
			return;
		}

		list.innerHTML = '';

		// Haertung: processedCount UND total stammen aus zwei
		// GETRENNTEN Quellen (GET /content/overview zaehlt distinkte
		// eingebettete SKUs, fetchAllProducts() liefert die aktuelle
		// WooCommerce-Produktliste) - verwaiste (nicht mehr aktuelle)
		// Embeddings koennen processedCount ueber total treiben (z. B. 446
		// vs. 445 nach einer Gruppierungsaenderung). Ein reines
		// Math.min() VOR dem "processedCount < total"-Filter wuerde am
		// Filter-Ergebnis NICHTS aendern, sobald der geclampte Wert exakt
		// total erreicht (445 < 445 ist weiterhin false) - die
		// Subkategorie wuerde trotzdem komplett aus der Liste
		// herausfallen, statt (wie gewuenscht) als harmlose "0 offen"-
		// Zeile zu erscheinen. Deshalb zusaetzlich wasOvercounted
		// gemerkt (VOR dem Clamp) - eine ueberzaehlte Subkategorie
		// bleibt damit explizit in der Liste (mit "0 offen"), eine
		// tatsaechlich fertige (processedCount === total OHNE
		// Ueberzaehlung) faellt weiterhin regulaer heraus. Faellt die EINZIGE
		// Subkategorie mit echten offenen Produkten einer Ueberzaehlung zum
		// Opfer, verschwindet so nicht der GESAMTE Block, sondern nur ihre
		// eigene Zeile zeigt faelschlich "0 offen". Die eigentliche Ursache
		// (verwaiste Zeilen) bereinigt process_all_products() selbst
		// (admin/content.py, _prune_orphaned_content()).
		entries = entries.map( function ( entry ) {
			return {
				subcategoryName: entry.subcategoryName,
				processedCount: Math.min( entry.processedCount, entry.total ),
				total: entry.total,
				wasOvercounted: entry.processedCount > entry.total,
			};
		} );

		var openEntries = entries.filter( function ( entry ) {
			return entry.processedCount < entry.total || entry.wasOvercounted;
		} );

		if ( ! openEntries.length ) {
			container.style.display = 'none';
			return;
		}

		openEntries.forEach( function ( entry ) {
			var listItem = document.createElement( 'li' );
			// "offen" muss die DIFFERENZ sein, nicht die verarbeitete Zahl
			// (entry.processedCount).
			var openCount = entry.total - entry.processedCount;
			listItem.textContent =
				entry.subcategoryName + ': ' + openCount + STR_OPEN_OVERVIEW_MIDDLE + entry.total + STR_OPEN_OVERVIEW_SUFFIX;
			list.appendChild( listItem );
		} );

		container.style.display = 'block';
	}

	// Hoechstens so viele fetchExternalCategories()+fetchAllProducts()-Ketten
	// laufen gleichzeitig in loadOpenOverview() - ungedrosselt wuerden bei
	// jedem Seitenaufruf beliebig viele WooCommerce-Vollkatalog-Abfragen
	// (fetchAllProducts() ohne Limit) gleichzeitig ausgeloest, die u. a. mit
	// dem Fetch der gerade ausgewaehlten Subkategorie (loadCoverage()) um die
	// Browser-Verbindungslimits/WordPress-Worker-Kapazitaet konkurrieren.
	var OPEN_OVERVIEW_CONCURRENCY_LIMIT = 2;

	/**
	 * Fuehrt tasks (Array von Null-Argument-Funktionen, die je ein Promise
	 * liefern) mit hoechstens `limit` gleichzeitig laufenden aus, statt alle
	 * auf einmal per Promise.all() zu starten. Ergebnisse kommen in
	 * derselben Reihenfolge wie tasks zurueck, unabhaengig von der
	 * tatsaechlichen Abschlussreihenfolge - ein einzelner Fehler bricht
	 * (wie bei Promise.all()) sofort mit reject() ab.
	 */
	function runWithConcurrencyLimit( tasks, limit ) {
		return new Promise( function ( resolve, reject ) {
			var results = new Array( tasks.length );
			var nextIndex = 0;
			var remaining = tasks.length;

			if ( ! remaining ) {
				resolve( results );
				return;
			}

			function runNext() {
				if ( nextIndex >= tasks.length ) {
					return;
				}
				var currentIndex = nextIndex++;
				tasks[ currentIndex ]()
					.then( function ( result ) {
						results[ currentIndex ] = result;
						remaining--;
						if ( remaining === 0 ) {
							resolve( results );
						} else {
							runNext();
						}
					} )
					.catch( reject );
			}

			for ( var i = 0; i < Math.min( limit, tasks.length ); i++ ) {
				runNext();
			}
		} );
	}

	/**
	 * Ermittelt fuer jede Subkategorie mit bestaetigter Kausalkette (GET
	 * /content/overview liefert nur diese, siehe admin/content.py) zusaetzlich
	 * die Gesamtzahl zugeordneter Produkte - liegt nur in WooCommerce vor
	 * (externe Kategorien -> WP-AJAX, dieselbe Quelle wie loadCoverage() fuer
	 * eine einzelne Subkategorie), die Kern-API kennt sie nicht (siehe
	 * fetchContentOverview()). Ist die Gesamtzahl fuer eine Subkategorie
	 * bereits bekannt (subcategoryTotalMemo, z. B. weil sie gerade erst
	 * ausgewaehlt/verarbeitet wurde, siehe loadCoverage()/startPolling()),
	 * wird sie wiederverwendet statt erneut per WooCommerce abgefragt.
	 * Fuer alle uebrigen Subkategorien laufen die WP-AJAX-Roundtrips
	 * gedrosselt statt komplett parallel (siehe OPEN_OVERVIEW_CONCURRENCY_LIMIT
	 * oben) - nur der Kern-API-Teil (processed_count) bleibt ein
	 * einzelner Sammelaufruf.
	 *
	 * Die Gesamtzahl beruecksichtigt denselben Klassifizierungsstand
	 * (fetchRelevantAttributeNames()) wie loadCoverage() - sonst wiche sie
	 * fuer Subkategorien MIT bereits klassifizierten Variationsprodukten von
	 * der Detailansicht ab, weil Variationsprodukte pauschal als eine
	 * einzige Zeile gezaehlt wuerden.
	 */
	function loadOpenOverview() {
		fetchContentOverview()
			.then( function ( overview ) {
				renderOutdatedOverview( overview );

				var tasks = overview.map( function ( item ) {
					return function () {
						var cachedTotal = subcategoryTotalMemo[ item.subcategory_id ];
						if ( cachedTotal !== undefined ) {
							return Promise.resolve( {
								subcategoryName: item.subcategory_name,
								processedCount: item.processed_count,
								total: cachedTotal,
							} );
						}

						var categoryIdsForOverview = [];

						// Derselbe Abgleich wie in loadCoverage() (fetchRelevantAttributeNames()),
						// sonst wiche die Gesamtzahl fuer eine Subkategorie mit einem bereits
						// klassifizierten Variationsprodukt sichtbar von der Detailansicht ab.
						// Nur EIN zusaetzlicher Kern-API-Aufruf je Subkategorie - fuer
						// Subkategorien ohne (klassifizierte) Variationsprodukte liefert er ein
						// leeres Array.
						return fetchExternalCategories( item.subcategory_id )
							.then( function ( externalCategories ) {
								categoryIdsForOverview = externalCategories.map( function ( category ) {
									return category.external_category_id;
								} );
								return fetchRelevantAttributeNames( item.subcategory_id );
							} )
							.then( function ( relevantAttributeNames ) {
								return fetchAllProducts( categoryIdsForOverview, relevantAttributeNames );
							} )
							.then( function ( products ) {
								subcategoryTotalMemo[ item.subcategory_id ] = products.length;
								return {
									subcategoryName: item.subcategory_name,
									processedCount: item.processed_count,
									total: products.length,
								};
							} );
					};
				} );

				return runWithConcurrencyLimit( tasks, OPEN_OVERVIEW_CONCURRENCY_LIMIT );
			} )
			.then( renderOpenOverview )
			.catch( function () {
				// Nicht fatal - die "Noch offen"-Uebersicht ist ein reiner
				// Zusatzhinweis, ein Fehlschlag darf die eigentliche
				// Subkategorie-Auswahl/Verarbeitung nicht blockieren oder mit
				// einer weiteren Fehlermeldung ueberlagern (gleiches Prinzip
				// wie loadOpenOverview() in js/causal-chain.js).
			} );
	}

	/**
	 * "X von Y Produkten verarbeitet" plus Button-Zustand - Y=0 (keine
	 * Produkte in den zugeordneten Kategorien) deaktiviert ALLE drei Buttons,
	 * X===Y (alles verarbeitet) deaktiviert nur "Verbleibende verarbeiten".
	 * "Alle neu verarbeiten"/"Force" bleiben bei X===Y aktiv - beide koennen
	 * sinnvoll erneut laufen (Force explizit fuer den Vollstaendig-Fall,
	 * "Alle neu verarbeiten" fuer inzwischen im Shop geaenderte Produkte).
	 */
	function renderProgress() {
		var progressEl = document.getElementById( 'ki-berater-content-progress' );
		var processRemainingButton = document.getElementById( 'ki-berater-content-process-remaining-button' );
		var reprocessAllButton = document.getElementById( 'ki-berater-content-reprocess-all-button' );
		var forceReprocessAllButton = document.getElementById( 'ki-berater-content-force-reprocess-all-button' );

		var total = currentAllProducts.length;
		var processedCount = currentAllProducts.filter( function ( product ) {
			return Boolean( processedSkuLookup[ product.sku ] );
		} ).length;

		if ( progressEl ) {
			progressEl.textContent = processedCount + STR_PRODUCTS_PROCESSED_MIDDLE + total + STR_PRODUCTS_PROCESSED_SUFFIX;
		}

		// Waehrend einer laufenden Hintergrundverarbeitung verwaltet
		// startProcessing()/startPolling() selbst, welcher Button
		// aktiv/deaktiviert ist - hier NICHT ueberschreiben (siehe
		// isProcessing-Kommentar oben).
		if ( isProcessing ) {
			return;
		}

		if ( processRemainingButton ) {
			processRemainingButton.disabled = total === 0 || processedCount >= total;
		}
		if ( reprocessAllButton ) {
			reprocessAllButton.disabled = total === 0;
		}
		if ( forceReprocessAllButton ) {
			forceReprocessAllButton.disabled = total === 0;
		}
	}

	function hideVariationGate() {
		var gate = document.getElementById( 'ki-berater-content-variation-gate' );
		if ( gate ) {
			gate.style.display = 'none';
		}
		currentVariationGateDraft = [];
	}

	/**
	 * Baut EINE Tabellenzeile des Gates: Attributname, Beispielwerte, zwei
	 * benannte Zustaende als Radiobuttons statt einer Ja/Nein-Checkbox mit
	 * dem Label "Relevant":
	 * "Eigenständige Variante (wird einzeln
	 * empfohlen)" vs. "Nur Bestelloption (Kunde wählt erst beim Kauf)".
	 * Intern bleibt es weiterhin das Feld relevant: bool (true =
	 * eigenstaendige Variante, false = nur Bestelloption, siehe
	 * admin/variation_attributes.py) - nur die Beschriftung unterscheidet
	 * sich. Aenderungen aktualisieren direkt den entsprechenden
	 * Eintrag in currentVariationGateDraft (per Index) UND markieren ihn
	 * als "manuell" (siehe handleVariationGateConfirmClick()) - unabhaengig
	 * davon, ob der Haendler den KI-Vorschlag uebernimmt oder abweicht,
	 * sobald er selbst eine Auswahl trifft.
	 */
	/**
	 * JS-seitiges
	 * Gegenstueck zu ki_berater_render_tooltip_icon() (ki-berater.php) - fuer
	 * Felder, die (wie die Varianten-Gate-Zeilen hier) erst zur Laufzeit per
	 * document.createElement() gebaut werden, kein statisches PHP-Markup
	 * moeglich. GLEICHE Markup-Struktur/CSS-Klassen wie der PHP-Helfer (siehe
	 * admin/css/ki-berater-design.css .kb-tooltip/-icon/-content fuer die
	 * volle Begruendung) - text kommt bereits uebersetzt aus dem
	 * wp_localize_script-strings-Objekt (__() lief serverseitig in PHP),
	 * diese Funktion selbst uebersetzt nichts.
	 */
	function appendTooltipIcon( parent, text ) {
		var wrapper = document.createElement( 'span' );
		wrapper.className = 'kb-tooltip';

		var icon = document.createElement( 'button' );
		icon.type = 'button';
		icon.className = 'kb-tooltip-icon';
		icon.setAttribute( 'aria-label', text );
		icon.textContent = 'i';
		wrapper.appendChild( icon );

		var content = document.createElement( 'span' );
		content.className = 'kb-tooltip-content';
		content.setAttribute( 'role', 'tooltip' );
		content.textContent = text;
		wrapper.appendChild( content );

		parent.appendChild( wrapper );
	}

	function renderVariationGateRow( entry, index ) {
		var row = document.createElement( 'tr' );

		var nameCell = document.createElement( 'td' );
		nameCell.className = 'py-1 pr-3 font-medium';
		nameCell.textContent = entry.attribut;
		appendTooltipIcon( nameCell, STR_VARIATION_GATE_TOOLTIP );
		row.appendChild( nameCell );

		var samplesCell = document.createElement( 'td' );
		samplesCell.className = 'py-1 pr-3 text-muted-foreground';
		samplesCell.textContent = ( entry.beispielwerte || [] ).join( ', ' );
		row.appendChild( samplesCell );

		var choiceCell = document.createElement( 'td' );
		choiceCell.className = 'py-1 flex flex-col gap-1';
		// Eindeutiger Radio-Gruppenname je Zeile - sonst wuerden Radios
		// verschiedener Attribute sich gegenseitig abwaehlen.
		var groupName = 'ki-berater-content-variation-gate-choice-' + index;

		function addChoice( value, text ) {
			var choiceLabel = document.createElement( 'label' );
			choiceLabel.className = 'flex items-center gap-1.5';
			var radio = document.createElement( 'input' );
			radio.type = 'radio';
			radio.name = groupName;
			radio.checked = Boolean( entry.relevant ) === value;
			radio.addEventListener( 'change', function () {
				if ( ! radio.checked ) {
					return;
				}
				currentVariationGateDraft[ index ].relevant = value;
				currentVariationGateDraft[ index ].quelle = 'manuell';
			} );
			choiceLabel.appendChild( radio );
			choiceLabel.appendChild( document.createTextNode( ' ' + text ) );
			choiceCell.appendChild( choiceLabel );
		}

		addChoice( true, STR_STANDALONE_VARIANT );
		addChoice( false, STR_ORDER_OPTION_ONLY );

		row.appendChild( choiceCell );

		return row;
	}

	function renderVariationGate() {
		var list = document.getElementById( 'ki-berater-content-variation-gate-list' );
		if ( ! list ) {
			return;
		}
		list.innerHTML = '';
		currentVariationGateDraft.forEach( function ( entry, index ) {
			list.appendChild( renderVariationGateRow( entry, index ) );
		} );
	}

	function showVariationGateStatus( message ) {
		var el = document.getElementById( 'ki-berater-content-variation-gate-status' );
		if ( ! el ) {
			return;
		}
		if ( ! message ) {
			el.style.display = 'none';
			el.textContent = '';
			return;
		}
		el.style.display = 'block';
		el.textContent = message;
	}

	/**
	 * Fragt fuer die aktuell im Gate angezeigten attributeSamples einen
	 * frischen KI-Vorschlag ab (POST /variation-attributes/analyze,
	 * speichert NICHT) und baut currentVariationGateDraft daraus neu auf -
	 * "quelle" startet dabei immer bei "vorschlag" (siehe
	 * renderVariationGateRow() fuer die Umschaltung auf "manuell" bei
	 * Bearbeitung).
	 */
	function runVariationGateAnalysis( attributeSamples ) {
		showVariationGateStatus( STR_CREATING_SUGGESTION );
		return analyzeVariationAttributes( selectedSubcategoryId, attributeSamples )
			.then( function ( result ) {
				var suggestionByAttribute = {};
				result.vorschlaege.forEach( function ( vorschlag ) {
					suggestionByAttribute[ vorschlag.attribut ] = vorschlag;
				} );

				currentVariationGateDraft = attributeSamples.map( function ( sample ) {
					var vorschlag = suggestionByAttribute[ sample.attribut ];
					return {
						attribut: sample.attribut,
						beispielwerte: sample.beispielwerte,
						relevant: vorschlag ? Boolean( vorschlag.relevant ) : false,
						quelle: 'vorschlag',
					};
				} );

				renderVariationGate();
				showVariationGateStatus( null );
			} )
			.catch( function ( error ) {
				showVariationGateStatus( STR_SUGGESTION_CREATE_FAILED_PREFIX + error.message );
			} );
	}

	function handleVariationGateReanalyzeClick() {
		var attributeSamples = currentVariationGateDraft.map( function ( entry ) {
			return { attribut: entry.attribut, beispielwerte: entry.beispielwerte };
		} );
		runVariationGateAnalysis( attributeSamples );
	}

	function handleVariationGateConfirmClick() {
		var confirmButton = document.getElementById( 'ki-berater-content-variation-gate-confirm-button' );
		setButtonLoading( confirmButton, true, STR_SAVING );

		var attributes = currentVariationGateDraft.map( function ( entry ) {
			return { attribut: entry.attribut, relevant: entry.relevant, quelle: entry.quelle };
		} );

		confirmVariationAttributes( selectedSubcategoryId, attributes )
			.then( function () {
				setButtonLoading( confirmButton, false );
				hideVariationGate();
				// Klassifizierung ist jetzt vollstaendig bestaetigt - der
				// naechste loadCoverage()-Durchlauf faellt daher nicht mehr
				// auf das Gate zurueck, sondern laedt die (jetzt korrekt
				// nach relevanten Attributen aufgeteilte) Produktliste.
				loadCoverage();
			} )
			.catch( function ( error ) {
				setButtonLoading( confirmButton, false );
				showVariationGateStatus( STR_CONFIRMATION_FAILED_PREFIX + error.message );
			} );
	}

	/**
	 * Laedt die eigentliche Produktliste + den Verarbeitungsstand - erst
	 * NACHDEM das GATE (siehe loadCoverage()) passiert wurde, entweder weil
	 * die Subkategorie keine Variationsprodukte hat oder weil deren
	 * Klassifizierung bereits vollstaendig bestaetigt ist.
	 * relevantAttributeNames wird 1:1 an fetchAllProducts() durchgereicht
	 * (siehe dort).
	 */
	function loadProductsAndState( categoryIds, relevantAttributeNames ) {
		var body = document.getElementById( 'ki-berater-content-body' );

		fetchAllProducts( categoryIds, relevantAttributeNames )
			.then( function ( products ) {
				currentAllProducts = products;
				// Fuer loadOpenOverview() wiederverwendbar, siehe
				// subcategoryTotalMemo oben - vermeidet einen erneuten
				// WooCommerce-Abruf fuer dieselbe Subkategorie kurz danach.
				subcategoryTotalMemo[ selectedSubcategoryId ] = products.length;
				return fetchContentState( selectedSubcategoryId );
			} )
			.then( function ( state ) {
				processedSkuLookup = {};
				state.produkte.forEach( function ( product ) {
					processedSkuLookup[ product.sku ] = true;
				} );

				renderProgress();
				if ( body ) {
					body.style.display = 'block';
				}
				hideStatusMessage();
			} )
			.catch( function ( error ) {
				if ( body ) {
					body.style.display = 'none';
				}
				showStatusMessage( STR_PRODUCTS_LOAD_FAILED_PREFIX + error.message, 'error', false );
			} );
	}

	/**
	 * Laedt Produkte + Verarbeitungsstand fuer die aktuell gewaehlte
	 * Subkategorie (Voraussetzung "Kausalkette vorhanden" ist an dieser
	 * Stelle bereits geprueft, siehe handleSubcategoryChange()).
	 *
	 * Varianten-Attribut-Klassifizierung (GATE): bevor ueberhaupt Produkte
	 * geladen werden, wird zuerst
	 * geprueft, ob diese Subkategorie Variationsprodukte hat UND ob deren
	 * tatsaechlich vorkommende Attribute VOLLSTAENDIG bestaetigt sind (siehe
	 * admin/variation_attributes.py). Hat die Subkategorie KEINE
	 * Variationsprodukte (attributeSamples leer): kein Gate. Fehlt
	 * mindestens ein Attribut noch: das Gate
	 * wird angezeigt (inkl. automatischem KI-Vorschlag) und blockiert
	 * ki-berater-content-body, bis der Haendler bestaetigt hat.
	 */
	function loadCoverage() {
		var body = document.getElementById( 'ki-berater-content-body' );
		if ( body ) {
			body.style.display = 'none';
		}
		hideVariationGate();
		showStatusMessage( STR_LOADING_PRODUCTS, 'info', false );

		var categoryIdsForSubcategory = [];

		fetchExternalCategories( selectedSubcategoryId )
			.then( function ( externalCategories ) {
				if ( ! externalCategories.length ) {
					throw new Error( STR_NO_WOOCOMMERCE_CATEGORIES_ASSIGNED );
				}

				categoryIdsForSubcategory = externalCategories.map( function ( category ) {
					return category.external_category_id;
				} );

				return fetchVariationAttributeSamples( categoryIdsForSubcategory );
			} )
			.then( function ( attributeSamples ) {
				if ( ! attributeSamples.length ) {
					// Keine Variationsprodukte in dieser Subkategorie - kein
					// Gate noetig.
					hideStatusMessage();
					loadProductsAndState( categoryIdsForSubcategory, [] );
					return;
				}

				return fetchVariationAttributesState( selectedSubcategoryId ).then( function ( state ) {
					var confirmedByAttribute = {};
					state.forEach( function ( entry ) {
						if ( entry.bestaetigt ) {
							confirmedByAttribute[ entry.attribut ] = entry;
						}
					} );

					var allConfirmed = attributeSamples.every( function ( sample ) {
						return Boolean( confirmedByAttribute[ sample.attribut ] );
					} );

					if ( ! allConfirmed ) {
						hideStatusMessage();
						var gate = document.getElementById( 'ki-berater-content-variation-gate' );
						if ( gate ) {
							gate.style.display = 'block';
						}
						// Bereits bestaetigte Attribute als Ausgangspunkt
						// uebernehmen (bestaetigt=true, relevant unveraendert),
						// noch unbestaetigte werden gleich per KI-Vorschlag
						// befuellt (siehe runVariationGateAnalysis()) - so geht
						// eine TEILWEISE bereits bestaetigte Klassifizierung
						// nicht verloren, nur weil seither ein neues Attribut
						// hinzugekommen ist.
						currentVariationGateDraft = attributeSamples.map( function ( sample ) {
							var confirmed = confirmedByAttribute[ sample.attribut ];
							return {
								attribut: sample.attribut,
								beispielwerte: sample.beispielwerte,
								relevant: confirmed ? Boolean( confirmed.relevant ) : false,
								quelle: confirmed ? confirmed.quelle : 'vorschlag',
							};
						} );
						renderVariationGate();

						var unconfirmedSamples = attributeSamples.filter( function ( sample ) {
							return ! confirmedByAttribute[ sample.attribut ];
						} );
						if ( unconfirmedSamples.length ) {
							runVariationGateAnalysis( unconfirmedSamples ).then( function () {
								// runVariationGateAnalysis() baut den Entwurf NUR
								// aus den uebergebenen (unbestaetigten) Attributen
								// neu auf - bereits bestaetigte muessen danach
								// wieder ergaenzt werden.
								var alreadyConfirmedEntries = attributeSamples
									.filter( function ( sample ) {
										return Boolean( confirmedByAttribute[ sample.attribut ] );
									} )
									.map( function ( sample ) {
										var confirmed = confirmedByAttribute[ sample.attribut ];
										return {
											attribut: sample.attribut,
											beispielwerte: sample.beispielwerte,
											relevant: Boolean( confirmed.relevant ),
											quelle: confirmed.quelle,
										};
									} );
								currentVariationGateDraft = alreadyConfirmedEntries.concat( currentVariationGateDraft );
								renderVariationGate();
							} );
						}
						return;
					}

					hideStatusMessage();
					var relevantAttributeNames = attributeSamples
						.map( function ( sample ) {
							return confirmedByAttribute[ sample.attribut ];
						} )
						.filter( function ( entry ) {
							return entry.relevant;
						} )
						.map( function ( entry ) {
							return entry.attribut;
						} );
					loadProductsAndState( categoryIdsForSubcategory, relevantAttributeNames );
				} );
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_PRODUCTS_LOAD_FAILED_PREFIX + error.message, 'error', false );
			} );
	}

	function stopPolling() {
		if ( pollTimer ) {
			window.clearInterval( pollTimer );
			pollTimer = null;
		}
	}

	/**
	 * Fragt alle POLL_INTERVAL_MS GET /content/state ab und aktualisiert
	 * damit processedSkuLookup + renderProgress(), SOLANGE diese Seite offen
	 * bleibt - steuert die Hintergrundverarbeitung selbst NICHT (die laeuft
	 * serverseitig unabhaengig davon weiter, siehe Modul-Docstring). Erkennt
	 * "fertig" rein daran, dass processedCount die Gesamtzahl erreicht (kein
	 * eigener "laeuft noch"-Status vom Server) - stoppt sich dann selbst und
	 * setzt die Buttons zurueck. Ein einzelner Poll-Fehler (z. B. kurzer
	 * Netzwerkaussetzer) bricht das Polling NICHT ab, der naechste Versuch
	 * folgt einfach beim naechsten Intervall.
	 */
	function startPolling( activeButton, otherButtons ) {
		stopPolling();

		// Neuer Lauf - Stillstands-Erkennung frisch beginnen (siehe
		// PROGRESS_STALL_THRESHOLD_MS-Kommentar oben), unabhaengig vom
		// Zustand eines eventuellen vorherigen Laufs dieser Seite.
		lastProgressChangeTime = Date.now();
		lastKnownProcessedCount = -1;
		highLoadMessageShown = false;
		deferredMessageShown = false;

		pollTimer = window.setInterval( function () {
			fetchContentState( selectedSubcategoryId )
				.then( function ( state ) {
					processedSkuLookup = {};
					state.produkte.forEach( function ( product ) {
						processedSkuLookup[ product.sku ] = true;
					} );
					renderProgress();

					var total = currentAllProducts.length;
					var processedCount = currentAllProducts.filter( function ( product ) {
						return Boolean( processedSkuLookup[ product.sku ] );
					} ).length;
					var deferredCount = state.deferred_count || 0;

					if ( total === 0 || processedCount >= total ) {
						stopPolling();
						isProcessing = false;
						setButtonLoading( activeButton, false );
						otherButtons.forEach( function ( button ) {
							setButtonDisabled( button, false );
						} );
						renderProgress();
						showStatusMessage(
							STR_PROCESSING_COMPLETE_PREFIX + processedCount + STR_PROCESSING_COMPLETE_MIDDLE + total + ').',
							'success',
							true
						);
						// Diese Subkategorie kann sich soeben aus der "Noch
						// offen"-Uebersicht herausgearbeitet haben.
						loadOpenOverview();
						return;
					}

					// Praezisere Meldung hat Vorrang vor der generischen
					// "hohe Nachfrage"-Stillstandsmeldung (siehe Kommentar bei
					// deferredMessageShown oben) - deshalb zuerst geprueft, und
					// der Stillstands-Zweig darunter greift bei deferredCount>0
					// erst gar nicht.
					if ( deferredCount > 0 ) {
						if ( ! deferredMessageShown ) {
							deferredMessageShown = true;
							highLoadMessageShown = false;
							showStatusMessage( deferredCount + STR_DEFERRED_MESSAGE_SUFFIX, 'info', false );
						}
					} else if ( deferredMessageShown ) {
						deferredMessageShown = false;
						hideStatusMessage();
					}

					if ( processedCount !== lastKnownProcessedCount ) {
						lastKnownProcessedCount = processedCount;
						lastProgressChangeTime = Date.now();
						if ( highLoadMessageShown ) {
							highLoadMessageShown = false;
							hideStatusMessage();
						}
					} else if (
						deferredCount === 0 &&
						! highLoadMessageShown &&
						Date.now() - lastProgressChangeTime >= PROGRESS_STALL_THRESHOLD_MS
					) {
						highLoadMessageShown = true;
						showStatusMessage( STR_HIGH_LOAD_MESSAGE, 'info', false );
					}
				} )
				.catch( function () {
					// Poll-Fehler nicht fatal, siehe Docstring oben - kein
					// showStatusMessage() hier, sonst wuerde die "laeuft im
					// Hintergrund"-Meldung bei jedem kurzen Netzwerkfehler
					// ueberschrieben.
				} );
		}, POLL_INTERVAL_MS );
	}

	/**
	 * Startet die Hintergrundverarbeitung fuer products (POST
	 * /content/process-subcategory) und danach das Polling (siehe
	 * startPolling()) - gemeinsam genutzt von "Verbleibende verarbeiten",
	 * "Alle neu verarbeiten" und "Force". activeButton ist der tatsaechlich
	 * geklickte Button (bekommt den Ladetext), otherButtons (Array) werden
	 * waehrenddessen nur deaktiviert (siehe setButtonDisabled()) -
	 * verhindert einen zweiten, parallel gestarteten Verarbeitungsversuch
	 * ueber einen der jeweils anderen Buttons. vollstaendigerKatalog siehe
	 * processSubcategory() - von jedem der drei Aufrufer unten explizit
	 * gesetzt, bewusst kein Default hier.
	 */
	function startProcessing( products, activeButton, otherButtons, vollstaendigerKatalog ) {
		isProcessing = true;
		setButtonLoading( activeButton, true, STR_PROCESSING );
		otherButtons.forEach( function ( button ) {
			setButtonDisabled( button, true );
		} );
		renderProgress();

		processSubcategory( selectedSubcategoryId, tenantId, products, vollstaendigerKatalog )
			.then( function () {
				showStatusMessage(
					STR_PROCESSING_CONTINUES_IN_BACKGROUND,
					'info',
					false
				);
				startPolling( activeButton, otherButtons );
			} )
			.catch( function ( error ) {
				isProcessing = false;
				setButtonLoading( activeButton, false );
				otherButtons.forEach( function ( button ) {
					setButtonDisabled( button, false );
				} );
				renderProgress();
				showStatusMessage( STR_PROCESSING_START_FAILED_PREFIX + error.message, 'error', false );
			} );
	}

	function handleProcessRemainingButtonClick() {
		var remaining = currentAllProducts.filter( function ( product ) {
			return ! processedSkuLookup[ product.sku ];
		} );

		if ( ! remaining.length ) {
			showStatusMessage( STR_ALL_PRODUCTS_ALREADY_PROCESSED, 'info', true );
			return;
		}

		var processRemainingButton = document.getElementById( 'ki-berater-content-process-remaining-button' );
		var reprocessAllButton = document.getElementById( 'ki-berater-content-reprocess-all-button' );
		var forceReprocessAllButton = document.getElementById( 'ki-berater-content-force-reprocess-all-button' );
		// remaining ist NUR die noch nicht verarbeiteten Produkte, NICHT der
		// vollstaendige Katalog.
		startProcessing( remaining, processRemainingButton, [ reprocessAllButton, forceReprocessAllButton ], false );
	}

	/**
	 * Schickt die VOLLSTAENDIGE Produktliste, OHNE vorher zu loeschen - der
	 * Server entscheidet je Produkt selbst, ob eine (Neu-)Verarbeitung noetig ist
	 * (siehe admin/content.py, process_all_products()). Fuer den
	 * destruktiven Vollstaendig-Fall siehe
	 * handleForceReprocessAllButtonClick() unten.
	 */
	function handleReprocessAllButtonClick() {
		if ( ! window.confirm( STR_CONFIRM_REPROCESS_ALL ) ) {
			return;
		}

		var processRemainingButton = document.getElementById( 'ki-berater-content-process-remaining-button' );
		var reprocessAllButton = document.getElementById( 'ki-berater-content-reprocess-all-button' );
		var forceReprocessAllButton = document.getElementById( 'ki-berater-content-force-reprocess-all-button' );
		// currentAllProducts ist der VOLLSTAENDIGE Katalog.
		startProcessing( currentAllProducts, reprocessAllButton, [ processRemainingButton, forceReprocessAllButton ], true );
	}

	/**
	 * Force-Neuverarbeitung (eigener Button) - loescht
	 * zuerst per DELETE /content/{subcategory_id} (siehe resetContent())
	 * ALLE bestehenden Embeddings dieser Subkategorie und verarbeitet danach
	 * ALLE Produkte neu, unabhaengig von ihrem eigenen Aenderungsdatum (z. B.
	 * nach einer neuen Kausalketten-Version noetig).
	 */
	function handleForceReprocessAllButtonClick() {
		if ( ! window.confirm( STR_CONFIRM_FORCE_REPROCESS_ALL ) ) {
			return;
		}

		var processRemainingButton = document.getElementById( 'ki-berater-content-process-remaining-button' );
		var reprocessAllButton = document.getElementById( 'ki-berater-content-reprocess-all-button' );
		var forceReprocessAllButton = document.getElementById( 'ki-berater-content-force-reprocess-all-button' );
		setButtonLoading( forceReprocessAllButton, true, STR_RESETTING );
		setButtonDisabled( processRemainingButton, true );
		setButtonDisabled( reprocessAllButton, true );
		showStatusMessage( STR_RESETTING_EXISTING_DATA, 'info', false );

		resetContent( selectedSubcategoryId )
			.then( function () {
				processedSkuLookup = {};
				// currentAllProducts ist der VOLLSTAENDIGE Katalog.
				startProcessing( currentAllProducts, forceReprocessAllButton, [
					processRemainingButton,
					reprocessAllButton,
				], true );
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_RESET_FAILED_PREFIX + error.message, 'error', false );
				setButtonLoading( forceReprocessAllButton, false );
				setButtonDisabled( processRemainingButton, false );
				setButtonDisabled( reprocessAllButton, false );
			} );
	}

	function handleSubcategoryChange() {
		// Polling der VORHERIGEN Subkategorie darf nicht in die neu gewaehlte
		// hineinlaufen (falsche subcategory_id, falscher currentAllProducts-
		// Stand) - immer zuerst stoppen, unabhaengig davon, ob ueberhaupt
		// eines lief.
		stopPolling();
		isProcessing = false;

		var select = document.getElementById( 'ki-berater-content-subcategory-select' );
		selectedSubcategoryId = select ? select.value : '';

		hideStatusMessage();
		currentAllProducts = [];
		processedSkuLookup = {};

		var body = document.getElementById( 'ki-berater-content-body' );
		var causalChainHint = document.getElementById( 'ki-berater-content-no-causal-chain-hint' );
		if ( body ) {
			body.style.display = 'none';
		}
		if ( causalChainHint ) {
			causalChainHint.style.display = 'none';
		}
		hideVariationGate();

		if ( ! selectedSubcategoryId ) {
			return;
		}

		showStatusMessage( STR_CHECKING_CAUSAL_CHAIN_STATE, 'info', false );

		fetchCausalChainState( selectedSubcategoryId )
			.then( function ( state ) {
				if ( state.version === null || state.version === undefined ) {
					hideStatusMessage();
					if ( causalChainHint ) {
						causalChainHint.style.display = 'block';
					}
					return;
				}

				loadCoverage();
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_CAUSAL_CHAIN_STATE_LOAD_FAILED_PREFIX + error.message, 'error', false );
			} );
	}

	// -----------------------------------------------------------------------
	// Verarbeitungs-Warteschlange (Entscheidung DT im Chat 30.11.2026): alle
	// Subkategorien mit freigegebener Kausalkette nacheinander im Hintergrund
	// verarbeiten. Die eigentliche Arbeit macht der WP-Cron in
	// admin/verarbeitung-warteschlange.php - diese Seite startet, zeigt den
	// Stand (Abfrage alle WARTESCHLANGE_POLL_MS, solange sie laeuft) und kann
	// abbrechen.
	// -----------------------------------------------------------------------
	var warteschlangeNonce = config.warteschlangeNonce || '';
	var WARTESCHLANGE_POLL_MS = 15000;
	var warteschlangeTimer = null;
	var STR_QUEUE_RUNNING_PREFIX = strings.queueStatusRunningPrefix || 'Running: ';
	var STR_QUEUE_DONE = strings.queueStatusDone || 'Done: ';
	var STR_QUEUE_OF = strings.queueStatusOf || ' of ';
	var STR_QUEUE_IDLE = strings.queueStatusIdle || 'No processing queue is running.';
	var STR_QUEUE_WAITING =
		strings.queueStatusWaiting || 'Starting - the first subcategory follows within a few minutes.';
	var STR_QUEUE_FINISHED = strings.queueStatusFinished || 'Queue finished.';
	var STR_QUEUE_SKIPPED_PREFIX = strings.queueSkippedPrefix || 'Skipped: ';
	var STR_QUEUE_ACTION_FAILED = strings.queueActionFailed || 'The processing queue could not be updated.';
	var QUEUE_SKIP_REASONS = {
		gate: strings.queueSkippedGate || 'variation attributes not yet confirmed',
		keine_kategorien: strings.queueSkippedNoCategories || 'no WooCommerce category assigned',
		stillstand: strings.queueSkippedStalled || 'processing did not progress',
		abruf: strings.queueSkippedError || 'could not be loaded',
	};

	/**
	 * Reine Funktion: Statuszeile aus dem Stand von
	 * ki_berater_warteschlange_fuer_anzeige().
	 */
	function warteschlangeStatusText( stand ) {
		if ( ! stand || ! stand.gesamt ) {
			return STR_QUEUE_IDLE;
		}
		var fortschritt = STR_QUEUE_DONE + stand.erledigt + STR_QUEUE_OF + stand.gesamt;
		if ( ! stand.laeuft ) {
			return STR_QUEUE_FINISHED + ' ' + fortschritt;
		}
		if ( ! stand.aktiv ) {
			return STR_QUEUE_WAITING + ' ' + fortschritt;
		}
		return STR_QUEUE_RUNNING_PREFIX + stand.aktiv + ' · ' + fortschritt;
	}

	function warteschlangeAufruf( action, method ) {
		var params = new URLSearchParams();
		params.set( 'action', action );
		params.set( 'nonce', warteschlangeNonce );
		var options = method === 'POST' ? { method: 'POST', body: params } : {};
		var url = method === 'POST' ? ajaxUrl : ajaxUrl + '?' + params.toString();
		return fetch( url, options )
			.then( function ( response ) {
				return response.json();
			} )
			.then( function ( body ) {
				if ( ! body || ! body.success ) {
					throw new Error( ( body && body.data && body.data.message ) || STR_QUEUE_ACTION_FAILED );
				}
				return body.data;
			} );
	}

	function renderWarteschlange( stand ) {
		var status = document.getElementById( 'ki-berater-content-queue-status' );
		var skipped = document.getElementById( 'ki-berater-content-queue-skipped' );
		var startButton = document.getElementById( 'ki-berater-content-queue-start-button' );
		var cancelButton = document.getElementById( 'ki-berater-content-queue-cancel-button' );

		if ( status ) {
			status.textContent = warteschlangeStatusText( stand );
		}
		if ( skipped ) {
			skipped.innerHTML = '';
			( ( stand && stand.uebersprungen ) || [] ).forEach( function ( eintrag ) {
				var item = document.createElement( 'li' );
				item.textContent =
					STR_QUEUE_SKIPPED_PREFIX + eintrag.name + ' (' + ( QUEUE_SKIP_REASONS[ eintrag.grund ] || eintrag.grund ) + ')';
				skipped.appendChild( item );
			} );
		}
		var laeuft = Boolean( stand && stand.laeuft );
		if ( startButton ) {
			startButton.style.display = laeuft ? 'none' : '';
		}
		if ( cancelButton ) {
			cancelButton.style.display = laeuft ? '' : 'none';
		}

		if ( warteschlangeTimer ) {
			clearTimeout( warteschlangeTimer );
			warteschlangeTimer = null;
		}
		if ( laeuft ) {
			warteschlangeTimer = setTimeout( ladeWarteschlange, WARTESCHLANGE_POLL_MS );
		}
	}

	function ladeWarteschlange() {
		if ( ! warteschlangeNonce ) {
			return;
		}
		warteschlangeAufruf( 'ki_berater_warteschlange_stand', 'GET' )
			.then( renderWarteschlange )
			.catch( function () {
				// Nicht fatal - die Warteschlange ist ein Zusatz, die
				// Einzelverarbeitung unten funktioniert unabhaengig davon.
			} );
	}

	function handleWarteschlangeStarten() {
		var button = document.getElementById( 'ki-berater-content-queue-start-button' );
		setButtonLoading( button, true );
		warteschlangeAufruf( 'ki_berater_warteschlange_starten', 'POST' )
			.then( renderWarteschlange )
			.catch( function ( error ) {
				showStatusMessage( error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( button, false );
			} );
	}

	function handleWarteschlangeAbbrechen() {
		var button = document.getElementById( 'ki-berater-content-queue-cancel-button' );
		setButtonLoading( button, true );
		warteschlangeAufruf( 'ki_berater_warteschlange_abbrechen', 'POST' )
			.then( renderWarteschlange )
			.catch( function ( error ) {
				showStatusMessage( error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( button, false );
			} );
	}

	if ( typeof document !== 'undefined' ) {
		document.addEventListener( 'DOMContentLoaded', function () {
			var select = document.getElementById( 'ki-berater-content-subcategory-select' );
			var processRemainingButton = document.getElementById( 'ki-berater-content-process-remaining-button' );
			var reprocessAllButton = document.getElementById( 'ki-berater-content-reprocess-all-button' );
			var forceReprocessAllButton = document.getElementById( 'ki-berater-content-force-reprocess-all-button' );
			var variationGateReanalyzeButton = document.getElementById(
				'ki-berater-content-variation-gate-reanalyze-button'
			);
			var variationGateConfirmButton = document.getElementById(
				'ki-berater-content-variation-gate-confirm-button'
			);

			if ( select ) {
				select.addEventListener( 'change', handleSubcategoryChange );
			}
			if ( processRemainingButton ) {
				processRemainingButton.addEventListener( 'click', handleProcessRemainingButtonClick );
			}
			if ( reprocessAllButton ) {
				reprocessAllButton.addEventListener( 'click', handleReprocessAllButtonClick );
			}
			if ( forceReprocessAllButton ) {
				forceReprocessAllButton.addEventListener( 'click', handleForceReprocessAllButtonClick );
			}
			if ( variationGateReanalyzeButton ) {
				variationGateReanalyzeButton.addEventListener( 'click', handleVariationGateReanalyzeClick );
			}
			if ( variationGateConfirmButton ) {
				variationGateConfirmButton.addEventListener( 'click', handleVariationGateConfirmClick );
			}
			var queueStartButton = document.getElementById( 'ki-berater-content-queue-start-button' );
			var queueCancelButton = document.getElementById( 'ki-berater-content-queue-cancel-button' );
			if ( queueStartButton ) {
				queueStartButton.addEventListener( 'click', handleWarteschlangeStarten );
			}
			if ( queueCancelButton ) {
				queueCancelButton.addEventListener( 'click', handleWarteschlangeAbbrechen );
			}

			loadSubcategories();
			loadOpenOverview();
			ladeWarteschlange();

			// Erneut laden bei jedem Tab-Wechsel (siehe js/tabs.js): sonst zeigt
			// dieser Tab nach einem rein client-seitigen Wechsel weiterhin den Stand
			// von VOR einer zwischenzeitlich in "Kausalketten" bestaetigten
			// Kausalkette. loadSubcategories()/loadOpenOverview() sind beide
			// idempotent - ein erneuter Aufruf bei JEDEM Wechsel zu diesem Tab ist
			// deshalb gefahrlos.
			if ( typeof document.addEventListener === 'function' ) {
				document.addEventListener( 'ki-berater-tab-activated', function ( event ) {
					if ( event.detail && event.detail.panelId === 'ki-berater-tab-panel-content' ) {
						loadSubcategories();
						loadOpenOverview();
						ladeWarteschlange();
					}
				} );
			}
		} );
	}
} )();
