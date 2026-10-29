/**
 * Chat-Widget (ARCHITECTURE.md Abschnitt 4.8, Punkt 2 + Abschnitt 4.9):
 * Shop-Frontend, komplett getrennt vom wp-admin-Dashboard (admin/js/*.js) -
 * kein gemeinsamer Code, kein Build-Step (gleiches Prinzip wie ueberall
 * sonst im Plugin). Baut den gesamten Chat innerhalb eines Shadow-DOM-
 * Containers auf (attachShadow({mode:'open'})), um Style-Kollisionen mit
 * dem Shop-Theme in beide Richtungen zu vermeiden (Design-Entscheidung,
 * siehe ARCHITECTURE.md 4.8, Punkt 2) - liest dafuer gezielt drei
 * Design-Werte von der Seite ab (Hauptfarbe/Eckenradius/Schrift) statt
 * echter CSS-Vererbung und setzt sie als CSS-Variablen auf das
 * Wurzel-Element (siehe readThemeDesignValues()/init() unten - Custom
 * Properties vererben sich ueber die Shadow-Grenze hinweg an alles
 * innerhalb des Shadow-Trees, DAS ist hier die eigentliche "Vererbung",
 * keine normalen CSS-Selektoren aus dem Theme).
 *
 * GESTUFTE THEME-ABLEITUNG (Nachtrag 2 zu "Widget Phase 2", 06.10.2026,
 * ersetzt eine fruehere Fassung, die NUR ".single_add_to_cart_button"
 * las - stand ausschliesslich auf einer Produkt-Detailseite):
 * resolveThemeDesignCandidate() probiert in dieser Reihenfolge echte
 * Buttons im DOM, dann WordPress-Global-Styles-Variablen
 * (--wp--preset--*), dann allgemeine Selektoren, zuletzt einen festen
 * Mockup-v2-Standard - jede Stufe nur, wenn die vorige nichts Brauchbares
 * liefert. Der erste erfolgreich abgeleitete Satz wird je Besuch in
 * sessionStorage gemerkt (DESIGN_CACHE_STORAGE_KEY), damit das Widget
 * nicht von Seite zu Seite zwischen Stufen "flackert".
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
 * 'X-Storefront-Token' setzen, siehe dortiger Docblock). Vier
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
 * settings-page.php): DEFAULT_WIDGET_TITEL (Quelltext 'Ask Nori', deutsche
 * Uebersetzung 'Frag Nori'/'Fragen Sie Nori' - DT-124, 26.10.2026; der
 * Datenbank-Default selbst ist seit der NULL-Migration kein fester String
 * mehr, siehe KORREKTUR-Kommentare unten) gilt sofort beim ersten Rendern (Bubble-Label UND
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
 *
 * DT-102 ZWEI-AGENTEN-ROUTER (Plugin-Anbindung, Entscheidung DT
 * 23.10.2026 "weiter im Plan" - admin/chat.py Modul-Docstring nannte
 * diesen Schritt ausdruecklich als spaeter folgend): callAgentTurn()
 * (Name bewusst UNVERAENDERT, nur die URL/der Vertrag darunter wechselt -
 * kein Aufrufer ausserhalb dieser Datei) ruft jetzt POST /chat/turn
 * (admin/chat.py) statt POST /agent/turn - EIN Aufruf fuer JEDE neue
 * Kundennachricht,
 * unabhaengig davon, ob die Beratung oder der Service-Agent
 * (core/tracking/service_agent.py) antwortet ("ein Chat im Widget, der
 * Kunde merkt vom Wechsel nichts"). Jede fertig/pause-Antwort traegt
 * jetzt zusaetzlich agent ("beratung"|"service", siehe
 * admin/chat.py ChatTurnResponse) - letzterAgent (neue, zu konversationId
 * GLEICHWERTIGE Zustandsvariable: null bei neuem Gespraech/aelterer
 * gespeicherter Sitzung ohne das Feld, sonst IMMER der zuletzt
 * geantwortete Agent) wird bei JEDEM Aufruf als letzter_agent mitgeschickt
 * und bei JEDER Antwort aus result.agent uebernommen - GENAU dasselbe
 * Round-Trip-Prinzip wie konversationId (DT-75), Server statt Client
 * entscheidet.
 *
 * Service-Antworten durchlaufen DENSELBEN Rendering-Pfad wie Beratungs-
 * Antworten (handleSendMessage() unten) - admin/chat.py ChatTurnResponse
 * ist eine Vereinigung beider Antwortformen, die beratungsspezifischen
 * Felder (empfehlungen/abschluss_frage/erkannte_wuensche) bleiben beim
 * Service-Agenten einfach bei ihrem leeren/None-Default, das bestehende
 * Rendering zeigt dann schlicht keine Produktkarten/Wunschbox an, KEIN
 * eigener Codepfad noetig.
 *
 * PAUSE-WEITERLEITUNG (admin/chat.py Modul-Docstring: "eine Pause betrifft
 * immer GENAU den Agenten, der sie ausgeloest hat"): status
 * "benoetigt_live_daten" kommt AUSSCHLIESSLICH von der Beratung
 * (preise_und_verfuegbarkeit_abrufen existiert nur in deren Werkzeugsatz) -
 * callAgentContinueWithLiveData() bleibt deshalb UNVERAENDERT, keine
 * Fallunterscheidung noetig. status "benoetigt_bestelldaten"
 * (bestellung_abrufen, DT-103) existiert dagegen bei BEIDEN Agenten -
 * continueAgentLoopForOrder() unten verzweigt deshalb anhand
 * result.agent zwischen POST /agent/continue-with-order-data (admin/
 * agent.py) und dem neuen callServiceAgentContinueWithOrderData() (POST
 * /service-agent/continue-with-order-data, admin/service_agent.py) - exakt
 * die vom Server verlangte Weiterleitung an den "richtigen bestehenden
 * Continue-Endpunkt".
 */
