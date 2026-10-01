/**
 * Chat-Widget (ARCHITECTURE.md Abschnitt 4.8, Punkt 2 + Abschnitt 4.9):
 * Shop-Frontend, komplett getrennt vom wp-admin-Dashboard (admin/js/*.js) -
 * kein gemeinsamer Code, kein Build-Step (gleiches Prinzip wie ueberall
 * sonst im Plugin). Baut den gesamten Chat innerhalb eines Shadow-DOM-
 * Containers auf (attachShadow({mode:'open'})), um Style-Kollisionen mit
 * dem Shop-Theme in beide Richtungen zu vermeiden (Design-Entscheidung,
 * siehe ARCHITECTURE.md 4.8, Punkt 2) - liest dafuer gezielt drei
 * Design-Werte vom Theme (Hauptfarbe/Eckenradius vom "In den Warenkorb"-
 * Button, Schriftart von body) statt echter CSS-Vererbung und setzt sie
 * als CSS-Variablen auf das Wurzel-Element (siehe readThemeDesignValues()/
 * init() unten - Custom Properties vererben sich ueber die Shadow-Grenze
 * hinweg an alles innerhalb des Shadow-Trees, DAS ist hier die eigentliche
 * "Vererbung", keine normalen CSS-Selektoren aus dem Theme).
 *
 * EINWILLIGUNGSHINWEIS (4.9, Punkt 2): vor dem ersten Chat-Kontakt muss der
 * Endkunde bestaetigen, dass seine Nachrichten an einen KI-Dienst
 * uebermittelt werden - eigene Einwilligung, getrennt von der Haendler-
 * seitigen Wissenspool-Einwilligung (Abschnitt 4.4/18.6). Wird dauerhaft in
 * localStorage gemerkt (ki_berater_consent_given), NICHT serverseitig -
 * reiner Browser-Zustand, kein personenbezogener Datensatz auf der
 * Kern-API. Ohne Einwilligung bleiben Eingabefeld/Senden-Button
 * deaktiviert.
 *
 * AUFTRAG 2e (Folgeauftrag "Tieferer, anonymisierter Feedback-Kontext"):
 * zusaetzlicher Satz im Einwilligungshinweis (consentFeedbackHint, siehe
 * buildWidget() unten) - weist VORAB darauf hin, dass eine negative
 * Bewertung (👎) eine anonymisierte Zusammenfassung der Anfrage speichern
 * kann (core/tracking/feedback_context.py, agent_feedback_kontext). Reine
 * Textergaenzung, KEIN eigener zusaetzlicher Einwilligungsschritt - fest
 * Teil desselben "Verstanden"-Klicks wie der bestehende Hinweis.
 *
 * ESKALATION (4.9, Punkt 1): nur die manuelle, jederzeit sichtbare
 * Eskalation, KEINE automatische, KI-gesteuerte Eskalation bei niedriger
 * Konfidenz. Startet immer mit dem mailto-Fallback an die WordPress-
 * Standard-Admin-E-Mail (siehe frontend/chat-widget.php,
 * kiBeraterChatWidgetConfig.adminEmail) und aktualisiert sich dann
 * asynchron auf das vom Haendler konfigurierte Eskalationsziel (TEIL B,
 * Folgeauftrag "Konfigurierbares Eskalationsziel mit ehrlicherem
 * Linktext" - GET /tenants/me, siehe fetchTenantConfig()/
 * updateEscalationLink() unten): Typ 'email' -> mailto-Link, Text "Per
 * E-Mail Kontakt aufnehmen"; Typ 'url' MIT eigenem Ziel -> direkter Link
 * dorthin (neuer Tab), Text bewusst neutral "Weitere Hilfe" (unbekannt,
 * was sich hinter einer beliebigen URL verbirgt). Der fruehere Text "Mit
 * einem Mitarbeiter sprechen" suggerierte faelschlich ein unmittelbares
 * Gespraech, das bei E-Mail/Formular so nicht stattfindet.
 *
 * SERVER-SENT EVENTS (Folgeauftrag "Server-Sent Events statt fertiger
 * JSON-Antwort"): POST /agent/turn UND POST /agent/continue-with-live-data
 * (admin/agent.py) liefern jetzt einen text/event-stream statt einer
 * einzelnen JSON-Antwort - streamAgentEndpoint()/readSseStream() unten
 * lesen response.body manuell ueber die Streams-API (BEWUSST NICHT
 * EventSource: das kann weder POST mit JSON-Body noch eigene Header wie
 * 'X-Tenant-Secret' setzen, siehe dortiger Docblock). Vier
 * Ereignistypen (siehe core/tracking/agent.py run_agent_turn_stream()):
 * "status" (Phasenwechsel-Text, siehe updateTypingStatus()), "text_chunk"
 * (progressiver Antwortaufbau NUR bei reinem Fliesstext ohne
 * empfehlung_praesentieren, siehe handleSendMessage()), "pause" und
 * "fertig" (inhaltlich UNVERAENDERT dieselbe Nutzlast wie die fruehere
 * einzelne JSON-Antwort - status/antwort_text/empfehlungen/skus/messages/
 * kein_byok_schluessel_hinterlegt, siehe unten "ZWEI moegliche
 * status-Werte").
 *
 * EMPFEHLUNGS-ABLAUF (7. Folgeauftrag, GRUNDLEGENDER UMBAU - ersetzt den
 * bisherigen Vier-Schritte-Ablauf resolveSubcategory() -> searchCandidates()
 * -> fetchProductsBySkus() -> finalizeRecommendation() komplett, siehe
 * admin/agent.py/core/tracking/agent.py fuer die volle Begruendung): die
 * Kern-API ist jetzt ein echter Claude-Tool-Use-Agent
 * (core/tracking/agent.py run_agent_turn()), der selbst entscheidet, wann/
 * wie oft er sucht, wann er nachfragt und wie er antwortet - EIN Aufruf
 * POST /agent/turn genuegt fuer eine komplette Kundennachricht, KEINE
 * separate Subkategorie-Erkennung mehr noetig (die verfuegbaren
 * Subkategorien werden serverseitig aus tenant_id geladen, siehe dortiger
 * Modul-Docstring - das Frontend schickt sie nicht mehr mit).
 *
 * GRUNDLEGENDER ZUSTANDS-WECHSEL: der Server verwaltet jetzt den
 * vollstaendigen Gespraechszustand als natives Anthropic-Nachrichtenformat
 * (messages unten, {role: "user"|"assistant", content: ...} je Eintrag,
 * inkl. Tool-Use-/Tool-Result-Bloecken) - das Frontend baut diesen Zustand
 * NICHT mehr selbst zusammen (anders als die fruehere conversationHistory
 * mit {rolle, text}-Eintraegen), sondern haengt vor JEDEM Aufruf nur die
 * neue Kundennachricht an und uebernimmt bei jeder Antwort schlicht
 * result.messages als naechsten Zustand (siehe handleSendMessage() unten).
 *
 * ZWEI moegliche status-Werte (siehe callAgentTurn()/
 * callAgentContinueWithLiveData()/continueAgentLoop() unten):
 * - "fertig": antwort_text ist ein kurzer, uebergreifender Einleitungssatz
 *   (das Werkzeug empfehlung_praesentieren im Agenten liefert ihn so -
 *   reiner Freitext OHNE jede Empfehlung, z. B. eine Rueckfrage, bleibt
 *   weiterhin moeglich, dann ist empfehlungen einfach eine leere Liste),
 *   gefolgt von JE EINER Produktkarte pro Eintrag in empfehlungen ({sku,
 *   vaterprodukt_id, name, preis, kurzbegruendung}) - gleiches
 *   Text-Karte-Text-Karte-Rendering wie bisher (appendBotMessage() dann
 *   renderProductCard() je Produkt, siehe handleSendMessage()).
 * - "benoetigt_live_daten": der Agent hat preise_und_verfuegbarkeit_abrufen
 *   aufgerufen, kann aber serverseitig nicht selbst mit WooCommerce sprechen
 *   (Kapselungsregel, ARCHITECTURE.md Abschnitt 2) - genau HIER kommt das
 *   Frontend als Vermittler ins Spiel: der bestehende, UNVERAENDERTE
 *   ki_berater_ajax_fetch_products_by_skus()-Handler (siehe
 *   fetchProductsBySkus() unten) holt die echten Daten fuer result.skus,
 *   buildLiveProduktdaten() baut daraus live_produktdaten im von
 *   POST /agent/continue-with-live-data erwarteten Format ({sku,
 *   vaterprodukt_id, name, attributes, price}), danach wird dieser Endpunkt
 *   aufgerufen. Das Ergebnis kann THEORETISCH erneut pausieren (der Agent
 *   braucht z. B. noch eine zweite Live-Daten-Runde) - continueAgentLoop()
 *   ist deshalb eine ECHTE Schleife mit einer Obergrenze
 *   (MAX_LIVE_DATA_ROUNDS), analog zur serverseitigen Tool-Aufruf-Obergrenze
 *   in core/tracking/agent.py (_MAX_TOOL_CALLS_PER_TURN) - verhindert eine
 *   Endlosschleife client-seitig, statt sich blind auf eine einzelne Runde
 *   zu verlassen. Wird die Obergrenze erreicht, faellt die Schleife in den
 *   bestehenden, allgemeinen Fehlerpfad (siehe handleSendMessage()).
 *
 * SITZUNGSPERSISTENZ (FIX 2, ANGEPASST fuer den neuen Agenten-Ablauf):
 * sessionStorage speichert jetzt ZWEI getrennte Zustaende (siehe
 * storeSession()/loadStoredSession() unten) - messages (das native,
 * server-verwaltete Transkript, noetig, damit eine naechste Kundennachricht
 * nach einem Reload weiterhin den vollen bisherigen Kontext an
 * POST /agent/turn mitschickt) UND renderedTurns (ein rein client-seitiger
 * Cache der Form {rolle: "kunde"|"bot", text, empfehlungen?} - GENAU wie
 * die fruehere conversationHistory strukturiert, aber NICHT mehr an die
 * Kern-API geschickt, nur noch fuer das erneute Rendern von Bot-Nachrichten/
 * Produktkarten nach einem Reload gebraucht, siehe TEIL A unten). Getrennt
 * von messages, weil das native Transkript die tatsaechlich empfohlenen
 * Produkte NICHT direkt enthaelt (die stecken tief verschachtelt in
 * Tool-Result-Bloecken) - renderedTurns haelt stattdessen die bereits
 * angereicherten, fertig renderbaren empfehlungen-Eintraege je Bot-Antwort.
 *
 * TEIL A (aus einem frueheren Folgeauftrag, ANGEPASST an den neuen Ablauf) -
 * Produktkarten in der Sitzungspersistenz: appendBotMessage() speichert bei
 * einer Antwort mit Empfehlungen zusaetzlich die vollstaendigen,
 * angereicherten empfehlungen-Objekte im renderedTurns-Eintrag (Feld
 * empfehlungen, siehe oben) - die Restore-Logik ruft dafuer beim Laden
 * zusaetzlich renderProductCard() je gespeichertem Produkt auf UND befuellt
 * productContextBySku direkt daraus (vaterprodukt_id ist jetzt IMMER Teil
 * jedes empfehlungen-Eintrags, direkt vom Agenten geliefert, siehe
 * core/tracking/agent.py _build_empfehlungen_liste()) - "In den Warenkorb"
 * funktioniert dadurch unveraendert auch auf einer wiederhergestellten
 * Karte. Sehr alte, vor diesem Umbau gespeicherte Eintraege ohne
 * vaterprodukt_id werden trotzdem uebernommen (nicht uebersprungen) -
 * handleAddToCart() faengt das gezielt mit einem sichtbaren Hinweis ab
 * statt stillschweigend nichts zu tun.
 *
 * TEIL B (aus einem frueheren Folgeauftrag, unveraendertes Prinzip) -
 * Produktbild-Thumbnail: fetchProductsBySkus() liefert weiterhin
 * zusaetzlich image_url je Produkt (siehe frontend/chat-widget.php,
 * ki_berater_ajax_fetch_products_by_skus(), UNVERAENDERT wiederverwendet) -
 * rein client-seitiges Anzeige-Feld, geht NICHT an
 * POST /agent/continue-with-live-data (live_produktdaten kennt kein
 * Bild-Feld, core/tracking/agent.py braucht es nicht). continueAgentLoop()
 * reichert die vom Agenten gelieferten empfehlungen VOR dem Rendern/
 * Speichern um image_url aus productContextBySku an (siehe dort),
 * renderProductCard() zeigt sie als kleines Thumbnail, sofern vorhanden.
 *
 * PROAKTIVE BEGRUESSUNG MIT THEMENVORSCHLAEGEN (Folgeauftrag, siehe
 * admin/agent.py GET /agent/greeting + core/tracking/greeting.py): beim
 * ERSTEN Oeffnen des Panels, NACH Consent-Bestaetigung, BEVOR der Kunde
 * selbst etwas geschrieben hat - NICHT bei einem wiederhergestellten
 * Verlauf aus sessionStorage (dort ist ja bereits eine Konversation im
 * Gang). maybeShowGreeting() (siehe buildWidget() unten) ist die einzige
 * Einstiegsstelle, greetingRequested verhindert einen zweiten Aufruf
 * innerhalb derselben Sitzung (z. B. beim Auf-/Zuklappen des Panels).
 * shouldShowGreeting() prueft ausschliesslich renderedTurns.length === 0 -
 * die Begruessung selbst ist bewusst NICHT Teil von renderedTurns/
 * storeSession() (rein ephemeres UI-Element, kein echter Gespraechszug):
 * ein Reload OHNE dass der Kunde etwas geschrieben hat zeigt beim naechsten
 * Panel-Oeffnen deshalb einfach eine frische Begruessung erneut - das ist
 * weiterhin "vor dem ersten geschriebenen Wort" und damit konsistent zum
 * Auftrag, der NUR das Verhalten bei einem ECHTEN wiederhergestellten
 * Verlauf regelt. Drei Aufrufstellen fuer maybeShowGreeting() (siehe
 * buildWidget()): togglePanel() (Bubble-Klick MIT bereits vorhandener
 * Einwilligung), der consentAccept-Klick-Handler (Einwilligung wird JETZT
 * erst erteilt), und direkt nach der FIX-2-Sitzungswiederherstellung (Panel
 * war laut sessionStorage bereits offen UND Einwilligung liegt vor - deckt
 * einen automatischen Panel-Wiederaufbau beim Laden ab, der togglePanel()
 * nicht durchlaeuft).
 *
 * Vorschlags-Klick sendet die VOLLSTAENDIGE Frage sofort ab (wie eine
 * regulaer eingetippte Nachricht, siehe handleSendMessage()) - kein
 * Zwischenschritt, kein Einfuegen ins Eingabefeld. Die Vorschlags-Buttons
 * werden dabei sofort entfernt (wurden durch die echte Konversation
 * ersetzt).
 *
 * Ladezustand waehrend GET /agent/greeting: eigenes, kleineres/dezenteres
 * Spinner-Element (appendGreetingLoadingIndicator(), wiederverwendet
 * .kb-spinner/.kb-spinner-track/.kb-spinner-arc aus appendTypingIndicator()
 * oben, siehe chat-widget.css .kb-greeting-loading fuer die Groessen-/
 * Deckkraft-Anpassung) - KEIN Fehlertext bei einem fehlgeschlagenen Aufruf
 * (waere fuer eine reine Begruessung zu aufdringlich, siehe Auftrag): das
 * Ladeelement wird dann einfach entfernt, das Panel bleibt ohne Begruessung
 * normal nutzbar.
 *
 * KONFIGURIERBARER WIDGET-TITEL (Folgeauftrag, siehe
 * admin/tenant_registration.py chat_widget_titel + dtpm-ai-sale-assistant-woocommerce/admin/
 * settings-page.php): DEFAULT_WIDGET_TITEL ('Beratung starten', matcht
 * db/schema.sql-Default) gilt sofort beim ersten Rendern (Bubble-Label UND
 * Panel-Kopfbereich, siehe buildWidget() unten) - fetchTenantConfig()
 * (frueher fetchTenantEskalation(), hier verallgemeinert auf denselben
 * bereits vorhandenen GET /tenants/me-Ladepfad, siehe dortiger Aufrufer)
 * aktualisiert BEIDE Stellen nachtraeglich per updateWidgetTitle(), sobald
 * die tatsaechliche Tenant-Konfiguration eingetroffen ist - gleiches
 * "sofortiger Fallback, asynchrones Update" Prinzip wie beim
 * Eskalationslink oben. Das Bubble-Label (.kb-bubble-label, siehe
 * chat-widget.css) ist SOFORT beim Laden sichtbar (Auftrag: "nicht erst
 * nach Interaktion") und verschwindet, sobald das Panel geoeffnet wird
 * (togglePanel() UND der automatische Panel-Wiederaufbau aus einem
 * gespeicherten Sitzungszustand, siehe buildWidget()) - der Panel-
 * Kopfbereich zeigt ab dann denselben Text.
 *
 * EINGABEFELD ALS TEXTAREA (Folgeauftrag, TEIL C): .kb-input ist jetzt ein
 * <textarea> (3 sichtbare Zeilen, siehe chat-widget.css) statt eines
 * einzeiligen <input> - ein <form>-Submit loest bei einem <textarea>
 * (anders als bei <input type="text">) NICHT automatisch bei Enter aus,
 * deshalb ein eigener keydown-Handler direkt auf dem Feld: normales Enter
 * ruft inputRow.requestSubmit() auf (durchlaeuft denselben bestehenden
 * 'submit'-Listener wie ein Klick auf .kb-send, siehe weiter unten - EIN
 * Codepfad fuer "Nachricht abschicken", keine Duplizierung der Leer-Pruefung/
 * Deaktivierungslogik dort), Shift+Enter fuegt bewusst einen normalen
 * Zeilenumbruch ein (kein preventDefault() in diesem Fall) - sonst waere
 * ein mehrzeiliges Feld nicht sinnvoll nutzbar (Auftrag).
 *
 * KVP MECHANISMUS 2 "Kunden-Feedback im Chat-Widget" (Folgeauftrag, siehe
 * ARCHITECTURE.md "KVP - Kontinuierlicher Verbesserungsprozess" +
 * admin/agent.py POST /agent/feedback): nach JEDER abgeschlossenen
 * Empfehlungsrunde MIT mindestens einer Produktkarte (nicht bei einer
 * reinen Rueckfrage ohne Karten, siehe handleSendMessage()) erscheinen
 * zwei dezente 👍/👎-Symbole direkt unterhalb der letzten Karte
 * (renderFeedbackPrompt()). Ein Klick ersetzt sie SOFORT durch einen
 * Dank-Text (verhindert einen versehentlichen Doppel-Eintrag) und schickt
 * PARALLEL dazu POST /agent/feedback ab - ein fehlgeschlagener Versand
 * bleibt fuer den Kunden unsichtbar (kein Retry-UI, siehe Auftrag).
 * subcategory_ids DIESER Runde kommen NICHT aus einem eigenen Feld der
 * Agenten-Antwort (das gibt es nicht, siehe admin/agent.py
 * AgentTurnResponse) - collectSubcategoryIdsFromMessages() rekonstruiert
 * sie stattdessen aus den produkte_suchen-Tool-Aufrufen INNERHALB des
 * gerade neu angehaengten messages-Abschnitts (roundStartIndex in
 * handleSendMessage()), leeres Array falls keiner vorkam. BEWUSST NICHT
 * Teil der Sitzungspersistenz (renderedTurns/storeSession()) - nach einem
 * Reload duerfen die Symbole fuer eine wiederhergestellte alte Antwort
 * ruhig erneut erscheinen (siehe Auftrag), die Restore-Logik oben ruft
 * renderFeedbackPrompt() deshalb bewusst NICHT auf.
 */
