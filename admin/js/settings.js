/**
 * Einstellungen-Seite (ARCHITECTURE.md Abschnitt 4.6 + Punkt 9 der offenen
 * Entscheidungen). Analog zu js/causal-chain.js aufgebaut (gleiche
 * Status-Message-Funktionen, gleicher Ladezustands-Stil per
 * setButtonLoading() - bewusst dupliziert, nicht importiert, kein Build-Step
 * im Plugin), aber ohne WP-AJAX-Umweg: GET /tenants/me, PATCH /tenants/settings
 * und die Tonalitaets-Endpunkte (siehe unten) gehen direkt gegen die
 * Kern-API, kein WooCommerce-Zugriff noetig.
 *
 * Ablauf: beim Laden GET /tenants/me -> Verbindungsstatus-Karte befuellen,
 * KI-Modell-Radio + Wissenspool-Checkbox + Eskalationsziel-Radio/-Feld auf
 * den geladenen Stand setzen. "Speichern" liest ALLE vier Formularwerte
 * (nicht nur den geaenderten - siehe updateTenantSettings()) und schickt sie
 * zusammen per PATCH /tenants/settings, danach GET /tenants/me erneut, damit
 * die Karte den tatsaechlich gespeicherten Stand zeigt (gleiches Prinzip wie
 * handleSaveButtonClick() in causal-chain.js: Server-Antwort nachladen statt
 * lokal zu spekulieren).
 *
 * BYOK-Schluesselfeld: siehe admin/settings-page.php - bleibt IMMER
 * deaktiviert, nur die Radio-Auswahl (llm_sourcing) wird gespeichert.
 *
 * TONALITAET (TEIL A, Folgeauftrag "Konfigurierbare Tonalitaet",
 * admin/tonality.py): EIGENER, unabhaengiger Lade-/Speicher-Pfad -
 * fetchTonality()/renderTonalityState() beim Laden, "Tonalität speichern"
 * ruft POST /tonality/save auf (ANDERER Endpunkt als der globale
 * "Speichern"-Button oben, siehe Auftrag Punkt 4) - deshalb bewusst NICHT
 * Teil von loadState()s/handleSaveButtonClick()s gemeinsamer
 * Statusmeldung/Fehlerbehandlung, ein Fehlschlag hier soll die
 * Kernverbindungsstatus-Meldung nicht ueberschreiben. "Tonalitaet
 * analysieren" (POST /tonality/analyze) liefert 2-3 Vorschlaege
 * (renderTonalitySuggestions()), die editierbar sind - beim Speichern
 * entscheidet getSelectedTonalityData(), ob tonalitaet_quelle 'analysiert'
 * (ausgewaehlter Vorschlag UNVERAENDERT) oder 'manuell' (Freitextfeld ODER
 * ein bearbeiteter Vorschlag) ist, siehe dort.
 *
 * SUPPORT-KONTAKT / ESKALATIONSZIEL (TEIL B, Folgeauftrag "Konfigurierbares
 * Eskalationsziel mit ehrlicherem Linktext", admin/tenant_registration.py):
 * eskalation_typ/eskalation_ziel sind TEIL des globalen PATCH
 * /tenants/settings-Aufrufs (EIN "Speichern"-Button fuer alle vier Felder,
 * siehe oben) - KEIN eigener Endpunkt/Button, anders als Tonalitaet.
 * eskalation_ziel ist EIN einzelnes Datenbankfeld, das je nach
 * eskalation_typ entweder eine E-Mail-Adresse oder eine URL enthaelt - die
 * Seite zeigt dafuer bewusst ZWEI getrennte Eingabefelder (bessere
 * Platzhalter/Beschriftung je Typ), von denen beim Speichern nur das
 * jeweils zum aktuell ausgewaehlten Typ passende gelesen wird (siehe
 * handleSaveButtonClick()) - beim Umschalten zwischen den Radios bleibt der
 * bereits eingegebene Inhalt BEIDER Felder lokal erhalten (kein
 * gegenseitiges Ueberschreiben), erst ein Neuladen der Seite zeigt wieder
 * nur das tatsaechlich gespeicherte Feld (siehe renderSettingsForm()).
 *
 * WISSENSPOOL-TEILNAHME (Folgeauftrag "Wissenspool als echter Moat" TEIL C):
 * die Checkbox selbst existierte bereits, war aber rein kosmetisch an
 * billing_mode gebunden (wird von KEINER Stelle im Code tatsaechlich
 * ausgewertet) - jetzt an das neue, echte state.wissenspool_teilnahme-Feld
 * gebunden (Teil des globalen "Speichern"-Buttons wie zuvor). Fuer einen
 * Gratis-Mandanten (state.tarifstufe === 'free') ist die Teilnahme
 * verpflichtend: Checkbox angehakt UND deaktiviert (admin/tenant_registration.py
 * update_tenant_settings() lehnt eine Aenderung dort ohnehin mit 400 ab) -
 * siehe renderSettingsForm()/handleSaveButtonClick().
 *
 * WILLKOMMENS-HINWEIS (Folgeauftrag "Onboarding-Funktionen: Hilfe-Reiter +
 * einfache Guided Tour" TEIL B, admin/dashboard-page.php
 * #ki-berater-willkommen-banner): einzige Ausnahme vom "nur Einstellungen-
 * Seite"-Scope oben - lebt hier, weil handleApiSecretSetupClick()/
 * handleKaufVerbindenClick() bereits genau die zwei geforderten Ausloeser
 * sind ("Uebergang 'noch nicht eingerichtet' -> 'Eingerichtet ✓'"), siehe
 * showWillkommenBanner()/dismissWillkommenBanner().
 */