( function () {
	'use strict';

	var config = ( typeof window !== 'undefined' && window.kiBeraterChatWidgetConfig ) || {};
	var adminEmail = config.adminEmail || '';
	var cssUrl = config.cssUrl || '';
	var apiUrl = config.apiUrl || 'https://api.dt-pm.eu';
	var tenantId = config.tenantId || '';
	// DT-45 (Folgeauftrag "WooCommerce-Plugin: Mandanten-Secret nicht mehr
	// im Quelltext, Token serverseitig beziehen"): ersetzt das frühere
	// apiSecret (dauerhaftes Mandanten-Secret, stand bis hierhin im
	// gerenderten Seitenquelltext JEDES Besuchers) - siehe
	// ensureStorefrontToken()/fetchKernApi() unten fuer die eigentliche
	// Verwendung, und frontend/chat-widget.php
	// ki_berater_ajax_fetch_storefront_token() fuer die serverseitige
	// Ausstellung (das Secret selbst bleibt dort, verlaesst den Server nie).
	// BUGFIX (Befund Infrastruktur 11.10.2026, S2): bewusst KEINE Nonce mehr
	// (siehe dortiger Docblock) - machte den Abruf vom Seiten-Cache abhaengig,
	// ohne echten Schutzgewinn fuer anonyme Besucher.
	var storefrontTokenAction = config.storefrontTokenAction || 'ki_berater_fetch_storefront_token';
	var ajaxUrl = config.ajaxUrl || '';
	var fetchProductsBySkusAction = config.fetchProductsBySkusAction || 'ki_berater_fetch_products_by_skus';
	var fetchProductsBySkusNonce = config.fetchProductsBySkusNonce || '';
	// DT-103: bestellung_abrufen-Pause, gleiches Muster wie oben.
	var fetchOrderAction = config.fetchOrderAction || 'ki_berater_fetch_order';
	var fetchOrderNonce = config.fetchOrderNonce || '';
	// DT-96: bestellhistorie_abrufen-Pause, gleiches Muster wie oben.
	var fetchBestellhistorieAction = config.fetchBestellhistorieAction || 'ki_berater_fetch_bestellhistorie';
	var fetchBestellhistorieNonce = config.fetchBestellhistorieNonce || '';
	// DT-104: an_mitarbeiter_uebergeben-Bestaetigung, gleiches Muster wie oben.
	var sendUebergabeAction = config.sendUebergabeAction || 'ki_berater_send_uebergabe';
	var sendUebergabeNonce = config.sendUebergabeNonce || '';
	// DT-104: entscheidet, ob renderUebergabeBestaetigung() ein
	// Kontaktformular zeigt (Gast) oder die Konto-E-Mail als bereits
	// bekannt voraussetzt (eingeloggt) - siehe dortigen Docblock.
	var isLoggedIn = !! config.isLoggedIn;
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

	// Auftrag "Widget Phase 1" Teil A Punkt 3 (06.10.2026, V2 "Zahlen und
	// Preise nach Shop-/WooCommerce-Einstellung, nicht nach Widget-Sprache"):
	// dieselben vier Werte, aus denen WooCommerce's eigenes wc_price() seine
	// Formatierung baut - siehe frontend/chat-widget.php fuer die Herkunft.
	// Fallbacks spiegeln WooCommerce's eigene Standardwerte (EUR, rechts mit
	// Leerzeichen, Komma/Punkt, 2 Nachkommastellen).
	var currencySymbol = config.currencySymbol || '€';
	var currencyPosition = config.currencyPosition || 'right_space';
	var currencyDecimalSeparator = config.currencyDecimalSeparator || ',';
	var currencyThousandSeparator = config.currencyThousandSeparator || '.';
	var currencyDecimals =
		typeof config.currencyDecimals === 'number' ? config.currencyDecimals : 2;

	// Auftrag "Widget Phase 1" Teil A Punkt 2 (06.10.2026, V6 a): leerer
	// String, wenn keine Datenschutz-Seite in den WordPress-Einstellungen
	// hinterlegt ist (siehe chat-widget.php) - buildWidget() unten laesst
	// den Link dann ganz weg statt auf einen festen Slug zurueckzufallen.
	var privacyPolicyUrl = config.privacyPolicyUrl || '';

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
	// DT-104 (Entscheidung DT 24.10.2026) - siehe renderUebergabeBestaetigung()/
	// sendUebergabe() unten.
	var STR_UEBERGABE_SUMMARY_INTRO =
		strings.uebergabeSummaryIntro || 'This would be forwarded to our team - you can still edit it:';
	var STR_UEBERGABE_PURPOSE_NOTE =
		strings.uebergabePurposeNote || 'This message will be sent by email to our shop.';
	var STR_UEBERGABE_CONTACT_HEADING = strings.uebergabeContactHeading || 'How can we reach you?';
	var STR_UEBERGABE_EMAIL_LABEL = strings.uebergabeEmailLabel || 'Email address (required)';
	var STR_UEBERGABE_PHONE_LABEL = strings.uebergabePhoneLabel || 'Phone number (optional)';
	var STR_UEBERGABE_SEND_BUTTON = strings.uebergabeSendButton || 'Yes, send now';
	var STR_UEBERGABE_CANCEL_BUTTON = strings.uebergabeCancelButton || 'No, not now';
	var STR_UEBERGABE_SUCCESS_PREFIX =
		strings.uebergabeSuccessPrefix || 'Sent - the reply will arrive by email at ';
	var STR_UEBERGABE_FAILURE_PREFIX =
		strings.uebergabeFailurePrefix || 'Sending failed. Please contact us directly instead: ';
	var STR_UEBERGABE_INVALID_EMAIL_ERROR =
		strings.uebergabeInvalidEmailError || 'Please enter a valid email address.';
	// Werden als bereits lokalisierter tool_result-Hinweis an die Kern-API
	// durchgereicht (siehe continueAgentLoopForUebergabe() unten), NICHT nur
	// im Widget angezeigt.
	var STR_UEBERGABE_DECLINED_HINT = strings.uebergabeDeclinedHint || 'The customer chose not to send this.';
	var STR_UEBERGABE_LIMIT_REACHED_HINT =
		strings.uebergabeLimitReachedHint ||
		'Only one handover is allowed per conversation; a handover was already sent earlier in this chat.';
	var STR_DEFAULT_WIDGET_TITLE = strings.defaultWidgetTitle || 'Ask Nori';
	// Auftrag "Widget Phase 2" (06.10.2026, V5 "sichtbare KI-Kennzeichnung
	// bleibt") - NEU, siehe Modul-Docstring/chat-widget.php.
	var STR_PANEL_SUBTITLE = strings.panelSubtitle || 'AI assistant for this catalog';
	var STR_FOOTER_AI_DISCLOSURE = strings.footerAiDisclosure || 'Responses are generated by an AI.';
	// Auftrag "Widget Phase 3a" Punkt 1 (06.10.2026) - siehe renderProductCard().
	var STR_IN_STOCK = strings.inStock || 'In stock';
	// Punkt 2 - echte produkte_suchen-Trefferzahl in der Denkspur, mit
	// Mehrzahlform (siehe formatSearchHitsLabel() unten). KEIN zusammengesetzter
	// Satz aus der Kern-API (die liefert nur die Zahl, siehe handleStreamEvent()) -
	// beide Formen kommen vollstaendig uebersetzt aus WordPress.
	var STR_SEARCH_HITS_ONE = strings.searchHitsOne || '1 match checked';
	var STR_SEARCH_HITS_OTHER = strings.searchHitsOther || '%d matches checked';
	// Punkt 3a - "Das habe ich verstanden"-Chipbox, reine Anzeige (kein
	// Entfernen, siehe Auftrag Punkt 3b, zurueckgestellt).
	var STR_WISHES_BOX_LABEL = strings.wishesBoxLabel || 'What I understood:';
	var STR_PRICE_UP_TO = strings.priceUpTo || 'up to %s';
	var STR_PRICE_FROM = strings.priceFrom || 'from %s';
	var STR_PRICE_BETWEEN = strings.priceBetween || '%1$s–%2$s';

	var CONSENT_STORAGE_KEY = 'ki_berater_consent_given';

	// Folgeauftrag "Konfigurierbarer Widget-Titel" - siehe Modul-Docstring.
	// Gilt sofort beim ersten Rendern, bevor fetchTenantConfig() eintrifft.
	//
	// KORREKTUR Auftrag "Widget Phase 1" Teil A Punkt 1 (06.10.2026): war
	// bisher hartcodiert 'Beratung starten' (Deutsch, exakt der Datenbank-
	// Default aus db/schema.sql/admin/tenant_registration.py) - jetzt
	// uebersetzbarer englischer Quelltext wie alle anderen STR_*-Werte.
	//
	// KORREKTUR Auftrag "Widget Phase 1 Teil 1" (06.10.2026): der
	// Datenbank-Default liefert seit der zugehoerigen Migration NULL statt
	// eines hartcodierten Strings, wenn der Haendler nichts gesetzt hat
	// (admin/tenant_registration.py) - fetchTenantConfig() ueberschreibt
	// diesen Wert hier deshalb NICHT mehr automatisch auf jedem Shop,
	// sondern laesst ihn jetzt tatsaechlich dauerhaft stehen, solange kein
	// eigener Titel gesetzt ist (siehe updateWidgetTitle() unten,
	// "leerer/fehlender Wert laesst DEFAULT_WIDGET_TITEL unangetastet" -
	// das war VORHER nur eine theoretische Absicherung, tritt jetzt beim
	// Normalfall "kein eigener Titel" tatsaechlich ein).
	//
	// KORREKTUR DT-124 (Entscheidung DT im Chat, 26.10.2026): der Quelltext
	// "Start assistant" wird durch "Ask Nori" ersetzt - der Assistent
	// bekommt einen Standardnamen. Bestandsschutz unveraendert: ein bereits
	// gesetzter eigener Titel bleibt unberuehrt.
	var DEFAULT_WIDGET_TITEL = STR_DEFAULT_WIDGET_TITLE;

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

	// DT-75 (Entscheidung DT 12.10.2026, Korrektur ueber
	// core/tracking/konversation.py): die vom Server vergebene
	// Gespraechskennung - null bei der allerersten Nachricht eines neuen
	// Gespraechs. Wird bei JEDEM Aufruf von POST /agent/turn bzw. POST
	// /agent/continue-with-live-data mitgeschickt UND danach IMMER durch
	// result.konversation_id aus der Antwort ersetzt (gleiches Prinzip wie
	// messages oben) - die Kern-API, NICHT dieses Widget, entscheidet
	// serverseitig, welche Kundennachrichten-Position das ist (Sicherheits-
	// korrektur: eine rein aus messages abgeleitete Position liess sich vom
	// Browser aus faelschen und umging damit Guthaben-/Monatsgrenzen-
	// Pruefung vollstaendig).
	var konversationId = null;

	// DT-102 (siehe Modul-Docstring, "ZWEI-AGENTEN-ROUTER"): welcher Agent
	// die letzte Kundennachricht beantwortet hat - null bei neuem Gespraech/
	// aelterer gespeicherter Sitzung ohne das Feld, gleiches Round-Trip-
	// Prinzip wie konversationId oben.
	var letzterAgent = null;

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

	// DT-103: gleiches Prinzip wie MAX_LIVE_DATA_ROUNDS oben, fuer
	// "benoetigt_bestelldaten"-Runden (bestellung_abrufen).
	var MAX_ORDER_LOOKUP_ROUNDS = 5;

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
	 * 'X-Storefront-Token' fuer die Authentifizierung, siehe
	 * fetchKernApi()/alle uebrigen Kern-API-Aufrufe hier in dieser Datei) -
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

	// DT-45: zwischengespeichertes Storefront-Token + Ablaufzeitpunkt (ms
	// seit Epoche) - siehe ensureStorefrontToken()/fetchKernApi() unten.
	var storefrontToken = null;
	var storefrontTokenExpiresAtMs = 0;
	// Laufender Abruf-Promise, falls gerade einer unterwegs ist - verhindert,
	// dass zwei nahezu gleichzeitige Aufrufer (z. B. fetchTenantConfig() beim
	// Widget-Aufbau UND ein kurz danach folgender fetchGreeting()-Aufruf)
	// zwei parallele admin-ajax.php-Anfragen fuer dasselbe Token ausloesen.
	var storefrontTokenFetchPromise = null;
	// Vorlauf, ab dem ein eigentlich noch gueltiges Token vorsorglich erneuert
	// wird, BEVOR es tatsaechlich abgelaufen ist (TTL serverseitig 15 Minuten,
	// siehe core/tenant/storefront_token.py) - Vorschlag ohne belegte
	// Notwendigkeit, wie die TTL selbst, siehe VORSCHLAG-DT-45-plugin-
	// storefront-token-2026-10-10.md.
	var STOREFRONT_TOKEN_VORLAUF_MS = 30000;

	/**
	 * DT-45: liefert ein gueltiges Storefront-Token als Promise - aus dem
	 * Zwischenspeicher, falls dieser noch genug Vorlauf hat (siehe
	 * STOREFRONT_TOKEN_VORLAUF_MS oben), sonst per frischem Abruf ueber
	 * frontend/chat-widget.php ki_berater_ajax_fetch_storefront_token()
	 * (admin-ajax.php-Antworten werden von keinem Seiten-Cache-Plugin/CDN
	 * mitgecacht, loest damit das im Auftrag benannte Caching-Problem
	 * strukturell). forceRefresh=true (siehe fetchKernApi() unten) ignoriert
	 * einen eigentlich noch als gueltig geltenden Zwischenspeicher - fuer den
	 * Fall, dass die Kern-API ein lokal noch "gueltig" geglaubtes Token
	 * trotzdem ablehnt (Uhrzeit-Abweichung, ein lange im Hintergrund
	 * liegender Tab).
	 */
	function ensureStorefrontToken( forceRefresh ) {
		var hatGenugVorlauf = storefrontToken && ( storefrontTokenExpiresAtMs - Date.now() ) > STOREFRONT_TOKEN_VORLAUF_MS;
		if ( hatGenugVorlauf && ! forceRefresh ) {
			return Promise.resolve( storefrontToken );
		}
		if ( storefrontTokenFetchPromise && ! forceRefresh ) {
			return storefrontTokenFetchPromise;
		}

		storefrontTokenFetchPromise = fetch(
			ajaxUrl + '?action=' + storefrontTokenAction
		).then( function ( response ) {
			return response.json();
		} ).then( function ( result ) {
			storefrontTokenFetchPromise = null;
			if ( ! result.success ) {
				throw new Error( 'Storefront token fetch failed.' );
			}
			storefrontToken = result.data.token;
			storefrontTokenExpiresAtMs = new Date( result.data.gueltigBis ).getTime();
			return storefrontToken;
		}, function ( error ) {
			storefrontTokenFetchPromise = null;
			throw error;
		} );
		return storefrontTokenFetchPromise;
	}

	/**
	 * DT-45: gemeinsame Grundlage fuer JEDEN der sechs Kern-API-Aufrufe
	 * dieser Datei (ersetzt den bisherigen, an jeder Stelle wiederholten
	 * 'X-Tenant-Secret': apiSecret-Header). Holt zuerst ein gueltiges
	 * Storefront-Token (siehe ensureStorefrontToken() oben), fuehrt dann den
	 * eigentlichen fetch() aus - bei einer 401-Antwort GENAU EIN erneuter
	 * Versuch mit einem zwangsweise frisch geholten Token (kein Zaehler, kein
	 * weiterer Versuch danach: ein zweites 401 laeuft normal in die jeweils
	 * schon bestehende Fehlerbehandlung des Aufrufers, siehe Modul-Docstring
	 * "SERVER-SENT EVENTS"/handleSendMessage()). Deckt sowohl ein lokal zu
	 * optimistisch gehaltenes Token (Uhrzeit-Abweichung) als auch einen
	 * lange im Hintergrund liegenden Tab ab, OHNE einen eigenen Hintergrund-
	 * Timer verwalten zu muessen.
	 */
	function fetchKernApi( url, method, body ) {
		function performFetch( token ) {
			var headers = { 'X-Storefront-Token': token };
			var init = { method: method || 'GET', headers: headers };
			if ( body !== undefined ) {
				headers[ 'Content-Type' ] = 'application/json';
				init.body = JSON.stringify( body );
			}
			return fetch( url, init );
		}

		return ensureStorefrontToken( false ).then( performFetch ).then( function ( response ) {
			if ( response.status !== 401 ) {
				return response;
			}
			return ensureStorefrontToken( true ).then( performFetch );
		} );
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
		return fetchKernApi( url, 'POST', body ).then( function ( response ) {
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
	 * DT-102 (siehe Modul-Docstring, "ZWEI-AGENTEN-ROUTER"): POST /chat/turn
	 * (admin/chat.py) ERSETZT das frueher hier aufgerufene POST /agent/turn -
	 * EIN einheitlicher Eintrittspunkt fuer JEDE neue Kundennachricht,
	 * unabhaengig davon, welcher Agent am Ende antwortet. Schickt tenant_id +
	 * messages (verfuegbare_subcategories bewusst weggelassen - wird
	 * serverseitig aus tenant_id geladen, siehe admin/agent.py Modul-
	 * Docstring, "einfacherer Vertrag") PLUS produktseiten_external_category_ids
	 * (Folgeauftrag "Token-Reduktion Systemprompt" TEIL A, nur fuer den
	 * Beratung-Zweig relevant, admin/chat.py ignoriert das Feld sonst) -
	 * leeres Array auf jeder Nicht-Produktseite. PLUS seiten_sprache (Auftrag
	 * "Sprachfallback fuer erste Antwort...", siehe oben) UND letzter_agent
	 * (siehe Variablendeklaration oben - null bei der allerersten Nachricht
	 * eines neuen Gespraechs/einer aelteren gespeicherten Sitzung). onEvent
	 * wird fuer JEDES Zwischenereignis aufgerufen (siehe handleSendMessage()),
	 * das Promise-Ergebnis bleibt {status, agent, antwort_text, empfehlungen,
	 * skus, messages, ...} - siehe admin/chat.py ChatTurnResponse.
	 */
	function callAgentTurn( currentMessages, onEvent ) {
		return streamAgentEndpoint(
			apiUrl + '/chat/turn',
			{
				tenant_id: tenantId,
				messages: currentMessages,
				letzter_agent: letzterAgent,
				produktseiten_external_category_ids: productPageCategoryIds,
				seiten_sprache: seitenSprache,
				// DT-75: siehe Variablendeklaration oben - null bei der
				// allerersten Nachricht eines neuen Gespraechs.
				konversation_id: konversationId,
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
				// DT-75: dieselbe Kennung wie beim vorausgegangenen
				// callAgentTurn() - diese Fortsetzung ist technisch ein
				// ZWEITER Aufruf fuer DIESELBE Kundennachricht, admin/agent.py
				// behandelt das serverseitig entsprechend
				// (ist_fortsetzung_bestehender_zug).
				konversation_id: konversationId,
			},
			onEvent
		);
	}

	/**
	 * DT-103 (Entscheidung DT 19.10.2026): POST /agent/continue-with-order-data
	 * (admin/agent.py) - setzt eine durch bestellung_abrufen pausierte Runde
	 * fort. Gegenstueck zu callAgentContinueWithLiveData() oben, aber GENAU
	 * eines von bestellung/fehlermeldung wird mitgeschickt (siehe
	 * fetchOrder() unten) - die Kern-API validiert das (admin/agent.py
	 * AgentContinueWithOrderRequest), ein Verstoss waere ein Client-Bug.
	 */
	function callAgentContinueWithOrderData( currentMessages, bestellung, fehlermeldung, onEvent ) {
		return streamAgentEndpoint(
			apiUrl + '/agent/continue-with-order-data',
			{
				tenant_id: tenantId,
				messages: currentMessages,
				bestellung: bestellung,
				fehlermeldung: fehlermeldung,
				produktseiten_external_category_ids: productPageCategoryIds,
				seiten_sprache: seitenSprache,
				konversation_id: konversationId,
			},
			onEvent
		);
	}

	/**
	 * DT-102 (siehe Modul-Docstring, "ZWEI-AGENTEN-ROUTER" - PAUSE-WEITERLEITUNG):
	 * Service-Gegenstueck zu callAgentContinueWithOrderData() oben - POST
	 * /service-agent/continue-with-order-data (admin/service_agent.py) statt
	 * /agent/continue-with-order-data, sonst IDENTISCHER Vertrag (genau
	 * eines von bestellung/fehlermeldung). KEIN produktseiten_external_category_ids -
	 * admin/service_agent.py ServiceAgentContinueWithOrderRequest kennt das
	 * Feld nicht (der Service-Agent kennt keine Subkategorien).
	 */
	function callServiceAgentContinueWithOrderData( currentMessages, bestellung, fehlermeldung, onEvent ) {
		return streamAgentEndpoint(
			apiUrl + '/service-agent/continue-with-order-data',
			{
				tenant_id: tenantId,
				messages: currentMessages,
				bestellung: bestellung,
				fehlermeldung: fehlermeldung,
				seiten_sprache: seitenSprache,
				konversation_id: konversationId,
			},
			onEvent
		);
	}

	/**
	 * DT-96 (Entscheidung DT 23.10.2026): POST /agent/continue-with-bestellhistorie
	 * (admin/agent.py) - setzt eine durch bestellhistorie_abrufen pausierte
	 * Runde fort. Gegenstueck zu callAgentContinueWithOrderData() oben, aber
	 * GENAU eines von bestellungen/fehlermeldung wird mitgeschickt (siehe
	 * fetchBestellhistorie() unten) - bestellungen=[] ist dabei KEIN Fehler
	 * (siehe admin/agent.py AgentContinueWithBestellhistorieRequest).
	 */
	function callAgentContinueWithBestellhistorie( currentMessages, bestellungen, fehlermeldung, onEvent ) {
		return streamAgentEndpoint(
			apiUrl + '/agent/continue-with-bestellhistorie',
			{
				tenant_id: tenantId,
				messages: currentMessages,
				bestellungen: bestellungen,
				fehlermeldung: fehlermeldung,
				produktseiten_external_category_ids: productPageCategoryIds,
				seiten_sprache: seitenSprache,
				konversation_id: konversationId,
			},
			onEvent
		);
	}

	/**
	 * DT-96: Service-Gegenstueck zu callAgentContinueWithBestellhistorie()
	 * oben - POST /service-agent/continue-with-bestellhistorie statt
	 * /agent/continue-with-bestellhistorie, sonst identischer Vertrag
	 * (gleiches Prinzip wie callServiceAgentContinueWithOrderData() oben).
	 */
	function callServiceAgentContinueWithBestellhistorie( currentMessages, bestellungen, fehlermeldung, onEvent ) {
		return streamAgentEndpoint(
			apiUrl + '/service-agent/continue-with-bestellhistorie',
			{
				tenant_id: tenantId,
				messages: currentMessages,
				bestellungen: bestellungen,
				fehlermeldung: fehlermeldung,
				seiten_sprache: seitenSprache,
				konversation_id: konversationId,
			},
			onEvent
		);
	}

	/**
	 * DT-104 (Entscheidung DT 24.10.2026): POST /agent/continue-with-uebergabe
	 * (admin/agent.py) - setzt eine durch an_mitarbeiter_uebergeben
	 * pausierte Runde fort. ergebnis kommt bereits FERTIG aus
	 * renderUebergabeBestaetigung()/sendUebergabe() (siehe dortige
	 * Docblocks) - diese Funktion schickt es nur unveraendert weiter.
	 */
	function callAgentContinueWithUebergabe( currentMessages, ergebnis, onEvent ) {
		return streamAgentEndpoint(
			apiUrl + '/agent/continue-with-uebergabe',
			{
				tenant_id: tenantId,
				messages: currentMessages,
				ergebnis: ergebnis,
				produktseiten_external_category_ids: productPageCategoryIds,
				seiten_sprache: seitenSprache,
				konversation_id: konversationId,
			},
			onEvent
		);
	}

	/**
	 * DT-104: Service-Gegenstueck zu callAgentContinueWithUebergabe() oben -
	 * POST /service-agent/continue-with-uebergabe statt
	 * /agent/continue-with-uebergabe, sonst identischer Vertrag.
	 */
	function callServiceAgentContinueWithUebergabe( currentMessages, ergebnis, onEvent ) {
		return streamAgentEndpoint(
			apiUrl + '/service-agent/continue-with-uebergabe',
			{
				tenant_id: tenantId,
				messages: currentMessages,
				ergebnis: ergebnis,
				seiten_sprache: seitenSprache,
				konversation_id: konversationId,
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
		return fetchKernApi( apiUrl + '/agent/feedback', 'POST', {
			tenant_id: tenantId,
			subcategory_ids: subcategoryIds,
			hilfreich: hilfreich,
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
		return fetchKernApi( apiUrl + '/agent/feedback/kontext', 'POST', {
			tenant_id: tenantId,
			subcategory_ids: subcategoryIds,
			anfrage: anfrage,
			gezeigte_produkte: gezeigteProdukte,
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
		return fetchKernApi( apiUrl + '/tenants/me?tenant_id=' + encodeURIComponent( tenantId ) ).then( function ( response ) {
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
		return fetchKernApi( apiUrl + '/agent/greeting?tenant_id=' + encodeURIComponent( tenantId ) ).then( function ( response ) {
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
	 * DT-103 (Entscheidung DT 19.10.2026): WP-AJAX ki_berater_ajax_fetch_order()
	 * (siehe frontend/chat-widget.php) - Gegenstueck zu fetchProductsBySkus()
	 * oben, fuer die bestellung_abrufen-Pause (result.bestellnummer bei
	 * status "benoetigt_bestelldaten"). Liefert bei Erfolg
	 * { bestellung: {...} }, bei jedem Fehlschlag (Berechtigung, fehlender
	 * Login ODER Rate-Limit - das Plugin unterscheidet das bewusst NICHT
	 * nach aussen, siehe dortiger Docblock) { fehlermeldung: string } - NIE
	 * eine Ablehnung dieses Promise fuer einen "normalen"
	 * Berechtigungsfehlschlag, damit continueAgentLoop() die Fehlermeldung
	 * regulaer als tool_result an die Kern-API weiterreichen kann (siehe
	 * callAgentContinueWithOrderData()), statt den gesamten Gespraechszug
	 * mit einem JS-Fehler abzubrechen.
	 *
	 * BUGFIX (Entscheidung DT 23.10.2026, "nur nach Login Auskunft"): kein
	 * email-Parameter mehr - der Gast-Pfad (Bestellnummer + E-Mail statt
	 * Login) entfaellt ERSATZLOS (siehe frontend/chat-widget.php
	 * ki_berater_ajax_fetch_order()).
	 */
	function fetchOrder( bestellnummer ) {
		var params = new URLSearchParams();
		params.set( 'action', fetchOrderAction );
		params.set( 'nonce', fetchOrderNonce );
		params.set( 'bestellnummer', bestellnummer || '' );

		return fetch( ajaxUrl + '?' + params.toString() )
			.then( function ( response ) {
				return response.json().then( function ( body ) {
					if ( ! response.ok || ! body.success ) {
						return { fehlermeldung: ( body.data && body.data.message ) || STR_GENERIC_ERROR_RETRY };
					}
					return { bestellung: body.data.bestellung };
				} );
			} );
	}

	/**
	 * DT-96 (Entscheidung DT 23.10.2026): WP-AJAX
	 * ki_berater_ajax_fetch_bestellhistorie() (siehe frontend/chat-widget.php) -
	 * Gegenstueck zu fetchOrder() oben, fuer die bestellhistorie_abrufen-Pause
	 * (status "benoetigt_bestellhistorie") - KEIN Parameter noetig (anders
	 * als fetchOrder(), das Plugin ermittelt alles aus dem eingeloggten
	 * Account). Liefert bei Erfolg { bestellungen: [...] } (ggf. LEER -
	 * siehe PHP-Handler-Docblock, das ist kein Fehler), bei jedem
	 * Fehlschlag (fehlender Login ODER Rate-Limit) { fehlermeldung: string } -
	 * NIE eine Ablehnung dieses Promise, gleiches Prinzip wie fetchOrder().
	 */
	function fetchBestellhistorie() {
		var params = new URLSearchParams();
		params.set( 'action', fetchBestellhistorieAction );
		params.set( 'nonce', fetchBestellhistorieNonce );

		return fetch( ajaxUrl + '?' + params.toString() )
			.then( function ( response ) {
				return response.json().then( function ( body ) {
					if ( ! response.ok || ! body.success ) {
						return { fehlermeldung: ( body.data && body.data.message ) || STR_GENERIC_ERROR_RETRY };
					}
					return { bestellungen: body.data.bestellungen };
				} );
			} );
	}

	/**
	 * DT-104 (Entscheidung DT 24.10.2026): WP-AJAX ki_berater_ajax_send_uebergabe()
	 * (siehe frontend/chat-widget.php) - fuehrt den tatsaechlichen E-Mail-
	 * Versand aus, NACH der Kundenbestaetigung (renderUebergabeBestaetigung()
	 * unten). NIE eine Ablehnung dieses Promise (gleiches Prinzip wie
	 * fetchOrder()/fetchBestellhistorie()) - jeder Fehlschlag (Validierung,
	 * Rate-Limit, Versandfehler) kommt als { versendet: false, hinweis }
	 * zurueck, damit der Aufrufer einheitlich behandeln kann.
	 */
	function sendUebergabe( zusammenfassung, kontaktadresse, telefon ) {
		var body = new URLSearchParams();
		body.set( 'action', sendUebergabeAction );
		body.set( 'nonce', sendUebergabeNonce );
		body.set( 'zusammenfassung', zusammenfassung || '' );
		// DT-104-Sicherheitsnachtrag (Befund 1, unabhaengige Pruefung
		// 24.10.2026): ki_berater_ajax_send_uebergabe() verlangt das jetzt,
		// um bei der Kern-API nachzuweisen, dass hier tatsaechlich eine
		// echte an_mitarbeiter_uebergeben-Pause stattgefunden hat - siehe
		// dortigen Docblock.
		body.set( 'konversation_id', konversationId || '' );
		if ( kontaktadresse ) {
			body.set( 'kontaktadresse', kontaktadresse );
		}
		if ( telefon ) {
			body.set( 'telefon', telefon );
		}

		return fetch( ajaxUrl, { method: 'POST', body: body } )
			.then( function ( response ) {
				return response.json().then( function ( result ) {
					if ( ! response.ok || ! result.success ) {
						return {
							versendet: false,
							hinweis: ( result.data && result.data.message ) || STR_GENERIC_ERROR_RETRY,
						};
					}
					return { versendet: true, kontaktadresse: result.data.kontaktadresse };
				} );
			} )
			.catch( function () {
				return { versendet: false, hinweis: STR_GENERIC_ERROR_RETRY };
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
	 * Auftrag "Widget Phase 2" Punkt 1 (06.10.2026, V1): Kontrastableitung -
	 * fehlte bisher komplett, Text auf --kb-widget-primary war ueberall hart
	 * #fff (chat-widget.css) - bei einer hellen Theme-Hauptfarbe waere das
	 * unlesbar gewesen. parseColorToRgb() akzeptiert sowohl das von
	 * getComputedStyle() gelieferte "rgb(r, g, b)"-Format als auch den
	 * literalen Hex-Fallback ('#2c3e50', siehe readThemeDesignValues()).
	 */
	function parseColorToRgb( colorString ) {
		var hexMatch = colorString.match( /^#([0-9a-f]{3}|[0-9a-f]{6})$/i );
		if ( hexMatch ) {
			var hex = hexMatch[ 1 ];
			if ( hex.length === 3 ) {
				hex = hex[ 0 ] + hex[ 0 ] + hex[ 1 ] + hex[ 1 ] + hex[ 2 ] + hex[ 2 ];
			}
			return {
				r: parseInt( hex.substr( 0, 2 ), 16 ),
				g: parseInt( hex.substr( 2, 2 ), 16 ),
				b: parseInt( hex.substr( 4, 2 ), 16 ),
			};
		}
		var rgbMatch = colorString.match( /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i );
		if ( rgbMatch ) {
			return { r: parseInt( rgbMatch[ 1 ], 10 ), g: parseInt( rgbMatch[ 2 ], 10 ), b: parseInt( rgbMatch[ 3 ], 10 ) };
		}
		return null;
	}

	/**
	 * WCAG 2.x relative Luminanz/Kontrastverhaeltnis - Standardformel
	 * (https://www.w3.org/TR/WCAG21/#dfn-relative-luminance), hier reduziert
	 * auf GENAU das, was deriveOnPrimaryColor()/die Tests unten brauchen.
	 */
	function srgbChannelToLinear( value ) {
		var c = value / 255;
		return c <= 0.03928 ? c / 12.92 : Math.pow( ( c + 0.055 ) / 1.055, 2.4 );
	}

	function relativeLuminance( rgb ) {
		return (
			0.2126 * srgbChannelToLinear( rgb.r ) +
			0.7152 * srgbChannelToLinear( rgb.g ) +
			0.0722 * srgbChannelToLinear( rgb.b )
		);
	}

	function contrastRatio( luminanceA, luminanceB ) {
		var lighter = Math.max( luminanceA, luminanceB );
		var darker = Math.min( luminanceA, luminanceB );
		return ( lighter + 0.05 ) / ( darker + 0.05 );
	}

	/**
	 * Waehlt Weiss ODER Dunkelgrau als Textfarbe auf der Hauptflaeche -
	 * whichever von beiden den hoeheren Kontrast liefert (nicht blind
	 * Weiss). #1a1a1a statt #000 als "dunkel"-Variante, damit es zur
	 * uebrigen Textfarbe des Widgets passt (.kb-widget color: #1a1a1a).
	 */
	function deriveOnPrimaryColor( rgb ) {
		var primaryLuminance = relativeLuminance( rgb );
		var contrastWithWhite = contrastRatio( primaryLuminance, 1 );
		var contrastWithBlack = contrastRatio( primaryLuminance, relativeLuminance( { r: 26, g: 26, b: 26 } ) );
		return contrastWithWhite >= contrastWithBlack ? '#ffffff' : '#1a1a1a';
	}

	/**
	 * Helle Toenung der Hauptfarbe (Auftrag Punkt 1) - 12% Hauptfarbe auf
	 * 88% Weiss gemischt, fuer Flaechen, die die Theme-Farbe nur dezent
	 * andeuten sollen (Denkspur-Zeile, Bot-Sprechblase), siehe chat-widget.css.
	 * Eigene Mischfunktion statt CSS color-mix() - breitere Browser-
	 * Unterstuetzung, keine neue Abhaengigkeit.
	 */
	function deriveLightTint( rgb ) {
		var mix = function ( channel ) {
			return Math.round( channel * 0.12 + 255 * 0.88 );
		};
		return 'rgb(' + mix( rgb.r ) + ', ' + mix( rgb.g ) + ', ' + mix( rgb.b ) + ')';
	}

	/**
	 * Nachtrag 2 zu "Widget Phase 2" (06.10.2026, 22:47 - ersetzt Teil 2 Nr. 2
	 * des urspruenglichen Auftrags): GESTUFTE Theme-Ableitung statt eines
	 * einzelnen Referenz-Buttons - Farbe/Radius/Schrift kommen aus der ERSTEN
	 * Stufe, die etwas Brauchbares liefert, siehe resolveThemeDesignCandidate()
	 * unten. Frueher (Phase 2) wurde NUR ".single_add_to_cart_button"
	 * gelesen - der steht ausschliesslich auf einer Produkt-Detailseite, auf
	 * jeder anderen Seite griff sofort der feste Fallback. Grundlage: Dirks
	 * Hinweis auf die Loesung bei DT Consent (WordPress-eigene Global-
	 * Styles-Variablen, gestuft).
	 */

	/**
	 * true, wenn colorString tatsaechlich eine sichtbare Farbe beschreibt -
	 * weder leer noch (durchsichtig/transparent), UND parseColorToRgb() sie
	 * verarbeiten kann. Dieselbe Transparenz-Pruefung wie die bisherige
	 * readThemeDesignValues() (Phase 1), nur jetzt fuer jede Stufe
	 * wiederverwendet statt einmalig inline.
	 */
	function isUsableColor( colorString ) {
		if ( ! colorString || colorString === 'transparent' || colorString === 'rgba(0, 0, 0, 0)' ) {
			return false;
		}
		return !! parseColorToRgb( colorString );
	}

	// Stufe 1: Schaltflaechen, die tatsaechlich im DOM stehen (siehe Auftrag) -
	// ERSTE in dieser Reihenfolge, die eine sichtbare Hintergrundfarbe hat,
	// liefert ZUSAETZLICH Radius/Schrift desselben Elements (gehoeren
	// zusammen).
	var THEME_BUTTON_SELECTORS = [
		'.single_add_to_cart_button',
		'.add_to_cart_button',
		'.wp-element-button',
		'.wc-block-components-button',
		'.button.alt',
	];

	function readButtonStageCandidate() {
		for ( var i = 0; i < THEME_BUTTON_SELECTORS.length; i++ ) {
			var el = document.querySelector( THEME_BUTTON_SELECTORS[ i ] );
			if ( ! el ) {
				continue;
			}
			var style = window.getComputedStyle( el );
			if ( isUsableColor( style.backgroundColor ) ) {
				return {
					primaryColor: style.backgroundColor,
					borderRadius: style.borderRadius,
					fontFamily: style.fontFamily,
					stage: 'button',
				};
			}
		}
		return null;
	}

	/**
	 * Stufe 2: WordPress-Global-Styles-Variablen (--wp--preset--color--xyz,
	 * --wp--preset--font-family--xyz), unabhaengig von Seitentyp/WooCommerce -
	 * siehe Rueckmeldung fuer die Messung an echten Themes (Twenty
	 * Twenty-Three/-Four/-Five), die diese Reihenfolge begruendet:
	 * - "primary" existiert NUR in Twenty Twenty-Three, entspricht dort
	 *   aber tatsaechlich der echten Button-Farbe (#9DFF20 = gemessene
	 *   .wp-element-button-Hintergrundfarbe).
	 * - Twenty Twenty-Four/-Five haben KEIN "primary" - dort entspricht
	 *   "contrast" der echten Button-Farbe (#111111 in beiden), WAEHREND
	 *   "accent"/"accent-1" dort tatsaechlich UNGENUTZTE Dekorfarben sind
	 *   (TT4 #cfcabe, TT5 #FFEE58 - keine davon kommt am echten Button vor).
	 * "contrast" steht deshalb bewusst VOR "accent", obwohl der Auftrag
	 * "primary, accent, contrast" nur als Beispiel nennt ("z. B.").
	 */
	var GLOBAL_STYLES_COLOR_SLUGS = [ 'primary', 'contrast', 'accent', 'accent-1', 'secondary' ];

	// Schrift-Preset-Namen sind noch uneinheitlicher als Farbnamen (siehe
	// Rueckmeldung): TT3 "system-font", TT4 "body"/"heading"/
	// "system-sans-serif" - TT5 hat KEINEN dieser Namen (nur die
	// themespezifischen Eigennamen "manrope"/"fira-code", nicht
	// generalisierbar). Diese Stufe liefert deshalb nicht selten NUR die
	// Farbe, keine Schrift - resolveThemeDesignCandidate() unten fuellt eine
	// fehlende Schrift dann mit dem Mockup-v2-Standard auf, OHNE die in
	// dieser Stufe gefundene Farbe zu verwerfen.
	var GLOBAL_STYLES_FONT_SLUGS = [ 'body', 'heading', 'system-font', 'system-sans-serif' ];

	function readCssCustomProperty( name ) {
		var value = window.getComputedStyle( document.documentElement ).getPropertyValue( name );
		return value ? value.trim() : '';
	}

	function readGlobalStylesStageCandidate() {
		var color = null;
		for ( var i = 0; i < GLOBAL_STYLES_COLOR_SLUGS.length; i++ ) {
			var colorCandidate = readCssCustomProperty( '--wp--preset--color--' + GLOBAL_STYLES_COLOR_SLUGS[ i ] );
			if ( isUsableColor( colorCandidate ) ) {
				color = colorCandidate;
				break;
			}
		}
		if ( ! color ) {
			return null;
		}
		var font = null;
		for ( var j = 0; j < GLOBAL_STYLES_FONT_SLUGS.length; j++ ) {
			var fontCandidate = readCssCustomProperty( '--wp--preset--font-family--' + GLOBAL_STYLES_FONT_SLUGS[ j ] );
			if ( fontCandidate ) {
				font = fontCandidate;
				break;
			}
		}
		// WordPress' Global Styles kennen KEIN Radius-Preset (siehe
		// Rueckmeldung) - liest den Radius hilfsweise von einem generischen
		// Button-Element, falls eines im DOM steht (auch wenn Stufe 1 dort
		// schon erfolglos war, z. B. weil der Hintergrund dort transparent
		// ist - der Radius selbst kann trotzdem brauchbar sein). null bleibt
		// null, falls gar kein solches Element existiert -
		// resolveThemeDesignCandidate() setzt dann den Mockup-v2-Standard ein.
		var radiusEl = document.querySelector( '.wp-element-button, .wc-block-components-button, button' );
		var radius = radiusEl ? window.getComputedStyle( radiusEl ).borderRadius : null;
		return { primaryColor: color, borderRadius: radius, fontFamily: font, stage: 'global-styles' };
	}

	// Stufe 3: allgemeine Selektoren (siehe Auftrag) - "a" liefert bewusst
	// die TEXTfarbe (color), nicht den (meist transparenten) Hintergrund,
	// alle anderen die Hintergrundfarbe wie bei Stufe 1.
	var GENERIC_COLOR_SOURCES = [
		{ selector: 'input[type="submit"]', property: 'backgroundColor' },
		{ selector: '.button', property: 'backgroundColor' },
		{ selector: 'a', property: 'color' },
	];

	function readGenericStageCandidate() {
		for ( var i = 0; i < GENERIC_COLOR_SOURCES.length; i++ ) {
			var source = GENERIC_COLOR_SOURCES[ i ];
			var el = document.querySelector( source.selector );
			if ( ! el ) {
				continue;
			}
			var style = window.getComputedStyle( el );
			var color = style[ source.property ];
			if ( isUsableColor( color ) ) {
				return { primaryColor: color, borderRadius: style.borderRadius, fontFamily: style.fontFamily, stage: 'generic' };
			}
		}
		return null;
	}

	// Stufe 4: fester Standard aus Mockup v2 (siehe Auftrag) - Radius 10px
	// (nicht mehr der vorherige 8px-Fallback aus Phase 1/2: der Auftrag
	// nennt 10px als Mockup-v2-Wert, "Beispielshop"-Theme, siehe Phase-2-
	// Rueckmeldung/Theme-Vergleichsscreenshot).
	var FALLBACK_PRIMARY = '#2f5d50';
	var FALLBACK_RADIUS = '10px';
	var FALLBACK_FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

	/**
	 * Jede Stufe nur, wenn die vorige NICHTS Brauchbares liefert (siehe
	 * Auftrag) - Farbe entscheidet, welche Stufe "gewinnt", Radius/Schrift
	 * werden JE FELD unabhaengig mit dem Mockup-v2-Standard aufgefuellt,
	 * falls die gewinnende Stufe sie nicht mitliefert (Hauptfall: Stufe 2
	 * findet eine Farbe, aber keine passende Schrift-Preset-Variable, siehe
	 * readGlobalStylesStageCandidate()) - "stage" bleibt dabei die der
	 * FARB-Quelle, auch wenn Radius/Schrift einzeln vom Standard aufgefuellt
	 * wurden.
	 */
	function resolveThemeDesignCandidate() {
		var candidate =
			readButtonStageCandidate() ||
			readGlobalStylesStageCandidate() ||
			readGenericStageCandidate() || {
				primaryColor: FALLBACK_PRIMARY,
				borderRadius: FALLBACK_RADIUS,
				fontFamily: FALLBACK_FONT,
				stage: 'fallback',
			};
		return {
			primaryColor: candidate.primaryColor || FALLBACK_PRIMARY,
			borderRadius: candidate.borderRadius || FALLBACK_RADIUS,
			fontFamily: candidate.fontFamily || FALLBACK_FONT,
			stage: candidate.stage,
		};
	}

	// "Kein Flackern zwischen Seiten" (siehe Auftrag): der erste erfolgreich
	// abgeleitete Satz wird fuer den Besuch gemerkt (sessionStorage, reine
	// Gestaltungswerte, siehe V6-Test unten) und auf allen weiteren Seiten
	// desselben Besuchs verwendet, SOLANGE keine hoehere Stufe (kleinere
	// Rang-Zahl) etwas liefert - siehe pickMemoizedDesignCandidate().
	// Gab es diese Erinnerung vorher? NEIN - readThemeDesignValues() lief
	// bisher auf JEDER Seite komplett neu, ohne jede Persistenz (siehe
	// Rueckmeldung).
	var DESIGN_CACHE_STORAGE_KEY = 'ki_berater_design_cache';
	var DESIGN_STAGE_RANK = { button: 1, 'global-styles': 2, generic: 3, fallback: 4 };

	function loadCachedDesignCandidate() {
		try {
			var raw = window.sessionStorage.getItem( DESIGN_CACHE_STORAGE_KEY );
			return raw ? JSON.parse( raw ) : null;
		} catch ( error ) {
			return null;
		}
	}

	function storeCachedDesignCandidate( candidate ) {
		try {
			window.sessionStorage.setItem( DESIGN_CACHE_STORAGE_KEY, JSON.stringify( candidate ) );
		} catch ( error ) {
			// Speichern fehlgeschlagen (z. B. Privacy-Modus/voller Storage) -
			// kein Fehler fuer den Endkunden, nur kein Merken ueber die
			// aktuelle Seite hinaus (gleiches Prinzip wie storeSession()).
		}
	}

	/**
	 * Reine Entscheidungsfunktion (kein DOM-Zugriff, daher fuer Node-Tests
	 * exportiert) - cachedCandidate gewinnt, wenn er existiert UND seine
	 * Stufe GLEICH GUT ODER BESSER ist (kleinere Rang-Zahl) als die gerade
	 * auf dieser Seite aufgeloeste Stufe. Eine cachedCandidate mit einer
	 * unbekannten/fehlenden stage (z. B. ein aus einer frueheren Fassung
	 * stammender, anders geformter Cache-Eintrag) gewinnt NIE - dann zaehlt
	 * resolvedCandidate.
	 */
	function pickMemoizedDesignCandidate( cachedCandidate, resolvedCandidate ) {
		if (
			cachedCandidate &&
			DESIGN_STAGE_RANK[ cachedCandidate.stage ] &&
			DESIGN_STAGE_RANK[ cachedCandidate.stage ] <= DESIGN_STAGE_RANK[ resolvedCandidate.stage ]
		) {
			return cachedCandidate;
		}
		return resolvedCandidate;
	}

	/**
	 * Auftrag "Nachbesserung: Kontrast der Chips..." (07.10.2026) Teil A -
	 * "fit()" aus dem Mockup v2 (BEITRAG-widget-mockup-v2-quelltext-
	 * 2026-10-05.html, weiterhin nicht im Repo - siehe Rueckmeldung,
	 * eigene Nachbildung anhand der vorhandenen WCAG-Bausteine
	 * relativeLuminance()/contrastRatio()): dunkelt rgb SCHRITTWEISE ab
	 * (92% je Schritt), bis minRatio gegen backgroundRgb erreicht ist -
	 * 40 Schritte reichen aus, um JEDE Ausgangsfarbe auf nahezu Schwarz zu
	 * bringen (0.92^40 ≈ 0.036 je Kanal), garantiert also Terminierung
	 * OHNE separaten "sonst Schwarz"-Sonderfall.
	 */
	function fitPrimaryForContrast( rgb, backgroundRgb, minRatio ) {
		var backgroundLuminance = relativeLuminance( backgroundRgb );
		var candidate = rgb;
		var steps = 0;
		while ( contrastRatio( relativeLuminance( candidate ), backgroundLuminance ) < minRatio && steps < 40 ) {
			candidate = {
				r: Math.max( 0, Math.round( candidate.r * 0.92 ) ),
				g: Math.max( 0, Math.round( candidate.g * 0.92 ) ),
				b: Math.max( 0, Math.round( candidate.b * 0.92 ) ),
			};
			steps++;
		}
		return 'rgb(' + candidate.r + ', ' + candidate.g + ', ' + candidate.b + ')';
	}

	/**
	 * Teil A Punkt 2 (Dirks Reihenfolge, wortgetreu): ERST die
	 * Standardschriftfarbe der Seite (berechnete Farbe des Fliesstexts),
	 * FALLS sie auf backgroundRgb mindestens 4,5:1 erreicht - sonst die
	 * Hauptfarbe schrittweise abdunkeln (fitPrimaryForContrast()), bis
	 * 4,5:1 erreicht ist. pageTextRgb kann null sein (z. B. eine
	 * exotische/nicht per parseColorToRgb() lesbare body-Farbe) - dann
	 * sofort die zweite Stufe.
	 */
	function deriveTextOnLight( pageTextRgb, primaryRgb, backgroundRgb ) {
		if ( pageTextRgb && contrastRatio( relativeLuminance( pageTextRgb ), relativeLuminance( backgroundRgb ) ) >= 4.5 ) {
			return 'rgb(' + pageTextRgb.r + ', ' + pageTextRgb.g + ', ' + pageTextRgb.b + ')';
		}
		return fitPrimaryForContrast( primaryRgb, backgroundRgb, 4.5 );
	}

	/**
	 * Teil A Punkt 3: Rahmen/Symbole bedienbarer Elemente - WCAG
	 * "Nicht-Text-Kontrast" verlangt nur 3:1, keine Praeferenz fuer die
	 * Seiten-Textfarbe (ein Rahmen ist kein Fliesstext) - direkt
	 * abdunkeln.
	 */
	function deriveBorderOnLight( primaryRgb, backgroundRgb ) {
		return fitPrimaryForContrast( primaryRgb, backgroundRgb, 3.0 );
	}

	/**
	 * Liest die tatsaechliche, vom Theme berechnete Textfarbe der Seite
	 * (document.body) - Teil A Punkt 2, erste Stufe. null, falls
	 * getComputedStyle() ausnahmsweise etwas liefert, das
	 * parseColorToRgb() nicht verarbeiten kann (z. B. "currentColor" ohne
	 * aufgeloesten Wert).
	 */
	function readPageTextColor() {
		if ( typeof document === 'undefined' || ! document.body ) {
			return null;
		}
		return parseColorToRgb( window.getComputedStyle( document.body ).color );
	}

	/**
	 * Liest die Design-Werte vom Host-Theme/der Seite (siehe Modul-Docstring) -
	 * gestufte Ableitung (resolveThemeDesignCandidate()) PLUS Erinnerung
	 * ueber mehrere Seiten desselben Besuchs (pickMemoizedDesignCandidate()).
	 * onPrimaryColor/primaryTint (Auftrag "Widget Phase 2" Punkt 1) werden
	 * IMMER aus dem tatsaechlich verwendeten primaryColor abgeleitet - auch
	 * im Fallback-Fall, damit sie zueinander passen.
	 *
	 * textOnLight/borderOnLight (Auftrag "Nachbesserung: Kontrast der
	 * Chips..." 07.10.2026, Teil A): fuer Text/Rahmen/Symbole der
	 * Hauptfarbe auf HELLEM Grund (Chips, "Contact us by email"-Link in
	 * .kb-consent, Denkspur-Symbol, ...) - GEGEN primaryTint abgeleitet,
	 * NICHT gegen reines Weiss: primaryTint ist IMMER dunkler oder
	 * gleich Weiss (eine Mischung MIT der Hauptfarbe, siehe
	 * deriveLightTint()), eine Farbe, die dort 4,5:1/3:1 erreicht,
	 * erreicht denselben Mindestwert zwangslaeufig auch auf reinem Weiss
	 * (dort ist der Kontrast nur noch hoeher) - EIN gemeinsames Wertepaar
	 * genuegt deshalb fuer beide tatsaechlich vorkommenden hellen
	 * Hintergruende in diesem Widget, siehe Rueckmeldung.
	 */
	function readThemeDesignValues() {
		var resolved = resolveThemeDesignCandidate();
		var winner = pickMemoizedDesignCandidate( loadCachedDesignCandidate(), resolved );
		storeCachedDesignCandidate( winner );

		var primaryRgb = parseColorToRgb( winner.primaryColor ) || parseColorToRgb( FALLBACK_PRIMARY );
		var onPrimaryColor = deriveOnPrimaryColor( primaryRgb );
		var primaryTint = deriveLightTint( primaryRgb );
		var primaryTintRgb = parseColorToRgb( primaryTint );
		var textOnLight = deriveTextOnLight( readPageTextColor(), primaryRgb, primaryTintRgb );
		var borderOnLight = deriveBorderOnLight( primaryRgb, primaryTintRgb );

		return {
			primaryColor: winner.primaryColor,
			borderRadius: winner.borderRadius,
			fontFamily: winner.fontFamily,
			onPrimaryColor: onPrimaryColor,
			primaryTint: primaryTint,
			textOnLight: textOnLight,
			borderOnLight: borderOnLight,
			stage: winner.stage,
		};
	}

	/**
	 * Auftrag "Widget Phase 1" Teil A Punkt 3 (06.10.2026, V2 "Zahlen und
	 * Preise nach Shop-/WooCommerce-Einstellung, nicht nach Widget-Sprache"):
	 * bildet dieselbe Formatierung nach, die WooCommerce's eigenes wc_price()
	 * serverseitig fuer den Shop selbst verwendet - KEINE feste Zeichenkette
	 * mehr (vorher immer toFixed(2) + ' €'). amount ist eine Zahl (siehe
	 * admin/agent.py EmpfehlungOut.preis), currencyDecimals/-Decimal-/
	 * -ThousandSeparator/-Position kommen aus kiBeraterChatWidgetConfig
	 * (siehe oben, von WooCommerce's Einstellungen abgeleitet).
	 */
	function formatPrice( amount ) {
		var fixed = amount.toFixed( currencyDecimals );
		var teile = fixed.split( '.' );
		var ganzzahlTeil = teile[ 0 ];
		var nachkommaTeil = teile.length > 1 ? teile[ 1 ] : '';

		// Tausendertrennzeichen nur im Ganzzahlteil, von rechts nach links in
		// Dreiergruppen - dasselbe Muster, das number_format() (PHP, von
		// wc_price() selbst verwendet) erzeugt.
		var vorzeichen = '';
		if ( ganzzahlTeil.charAt( 0 ) === '-' ) {
			vorzeichen = '-';
			ganzzahlTeil = ganzzahlTeil.slice( 1 );
		}
		var ganzzahlMitTrennzeichen = ganzzahlTeil.replace( /\B(?=(\d{3})+(?!\d))/g, currencyThousandSeparator );

		var zahl = vorzeichen + ganzzahlMitTrennzeichen;
		if ( currencyDecimals > 0 ) {
			zahl += currencyDecimalSeparator + nachkommaTeil;
		}

		switch ( currencyPosition ) {
			case 'left':
				return currencySymbol + zahl;
			case 'right':
				return zahl + currencySymbol;
			case 'left_space':
				return currencySymbol + ' ' + zahl;
			case 'right_space':
			default:
				return zahl + ' ' + currencySymbol;
		}
	}

	/**
	 * Auftrag "Widget Phase 3a" Punkt 2 (06.10.2026): waehlt zwischen den
	 * beiden von WordPress uebersetzten Formen (Mehrzahlregeln EN/DE sind
	 * hier identisch: n===1 -> Singular, sonst Plural, auch fuer 0) - die
	 * Kern-API liefert NUR die Zahl (siehe "treffer"-Ereignis), keinen
	 * zusammengesetzten Satz.
	 */
	function formatSearchHitsLabel( anzahl ) {
		if ( anzahl === 1 ) {
			return STR_SEARCH_HITS_ONE;
		}
		return STR_SEARCH_HITS_OTHER.replace( '%d', String( anzahl ) );
	}

	/**
	 * Auftrag "Widget Phase 3a" Punkt 3a: baut die sichtbaren Chip-Texte aus
	 * erkannte_wuensche (siehe core/tracking/agent.py _build_erkannte_wuensche()) -
	 * JE EIN Chip pro Attributwert, PLUS maximal ein Preis-Chip (Ober-/
	 * Untergrenze einzeln, beide zusammen als Spanne - das Mockup zeigte nur
	 * den Einzelfall "bis 40€", die Kombination ist eine eigene, in der
	 * Rueckmeldung dokumentierte Entscheidung). Preiswerte kommen in Cent
	 * (wie preis_min_cents/preis_max_cents) - formatPrice() erwartet Euro,
	 * daher /100. Leeres Array, falls wuensche leer/nicht gesetzt ist (altes
	 * Feld fehlt ODER neue Kern-API liefert ein leeres {}).
	 */
	function buildWishesChipTexte( wuensche ) {
		if ( ! wuensche ) {
			return [];
		}
		var texte = ( wuensche.attributwerte || [] ).slice();
		var hatMin = typeof wuensche.preis_min_cents === 'number';
		var hatMax = typeof wuensche.preis_max_cents === 'number';
		if ( hatMin && hatMax ) {
			// Nummerierte Platzhalter (%1$s/%2$s statt zweimal %s) - WordPress
			// Plugin Check verlangt das bei mehreren Platzhaltern in einem
			// uebersetzbaren String (WordPress.WP.I18n.UnorderedPlaceholdersText),
			// damit eine Uebersetzung die Reihenfolge aendern kann.
			texte.push(
				STR_PRICE_BETWEEN
					.replace( '%1$s', formatPrice( wuensche.preis_min_cents / 100 ) )
					.replace( '%2$s', formatPrice( wuensche.preis_max_cents / 100 ) )
			);
		} else if ( hatMax ) {
			texte.push( STR_PRICE_UP_TO.replace( '%s', formatPrice( wuensche.preis_max_cents / 100 ) ) );
		} else if ( hatMin ) {
			texte.push( STR_PRICE_FROM.replace( '%s', formatPrice( wuensche.preis_min_cents / 100 ) ) );
		}
		return texte;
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

		// Mobiler Griff (Auftrag "Widget Phase 2" Punkt 7, V3 "Mobil
		// optional Griffleiste") - rein dekorativ, siehe chat-widget.css
		// (@media max-width:420px blendet ihn ein). aria-hidden, da er
		// keine eigene Funktion hat (kein Drag-Handler, nur optischer
		// Hinweis "Blatt vom unteren Rand").
		var panelGrip = document.createElement( 'div' );
		panelGrip.className = 'kb-panel-grip';
		panelGrip.setAttribute( 'aria-hidden', 'true' );

		var header = document.createElement( 'div' );
		header.className = 'kb-panel-header';

		var headerText = document.createElement( 'div' );
		headerText.className = 'kb-panel-header-text';

		var title = document.createElement( 'span' );
		title.className = 'kb-panel-title';
		// Folgeauftrag "Konfigurierbarer Widget-Titel" (TEIL B): derselbe
		// Text wie das Bubble-Label (bubbleLabel oben) - beide werden
		// gemeinsam per updateWidgetTitle() aktualisiert, sobald
		// fetchTenantConfig() eintrifft (siehe weiter unten).
		title.textContent = DEFAULT_WIDGET_TITEL;

		// Untertitel (NEU, Auftrag "Widget Phase 2", siehe Mockup) - staerkt
		// die KI-Kennzeichnung (V5) strukturell im Kopfbereich, zusaetzlich
		// zum bestehenden Einwilligungshinweis/Fusstext.
		var subtitle = document.createElement( 'div' );
		subtitle.className = 'kb-panel-subtitle';
		subtitle.textContent = STR_PANEL_SUBTITLE;

		headerText.appendChild( title );
		headerText.appendChild( subtitle );

		var headerActions = document.createElement( 'div' );
		headerActions.className = 'kb-panel-header-actions';

		var closeButton = document.createElement( 'button' );
		closeButton.type = 'button';
		closeButton.className = 'kb-panel-close';
		closeButton.setAttribute( 'aria-label', STR_CLOSE_LABEL );
		closeButton.textContent = '×';

		headerActions.appendChild( closeButton );
		header.appendChild( headerText );
		header.appendChild( headerActions );

		// Einwilligungshinweis (siehe Modul-Docstring, 4.9 Punkt 2) - steht
		// VOR dem eigentlichen Chat (Nachrichtenverlauf/Eingabe bleiben zwar
		// im DOM, aber deaktiviert, siehe weiter unten).
		var consent = document.createElement( 'div' );
		consent.className = 'kb-consent';

		var consentText = document.createElement( 'p' );
		consentText.appendChild( document.createTextNode( STR_CONSENT_INTRO ) );
		// Auftrag "Widget Phase 1" Teil A Punkt 2 (06.10.2026, V6 a): KEIN
		// Link, wenn keine Datenschutz-Seite hinterlegt ist (privacyPolicyUrl
		// leer) - kein toter Link, kein Rueckfall auf den frueheren festen
		// Slug '/datenschutzerklaerung/'. Einwilligungshinweis-Verhalten
		// (Anzeige vor erster Nutzung, Speicherung in localStorage) bleibt
		// davon unberuehrt, nur dieser eine Link entfaellt ggf.
		if ( privacyPolicyUrl ) {
			var consentLink = document.createElement( 'a' );
			consentLink.href = privacyPolicyUrl;
			consentLink.target = '_blank';
			consentLink.rel = 'noopener noreferrer';
			consentLink.textContent = STR_PRIVACY_POLICY_LINK_TEXT;
			consentText.appendChild( consentLink );
		}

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

		// Auftrag "Widget Phase 2" (06.10.2026, siehe Mockup): rundes
		// Pfeil-Icon statt Textbutton - STR_SEND_BUTTON bleibt als
		// aria-label erhalten (Screenreader/Barrierefreiheit unveraendert),
		// nur visuell durch das Icon ersetzt. Inline-SVG, keine externe
		// Ressource (V4), gleiches Prinzip wie die Bubble/der Spinner.
		var sendButton = document.createElement( 'button' );
		sendButton.type = 'submit';
		sendButton.className = 'kb-send';
		sendButton.setAttribute( 'aria-label', STR_SEND_BUTTON );
		sendButton.innerHTML =
			'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4l-8 8h5v8h6v-8h5z"/></svg>';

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

		// Fusstext (Auftrag "Widget Phase 2", siehe Mockup) - NUR noch die
		// KI-Kennzeichnung (V5), der Eskalationslink ist in den Kopfbereich
		// umgezogen (siehe headerActions oben/escalationLink unten).
		var footer = document.createElement( 'div' );
		footer.className = 'kb-footer';
		footer.textContent = STR_FOOTER_AI_DISCLOSURE;

		// Eskalation (siehe Modul-Docstring, 4.9 Punkt 1) - immer sichtbar,
		// unabhaengig vom Einwilligungs-/Gespraechszustand. Seit Auftrag
		// "Widget Phase 2" im Kopfbereich (headerActions, VOR closeButton -
		// siehe Mockup "Mensch fragen" links vom Schliessen-Kreuz), NICHT
		// mehr im Fusstext.
		//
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

		headerActions.insertBefore( escalationLink, closeButton );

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
		 * fehlender Wert laesst den bereits gesetzten DEFAULT_WIDGET_TITEL
		 * unangetastet, statt ein leeres Label anzuzeigen - KORREKTUR Auftrag
		 * "Widget Phase 1 Teil 1" (06.10.2026): das ist seit der Migration
		 * (chat_widget_titel NULLABLE ohne Default) der NORMALFALL fuer
		 * jeden Haendler ohne eigenen Titel, nicht mehr nur eine theoretische
		 * Absicherung (vorher lieferte db/schema.sql IMMER einen Wert).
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

		panel.appendChild( panelGrip );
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
					JSON.stringify( { messages: messages, renderedTurns: renderedTurns, konversationId: konversationId, letzterAgent: letzterAgent, panelOpen: ! panel.hidden, lastActivityAt: Date.now() } )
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
				// Auftrag "Widget Phase 2" (06.10.2026, Mockup): die Kunden-
				// nachricht sitzt jetzt in einer eingefaerbten Sprechblase
				// (.kb-message-user-bubble, siehe chat-widget.css) - Farbe UND
				// rechtsbuendige Position zeigen die Rolle bereits visuell,
				// STR_YOU_PREFIX als sichtbarer Text waere redundant. Bleibt
				// trotzdem fuer Screenreader erhalten (.kb-sr-only, NICHT
				// display:none - bleibt im Accessibility-Tree), damit die
				// Rollenzuordnung nicht ALLEIN von Farbe/Position abhaengt.
				var srPrefix = document.createElement( 'span' );
				srPrefix.className = 'kb-sr-only';
				srPrefix.textContent = STR_YOU_PREFIX;

				var bubble = document.createElement( 'span' );
				bubble.className = 'kb-message-user-bubble';
				bubble.textContent = text;

				el.appendChild( srPrefix );
				el.appendChild( bubble );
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
		/**
		 * erkannteWuensche (Auftrag "Widget Phase 3a" Punkt 3a, 06.10.2026):
		 * optional, NUR gesetzt/persistiert, wenn buildWishesChipTexte()
		 * tatsaechlich etwas zu zeigen hat - rendert selbst NICHTS (das
		 * passiert am Aufrufer, siehe handleSendMessage(), VOR den
		 * Produktkarten) und speichert nur, damit loadStoredSession() die
		 * Box nach einem Reload identisch wieder aufbauen kann.
		 */
		function appendBotMessage( text, empfehlungen, existingEl, erkannteWuensche ) {
			var el = existingEl || renderMessageElement( 'bot', text );
			if ( existingEl ) {
				el.innerHTML = markdownToHtml( text );
			}
			scrollMessagesToEnd();
			var turn = { rolle: 'bot', text: text };
			if ( empfehlungen && empfehlungen.length ) {
				turn.empfehlungen = empfehlungen;
			}
			if ( buildWishesChipTexte( erkannteWuensche ).length ) {
				turn.erkannte_wuensche = erkannteWuensche;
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
				// Auftrag "Nachbesserung ... Laenge der Vorschlagsfragen"
				// (07.10.2026) Punkt 6: NUR eine Absicherung (line-clamp:2 in
				// chat-widget.css ist die eigentliche Notbremse, siehe dort) -
				// title zeigt den VOLLEN Text per Tooltip, falls eine
				// (eigentlich durch Teil C bereits kurze) Frage doch einmal
				// laenger ausfaellt. Geklickt wird ohnehin immer "vorschlag"
				// selbst (dieser volle String, siehe handleSendMessage()
				// unten), NIE der visuell ggf. gekappte textContent.
				suggestionButton.title = vorschlag;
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
			// DT-75: aeltere, vor diesem Auftrag gespeicherte Sitzungen haben
			// kein konversationId-Feld - undefined bleibt dann einfach null
			// (gleichwertig zu "neues Gespraech", siehe Variablendeklaration
			// oben), kein Sonderfall noetig.
			konversationId = storedSession.konversationId || null;
			// DT-102: gleiches Prinzip wie konversationId oben - eine vor
			// diesem Auftrag gespeicherte Sitzung hat kein letzterAgent-Feld.
			letzterAgent = storedSession.letzterAgent || null;
			renderedTurns.forEach( function ( turn ) {
				renderMessageElement( turn.rolle, turn.text );
				if ( turn.rolle === 'bot' && turn.erkannte_wuensche ) {
					renderWishesBox( turn.erkannte_wuensche );
				}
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
		 * Spinner (siehe appendTypingIndicator() oben) - fuer "status"- UND
		 * "treffer"-Ereignisse waehrend des Agenten-Ablaufs (siehe
		 * core/tracking/agent.py run_agent_turn_stream()). typingEl kann
		 * bereits aus dem DOM entfernt sein (siehe handleSendMessage(),
		 * sobald text_chunk-Ereignisse eintreffen) - querySelector() liefert
		 * dann null, in diesem Fall passiert bewusst nichts (kein Fehler,
		 * ein Ereignis NACH Streamingbeginn ist strukturell nicht zu
		 * erwarten, siehe core/tracking/agent.py: text_chunk kommt nur fuer
		 * eine Antwort OHNE weiteren Tool-Aufruf).
		 *
		 * AUFTRAG "DT-27" Befund 2, Entscheidung DT (08.10.2026, Option B):
		 * war bisher additiv (sammelte jede Zeile fuer eine nach Abschluss
		 * stehen bleibende "Denkspur"-Zusammenfassung, siehe Git-Historie) -
		 * zwei echte Live-Daten-Runden derselben Kundenfrage (siehe
		 * core/tracking/agent.py: pausiert bei JEDEM preise_und_verfuegbarkeit_
		 * abrufen-Aufruf erneut) erzeugten dadurch wortwoertlich denselben
		 * Text zweimal. Jetzt bewusst NUR NOCH der aktuelle Schritt: jeder
		 * neue Aufruf ERSETZT den vorherigen, keine Sammlung mehr - siehe
		 * finalizeTypingIndicator() unten, die die ganze Zeile nach Abschluss
		 * entfernt statt eine Zusammenfassung stehen zu lassen.
		 */
		function updateTypingStatus( typingEl, message ) {
			var statusText = typingEl.querySelector( '.kb-typing-status' );
			if ( statusText ) {
				statusText.textContent = message;
			}
		}

		/**
		 * AUFTRAG "DT-27" Befund 2, Entscheidung DT (08.10.2026, Option B):
		 * "waehrend der Arbeit eine Zeile mit dem aktuellen Schritt... nach
		 * Abschluss ausgeblendet" - ERSETZT die bisherige, nach Abschluss
		 * stehen bleibende "Denkspur"-Zusammenfassung (siehe Git-Historie fuer
		 * .kb-denkspur) VOLLSTAENDIG: typingEl wird jetzt IMMER entfernt,
		 * unabhaengig davon, ob waehrend dieser Runde ueberhaupt ein Status-/
		 * Treffer-Ereignis auftrat. kb-typing-Klasse zuerst entfernt (nicht
		 * nur das Element geloescht), damit der classList.contains('kb-typing')-
		 * Check in handleSendMessage()s finally()-Block (verhindert ein
		 * doppeltes Finalisieren, falls der text_chunk-Zweig bereits
		 * finalisiert hat) weiterhin korrekt funktioniert, auch wenn typingEl
		 * als abgetrenntes Element seine Klassen sonst unveraendert behalten
		 * wuerde.
		 *
		 * Barrierefreiheit (Live-Region, Rueckfrage DT): appendTypingIndicator()
		 * setzt role="status" auf typingEl - das ist bereits eine implizite
		 * aria-live="polite"/aria-atomic="true"-Live-Region (ARIA-Spezifikation).
		 * updateTypingStatus() aendert nur Text INNERHALB dieser Region
		 * (.kb-typing-status ist ein Nachfahre von typingEl) - jede Aenderung
		 * wird dadurch bereits korrekt als eigene Ansage an Screenreader
		 * weitergegeben, keine Aenderung noetig. Das komplette Entfernen des
		 * Elements am Ende (statt es z. B. nur per CSS zu verstecken) ist
		 * fuer eine Live-Region unproblematisch - kein Browser/Screenreader-
		 * Kombination verlangt einen Zwischenschritt dafuer.
		 */
		function finalizeTypingIndicator( typingEl ) {
			typingEl.classList.remove( 'kb-typing' );
			typingEl.remove();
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
		/**
		 * Auftrag "Widget Phase 3a" Punkt 3a (06.10.2026, Mockup "Das habe
		 * ich verstanden") - NUR Anzeige, kein Entfernen-Button/keine
		 * Klickbarkeit (Punkt 3b zurueckgestellt, siehe Rueckmeldung).
		 * Rendert NICHTS (gibt false zurueck) und haengt KEIN Element an,
		 * falls buildWishesChipTexte() eine leere Liste liefert - weder bei
		 * leerem erkannte_wuensche={} (neue Kern-API, nichts erkannt) noch
		 * bei komplett fehlendem Feld (aeltere Kern-API) soll eine leere Box
		 * sichtbar sein.
		 */
		function renderWishesBox( wuensche ) {
			var texte = buildWishesChipTexte( wuensche );
			if ( ! texte.length ) {
				return false;
			}
			var box = document.createElement( 'div' );
			box.className = 'kb-wishes';
			var label = document.createElement( 'span' );
			label.className = 'kb-wishes-label';
			label.textContent = STR_WISHES_BOX_LABEL;
			box.appendChild( label );
			texte.forEach( function ( text ) {
				var chip = document.createElement( 'span' );
				chip.className = 'kb-wishes-chip';
				chip.textContent = text;
				box.appendChild( chip );
			} );
			messagesEl.appendChild( box );
			scrollMessagesToEnd();
			return true;
		}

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
			price.textContent = formatPrice( product.preis );

			// Auftrag "Widget Phase 3a" Punkt 1 (06.10.2026): JEDE hier
			// gerenderte Karte ist zum Abrufzeitpunkt tatsaechlich lagernd -
			// chat-widget.php ki_berater_ajax_fetch_products_by_skus()
			// schliesst ! $product->is_in_stock() bereits VOR der Antwort aus
			// (Zeile mit "continue"), unabhaengig davon, ob es sich um ein
			// einfaches Produkt oder einen variablen Vaterartikel handelt
			// (siehe unten) - deshalb hier UNBEDINGT, keine weitere Pruefung
			// noetig. Aussage zum LAGERSTATUS zum Abrufzeitpunkt, KEINE
			// Lieferzeitangabe (siehe __()-Uebersetzerhinweis in chat-widget.php).
			// Bewusst AUCH nach einem Reload/aus dem sessionStorage-Cache
			// weiterhin gezeigt (Variante a aus dem Vorschlag, von Dirk so
			// entschieden) - siehe Rueckmeldung fuer die damit bewusst in Kauf
			// genommene, nicht behobene Veraltungs-Luecke (kein Abrufzeitpunkt
			// an der Karte gespeichert, siehe dort) und den Warenkorb-Button als
			// bestehende, unveraenderte zweite Sicherung.
			var availability = document.createElement( 'p' );
			availability.className = 'kb-product-availability';
			availability.textContent = STR_IN_STOCK;

			var reasoning = document.createElement( 'p' );
			reasoning.className = 'kb-product-reasoning';
			reasoning.textContent = product.kurzbegruendung;

			info.appendChild( name );
			info.appendChild( price );
			info.appendChild( availability );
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
			if ( result.status === 'benoetigt_bestelldaten' ) {
				return continueAgentLoopForOrder( result, round, onEvent );
			}
			if ( result.status === 'benoetigt_bestellhistorie' ) {
				return continueAgentLoopForBestellhistorie( result, round, onEvent );
			}
			if ( result.status === 'benoetigt_uebergabe_bestaetigung' ) {
				return continueAgentLoopForUebergabe( result, round, onEvent );
			}
			if ( result.status !== 'benoetigt_live_daten' ) {
				return Promise.resolve( result );
			}
			if ( round >= MAX_LIVE_DATA_ROUNDS ) {
				throw new Error( STR_TOO_MANY_LIVE_DATA_REQUESTS );
			}

			// BUGFIX DT-75 (Befund Infrastruktur, 12.10.2026, DT-79-Testlauf):
			// MUSS bereits HIER aus der Pause-Antwort uebernommen werden, VOR
			// dem callAgentContinueWithLiveData()-Aufruf unten (der die
			// Kennung aus dieser geschlossenen Variable liest, siehe dort) -
			// vorher wurde konversationId erst im .then() am Ende von
			// handleSendMessage() aus dem FERTIG-Ergebnis gesetzt,
			// callAgentContinueWithLiveData() schickte also bei JEDER
			// Live-Daten-Pause konversation_id: null. Die Kern-API erfindet
			// dafuer serverseitig eine NICHT gespeicherte Zufalls-UUID
			// (core/tracking/agent.py, ist_fortsetzung_bestehender_zug), die
			// als Kennung fuer die naechste Kundennachricht verwendet wurde -
			// dort unbekannt, also als neues, abzurechnendes Gespraech
			// gezaehlt. Praktisch jede Folgefrage nach einer Live-Daten-Pause
			// (bei Produktfragen der Normalfall) verbrauchte dadurch ein
			// neues Gespraech, die 20-Nachrichten-Regel griff nie.
			konversationId = result.konversation_id;

			return fetchProductsBySkus( result.skus ).then( function ( products ) {
				products.forEach( function ( product ) {
					productContextBySku[ product.sku ] = product;
				} );

				return callAgentContinueWithLiveData(
					result.messages,
					buildLiveProduktdaten( products ),
					onEvent
				).then( function ( nextResult ) {
					// DT-102: admin/agent.py AgentTurnResponse (anders als
					// admin/chat.py ChatTurnResponse) kennt kein agent-Feld -
					// dieser Pausentyp ist ohnehin IMMER die Beratung (siehe
					// Modul-Docstring, "PAUSE-WEITERLEITUNG"), deshalb hier
					// unbedingt vom aufloesenden result uebernommen, damit
					// letzterAgent am Ende von handleSendMessage() nicht auf
					// undefined faellt.
					nextResult.agent = result.agent;
					return continueAgentLoop( nextResult, round + 1, onEvent );
				} );
			} );
		}

		/**
		 * DT-103 (Entscheidung DT 19.10.2026): Gegenstueck zu
		 * continueAgentLoop() oben, fuer "benoetigt_bestelldaten"
		 * (bestellung_abrufen) - gleiches BUGFIX-DT-75-Prinzip (konversationId
		 * MUSS vor dem callAgentContinueWithOrderData()-Aufruf uebernommen
		 * werden). fetchOrder() wirft NIE fuer einen normalen
		 * Berechtigungsfehlschlag (siehe dortiger Docblock) - dessen
		 * Fehlermeldung wird stattdessen regulaer als tool_result an die
		 * Kern-API weitergereicht, der Agent entscheidet selbst, wie er das
		 * dem Kunden mitteilt (z. B. um Login bitten, oder erneut nach der
		 * Bestellnummer fragen).
		 *
		 * DT-102 (siehe Modul-Docstring, "PAUSE-WEITERLEITUNG"): bestellung_abrufen
		 * existiert bei BEIDEN Agenten - result.agent (von admin/chat.py
		 * ChatTurnResponse, IMMER gesetzt fuer die Pause, die diese Runde
		 * ausgeloest hat) entscheidet, welcher bestehende Continue-Endpunkt
		 * die Fortsetzung bekommt. Weder admin/agent.py AgentTurnResponse
		 * noch admin/service_agent.py ServiceAgentTurnResponse kennen selbst
		 * ein agent-Feld - nextResult.agent wird deshalb unbedingt vom
		 * aufloesenden result uebernommen (identisches Prinzip wie in
		 * continueAgentLoop() oben).
		 */
		function continueAgentLoopForOrder( result, round, onEvent ) {
			if ( round >= MAX_ORDER_LOOKUP_ROUNDS ) {
				throw new Error( STR_GENERIC_ERROR_RETRY );
			}

			konversationId = result.konversation_id;
			var callContinueWithOrderData =
				result.agent === 'service' ? callServiceAgentContinueWithOrderData : callAgentContinueWithOrderData;

			return fetchOrder( result.bestellnummer ).then( function ( lookup ) {
				return callContinueWithOrderData(
					result.messages,
					lookup.bestellung,
					lookup.fehlermeldung,
					onEvent
				).then( function ( nextResult ) {
					nextResult.agent = result.agent;
					return continueAgentLoop( nextResult, round + 1, onEvent );
				} );
			} );
		}

		/**
		 * DT-96 (Entscheidung DT 23.10.2026): Gegenstueck zu
		 * continueAgentLoopForOrder() oben, fuer "benoetigt_bestellhistorie"
		 * (bestellhistorie_abrufen) - identisches Prinzip, inklusive der
		 * result.agent-basierten Weiterleitung an den richtigen bestehenden
		 * Continue-Endpunkt (siehe dortigen Docblock, "PAUSE-WEITERLEITUNG").
		 * Teilt sich MAX_ORDER_LOOKUP_ROUNDS mit continueAgentLoopForOrder()
		 * (gleiche Art Obergrenze, kein eigener dritter Zaehler noetig).
		 */
		function continueAgentLoopForBestellhistorie( result, round, onEvent ) {
			if ( round >= MAX_ORDER_LOOKUP_ROUNDS ) {
				throw new Error( STR_GENERIC_ERROR_RETRY );
			}

			konversationId = result.konversation_id;
			var callContinueWithBestellhistorie =
				result.agent === 'service'
					? callServiceAgentContinueWithBestellhistorie
					: callAgentContinueWithBestellhistorie;

			return fetchBestellhistorie().then( function ( lookup ) {
				return callContinueWithBestellhistorie(
					result.messages,
					lookup.bestellungen,
					lookup.fehlermeldung,
					onEvent
				).then( function ( nextResult ) {
					nextResult.agent = result.agent;
					return continueAgentLoop( nextResult, round + 1, onEvent );
				} );
			} );
		}

		/**
		 * DT-104 (Entscheidung DT 24.10.2026): zeigt die vom Modell erstellte
		 * Zusammenfassung EDITIERBAR an, zusammen mit Empfaenger/Zweck-Hinweis
		 * (inkl. Datenschutz-Link) und - fuer einen NICHT eingeloggten Kunden -
		 * einem Kontaktformular (E-Mail Pflicht, Telefon optional). Liefert
		 * ein Promise, das sich NIE ablehnt (gleiches Prinzip wie fetchOrder()):
		 * "Nein, doch nicht" loest sofort mit einem abgelehnten Ergebnis auf,
		 * "Ja, jetzt senden" validiert bei einem Gast zuerst die E-Mail
		 * client-seitig, ruft dann sendUebergabe() (echter Versand, siehe
		 * dortigen Docblock) - ein FEHLSCHLAG dort haelt das Promise bewusst
		 * OFFEN (Buttons werden wieder freigegeben, der Kunde kann erneut
		 * senden oder abbrechen), NUR Erfolg oder "Nein" loesen auf.
		 */
		function renderUebergabeBestaetigung( zusammenfassung ) {
			return new Promise( function ( resolve ) {
				var wrapper = document.createElement( 'div' );
				wrapper.className = 'kb-uebergabe';

				var introP = document.createElement( 'p' );
				introP.className = 'kb-uebergabe-intro';
				introP.textContent = STR_UEBERGABE_SUMMARY_INTRO;
				wrapper.appendChild( introP );

				var textarea = document.createElement( 'textarea' );
				textarea.className = 'kb-uebergabe-summary';
				textarea.value = zusammenfassung || '';
				wrapper.appendChild( textarea );

				var purposeP = document.createElement( 'p' );
				purposeP.className = 'kb-uebergabe-purpose';
				purposeP.textContent = STR_UEBERGABE_PURPOSE_NOTE + ' ';
				if ( privacyPolicyUrl ) {
					var privacyLink = document.createElement( 'a' );
					privacyLink.href = privacyPolicyUrl;
					privacyLink.target = '_blank';
					privacyLink.rel = 'noopener noreferrer';
					privacyLink.textContent = STR_PRIVACY_POLICY_LINK_TEXT;
					purposeP.appendChild( privacyLink );
				}
				wrapper.appendChild( purposeP );

				var emailInput = null;
				var phoneInput = null;
				if ( ! isLoggedIn ) {
					var contactHeading = document.createElement( 'p' );
					contactHeading.className = 'kb-uebergabe-contact-heading';
					contactHeading.textContent = STR_UEBERGABE_CONTACT_HEADING;
					wrapper.appendChild( contactHeading );

					emailInput = document.createElement( 'input' );
					emailInput.type = 'email';
					emailInput.placeholder = STR_UEBERGABE_EMAIL_LABEL;
					emailInput.className = 'kb-uebergabe-email';
					wrapper.appendChild( emailInput );

					phoneInput = document.createElement( 'input' );
					phoneInput.type = 'tel';
					phoneInput.placeholder = STR_UEBERGABE_PHONE_LABEL;
					phoneInput.className = 'kb-uebergabe-phone';
					wrapper.appendChild( phoneInput );
				}

				var errorP = document.createElement( 'p' );
				errorP.className = 'kb-uebergabe-error';
				errorP.style.display = 'none';
				wrapper.appendChild( errorP );

				var buttonRow = document.createElement( 'div' );
				buttonRow.className = 'kb-uebergabe-buttons';

				var sendButton = document.createElement( 'button' );
				sendButton.type = 'button';
				sendButton.className = 'kb-uebergabe-send-button';
				sendButton.textContent = STR_UEBERGABE_SEND_BUTTON;

				var cancelButton = document.createElement( 'button' );
				cancelButton.type = 'button';
				cancelButton.className = 'kb-uebergabe-cancel-button';
				cancelButton.textContent = STR_UEBERGABE_CANCEL_BUTTON;

				function lockButtons( loading ) {
					sendButton.disabled = loading;
					cancelButton.disabled = loading;
				}

				cancelButton.addEventListener( 'click', function () {
					lockButtons( true );
					wrapper.innerHTML = '';
					var declinedP = document.createElement( 'p' );
					declinedP.className = 'kb-uebergabe-declined';
					declinedP.textContent = STR_UEBERGABE_CANCEL_BUTTON;
					wrapper.appendChild( declinedP );
					resolve( { versendet: false, hinweis: STR_UEBERGABE_DECLINED_HINT } );
				} );

				sendButton.addEventListener( 'click', function () {
					errorP.style.display = 'none';
					var kontaktadresse = null;
					var telefon = '';
					if ( ! isLoggedIn ) {
						kontaktadresse = ( emailInput.value || '' ).trim();
						telefon = ( phoneInput.value || '' ).trim();
						// Bewusst nur eine grobe Plausibilitaetspruefung - die
						// verbindliche Pruefung (is_email()) passiert serverseitig
						// in ki_berater_ajax_send_uebergabe(), siehe dortigen
						// Docblock.
						if ( ! kontaktadresse || kontaktadresse.indexOf( '@' ) === -1 ) {
							errorP.textContent = STR_UEBERGABE_INVALID_EMAIL_ERROR;
							errorP.style.display = 'block';
							return;
						}
					}

					lockButtons( true );
					sendUebergabe( textarea.value, kontaktadresse, telefon ).then( function ( ergebnis ) {
						if ( ! ergebnis.versendet ) {
							lockButtons( false );
							errorP.textContent = ergebnis.hinweis || STR_UEBERGABE_FAILURE_PREFIX;
							errorP.style.display = 'block';
							return;
						}
						wrapper.innerHTML = '';
						var resultP = document.createElement( 'p' );
						resultP.className = 'kb-uebergabe-success';
						resultP.textContent = STR_UEBERGABE_SUCCESS_PREFIX + ergebnis.kontaktadresse + '.';
						wrapper.appendChild( resultP );
						resolve( ergebnis );
					} );
				} );

				buttonRow.appendChild( sendButton );
				buttonRow.appendChild( cancelButton );
				wrapper.appendChild( buttonRow );

				messagesEl.appendChild( wrapper );
				scrollMessagesToEnd();
			} );
		}

		/**
		 * DT-104 (Entscheidung DT 24.10.2026): Gegenstueck zu
		 * continueAgentLoopForOrder() oben, fuer "benoetigt_uebergabe_bestaetigung"
		 * (an_mitarbeiter_uebergeben) - identisches result.agent-Weiterleitungs-
		 * prinzip. ANDERS als die uebrigen Pause-Typen: die eigentliche
		 * Kundeninteraktion (renderUebergabeBestaetigung()) steht VOR dem
		 * Continue-Aufruf, nicht ein einfacher Datenabruf.
		 *
		 * EINMAL-JE-GESPRAECH-GRENZE (Entscheidung DT 24.10.2026, client-seitig,
		 * siehe Linear-Kommentar DT-104 fuer die Begruendung gegen eine
		 * serverseitige/migrationspflichtige Variante): sessionStorage merkt
		 * sich je konversation_id, ob bereits ERFOLGREICH gesendet wurde - bei
		 * einer erneuten Pause in DERSELBEN Konversation wird die Bestaetigungs-
		 * UI gar nicht erst angezeigt, sondern direkt ein ablehnendes Ergebnis
		 * mit erklaerendem Hinweis an die Kern-API gemeldet (das Modell relayt
		 * das in eigenen Worten). Bewusst NUR ein UX-Limit, kein
		 * Sicherheitsmechanismus (sessionStorage ist loeschbar) - der
		 * eigentliche Missbrauchsschutz bleibt die IP-/Sitzungs-Rate-Begrenzung
		 * in frontend/chat-widget.php (DT-99/DT-103-Muster).
		 */
		function continueAgentLoopForUebergabe( result, round, onEvent ) {
			if ( round >= MAX_ORDER_LOOKUP_ROUNDS ) {
				throw new Error( STR_GENERIC_ERROR_RETRY );
			}

			konversationId = result.konversation_id;
			var callContinueWithUebergabe =
				result.agent === 'service' ? callServiceAgentContinueWithUebergabe : callAgentContinueWithUebergabe;

			var bereitsGesendetKey = 'ki_berater_uebergabe_gesendet_' + ( konversationId || '' );
			var bereitsGesendet = false;
			try {
				bereitsGesendet = window.sessionStorage.getItem( bereitsGesendetKey ) === 'true';
			} catch ( error ) {
				// sessionStorage evtl. nicht verfuegbar (z. B. Privacy-Modus) -
				// konservativ weiter anbieten, kein hartes Scheitern.
			}

			var ergebnisPromise = bereitsGesendet
				? Promise.resolve( { versendet: false, hinweis: STR_UEBERGABE_LIMIT_REACHED_HINT } )
				: renderUebergabeBestaetigung( result.zusammenfassung );

			return ergebnisPromise.then( function ( ergebnis ) {
				if ( ergebnis.versendet ) {
					try {
						window.sessionStorage.setItem( bereitsGesendetKey, 'true' );
					} catch ( error ) {
						// Siehe oben - rein client-seitiges UX-Limit, kein Absturz.
					}
				}
				return callContinueWithUebergabe( result.messages, ergebnis, onEvent ).then( function ( nextResult ) {
					nextResult.agent = result.agent;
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
				// Auftrag "Widget Phase 3a" Punkt 2 (06.10.2026) - NEUER
				// Ereignistyp (siehe core/tracking/agent.py run_agent_turn_stream()-
				// Docstring fuer die Begruendung), eine aeltere Kern-API sendet
				// ihn nie - dieser Zweig greift dann schlicht nicht, kein Fehler.
				// AUFTRAG "DT-27" Befund 2: zeigt die echte Trefferzahl jetzt wie
				// jeder andere Schritt als AKTUELLEN Status an (ersetzt die
				// vorherige Zeile), statt sie nur fuer eine inzwischen
				// abgeschaffte Abschluss-Zusammenfassung zu sammeln.
				if ( event.event === 'treffer' ) {
					if ( event.data && typeof event.data.anzahl === 'number' ) {
						updateTypingStatus( typingEl, formatSearchHitsLabel( event.data.anzahl ) );
					}
					return;
				}
				if ( event.event === 'text_chunk' ) {
					if ( ! streamingBotEl ) {
						finalizeTypingIndicator( typingEl );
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
					// DT-75: siehe Variablendeklaration oben - IMMER Teil der
					// Antwort (auch bei einer Sperre), wird fuer die naechste
					// Kundennachricht unveraendert wieder mitgeschickt.
					konversationId = result.konversation_id;
					// DT-102: siehe Variablendeklaration oben - result.agent ist
					// an dieser Stelle IMMER gesetzt (direkt von /chat/turn, oder
					// von continueAgentLoop()/continueAgentLoopForOrder() ueber
					// eine Pause-Runde hinweg uebernommen).
					letzterAgent = result.agent;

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
					var introEl = appendBotMessage( result.antwort_text, produkte, streamingBotEl, result.erkannte_wuensche );
					// Auftrag "Widget Phase 3a" Punkt 3a: NACH dem Einleitungstext,
					// VOR den Produktkarten (siehe Mockup) - rendert selbst nichts,
					// falls result.erkannte_wuensche fehlt (aeltere Kern-API) oder
					// leer ist (siehe renderWishesBox()).
					renderWishesBox( result.erkannte_wuensche );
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
					//
					// AUFTRAG "DT-27" Befund 3 (08.10.2026, von DT live
					// reproduziert: Kopf fehlt, ~80px freier Bereich unten,
					// Versatz ungefaehr Kopfhoehe, DOM/Kopf nachweislich NICHT
					// entfernt - Hypothese "programmatisch gescrollt"): war
					// bisher element.scrollIntoView({block:'start'}) - laeuft
					// per Spezifikation NICHT nur auf .kb-messages (der dafuer
					// vorgesehene scrollbare Bereich, overflow-y:auto), sondern
					// laeuft die GESAMTE Vorfahrenkette hoch und verschiebt
					// JEDEN Container mit einem von "visible" abweichenden
					// overflow - .kb-panel selbst hat overflow:hidden (siehe
					// chat-widget.css) und zaehlt dafuer als Scroll-Container,
					// obwohl dort nie sichtbar gescrollt werden soll. Geraet die
					// Geometriemessung dabei (z. B. durch noch ladende
					// Produktbilder) kurzzeitig durcheinander, kann der Browser
					// motiviert sein, zusaetzlich .kb-panel selbst zu verschieben -
					// das wuerde die Kopfzeile (erstes Kind von .kb-panel) exakt
					// um ihre eigene Hoehe nach oben aus dem sichtbaren Bereich
					// schieben und denselben Bereich unten als Luecke
					// freilassen (overflow:hidden zeigt dann einfach nichts an
					// der Stelle). Jetzt bewusst NUR .kb-messages selbst
					// verschoben (ueber getBoundingClientRect()-Differenz statt
					// scrollIntoView()) - kann dadurch NIE eine Vorfahren-
					// Scrollposition aendern, auch nicht transient.
					//
					// NICHT selbst live gegen den echten Testshop bestaetigt
					// (siehe Rueckmeldung) - DT bat ausdruecklich zuerst um die
					// scrollTop-Messung an .kb-panel im gebrochenen Zustand,
					// dazu hatte ich keinen Zugriff. Dieser Fix behebt den
					// Mechanismus, den der Code dafuer hergibt, ersetzt aber
					// nicht die angefragte Bestaetigung am echten Fall.
					messagesEl.scrollTop += introEl.getBoundingClientRect().top - messagesEl.getBoundingClientRect().top;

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
					// Auftrag "Widget Phase 2" Punkt 1: nur noch finalisieren,
					// wenn der text_chunk-Zweig oben typingEl NICHT bereits
					// entfernt hat (classList-Check statt eines zweiten Flags -
					// finalizeTypingIndicator() entfernt die kb-typing-Klasse
					// VOR dem Entfernen des Elements selbst, siehe dort, genau
					// damit dieser Check hier zuverlaessig bleibt).
					if ( typingEl.classList.contains( 'kb-typing' ) ) {
						finalizeTypingIndicator( typingEl );
					}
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
		// Auftrag "Widget Phase 2" Punkt 1 - siehe readThemeDesignValues().
		root.style.setProperty( '--kb-widget-on-primary', design.onPrimaryColor );
		root.style.setProperty( '--kb-widget-primary-tint', design.primaryTint );
		// Auftrag "Nachbesserung: Kontrast der Chips..." (07.10.2026) Teil A.
		root.style.setProperty( '--kb-widget-text-on-light', design.textOnLight );
		root.style.setProperty( '--kb-widget-border-on-light', design.borderOnLight );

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
			// Auftrag "Widget Phase 1" Teil A Punkt 3 (06.10.2026) - formatPrice()
			// liest currencySymbol/-Position/-DecimalSeparator/-ThousandSeparator/
			// -Decimals aus dem IIFE-Scope (siehe oben), NICHT als Parameter - fuer
			// Tests deshalb zusaetzlich setCurrencyConfigForTests() exportiert, um
			// diese Werte von aussen setzen zu koennen (kein DOM/Browser-Zugriff
			// noetig, reine Variablenbelegung).
			formatPrice: formatPrice,
			setCurrencyConfigForTests: function ( config ) {
				currencySymbol = config.currencySymbol;
				currencyPosition = config.currencyPosition;
				currencyDecimalSeparator = config.currencyDecimalSeparator;
				currencyThousandSeparator = config.currencyThousandSeparator;
				currencyDecimals = config.currencyDecimals;
			},
			// Auftrag "Widget Phase 2" Punkt 1 (06.10.2026) - reine Funktionen
			// ohne DOM-Zugriff, gleiches Muster wie oben.
			parseColorToRgb: parseColorToRgb,
			relativeLuminance: relativeLuminance,
			contrastRatio: contrastRatio,
			deriveOnPrimaryColor: deriveOnPrimaryColor,
			deriveLightTint: deriveLightTint,
			// Auftrag "Widget Phase 3a" Punkt 2/3a (06.10.2026) - reine
			// Funktionen ohne DOM-Zugriff, gleiches Muster wie oben. Pruefen
			// die ENGLISCHEN Default-Texte (strings bleibt in Node leer, siehe
			// oben) - die uebersetzten deutschen Texte selbst sind Teil der
			// Playwright-Suite (echter Browser, echtes WordPress-i18n).
			formatSearchHitsLabel: formatSearchHitsLabel,
			buildWishesChipTexte: buildWishesChipTexte,
			// Nachtrag 2 zu "Widget Phase 2" (06.10.2026) - reine Funktionen
			// ohne DOM-Zugriff, gleiches Muster wie oben. Die DOM-lesenden
			// Stufen selbst (readButtonStageCandidate() usw.) sind NICHT
			// exportiert - deren Verhalten haengt von echtem document/
			// getComputedStyle() ab, geprueft per Playwright gegen den
			// Digital-Zwilling (siehe Rueckmeldung), nicht per Node-Test.
			isUsableColor: isUsableColor,
			pickMemoizedDesignCandidate: pickMemoizedDesignCandidate,
			// Auftrag "Nachbesserung: Kontrast der Chips..." (07.10.2026)
			// Teil A - reine Funktionen ohne DOM-Zugriff. readPageTextColor()
			// selbst ist NICHT exportiert (braucht echtes document.body),
			// siehe Playwright-Tests dafuer.
			fitPrimaryForContrast: fitPrimaryForContrast,
			deriveTextOnLight: deriveTextOnLight,
			deriveBorderOnLight: deriveBorderOnLight,
		};
	}
} )();