( function () {
	'use strict';

	var config = ( typeof window !== 'undefined' && window.kiBeraterChatWidgetConfig ) || {};
	var adminEmail = config.adminEmail || '';
	var cssUrl = config.cssUrl || '';
	var apiUrl = config.apiUrl || 'https://api.dt-pm.eu';
	var tenantId = config.tenantId || '';
	// Folgeauftrag "Zugriffsschutz" TEIL A: X-Tenant-Secret-Header fuer
	// JEDEN Kern-API-Aufruf dieser Datei (siehe
	// admin/diagnosis_wizard.py verify_tenant_secret()) - liegt
	// server-seitig in der WordPress-Options-Tabelle (siehe
	// frontend/chat-widget.php), hier nur zur Laufzeit im Speicher.
	var apiSecret = config.apiSecret || '';
	var ajaxUrl = config.ajaxUrl || '';
	var fetchProductsBySkusAction = config.fetchProductsBySkusAction || 'ki_berater_fetch_products_by_skus';
	var fetchProductsBySkusNonce = config.fetchProductsBySkusNonce || '';
	// Folgeauftrag "Token-Reduktion Systemprompt" TEIL A - siehe
	// core/tracking/agent.py Modul-Docstring. Leeres Array auf jeder
	// Nicht-Produktseite (chat-widget.php ki_berater_produktseiten_kategorie_ids()).
	var productPageCategoryIds = config.productPageCategoryIds || [];

	// Auftrag "Sprachfallback fuer erste Antwort, lokalisierte Statustexte..."
	// (01.10.2026) - siehe frontend/chat-widget.php Docblock fuer die
	// Begruendung. Leerer String (nicht undefined) als Fallback: admin/agent.py
	// AgentTurnRequest.seiten_sprache ist optional, ein leerer String wird dort
	// wie "kein Wert mitgeschickt" behandelt (core/tracking/agent.py
	// _build_system_prompt()).
	var seitenSprache = config.seitenSprache || '';

	// Folgeauftrag "Umstellung auf Englisch als Quelltext-Sprache" TEIL B:
	// ALLE sichtbaren Text-Literale kommen jetzt aus frontend/chat-widget.php
	// (dort __()-gewrappt, siehe dortiger Docblock) statt hier hartcodiert zu
	// stehen - JS selbst kann WordPress-Uebersetzungsfunktionen nicht direkt
	// nutzen. Die hier hinterlegten Werte sind reine Notfall-Fallbacks
	// (Englisch, gleicher Wortlaut wie die PHP-Defaults), falls
	// kiBeraterChatWidgetConfig.strings ausnahmsweise leer/unvollstaendig
	// ankommt - im Normalbetrieb liefert PHP immer alle Felder.
	var strings = config.strings || {};
	var STR_AGENT_REQUEST_FAILED = strings.agentRequestFailed || 'Advisor request failed (HTTP ';
	var STR_STREAM_ENDED_WITHOUT_FINISH =
		strings.streamEndedWithoutFinish || 'The response stream ended without a completion event.';
	var STR_FEEDBACK_SEND_FAILED = strings.feedbackSendFailed || 'Feedback could not be sent (HTTP ';
	var STR_FEEDBACK_CONTEXT_SEND_FAILED =
		strings.feedbackContextSendFailed || 'Feedback context could not be sent (HTTP ';
	var STR_TENANT_CONFIG_LOAD_FAILED =
		strings.tenantConfigLoadFailed || 'Tenant configuration could not be loaded (HTTP ';
	var STR_GREETING_LOAD_FAILED = strings.greetingLoadFailed || 'Greeting could not be loaded (HTTP ';
	// Folgeauftrag "Systematische Pruefung auf verbliebene deutsche
	// Textreste": GET /agent/greeting liefert begruessung jetzt bewusst leer
	// (admin/agent.py _FIXED_GREETING) - dieser WordPress-uebersetzte Text
	// ist der tatsaechliche Begruessungssatz.
	var STR_DEFAULT_GREETING = strings.defaultGreeting || "Nice that you're here! How can I help you today?";
	var STR_PRODUCT_FETCH_FAILED = strings.productFetchFailed || 'Product lookup failed (HTTP ';
	var STR_PRODUCT_FETCH_FAILED_GENERIC = strings.productFetchFailedGeneric || 'Product lookup failed.';
	var STR_ADD_TO_CART_FAILED = strings.addToCartFailed || 'Adding to cart failed (HTTP ';
	var STR_ADD_TO_CART_FAILED_GENERIC = strings.addToCartFailedGeneric || 'Adding to cart failed.';
	var STR_BUBBLE_OPEN_LABEL = strings.bubbleOpenLabel || 'Open consultation';
	var STR_CLOSE_LABEL = strings.closeLabel || 'Close';
	var STR_CONSENT_INTRO =
		strings.consentIntro || 'Your messages are sent to an AI service to generate a reply. ';
	var STR_PRIVACY_POLICY_LINK_TEXT = strings.privacyPolicyLinkText || 'Privacy Policy';
	var STR_CONSENT_FEEDBACK_HINT =
		strings.consentFeedbackHint ||
		'If you rate a recommendation as not helpful, an anonymized summary of your request may be stored for improvement.';
	var STR_CONSENT_ACCEPT = strings.consentAccept || 'Got it';
	var STR_INPUT_PLACEHOLDER = strings.inputPlaceholder || 'Your message...';
	var STR_SEND_BUTTON = strings.sendButton || 'Send';
	var STR_ESCALATION_EMAIL_LINK_TEXT = strings.escalationEmailLinkText || 'Contact us by email';
	var STR_ESCALATION_URL_LINK_TEXT = strings.escalationUrlLinkText || 'More help';
	var STR_YOU_PREFIX = strings.youPrefix || 'You: ';
	var STR_GREETING_LOADING_LABEL = strings.greetingLoadingLabel || 'Loading greeting';
	var STR_ANSWER_LOADING_LABEL = strings.answerLoadingLabel || 'Loading response';
	var STR_PLEASE_RELOAD_PAGE = strings.pleaseReloadPage || 'Please reload the page';
	var STR_ADDING_TO_CART = strings.addingToCart || 'Adding...';
	var STR_ADDED_TO_CART = strings.addedToCart || 'Added ✓';
	var STR_ADD_TO_CART_ERROR_RETRY = strings.addToCartErrorRetry || 'Error - try again';
	var STR_VIEW_PRODUCT_DETAILS = strings.viewProductDetails || 'View product details';
	var STR_ADD_TO_CART_BUTTON = strings.addToCartButton || 'Add to cart';
	var STR_THUMBS_UP_LABEL = strings.thumbsUpLabel || 'Helpful';
	var STR_THUMBS_DOWN_LABEL = strings.thumbsDownLabel || 'Not helpful';
	var STR_FEEDBACK_THANKS = strings.feedbackThanks || 'Thanks for your feedback!';
	var STR_TOO_MANY_LIVE_DATA_REQUESTS =
		strings.tooManyLiveDataRequests || 'Too many consecutive live-data requests.';
	var STR_GENERIC_ERROR_RETRY = strings.genericErrorRetry || 'Something went wrong - please try again.';

	var CONSENT_STORAGE_KEY = 'ki_berater_consent_given';

	// Folgeauftrag "Konfigurierbarer Widget-Titel" - siehe Modul-Docstring.
	// Matcht db/schema.sql (tenants.chat_widget_titel NOT NULL DEFAULT
	// 'Beratung starten') UND admin/tenant_registration.py
	// (TenantMeResponse.chat_widget_titel-Default) - gilt sofort beim ersten
	// Rendern, bevor fetchTenantConfig() eintrifft.
	var DEFAULT_WIDGET_TITEL = 'Beratung starten';

	// FIX 2 (4. Folgeauftrag, ANGEPASST siehe Modul-Docstring
	// "SITZUNGSPERSISTENZ"): sessionStorage statt gar keiner Persistenz -
	// SITZUNGSGEBUNDEN (ueberlebt einen Reload/neuen Tab derselben Sitzung,
	// aber NICHT das Schliessen des Browsers, anders als die dauerhafte
	// Einwilligung oben in localStorage) haelt messages + renderedTurns +
	// ob das Panel gerade geoeffnet war, siehe loadStoredSession()/
	// storeSession() in buildWidget() unten.
	var SESSION_STORAGE_KEY = 'ki_berater_session_state';

	// AUFTRAG 3 (Folgeauftrag "Sitzungs-Reset nach Inaktivitaet"): der Agent
	// ist serverseitig komplett zustandslos (core/tracking/agent.py
	// run_agent_turn() bekommt bei JEDEM Aufruf den vollstaendigen
	// bisherigen Verlauf vom Client mitgeschickt und liefert result.messages
	// als naechsten Zustand zurueck, siehe Modul-Docstring
	// "GRUNDLEGENDER ZUSTANDS-WECHSEL") - ein Sitzungs-Reset ist deshalb eine
	// REINE Client-Aufgabe: loadStoredSession() verwirft unten den
	// gespeicherten Zustand, falls lastActivityAt (siehe storeSession())
	// laenger als dieser Wert zurueckliegt - benannte Konstante statt Magic
	// Number, damit der Schwellwert an EINER Stelle nachvollziehbar bleibt.
	var INACTIVITY_RESET_MINUTES = 30;
	var INACTIVITY_RESET_MS = INACTIVITY_RESET_MINUTES * 60 * 1000;

	// Natives Anthropic-Nachrichtenformat (siehe Modul-Docstring,
	// "GRUNDLEGENDER ZUSTANDS-WECHSEL") - {role: "user"|"assistant",
	// content: ...}, aeltere zuerst. Wird bei JEDEM Aufruf von
	// POST /agent/turn bzw. POST /agent/continue-with-live-data
	// mitgeschickt UND danach IMMER durch result.messages aus der Antwort
	// ersetzt (der Server baut diesen Zustand, das Frontend uebernimmt ihn
	// nur noch).
	var messages = [];

	// Rein client-seitiger Render-/Persistenz-Cache (siehe Modul-Docstring,
	// "SITZUNGSPERSISTENZ") - {rolle: "kunde"|"bot", text, empfehlungen?},
	// aeltere zuerst. Wird NICHT an die Kern-API geschickt (anders als die
	// fruehere conversationHistory) - dient ausschliesslich dem erneuten
	// Rendern von Nachrichten/Produktkarten nach einem Reload.
	var renderedTurns = [];

	// sku -> zuletzt von ki_berater_ajax_fetch_products_by_skus() geladenes
	// Produkt (inkl. vaterprodukt_id/image_url) - continueAgentLoop()
	// braucht das fuer die image_url-Anreicherung (TEIL B), handleAddToCart()
	// fuer die numerische WooCommerce-ID.
	var productContextBySku = {};

	// Siehe Modul-Docstring, "benoetigt_live_daten" - Obergrenze fuer
	// aufeinanderfolgende POST /agent/continue-with-live-data-Runden
	// innerhalb EINER Kundennachricht, analog zu
	// core/tracking/agent.py _MAX_TOOL_CALLS_PER_TURN serverseitig.
	var MAX_LIVE_DATA_ROUNDS = 5;

	function hasStoredConsent() {
		try {
			return window.localStorage.getItem( CONSENT_STORAGE_KEY ) === 'true';
		} catch ( error ) {
			// localStorage kann z. B. im Privacy-Modus einiger Browser einen
			// Zugriffsfehler werfen - dann gilt konservativ "keine
			// Einwilligung", der Hinweis erscheint dann einfach bei jedem
			// Besuch erneut, statt den Endkunden mit einem JS-Fehler zu
			// blockieren.
			return false;
		}
	}

	function storeConsent() {
		try {
			window.localStorage.setItem( CONSENT_STORAGE_KEY, 'true' );
		} catch ( error ) {
			// Speichern fehlgeschlagen (z. B. Privacy-Modus/voller Storage) -
			// die Einwilligung gilt trotzdem fuer die aktuelle Sitzung, wird
			// nur nicht dauerhaft gemerkt. Kein harter Fehler fuer den
			// Endkunden.
		}
	}

	/**
	 * FIX 2 (siehe Modul-Docstring oben): liest den gespeicherten
	 * Sitzungszustand ({messages: [...], renderedTurns: [...], panelOpen:
	 * bool, lastActivityAt: number}) aus sessionStorage - null, falls keiner
	 * vorhanden/lesbar/gueltig ist (z. B. Privacy-Modus, kaputtes JSON nach
	 * einem frueheren Formatwechsel, oder noch das ALTE conversationHistory-
	 * Format vor diesem Umbau) - der Chat startet dann konservativ leer,
	 * statt mit einem JS-Fehler zu blockieren, gleiches Prinzip wie
	 * hasStoredConsent() oben.
	 *
	 * AUFTRAG 3 (siehe Modul-Docstring, "Sitzungs-Reset nach Inaktivitaet"):
	 * liegt lastActivityAt (siehe storeSession()) laenger als
	 * INACTIVITY_RESET_MS zurueck, wird der GESAMTE gespeicherte Zustand
	 * verworfen (gleich behandelt wie "kein gueltiger Zustand vorhanden") -
	 * der Kunde startet dann wie bei einem neuen Besuch. Fehlt
	 * lastActivityAt komplett (aelterer, vor diesem Auftrag gespeicherter
	 * Zustand), gilt das ebenfalls als abgelaufen (konservativ, gleiches
	 * "im Zweifel verwerfen"-Prinzip wie bei den obigen Format-Pruefungen) -
	 * NICHT als "nie inaktiv". Die separate Einwilligung
	 * (CONSENT_STORAGE_KEY, siehe oben) liegt in localStorage, NICHT in
	 * sessionStorage, und bleibt von diesem kompletten Verwerfen bewusst
	 * unberuehrt - sie wird hier an keiner Stelle gelesen/geloescht.
	 */
	function loadStoredSession() {
		try {
			var raw = window.sessionStorage.getItem( SESSION_STORAGE_KEY );
			if ( ! raw ) {
				return null;
			}
			var parsed = JSON.parse( raw );
			if ( ! parsed || ! Array.isArray( parsed.messages ) || ! Array.isArray( parsed.renderedTurns ) ) {
				return null;
			}

			var elapsedSinceLastActivityMs = Date.now() - parsed.lastActivityAt;
			if ( typeof parsed.lastActivityAt !== 'number' || elapsedSinceLastActivityMs > INACTIVITY_RESET_MS ) {
				window.sessionStorage.removeItem( SESSION_STORAGE_KEY );
				return null;
			}

			return parsed;
		} catch ( error ) {
			return null;
		}
	}

	/**
	 * Folgeauftrag "Server-Sent Events statt fertiger JSON-Antwort": liest
	 * einen fetch()-Response-Body als SSE-Strom (admin/agent.py
	 * StreamingResponse, "data: {...}\n\n" je Zeile) - BEWUSST NICHT
	 * EventSource: EventSource kann weder eine POST-Anfrage mit JSON-Body
	 * schicken noch eigene Header setzen (wir brauchen
	 * 'X-Tenant-Secret' fuer die Authentifizierung,
	 * siehe apiUrl/alle uebrigen fetch()-Aufrufe hier in dieser Datei) -
	 * manuelles Lesen von response.body ueber die Streams-API ist damit die
	 * einzig zuverlaessige Option, kein Kompromiss.
	 *
	 * Zerlegt den ankommenden Byte-Strom an "\n\n" (SSE-Ereignisgrenze),
	 * parsed jede vollstaendige "data: {...}"-Zeile als JSON und ruft
	 * onEvent() damit auf - EIN unvollstaendiger Rest bleibt im Puffer
	 * (buffer), bis der naechste Chunk ihn vervollstaendigt (TCP/HTTP
	 * liefert Chunks unabhaengig von SSE-Ereignisgrenzen, ein einzelnes
	 * Ereignis kann ueber mehrere Chunks verteilt ankommen).
	 */
	function readSseStream( response, onEvent ) {
		var reader = response.body.getReader();
		var decoder = new TextDecoder( 'utf-8' );
		var buffer = '';

		function pump() {
			return reader.read().then( function ( result ) {
				if ( result.done ) {
					return;
				}
				buffer += decoder.decode( result.value, { stream: true } );

				var parts = buffer.split( '\n\n' );
				buffer = parts.pop(); // moeglicherweise unvollstaendiger Rest - siehe Docblock oben

				parts.forEach( function ( part ) {
					var line = part.trim();
					if ( line.indexOf( 'data: ' ) !== 0 ) {
						return;
					}
					var event = JSON.parse( line.slice( 6 ) );
					onEvent( event );
				} );

				return pump();
			} );
		}

		return pump();
	}

	/**
	 * Gemeinsame Grundlage fuer callAgentTurn()/callAgentContinueWithLiveData()
	 * unten - POSTet body an url, liest die StreamingResponse per
	 * readSseStream() (siehe dort), ruft onEvent() fuer JEDES Ereignis auf
	 * (status/text_chunk/pause/fertig - siehe core/tracking/agent.py
	 * run_agent_turn_stream()) UND liefert als Promise-Ergebnis das "data"-
	 * Feld des LETZTEN Ereignisses (immer "pause" oder "fertig", die
	 * Kernschleife endet strukturell nur darueber) - GENAU das bisherige
	 * response.json()-Ergebnis, damit continueAgentLoop()/handleSendMessage()
	 * unveraendert damit weiterarbeiten koennen.
	 */
	function streamAgentEndpoint( url, body, onEvent ) {
		return fetch( url, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( body ),
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_AGENT_REQUEST_FAILED + response.status + ').' );
			}

			var finalResultData = null;
			return readSseStream( response, function ( event ) {
				onEvent( event );
				if ( event.event === 'fertig' || event.event === 'pause' ) {
					finalResultData = event.data;
				}
			} ).then( function () {
				if ( ! finalResultData ) {
					throw new Error( STR_STREAM_ENDED_WITHOUT_FINISH );
				}
				return finalResultData;
			} );
		} );
	}

	/**
	 * POST /agent/turn (admin/agent.py, core/tracking/agent.py
	 * run_agent_turn_stream()) - startet/setzt eine Agenten-Runde fort.
	 * Schickt tenant_id + messages (verfuegbare_subcategories bewusst
	 * weggelassen - wird serverseitig aus tenant_id geladen, siehe
	 * admin/agent.py Modul-Docstring, "einfacherer Vertrag") PLUS
	 * produktseiten_external_category_ids (Folgeauftrag "Token-Reduktion
	 * Systemprompt" TEIL A) - leeres Array auf jeder Nicht-Produktseite,
	 * admin/agent.py behandelt das identisch zum bisherigen Verhalten
	 * (voller Subkategorien-Katalog). PLUS seiten_sprache (Auftrag
	 * "Sprachfallback fuer erste Antwort...", siehe oben). onEvent wird
	 * fuer JEDES Zwischenereignis aufgerufen (siehe handleSendMessage()),
	 * das Promise-Ergebnis bleibt {status, antwort_text, empfehlungen,
	 * skus, messages} - siehe Modul-Docstring fuer die Bedeutung von
	 * status.
	 */
	function callAgentTurn( currentMessages, onEvent ) {
		return streamAgentEndpoint(
			apiUrl + '/agent/turn',
			{
				tenant_id: tenantId,
				messages: currentMessages,
				produktseiten_external_category_ids: productPageCategoryIds,
				seiten_sprache: seitenSprache,
			},
			onEvent
		);
	}

	/**
	 * POST /agent/continue-with-live-data (admin/agent.py) - setzt eine
	 * durch preise_und_verfuegbarkeit_abrufen pausierte Runde mit echten,
	 * gerade per fetchProductsBySkus() geladenen Produktdaten fort. Gleiches
	 * Rueckgabeformat wie callAgentTurn() oben - kann laut Backend-Vertrag
	 * erneut mit status "benoetigt_live_daten" antworten, siehe
	 * continueAgentLoop(). produktseiten_external_category_ids (Folgeauftrag
	 * "Token-Reduktion Systemprompt" TEIL A) wird HIER erneut mitgeschickt
	 * (derselbe Wert wie beim vorausgegangenen callAgentTurn()), damit die
	 * Subkategorien-Einschraenkung ueber die gesamte Runde hinweg konsistent
	 * bleibt.
	 */
	function callAgentContinueWithLiveData( currentMessages, liveProduktdaten, onEvent ) {
		return streamAgentEndpoint(
			apiUrl + '/agent/continue-with-live-data',
			{
				tenant_id: tenantId,
				messages: currentMessages,
				live_produktdaten: liveProduktdaten,
				produktseiten_external_category_ids: productPageCategoryIds,
				seiten_sprache: seitenSprache,
			},
			onEvent
		);
	}

	/**
	 * POST /agent/feedback (admin/agent.py, KVP Mechanismus 2 - siehe
	 * Modul-Docstring) - EIN Ja/Nein-Signal fuer die Empfehlungsrunde, die
	 * gerade die uebergebenen subcategoryIds durchsucht hat. Direkter
	 * Aufruf gegen die Kern-API (wie callAgentTurn() oben), KEIN WP-AJAX-
	 * Umweg - der Endpunkt braucht kein WooCommerce-Wissen.
	 */
	function sendAgentFeedback( subcategoryIds, hilfreich ) {
		return fetch( apiUrl + '/agent/feedback', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( {
				tenant_id: tenantId,
				subcategory_ids: subcategoryIds,
				hilfreich: hilfreich,
			} ),
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_FEEDBACK_SEND_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * Folgeauftrag "Tieferer, anonymisierter Feedback-Kontext" (AUFTRAG 2c):
	 * POST /agent/feedback/kontext (admin/agent.py) - wird von
	 * handleFeedbackClick() unten NUR bei negativer Bewertung (👎)
	 * ZUSAETZLICH zu sendAgentFeedback() aufgerufen, NIE bei 👍. Der
	 * Endpunkt startet die eigentliche Anonymisierung als Hintergrund-Task
	 * und antwortet sofort - dieser fetch() wartet zwar auf die (schnelle)
	 * HTTP-Antwort, NICHT aber auf die Anonymisierung selbst, der Kunde
	 * merkt davon nichts. gezeigteProdukte ist bereits VOR diesem Aufruf auf
	 * NUR {name, kurzbegruendung} reduziert (siehe renderFeedbackPrompt()
	 * unten) - KEINE SKUs/Preise, siehe Auftrag.
	 */
	function sendAgentFeedbackKontext( subcategoryIds, anfrage, gezeigteProdukte ) {
		return fetch( apiUrl + '/agent/feedback/kontext', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( {
				tenant_id: tenantId,
				subcategory_ids: subcategoryIds,
				anfrage: anfrage,
				gezeigte_produkte: gezeigteProdukte,
			} ),
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_FEEDBACK_CONTEXT_SEND_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * GET /tenants/me (admin/tenant_registration.py) - TEIL B (Folgeauftrag
	 * "Konfigurierbares Eskalationsziel mit ehrlicherem Linktext"): liefert
	 * u. a. eskalation_typ/eskalation_ziel fuer den Eskalationslink im
	 * Footer (siehe buildWidget() unten, updateEscalationLink()). Direkter
	 * Aufruf gegen die Kern-API mit apiUrl+tenantId (gleiches Muster wie
	 * sendAgentFeedback() oben) - bewusst NICHT serverseitig in
	 * chat-widget.php geladen, um KEINE zusaetzliche synchrone Kern-API-
	 * Anfrage auf JEDEN Shop-Seitenaufruf zu legen (der Eskalationslink hat
	 * bis zur Antwort einfach den bisherigen mailto-Fallback, siehe dort -
	 * kein sichtbares Warten/Blockieren fuer den Kunden).
	 *
	 * Folgeauftrag "Konfigurierbarer Widget-Titel": urspruenglich
	 * fetchTenantEskalation() genannt, hier verallgemeinert (liefert
	 * inzwischen zusaetzlich chat_widget_titel, siehe updateWidgetTitel()
	 * unten) - EIN GET /tenants/me-Aufruf fuer beide Tenant-Einstellungen,
	 * kein zweiter Request noetig.
	 */
	function fetchTenantConfig() {
		return fetch( apiUrl + '/tenants/me?tenant_id=' + encodeURIComponent( tenantId ), {
			headers: { 'X-Tenant-Secret': apiSecret },
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_TENANT_CONFIG_LOAD_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * GET /agent/greeting (admin/agent.py, core/tracking/greeting.py) - siehe
	 * Modul-Docstring "PROAKTIVE BEGRUESSUNG MIT THEMENVORSCHLAEGEN". Direkter
	 * Aufruf gegen die Kern-API (gleiches Muster wie fetchTenantConfig()
	 * oben) - KEIN WP-AJAX-Umweg, der Endpunkt braucht kein WooCommerce-Wissen.
	 */
	function fetchGreeting() {
		return fetch( apiUrl + '/agent/greeting?tenant_id=' + encodeURIComponent( tenantId ), {
			headers: { 'X-Tenant-Secret': apiSecret },
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_GREETING_LOAD_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	/**
	 * Rekonstruiert die subcategory_ids EINER Empfehlungsrunde aus dem neu
	 * angehaengten Abschnitt des nativen messages-Transkripts (siehe
	 * Modul-Docstring, KVP MECHANISMUS 2) - durchsucht NUR assistant-
	 * Nachrichten nach tool_use-Bloecken mit name "produkte_suchen" und
	 * sammelt deren input.subcategory_ids, dedupliziert. Leeres Array, wenn
	 * die Runde keine Subkategorie durchsucht hat (z. B. bei einer
	 * theoretisch moeglichen reinen Rueckfrage OHNE vorherigen Suchaufruf -
	 * in der Praxis selten, da der Agent laut Systemprompt parallel zu
	 * jeder Rueckfrage schon sucht, aber hier nicht vorausgesetzt).
	 */
	function collectSubcategoryIdsFromMessages( messagesSlice ) {
		var ids = [];
		var seen = {};

		messagesSlice.forEach( function ( message ) {
			if ( message.role !== 'assistant' || ! Array.isArray( message.content ) ) {
				return;
			}
			message.content.forEach( function ( block ) {
				if ( block.type !== 'tool_use' || block.name !== 'produkte_suchen' ) {
					return;
				}
				var subcategoryIds = ( block.input && block.input.subcategory_ids ) || [];
				subcategoryIds.forEach( function ( id ) {
					if ( ! seen[ id ] ) {
						seen[ id ] = true;
						ids.push( id );
					}
				} );
			} );
		} );

		return ids;
	}

	/**
	 * WP-AJAX ki_berater_ajax_fetch_products_by_skus() (siehe
	 * frontend/chat-widget.php) - aktuelle Name/Preis/Lagerstatus/Attribute
	 * fuer die vom Agenten angefragten SKUs (result.skus bei status
	 * "benoetigt_live_daten"). UNVERAENDERT aus dem bisherigen Ablauf
	 * uebernommen (siehe Modul-Docstring). Nicht (mehr) verfuegbare SKUs
	 * fehlen in der Antwort einfach (siehe PHP-Handler) - kein Fehler hier.
	 */
	function fetchProductsBySkus( skus ) {
		var params = new URLSearchParams();
		params.set( 'action', fetchProductsBySkusAction );
		params.set( 'nonce', fetchProductsBySkusNonce );
		skus.forEach( function ( sku ) {
			params.append( 'skus[]', sku );
		} );

		return fetch( ajaxUrl + '?' + params.toString() )
			.then( function ( response ) {
				if ( ! response.ok ) {
					throw new Error( STR_PRODUCT_FETCH_FAILED + response.status + ').' );
				}
				return response.json();
			} )
			.then( function ( body ) {
				if ( ! body.success ) {
					throw new Error( ( body.data && body.data.message ) || STR_PRODUCT_FETCH_FAILED_GENERIC );
				}
				return body.data.products;
			} );
	}

	/**
	 * Baut aus den von fetchProductsBySkus() gelieferten Produkten das von
	 * POST /agent/continue-with-live-data erwartete live_produktdaten-Format
	 * (admin/agent.py ShopProductIn: sku/vaterprodukt_id/name/attributes/
	 * price) - image_url (TEIL B, rein client-seitig) bewusst NICHT
	 * mitgeschickt, die Kern-API kennt kein Bild-Feld.
	 */
	function buildLiveProduktdaten( products ) {
		return products.map( function ( product ) {
			return {
				sku: product.sku,
				vaterprodukt_id: product.vaterprodukt_id,
				name: product.name,
				attributes: product.attributes || {},
				price: product.price,
			};
		} );
	}

	/**
	 * Loest WooCommerce's eigenen AJAX-Mechanismus aus (ARCHITECTURE.md
	 * Abschnitt 4.8, Punkt 3) - keine eigene Warenkorb-Logik. product_id
	 * kommt aus productContextBySku (vaterprodukt_id, siehe
	 * fetchProductsBySkus() oben) - WooCommerce braucht die numerische ID,
	 * nicht die SKU.
	 */
	/**
	 * Folgeauftrag "Warenkorb-Fix fuer bereits aufgeloeste Varianten"
	 * (TEIL A): variationId zusaetzlich zu productId - OHNE das schlaegt
	 * WooCommerce's eigener wc-ajax=add_to_cart-Handler bei JEDEM
	 * Variationsprodukt fehl (er braucht die konkrete Variations-ID, die
	 * Eltern-ID allein reicht nicht, um zu wissen, WELCHE Auspraegung in
	 * den Warenkorb soll). variationId optional/undefined fuer ein
	 * einfaches (Nicht-Variations-)Produkt - dann wird das Feld gar nicht
	 * erst mitgeschickt, unveraendertes Verhalten wie bisher.
	 */
	function addToCart( productId, variationId ) {
		var body = new URLSearchParams();
		body.set( 'product_id', productId );
		body.set( 'quantity', '1' );
		if ( variationId ) {
			body.set( 'variation_id', variationId );
		}

		return fetch( '/?wc-ajax=add_to_cart', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded',
			},
			body: body.toString(),
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_ADD_TO_CART_FAILED + response.status + ').' );
			}
			return response.json();
		} ).then( function ( result ) {
			if ( result && result.error ) {
				throw new Error( STR_ADD_TO_CART_FAILED_GENERIC );
			}
			return result;
		} );
	}

	/**
	 * Liest die drei Design-Werte vom Host-Theme (siehe Modul-Docstring) -
	 * mit Fallbacks, falls der Referenz-Button fehlt (z. B. auf einer
	 * Nicht-Produktseite ohne "In den Warenkorb"-Button im DOM).
	 */
	function readThemeDesignValues() {
		var FALLBACK_PRIMARY = '#2c3e50';
		var FALLBACK_RADIUS = '8px';

		var primaryColor = FALLBACK_PRIMARY;
		var borderRadius = FALLBACK_RADIUS;

		var referenceButton = document.querySelector( '.single_add_to_cart_button' );
		if ( referenceButton ) {
			var buttonStyle = window.getComputedStyle( referenceButton );
			if (
				buttonStyle.backgroundColor &&
				buttonStyle.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
				buttonStyle.backgroundColor !== 'transparent'
			) {
				primaryColor = buttonStyle.backgroundColor;
			}
			if ( buttonStyle.borderRadius ) {
				borderRadius = buttonStyle.borderRadius;
			}
		}

		var bodyStyle = window.getComputedStyle( document.body );
		var fontFamily = bodyStyle.fontFamily || 'sans-serif';

		return { primaryColor: primaryColor, borderRadius: borderRadius, fontFamily: fontFamily };
	}

	/**
	 * FIX 1 (Folgeauftrag, Markdown korrekt rendern): escaped die fuenf
	 * HTML-relevanten Zeichen - XSS-Schutz, siehe markdownToHtml() unten.
	 * MUSS auf dem KOMPLETTEN Originaltext laufen, BEVOR irgendeine
	 * Markdown-Umwandlung stattfindet (sonst koennte roher HTML-Text aus
	 * dem Modell-Output selbst als Markup interpretiert werden).
	 */
	function escapeHtml( text ) {
		return String( text )
			.replace( /&/g, '&amp;' )
			.replace( /</g, '&lt;' )
			.replace( />/g, '&gt;' )
			.replace( /"/g, '&quot;' )
			.replace( /'/g, '&#39;' );
	}

	/**
	 * Wandelt **fett** in <strong> - laeuft NUR auf bereits ueber
	 * escapeHtml() escapten Textabschnitten (siehe markdownToHtml()), das
	 * <strong>/</strong>, das hier erzeugt wird, ist deshalb sicher (keine
	 * rohen Nutzer-/Modelldaten im erzeugten Markup selbst, nur im bereits
	 * escapten Inhalt dazwischen).
	 */
	function renderInlineMarkdown( escapedText ) {
		return escapedText.replace( /\*\*([^*]+?)\*\*/g, '<strong>$1</strong>' );
	}

	/**
	 * FIX 1 (wichtigster Punkt des Folgeauftrags, siehe Modul-Docstring):
	 * winzige, SELBST GESCHRIEBENE Markdown-zu-HTML-Umwandlung fuer
	 * Bot-Text (kein Build-Prozess/keine externe Bibliothek - Projekt-
	 * Konvention, siehe Modul-Docstring oben) - unterstuetzt bewusst NUR
	 * eine sichere, begrenzte Teilmenge: **fett** -> <strong>, Zeilen
	 * beginnend mit "- " -> <ul><li>-Listen, durch eine oder mehrere
	 * Leerzeilen getrennte Abschnitte -> <p>. escapeHtml() laeuft auf dem
	 * KOMPLETTEN Originaltext ZUERST (siehe dort) - der Agent-Text ist
	 * letztlich Modell-Output, kein vertrauenswuerdiges HTML. Erzeugt
	 * ausschliesslich <p>/<ul>/<li>/<strong> selbst - kein roher
	 * Originaltext landet je ungeschuetzt im resultierenden HTML-String.
	 */
	function markdownToHtml( text ) {
		var escaped = escapeHtml( text == null ? '' : String( text ) );
		var lines = escaped.split( '\n' );

		var htmlParts = [];
		var paragraphLines = [];
		var listItems = [];

		function flushParagraph() {
			if ( paragraphLines.length ) {
				htmlParts.push( '<p>' + renderInlineMarkdown( paragraphLines.join( ' ' ) ) + '</p>' );
				paragraphLines = [];
			}
		}

		function flushList() {
			if ( listItems.length ) {
				htmlParts.push(
					'<ul>' +
						listItems
							.map( function ( item ) {
								return '<li>' + renderInlineMarkdown( item ) + '</li>';
							} )
							.join( '' ) +
						'</ul>'
				);
				listItems = [];
			}
		}

		lines.forEach( function ( line ) {
			var trimmed = line.trim();
			if ( ! trimmed ) {
				flushParagraph();
				flushList();
				return;
			}
			if ( trimmed.slice( 0, 2 ) === '- ' ) {
				flushParagraph();
				listItems.push( trimmed.slice( 2 ) );
				return;
			}
			flushList();
			paragraphLines.push( trimmed );
		} );
		flushParagraph();
		flushList();

		return htmlParts.join( '' );
	}

	/**
	 * Baut das eigentliche Chat-Markup INNERHALB des Shadow-Root per
	 * document.createElement() (kein Template-String-HTML, gleicher Stil
	 * wie admin/js/causal-chain.js).
	 */
	function buildWidget( shadow ) {
		var wrapper = document.createElement( 'div' );
		wrapper.className = 'kb-widget';

		// Folgeauftrag "Konfigurierbarer Widget-Titel" (TEIL B, siehe
		// Modul-Docstring): Bubble + Titel-Label gemeinsam in einem
		// fixierten Flex-Container (siehe chat-widget.css .kb-bubble-row) -
		// das Label steht per DOM-Reihenfolge links von der runden Bubble,
		// keine manuelle Positions-/Breitenberechnung noetig.
		var bubbleRow = document.createElement( 'div' );
		bubbleRow.className = 'kb-bubble-row';

		var bubbleLabel = document.createElement( 'span' );
		bubbleLabel.className = 'kb-bubble-label';
		bubbleLabel.textContent = DEFAULT_WIDGET_TITEL;

		var bubble = document.createElement( 'button' );
		bubble.type = 'button';
		bubble.className = 'kb-bubble';
		bubble.setAttribute( 'aria-label', STR_BUBBLE_OPEN_LABEL );
		bubble.setAttribute( 'aria-expanded', 'false' );
		bubble.innerHTML =
			'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v12H8l-4 4V4z"/></svg>';

		bubbleRow.appendChild( bubbleLabel );
		bubbleRow.appendChild( bubble );

		var panel = document.createElement( 'div' );
		panel.className = 'kb-panel';
		panel.hidden = true;

		var header = document.createElement( 'div' );
		header.className = 'kb-panel-header';

		var title = document.createElement( 'span' );
		title.className = 'kb-panel-title';
		// Folgeauftrag "Konfigurierbarer Widget-Titel" (TEIL B): derselbe
		// Text wie das Bubble-Label (bubbleLabel oben) - beide werden
		// gemeinsam per updateWidgetTitle() aktualisiert, sobald
		// fetchTenantConfig() eintrifft (siehe weiter unten).
		title.textContent = DEFAULT_WIDGET_TITEL;

		var closeButton = document.createElement( 'button' );
		closeButton.type = 'button';
		closeButton.className = 'kb-panel-close';
		closeButton.setAttribute( 'aria-label', STR_CLOSE_LABEL );
		closeButton.textContent = '×';

		header.appendChild( title );
		header.appendChild( closeButton );

		// Einwilligungshinweis (siehe Modul-Docstring, 4.9 Punkt 2) - steht
		// VOR dem eigentlichen Chat (Nachrichtenverlauf/Eingabe bleiben zwar
		// im DOM, aber deaktiviert, siehe weiter unten).
		var consent = document.createElement( 'div' );
		consent.className = 'kb-consent';

		var consentText = document.createElement( 'p' );
		consentText.appendChild( document.createTextNode( STR_CONSENT_INTRO ) );
		var consentLink = document.createElement( 'a' );
		consentLink.href = '/datenschutzerklaerung/';
		consentLink.target = '_blank';
		consentLink.rel = 'noopener noreferrer';
		consentLink.textContent = STR_PRIVACY_POLICY_LINK_TEXT;
		consentText.appendChild( consentLink );

		// AUFTRAG 2e (Folgeauftrag "Tieferer, anonymisierter Feedback-
		// Kontext"): eigener, zusaetzlicher Hinweis-Absatz - eine negative
		// Bewertung (👎, siehe renderFeedbackPrompt()/sendAgentFeedbackKontext()
		// oben) kann eine ANONYMISIERTE Zusammenfassung der Anfrage speichern
		// (core/tracking/feedback_context.py, agent_feedback_kontext) - der
		// Kunde soll das VORAB wissen, nicht erst durch die Datenschutz-
		// erklaerung erfahren. Eigenes <p> statt an consentText angehaengt,
		// damit beide Aussagen (allgemeine KI-Uebermittlung vs. das
		// spezifischere Negativ-Feedback-Detail) klar getrennt lesbar bleiben.
		var consentFeedbackHint = document.createElement( 'p' );
		consentFeedbackHint.textContent = STR_CONSENT_FEEDBACK_HINT;

		var consentAccept = document.createElement( 'button' );
		consentAccept.type = 'button';
		consentAccept.className = 'kb-consent-accept';
		consentAccept.textContent = STR_CONSENT_ACCEPT;

		consent.appendChild( consentText );
		consent.appendChild( consentFeedbackHint );
		consent.appendChild( consentAccept );

		var messagesEl = document.createElement( 'div' );
		messagesEl.className = 'kb-messages';

		var inputRow = document.createElement( 'form' );
		inputRow.className = 'kb-input-row';

		// TEIL C (Folgeauftrag "Eingabefeld vergroessern"): <textarea> statt
		// eines einzeiligen <input> (siehe Modul-Docstring) - Variablenname
		// "input" bewusst unveraendert, HTMLTextAreaElement hat dieselbe
		// .value/.disabled/.focus()-Schnittstelle, kein weiterer Code
		// unten muss deshalb angepasst werden.
		var input = document.createElement( 'textarea' );
		input.className = 'kb-input';
		input.placeholder = STR_INPUT_PLACEHOLDER;
		input.rows = 3;

		var sendButton = document.createElement( 'button' );
		sendButton.type = 'submit';
		sendButton.className = 'kb-send';
		sendButton.textContent = STR_SEND_BUTTON;

		/**
		 * TEIL C (siehe Modul-Docstring): ein <textarea> loest bei Enter
		 * KEIN automatisches Form-Submit aus (anders als das vorherige
		 * <input type="text">) - deshalb hier explizit nachgebildet.
		 * requestSubmit() durchlaeuft den bestehenden 'submit'-Listener
		 * weiter unten (Leer-Pruefung/Deaktivierung/handleSendMessage())
		 * unveraendert, EIN Codepfad fuer "Nachricht abschicken", egal ob
		 * per Klick auf .kb-send oder per Enter ausgeloest. Shift+Enter
		 * bleibt bewusst UNBEHANDELT (kein preventDefault()) - der Browser
		 * fuegt dann seinen normalen Zeilenumbruch ein.
		 */
		input.addEventListener( 'keydown', function ( event ) {
			if ( event.key !== 'Enter' || event.shiftKey ) {
				return;
			}
			event.preventDefault();
			if ( inputRow.requestSubmit ) {
				inputRow.requestSubmit();
			} else {
				inputRow.dispatchEvent( new Event( 'submit', { cancelable: true } ) );
			}
		} );

		inputRow.appendChild( input );
		inputRow.appendChild( sendButton );

		// Eskalation (siehe Modul-Docstring, 4.9 Punkt 1) - immer sichtbar,
		// unabhaengig vom Einwilligungs-/Gespraechszustand.
		var footer = document.createElement( 'div' );
		footer.className = 'kb-footer';

		// TEIL B (Folgeauftrag "Konfigurierbares Eskalationsziel mit
		// ehrlicherem Linktext"): Ausgangszustand ist der bisherige mailto-
		// Fallback (admin_email) MIT dem neuen, ehrlicheren Linktext - gilt
		// sofort, ohne auf fetchTenantConfig() zu warten, und bleibt
		// bestehen, falls der Aufruf fehlschlaegt (siehe unten). "Mit einem
		// Mitarbeiter sprechen" suggerierte ein unmittelbares Gespraech, das
		// bei einer E-Mail/einem Formular so nicht stattfindet.
		var escalationLink = document.createElement( 'a' );
		escalationLink.className = 'kb-escalation';
		escalationLink.href = 'mailto:' + adminEmail;
		escalationLink.textContent = STR_ESCALATION_EMAIL_LINK_TEXT;

		footer.appendChild( escalationLink );

		/**
		 * TEIL B (siehe fetchTenantConfig() oben): aktualisiert den
		 * Eskalationslink NACHTRAEGLICH, sobald die Tenant-Konfiguration
		 * eingetroffen ist. 'url' MIT eskalation_ziel verlinkt direkt
		 * dorthin, in einem NEUEN Tab (gleiches target/rel-Muster wie
		 * consentLink oben) - der Kunde verlaesst damit den Shop, das soll
		 * nicht versehentlich den gesamten Tab ersetzen. Linktext bewusst
		 * neutral ("Weitere Hilfe"), da unbekannt ist, was sich hinter einer
		 * beliebigen URL verbirgt (siehe Auftrag). Jeder andere Fall
		 * (eskalation_typ='email', auch MIT eigenem eskalation_ziel; oder
		 * 'url' OHNE gesetztes eskalation_ziel) bleibt/wird ein mailto-Link.
		 */
		function updateEscalationLink( eskalationTyp, eskalationZiel ) {
			if ( eskalationTyp === 'url' && eskalationZiel ) {
				escalationLink.href = eskalationZiel;
				escalationLink.target = '_blank';
				escalationLink.rel = 'noopener noreferrer';
				escalationLink.textContent = STR_ESCALATION_URL_LINK_TEXT;
				return;
			}

			var zielEmail = eskalationTyp === 'email' && eskalationZiel ? eskalationZiel : adminEmail;
			escalationLink.href = 'mailto:' + zielEmail;
			escalationLink.textContent = STR_ESCALATION_EMAIL_LINK_TEXT;
		}

		/**
		 * Folgeauftrag "Konfigurierbarer Widget-Titel" (TEIL B, siehe
		 * Modul-Docstring): aktualisiert Bubble-Label UND Panel-Kopfbereich
		 * GEMEINSAM, sobald die Tenant-Konfiguration eingetroffen ist -
		 * beide zeigen denselben Text (siehe Auftrag Punkt 5/6). Ein leerer/
		 * fehlender Wert (sollte laut db/schema.sql NOT NULL DEFAULT nie
		 * vorkommen) laesst den bereits gesetzten DEFAULT_WIDGET_TITEL
		 * unangetastet, statt ein leeres Label anzuzeigen.
		 */
		function updateWidgetTitle( chatWidgetTitel ) {
			if ( ! chatWidgetTitel ) {
				return;
			}
			title.textContent = chatWidgetTitel;
			bubbleLabel.textContent = chatWidgetTitel;
		}

		/**
		 * Folgeauftrag "Diagnose Chat-Widget/Fragevorschlaege/Cookie-Banner"
		 * TEIL B: setzt --kb-widget-bottom-offset auf wrapper (Shadow-interner
		 * Vorfahre von bubbleRow UND panel, siehe chat-widget.css) - beide
		 * Elemente lesen die Variable ueber calc(), kein Cross-Shadow-Boundary
		 * noetig (anders als --kb-widget-primary/-radius/-font, die vom
		 * Shop-Theme AUSSERHALB des Shadow-Root kommen, siehe init()).
		 * 0/fehlend/negativ laesst die Variable unveraendert auf ihrem
		 * CSS-Fallback (0px, siehe chat-widget.css) - kein sichtbarer
		 * Unterschied zum bisherigen Verhalten.
		 */
		function updateBottomOffset( chatWidgetBottomOffsetPx ) {
			var px = parseInt( chatWidgetBottomOffsetPx, 10 );
			if ( ! px || px <= 0 ) {
				return;
			}
			wrapper.style.setProperty( '--kb-widget-bottom-offset', px + 'px' );
		}

		fetchTenantConfig()
			.then( function ( tenant ) {
				updateEscalationLink( tenant.eskalation_typ, tenant.eskalation_ziel );
				updateWidgetTitle( tenant.chat_widget_titel );
				updateBottomOffset( tenant.chat_widget_bottom_offset_px );
			} )
			.catch( function () {
				// Bleibt beim mailto-Fallback (adminEmail)/DEFAULT_WIDGET_TITEL
				// (siehe oben) - kein sichtbarer Fehler fuer den Kunden.
			} );

		panel.appendChild( header );
		panel.appendChild( consent );
		panel.appendChild( messagesEl );
		panel.appendChild( inputRow );
		panel.appendChild( footer );

		wrapper.appendChild( bubbleRow );
		wrapper.appendChild( panel );
		shadow.appendChild( wrapper );

		// Einwilligungs-Ausgangszustand: OHNE gespeicherte Einwilligung
		// bleibt das Eingabefeld deaktiviert und der Hinweis sichtbar - MIT
		// gespeicherter Einwilligung (frueherer Besuch, localStorage) startet
		// der Chat direkt nutzbar, der Hinweis bleibt unsichtbar (siehe
		// Auftrag).
		var consentAlreadyGiven = hasStoredConsent();
		consent.hidden = consentAlreadyGiven;
		input.disabled = ! consentAlreadyGiven;
		sendButton.disabled = ! consentAlreadyGiven;

		/**
		 * FIX 2 (siehe Modul-Docstring oben, "SITZUNGSPERSISTENZ"): schreibt
		 * den aktuellen Sitzungszustand nach JEDER Aenderung (neue
		 * Nachricht, Panel auf-/zugeklappt) nach sessionStorage - messages/
		 * renderedTurns sind dieselben Referenzen, die
		 * appendUserMessage()/appendBotMessage()/handleSendMessage() unten
		 * pflegen.
		 */
		function storeSession() {
			try {
				window.sessionStorage.setItem(
					SESSION_STORAGE_KEY,
					// AUFTRAG 3: lastActivityAt wird bei JEDEM Speichern neu
					// gesetzt (nicht nur beim ersten Anlegen der Sitzung) -
					// loadStoredSession() prueft beim naechsten Laden, ob
					// dieser Zeitstempel laenger als INACTIVITY_RESET_MS
					// zurueckliegt.
					JSON.stringify( { messages: messages, renderedTurns: renderedTurns, panelOpen: ! panel.hidden, lastActivityAt: Date.now() } )
				);
			} catch ( error ) {
				// Speichern fehlgeschlagen (z. B. Privacy-Modus/voller Storage) -
				// der Verlauf bleibt fuer die aktuelle Sitzung im Speicher
				// erhalten, wird nur nicht dauerhaft (bis zum naechsten Reload)
				// gemerkt. Kein harter Fehler fuer den Endkunden.
			}
		}

		function togglePanel() {
			var willOpen = panel.hidden;
			panel.hidden = ! willOpen;
			bubble.setAttribute( 'aria-expanded', String( willOpen ) );
			// TEIL B (Folgeauftrag "Konfigurierbarer Widget-Titel"): das
			// Bubble-Label verschwindet, sobald das Panel geoeffnet wird (der
			// Panel-Kopfbereich zeigt ab dann denselben Text, siehe title
			// oben/updateWidgetTitle()) - und erscheint beim Schliessen wieder.
			bubbleLabel.hidden = willOpen;
			storeSession();
			// PROAKTIVE BEGRUESSUNG MIT THEMENVORSCHLAEGEN (siehe
			// Modul-Docstring): nur wenn das Panel gerade OEFFNET (nicht beim
			// Schliessen) UND die Einwilligung bereits vorliegt (consent.hidden
			// wird von consentAccept unten selbst gesetzt) - ohne Einwilligung
			// uebernimmt dessen Klick-Handler den Aufruf.
			if ( willOpen && consent.hidden ) {
				maybeShowGreeting();
			}
		}

		bubble.addEventListener( 'click', togglePanel );
		closeButton.addEventListener( 'click', togglePanel );

		consentAccept.addEventListener( 'click', function () {
			storeConsent();
			consent.hidden = true;
			input.disabled = false;
			sendButton.disabled = false;
			// PROAKTIVE BEGRUESSUNG MIT THEMENVORSCHLAEGEN (siehe
			// Modul-Docstring): Einwilligung wird HIER erst erteilt - das
			// Panel ist zu diesem Zeitpunkt zwangslaeufig bereits offen
			// (die Einwilligung lebt innerhalb des Panels).
			maybeShowGreeting();
		} );

		function scrollMessagesToEnd() {
			messagesEl.scrollTop = messagesEl.scrollHeight;
		}

		/**
		 * Baut NUR das DOM-Element einer Nachricht - OHNE renderedTurns zu
		 * veraendern (siehe appendUserMessage()/appendBotMessage() unten,
		 * die das zusaetzlich tun). Wird auch bei der FIX-2-Wiederherstellung
		 * eines gespeicherten Verlaufs benutzt, wo die Eintraege bereits in
		 * renderedTurns stehen und NICHT nochmal gepusht werden duerfen.
		 *
		 * FIX 1 (Folgeauftrag, Markdown korrekt rendern): NUR Bot-Text laeuft
		 * durch markdownToHtml() (deckt einleitungssatz/abschluss_frage/den
		 * Fehlertext im catch()-Zweig einheitlich ab, da alle drei ueber
		 * appendBotMessage() hierher kommen) - Nutzer-Eingaben bleiben
		 * bewusst reiner Text (per textContent, siehe Auftrag: "NICHT auf
		 * Nutzer-Eingaben"). Bot-Nachrichten sind deshalb ein <div> statt
		 * <p> (kann - anders als <p> - selbst <p>/<ul> als Kind-Elemente
		 * enthalten, die markdownToHtml() erzeugt, siehe dort).
		 */
		function renderMessageElement( rolle, text ) {
			var isBot = rolle !== 'kunde';
			var el = document.createElement( isBot ? 'div' : 'p' );
			el.className = isBot ? 'kb-message kb-message-bot' : 'kb-message kb-message-user';
			if ( isBot ) {
				el.innerHTML = markdownToHtml( text );
			} else {
				el.textContent = STR_YOU_PREFIX + text;
			}
			messagesEl.appendChild( el );
			return el;
		}

		/**
		 * Rendert die Kundennachricht, pflegt renderedTurns (Render-Cache)
		 * UND haengt sie im nativen Format an messages an (siehe
		 * Modul-Docstring, "GRUNDLEGENDER ZUSTANDS-WECHSEL") - das ist die
		 * einzige Stelle, an der das Frontend selbst einen Eintrag in
		 * messages einfuegt, jede weitere Fortschreibung kommt direkt aus
		 * result.messages der Agenten-Antwort.
		 */
		function appendUserMessage( text ) {
			renderMessageElement( 'kunde', text );
			scrollMessagesToEnd();
			renderedTurns.push( { rolle: 'kunde', text: text } );
			messages.push( { role: 'user', content: text } );
			storeSession();
		}

		/**
		 * empfehlungen (siehe Modul-Docstring, TEIL A) - optional, NUR fuer
		 * eine Antwort mit tatsaechlichen Produktempfehlungen gesetzt (eine
		 * reine Rueckfrage bleibt wie bisher ohne dieses Feld). Enthaelt die
		 * VOLLSTAENDIGEN, bereits um image_url angereicherten Produktobjekte
		 * (nicht nur SKUs), damit die Restore-Logik unten renderProductCard()
		 * erneut mit denselben Daten aufrufen kann, mit denen die Karte beim
		 * ersten Mal gebaut wurde.
		 *
		 * existingEl (Folgeauftrag "Server-Sent Events statt fertiger
		 * JSON-Antwort"): optional - bereits per text_chunk-Ereignissen
		 * progressiv befuelltes Element (siehe handleSendMessage()), wird
		 * dann WIEDERVERWENDET statt ein zweites, doppeltes Element zu
		 * erzeugen. Trotzdem hier NOCHMAL mit dem finalen text ueberschrieben
		 * (nicht blind den zuletzt gestreamten Stand uebernommen) - text
		 * kommt aus antwort_text im "fertig"-Ereignis, der massgebliche,
		 * autoritative Stand.
		 */
		function appendBotMessage( text, empfehlungen, existingEl ) {
			var el = existingEl || renderMessageElement( 'bot', text );
			if ( existingEl ) {
				el.innerHTML = markdownToHtml( text );
			}
			scrollMessagesToEnd();
			var turn = { rolle: 'bot', text: text };
			if ( empfehlungen && empfehlungen.length ) {
				turn.empfehlungen = empfehlungen;
			}
			renderedTurns.push( turn );
			storeSession();
			return el;
		}

		// PROAKTIVE BEGRUESSUNG MIT THEMENVORSCHLAEGEN (siehe Modul-Docstring
		// oben) - greetingRequested verhindert einen zweiten
		// GET /agent/greeting-Aufruf innerhalb derselben Sitzung (z. B. beim
		// wiederholten Auf-/Zuklappen des Panels).
		var greetingRequested = false;

		function shouldShowGreeting() {
			// NICHT bei einem wiederhergestellten Verlauf (siehe
			// Modul-Docstring) - renderedTurns ist zu diesem Zeitpunkt bereits
			// aus einer evtl. FIX-2-Wiederherstellung befuellt (siehe unten,
			// Reihenfolge im Code entscheidend).
			return renderedTurns.length === 0;
		}

		/**
		 * Kleineres/dezenteres Gegenstueck zu appendTypingIndicator() oben
		 * (siehe Modul-Docstring, "Ladezustand waehrend GET /agent/greeting") -
		 * wiederverwendet dieselben .kb-spinner-Klassen, chat-widget.css
		 * .kb-greeting-loading verkleinert/daempft sie gezielt.
		 */
		function appendGreetingLoadingIndicator() {
			var el = document.createElement( 'div' );
			el.className = 'kb-greeting-loading';
			el.setAttribute( 'role', 'status' );
			el.setAttribute( 'aria-label', STR_GREETING_LOADING_LABEL );
			el.innerHTML =
				'<svg class="kb-spinner" viewBox="0 0 24 24" aria-hidden="true">' +
					'<circle class="kb-spinner-track" cx="12" cy="12" r="10" fill="none" stroke-width="3"></circle>' +
					'<circle class="kb-spinner-arc" cx="12" cy="12" r="10" fill="none" stroke-width="3" stroke-linecap="round" pathLength="100"></circle>' +
				'</svg>';
			messagesEl.appendChild( el );
			scrollMessagesToEnd();
			return el;
		}

		/**
		 * Rendert die begruessung als normale Bot-Nachricht (renderMessageElement(),
		 * gleiche Markdown-Behandlung wie jede andere Bot-Nachricht) UND die
		 * vorschlaege darunter als eigene, anklickbare "Chip"-Elemente (siehe
		 * chat-widget.css .kb-greeting-suggestion - dezenter Rahmen/keine
		 * gefuellte Flaeche, klar unterscheidbar von den echten Aktions-Buttons
		 * wie .kb-send/.kb-add-to-cart). Ein Klick entfernt ALLE Vorschlaege
		 * sofort (wurden durch die echte Konversation ersetzt, siehe
		 * Modul-Docstring) und sendet die vollstaendige Frage unveraendert ab -
		 * gleicher Deaktivierungs-/Reaktivierungs-Ablauf wie beim regulaeren
		 * Eingabefeld-Submit (inputRow-Listener unten), da handleSendMessage()
		 * selbst input/sendButton nicht anfasst.
		 */
		function renderGreetingSuggestions( vorschlaege ) {
			if ( ! vorschlaege || ! vorschlaege.length ) {
				return;
			}

			var suggestionsWrapper = document.createElement( 'div' );
			suggestionsWrapper.className = 'kb-greeting-suggestions';

			vorschlaege.forEach( function ( vorschlag ) {
				var suggestionButton = document.createElement( 'button' );
				suggestionButton.type = 'button';
				suggestionButton.className = 'kb-greeting-suggestion';
				suggestionButton.textContent = vorschlag;
				suggestionButton.addEventListener( 'click', function () {
					suggestionsWrapper.remove();
					input.disabled = true;
					sendButton.disabled = true;
					handleSendMessage( vorschlag );
				} );
				suggestionsWrapper.appendChild( suggestionButton );
			} );

			messagesEl.appendChild( suggestionsWrapper );
			scrollMessagesToEnd();
		}

		/**
		 * Einzige Einstiegsstelle fuer die Begruessung (siehe Modul-Docstring
		 * fuer die drei Aufrufstellen) - laedt GET /agent/greeting genau EINMAL
		 * je Sitzung, NUR wenn noch keine echte Konversation im Gang ist
		 * (shouldShowGreeting()). Ein fehlgeschlagener Aufruf bleibt fuer den
		 * Kunden unsichtbar (Auftrag: "KEIN Fehlertext") - das Ladeelement wird
		 * einfach entfernt, das Panel bleibt normal nutzbar.
		 */
		function maybeShowGreeting() {
			if ( greetingRequested || ! shouldShowGreeting() ) {
				return;
			}
			greetingRequested = true;

			var loadingEl = appendGreetingLoadingIndicator();

			fetchGreeting()
				.then( function ( result ) {
					loadingEl.remove();
					// Folgeauftrag "Systematische Pruefung auf verbliebene deutsche
					// Textreste": begruessung kommt von der Kern-API jetzt bewusst
					// LEER (admin/agent.py _FIXED_GREETING) - der tatsaechliche,
					// WordPress-uebersetzte Begruessungstext kommt von hier, nicht
					// mehr von der Kern-API (die kennt die Shop-Sprache fuer diesen
					// Endpunkt nicht).
					renderMessageElement( 'bot', result.begruessung || STR_DEFAULT_GREETING );
					scrollMessagesToEnd();
					renderGreetingSuggestions( result.vorschlaege );
				} )
				.catch( function () {
					loadingEl.remove();
				} );
		}

		// FIX 2 (siehe Modul-Docstring oben): gespeicherten Sitzungszustand
		// wiederherstellen, falls vorhanden - Nachrichtenverlauf im DOM
		// nachbilden (ueber renderMessageElement(), OHNE die bereits
		// gespeicherten Eintraege ein zweites Mal in renderedTurns zu
		// pushen) statt leer zu starten, Panel-Offen-Zustand uebernehmen,
		// UND das native messages-Transkript direkt aus dem gespeicherten
		// Zustand uebernehmen (noetig, damit die naechste Kundennachricht
		// weiterhin den vollen bisherigen Kontext an POST /agent/turn
		// mitschickt). TEIL A: Bot-Eintraege mit empfehlungen rendern
		// zusaetzlich JEDE gespeicherte Karte per renderProductCard()
		// erneut UND befuellen productContextBySku direkt daraus
		// (vaterprodukt_id ist bereits Teil jedes Eintrags) - dadurch
		// funktioniert der bestehende handleAddToCart()-Mechanismus
		// unveraendert auch auf wiederhergestellten Karten.
		var storedSession = loadStoredSession();
		if ( storedSession && storedSession.renderedTurns.length ) {
			renderedTurns = storedSession.renderedTurns;
			messages = storedSession.messages;
			renderedTurns.forEach( function ( turn ) {
				renderMessageElement( turn.rolle, turn.text );
				if ( turn.rolle === 'bot' && Array.isArray( turn.empfehlungen ) ) {
					turn.empfehlungen.forEach( function ( produkt ) {
						productContextBySku[ produkt.sku ] = produkt;
					} );
					turn.empfehlungen.forEach( renderProductCard );
				}
			} );
			scrollMessagesToEnd();
		}
		if ( storedSession && storedSession.panelOpen ) {
			panel.hidden = false;
			bubble.setAttribute( 'aria-expanded', 'true' );
			// TEIL B (Folgeauftrag "Konfigurierbarer Widget-Titel"): dieser
			// automatische Wiederaufbau laeuft NICHT ueber togglePanel() -
			// bubbleLabel.hidden muss deshalb hier separat gesetzt werden.
			bubbleLabel.hidden = true;
		}

		// PROAKTIVE BEGRUESSUNG MIT THEMENVORSCHLAEGEN (siehe Modul-Docstring):
		// deckt den automatischen Panel-Wiederaufbau oben ab (storedSession.panelOpen,
		// laeuft NICHT ueber togglePanel()) - nur wenn das Panel dadurch
		// tatsaechlich offen ist UND die Einwilligung bereits vorliegt (sonst
		// uebernimmt der consentAccept-Klick-Handler weiter unten, siehe dort).
		// maybeShowGreeting() selbst filtert per shouldShowGreeting() bereits
		// einen wiederhergestellten echten Verlauf heraus.
		if ( ! panel.hidden && consent.hidden ) {
			maybeShowGreeting();
		}

		/**
		 * Sichtbarer Ladezustand (siehe Auftrag, Schritt 4) - eigenes Element
		 * statt nur eines Text-Statusfelds, damit es gezielt wieder entfernt
		 * werden kann (remove()), sobald eine Antwort oder ein Hinweistext
		 * vorliegt. Bleibt laut Aufruferstelle (handleSendMessage()) VOM
		 * ERSTEN callAgentTurn()-Aufruf bis zum finally() DURCHGEHEND im DOM -
		 * eine zwischenzeitliche Live-Daten-Pause (continueAgentLoop()) haengt
		 * sich in dieselbe Promise-Kette EIN, ohne appendTypingIndicator()
		 * erneut aufzurufen oder das Element zwischendurch zu entfernen, die
		 * Animation laeuft deshalb bereits ohne weiteres Zutun durchgehend
		 * ueber eine solche Pause hinweg.
		 *
		 * Folgeauftrag ("rotierendes Symbol statt 'tippt...'"): reines
		 * Inline-SVG (kein externes Bild/keine Bibliothek, siehe Auftrag) -
		 * ein aeusserer, blasser Vollkreis (kb-spinner-track) als Hintergrund
		 * plus ein farbiges Viertelsegment (kb-spinner-arc, stroke-dasharray),
		 * das sich per CSS-Keyframe-Animation dreht (siehe chat-widget.css,
		 * .kb-spinner). pathLength="100" auf dem Kreis normiert dessen
		 * Gesamtlaenge unabhaengig vom tatsaechlichen r auf 100 - dadurch kann
		 * stroke-dasharray dort einfach als Prozentwert (25 = Viertelkreis)
		 * angegeben werden. Farbe uebernimmt --kb-widget-primary (siehe
		 * readThemeDesignValues()/init()), passt sich dadurch automatisch dem
		 * jeweiligen Shop-Theme an.
		 */
		function appendTypingIndicator() {
			var el = document.createElement( 'p' );
			el.className = 'kb-message kb-message-bot kb-typing';
			el.setAttribute( 'role', 'status' );
			el.setAttribute( 'aria-label', STR_ANSWER_LOADING_LABEL );
			el.innerHTML =
				'<svg class="kb-spinner" viewBox="0 0 24 24" aria-hidden="true">' +
					'<circle class="kb-spinner-track" cx="12" cy="12" r="10" fill="none" stroke-width="3"></circle>' +
					'<circle class="kb-spinner-arc" cx="12" cy="12" r="10" fill="none" stroke-width="3" stroke-linecap="round" pathLength="100"></circle>' +
				'</svg>';

			// Folgeauftrag ("Server-Sent Events statt fertiger JSON-Antwort",
			// Punkt 4): eigenes Text-Element NEBEN dem Spinner (nicht statt
			// ihm, siehe Auftrag "weiterhin mit der Rotation kombiniert") -
			// wird von updateTypingStatus() bei jedem "status"-Ereignis
			// aktualisiert, die Spinner-Rotation selbst laeuft unveraendert
			// per CSS-Animation weiter (siehe chat-widget.css).
			var statusText = document.createElement( 'span' );
			statusText.className = 'kb-typing-status';
			el.appendChild( statusText );

			messagesEl.appendChild( el );
			scrollMessagesToEnd();
			return el;
		}

		/**
		 * Aktualisiert NUR den Statustext neben dem weiterhin rotierenden
		 * Spinner (siehe appendTypingIndicator() oben) - fuer "status"-
		 * Ereignisse waehrend des Agenten-Ablaufs (siehe
		 * core/tracking/agent.py run_agent_turn_stream()). typingEl kann
		 * bereits aus dem DOM entfernt sein (siehe handleSendMessage(),
		 * sobald text_chunk-Ereignisse eintreffen) - querySelector() liefert
		 * dann null, in diesem Fall passiert bewusst nichts (kein Fehler,
		 * ein "status"-Ereignis NACH Streamingbeginn ist strukturell nicht
		 * zu erwarten, siehe core/tracking/agent.py: text_chunk kommt nur
		 * fuer eine Antwort OHNE weiteren Tool-Aufruf).
		 */
		function updateTypingStatus( typingEl, message ) {
			var statusText = typingEl.querySelector( '.kb-typing-status' );
			if ( statusText ) {
				statusText.textContent = message;
			}
		}

		function setButtonLoading( button, isLoading, loadingText ) {
			if ( isLoading ) {
				if ( button.dataset.originalText === undefined ) {
					button.dataset.originalText = button.textContent;
				}
				button.textContent = loadingText || button.dataset.originalText;
				button.disabled = true;
			} else if ( button.dataset.originalText !== undefined ) {
				button.textContent = button.dataset.originalText;
			}
		}

		/**
		 * Klick auf "In den Warenkorb" - loest WooCommerce's eigenen
		 * AJAX-Mechanismus aus (siehe addToCart() oben). Kein Redirect, nur
		 * kurzes visuelles Feedback am Button selbst (siehe Auftrag).
		 *
		 * KORREKTUR gegenueber einer ersten Fassung dieses Umbaus: nimmt
		 * vaterproduktId jetzt DIREKT vom aufrufenden Produktobjekt entgegen
		 * (siehe renderProductCard() unten), statt es ueber
		 * productContextBySku nachzuschlagen - jede empfehlungen-Antwort des
		 * Agenten traegt vaterprodukt_id bereits direkt mit (siehe
		 * core/tracking/agent.py _build_empfehlungen_liste()), unabhaengig
		 * davon, ob in DIESER Runde ueberhaupt eine
		 * POST /agent/continue-with-live-data-Runde stattfand (die allein
		 * productContextBySku befuellt) - ein Nachschlagen dort waere bei
		 * einer direkt mit status "fertig" antwortenden Runde faelschlich
		 * leer gewesen, obwohl echte Daten vorlagen. vaterproduktId fehlt
		 * NUR NOCH bei sehr alten, vor diesem Umbau gespeicherten
		 * sessionStorage-Eintraegen - statt in diesem Randfall
		 * stillschweigend nichts zu tun, zeigt der Button einen klar
		 * sichtbaren Hinweis.
		 *
		 * variationId (Folgeauftrag "Warenkorb-Fix fuer bereits aufgeloeste
		 * Varianten", TEIL A): undefined/null fuer ein einfaches Produkt,
		 * sonst die konkrete Variations-ID - kommt wie vaterproduktId direkt
		 * vom aufrufenden Produktobjekt (product.ist_variation ?
		 * product.variation_id : null, siehe renderProductCard()).
		 */
		function handleAddToCart( vaterproduktId, variationId, button ) {
			if ( ! vaterproduktId ) {
				button.textContent = STR_PLEASE_RELOAD_PAGE;
				button.disabled = true;
				return;
			}

			setButtonLoading( button, true, STR_ADDING_TO_CART );

			addToCart( vaterproduktId, variationId )
				.then( function () {
					button.textContent = STR_ADDED_TO_CART;
					button.disabled = true;
				} )
				.catch( function () {
					setButtonLoading( button, false );
					button.disabled = false;
					button.textContent = STR_ADD_TO_CART_ERROR_RETRY;
				} );
		}

		/**
		 * product.image_url (siehe Modul-Docstring, TEIL B) - optional, rein
		 * client-seitiges Anzeige-Feld (siehe chat-widget.php,
		 * ki_berater_ajax_fetch_products_by_skus()), NICHT Teil von
		 * live_produktdaten an POST /agent/continue-with-live-data. Fehlt es
		 * TROTZDEM (z. B. nach einem Reload zufaellig nicht angereichert -
		 * PHP liefert seit FIX 4 selbst normalerweise immer eine URL, siehe
		 * chat-widget.php), wird die Karte bewusst OHNE Bildbereich gerendert
		 * statt mit einem kaputten <img>-Icon.
		 *
		 * FIX 3 (Folgeauftrag, klassisches Karten-Layout): Bild UND Name/
		 * Preis/Begruendung stecken jetzt gemeinsam in .kb-product-main
		 * (flex-row, siehe chat-widget.css) statt das Bild als eigenstaendig
		 * gestapeltes Element VOR dem Text zu rendern - "In den Warenkorb"
		 * bleibt bewusst AUSSERHALB von .kb-product-main, volle Kartenbreite
		 * unterhalb (eigener Block, kein Teil der Bild+Text-Zeile).
		 */
		function renderProductCard( product ) {
			var card = document.createElement( 'div' );
			card.className = 'kb-product-card';

			var main = document.createElement( 'div' );
			main.className = 'kb-product-main';

			if ( product.image_url ) {
				var image = document.createElement( 'img' );
				image.className = 'kb-product-image';
				image.src = product.image_url;
				image.alt = product.name;
				main.appendChild( image );
			}

			var info = document.createElement( 'div' );
			info.className = 'kb-product-info';

			// Folgeauftrag "Produkttitel als Link auf die Artikeldetailseite":
			// <a> statt <p> - product_permalink kommt bereits heute aus
			// chat-widget.php ki_berater_ajax_fetch_products_by_skus() (dort
			// schon fuer den Variablen-Vaterprodukt-Sonderfall unten genutzt,
			// hier jetzt fuer JEDE Karte). Neuer Tab/Fenster (target="_blank")
			// mit rel="noopener noreferrer" aus Sicherheitsgruenden (verhindert,
			// dass die geoeffnete Seite per window.opener auf dieses Chat-
			// Fenster zugreifen koennte) - gleiches Prinzip wie detailsLink
			// unten. Fehlt product_permalink ausnahmsweise (sollte nicht
			// vorkommen, siehe PHP), faellt href auf '#' zurueck statt eines
			// kaputten Links.
			var name = document.createElement( 'a' );
			name.className = 'kb-product-name';
			name.textContent = product.name;
			name.href = product.product_permalink || '#';
			name.target = '_blank';
			name.rel = 'noopener noreferrer';

			var price = document.createElement( 'p' );
			price.className = 'kb-product-price';
			price.textContent = product.preis.toFixed( 2 ) + ' €';

			var reasoning = document.createElement( 'p' );
			reasoning.className = 'kb-product-reasoning';
			reasoning.textContent = product.kurzbegruendung;

			info.appendChild( name );
			info.appendChild( price );
			info.appendChild( reasoning );
			main.appendChild( info );

			// Folgeauftrag "Varianten-Attribut-Klassifizierung als
			// Onboarding-Schritt" (TEIL D): ist_variabler_vaterartikel ist nur
			// true, wenn die SKU selbst das VATERPRODUKT eines
			// Variationsprodukts ist (siehe chat-widget.php,
			// ki_berater_ajax_fetch_products_by_skus()) - keine konkrete
			// Variante wurde bzw. konnte gewaehlt werden (die
			// Produktabdeckung hat es als EIN Embedding-Eintrag behandelt,
			// weil keines seiner unterscheidenden Attribute relevant ist,
			// siehe admin/content-page.php TEIL C). "In den Warenkorb" WUERDE
			// WooCommerce serverseitig ohnehin ablehnen (wc-ajax=add_to_cart
			// braucht bei einem variablen Produkt zwingend eine
			// variation_id) - statt eines Buttons, der sichtbar fehlschlaegt,
			// zeigt die Karte hier einen Link zur Produktseite, auf der der
			// Kunde selbst eine Variante waehlen kann.
			if ( product.ist_variabler_vaterartikel ) {
				var detailsLink = document.createElement( 'a' );
				detailsLink.className = 'kb-add-to-cart kb-product-details-link';
				detailsLink.textContent = STR_VIEW_PRODUCT_DETAILS;
				detailsLink.href = product.product_permalink || '#';
				detailsLink.target = '_blank';
				detailsLink.rel = 'noopener noreferrer';

				card.appendChild( main );
				card.appendChild( detailsLink );
				messagesEl.appendChild( card );
				scrollMessagesToEnd();
				return;
			}

			var addButton = document.createElement( 'button' );
			addButton.type = 'button';
			addButton.className = 'kb-add-to-cart';
			addButton.textContent = STR_ADD_TO_CART_BUTTON;
			addButton.addEventListener( 'click', function () {
				handleAddToCart( product.vaterprodukt_id, product.ist_variation ? product.variation_id : null, addButton );
			} );

			card.appendChild( main );
			card.appendChild( addButton );
			messagesEl.appendChild( card );
			scrollMessagesToEnd();
		}

		/**
		 * KVP Mechanismus 2 (siehe Modul-Docstring): dezente 👍/👎-Symbole
		 * direkt unterhalb der letzten Produktkarte einer Runde - bewusst
		 * KEIN Dialog/Modal (siehe Auftrag). subcategoryIds kommt bereits
		 * fertig aus collectSubcategoryIdsFromMessages() (siehe
		 * handleSendMessage()).
		 *
		 * Ruft BEWUSST NICHT scrollMessagesToEnd() auf (anders als die
		 * uebrigen append*()-Funktionen unten): wird nur nach einer Runde MIT
		 * mindestens einer Produktkarte aufgerufen (siehe handleSendMessage()),
		 * und genau dort hat FIX 3 unmittelbar zuvor gezielt zum Anfang der
		 * neuen Antwort gescrollt (introEl.scrollIntoView()) - ein
		 * Ans-Ende-Scrollen hier wuerde diese Korrektur sofort wieder
		 * ueberschreiben. Bei einer reinen Rueckfrage ohne Karten wird diese
		 * Funktion gar nicht erst aufgerufen, dort bleibt es beim
		 * Ans-Ende-Scrollen aus appendBotMessage() selbst.
		 *
		 * Folgeauftrag "Tieferer, anonymisierter Feedback-Kontext" (AUFTRAG
		 * 2c): kundenanfrage/gezeigteProdukte NEU - werden NUR bei 👎 an
		 * sendAgentFeedbackKontext() weitergereicht (siehe
		 * handleFeedbackClick() unten), bei 👍 komplett ungenutzt. Kommen
		 * unveraendert aus handleSendMessage() (dort bereits auf NUR
		 * {name, kurzbegruendung} reduziert, siehe dort).
		 */
		function renderFeedbackPrompt( subcategoryIds, kundenanfrage, gezeigteProdukte ) {
			var wrapper = document.createElement( 'div' );
			wrapper.className = 'kb-feedback';

			var thumbsUp = document.createElement( 'button' );
			thumbsUp.type = 'button';
			thumbsUp.className = 'kb-feedback-button';
			thumbsUp.setAttribute( 'aria-label', STR_THUMBS_UP_LABEL );
			thumbsUp.textContent = '👍';

			var thumbsDown = document.createElement( 'button' );
			thumbsDown.type = 'button';
			thumbsDown.className = 'kb-feedback-button';
			thumbsDown.setAttribute( 'aria-label', STR_THUMBS_DOWN_LABEL );
			thumbsDown.textContent = '👎';

			/**
			 * Ersetzt die Symbole SOFORT durch den Dank-Text (siehe Auftrag:
			 * verhindert einen versehentlichen Doppel-Klick, der zwei
			 * Eintraege erzeugt) - VOR der eigentlichen Netzwerkantwort. Ein
			 * fehlgeschlagener POST /agent/feedback aendert daran nichts
			 * (kein Retry-UI, siehe Auftrag/Modul-Docstring) - der Dank-Text
			 * bleibt in jedem Fall stehen, ein einzelner verlorener
			 * Feedback-Eintrag ist unkritisch.
			 *
			 * AUFTRAG 2c: POST /agent/feedback/kontext wird AUSSCHLIESSLICH
			 * bei hilfreich === false zusaetzlich ausgeloest - eine positive
			 * Bewertung (👍) braucht keinen tieferen Kontext, ein negatives
			 * Signal allein (POST /agent/feedback) reicht dafuer bereits als
			 * Zaehl-Grundlage (siehe GET /agent/feedback/negative).
			 */
			function handleFeedbackClick( hilfreich ) {
				wrapper.innerHTML = '';
				var thanks = document.createElement( 'p' );
				thanks.className = 'kb-feedback-thanks';
				thanks.textContent = STR_FEEDBACK_THANKS;
				wrapper.appendChild( thanks );

				sendAgentFeedback( subcategoryIds, hilfreich ).catch( function () {
					// Nicht fatal, siehe Docblock oben.
				} );

				if ( ! hilfreich ) {
					sendAgentFeedbackKontext( subcategoryIds, kundenanfrage, gezeigteProdukte ).catch( function () {
						// Nicht fatal, gleiches Prinzip wie sendAgentFeedback() oben.
					} );
				}
			}

			thumbsUp.addEventListener( 'click', function () {
				handleFeedbackClick( true );
			} );
			thumbsDown.addEventListener( 'click', function () {
				handleFeedbackClick( false );
			} );

			wrapper.appendChild( thumbsUp );
			wrapper.appendChild( thumbsDown );
			messagesEl.appendChild( wrapper );
		}

		/**
		 * Fuehrt den Agenten-Ablauf so lange fort, bis status "fertig"
		 * erreicht ist ODER die Obergrenze fuer Live-Daten-Runden
		 * (MAX_LIVE_DATA_ROUNDS, siehe Modul-Docstring) erreicht ist -
		 * verhindert eine Endlosschleife, falls der Agent wiederholt
		 * Live-Daten anfordert (analog zur serverseitigen
		 * Tool-Aufruf-Obergrenze in core/tracking/agent.py). round startet
		 * bei 0, wird bei jeder Live-Daten-Runde erhoeht. Ein Ueberschreiten
		 * der Obergrenze wird als Fehler geworfen - faellt damit in denselben
		 * allgemeinen Fehlerpfad wie jeder andere fehlgeschlagene
		 * Netzwerk-Aufruf (siehe handleSendMessage()).
		 */
		function continueAgentLoop( result, round, onEvent ) {
			if ( result.status !== 'benoetigt_live_daten' ) {
				return Promise.resolve( result );
			}
			if ( round >= MAX_LIVE_DATA_ROUNDS ) {
				throw new Error( STR_TOO_MANY_LIVE_DATA_REQUESTS );
			}

			return fetchProductsBySkus( result.skus ).then( function ( products ) {
				products.forEach( function ( product ) {
					productContextBySku[ product.sku ] = product;
				} );

				return callAgentContinueWithLiveData(
					result.messages,
					buildLiveProduktdaten( products ),
					onEvent
				).then( function ( nextResult ) {
					return continueAgentLoop( nextResult, round + 1, onEvent );
				} );
			} );
		}

		/**
		 * Der eigentliche Empfehlungs-Ablauf (siehe Modul-Docstring oben,
		 * "EMPFEHLUNGS-ABLAUF"): EIN Aufruf POST /agent/turn (ueber
		 * continueAgentLoop() ggf. um POST /agent/continue-with-live-data-
		 * Runden ergaenzt) genuegt fuer eine komplette Kundennachricht -
		 * KEINE separate Subkategorie-Erkennung/Suche/Formulierung mehr als
		 * eigene Schritte, der Agent entscheidet das selbst. Der
		 * "tippt..."-Indikator erscheint deshalb sofort nach der
		 * Kundennachricht (anders als frueher, wo er erst nach einer
		 * erfolgreichen Subkategorie-Aufloesung erschien - diese
		 * Unterscheidung gibt es nicht mehr).
		 */
		function handleSendMessage( text ) {
			appendUserMessage( text );
			// KVP Mechanismus 2 (siehe Modul-Docstring): Index des ERSTEN
			// noch nicht existierenden Eintrags - alles ab hier in
			// result.messages gehoert zu DIESER Runde (moeglicherweise
			// mehrere continueAgentLoop()-Zwischenschritte), siehe
			// collectSubcategoryIdsFromMessages()-Aufruf unten.
			var roundStartIndex = messages.length;
			var typingEl = appendTypingIndicator();

			// Folgeauftrag "Server-Sent Events statt fertiger JSON-Antwort":
			// EIN gemeinsamer Ereignis-Handler fuer den GESAMTEN Ablauf
			// dieser Kundennachricht (den ersten callAgentTurn()-Aufruf UND
			// jede eventuelle continueAgentLoop()-Live-Daten-Runde, siehe
			// dort) - typingEl/streamingBotEl/streamingText leben deshalb
			// als geschlossene Variablen HIER, nicht als globaler Zustand.
			// "status" aktualisiert den Text neben dem Spinner (Punkt 4,
			// Spinner selbst bleibt sichtbar/rotierend). "text_chunk" baut
			// die Bot-Nachricht progressiv auf (Punkt 5) - Markdown wird
			// dabei auf den bisher VOLLSTAENDIG empfangenen Text angewendet
			// (streamingText, nicht auf event.data.text allein), sonst
			// koennten halbe Markdown-Tags (z. B. nur ein "*" von "**fett**")
			// zwischenzeitlich falsch gerendert werden. Ersetzt den Spinner
			// beim ERSTEN Chunk (kein sinnvoller Zustand "laedt UND zeigt
			// schon Text" gleichzeitig).
			var streamingBotEl = null;
			var streamingText = '';

			function handleStreamEvent( event ) {
				if ( event.event === 'status' ) {
					updateTypingStatus( typingEl, event.data.message );
					return;
				}
				if ( event.event === 'text_chunk' ) {
					if ( ! streamingBotEl ) {
						typingEl.remove();
						streamingBotEl = document.createElement( 'div' );
						streamingBotEl.className = 'kb-message kb-message-bot';
						messagesEl.appendChild( streamingBotEl );
					}
					streamingText += event.data.text;
					streamingBotEl.innerHTML = markdownToHtml( streamingText );
					scrollMessagesToEnd();
				}
				// "fertig"/"pause" brauchen hier keine Behandlung - ihr
				// data-Feld kommt bereits als Rueckgabewert von
				// callAgentTurn()/callAgentContinueWithLiveData() durch
				// dieselbe Promise-Kette wie bisher (siehe streamAgentEndpoint()).
			}

			return callAgentTurn( messages, handleStreamEvent )
				.then( function ( result ) {
					return continueAgentLoop( result, 0, handleStreamEvent );
				} )
				.then( function ( result ) {
					messages = result.messages;

					// TEIL B (siehe Modul-Docstring): der Agent kennt keine
					// Bilder (empfehlungen hat kein Bild-Feld) - image_url
					// kommt ausschliesslich aus productContextBySku (waehrend
					// einer Live-Daten-Runde befuellt, siehe
					// continueAgentLoop() oben), hier rein client-seitig
					// angereichert. EIN gemeinsames Array fuer Rendern UND
					// Speichern (siehe appendBotMessage(), TEIL A) statt
					// zweier getrennter Quellen.
					var produkte = ( result.empfehlungen || [] ).map( function ( empfehlung ) {
						var context = productContextBySku[ empfehlung.sku ];
						return {
							sku: empfehlung.sku,
							vaterprodukt_id: empfehlung.vaterprodukt_id,
							name: empfehlung.name,
							preis: empfehlung.preis,
							kurzbegruendung: empfehlung.kurzbegruendung,
							image_url: context && context.image_url ? context.image_url : null,
							// Folgeauftrag "Warenkorb-Fix fuer bereits aufgeloeste
							// Varianten" (TEIL A): wie image_url NUR aus
							// productContextBySku verfuegbar (waehrend einer
							// Live-Daten-Runde befuellt, siehe
							// ki_berater_ajax_fetch_products_by_skus()) - der Agent
							// selbst kennt weder ist_variation noch variation_id.
							ist_variation: !! ( context && context.ist_variation ),
							variation_id: context && context.variation_id ? context.variation_id : null,
							// Folgeauftrag "Varianten-Attribut-Klassifizierung als
							// Onboarding-Schritt" (TEIL D): gleiche Quelle wie
							// ist_variation/variation_id oben - nur waehrend einer
							// Live-Daten-Runde verfuegbar (siehe
							// ki_berater_ajax_fetch_products_by_skus()).
							product_permalink: context && context.product_permalink ? context.product_permalink : null,
							ist_variabler_vaterartikel: !! ( context && context.ist_variabler_vaterartikel ),
						};
					} );

					// streamingBotEl (falls durch text_chunk-Ereignisse
					// bereits angelegt, siehe handleStreamEvent() oben) wird
					// WIEDERVERWENDET statt ein zweites Element zu erzeugen -
					// siehe appendBotMessage()-Docblock. Kommt nur bei einer
					// reinen Rueckfrage vor (produkte dann leer, siehe
					// core/tracking/agent.py run_agent_turn_stream() -
					// text_chunk ausschliesslich fuer Antworten OHNE
					// empfehlung_praesentieren).
					var introEl = appendBotMessage( result.antwort_text, produkte, streamingBotEl );
					produkte.forEach( renderProductCard );

					// abschluss_frage (siehe Modul-Docstring/Auftrag "Vertiefungsfrage/
					// CTA nach den Karten ermoeglichen"): eigene, zusaetzliche
					// Bot-Nachricht NACH allen Produktkarten dieser Runde - anders als
					// result.antwort_text (steht VOR den Karten). Normale
					// appendBotMessage()-Nachricht ohne empfehlungen, dadurch automatisch
					// Teil der Sitzungspersistenz wie jede andere Bot-Nachricht auch.
					if ( result.abschluss_frage ) {
						appendBotMessage( result.abschluss_frage );
					}

					// FIX 3 (siehe Auftrag): NACH dem Rendern von
					// Einleitungssatz + Karten (+ ggf. abschluss_frage) zum
					// ANFANG dieser neuen Antwort scrollen, nicht ans Ende
					// des gesamten Verlaufs - appendBotMessage()/
					// renderProductCard() scrollen jeweils zwischendurch
					// selbst ans Ende (siehe scrollMessagesToEnd()), dieser
					// Aufruf korrigiert die Endposition danach gezielt. MUSS
					// nach jedem Aufruf stehen, der selbst scrollMessagesToEnd()
					// ausloest (siehe renderFeedbackPrompt()-Docblock fuer
					// den Bug, den das umgekehrte Reihenfolge verursacht hat).
					introEl.scrollIntoView( { block: 'start' } );

					// KVP Mechanismus 2 (siehe Modul-Docstring/Auftrag): NUR
					// nach einer abgeschlossenen Runde MIT mindestens einer
					// Produktkarte - eine reine Rueckfrage ohne Karten
					// bekommt bewusst KEIN Feedback-Prompt.
					if ( produkte.length ) {
						// AUFTRAG 2c: gezeigteProdukte AUSSCHLIESSLICH auf
						// name/kurzbegruendung reduziert, BEVOR es
						// renderFeedbackPrompt() erreicht - KEINE SKUs/Preise
						// duerfen bei einem spaeteren 👎 an
						// POST /agent/feedback/kontext gehen (siehe Auftrag).
						// text ist die urspruengliche Kundenanfrage DIESER
						// Runde (Parameter von handleSendMessage() selbst).
						var gezeigteProdukteFuerFeedback = produkte.map( function ( produkt ) {
							return { name: produkt.name, kurzbegruendung: produkt.kurzbegruendung };
						} );
						renderFeedbackPrompt(
							collectSubcategoryIdsFromMessages( messages.slice( roundStartIndex ) ),
							text,
							gezeigteProdukteFuerFeedback
						);
					}
				} )
				.catch( function () {
					appendBotMessage( STR_GENERIC_ERROR_RETRY );
				} )
				.finally( function () {
					typingEl.remove();
					input.disabled = false;
					sendButton.disabled = false;
					input.focus();
				} );
		}

		inputRow.addEventListener( 'submit', function ( event ) {
			event.preventDefault();

			var text = input.value.trim();
			if ( ! text ) {
				return;
			}

			input.value = '';
			input.disabled = true;
			sendButton.disabled = true;

			handleSendMessage( text );
		} );
	}

	function init() {
		var root = document.getElementById( 'ki-berater-widget-root' );
		if ( ! root || ! root.attachShadow ) {
			return;
		}

		// Auf dem Host-Element (Light-DOM-Seite des Shadow-Root) gesetzt -
		// CSS Custom Properties vererben sich ueber die Shadow-Grenze hinweg
		// an den gesamten Shadow-Tree, siehe Modul-Docstring.
		var design = readThemeDesignValues();
		root.style.setProperty( '--kb-widget-primary', design.primaryColor );
		root.style.setProperty( '--kb-widget-radius', design.borderRadius );
		root.style.setProperty( '--kb-widget-font', design.fontFamily );

		var shadow = root.attachShadow( { mode: 'open' } );

		// Ein Shadow-Root bekommt Stylesheets aus <head> NICHT automatisch
		// (das ist der Zweck der Isolation) - deshalb hier ein eigener
		// <link> innerhalb des Shadow-Trees, siehe frontend/chat-widget.php.
		if ( cssUrl ) {
			var styleLink = document.createElement( 'link' );
			styleLink.rel = 'stylesheet';
			styleLink.href = cssUrl;
			shadow.appendChild( styleLink );
		}

		buildWidget( shadow );
	}

	if ( typeof document !== 'undefined' ) {
		document.addEventListener( 'DOMContentLoaded', init );
	}

	// Fuer Tests (Node, kein Browser/Build-Step) - reine Funktionen ohne
	// DOM-Zugriff, gleiches Muster wie admin/js/category-analysis.js (siehe
	// dortiges module.exports), hier fuer FIX 1 (Markdown korrekt rendern),
	// siehe dtpm-ai-sale-assistant-woocommerce/tests/chat-widget-markdown.test.js.
	if ( typeof module !== 'undefined' && module.exports ) {
		module.exports = {
			escapeHtml: escapeHtml,
			markdownToHtml: markdownToHtml,
		};
	}
} )();