( function () {
	'use strict';

	var config = ( typeof window !== 'undefined' && window.kiBeraterSettingsConfig ) || {};
	var apiUrl = config.apiUrl || 'https://api.dt-pm.eu';
	var tenantId = config.tenantId || '';
	// Folgeauftrag "Zugriffsschutz" TEIL A: wird bei JEDEM Kern-API-Aufruf
	// dieser Datei als X-Tenant-Secret-Header mitgeschickt (siehe
	// admin/settings-page.php fuer die serverseitige Herkunft) - liegt
	// server-seitig in der WordPress-Options-Tabelle, hier nur zur Laufzeit
	// im Speicher, nicht dauerhaft im JS-Quelltext sichtbar. Bewusst NEU
	// ZUWEISBAR (kein const): handleApiSecretSetupClick() (Folgeauftrag
	// "Nachtraegliche Geheimnis-Erzeugung fuer Bestandsmandanten") setzt
	// diese Closure-Variable nach erfolgreicher Einrichtung neu, damit ALLE
	// folgenden fetch()-Aufrufe in dieser Datei ab sofort das neue Geheimnis
	// mitschicken, ganz ohne Seiten-Reload.
	var apiSecret = config.apiSecret || '';

	// Folgeauftrag "Sprachweitergabe an admin-seitige Claude-Aufrufe": siehe
	// admin/settings-page.php fuer die Herkunft (get_bloginfo('language')).
	var sprache = config.sprache || '';

	// Folgeauftrag "Nachtraegliche Geheimnis-Erzeugung fuer Bestandsmandanten"
	// TEIL B - siehe admin/settings-page.php Docblock. ajaxUrl/-Action/-Nonce
	// NUR fuer diesen EINEN WP-AJAX-Aufruf gebraucht (settings-page.php hat
	// sonst keinen eigenen AJAX-Endpunkt, siehe dortiger Docblock).
	var ajaxUrl = config.ajaxUrl || '';
	var saveApiSecretAction = config.saveApiSecretAction || 'ki_berater_save_api_secret';
	var saveApiSecretNonce = config.saveApiSecretNonce || '';

	// Folgeauftrag "Onboarding-Funktionen: Hilfe-Reiter + einfache Guided
	// Tour" TEIL B (siehe admin/dashboard-page.php Docblock fuer
	// #ki-berater-willkommen-banner selbst, ausserhalb des von dieser Datei
	// sonst behandelten Tab-Panels - lebt trotzdem hier, weil genau diese
	// Datei BEIDE bestehenden Ausloeser-Erfolgsfaelle besitzt, siehe
	// showWillkommenBanner()/dismissWillkommenBanner() unten). Bewusst NEU
	// ZUWEISBAR (kein const): dismissWillkommenBanner() setzt diese
	// Closure-Variable nach dem Schliessen sofort auf true, damit ein
	// zweiter Ausloeser-Erfolg (z. B. erst Einrichten, danach noch Kauf
	// verbinden in DERSELBEN Sitzung) den Hinweis nicht erneut einblendet.
	var willkommenGezeigt = !! config.willkommenGezeigt;
	var dismissWillkommenAction = config.dismissWillkommenAction || 'ki_berater_dismiss_willkommen';
	var dismissWillkommenNonce = config.dismissWillkommenNonce || '';

	// Folgeauftrag "Umstellung auf Englisch als Quelltext-Sprache" TEIL B:
	// ALLE sichtbaren Text-Literale kommen jetzt aus admin/settings-page.php
	// (dort __()-gewrappt) - siehe frontend/js/chat-widget.js fuer dieselbe
	// Begruendung/dasselbe Muster. Reine Notfall-Fallbacks unten, falls
	// config.strings ausnahmsweise leer/unvollstaendig ankommt.
	var strings = config.strings || {};
	var STR_TONALITY_PRESET_FACTUAL_LABEL = strings.tonalityPresetFactualLabel || 'Factual and knowledgeable';
	var STR_TONALITY_PRESET_FACTUAL_DESC =
		strings.tonalityPresetFactualDesc ||
		'Describe products precisely and with technical terms, avoid marketing fluff, and address customers formally.';
	var STR_TONALITY_PRESET_CASUAL_LABEL = strings.tonalityPresetCasualLabel || 'Casual and personal';
	var STR_TONALITY_PRESET_CASUAL_DESC =
		strings.tonalityPresetCasualDesc ||
		'Address customers informally, in a warm, everyday tone with the occasional wink.';
	var STR_TONALITY_PRESET_PREMIUM_LABEL = strings.tonalityPresetPremiumLabel || 'Premium and exclusive';
	var STR_TONALITY_PRESET_PREMIUM_DESC =
		strings.tonalityPresetPremiumDesc ||
		'Emphasize quality and exclusivity in refined, understated language, always formal.';
	var STR_TENANT_STATE_LOAD_FAILED = strings.tenantStateLoadFailed || 'Tenant status could not be loaded (HTTP ';
	var STR_CONTRACT_ALREADY_CLAIMED =
		strings.contractAlreadyClaimed ||
		'This contract number has already been assigned to another shop - please check or contact us.';
	var STR_AMOUNT_NO_TIER_MATCH =
		strings.amountNoTierMatch ||
		'The amount paid could not be clearly matched to a pricing tier - please contact support.';
	var STR_CONNECT_PURCHASE_FAILED = strings.connectPurchaseFailed || 'Connecting purchase failed (HTTP ';
	var STR_PLEASE_ENTER_CONTRACT_NUMBER =
		strings.pleaseEnterContractNumber || 'Please enter a contract number or license key.';
	var STR_CONNECTING_PURCHASE = strings.connectingPurchase || 'Connecting...';
	var STR_PURCHASE_CONNECTED_SUCCESS =
		strings.purchaseConnectedSuccess || 'Purchase connected - pricing tier detected automatically.';
	var STR_CONNECT_PURCHASE_FAILED_PREFIX = strings.connectPurchaseFailedPrefix || 'Connecting purchase failed: ';
	// Folgeauftrag "Zweiter Kauf verbinden-Pfad fuer dt-pm.eu-Lizenzschluessel"
	// TEIL B Punkt 4 - siehe lizenzVerbinden() unten.
	var STR_LICENSE_KEY_INVALID = strings.licenseKeyInvalid || 'This license key is not valid - please check for typos.';
	var STR_LICENSE_KEY_UNKNOWN =
		strings.licenseKeyUnknown ||
		'This license key is not known to us - please check for typos or contact support.';
	var STR_LICENSE_KEY_WRONG_PRODUCT =
		strings.licenseKeyWrongProduct || 'This license key belongs to a different product.';
	var STR_LICENSE_KEY_NO_SEATS_LEFT =
		strings.licenseKeyNoSeatsLeft || 'This license key has no free seats left for another shop.';
	var STR_LICENSE_KEY_NOT_CURRENTLY_VALID =
		strings.licenseKeyNotCurrentlyValid || 'This license key exists, but is not currently valid.';
	var STR_LICENSE_SERVICE_UNREACHABLE =
		strings.licenseServiceUnreachable || 'The license service is currently unreachable - please try again later.';
	// Folgeauftrag "Testmonat im Backoffice erreichbar machen" - siehe
	// startTestmonat()/handleStartTestmonatClick() unten.
	var STR_STARTING_TRIAL_MONTH = strings.startingTrialMonth || 'Starting...';
	var STR_TRIAL_MONTH_STARTED =
		strings.trialMonthStarted || 'Trial month started - pricing tier upgraded for 30 days.';
	var STR_TRIAL_MONTH_START_FAILED = strings.trialMonthStartFailed || 'Starting trial month failed (HTTP ';
	var STR_TRIAL_MONTH_START_FAILED_PREFIX =
		strings.trialMonthStartFailedPrefix || 'Starting trial month failed: ';
	var STR_TRIAL_MONTH_ALREADY_USED =
		strings.trialMonthAlreadyUsed || "You've already used your one-time trial month.";
	// Muss mit admin/tenant_registration.py _TESTMONAT_LAUFZEIT_TAGE
	// uebereinstimmen (JS kann diese Python-Konstante nicht importieren) -
	// rein informativ fuer die Restlaufzeit-Anzeige, KEINE eigene
	// Durchsetzung hier (die serverseitige 30-Tage-Pruefung entscheidet
	// tatsaechlich, siehe check_testmonat()).
	var TESTMONAT_LAUFZEIT_TAGE = 30;
	var STR_SECRET_ALREADY_EXISTS =
		strings.secretAlreadyExists || 'A secret is already stored for this tenant - please reload the page.';
	var STR_SETUP_FAILED = strings.setupFailed || 'Setup failed (HTTP ';
	var STR_SAVE_CREDENTIALS_FAILED = strings.saveCredentialsFailed || 'Saving the credentials failed (HTTP ';
	var STR_SAVE_CREDENTIALS_FAILED_GENERIC =
		strings.saveCredentialsFailedGeneric || 'Saving the credentials failed.';
	var STR_SETTING_UP = strings.settingUp || 'Setting up...';
	var STR_SETUP_FAILED_PREFIX = strings.setupFailedPrefix || 'Setup failed: ';
	var STR_SAVE_FAILED = strings.saveFailed || 'Saving failed (HTTP ';
	var STR_TONALITY_LOAD_FAILED = strings.tonalityLoadFailed || 'Tone of voice could not be loaded (HTTP ';
	var STR_TONALITY_ANALYSIS_FAILED = strings.tonalityAnalysisFailed || 'Tone-of-voice analysis failed (HTTP ';
	var STR_CONNECTED_BADGE = strings.connectedBadge || 'Active';
	var STR_DISCONNECTED_BADGE = strings.disconnectedBadge || 'Inactive';
	var STR_UNKNOWN = strings.unknown || '(unknown)';
	var STR_OWN_KEY_STORED = strings.ownKeyStored || 'Own key stored ✓';
	var STR_NO_OWN_KEY_STORED = strings.noOwnKeyStored || 'No own key stored';
	var STR_CURRENT_ACTIVE_TONALITY_PREFIX = strings.currentActiveTonalityPrefix || 'Currently active tone of voice: ';
	var STR_NO_TONALITY_SET_YET =
		strings.noTonalitySetYet || 'No tone of voice set yet - the default tone applies.';
	var STR_PLEASE_ENTER_EXAMPLE_URL = strings.pleaseEnterExampleUrl || 'Please enter at least one example URL.';
	var STR_ANALYZING = strings.analyzing || 'Analyzing...';
	var STR_NO_TONALITY_SUGGESTIONS = strings.noTonalitySuggestions || 'No tone-of-voice suggestions received.';
	var STR_TONALITY_ANALYSIS_FAILED_PREFIX =
		strings.tonalityAnalysisFailedPrefix || 'Tone-of-voice analysis failed: ';
	var STR_PLEASE_SELECT_SUGGESTION_OR_ENTER =
		strings.pleaseSelectSuggestionOrEnter || 'Please select a suggestion or enter your own tone of voice.';
	var STR_SAVING = strings.saving || 'Saving...';
	var STR_TONALITY_SAVED = strings.tonalitySaved || 'Tone of voice saved.';
	var STR_SAVE_FAILED_PREFIX = strings.saveFailedPrefix || 'Saving failed: ';
	var STR_LOADING_SAVED_STATE = strings.loadingSavedState || 'Loading saved status...';
	var STR_CONNECTION_STATUS_LOAD_FAILED_PREFIX =
		strings.connectionStatusLoadFailedPrefix || 'Connection status could not be loaded: ';
	var STR_SETTINGS_SAVED = strings.settingsSaved || 'Settings saved.';
	// DT-72 (admin/dashboard-page.php #ki-berater-avv-banner) - siehe
	// renderAvvBanner()/handleAvvBannerButtonClick() unten.
	var STR_AVV_BANNER_TEXT_PREFIX =
		strings.avvBannerTextPrefix || 'Please accept the current Data Processing Agreement (version ';
	var STR_AVV_BANNER_TEXT_SUFFIX = strings.avvBannerTextSuffix || ').';
	var STR_AVV_BANNER_FAILED_PREFIX = strings.avvBannerFailedPrefix || 'Saving failed: ';
	// DT-101 - siehe saveRichtlinienSeitenToWordPress()/handleSaveRichtlinienSeitenClick()
	// unten. Nonce-Variable bewusst NEU ZUWEISBAR wie saveApiSecretNonce oben,
	// gleiches Prinzip (nur falls diese Datei kuenftig einen eigenen
	// Nonce-Refresh braucht - heute ungenutzt, aber konsistent mit dem
	// Rest der Datei).
	var saveRichtlinienSeitenAction = config.saveRichtlinienSeitenAction || 'ki_berater_save_richtlinien_seiten';
	var saveRichtlinienSeitenNonce = config.saveRichtlinienSeitenNonce || '';
	var STR_RICHTLINIEN_SEITEN_SAVED = strings.richtlinienSeitenSaved || 'Page selection saved.';
	// DT-108 - siehe saveSendungsnummerMetaKeyToWordPress()/
	// handleSaveSendungsnummerMetaKeyClick() unten, gleiches Prinzip wie
	// saveRichtlinienSeitenAction/-Nonce oben.
	var saveSendungsnummerMetaKeyAction =
		config.saveSendungsnummerMetaKeyAction || 'ki_berater_save_sendungsnummer_meta_key';
	var saveSendungsnummerMetaKeyNonce = config.saveSendungsnummerMetaKeyNonce || '';
	var STR_SENDUNGSNUMMER_META_KEY_SAVED = strings.sendungsnummerMetaKeySaved || 'Tracking key saved.';
	// DT-112 (BYOK-Modellwahl, Entscheidung DT 23.10.2026) - siehe
	// fetchVerfuegbareModelle()/populateByokModellDropdown() unten.
	var STR_BYOK_MODELL_PLATFORM_DEFAULT = strings.byokModellPlatformDefault || '— Use default —';
	var STR_BYOK_MODELL_LOAD_FAILED = strings.byokModellLoadFailed || '— Could not load models —';
	// DT-119 (MCP-Bruecke) - siehe erzeugeMcpBrueckeSchluessel()/
	// widerrufeMcpBrueckeSchluessel()/renderMcpBrueckeStatus() oben.
	var STR_MCP_BRUECKE_AKTIV = strings.mcpBrueckeAktiv || 'Key active ✓';
	var STR_MCP_BRUECKE_INAKTIV = strings.mcpBrueckeInaktiv || 'No key generated yet';
	var STR_MCP_BRUECKE_ERZEUGEN_LOADING = strings.mcpBrueckeErzeugenLoading || 'Generating...';
	var STR_MCP_BRUECKE_ERZEUGEN_SUCCESS =
		strings.mcpBrueckeErzeugenSuccess || 'Key generated - copy it now, it will not be shown again.';
	var STR_MCP_BRUECKE_ERZEUGEN_FAILED = strings.mcpBrueckeErzeugenFailed || 'Generating the key failed (HTTP ';
	var STR_MCP_BRUECKE_ERZEUGEN_FAILED_PREFIX =
		strings.mcpBrueckeErzeugenFailedPrefix || 'Generating the key failed: ';
	var STR_MCP_BRUECKE_WIDERRUFEN_LOADING = strings.mcpBrueckeWiderrufenLoading || 'Revoking...';
	var STR_MCP_BRUECKE_WIDERRUFEN_SUCCESS = strings.mcpBrueckeWiderrufenSuccess || 'Key revoked.';
	var STR_MCP_BRUECKE_WIDERRUFEN_FAILED = strings.mcpBrueckeWiderrufenFailed || 'Revoking the key failed (HTTP ';
	var STR_MCP_BRUECKE_WIDERRUFEN_FAILED_PREFIX =
		strings.mcpBrueckeWiderrufenFailedPrefix || 'Revoking the key failed: ';
	// Folgeauftrag "Gespraechsguthaben" TEIL C Punkt 5, siehe renderGuthabenStatus().
	var STR_GUTHABEN_STATUS_TEMPLATE =
		strings.guthabenStatusTemplate || '{uebrig} of {gekauft} conversations remaining';

	// Konzept "Vom Kauf zum korrekt eingerichteten Mandanten" TEIL D: der
	// zuletzt von GET /tenants/me geladene shop_url-Stand (siehe
	// renderConnectionStatus()) - kiBeraterSettingsConfig liefert shop_url
	// selbst nicht mit, POST /tenants/kauf-verbinden (admin/tenant_registration.py)
	// braucht ihn aber, um den richtigen Mandanten zu finden.
	var currentShopUrl = '';

	var STATUS_MESSAGE_AUTO_DISMISS_MS = 5000;
	var statusMessageTimer = null;

	// Tonalitaet (siehe Modul-Docstring oben) - die zuletzt von
	// POST /tonality/analyze gelieferten Vorschlaege, indexiert wie die
	// dynamisch gebauten Radios/Textareas (ki-berater-settings-tonality-
	// suggestion-*-{index}) - getSelectedTonalityData() vergleicht den
	// AKTUELLEN Textarea-Inhalt damit, um 'analysiert' vs. 'manuell' zu
	// entscheiden (siehe dort).
	var currentTonalitySuggestions = [];

	/**
	 * Folgeauftrag ("drei generische Tonalitaets-Beispiele sofort beim
	 * Laden"): fest hinterlegte, shop-unabhaengige Beispiele - KEIN
	 * Backend-Aufruf noetig, da sie fuer jeden Haendler identisch sind (im
	 * Gegensatz zu den echten, shop-spezifischen Vorschlaegen aus
	 * POST /tonality/analyze). isPreset:true markiert sie als generisch -
	 * getSelectedTonalityData() darf daraus NIE 'analysiert' ableiten, auch
	 * wenn der Haendler den Text unveraendert uebernimmt, da hier keine
	 * echte Analyse der eigenen Shop-Seiten stattgefunden hat (siehe dort).
	 */
	var GENERIC_TONALITY_PRESETS = [
		{
			label: STR_TONALITY_PRESET_FACTUAL_LABEL,
			beschreibung: STR_TONALITY_PRESET_FACTUAL_DESC,
			isPreset: true,
		},
		{
			label: STR_TONALITY_PRESET_CASUAL_LABEL,
			beschreibung: STR_TONALITY_PRESET_CASUAL_DESC,
			isPreset: true,
		},
		{
			label: STR_TONALITY_PRESET_PREMIUM_LABEL,
			beschreibung: STR_TONALITY_PRESET_PREMIUM_DESC,
			isPreset: true,
		},
	];

	/**
	 * Identisches Muster wie showStatusMessage() in js/causal-chain.js.
	 */
	function showStatusMessage( message, type, autoDismiss ) {
		var el = document.getElementById( 'ki-berater-settings-status-message' );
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
		var el = document.getElementById( 'ki-berater-settings-status-message' );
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

	function fetchTenantMe() {
		return fetch( apiUrl + '/tenants/me?tenant_id=' + encodeURIComponent( tenantId ), {
			headers: { 'X-Tenant-Secret': apiSecret },
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				// status am Error-Objekt angehaengt (nicht nur im Meldungstext) -
				// loadState() muss einen 401 OHNE lokal gespeichertes Secret
				// (Bootstrapping-Fall, siehe dort) von jedem anderen Fehlschlag
				// unterscheiden koennen, ohne den Meldungstext zu parsen.
				var error = new Error( STR_TENANT_STATE_LOAD_FAILED + response.status + ').' );
				error.status = response.status;
				throw error;
			}
			return response.json();
		} );
	}

	/**
	 * DT-112 (BYOK-Modellwahl, Entscheidung DT 23.10.2026): GET
	 * /tenants/byok-modelle (admin/tenant_registration.py) - liefert die
	 * von DT kuratierten, aktuell aktiven Modelle EINES Anbieters, befuellt
	 * das jeweilige Dropdown (siehe populateByokModellDropdown()/
	 * renderSettingsForm() unten). tenant_id dient dort NUR der
	 * Authentifizierung - die Liste selbst ist fuer jeden Mandanten
	 * identisch.
	 */
	function fetchVerfuegbareModelle( anbieter ) {
		return fetch(
			apiUrl + '/tenants/byok-modelle?tenant_id=' + encodeURIComponent( tenantId ) + '&anbieter=' + encodeURIComponent( anbieter ),
			{ headers: { 'X-Tenant-Secret': apiSecret } }
		).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( 'HTTP ' + response.status );
			}
			return response.json();
		} );
	}

	/**
	 * DT-112: fuellt EIN Modell-Dropdown mit den von fetchVerfuegbareModelle()
	 * gelieferten Eintraegen - erste Option bleibt IMMER "Standard
	 * verwenden" (leerer Wert, siehe STR_BYOK_MODELL_PLATFORM_DEFAULT), das
	 * entspricht einer noch nicht gespeicherten Wahl (ausgewaehltesModell
	 * null/leer, core/tracking/agent.py _load_tenant_byok_config() faellt
	 * dann serverseitig auf den resolve_route()-Zwischenwert zurueck).
	 */
	function populateByokModellDropdown( selectId, modelle, ausgewaehltesModell ) {
		var select = document.getElementById( selectId );
		if ( ! select ) {
			return;
		}
		select.innerHTML = '';
		var defaultOption = document.createElement( 'option' );
		defaultOption.value = '';
		defaultOption.textContent = STR_BYOK_MODELL_PLATFORM_DEFAULT;
		select.appendChild( defaultOption );
		modelle.forEach( function ( modell ) {
			var option = document.createElement( 'option' );
			option.value = modell.modell_id;
			option.textContent = modell.anzeigename;
			select.appendChild( option );
		} );
		select.value = ausgewaehltesModell || '';
	}

	/**
	 * DT-112: laedt UND befuellt alle drei Anbieter-Dropdowns - EIN
	 * gemeinsamer Aufruf fuer renderSettingsForm() unten, damit die drei
	 * fetchVerfuegbareModelle()-Aufrufe nicht an jeder der drei
	 * Aufrufstellen von renderSettingsForm() (siehe dortige Docblocks)
	 * wiederholt werden muessen. Ein fehlgeschlagener Abruf ist NICHT fatal
	 * fuer die restliche Seite (gleiches Prinzip wie die Tonalitaets-Karte) -
	 * das betroffene Dropdown zeigt dann nur einen Hinweistext.
	 */
	function ladeUndBefuelleByokModellDropdowns( state ) {
		[ 'anthropic', 'mistral', 'openai' ].forEach( function ( anbieter ) {
			fetchVerfuegbareModelle( anbieter )
				.then( function ( modelle ) {
					populateByokModellDropdown(
						'ki-berater-settings-byok-modell-' + anbieter,
						modelle,
						state[ 'byok_modell_' + anbieter ]
					);
				} )
				.catch( function () {
					var select = document.getElementById( 'ki-berater-settings-byok-modell-' + anbieter );
					if ( select ) {
						select.innerHTML = '';
						var fehlerOption = document.createElement( 'option' );
						fehlerOption.value = '';
						fehlerOption.textContent = STR_BYOK_MODELL_LOAD_FAILED;
						select.appendChild( fehlerOption );
					}
				} );
		} );
	}

	/**
	 * DT-72 (admin/dashboard-page.php #ki-berater-avv-banner,
	 * admin/tenant_registration.py avv_zustimmung_setzen()) - Nachhol-
	 * Zustimmung fuer eine bereits bestehende Verbindung. avvFassung ist
	 * die Fassungsnummer aus der zuletzt geladenen GET /tenants/me-Antwort
	 * (state.avv_aktuelle_fassung, siehe renderAvvBanner() unten) - kein
	 * erneuter GET /avv/aktuelle-fassung-Aufruf noetig.
	 */
	function postAvvZustimmung( avvFassung ) {
		return fetch( apiUrl + '/tenants/' + tenantId + '/avv-zustimmung', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( { avv_fassung: avvFassung } ),
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( 'HTTP ' + response.status );
			}
			return response.json();
		} );
	}

	/**
	 * Folgeauftrag "Gespraechsguthaben" TEIL C Punkt 5: reine Auskunft (POST
	 * /tenants/guthaben-stand, admin/guthaben.py), keine Seiteneffekte - siehe
	 * renderGuthabenStatus() fuer die Anzeige. Bewusst NICHT Teil von
	 * fetchTenantMe()/renderConnectionStatus() (eigener Endpunkt, eigener
	 * Datensatz), aber - anders als fetchTonality() - AUS dem
	 * fetchTenantMe()-Erfolgszweig in loadState() heraus aufgerufen, weil die
	 * Sichtbarkeitsentscheidung (nur bei tarifstufe='free', siehe
	 * core/tracking/guthaben.py Docstring "Guthaben wirkt ausschliesslich als
	 * Verlaengerung der Gratis-Stufe") die dort bereits geladene tarifstufe
	 * braucht.
	 */
	function fetchGuthabenStand() {
		return fetch( apiUrl + '/tenants/guthaben-stand', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( { tenant_id: tenantId } ),
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( 'HTTP ' + response.status );
			}
			return response.json();
		} );
	}

	// Folgeauftrag "Zweiter Kauf verbinden-Pfad fuer dt-pm.eu-Lizenzschluessel"
	// TEIL A: das 27-Zeichen-Alphabet des Lizenzdienstes (SCHNITTSTELLE-
	// lizenzdienst-v1.md Abschnitt 2.6) - OHNE 0/1/5/8 und OHNE B/I/L/O/S,
	// genau DAS unterscheidet einen Lizenzschluessel-Kandidaten zuverlaessig
	// von einer WooCommerce-Vertrags-ID (in der Praxis immer eine UUID, siehe
	// Platzhalter oben - eine UUID enthaelt so gut wie immer mindestens eine
	// der ausgeschlossenen Ziffern 0/1/5/8).
	var LIZENZSCHLUESSEL_ALPHABET = '234679ACDEFGHJKMNPQRTUVWXYZ';
	// Verwechslungszeichen, die der Lizenzdienst selbst umdeutet (gleiche
	// Abbildung wie dort) - fuer UNSERE Formaterkennung reicht es, sie VOR
	// dem Alphabet-Abgleich genauso umzudeuten, eine eigene Pruefziffern-
	// Berechnung ist dafuer nicht noetig (die macht der Dienst selbst).
	var LIZENZSCHLUESSEL_KONFUSIONEN = { O: 'Q', I: 'J', L: 'J', S: '3', B: '6' };

	function normalisiereLizenzschluesselKandidat( rohwert ) {
		var bereinigt = ( rohwert || '' ).toUpperCase().replace( /[\s-]/g, '' );
		if ( bereinigt.indexOf( 'DTPM' ) === 0 ) {
			bereinigt = bereinigt.slice( 4 );
		}
		var normalisiert = '';
		for ( var i = 0; i < bereinigt.length; i++ ) {
			var zeichen = bereinigt.charAt( i );
			normalisiert += LIZENZSCHLUESSEL_KONFUSIONEN[ zeichen ] || zeichen;
		}
		return normalisiert;
	}

	/**
	 * TEIL A: entscheidet OHNE Nutzerauswahl, ob das "Kauf verbinden"-Feld
	 * eine WooCommerce-Vertrags-ID oder einen dt-pm.eu-Lizenzschluessel
	 * enthaelt - siehe admin/settings-page.php Docblock an der Eingabe-Karte.
	 * Reine Formatpruefung, KEINE Pruefzifferberechnung (die macht
	 * ausschliesslich der Lizenzdienst selbst bei POST /v1/aktivieren) - ein
	 * false-positiv erkannter Lizenzschluessel-Kandidat bekommt dort einfach
	 * "schluessel_ungueltig" zurueck, siehe lizenzVerbinden().
	 */
	function detectKaufVerbindenEingabeTyp( rohwert ) {
		var normalisiert = normalisiereLizenzschluesselKandidat( rohwert );
		var istLizenzschluesselFormat =
			normalisiert.length === 20 &&
			normalisiert.split( '' ).every( function ( zeichen ) {
				return LIZENZSCHLUESSEL_ALPHABET.indexOf( zeichen ) !== -1;
			} );
		return istLizenzschluesselFormat ? 'lizenzschluessel' : 'vertrags_id';
	}

	/**
	 * TEIL B: ruft POST /tenants/lizenz-verbinden auf (admin/tenant_registration.py
	 * lizenz_verbinden()) - PARALLELER Pfad zu kaufVerbinden() unten, bewusst
	 * ebenfalls OHNE X-Tenant-Secret-Header (gleiches Vertrauensmodell: der
	 * Nachweis eines echten, beim Lizenzdienst aktiven Schluessels ersetzt das
	 * Secret, siehe dortiger Endpunkt-Docstring). Die vier dokumentierten
	 * Fehlerkennungen (SCHNITTSTELLE-lizenzdienst-v1.md Abschnitt 4) bekommen
	 * je eine eigene, unterscheidbare Meldung statt der generischen
	 * HTTP-Status-Meldung.
	 */
	function lizenzVerbinden( lizenzschluessel ) {
		return fetch( apiUrl + '/tenants/lizenz-verbinden', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
			},
			body: JSON.stringify( {
				lizenzschluessel: lizenzschluessel,
				shop_url: currentShopUrl,
				tenant_id: tenantId,
			} ),
		} ).then( function ( response ) {
			if ( response.status === 422 ) {
				throw new Error( STR_LICENSE_KEY_INVALID );
			}
			if ( response.status === 404 ) {
				throw new Error( STR_LICENSE_KEY_UNKNOWN );
			}
			if ( response.status === 403 ) {
				throw new Error( STR_LICENSE_KEY_WRONG_PRODUCT );
			}
			if ( response.status === 409 ) {
				throw new Error( STR_LICENSE_KEY_NO_SEATS_LEFT );
			}
			if ( response.status === 400 ) {
				throw new Error( STR_LICENSE_KEY_NOT_CURRENTLY_VALID );
			}
			if ( response.status === 502 ) {
				throw new Error( STR_LICENSE_SERVICE_UNREACHABLE );
			}
			if ( ! response.ok ) {
				return response
					.json()
					.catch( function () {
						return null;
					} )
					.then( function ( body ) {
						var detail = body && body.detail;
						throw new Error( detail || STR_CONNECT_PURCHASE_FAILED + response.status + ').' );
					} );
			}
			return response.json();
		} );
	}

	/**
	 * Konzept "Vom Kauf zum korrekt eingerichteten Mandanten" TEIL D: ruft
	 * POST /tenants/kauf-verbinden auf (admin/tenant_registration.py
	 * kauf_verbinden()) - bewusst OHNE X-Tenant-Secret-Header, dieser
	 * Endpunkt liegt NICHT hinter verify_tenant_secret() (gleiches
	 * Vertrauensmodell wie POST /tenants/register, siehe dortiger
	 * Endpunkt-Docstring). Korrektur "manuelle Tarifstufen-Auswahl
	 * VOLLSTAENDIG entfernt": KEIN tarifstufe-Feld mehr im Request - die
	 * Tarifstufe wird ausschliesslich serverseitig per exaktem
	 * Betragsabgleich bestimmt. 409 (Vertragsnummer bereits einem anderen
	 * Shop zugeordnet) und 422 (Betrag keiner Tarifstufe zuordenbar)
	 * bekommen die im Auftrag geforderten, konkreten Fehlermeldungen statt
	 * der generischen HTTP-Status-Meldung.
	 *
	 * UNVERAENDERT gegenueber dem Stand vor dem Lizenzschluessel-Folgeauftrag
	 * (siehe detectKaufVerbindenEingabeTyp() oben) - der neue Pfad ist
	 * vollstaendig parallel, dieser hier bleibt der bestehende WooCommerce-
	 * Marketplace-Pfad.
	 */
	function kaufVerbinden( vertragsId ) {
		return fetch( apiUrl + '/tenants/kauf-verbinden', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
			},
			body: JSON.stringify( {
				vertrags_id: vertragsId,
				shop_url: currentShopUrl,
				tenant_id: tenantId,
			} ),
		} ).then( function ( response ) {
			if ( response.status === 409 ) {
				throw new Error(
					STR_CONTRACT_ALREADY_CLAIMED
				);
			}
			if ( response.status === 422 ) {
				throw new Error(
					STR_AMOUNT_NO_TIER_MATCH
				);
			}
			if ( ! response.ok ) {
				return response
					.json()
					.catch( function () {
						return null;
					} )
					.then( function ( body ) {
						var detail = body && body.detail;
						throw new Error( detail || STR_CONNECT_PURCHASE_FAILED + response.status + ').' );
					} );
			}
			return response.json();
		} );
	}

	/**
	 * TEIL D: nach Erfolg wird GET /tenants/me erneut geladen (gleiches
	 * "Server-Antwort nachladen statt lokal zu spekulieren"-Prinzip wie
	 * handleSaveButtonClick()) - renderConnectionStatus() aktualisiert
	 * damit automatisch die Tarifstufen-/Abo-Status-Anzeige.
	 */
	function handleKaufVerbindenClick() {
		var vertragsIdInput = document.getElementById( 'ki-berater-settings-kauf-vertrags-id-input' );
		var button = document.getElementById( 'ki-berater-settings-kauf-verbinden-button' );

		var eingabe = vertragsIdInput ? vertragsIdInput.value.trim() : '';
		if ( ! eingabe ) {
			showStatusMessage( STR_PLEASE_ENTER_CONTRACT_NUMBER, 'error', false );
			return;
		}

		hideStatusMessage();
		setButtonLoading( button, true, STR_CONNECTING_PURCHASE );

		// TEIL A: automatische Format-Erkennung, kein Auswahlfeld - siehe
		// detectKaufVerbindenEingabeTyp() oben.
		var verbindenPromise =
			detectKaufVerbindenEingabeTyp( eingabe ) === 'lizenzschluessel'
				? lizenzVerbinden( eingabe )
				: kaufVerbinden( eingabe );

		verbindenPromise
			.then( function () {
				showStatusMessage( STR_PURCHASE_CONNECTED_SUCCESS, 'success', true );
				if ( vertragsIdInput ) {
					vertragsIdInput.value = '';
				}
				// TEIL B (siehe showWillkommenBanner() Docblock) - einer der
				// beiden geforderten Ausloeser.
				showWillkommenBanner();
				return fetchTenantMe();
			} )
			.then( function ( state ) {
				renderConnectionStatus( state );
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_CONNECT_PURCHASE_FAILED_PREFIX + error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( button, false );
			} );
	}

	/**
	 * Folgeauftrag "Testmonat im Backoffice erreichbar machen": ruft POST
	 * /tenants/testmonat-starten auf (admin/tenant_registration.py
	 * start_testmonat()) - existierte bereits vollstaendig serverseitig,
	 * war aber von KEINER Stelle im Plugin aus erreichbar. MIT
	 * X-Tenant-Secret-Header (anders als kaufVerbinden()/lizenzVerbinden()
	 * oben - dieser Endpunkt nimmt eine BEREITS bekannte tenant_id
	 * entgegen, kein Henne-Ei-Problem wie bei der Ersteinrichtung). 409
	 * (Testmonat schon einmal genutzt) bekommt eine eigene, klare Meldung
	 * statt der generischen HTTP-Status-Meldung.
	 */
	function startTestmonat() {
		return fetch( apiUrl + '/tenants/testmonat-starten', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( { tenant_id: tenantId } ),
		} ).then( function ( response ) {
			if ( response.status === 409 ) {
				throw new Error( STR_TRIAL_MONTH_ALREADY_USED );
			}
			if ( ! response.ok ) {
				return response
					.json()
					.catch( function () {
						return null;
					} )
					.then( function ( body ) {
						var detail = body && body.detail;
						throw new Error( detail || STR_TRIAL_MONTH_START_FAILED + response.status + ').' );
					} );
			}
			return response.json();
		} );
	}

	/**
	 * DT-119 (MCP-Bruecke, Entscheidung DT 23.10.2026): ruft POST
	 * /tenants/{tenant_id}/mcp-bruecke-schluessel-erzeugen auf
	 * (admin/mcp_bridge.py) - MIT X-Tenant-Secret-Header, gleiches
	 * Vertrauensmodell wie startTestmonat() oben (tenant_id bereits
	 * bekannt, kein Henne-Ei-Problem). tenant_id steht hier bewusst im
	 * PFAD (nicht im Body wie bei startTestmonat()) - spiegelt den
	 * Kern-API-Endpunkt selbst 1:1 (siehe admin/mcp_bridge.py).
	 */
	function erzeugeMcpBrueckeSchluessel() {
		return fetch(
			apiUrl + '/tenants/' + encodeURIComponent( tenantId ) + '/mcp-bruecke-schluessel-erzeugen',
			{
				method: 'POST',
				headers: { 'X-Tenant-Secret': apiSecret },
			}
		).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_MCP_BRUECKE_ERZEUGEN_FAILED + response.status + ').' );
			}
			return response.json();
		} ).then( function ( body ) {
			return body.schluessel;
		} );
	}

	/**
	 * DT-119: ruft DELETE /tenants/{tenant_id}/mcp-bruecke-schluessel auf -
	 * gleiches Vertrauensmodell wie erzeugeMcpBrueckeSchluessel() oben.
	 */
	function widerrufeMcpBrueckeSchluessel() {
		return fetch(
			apiUrl + '/tenants/' + encodeURIComponent( tenantId ) + '/mcp-bruecke-schluessel',
			{
				method: 'DELETE',
				headers: { 'X-Tenant-Secret': apiSecret },
			}
		).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_MCP_BRUECKE_WIDERRUFEN_FAILED + response.status + ').' );
			}
		} );
	}

	/**
	 * DT-119: Status + "Revoke key"-Button nur, wenn ein Schluessel
	 * tatsaechlich hinterlegt ist (GET /tenants/me mcp_bruecke_aktiv) -
	 * gleiches Anzeige-Prinzip wie renderApiSecretStatus() oben. Blendet
	 * zusaetzlich die einmalige Klartext-Anzeige aus, sobald die Seite neu
	 * geladen/der Status neu abgefragt wird (der Wert existiert dann laengst
	 * nicht mehr im Speicher dieser Seite).
	 */
	function renderMcpBrueckeStatus( aktiv ) {
		var statusEl = document.getElementById( 'ki-berater-settings-mcp-bruecke-status' );
		var revokeButton = document.getElementById( 'ki-berater-settings-mcp-bruecke-revoke-button' );
		var neuerSchluesselRow = document.getElementById( 'ki-berater-settings-mcp-bruecke-neuer-schluessel-row' );
		if ( statusEl ) {
			statusEl.textContent = aktiv ? STR_MCP_BRUECKE_AKTIV : STR_MCP_BRUECKE_INAKTIV;
		}
		if ( revokeButton ) {
			revokeButton.style.display = aktiv ? 'inline-flex' : 'none';
		}
		if ( neuerSchluesselRow ) {
			neuerSchluesselRow.style.display = 'none';
		}
	}

	function handleMcpBrueckeSchluesselErzeugenClick() {
		var button = document.getElementById( 'ki-berater-settings-mcp-bruecke-erzeugen-button' );
		var neuerSchluesselRow = document.getElementById( 'ki-berater-settings-mcp-bruecke-neuer-schluessel-row' );
		var neuerSchluesselInput = document.getElementById( 'ki-berater-settings-mcp-bruecke-neuer-schluessel-input' );

		hideStatusMessage();
		setButtonLoading( button, true, STR_MCP_BRUECKE_ERZEUGEN_LOADING );

		erzeugeMcpBrueckeSchluessel()
			.then( function ( schluessel ) {
				renderMcpBrueckeStatus( true );
				if ( neuerSchluesselRow && neuerSchluesselInput ) {
					neuerSchluesselInput.value = schluessel;
					neuerSchluesselRow.style.display = 'block';
				}
				showStatusMessage( STR_MCP_BRUECKE_ERZEUGEN_SUCCESS, 'success', true );
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_MCP_BRUECKE_ERZEUGEN_FAILED_PREFIX + error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( button, false );
			} );
	}

	function handleMcpBrueckeSchluesselWiderrufenClick() {
		var button = document.getElementById( 'ki-berater-settings-mcp-bruecke-revoke-button' );

		hideStatusMessage();
		setButtonLoading( button, true, STR_MCP_BRUECKE_WIDERRUFEN_LOADING );

		widerrufeMcpBrueckeSchluessel()
			.then( function () {
				renderMcpBrueckeStatus( false );
				showStatusMessage( STR_MCP_BRUECKE_WIDERRUFEN_SUCCESS, 'success', true );
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_MCP_BRUECKE_WIDERRUFEN_FAILED_PREFIX + error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( button, false );
			} );
	}

	/**
	 * Analog zu handleKaufVerbindenClick(): nach Erfolg wird GET /tenants/me
	 * erneut geladen (Server-Antwort nachladen statt lokal zu spekulieren) -
	 * renderConnectionStatus() zeigt damit automatisch tarifstufe='mittel'
	 * UND die verbleibenden Testmonat-Tage an, kein Seiten-Reload noetig.
	 */
	function handleStartTestmonatClick() {
		var button = document.getElementById( 'ki-berater-settings-start-testmonat-button' );

		hideStatusMessage();
		setButtonLoading( button, true, STR_STARTING_TRIAL_MONTH );

		startTestmonat()
			.then( function () {
				showStatusMessage( STR_TRIAL_MONTH_STARTED, 'success', true );
				return fetchTenantMe();
			} )
			.then( function ( state ) {
				renderConnectionStatus( state );
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_TRIAL_MONTH_START_FAILED_PREFIX + error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( button, false );
			} );
	}

	/**
	 * Folgeauftrag "Nachtraegliche Geheimnis-Erzeugung fuer Bestandsmandanten"
	 * TEIL B (siehe admin/settings-page.php Docblock): ruft DIREKT die
	 * Kern-API auf, bewusst OHNE X-Tenant-Secret-Header - vor der ersten
	 * Einrichtung existiert noch keiner (gleiches Henne-Ei-Prinzip wie beim
	 * urspruenglichen POST /tenants/register, siehe
	 * admin/tenant_registration.py erzeuge_api_secret()-Docstring). 409
	 * (bereits ein Secret hinterlegt) bekommt eine eigene, verstaendliche
	 * Fehlermeldung statt der generischen HTTP-Status-Meldung.
	 */
	function createApiSecret() {
		return fetch( apiUrl + '/tenants/' + encodeURIComponent( tenantId ) + '/api-secret-erzeugen', {
			method: 'POST',
		} ).then( function ( response ) {
			if ( response.status === 409 ) {
				throw new Error( STR_SECRET_ALREADY_EXISTS );
			}
			if ( ! response.ok ) {
				throw new Error( STR_SETUP_FAILED + response.status + ').' );
			}
			return response.json();
		} ).then( function ( body ) {
			return body.api_secret;
		} );
	}

	/**
	 * Folgeauftrag "Nachtraegliche Geheimnis-Erzeugung fuer Bestandsmandanten"
	 * TEIL B - persistiert das von createApiSecret() gelieferte Geheimnis in
	 * ki_berater_api_secret (siehe admin/settings-page.php
	 * ki_berater_ajax_save_api_secret(), der EINZIGE WP-AJAX-Endpunkt dieser
	 * Datei). Bewusst PER POST-BODY (URLSearchParams, nicht als JSON und
	 * nicht als Query-String) - admin-ajax.php liest ueber $_POST, und ein
	 * echtes Geheimnis gehoert nicht in eine URL (Server-/Access-Logs,
	 * Browser-Verlauf).
	 */
	function saveApiSecretToWordPress( secret ) {
		var body = new URLSearchParams();
		body.set( 'action', saveApiSecretAction );
		body.set( 'nonce', saveApiSecretNonce );
		body.set( 'api_secret', secret );

		return fetch( ajaxUrl, {
			method: 'POST',
			body: body,
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_SAVE_CREDENTIALS_FAILED + response.status + ').' );
			}
			return response.json();
		} ).then( function ( result ) {
			if ( ! result.success ) {
				throw new Error( ( result.data && result.data.message ) || STR_SAVE_CREDENTIALS_FAILED_GENERIC );
			}
		} );
	}

	/**
	 * Folgeauftrag "Nachtraegliche Geheimnis-Erzeugung fuer Bestandsmandanten"
	 * TEIL B: EINMALIG befuellbares Feld, gleiches Anzeige-Prinzip wie beim
	 * BYOK-Schluesselfeld (updateByokRowVisibility()) - solange KEIN Secret
	 * lokal gespeichert ist, nur der Einrichten-Button; danach nur noch der
	 * Status, NIE der tatsaechliche Wert.
	 * FRUEHER gab es hier zusaetzlich einen "Geheimnis erneuern"-Zweig
	 * (TEIL C) - per explizitem Auftrag ("endgueltig aus dem Haendler-
	 * Backoffice entfernen") entfernt, siehe admin/settings-page.php
	 * Docblock an derselben Stelle fuer die vollstaendige Begruendung.
	 */
	/**
	 * Folgeauftrag "Onboarding-Funktionen: Hilfe-Reiter + einfache Guided
	 * Tour" TEIL B: blendet #ki-berater-willkommen-banner
	 * (admin/dashboard-page.php) OHNE Neuladen ein - aufgerufen direkt nach
	 * den beiden bestehenden Erfolgsfaellen handleApiSecretSetupClick()/
	 * handleKaufVerbindenClick() unten (der geforderte "Uebergang 'noch
	 * nicht eingerichtet' -> 'Eingerichtet ✓'"). willkommenGezeigt kommt
	 * serverseitig bereits korrekt vor (siehe kiBeraterSettingsConfig oben) -
	 * ein bereits geschlossener Hinweis wird hier NIE erneut eingeblendet,
	 * auch nicht bei einem zweiten Ausloeser in derselben Sitzung.
	 */
	function showWillkommenBanner() {
		if ( willkommenGezeigt ) {
			return;
		}
		var banner = document.getElementById( 'ki-berater-willkommen-banner' );
		if ( banner ) {
			banner.style.display = '';
		}
	}

	/**
	 * Speichert das Schliessen dauerhaft (ki_berater_willkommen_gezeigt),
	 * analog zu saveApiSecretToWordPress() oben - EIN WP-AJAX-Aufruf, da
	 * wp_options nur serverseitig per PHP beschreibbar ist. Blendet den
	 * Hinweis lokal SOFORT aus, unabhaengig vom Ausgang des AJAX-Aufrufs
	 * (kein Grund, den Haendler auf eine Netzwerkantwort warten zu lassen,
	 * um einen bereits als geschlossen markierten Hinweis auszublenden -
	 * ein Fehlschlag bedeutet hoechstens, dass er nach einem Neuladen
	 * faelschlich erneut erscheint, kein Datenverlust).
	 */
	function dismissWillkommenBanner() {
		var banner = document.getElementById( 'ki-berater-willkommen-banner' );
		if ( banner ) {
			banner.style.display = 'none';
		}
		willkommenGezeigt = true;

		var body = new URLSearchParams();
		body.set( 'action', dismissWillkommenAction );
		body.set( 'nonce', dismissWillkommenNonce );

		fetch( ajaxUrl, { method: 'POST', body: body } ).catch( function () {
			// Siehe Docblock oben - bewusst kein UI-Fehlerpfad.
		} );
	}

	/**
	 * DT-101 (Card "Service Assistant Policies", admin/settings-page.php) -
	 * liest die fuenf wp_dropdown_pages()-Werte aus und speichert sie als
	 * EIN WP-AJAX-Aufruf (ki_berater_ajax_save_richtlinien_seiten(), siehe
	 * dortiger Docblock) - analog zu saveApiSecretToWordPress() oben,
	 * gleicher Grund (wp_options ist nur serverseitig per PHP
	 * beschreibbar). Der eigentliche Richtlinientext geht NICHT von hier
	 * aus an die Kern-API - das macht serverseitig
	 * admin/richtlinien-sync.php (save_post-Hook/taeglicher Cron), dieser
	 * AJAX-Aufruf speichert nur, WELCHE Seite zu welcher Rolle gehoert.
	 */
	function readRichtlinienSeitenSelection() {
		var seitenTypen = [ 'versand', 'retoure', 'widerruf', 'zahlung', 'faq' ];
		var body = new URLSearchParams();
		body.set( 'action', saveRichtlinienSeitenAction );
		body.set( 'nonce', saveRichtlinienSeitenNonce );
		seitenTypen.forEach( function ( seitenTyp ) {
			var select = document.getElementById( 'ki-berater-settings-richtlinien-' + seitenTyp );
			body.set( seitenTyp, select ? select.value : '0' );
		} );
		return body;
	}

	function handleSaveRichtlinienSeitenClick() {
		var button = document.getElementById( 'ki-berater-settings-richtlinien-save-button' );
		var status = document.getElementById( 'ki-berater-settings-richtlinien-status' );
		if ( status ) {
			status.textContent = '';
		}
		setButtonLoading( button, true, STR_SAVING );

		fetch( ajaxUrl, { method: 'POST', body: readRichtlinienSeitenSelection() } )
			.then( function ( response ) {
				if ( ! response.ok ) {
					throw new Error( STR_SAVE_FAILED_PREFIX + response.status + '.' );
				}
				return response.json();
			} )
			.then( function ( result ) {
				if ( ! result.success ) {
					throw new Error( ( result.data && result.data.message ) || STR_SAVE_FAILED_PREFIX );
				}
				if ( status ) {
					status.textContent = STR_RICHTLINIEN_SEITEN_SAVED;
				}
			} )
			.catch( function ( error ) {
				if ( status ) {
					status.textContent = STR_SAVE_FAILED_PREFIX + error.message;
				}
			} )
			.finally( function () {
				setButtonLoading( button, false );
			} );
	}

	/**
	 * DT-108 (Card "Shipment Tracking", admin/settings-page.php) - speichert
	 * den vom Haendler eingetragenen Fallback-Meta-Key als EIGENER
	 * WP-AJAX-Aufruf (ki_berater_ajax_save_sendungsnummer_meta_key(), siehe
	 * dortiger Docblock), gleiches Prinzip wie
	 * handleSaveRichtlinienSeitenClick() oben - rein lokale
	 * Shop-Konfiguration, geht NICHT ueber PATCH /tenants/settings/die
	 * Kern-API.
	 */
	function handleSaveSendungsnummerMetaKeyClick() {
		var button = document.getElementById( 'ki-berater-settings-sendungsnummer-meta-key-save-button' );
		var status = document.getElementById( 'ki-berater-settings-sendungsnummer-meta-key-status' );
		var input = document.getElementById( 'ki-berater-settings-sendungsnummer-meta-key-input' );
		if ( status ) {
			status.textContent = '';
		}
		setButtonLoading( button, true, STR_SAVING );

		var body = new URLSearchParams();
		body.set( 'action', saveSendungsnummerMetaKeyAction );
		body.set( 'nonce', saveSendungsnummerMetaKeyNonce );
		body.set( 'meta_key', input ? input.value.trim() : '' );

		fetch( ajaxUrl, { method: 'POST', body: body } )
			.then( function ( response ) {
				if ( ! response.ok ) {
					throw new Error( STR_SAVE_FAILED_PREFIX + response.status + '.' );
				}
				return response.json();
			} )
			.then( function ( result ) {
				if ( ! result.success ) {
					throw new Error( ( result.data && result.data.message ) || STR_SAVE_FAILED_PREFIX );
				}
				if ( status ) {
					status.textContent = STR_SENDUNGSNUMMER_META_KEY_SAVED;
				}
			} )
			.catch( function ( error ) {
				if ( status ) {
					status.textContent = STR_SAVE_FAILED_PREFIX + error.message;
				}
			} )
			.finally( function () {
				setButtonLoading( button, false );
			} );
	}

	// DT-72: die zuletzt von GET /tenants/me gemeldete aktuelle Fassung -
	// handleAvvBannerButtonClick() braucht sie fuer postAvvZustimmung(),
	// renderAvvBanner() unten ist die einzige Stelle, die sie setzt.
	var avvAktuelleFassung = '';

	/**
	 * DT-72 (siehe Modul-Docstring/admin/dashboard-page.php
	 * #ki-berater-avv-banner): aus JEDER erfolgreichen GET /tenants/me-
	 * Antwort aufgerufen (loadState(), bei JEDEM Laden sowieso schon
	 * abgefragt) - KEIN zusaetzlicher, eigener Kern-API-Aufruf nur fuer
	 * dieses Banner. state.avv_zustimmung_erforderlich deckt GLEICHZEITIG
	 * "noch nie zugestimmt" UND "neue Fassung seit der letzten Zustimmung"
	 * ab (siehe admin/tenant_registration.py TenantMeResponse-Docstring) -
	 * kein Sonderfall hier noetig.
	 */
	function renderAvvBanner( state ) {
		var banner = document.getElementById( 'ki-berater-avv-banner' );
		var text = document.getElementById( 'ki-berater-avv-banner-text' );
		if ( ! banner ) {
			return;
		}
		if ( ! state.avv_zustimmung_erforderlich ) {
			banner.style.display = 'none';
			return;
		}

		avvAktuelleFassung = state.avv_aktuelle_fassung || '';
		if ( text ) {
			text.textContent = STR_AVV_BANNER_TEXT_PREFIX + avvAktuelleFassung + STR_AVV_BANNER_TEXT_SUFFIX;
		}
		banner.style.display = '';
	}

	function handleAvvBannerButtonClick() {
		var button = document.getElementById( 'ki-berater-avv-banner-button' );
		var status = document.getElementById( 'ki-berater-avv-banner-status' );
		if ( status ) {
			status.textContent = '';
		}
		setButtonLoading( button, true, STR_SAVING );

		postAvvZustimmung( avvAktuelleFassung )
			.then( function () {
				var banner = document.getElementById( 'ki-berater-avv-banner' );
				if ( banner ) {
					banner.style.display = 'none';
				}
			} )
			.catch( function ( error ) {
				if ( status ) {
					status.textContent = STR_AVV_BANNER_FAILED_PREFIX + error.message;
				}
			} )
			.finally( function () {
				setButtonLoading( button, false );
			} );
	}

	function renderApiSecretStatus( hasSecret ) {
		var statusEl = document.getElementById( 'ki-berater-settings-api-secret-status' );
		var setupButton = document.getElementById( 'ki-berater-settings-api-secret-setup-button' );
		if ( statusEl ) {
			statusEl.style.display = hasSecret ? 'inline' : 'none';
		}
		if ( setupButton ) {
			setupButton.style.display = hasSecret ? 'none' : 'inline-flex';
		}
	}

	function handleApiSecretSetupClick() {
		var setupButton = document.getElementById( 'ki-berater-settings-api-secret-setup-button' );

		hideStatusMessage();
		setButtonLoading( setupButton, true, STR_SETTING_UP );

		createApiSecret()
			.then( function ( secret ) {
				return saveApiSecretToWordPress( secret ).then( function () {
					return secret;
				} );
			} )
			.then( function ( secret ) {
				// Sofortiges Update der Closure-Variable (siehe deren
				// Deklaration oben) - alle folgenden Kern-API-Aufrufe dieser
				// Datei senden ab sofort das neue Geheimnis, ganz ohne
				// Seiten-Reload.
				apiSecret = secret;
				renderApiSecretStatus( true );
				showStatusMessage( 'API-Zugangsdaten eingerichtet.', 'success', true );
				// TEIL B (siehe showWillkommenBanner() Docblock) - der andere
				// der beiden geforderten Ausloeser.
				showWillkommenBanner();
				return fetchTenantMe();
			} )
			.then( function ( state ) {
				renderConnectionStatus( state );
				renderSettingsForm( state );
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_SETUP_FAILED_PREFIX + error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( setupButton, false );
			} );
	}

	/**
	 * Folgeauftrag ("Sichere Schluesselspeicherung"): anthropicApiKey ist
	 * OPTIONAL - null/undefined bedeutet "Feld weggelassen", die Property
	 * wird dann bewusst GAR NICHT ins JSON aufgenommen (siehe unten), damit
	 * admin/tenant_registration.py den bestehenden Schluessel unangetastet
	 * laesst (Teilupdate-Semantik, gleiches Prinzip wie bei den uebrigen
	 * Feldern). Ein leerer String ('') wird dagegen BEWUSST mitgeschickt -
	 * loescht serverseitig einen evtl. bestehenden Schluessel (siehe
	 * handleSaveButtonClick(): nur beim expliziten Umschalten auf
	 * "Standard" gesetzt, nicht bei jedem Speichern).
	 */
	function updateTenantSettings(
		billingMode,
		llmSourcing,
		eskalationTyp,
		eskalationZiel,
		chatWidgetTitel,
		fragevorschlaegeAktiv,
		anthropicApiKey,
		wissenspoolTeilnahme,
		byokAnbieter,
		mistralApiKey,
		chatWidgetBottomOffsetPx,
		openaiApiKey,
		byokModellAnthropic,
		byokModellMistral,
		byokModellOpenai
	) {
		var body = {
			tenant_id: tenantId,
			billing_mode: billingMode,
			llm_sourcing: llmSourcing,
			eskalation_typ: eskalationTyp,
			eskalation_ziel: eskalationZiel,
			chat_widget_titel: chatWidgetTitel,
			fragevorschlaege_aktiv: fragevorschlaegeAktiv,
			// Folgeauftrag "Diagnose Chat-Widget/Fragevorschlaege/Cookie-Banner"
			// TEIL B: IMMER mitgeschickt (kein "weglassen = unveraendert
			// lassen" noetig, das Feld ist immer eindeutig aus dem
			// Zahlenfeld ablesbar, gleiches Prinzip wie fragevorschlaegeAktiv
			// oben).
			chat_widget_bottom_offset_px: chatWidgetBottomOffsetPx,
		};
		if ( anthropicApiKey !== null && anthropicApiKey !== undefined ) {
			body.anthropic_api_key = anthropicApiKey;
		}
		// Folgeauftrag "Mistral-Adapter" TEIL C: gleiches "nur mitschicken,
		// wenn tatsaechlich etwas eingegeben wurde"-Prinzip wie bei
		// anthropicApiKey oben. byokAnbieter wird dagegen IMMER mitgeschickt
		// (siehe handleSaveButtonClick()) - anders als die Schluesselfelder
		// gibt es hier keine sinnvolle "unveraendert lassen"-Unterscheidung,
		// die Radio-Auswahl ist immer eindeutig gesetzt.
		if ( mistralApiKey !== null && mistralApiKey !== undefined ) {
			body.mistral_api_key = mistralApiKey;
		}
		// BUGFIX (Infrastruktur-Befund DT-117, Entscheidung DT 23.10.2026):
		// GENAU dasselbe "nur mitschicken, wenn tatsaechlich etwas eingegeben
		// wurde"-Prinzip wie bei anthropicApiKey/mistralApiKey oben - fehlte
		// hier bisher komplett, ein Haendler konnte gar keinen OpenAI-
		// Schluessel speichern.
		if ( openaiApiKey !== null && openaiApiKey !== undefined ) {
			body.openai_api_key = openaiApiKey;
		}
		if ( byokAnbieter !== null && byokAnbieter !== undefined ) {
			body.byok_anbieter = byokAnbieter;
		}
		// DT-112 (BYOK-Modellwahl, Entscheidung DT 23.10.2026): undefined
		// (siehe leseByokModellAuswahl() in handleSaveButtonClick() - Dropdown
		// noch nicht geladen) = Feld weglassen, GENAU wie bei den
		// Schluesselfeldern oben - verhindert, dass ein zu frueher Klick auf
		// "Speichern" eine bereits gespeicherte Wahl versehentlich loescht.
		// Ein leerer String (Dropdown-Option "Standard verwenden", Dropdown
		// IST geladen) loescht eine evtl. zuvor gespeicherte Wahl dagegen
		// bewusst (admin/tenant_registration.py _apply_byok_modell_update()).
		if ( byokModellAnthropic !== undefined ) {
			body.byok_modell_anthropic = byokModellAnthropic;
		}
		if ( byokModellMistral !== undefined ) {
			body.byok_modell_mistral = byokModellMistral;
		}
		if ( byokModellOpenai !== undefined ) {
			body.byok_modell_openai = byokModellOpenai;
		}
		// Folgeauftrag "Wissenspool als echter Moat" TEIL C: NUR mitgeschickt,
		// wenn ueberhaupt eine Aenderung angeboten wurde - handleSaveButtonClick()
		// liefert hier bewusst undefined fuer einen Gratis-Mandanten (Checkbox
		// dort deaktiviert, siehe renderSettingsForm()), gleiches
		// "weglassen statt senden"-Prinzip wie bei anthropicApiKey oben. Die
		// Kern-API wuerde einen Aenderungsversuch fuer 'free' ohnehin mit 400
		// ablehnen (admin/tenant_registration.py) - das Weglassen hier
		// vermeidet diesen fuer den Normalfall unnoetigen Roundtrip.
		if ( wissenspoolTeilnahme !== null && wissenspoolTeilnahme !== undefined ) {
			body.wissenspool_teilnahme = wissenspoolTeilnahme;
		}

		return fetch( apiUrl + '/tenants/settings', {
			method: 'PATCH',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( body ),
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_SAVE_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * TEIL A (siehe Modul-Docstring, "TONALITAET") - GET /tonality liefert
	 * den aktuell gespeicherten Stand (tonalitaet_beschreibung/-quelle).
	 */
	function fetchTonality() {
		return fetch( apiUrl + '/tonality?tenant_id=' + encodeURIComponent( tenantId ), {
			headers: { 'X-Tenant-Secret': apiSecret },
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_TONALITY_LOAD_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * Folgeauftrag (siehe admin/tonality.py analyze_tonality_endpoint()):
	 * FastAPI liefert bei einem gefangenen HTTPException(422) ein echtes
	 * {"detail": "..."}-JSON-Objekt mit einer verstaendlichen
	 * Fehlermeldung (z. B. "Keine der angegebenen URLs konnte geladen
	 * werden.") - wird hier ausgelesen und ANSTELLE der generischen
	 * "HTTP 422"-Meldung angezeigt. response.json() kann bei einem
	 * unerwarteten, nicht-JSON-Fehlerkoerper selbst fehlschlagen (z. B.
	 * ein roher 500 von einem KOMPLETT unbehandelten Fehler) - dafuer der
	 * .catch(), der dann auf die alte, generische Meldung zurueckfaellt.
	 */
	function analyzeTonality( urls ) {
		return fetch( apiUrl + '/tonality/analyze', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( { tenant_id: tenantId, urls: urls, sprache: sprache } ),
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				return response
					.json()
					.catch( function () {
						return null;
					} )
					.then( function ( body ) {
						var detail = body && body.detail;
						throw new Error( detail || STR_TONALITY_ANALYSIS_FAILED + response.status + ').' );
					} );
			}
			return response.json();
		} );
	}

	function saveTonality( beschreibung, quelle ) {
		return fetch( apiUrl + '/tonality/save', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( {
				tenant_id: tenantId,
				tonalitaet_beschreibung: beschreibung,
				tonalitaet_quelle: quelle,
			} ),
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_SAVE_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * Zeigt/versteckt das BYOK-Schluesselfeld (Folgeauftrag "Sichere
	 * Schluesselspeicherung": jetzt AKTIV, siehe renderSettingsForm()/
	 * handleSaveButtonClick()) je nachdem, welche Radio-Option aktuell
	 * ausgewaehlt ist - unabhaengig davon, ob der Stand schon gespeichert
	 * ist oder der Haendler gerade erst umschaltet.
	 *
	 * Folgeauftrag "Mistral-Adapter" TEIL C: zusaetzlich zur BYOK-Zeile
	 * jetzt auch die Anbieter-Auswahl (#ki-berater-settings-byok-anbieter-row)
	 * UND je nach dort ausgewaehltem Anbieter GENAU EINES der Schluesselfelder
	 * (nicht mehr immer dasselbe) - der gemeinsame Status
	 * (#ki-berater-settings-byok-key-status-row) bleibt bei JEDEM Anbieter
	 * sichtbar, solange BYOK insgesamt ausgewaehlt ist (siehe dortiger
	 * PHP-Kommentar fuer die Begruendung, warum er NICHT mehr Teil der
	 * Anthropic-Zeile ist).
	 *
	 * BUGFIX (Infrastruktur-Befund DT-117, Entscheidung DT 23.10.2026):
	 * OpenAI als dritter Anbieter ergaenzt - die Anthropic-Zeile war bisher
	 * ueber "nicht Mistral" definiert (binaer), was sie faelschlich AUCH bei
	 * ausgewaehltem OpenAI gezeigt haette. Jetzt je Anbieter explizit.
	 */
	function updateByokRowVisibility() {
		var byokRadio = document.getElementById( 'ki-berater-settings-llm-byok' );
		var anbieterRow = document.getElementById( 'ki-berater-settings-byok-anbieter-row' );
		var statusRow = document.getElementById( 'ki-berater-settings-byok-key-status-row' );
		var anthropicRow = document.getElementById( 'ki-berater-settings-byok-key-row' );
		var mistralRow = document.getElementById( 'ki-berater-settings-byok-key-row-mistral' );
		var openaiRow = document.getElementById( 'ki-berater-settings-byok-key-row-openai' );
		var mistralAnbieterRadio = document.getElementById( 'ki-berater-settings-byok-anbieter-mistral' );
		var openaiAnbieterRadio = document.getElementById( 'ki-berater-settings-byok-anbieter-openai' );
		var byokAusgewaehlt = !! ( byokRadio && byokRadio.checked );
		var mistralAusgewaehlt = !! ( mistralAnbieterRadio && mistralAnbieterRadio.checked );
		var openaiAusgewaehlt = !! ( openaiAnbieterRadio && openaiAnbieterRadio.checked );

		if ( anbieterRow ) {
			anbieterRow.style.display = byokAusgewaehlt ? 'grid' : 'none';
		}
		if ( statusRow ) {
			statusRow.style.display = byokAusgewaehlt ? 'block' : 'none';
		}
		if ( anthropicRow ) {
			anthropicRow.style.display = byokAusgewaehlt && ! mistralAusgewaehlt && ! openaiAusgewaehlt ? 'block' : 'none';
		}
		if ( mistralRow ) {
			mistralRow.style.display = byokAusgewaehlt && mistralAusgewaehlt ? 'block' : 'none';
		}
		if ( openaiRow ) {
			openaiRow.style.display = byokAusgewaehlt && openaiAusgewaehlt ? 'block' : 'none';
		}
	}

	/**
	 * TEIL B (siehe Modul-Docstring, "SUPPORT-KONTAKT") - zeigt NUR das zum
	 * aktuell ausgewaehlten eskalation_typ passende Eingabefeld, gleiches
	 * Sichtbarkeits-Prinzip wie updateByokRowVisibility() oben.
	 */
	function updateEskalationZielVisibility() {
		var urlRadio = document.getElementById( 'ki-berater-settings-eskalation-url' );
		var emailRow = document.getElementById( 'ki-berater-settings-eskalation-email-row' );
		var urlRow = document.getElementById( 'ki-berater-settings-eskalation-url-row' );
		var isUrl = urlRadio && urlRadio.checked;
		if ( emailRow ) {
			emailRow.style.display = isUrl ? 'none' : 'block';
		}
		if ( urlRow ) {
			urlRow.style.display = isUrl ? 'block' : 'none';
		}
	}

	function renderConnectionStatus( state ) {
		var tenantIdEl = document.getElementById( 'ki-berater-settings-tenant-id' );
		var shopUrlEl = document.getElementById( 'ki-berater-settings-shop-url' );
		var badgeEl = document.getElementById( 'ki-berater-settings-connection-badge' );
		var tarifstufeEl = document.getElementById( 'ki-berater-settings-tarifstufe-value' );
		var aboStatusRow = document.getElementById( 'ki-berater-settings-abo-status-row' );
		var aboStatusEl = document.getElementById( 'ki-berater-settings-abo-status-value' );
		var startTestmonatRow = document.getElementById( 'ki-berater-settings-start-testmonat-row' );
		var testmonatRemainingRow = document.getElementById( 'ki-berater-settings-testmonat-remaining-row' );
		var testmonatRemainingEl = document.getElementById( 'ki-berater-settings-testmonat-remaining-value' );
		var domainPlatzHinweis = document.getElementById( 'ki-berater-settings-domain-platz-hinweis' );

		// Konzept "Vom Kauf zum korrekt eingerichteten Mandanten" TEIL D:
		// gemerkt fuer handleKaufVerbindenClick() unten - kiBeraterSettingsConfig
		// liefert shop_url nicht mit (nur GET /tenants/me tut das), die
		// Closure-Variable haelt den zuletzt geladenen Stand fest.
		currentShopUrl = state.shop_url || '';

		if ( tenantIdEl ) {
			tenantIdEl.textContent = state.tenant_id;
		}
		if ( shopUrlEl ) {
			shopUrlEl.textContent = state.shop_url || STR_UNKNOWN;
		}
		if ( badgeEl ) {
			badgeEl.textContent = state.connected ? STR_CONNECTED_BADGE : STR_DISCONNECTED_BADGE;
			badgeEl.style.padding = '2px 8px';
			badgeEl.style.borderRadius = '3px';
			badgeEl.style.fontWeight = 'bold';
			if ( state.connected ) {
				badgeEl.style.background = '#edfaef';
				badgeEl.style.color = '#00641c';
			} else {
				badgeEl.style.background = '#fcf0f1';
				badgeEl.style.color = '#8a2424';
			}
		}
		if ( tarifstufeEl ) {
			tarifstufeEl.textContent = state.tarifstufe || 'free';
		}
		// TEIL D: 'keine' ist der unauffaellige Normalzustand (Gratis-Mandant
		// ohne verbundenen Kauf) - dafuer keine eigene Zeile, nur bei einem
		// TATSAECHLICH aussagekraeftigen Zustand ('aktiv' bestaetigt ein
		// laufendes Abo, 'pausiert' signalisiert ein Zahlungsproblem)
		// eingeblendet.
		if ( aboStatusRow && aboStatusEl ) {
			var aboStatus = state.abo_status || 'keine';
			if ( 'keine' === aboStatus ) {
				aboStatusRow.style.display = 'none';
			} else {
				aboStatusRow.style.display = 'flex';
				aboStatusEl.textContent = aboStatus;
			}
		}

		// Folgeauftrag "Testmonat im Backoffice erreichbar machen": Button
		// nur bei tarifstufe='free' (Auftrag) - unabhaengig davon, ob der
		// Testmonat schon einmal genutzt wurde (das faengt der 409-Zweig in
		// startTestmonat() mit einer eigenen Meldung ab, kein proaktives
		// Ausblenden hier noetig).
		if ( startTestmonatRow ) {
			startTestmonatRow.style.display = 'free' === ( state.tarifstufe || 'free' ) ? 'flex' : 'none';
		}

		// "Noch im Testmonat" = testmonat_start gesetzt UND tarifstufe noch
		// der feste Testmonat-Wert 'mittel' UND KEIN aktives echtes Abo -
		// gleiche fachliche Bedingung wie admin/tenant_registration.py
		// check_testmonat(), ABER bewusst abo_status statt tenants.echtes_abo
		// als Unterscheidungsmerkmal: echtes_abo wird von KEINEM Kaufpfad
		// jemals gesetzt (siehe Diagnose "kompletter Lebenszyklus-Test"),
		// abo_status='aktiv' dagegen zuverlaessig von kaufVerbinden()/
		// lizenzVerbinden() bei jedem echten Kauf - verhindert, dass ein
		// zahlender 'mittel'-Kunde faelschlich weiterhin "noch X Tage im
		// Testmonat" angezeigt bekommt.
		if ( testmonatRemainingRow && testmonatRemainingEl ) {
			var nochImTestmonat =
				!! state.testmonat_start && 'mittel' === state.tarifstufe && 'aktiv' !== state.abo_status;
			if ( nochImTestmonat ) {
				var vergangeneTageMs = Date.now() - new Date( state.testmonat_start ).getTime();
				var vergangeneTage = Math.floor( vergangeneTageMs / ( 24 * 60 * 60 * 1000 ) );
				var verbleibendeTage = Math.max( 0, TESTMONAT_LAUFZEIT_TAGE - vergangeneTage );
				testmonatRemainingRow.style.display = 'flex';
				testmonatRemainingEl.textContent = String( verbleibendeTage );
			} else {
				testmonatRemainingRow.style.display = 'none';
			}
		}

		// Infra-Notiz "Wenn ein Domainplatz geloest wird" (24.09.2026): anders
		// als der bisher stille Rueckfall auf 'free' (tarifstufe/abo_status
		// alleine sehen fuer den Haendler wie jeder andere Ablauf aus) zeigt
		// diese Karte einen eigenen, erklaerenden Hinweis samt
		// Handlungsaufforderung - direkt ueber der "Kauf verbinden"-Karte
		// platziert (siehe admin/settings-page.php), wo der Schluessel erneut
		// eingetragen wird.
		if ( domainPlatzHinweis ) {
			domainPlatzHinweis.style.display = state.domain_platz_hinweis_aktiv ? 'block' : 'none';
		}
	}

	/**
	 * Folgeauftrag "Gespraechsguthaben" TEIL C Punkt 5: befuellt die
	 * Guthaben-Zeile mit dem Stand aus POST /tenants/guthaben-stand
	 * (fetchGuthabenStand()) - "uebrig von gekauft" (siehe
	 * admin/guthaben.py GuthabenStandResponse) und der "Aufladen"-Link
	 * (aufladen_url, serverseitig ueber DTPM_GUTHABEN_SHOP_URL
	 * konfigurierbar, NICHT hart verdrahtet).
	 */
	function renderGuthabenStatus( state ) {
		var row = document.getElementById( 'ki-berater-settings-guthaben-row' );
		var valueEl = document.getElementById( 'ki-berater-settings-guthaben-value' );
		var linkEl = document.getElementById( 'ki-berater-settings-guthaben-aufladen-link' );
		if ( ! row || ! valueEl || ! linkEl ) {
			return;
		}
		row.style.display = 'flex';
		valueEl.textContent = STR_GUTHABEN_STATUS_TEMPLATE.replace( '{uebrig}', state.uebrig ).replace(
			'{gekauft}',
			state.gekauft
		);
		linkEl.href = state.aufladen_url;
	}

	/**
	 * Guthaben-Zeile bleibt verborgen - entweder weil die Tarifstufe nicht
	 * 'free' ist (Guthaben wirkt dort ohnehin nicht, siehe loadState()) oder
	 * weil POST /tenants/guthaben-stand fehlgeschlagen ist. Bewusst
	 * still/nicht-blockierend (gleiches Prinzip wie der fetchTonality()-
	 * Fehlerfall) - ein fehlgeschlagener Guthaben-Abruf soll nicht die
	 * eigentliche Verbindungsstatus-Meldung ueberschreiben.
	 */
	function hideGuthabenRow() {
		var row = document.getElementById( 'ki-berater-settings-guthaben-row' );
		if ( row ) {
			row.style.display = 'none';
		}
	}

	/**
	 * Verbindungsstatus konnte nicht geladen werden (z. B. Tenant nicht mehr
	 * bekannt) - Badge zeigt "Inaktiv", der Rest der Seite bleibt auf dem
	 * (leeren) Ausgangszustand, damit kein Speichern mit falschen Werten
	 * moeglich ist.
	 */
	function renderDisconnectedStatus() {
		var tenantIdEl = document.getElementById( 'ki-berater-settings-tenant-id' );
		var shopUrlEl = document.getElementById( 'ki-berater-settings-shop-url' );
		var badgeEl = document.getElementById( 'ki-berater-settings-connection-badge' );
		var tarifstufeEl = document.getElementById( 'ki-berater-settings-tarifstufe-value' );
		var aboStatusRow = document.getElementById( 'ki-berater-settings-abo-status-row' );
		var startTestmonatRow = document.getElementById( 'ki-berater-settings-start-testmonat-row' );
		var testmonatRemainingRow = document.getElementById( 'ki-berater-settings-testmonat-remaining-row' );

		currentShopUrl = '';

		if ( tenantIdEl ) {
			tenantIdEl.textContent = tenantId;
		}
		if ( shopUrlEl ) {
			shopUrlEl.textContent = STR_UNKNOWN;
		}
		if ( badgeEl ) {
			badgeEl.textContent = STR_DISCONNECTED_BADGE;
			badgeEl.style.padding = '2px 8px';
			badgeEl.style.borderRadius = '3px';
			badgeEl.style.fontWeight = 'bold';
			badgeEl.style.background = '#fcf0f1';
			badgeEl.style.color = '#8a2424';
		}
		if ( tarifstufeEl ) {
			tarifstufeEl.textContent = STR_UNKNOWN;
		}
		if ( aboStatusRow ) {
			aboStatusRow.style.display = 'none';
		}
		if ( startTestmonatRow ) {
			startTestmonatRow.style.display = 'none';
		}
		if ( testmonatRemainingRow ) {
			testmonatRemainingRow.style.display = 'none';
		}
		hideGuthabenRow();
	}

	function renderSettingsForm( state ) {
		var platformRadio = document.getElementById( 'ki-berater-settings-llm-platform' );
		var byokRadio = document.getElementById( 'ki-berater-settings-llm-byok' );
		var byokKeyInput = document.getElementById( 'ki-berater-settings-byok-key-input' );
		var byokKeyStatus = document.getElementById( 'ki-berater-settings-byok-key-status' );
		// Folgeauftrag "Mistral-Adapter" TEIL C.
		var byokAnbieterAnthropicRadio = document.getElementById( 'ki-berater-settings-byok-anbieter-anthropic' );
		var byokAnbieterMistralRadio = document.getElementById( 'ki-berater-settings-byok-anbieter-mistral' );
		var byokKeyInputMistral = document.getElementById( 'ki-berater-settings-byok-key-input-mistral' );
		// BUGFIX (Infrastruktur-Befund DT-117, Entscheidung DT 23.10.2026).
		var byokAnbieterOpenaiRadio = document.getElementById( 'ki-berater-settings-byok-anbieter-openai' );
		var byokKeyInputOpenai = document.getElementById( 'ki-berater-settings-byok-key-input-openai' );
		var wissenspoolCheckbox = document.getElementById( 'ki-berater-settings-wissenspool-checkbox' );
		var wissenspoolFreeHint = document.getElementById( 'ki-berater-settings-wissenspool-free-hint' );
		var eskalationEmailRadio = document.getElementById( 'ki-berater-settings-eskalation-email' );
		var eskalationUrlRadio = document.getElementById( 'ki-berater-settings-eskalation-url' );
		var eskalationEmailInput = document.getElementById( 'ki-berater-settings-eskalation-email-ziel-input' );
		var eskalationUrlInput = document.getElementById( 'ki-berater-settings-eskalation-url-ziel-input' );
		var widgetTitelInput = document.getElementById( 'ki-berater-settings-widget-titel-input' );
		var widgetBottomOffsetInput = document.getElementById( 'ki-berater-settings-widget-bottom-offset-input' );
		var fragevorschlaegeCheckbox = document.getElementById( 'ki-berater-settings-fragevorschlaege-checkbox' );

		if ( platformRadio && byokRadio ) {
			byokRadio.checked = state.llm_sourcing === 'byok';
			platformRadio.checked = ! byokRadio.checked;
		}
		// DT-100 (Entscheidung DT 19.10.2026, HEBT die vorherige Sperre AUF):
		// BYOK ist jetzt auch in der Gratis-Stufe waehlbar -
		// admin/tenant_registration.py update_tenant_settings() lehnt den
		// Wechsel 'platform' -> 'byok' fuer tarifstufe='free' nicht mehr ab.
		// Die 50-Gespraeche-Grenze der Gratis-Stufe wirkt stattdessen
		// unabhaengig von llm_sourcing in core/tracking/agent.py - die
		// Radio-Option bleibt deshalb hier immer aktiv (kein Sperr-Zustand
		// mehr, kein #ki-berater-settings-byok-free-hint mehr noetig).
		if ( byokRadio ) {
			byokRadio.disabled = false;
		}
		// Folgeauftrag "Mistral-Adapter" TEIL C, erweitert um OpenAI (BUGFIX
		// Infrastruktur-Befund DT-117): byok_anbieter bestimmt, welche der
		// drei Anbieter-Zeilen aktiv ist - fehlt das Feld (aeltere/gemockte
		// GET /tenants/me-Antwort), gilt der db/schema.sql-Bestandsschutz-
		// Default 'anthropic'.
		var byokAnbieter = state.byok_anbieter || 'anthropic';
		if ( byokAnbieterAnthropicRadio && byokAnbieterMistralRadio ) {
			byokAnbieterMistralRadio.checked = byokAnbieter === 'mistral';
			if ( byokAnbieterOpenaiRadio ) {
				byokAnbieterOpenaiRadio.checked = byokAnbieter === 'openai';
			}
			byokAnbieterAnthropicRadio.checked = byokAnbieter !== 'mistral' && byokAnbieter !== 'openai';
		}
		// DT-112 (BYOK-Modellwahl): laedt/befuellt alle drei Dropdowns
		// asynchron - KEIN await hier, renderSettingsForm() selbst bleibt
		// synchron wie bisher, die Dropdowns befuellen sich nach, sobald die
		// Antworten eintreffen (gleiches "sofortiger Fallback, asynchrones
		// Update"-Prinzip wie der Widget-Titel/Eskalationslink).
		ladeUndBefuelleByokModellDropdowns( state );
		// Folgeauftrag ("Sichere Schluesselspeicherung"): NUR der Status
		// (aus dem booleschen hat_eigenen_schluessel-Feld) wird angezeigt -
		// das Eingabefeld selbst bleibt beim Laden IMMER leer, GET /tenants/me
		// liefert den tatsaechlichen Schluessel an keiner Stelle zurueck.
		// Folgeauftrag "Mistral-Adapter" TEIL C: gilt jetzt fuer BEIDE
		// Eingabefelder - hat_eigenen_schluessel bezieht sich bereits auf
		// den aktuell ausgewaehlten byok_anbieter (siehe admin/
		// tenant_registration.py _hat_eigenen_schluessel()), EIN gemeinsamer
		// Statustext reicht deshalb weiterhin aus.
		if ( byokKeyInput ) {
			byokKeyInput.value = '';
		}
		if ( byokKeyInputMistral ) {
			byokKeyInputMistral.value = '';
		}
		if ( byokKeyInputOpenai ) {
			byokKeyInputOpenai.value = '';
		}
		if ( byokKeyStatus ) {
			byokKeyStatus.textContent = state.hat_eigenen_schluessel
				? STR_OWN_KEY_STORED
				: STR_NO_OWN_KEY_STORED;
		}
		// Folgeauftrag "Wissenspool als echter Moat" TEIL C: bindet die bisher
		// rein kosmetische Checkbox (billing_mode wurde von KEINER Stelle
		// tatsaechlich ausgewertet) an das neue, echte
		// state.wissenspool_teilnahme-Feld. Fuer einen Gratis-Mandanten ist
		// die Teilnahme verpflichtend (admin/tenant_registration.py
		// update_tenant_settings() lehnt eine Aenderung dort ohnehin mit 400
		// ab) - die Checkbox zeigt das direkt: angehakt UND deaktiviert, mit
		// Hinweistext, statt eine Bedienmoeglichkeit vorzutaeuschen, die
		// serverseitig sofort scheitern wuerde.
		if ( wissenspoolCheckbox ) {
			var istGratisTarifstufe = state.tarifstufe === 'free';
			wissenspoolCheckbox.checked = istGratisTarifstufe ? true : state.wissenspool_teilnahme !== false;
			wissenspoolCheckbox.disabled = istGratisTarifstufe;
		}
		if ( wissenspoolFreeHint ) {
			wissenspoolFreeHint.style.display = state.tarifstufe === 'free' ? 'block' : 'none';
		}
		// eskalation_ziel ist EIN Feld in der API, das je nach eskalation_typ
		// eine E-Mail-Adresse oder eine URL enthaelt (siehe Modul-Docstring,
		// "SUPPORT-KONTAKT") - beim Laden bekommt deshalb NUR das zum
		// gespeicherten Typ passende Eingabefeld den Wert, das jeweils
		// andere bleibt leer.
		if ( eskalationEmailRadio && eskalationUrlRadio ) {
			eskalationUrlRadio.checked = state.eskalation_typ === 'url';
			eskalationEmailRadio.checked = ! eskalationUrlRadio.checked;
		}
		if ( eskalationEmailInput ) {
			eskalationEmailInput.value = state.eskalation_typ === 'email' ? state.eskalation_ziel || '' : '';
		}
		if ( eskalationUrlInput ) {
			eskalationUrlInput.value = state.eskalation_typ === 'url' ? state.eskalation_ziel || '' : '';
		}
		// Folgeauftrag "Konfigurierbarer Widget-Titel": urspruenglich war
		// state.chat_widget_titel laut db/schema.sql-Default NIE leer - seit
		// der NULL-Migration (siehe frontend/js/chat-widget.js KORREKTUR
		// "Widget Phase 1 Teil 1") ist das GENAU der Normalfall fuer jeden
		// Mandanten ohne eigenen Titel. Das || ''-Fallback ist deshalb nicht
		// mehr bloss defensiv, sondern greift tatsaechlich auf jedem Shop
		// ohne eigenen Titel - das Eingabefeld zeigt dann bewusst LEER
		// (siehe sendSettings() unten fuer den Speicher-Fallback).
		if ( widgetTitelInput ) {
			widgetTitelInput.value = state.chat_widget_titel || '';
		}
		// Folgeauftrag "Diagnose Chat-Widget/Fragevorschlaege/Cookie-Banner"
		// TEIL B: state.chat_widget_bottom_offset_px kommt bereits mit dem
		// db/schema.sql-Default 0 von GET /tenants/me - || 0 ist rein
		// defensiv (gleiches Prinzip wie widgetTitelInput oben).
		if ( widgetBottomOffsetInput ) {
			widgetBottomOffsetInput.value = state.chat_widget_bottom_offset_px || 0;
		}
		// Folgeauftrag "Fragevorschlaege im Chat-Widget an-/abschaltbar":
		// state.fragevorschlaege_aktiv ist IMMER ein echtes bool (Default
		// true kommt bereits von GET /tenants/me, siehe
		// admin/tenant_registration.py) - bewusst KEIN "|| true"-Fallback
		// hier (das wuerde einen gespeicherten false-Wert faelschlich
		// wieder auf checked=true drehen), != false reicht als defensive
		// Absicherung fuer den theoretischen Fall eines fehlenden Felds.
		if ( fragevorschlaegeCheckbox ) {
			fragevorschlaegeCheckbox.checked = state.fragevorschlaege_aktiv !== false;
		}

		updateByokRowVisibility();
		updateEskalationZielVisibility();
	}

	/**
	 * TEIL A (siehe Modul-Docstring, "TONALITAET") - baut fuer JEDEN
	 * Vorschlag eine auswaehlbare, editierbare Karte (Radio + Label +
	 * Textarea) - gleiches document.createElement()-Vorgehen wie
	 * renderStages() in js/causal-chain.js. Loescht zuerst etwaige
	 * Vorschlaege eines vorherigen Analyse-Laufs (kein Anhaengen).
	 */
	function renderTonalitySuggestions( vorschlaege ) {
		currentTonalitySuggestions = vorschlaege || [];
		var container = document.getElementById( 'ki-berater-settings-tonality-suggestions' );
		if ( ! container ) {
			return;
		}
		container.innerHTML = '';

		currentTonalitySuggestions.forEach( function ( vorschlag, index ) {
			var label = document.createElement( 'label' );
			label.className = 'flex cursor-pointer items-start gap-3 rounded-lg border p-3';

			var radio = document.createElement( 'input' );
			radio.type = 'radio';
			radio.name = 'ki-berater-settings-tonality-source';
			radio.id = 'ki-berater-settings-tonality-suggestion-radio-' + index;
			radio.value = 'suggestion-' + index;
			radio.className = 'mt-0.5';

			var content = document.createElement( 'span' );
			content.className = 'block w-full';

			var labelText = document.createElement( 'span' );
			labelText.className = 'mb-1.5 block text-sm font-medium';
			labelText.textContent = vorschlag.label;

			var textarea = document.createElement( 'textarea' );
			textarea.id = 'ki-berater-settings-tonality-suggestion-textarea-' + index;
			textarea.rows = 3;
			textarea.className =
				'flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm transition-colors outline-none placeholder:text-muted-foreground';
			textarea.value = vorschlag.beschreibung;
			// Editieren waehlt automatisch diesen Vorschlag aus (siehe
			// Auftrag Punkt 4: eine Bearbeitung macht aus 'analysiert'
			// 'manuell') - ohne das muesste der Haendler den Radio
			// zusaetzlich manuell anklicken, obwohl das Editieren selbst
			// schon eindeutig zeigt, welchen Vorschlag er meint.
			textarea.addEventListener( 'focus', function () {
				radio.checked = true;
			} );

			content.appendChild( labelText );
			content.appendChild( textarea );
			label.appendChild( radio );
			label.appendChild( content );
			container.appendChild( label );
		} );

		container.style.display = currentTonalitySuggestions.length ? 'grid' : 'none';
	}

	/**
	 * FIX 2 (Folgeauftrag): zeigt den TATSAECHLICH aktiven, gespeicherten
	 * Zustand deutlich sichtbar an - UNABHAENGIG vom Freitextfeld (das
	 * bleibt reine Eingabe fuer eine NEUE manuelle Tonalitaet, siehe
	 * Auftrag). Egal ob die aktive Tonalitaet urspruenglich aus einer
	 * Analyse oder manueller Eingabe stammt - hier zaehlt nur, OB
	 * ueberhaupt schon etwas anderes als der Standardton aktiv ist
	 * (tonalitaet_quelle !== 'standard'), nicht WIE es zustande kam.
	 */
	function renderTonalityCurrent( state ) {
		var el = document.getElementById( 'ki-berater-settings-tonality-current' );
		if ( ! el ) {
			return;
		}
		if ( state && state.tonalitaet_quelle !== 'standard' && state.tonalitaet_beschreibung ) {
			el.textContent = STR_CURRENT_ACTIVE_TONALITY_PREFIX + state.tonalitaet_beschreibung;
		} else {
			el.textContent = STR_NO_TONALITY_SET_YET;
		}
	}

	/**
	 * TEIL A, Punkt 5 (siehe Auftrag): zeigt eine bereits gespeicherte
	 * Tonalitaet beim Laden an - IMMER im Freitextfeld, unabhaengig von der
	 * urspruenglichen tonalitaet_quelle, da die urspruenglichen 2-3
	 * Analyse-Alternativen selbst nirgends dauerhaft gespeichert werden
	 * (nur die gewaehlte/editierte Beschreibung, siehe db/schema.sql) - nach
	 * einem Neuladen der Seite gibt es deshalb keine "Vorschlag"-Karte mehr,
	 * gegen die man den Stand sinnvoll abgleichen koennte.
	 */
	function renderTonalityState( state ) {
		if ( ! state || ! state.tonalitaet_beschreibung ) {
			return;
		}
		var manualInput = document.getElementById( 'ki-berater-settings-tonality-manual-input' );
		var manualRadio = document.getElementById( 'ki-berater-settings-tonality-manual-radio' );
		if ( manualInput ) {
			manualInput.value = state.tonalitaet_beschreibung;
		}
		if ( manualRadio ) {
			manualRadio.checked = true;
		}
	}

	/**
	 * Liest die aktuell ausgewaehlte Tonalitaet aus dem Formular - null,
	 * falls nichts sinnvoll auswaehlbar ist (keine Auswahl getroffen, oder
	 * das gewaehlte Feld ist leer). tonalitaet_quelle wird HIER entschieden
	 * (siehe Auftrag Punkt 4): 'analysiert' NUR wenn ein ECHTER
	 * Analyse-Vorschlag gewaehlt UND sein Textarea-Inhalt seit der Analyse
	 * UNVERAENDERT ist, sonst 'manuell' (Freitextfeld, ein bearbeiteter
	 * Vorschlag, ODER eines der drei generischen Beispiele aus
	 * GENERIC_TONALITY_PRESETS - siehe original.isPreset unten: die
	 * generischen Beispiele sind shop-unabhaengige Textbausteine, keine
	 * echte Analyse der eigenen Shop-Seiten, deshalb IMMER 'manuell', auch
	 * wenn der Haendler den Text unveraendert uebernimmt).
	 */
	function getSelectedTonalityData() {
		var sourceRadios = document.querySelectorAll( 'input[name="ki-berater-settings-tonality-source"]' );
		var selected = null;
		for ( var i = 0; i < sourceRadios.length; i++ ) {
			if ( sourceRadios[ i ].checked ) {
				selected = sourceRadios[ i ];
				break;
			}
		}
		if ( ! selected ) {
			return null;
		}

		if ( selected.value === 'manual' ) {
			var manualInput = document.getElementById( 'ki-berater-settings-tonality-manual-input' );
			var manualText = manualInput ? manualInput.value.trim() : '';
			return manualText ? { beschreibung: manualText, quelle: 'manuell' } : null;
		}

		var index = parseInt( selected.value.replace( 'suggestion-', '' ), 10 );
		var original = currentTonalitySuggestions[ index ];
		var textarea = document.getElementById( 'ki-berater-settings-tonality-suggestion-textarea-' + index );
		if ( ! original || ! textarea ) {
			return null;
		}
		var currentText = textarea.value.trim();
		if ( ! currentText ) {
			return null;
		}
		var isUnveraendertesPreset = original.isPreset;
		var quelle = ! isUnveraendertesPreset && currentText === original.beschreibung ? 'analysiert' : 'manuell';
		return { beschreibung: currentText, quelle: quelle };
	}

	function handleTonalityAnalyzeClick() {
		var urlsInput = document.getElementById( 'ki-berater-settings-tonality-urls-input' );
		var analyzeButton = document.getElementById( 'ki-berater-settings-tonality-analyze-button' );
		var urls = ( urlsInput ? urlsInput.value : '' )
			.split( '\n' )
			.map( function ( url ) {
				return url.trim();
			} )
			.filter( function ( url ) {
				return url.length > 0;
			} );

		if ( ! urls.length ) {
			showStatusMessage( STR_PLEASE_ENTER_EXAMPLE_URL, 'error', false );
			return;
		}

		hideStatusMessage();
		setButtonLoading( analyzeButton, true, STR_ANALYZING );

		analyzeTonality( urls )
			.then( function ( result ) {
				renderTonalitySuggestions( result.vorschlaege || [] );
				if ( ! result.vorschlaege || ! result.vorschlaege.length ) {
					showStatusMessage( STR_NO_TONALITY_SUGGESTIONS, 'error', false );
				}
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_TONALITY_ANALYSIS_FAILED_PREFIX + error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( analyzeButton, false );
			} );
	}

	function handleTonalitySaveClick() {
		var saveButton = document.getElementById( 'ki-berater-settings-tonality-save-button' );
		var data = getSelectedTonalityData();

		if ( ! data ) {
			showStatusMessage( STR_PLEASE_SELECT_SUGGESTION_OR_ENTER, 'error', false );
			return;
		}

		hideStatusMessage();
		setButtonLoading( saveButton, true, STR_SAVING );

		saveTonality( data.beschreibung, data.quelle )
			.then( function () {
				// Sofortiges Update statt auf einen erneuten GET /tonality
				// zu warten (siehe FIX 2) - der Erfolg des Speicherns allein
				// bestaetigt bereits, dass genau dieser Stand jetzt aktiv
				// ist, gleiches Prinzip wie renderFeedbackPrompt() im
				// Chat-Widget (sofortiges lokales Feedback statt auf die
				// Server-Antwort zu warten).
				renderTonalityCurrent( { tonalitaet_beschreibung: data.beschreibung, tonalitaet_quelle: data.quelle } );
				showStatusMessage( STR_TONALITY_SAVED, 'success', true );
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_SAVE_FAILED_PREFIX + error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( saveButton, false );
			} );
	}

	function loadState() {
		showStatusMessage( STR_LOADING_SAVED_STATE, 'info', false );

		fetchTenantMe()
			.then( function ( state ) {
				hideStatusMessage();
				renderConnectionStatus( state );
				renderSettingsForm( state );
				renderAvvBanner( state );
				renderMcpBrueckeStatus( state.mcp_bruecke_aktiv );
				// Folgeauftrag "Gespraechsguthaben" TEIL C Punkt 5: siehe
				// fetchGuthabenStand()/renderGuthabenStatus() Docblocks - nur
				// bei tarifstufe='free' abgefragt, auf jeder anderen Stufe
				// bleibt die Zeile verborgen (Guthaben hat dort keine
				// Wirkung).
				if ( 'free' === ( state.tarifstufe || 'free' ) ) {
					fetchGuthabenStand().then( renderGuthabenStatus ).catch( hideGuthabenRow );
				} else {
					hideGuthabenRow();
				}
			} )
			.catch( function ( error ) {
				renderDisconnectedStatus();
				// Folgeauftrag ("401 bei GET /tenants/me fuer Bestandsmandanten
				// ohne gespeichertes Secret"): ein Mandant, der VOR der
				// Zugriffsschutz-Arbeit angelegt wurde, hat noch KEIN
				// api_secret in wp_options - der X-Tenant-Secret-Header ist
				// dann leer, verify_tenant_secret() weist das serverseitig mit
				// 401 ab. Das ist der ERWARTETE Ausgangszustand vor der
				// Einrichtung, kein echtes Problem - deshalb HIER keine
				// Fehlermeldung, sondern sofort der bereits vorhandene
				// "API-Zugangsdaten einrichten"-Button (renderApiSecretStatus(),
				// genau fuer dieses Bootstrapping gebaut). Ein 401 TROTZ
				// bereits gespeichertem Secret (apiSecret nicht leer) bleibt
				// dagegen ein echtes Problem (z. B. ein widerrufenes
				// Geheimnis) und zeigt weiterhin die echte Fehlermeldung.
				if ( 401 === error.status && ! apiSecret ) {
					hideStatusMessage();
					renderApiSecretStatus( false );
					return;
				}
				showStatusMessage( STR_CONNECTION_STATUS_LOAD_FAILED_PREFIX + error.message, 'error', false );
			} );

		// Unabhaengiger Ladepfad (siehe Modul-Docstring, "TONALITAET") -
		// eigener Endpunkt, bewusst OHNE die gemeinsame Statusmeldung von
		// fetchTenantMe() oben (unabhaengige Fehlerquelle, ein Fehlschlag
		// hier soll die Kernverbindungsstatus-Meldung nicht ueberschreiben) -
		// schlaegt der Aufruf fehl, bleibt die Tonalitaets-Karte einfach
		// leer, komplett nicht-blockierend fuer den Rest der Seite.
		//
		// BUGFIX (Diagnose "Tonalitaet ueberlebt keinen echten Reload"):
		// renderTonalityCurrent() fehlte hier bisher komplett - der
		// Anzeigebereich (#ki-berater-settings-tonality-current) wurde
		// NUR direkt nach einem erfolgreichen Speichern-Klick optimistisch
		// aktualisiert (siehe handleTonalitySaveClick()), beim Laden/nach
		// einem echten Reload blieb er dagegen auf seinem statischen
		// PHP-Platzhaltertext stehen ("Noch keine Tonalität festgelegt..."),
		// UNABHAENGIG vom tatsaechlich serverseitig gespeicherten Stand -
		// settings-page.php dokumentiert genau diese Absicht ("zeigt IMMER
		// den tatsaechlich aktiven, gespeicherten Zustand"), die hier bisher
		// nicht eingeloest wurde. Jetzt wird JEDE erfolgreiche Antwort
		// dieses Ladepfads sowohl in renderTonalityState() (Freitextfeld)
		// als auch in renderTonalityCurrent() (Anzeigebereich) verarbeitet.
		fetchTonality()
			.then( function ( state ) {
				renderTonalityState( state );
				renderTonalityCurrent( state );
			} )
			.catch( function () {} );
	}

	/**
	 * DT-112 (BYOK-Modellwahl): liest den aktuellen Wert EINES
	 * Modell-Dropdowns - undefined, falls es noch nicht geladen ist (nur
	 * die Platzhalter-Option vorhanden, siehe populateByokModellDropdown())
	 * oder gar nicht existiert, damit handleSaveButtonClick() das Feld dann
	 * komplett weglassen kann (siehe updateTenantSettings()) statt eine
	 * bereits gespeicherte Wahl durch einen zu frueh ausgeloesten Klick auf
	 * "Speichern" versehentlich zu loeschen.
	 */
	function leseByokModellAuswahl( anbieter ) {
		var select = document.getElementById( 'ki-berater-settings-byok-modell-' + anbieter );
		if ( ! select || select.options.length <= 1 ) {
			return undefined;
		}
		return select.value;
	}

	function handleSaveButtonClick() {
		var byokRadio = document.getElementById( 'ki-berater-settings-llm-byok' );
		var byokKeyInput = document.getElementById( 'ki-berater-settings-byok-key-input' );
		// Folgeauftrag "Mistral-Adapter" TEIL C.
		var byokAnbieterMistralRadio = document.getElementById( 'ki-berater-settings-byok-anbieter-mistral' );
		var byokKeyInputMistral = document.getElementById( 'ki-berater-settings-byok-key-input-mistral' );
		// BUGFIX (Infrastruktur-Befund DT-117, Entscheidung DT 23.10.2026).
		var byokAnbieterOpenaiRadio = document.getElementById( 'ki-berater-settings-byok-anbieter-openai' );
		var byokKeyInputOpenai = document.getElementById( 'ki-berater-settings-byok-key-input-openai' );
		var wissenspoolCheckbox = document.getElementById( 'ki-berater-settings-wissenspool-checkbox' );
		var eskalationUrlRadio = document.getElementById( 'ki-berater-settings-eskalation-url' );
		var eskalationEmailInput = document.getElementById( 'ki-berater-settings-eskalation-email-ziel-input' );
		var eskalationUrlInput = document.getElementById( 'ki-berater-settings-eskalation-url-ziel-input' );
		var widgetTitelInput = document.getElementById( 'ki-berater-settings-widget-titel-input' );
		var widgetBottomOffsetInput = document.getElementById( 'ki-berater-settings-widget-bottom-offset-input' );
		var fragevorschlaegeCheckbox = document.getElementById( 'ki-berater-settings-fragevorschlaege-checkbox' );
		var saveButton = document.getElementById( 'ki-berater-settings-save-button' );

		var llmSourcing = byokRadio && byokRadio.checked ? 'byok' : 'platform';
		var billingMode = wissenspoolCheckbox && wissenspoolCheckbox.checked ? 'wissenspool' : 'privat';
		// Folgeauftrag "Wissenspool als echter Moat" TEIL C: undefined
		// (= Feld weglassen, siehe updateTenantSettings()) fuer einen
		// Gratis-Mandanten - die Checkbox ist dort deaktiviert
		// (renderSettingsForm()), disabled ist also der zuverlaessige
		// Indikator, unabhaengig vom aktuellen checked-Wert.
		var wissenspoolTeilnahme =
			wissenspoolCheckbox && ! wissenspoolCheckbox.disabled ? wissenspoolCheckbox.checked : undefined;
		var eskalationTyp = eskalationUrlRadio && eskalationUrlRadio.checked ? 'url' : 'email';
		// eskalation_ziel: NUR das zum aktuell ausgewaehlten Typ passende
		// Feld liefert den zu speichernden Wert (siehe Modul-Docstring,
		// "SUPPORT-KONTAKT") - das jeweils andere, evtl. lokal befuellte
		// Feld wird ignoriert.
		var eskalationZiel =
			eskalationTyp === 'url'
				? eskalationUrlInput
					? eskalationUrlInput.value.trim()
					: ''
				: eskalationEmailInput
				? eskalationEmailInput.value.trim()
				: '';
		// Folgeauftrag "Konfigurierbarer Widget-Titel": ein leer gelassenes
		// Feld faellt serverseitig NICHT automatisch auf den Standardwert
		// zurueck (PATCH /tenants/settings wuerde einen bewusst leeren
		// String genauso speichern wie jeden anderen Text, siehe
		// admin/tenant_registration.py) - deshalb hier defensiv der Default,
		// falls der Haendler das Feld komplett leert.
		//
		// DT-124 (Entscheidung DT im Chat, 26.10.2026): Default-Text jetzt
		// 'Frag Nori' statt 'Beratung starten' - bewusst weiterhin ein
		// hartcodiertes, nicht uebersetztes Deutsch (siehe admin/settings-page.php
		// Kommentar zu 'strings'), unabhaengig von der Sprache des wp-admin-
		// Backoffice: der gespeicherte Wert landet unveraendert, OHNE jede
		// .po-Uebersetzung, direkt auf der Storefront - anders als der
		// Frontend-Fallback (frontend/chat-widget.php defaultWidgetTitle),
		// der ueber die eigene .po/.mo-Uebersetzung bereits die passende
		// Sprache zeigt. Ein Haendler, der die Einstellungen mit leerem
		// Titel-Feld speichert, bekommt deshalb IMMER die deutsche Fassung
		// fest in die DB geschrieben, auch auf einem nicht-deutschen Shop -
		// dieselbe, schon vorher bestehende Einschraenkung, nicht neu durch
		// diesen Auftrag.
		var widgetTitel = widgetTitelInput && widgetTitelInput.value.trim() ? widgetTitelInput.value.trim() : 'Frag Nori';
		// Folgeauftrag "Diagnose Chat-Widget/Fragevorschlaege/Cookie-Banner"
		// TEIL B: clientseitig defensiv auf 0-400 begrenzt (gleiche Grenze
		// wie das min/max der Eingabe selbst) - die eigentliche, verbindliche
		// Begrenzung erzwingt admin/tenant_registration.py
		// update_tenant_settings() serverseitig ohnehin nochmal, diese
		// Kopie hier verhindert nur eine unnoetige Ablehnung bei offensichtlich
		// falscher manueller Eingabe (z. B. ueber die Browser-Konsole).
		var widgetBottomOffsetPxRoh = widgetBottomOffsetInput ? parseInt( widgetBottomOffsetInput.value, 10 ) : 0;
		var widgetBottomOffsetPx = isNaN( widgetBottomOffsetPxRoh )
			? 0
			: Math.max( 0, Math.min( widgetBottomOffsetPxRoh, 400 ) );
		// Folgeauftrag "Fragevorschlaege im Chat-Widget an-/abschaltbar":
		// checked ist immer ein echtes bool - kein Trim/Default-Aufwand wie
		// bei den Textfeldern oben noetig.
		var fragevorschlaegeAktiv = fragevorschlaegeCheckbox ? fragevorschlaegeCheckbox.checked : true;
		// Folgeauftrag ("Sichere Schluesselspeicherung"): NUR mitgeschickt,
		// wenn der Haendler tatsaechlich etwas eingetragen hat - ein leeres
		// Feld bedeutet "unveraendert lassen" (undefined -> updateTenantSettings()
		// laesst die Property komplett weg, siehe dort), NICHT "Schluessel
		// loeschen". Ein bewusstes Loeschen ist ueber diese UI aktuell nicht
		// vorgesehen (nur "neuen Schluessel eintragen" oder "unveraendert").
		var anthropicApiKeyEingabe = byokKeyInput ? byokKeyInput.value.trim() : '';
		var anthropicApiKey = anthropicApiKeyEingabe ? anthropicApiKeyEingabe : undefined;
		// Folgeauftrag "Mistral-Adapter" TEIL C: byokAnbieter wird IMMER
		// mitgeschickt (siehe updateTenantSettings()) - die Radio-Auswahl
		// ist immer eindeutig, unabhaengig davon, ob llm_sourcing gerade
		// 'byok' ist (ein spaeterer Wechsel ZURUECK zu 'byok' soll die
		// zuletzt gewaehlte Anbieter-Praeferenz nicht verlieren). Gleiches
		// "nur mitschicken, wenn tatsaechlich eingegeben"-Prinzip wie bei
		// anthropicApiKey fuer mistralApiKey/openaiApiKey.
		//
		// BUGFIX (Infrastruktur-Befund DT-117, Entscheidung DT 23.10.2026):
		// OpenAI als dritter Anbieter ergaenzt.
		var byokAnbieter = byokAnbieterMistralRadio && byokAnbieterMistralRadio.checked
			? 'mistral'
			: byokAnbieterOpenaiRadio && byokAnbieterOpenaiRadio.checked
			? 'openai'
			: 'anthropic';
		var mistralApiKeyEingabe = byokKeyInputMistral ? byokKeyInputMistral.value.trim() : '';
		var mistralApiKey = mistralApiKeyEingabe ? mistralApiKeyEingabe : undefined;
		var openaiApiKeyEingabe = byokKeyInputOpenai ? byokKeyInputOpenai.value.trim() : '';
		var openaiApiKey = openaiApiKeyEingabe ? openaiApiKeyEingabe : undefined;
		// DT-112 (BYOK-Modellwahl).
		var byokModellAnthropic = leseByokModellAuswahl( 'anthropic' );
		var byokModellMistral = leseByokModellAuswahl( 'mistral' );
		var byokModellOpenai = leseByokModellAuswahl( 'openai' );

		hideStatusMessage();
		setButtonLoading( saveButton, true, STR_SAVING );

		updateTenantSettings(
			billingMode,
			llmSourcing,
			eskalationTyp,
			eskalationZiel,
			widgetTitel,
			fragevorschlaegeAktiv,
			anthropicApiKey,
			wissenspoolTeilnahme,
			byokAnbieter,
			mistralApiKey,
			widgetBottomOffsetPx,
			openaiApiKey,
			byokModellAnthropic,
			byokModellMistral,
			byokModellOpenai
		)
			.then( function () {
				// Stand neu laden statt lokal zu spekulieren - gleiches
				// Prinzip wie handleSaveButtonClick() in causal-chain.js.
				return fetchTenantMe();
			} )
			.then( function ( state ) {
				renderConnectionStatus( state );
				renderSettingsForm( state );
				showStatusMessage( STR_SETTINGS_SAVED, 'success', true );
			} )
			.catch( function ( error ) {
				showStatusMessage( STR_SAVE_FAILED_PREFIX + error.message, 'error', false );
			} )
			.finally( function () {
				setButtonLoading( saveButton, false );
			} );
	}

	if ( typeof document !== 'undefined' ) {
		document.addEventListener( 'DOMContentLoaded', function () {
			var platformRadio = document.getElementById( 'ki-berater-settings-llm-platform' );
			var byokRadio = document.getElementById( 'ki-berater-settings-llm-byok' );
			var saveButton = document.getElementById( 'ki-berater-settings-save-button' );
			var eskalationEmailRadio = document.getElementById( 'ki-berater-settings-eskalation-email' );
			var eskalationUrlRadio = document.getElementById( 'ki-berater-settings-eskalation-url' );
			var tonalityAnalyzeButton = document.getElementById( 'ki-berater-settings-tonality-analyze-button' );
			var tonalitySaveButton = document.getElementById( 'ki-berater-settings-tonality-save-button' );
			var tonalityManualInput = document.getElementById( 'ki-berater-settings-tonality-manual-input' );
			var tonalityManualRadio = document.getElementById( 'ki-berater-settings-tonality-manual-radio' );
			var apiSecretSetupButton = document.getElementById( 'ki-berater-settings-api-secret-setup-button' );
			var kaufVerbindenButton = document.getElementById( 'ki-berater-settings-kauf-verbinden-button' );
			var startTestmonatButton = document.getElementById( 'ki-berater-settings-start-testmonat-button' );
			// TEIL B (siehe showWillkommenBanner()/dismissWillkommenBanner()
			// Docblocks) - liegt ausserhalb des #ki-berater-tab-panel-settings-
			// Panels dieser Datei, aber im selben globalen Dokument, siehe
			// admin/dashboard-page.php Docblock fuer die Begruendung.
			var willkommenBannerCloseButton = document.getElementById( 'ki-berater-willkommen-banner-close' );
			// DT-72 (admin/dashboard-page.php #ki-berater-avv-banner) - gleiche
			// "ausserhalb des eigenen Tab-Panels, aber im selben Dokument"-
			// Begruendung wie beim Willkommens-Hinweis direkt oberhalb.
			var avvBannerButton = document.getElementById( 'ki-berater-avv-banner-button' );
			// DT-101 (Card "Service Assistant Policies").
			var richtlinienSeitenSaveButton = document.getElementById( 'ki-berater-settings-richtlinien-save-button' );
			// DT-108.
			var sendungsnummerMetaKeySaveButton = document.getElementById(
				'ki-berater-settings-sendungsnummer-meta-key-save-button'
			);
			// DT-119 (MCP-Bruecke).
			var mcpBrueckeErzeugenButton = document.getElementById( 'ki-berater-settings-mcp-bruecke-erzeugen-button' );
			var mcpBrueckeRevokeButton = document.getElementById( 'ki-berater-settings-mcp-bruecke-revoke-button' );

			// Folgeauftrag "Mistral-Adapter" TEIL C.
			var byokAnbieterAnthropicRadio = document.getElementById( 'ki-berater-settings-byok-anbieter-anthropic' );
			var byokAnbieterMistralRadio = document.getElementById( 'ki-berater-settings-byok-anbieter-mistral' );
			// BUGFIX (Infrastruktur-Befund DT-117, Entscheidung DT 23.10.2026).
			var byokAnbieterOpenaiRadio = document.getElementById( 'ki-berater-settings-byok-anbieter-openai' );

			if ( platformRadio ) {
				platformRadio.addEventListener( 'change', updateByokRowVisibility );
			}
			if ( byokRadio ) {
				byokRadio.addEventListener( 'change', updateByokRowVisibility );
			}
			if ( byokAnbieterAnthropicRadio ) {
				byokAnbieterAnthropicRadio.addEventListener( 'change', updateByokRowVisibility );
			}
			if ( byokAnbieterMistralRadio ) {
				byokAnbieterMistralRadio.addEventListener( 'change', updateByokRowVisibility );
			}
			if ( byokAnbieterOpenaiRadio ) {
				byokAnbieterOpenaiRadio.addEventListener( 'change', updateByokRowVisibility );
			}
			if ( eskalationEmailRadio ) {
				eskalationEmailRadio.addEventListener( 'change', updateEskalationZielVisibility );
			}
			if ( eskalationUrlRadio ) {
				eskalationUrlRadio.addEventListener( 'change', updateEskalationZielVisibility );
			}
			if ( saveButton ) {
				saveButton.addEventListener( 'click', handleSaveButtonClick );
			}
			if ( tonalityAnalyzeButton ) {
				tonalityAnalyzeButton.addEventListener( 'click', handleTonalityAnalyzeClick );
			}
			if ( tonalitySaveButton ) {
				tonalitySaveButton.addEventListener( 'click', handleTonalitySaveClick );
			}
			if ( apiSecretSetupButton ) {
				apiSecretSetupButton.addEventListener( 'click', handleApiSecretSetupClick );
			}
			if ( kaufVerbindenButton ) {
				kaufVerbindenButton.addEventListener( 'click', handleKaufVerbindenClick );
			}
			if ( startTestmonatButton ) {
				startTestmonatButton.addEventListener( 'click', handleStartTestmonatClick );
			}
			if ( willkommenBannerCloseButton ) {
				willkommenBannerCloseButton.addEventListener( 'click', dismissWillkommenBanner );
			}
			if ( avvBannerButton ) {
				avvBannerButton.addEventListener( 'click', handleAvvBannerButtonClick );
			}
			if ( richtlinienSeitenSaveButton ) {
				richtlinienSeitenSaveButton.addEventListener( 'click', handleSaveRichtlinienSeitenClick );
			}
			if ( mcpBrueckeErzeugenButton ) {
				mcpBrueckeErzeugenButton.addEventListener( 'click', handleMcpBrueckeSchluesselErzeugenClick );
			}
			if ( mcpBrueckeRevokeButton ) {
				mcpBrueckeRevokeButton.addEventListener( 'click', handleMcpBrueckeSchluesselWiderrufenClick );
			}
			if ( sendungsnummerMetaKeySaveButton ) {
				sendungsnummerMetaKeySaveButton.addEventListener( 'click', handleSaveSendungsnummerMetaKeyClick );
			}
			// Editieren des Freitextfelds waehlt automatisch dessen Radio aus
			// (gleiches Prinzip wie bei den Vorschlag-Textareas in
			// renderTonalitySuggestions()) - ohne das muesste der Haendler
			// nach dem Tippen zusaetzlich manuell den Radio anklicken.
			if ( tonalityManualInput && tonalityManualRadio ) {
				tonalityManualInput.addEventListener( 'focus', function () {
					tonalityManualRadio.checked = true;
				} );
			}

			updateEskalationZielVisibility();
			// Folgeauftrag ("drei generische Beispiele sofort sichtbar"):
			// unabhaengig von jedem Netzwerk-Aufruf, direkt beim Laden -
			// renderTonalitySuggestions() ersetzt sie spaeter automatisch
			// durch echte Ergebnisse, sobald handleTonalityAnalyzeClick()
			// erfolgreich war (container.innerHTML wird dort zuerst
			// geleert, siehe renderTonalitySuggestions()), da es sich um
			// dieselbe Render-Funktion handelt.
			renderTonalitySuggestions( GENERIC_TONALITY_PRESETS );
			// Folgeauftrag "Nachtraegliche Geheimnis-Erzeugung fuer
			// Bestandsmandanten" TEIL B: unabhaengig von jedem Netzwerk-
			// Aufruf, direkt beim Laden - config.apiSecret kommt bereits
			// server-seitig aus wp_options (siehe admin/settings-page.php),
			// kein GET /tenants/me noetig, um zu wissen, OB eines existiert.
			renderApiSecretStatus( !! apiSecret );
			loadState();
		} );
	}

	// Fuer Tests (Node, kein Browser/Build-Step) - reine Funktion ohne
	// DOM-Zugriff, siehe dtpm-ai-sale-assistant-woocommerce/tests/settings.test.js.
	if ( typeof module !== 'undefined' && module.exports ) {
		module.exports = {
			detectKaufVerbindenEingabeTyp: detectKaufVerbindenEingabeTyp,
		};
	}
} )();
