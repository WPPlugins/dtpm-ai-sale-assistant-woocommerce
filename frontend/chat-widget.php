<?php
/**
 * Chat-Widget-Rahmen (ARCHITECTURE.md Abschnitt 4.8, Punkt 2): Shop-
 * Frontend, NICHT wp-admin - eigener Hook wp_enqueue_scripts (nicht
 * admin_enqueue_scripts) und wp_footer statt einer wp-admin-Seite. Rendert
 * selbst nur ein minimales, leeres Wurzel-Element - der gesamte Chat wird
 * client-seitig in einem Shadow-DOM-Container aufgebaut (siehe
 * frontend/js/chat-widget.js), um Style-Kollisionen mit dem Shop-Theme in
 * beide Richtungen zu vermeiden (Design-Entscheidung, siehe ARCHITECTURE.md
 * 4.8, Punkt 2: "verhindert Style-Kollisionen ... in beide Richtungen").
 *
 * Komplett getrennt vom wp-admin-Dashboard (admin/dashboard-page.php) -
 * kein gemeinsamer Code, kein gemeinsames CSS/JS-Bundle, siehe Auftrag.
 *
 * Empfehlungs-Anbindung (Folgeauftrag): ki_berater_ajax_fetch_products_by_skus()
 * unten war bisher der EINZIGE AJAX-Handler in diesem Plugin, der
 * zusaetzlich zu wp_ajax_ auch wp_ajax_nopriv_ registriert - alle anderen
 * (admin/*.php) sind current_user_can('manage_options')-geschuetzte
 * wp-admin-Werkzeuge. ki_berater_ajax_fetch_storefront_token() unten
 * (DT-45) ist jetzt der ZWEITE - beide bedienen anonyme Shop-Kunden im
 * Chat-Widget.
 *
 * DT-45 (Folgeauftrag "WooCommerce-Plugin: Mandanten-Secret nicht mehr im
 * Quelltext, Token serverseitig beziehen"): das dauerhafte Mandanten-
 * Secret (ki_berater_api_secret) wird NICHT MEHR per wp_localize_script()
 * in den Seitenquelltext eingebettet (vorher 'apiSecret' => get_option(...)
 * HIER in ki_berater_enqueue_chat_widget(), siehe Git-Historie dieser
 * Zeile) - chat-widget.js fordert statt des Secrets selbst ein
 * kurzlebiges Storefront-Token ueber ki_berater_ajax_fetch_storefront_token()
 * unten an (admin-ajax.php-Antworten werden von JEDEM gaengigen
 * Seiten-Cache-Plugin/CDN grundsaetzlich NICHT mitgecacht, anders als der
 * server-gerenderte Seitenquelltext selbst). Das Secret selbst bleibt dabei
 * vollstaendig serverseitig (ki_berater_auth_headers(), ki-berater.php) -
 * identisches Prinzip wie ki_berater_ajax_connect_store() dort.
 *
 * BUGFIX (Befund Infrastruktur 11.10.2026, S2): der urspruengliche Entwurf
 * schuetzte ki_berater_ajax_fetch_storefront_token() zusaetzlich per
 * check_ajax_referer()-Nonce - die Antwort selbst wird zwar nie gecacht
 * (siehe oben), die Nonce DAFUER stand aber im server-gerenderten
 * Seitenquelltext und ist wie jeder andere Teil davon 12-24 Stunden gueltig.
 * Eine aus einem Seiten-Cache/CDN ausgelieferte, aeltere Seite lieferte
 * dadurch eine abgelaufene Nonce aus - der Token-Abruf schlug mit 403 fehl,
 * das Widget startete gar nicht. Genau DAS wollte DT-45 eigentlich
 * vermeiden. Die Nonce schuetzte hier zudem ohnehin nichts: sie ist fuer
 * ALLE anonymen Besucher identisch und oeffentlich im Quelltext sichtbar,
 * keine besucherspezifische Berechtigung. Der Endpunkt ist deshalb jetzt
 * bewusst OHNE Nonce - die eigentliche Berechtigung liegt wie beschrieben
 * ausschliesslich im serverseitig gespeicherten Mandanten-Secret, Missbrauch
 * begrenzen die Ratenbremse der Kern-API und die kurze Lebensdauer des
 * ausgestellten Tokens selbst (15 Minuten, core/tenant/storefront_token.py).
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

add_action( 'wp_enqueue_scripts', 'ki_berater_enqueue_chat_widget' );
add_action( 'wp_footer', 'ki_berater_render_chat_widget_root' );
add_action( 'wp_ajax_ki_berater_fetch_products_by_skus', 'ki_berater_ajax_fetch_products_by_skus' );
add_action( 'wp_ajax_nopriv_ki_berater_fetch_products_by_skus', 'ki_berater_ajax_fetch_products_by_skus' );
add_action( 'wp_ajax_ki_berater_fetch_storefront_token', 'ki_berater_ajax_fetch_storefront_token' );
add_action( 'wp_ajax_nopriv_ki_berater_fetch_storefront_token', 'ki_berater_ajax_fetch_storefront_token' );

/**
 * Nur aktiv, wenn der Shop tatsaechlich verbunden ist (Tenant-
 * Selbstregistrierung, ARCHITECTURE.md Abschnitt 4.7, ki-berater.php
 * ki_berater_activate()) - ein Widget ohne Tenant dahinter haette ohnehin
 * nichts zu tun. Gleiche Pruefung wie ki_berater_is_own_screen()-Kontext
 * in wp-admin, hier fuers Frontend.
 */
function ki_berater_chat_widget_is_active() {
	return (bool) get_option( 'ki_berater_tenant_id' );
}

/**
 * Folgeauftrag "Token-Reduktion Systemprompt" TEIL A (siehe
 * core/tracking/agent.py Modul-Docstring): liefert die WooCommerce-
 * Kategorie-IDs des Produkts, auf dessen Seite sich der Kunde GERADE
 * befindet - is_product() ist WooCommerce's eigene, zuverlaessige Pruefung
 * fuer "ist das hier eine einzelne Produktseite" (Startseite/Shop-Uebersicht/
 * jede andere Seite liefern false). Leeres Array in JEDEM anderen Fall
 * (keine Produktseite, WooCommerce/get_the_ID() nicht verfuegbar, Produkt
 * ohne zugeordnete Kategorie) - kein Fehler, admin/agent.py behandelt ein
 * leeres/fehlendes produktseiten_external_category_ids identisch zum
 * bisherigen, unveraenderten Verhalten (voller Subkategorien-Katalog).
 * (string) $term->term_id, nicht die numerische ID direkt: external_
 * category_id ist in subcategory_category_mappings als text gespeichert
 * (db/schema.sql) - ein Typunterschied wuerde den spaeteren .in_()-Vergleich
 * in core/tracking/agent.py resolve_produktseiten_subcategory_id() sonst
 * stillschweigend leerlaufen lassen (text '123' !== integer 123 fuer
 * PostgREST).
 */
function ki_berater_produktseiten_kategorie_ids() {
	if ( ! function_exists( 'is_product' ) || ! is_product() ) {
		return array();
	}

	$product_id = get_the_ID();
	if ( ! $product_id ) {
		return array();
	}

	$terms = get_the_terms( $product_id, 'product_cat' );
	if ( ! is_array( $terms ) ) {
		return array();
	}

	return array_map(
		function ( $term ) {
			return (string) $term->term_id;
		},
		$terms
	);
}

/**
 * chat-widget.css wird zusaetzlich HIER (normale WordPress-Asset-
 * Registrierung, Cache-Busting ueber KI_BERATER_VERSION) UND per <link>
 * direkt im Shadow-Root geladen (siehe frontend/js/chat-widget.js) - ein
 * Shadow-Root bekommt Stylesheets aus dem <head> NICHT automatisch, das
 * ist der ganze Zweck der Isolation. Die hiesige wp_enqueue_style()-
 * Registrierung sorgt trotzdem fuer eine saubere, versionierte, von
 * anderen Plugins erkennbare Asset-URL - kiBeraterChatWidgetConfig.cssUrl
 * unten liefert JS dieselbe (versionierte) URL fuer den Shadow-Root-Link.
 */
function ki_berater_enqueue_chat_widget() {
	$tenant_id = get_option( 'ki_berater_tenant_id' );
	if ( ! $tenant_id ) {
		return;
	}

	wp_enqueue_style(
		'ki-berater-chat-widget',
		KI_BERATER_PLUGIN_URL . 'frontend/css/chat-widget.css',
		array(),
		KI_BERATER_VERSION
	);

	wp_enqueue_script(
		'ki-berater-chat-widget',
		KI_BERATER_PLUGIN_URL . 'frontend/js/chat-widget.js',
		array(),
		KI_BERATER_VERSION,
		true
	);

	wp_localize_script(
		'ki-berater-chat-widget',
		'kiBeraterChatWidgetConfig',
		array(
			// Fuer den <link>, den chat-widget.js selbst in den Shadow-Root
			// einhaengt (siehe Docblock oben) - dieselbe versionierte URL wie
			// beim wp_enqueue_style()-Aufruf oben.
			'cssUrl'                    => KI_BERATER_PLUGIN_URL . 'frontend/css/chat-widget.css?ver=' . KI_BERATER_VERSION,
			// Eskalation (ARCHITECTURE.md Abschnitt 4.9, Punkt 1): mailto an
			// die WordPress-Standard-Admin-E-Mail, kein neues Setting noetig -
			// nur die manuelle, jederzeit verfuegbare Eskalation. Eine
			// automatische, KI-gesteuerte Eskalation bei niedriger Konfidenz
			// ist NICHT Teil dieses Schritts (haengt von der spaeteren
			// /recommend-Anbindung ab, siehe Auftrag).
			'adminEmail'                => get_option( 'admin_email' ),
			// Empfehlungs-Anbindung: direkter Aufruf der Kern-API aus dem
			// Shop-Frontend, gleiches Muster wie admin/js/*.js
			// (apiUrl+tenantId).
			'apiUrl'                    => KI_BERATER_API_URL,
			'tenantId'                  => $tenant_id,
			// DT-45: KEIN Secret mehr hier (siehe Datei-Docblock oben fuer die
			// volle Begruendung - frueher 'apiSecret' => get_option(...), landete
			// damit im gerenderten Seitenquelltext JEDES Besuchers). chat-widget.js
			// fordert sich selbst ein kurzlebiges Storefront-Token ueber diese
			// Aktion an (ki_berater_ajax_fetch_storefront_token() unten) - BEWUSST
			// OHNE Nonce (siehe dortiger Docblock/BUGFIX-Kommentar, Befund
			// Infrastruktur 11.10.2026 S2): eine Nonce ist 12-24 Stunden gueltig
			// und steht hier im Seitenquelltext - genau der Wert, der bei einer
			// aelteren, aus einem Seiten-Cache/CDN ausgelieferten Seite veraltet
			// waere und den Token-Abruf mit 403 scheitern liesse, exakt das
			// Caching-Problem, das DT-45 eigentlich vermeiden sollte.
			'storefrontTokenAction'     => 'ki_berater_fetch_storefront_token',
			'ajaxUrl'                   => admin_url( 'admin-ajax.php' ),
			'fetchProductsBySkusAction' => 'ki_berater_fetch_products_by_skus',
			'fetchProductsBySkusNonce'  => wp_create_nonce( 'ki_berater_fetch_products_by_skus' ),
			// Folgeauftrag "Token-Reduktion Systemprompt" TEIL A (siehe
			// core/tracking/agent.py Modul-Docstring): auf einer echten
			// WooCommerce-Produktseite die WooCommerce-Kategorie-IDs DIESES
			// Produkts mitgeben - chat-widget.js schickt sie unveraendert als
			// produktseiten_external_category_ids an POST /agent/turn
			// (admin/agent.py), das dort ueber subcategory_category_mappings
			// aufgeloest wird. Leeres Array auf jeder Nicht-Produktseite
			// (Startseite usw.) - ki_berater_produktseiten_kategorie_ids()
			// liefert dafuer bereits ein leeres Array zurueck, kein
			// zusaetzlicher is_product()-Check hier noetig.
			'productPageCategoryIds'   => ki_berater_produktseiten_kategorie_ids(),
			// Auftrag "Sprachfallback fuer erste Antwort, lokalisierte
			// Statustexte..." (01.10.2026, siehe BEFUND-antwortsprache-deutsch-
			// trotz-englischer-widget-sprache.md): get_locale() liefert den
			// WordPress-Sprachcode DIESES Shops (z. B. 'en_US', 'de_DE',
			// 'de_DE_formal', 'de_AT', 'de_CH' - dieselben fuenf Codes wie die
			// gebuendelten languages/dtpm-ai-sale-assistant-woocommerce-*.po/mo-
			// Dateinamen dieses Plugins). chat-widget.js schickt diesen Wert
			// unveraendert als seiten_sprache an POST /agent/turn/POST /agent/
			// continue-with-live-data (admin/agent.py) - VORHER gab es dafuer
			// ueberhaupt kein Feld, die Kern-API kannte die Shop-Sprache nicht.
			// Dient dort NUR als Fallback/verstaerkender Hinweis (core/tracking/
			// agent.py _build_system_prompt() Abschnitt 19), NICHT als
			// Ersatz fuer die eigentliche, aus der tatsaechlichen
			// Kundennachricht erkannte Sprache - siehe dortige Begruendung.
			'seitenSprache'            => get_locale(),
			// Auftrag "Widget Phase 1" Teil A Punkt 3 (06.10.2026, V2 "Zahlen
			// und Preise nach Shop-/WooCommerce-Einstellung, nicht nach
			// Widget-Sprache"): chat-widget.js haengte Preise bisher IMMER mit
			// hartem " €" an (toFixed(2) + ' €') - falsch sowohl fuer eine
			// andere Shop-Waehrung (z. B. USD) als auch fuer eine andere
			// Symbolposition/Dezimaltrennzeichen. Jetzt reicht WooCommerce's
			// EIGENE, bereits konfigurierte Formatierung durch (dieselben vier
			// Werte, aus denen wc_price() selbst sein Ergebnis baut) -
			// function_exists()-Checks defensiv, falls WooCommerce ausnahmsweise
			// nicht aktiv ist (ki_berater_chat_widget_is_active() gated bereits
			// auf einen verbundenen Tenant, nicht explizit auf WooCommerce
			// selbst).
			'currencySymbol'           => function_exists( 'get_woocommerce_currency_symbol' ) ? get_woocommerce_currency_symbol() : '€',
			'currencyPosition'         => get_option( 'woocommerce_currency_pos', 'right_space' ),
			'currencyDecimalSeparator' => function_exists( 'wc_get_price_decimal_separator' ) ? wc_get_price_decimal_separator() : ',',
			'currencyThousandSeparator' => function_exists( 'wc_get_price_thousand_separator' ) ? wc_get_price_thousand_separator() : '.',
			'currencyDecimals'         => function_exists( 'wc_get_price_decimals' ) ? wc_get_price_decimals() : 2,
			// Auftrag "Widget Phase 1" Teil A Punkt 2 (06.10.2026, V6 a): der
			// Einwilligungshinweis-Link zeigte bisher auf den hartcodierten,
			// deutschen Slug '/datenschutzerklaerung/' - jetzt die tatsaechlich
			// in Einstellungen > Datenschutz hinterlegte Seite. Leerer String,
			// wenn keine gesetzt ist (get_privacy_policy_url() liefert dann
			// selbst '') - chat-widget.js blendet den Link in diesem Fall aus,
			// KEIN Rueckfall auf den alten festen Slug (der koennte auf einer
			// anderen Website ins Leere laufen).
			'privacyPolicyUrl'         => function_exists( 'get_privacy_policy_url' ) ? get_privacy_policy_url() : '',
			// Folgeauftrag "Umstellung auf Englisch als Quelltext-Sprache"
			// TEIL B: ALLE sichtbaren Text-Literale aus frontend/js/chat-widget.js
			// extrahiert - JS selbst kann WordPress-Uebersetzungsfunktionen
			// nicht direkt nutzen (siehe Diagnose-Bestandsaufnahme), deshalb
			// hier auf Englisch uebersetzt + gewrappt, dann per
			// wp_localize_script() durchgereicht. chat-widget.js liest NUR noch
			// aus diesem strings-Objekt (mit hartcodierten englischen
			// Fallbacks fuer den unwahrscheinlichen Fall eines leeren/fehlenden
			// Objekts), keine eigenen Text-Literale mehr.
			//
			// KORREKTUR Auftrag "Widget Phase 1" Teil A Punkt 1 (06.10.2026):
			// die vorherige Ausnahme oben (DEFAULT_WIDGET_TITEL bleibt
			// hartcodiert deutsch, um exakt den Datenbank-Default zu
			// spiegeln) entfaellt - der JS-Anfangsstandard ist jetzt
			// 'defaultWidgetTitle' unten (uebersetzbarer englischer
			// Quelltext).
			//
			// KORREKTUR Auftrag "Widget Phase 1 Teil 1" (06.10.2026, Dirks
			// Entscheidung 19:40): der vorherige Wortlaut "Start consultation"
			// wird durch "Start assistant" ersetzt. Der Datenbank-Default
			// selbst (tenants.chat_widget_titel) liefert seit der zugehoerigen
			// Migration NULL statt eines hartcodierten Strings, wenn der
			// Haendler nichts gesetzt hat (admin/tenant_registration.py) -
			// dieser Wert HIER greift dadurch jetzt tatsaechlich auf JEDEM
			// Shop ohne eigenen Titel, nicht mehr nur ganz kurz beim ersten
			// Rendern. Bestehende Zeilen mit dem ALTEN deutschen Wert bleiben
			// unveraendert (keine Datenmigration in diesem Auftrag, siehe
			// Rueckmeldung).
			'strings'                   => array(
				'defaultWidgetTitle'        => __( 'Start assistant', 'dtpm-ai-sale-assistant-woocommerce' ),
				'agentRequestFailed'        => __( 'Advisor request failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'streamEndedWithoutFinish'  => __( 'The response stream ended without a completion event.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'feedbackSendFailed'        => __( 'Feedback could not be sent (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'feedbackContextSendFailed' => __( 'Feedback context could not be sent (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'tenantConfigLoadFailed'    => __( 'Tenant configuration could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'greetingLoadFailed'        => __( 'Greeting could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Folgeauftrag "Systematische Pruefung auf verbliebene deutsche
				// Textreste": GET /agent/greeting liefert begruessung jetzt
				// bewusst leer (admin/agent.py _FIXED_GREETING) - dieser
				// WordPress-uebersetzte Text ist der tatsaechliche
				// Begruessungssatz, siehe chat-widget.js renderGreeting().
				'defaultGreeting'           => __( "Nice that you're here! How can I help you today?", 'dtpm-ai-sale-assistant-woocommerce' ),
				'productFetchFailed'        => __( 'Product lookup failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'productFetchFailedGeneric' => __( 'Product lookup failed.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'addToCartFailed'           => __( 'Adding to cart failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'addToCartFailedGeneric'    => __( 'Adding to cart failed.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'bubbleOpenLabel'           => __( 'Open consultation', 'dtpm-ai-sale-assistant-woocommerce' ),
				'closeLabel'                => __( 'Close', 'dtpm-ai-sale-assistant-woocommerce' ),
				'consentIntro'              => __( 'Your messages are sent to an AI service to generate a reply. ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'privacyPolicyLinkText'     => __( 'Privacy Policy', 'dtpm-ai-sale-assistant-woocommerce' ),
				'consentFeedbackHint'       => __( 'If you rate a recommendation as not helpful, an anonymized summary of your request may be stored for improvement.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'consentAccept'             => __( 'Got it', 'dtpm-ai-sale-assistant-woocommerce' ),
				'inputPlaceholder'          => __( 'Your message...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'sendButton'                => __( 'Send', 'dtpm-ai-sale-assistant-woocommerce' ),
				'escalationEmailLinkText'   => __( 'Contact us by email', 'dtpm-ai-sale-assistant-woocommerce' ),
				'escalationUrlLinkText'     => __( 'More help', 'dtpm-ai-sale-assistant-woocommerce' ),
				'youPrefix'                 => __( 'You: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'greetingLoadingLabel'      => __( 'Loading greeting', 'dtpm-ai-sale-assistant-woocommerce' ),
				'answerLoadingLabel'        => __( 'Loading response', 'dtpm-ai-sale-assistant-woocommerce' ),
				'pleaseReloadPage'          => __( 'Please reload the page', 'dtpm-ai-sale-assistant-woocommerce' ),
				'addingToCart'              => __( 'Adding...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'addedToCart'               => __( 'Added ✓', 'dtpm-ai-sale-assistant-woocommerce' ),
				'addToCartErrorRetry'       => __( 'Error - try again', 'dtpm-ai-sale-assistant-woocommerce' ),
				'viewProductDetails'        => __( 'View product details', 'dtpm-ai-sale-assistant-woocommerce' ),
				'addToCartButton'           => __( 'Add to cart', 'dtpm-ai-sale-assistant-woocommerce' ),
				'thumbsUpLabel'             => __( 'Helpful', 'dtpm-ai-sale-assistant-woocommerce' ),
				'thumbsDownLabel'           => __( 'Not helpful', 'dtpm-ai-sale-assistant-woocommerce' ),
				'feedbackThanks'            => __( 'Thanks for your feedback!', 'dtpm-ai-sale-assistant-woocommerce' ),
				'tooManyLiveDataRequests'   => __( 'Too many consecutive live-data requests.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'genericErrorRetry'         => __( 'Something went wrong - please try again.', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Auftrag "Widget Phase 2" (06.10.2026, V5 "sichtbare KI-
				// Kennzeichnung bleibt") - NEU: Untertitel im Kopfbereich +
				// Fusstext, beide verstaerken die KI-Kennzeichnung strukturell
				// (zusaetzlich zum bestehenden Einwilligungshinweis), siehe
				// Mockup.
				'panelSubtitle'             => __( 'AI assistant for this catalog', 'dtpm-ai-sale-assistant-woocommerce' ),
				'footerAiDisclosure'        => __( 'Responses are generated by an AI.', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Auftrag "Widget Phase 3a" Punkt 1 (06.10.2026): Aussage zum
				// LAGERSTATUS zum Zeitpunkt des Abrufs - KEINE Lieferzeitangabe
				// (siehe frontend/js/chat-widget.js renderProductCard()).
				/* translators: Shown on a recommended product card. States stock
				status only, not delivery time. */
				'inStock'                   => __( 'In stock', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Punkt 2: echte produkte_suchen-Trefferzahl in der Denkspur -
				// zwei getrennte Formen (Mehrzahlregeln EN/DE sind hier
				// identisch: 1 -> Singular, sonst Plural, auch fuer 0), die
				// Auswahl passiert in JS (formatSearchHitsLabel()), nicht hier -
				// _n() kann zur Renderzeit dieser Seite die spaetere Laufzeit-
				// Zahl noch nicht kennen.
				'searchHitsOne'             => __( '1 match checked', 'dtpm-ai-sale-assistant-woocommerce' ),
				/* translators: %d: number of product candidates checked during the search (0 or more than 1). */
				'searchHitsOther'           => __( '%d matches checked', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Punkt 3a: "Das habe ich verstanden"-Chipbox, reine Anzeige
				// (kein Entfernen, Punkt 3b zurueckgestellt).
				'wishesBoxLabel'            => __( 'What I understood:', 'dtpm-ai-sale-assistant-woocommerce' ),
				/* translators: %s: a formatted price, e.g. "40.00 €" - shown as "up to 40.00 €". */
				'priceUpTo'                 => __( 'up to %s', 'dtpm-ai-sale-assistant-woocommerce' ),
				/* translators: %s: a formatted price, e.g. "15.00 €" - shown as "from 15.00 €". */
				'priceFrom'                 => __( 'from %s', 'dtpm-ai-sale-assistant-woocommerce' ),
				/* translators: 1: lower formatted price, e.g. "15.00 €". 2: upper formatted price, e.g. "40.00 €" - shown as "15.00 €–40.00 €". */
				'priceBetween'              => __( '%1$s–%2$s', 'dtpm-ai-sale-assistant-woocommerce' ),
			),
		)
	);
}

/**
 * Fuer die vom Chat-Widget per POST /recommend/search ermittelten
 * Kandidaten-SKUs: aktuelle Name/Preis/Lagerstatus per wc_get_products()
 * nachladen (gleiches Muster wie ki_berater_ajax_fetch_content_products()
 * in admin/content-page.php, ABER bewusst OHNE current_user_can()-Pruefung
 * und zusaetzlich als wp_ajax_nopriv_ registriert - Aufrufer sind
 * anonyme Shop-KUNDEN, keine eingeloggten Haendler, siehe Docblock oben).
 * wc_get_products(['sku' => ...]) findet immer nur EIN Produkt je Aufruf,
 * deshalb hier eine Schleife statt einer einzigen Abfrage - bei 20
 * Kandidaten (siehe core/tracking/recommendation.py, _CANDIDATE_POOL_SIZE)
 * unkritisch.
 *
 * Aktuell NICHT verfuegbare Produkte (is_in_stock() === false) werden
 * HIER schon herausgefiltert, nicht erst spaeter - der Lagerstatus dient
 * damit als Aufnahme-/Ausschlusskriterium (der taegliche Cron-Sync,
 * admin/availability-sync.php, filtert zusaetzlich beim naechsten
 * match_product_embeddings()-Aufruf, ist aber bis zu einen Tag alt; hier
 * zaehlt der Live-Stand). product_context (siehe admin/recommendation.py,
 * ShopProductIn) hat kein eigenes Verfuegbarkeits-Feld - deshalb Ausschluss
 * statt Durchreichen eines ungenutzten Felds.
 *
 * image_url (Folgeauftrag, TEIL B): reines Anzeige-Feld fuer die
 * Produktkarten-Thumbnails in chat-widget.js - geht NICHT an
 * POST /recommend/finalize (ShopProductIn/product_context hat kein
 * Bild-Feld, die Kern-API braucht es nicht fuer ihre Logik), bleibt rein
 * client-seitig. null statt Fehler, falls kein Bild hinterlegt ist.
 *
 * ist_variation/variation_id/parent_product_id/product_permalink
 * (Folgeauftrag "Warenkorb-Fix fuer bereits aufgeloeste Varianten", TEIL A):
 * KORREKTUR gegenueber der vorherigen Fassung - die SKU-Suche lief bisher
 * ueber wc_get_products(['sku' => ...]), das NUR den post_type 'product'
 * durchsucht. Variationen sind in WooCommerce aber ein EIGENER post_type
 * ('product_variation') mit eigener SKU, getrennt von der SKU des
 * Elternprodukts - eine Variations-SKU wurde dadurch bisher NIE gefunden
 * (die Schleife sprang bei "empty($matches)" einfach zur naechsten SKU,
 * ohne Fehler - der Warenkorb-Button haette bei jedem Variationsprodukt
 * "so oder so" versagt, unabhaengig davon, ob variation_id ueberhaupt
 * mitgeschickt wird). wc_get_product_id_by_sku() (WooCommerce-Kernfunktion)
 * durchsucht dagegen BEIDE post_types und liefert die tatsaechliche ID -
 * wc_get_product() darauf liefert je nach ID ein WC_Product_Variation- oder
 * ein einfaches/variables WC_Product-Objekt zurueck, is_type('variation')
 * unterscheidet die beiden Faelle. product_permalink zeigt IMMER auf das
 * Elternprodukt (Variationen haben keine eigene oeffentliche Permalink-
 * Seite - Kunden waehlen sie ueber das Dropdown auf der Elternseite aus).
 */
function ki_berater_ajax_fetch_products_by_skus() {
	check_ajax_referer( 'ki_berater_fetch_products_by_skus', 'nonce' );

	if ( ! function_exists( 'wc_get_product_id_by_sku' ) ) {
		wp_send_json_success( array( 'products' => array() ) );
	}

	// Folgeauftrag "Plugin-Check-Falschbefund beheben": wp_unslash() UND
	// sanitize_text_field() jetzt in EINEM Ausdruck (vorher: array_map() in
	// einer Folgezeile) - Plugin Check erkennt eine Bereinigung nur, wenn sie
	// im selben Ausdruck wie der Zugriff auf die Superglobale steht, siehe
	// plugin-check-begruendungen-0.1.90.md. Verhalten unveraendert.
	$skus = isset( $_GET['skus'] ) ? array_map( 'sanitize_text_field', (array) wp_unslash( $_GET['skus'] ) ) : array();

	$products = array();
	foreach ( $skus as $sku ) {
		$product_id = wc_get_product_id_by_sku( $sku );
		if ( ! $product_id ) {
			continue;
		}

		$product = wc_get_product( $product_id );
		if ( ! $product || 'publish' !== $product->get_status() || ! $product->is_in_stock() ) {
			continue;
		}

		$is_variation = $product->is_type( 'variation' );
		$parent_id    = $is_variation ? $product->get_parent_id() : $product->get_id();

		$attributes = array();
		foreach ( $product->get_attributes() as $attribute_name => $attribute ) {
			$attributes[ wc_attribute_label( $attribute_name ) ] = $product->get_attribute( $attribute_name );
		}

		// Thumbnail-Bild-URL (Folgeauftrag, TEIL B): get_image_id() liefert 0,
		// wenn kein Bild hinterlegt ist - wp_get_attachment_image_url()
		// dafuer bewusst NICHT direkt aufgerufen, das wuerde bei 0
		// falsch-negativ akzeptiert (Attachment-ID 0 ist ungueltig). Eine
		// Variation OHNE eigenes Bild faellt automatisch auf get_image_id()
		// des Elternprodukts zurueck (WC_Product_Variation::get_image_id()
		// macht das bereits selbst, kein Sonderfall hier noetig).
		//
		// FIX 4 (Folgeauftrag, Standard-Platzhalter bei fehlendem Bild):
		// KORREKTUR gegenueber der vorherigen Fassung - statt in diesem Fall
		// null zu liefern (Karte dann ganz ohne Bildbereich, siehe
		// chat-widget.js renderProductCard()), jetzt WooCommerce's eigenes
		// Standard-Platzhalterbild (wc_placeholder_img_src()) als
		// Fallback-URL, damit jede Karte konsistent einen Bildbereich zeigt.
		// function_exists()-Check rein defensiv (WooCommerce ist an dieser
		// Stelle bereits aktiv, siehe function_exists()-Check oben in dieser
		// Funktion).
		$image_id  = $product->get_image_id();
		$image_url = $image_id ? wp_get_attachment_image_url( $image_id, 'thumbnail' ) : false;
		if ( ! $image_url && function_exists( 'wc_placeholder_img_src' ) ) {
			$image_url = wc_placeholder_img_src( 'thumbnail' );
		}

		$products[] = array(
			'sku'               => $sku,
			'vaterprodukt_id'   => (string) $parent_id,
			'name'              => $product->get_name(),
			// (object)-Cast, siehe category-analysis-page.php
			// ki_berater_fetch_sample_products() fuer die Begruendung (leeres
			// PHP-Array serialisiert sonst als [] statt {}).
			'attributes'        => (object) $attributes,
			'price'             => (float) $product->get_price(),
			// FIX 4: dank des Platzhalter-Fallbacks oben praktisch immer
			// eine echte URL - null bleibt trotzdem als letzte Absicherung
			// bestehen, falls wc_placeholder_img_src() ausnahmsweise nichts
			// liefert (chat-widget.js rendert dann bewusst gar keinen
			// Bildbereich statt eines kaputten <img>, siehe dort).
			'image_url'         => $image_url ? $image_url : null,
			'ist_variation'     => $is_variation,
			'variation_id'      => $is_variation ? (string) $product->get_id() : null,
			'parent_product_id' => (string) $parent_id,
			'product_permalink' => get_permalink( $parent_id ),
			// Folgeauftrag "Varianten-Attribut-Klassifizierung als
			// Onboarding-Schritt" (TEIL D): das empfohlene SKU kann auch das
			// VATERPRODUKT eines Variationsprodukts selbst sein - naemlich
			// dann, wenn die Produktabdeckung (TEIL C, content-page.php)
			// dieses Produkt als EINE Zeile embedded hat, weil keines seiner
			// unterscheidenden Attribute als relevant bestaetigt ist. Ein
			// direktes "In den Warenkorb" fuer ein variables Vaterprodukt
			// OHNE gewaehlte Variante schlaegt bei WooCommerce fehl (dessen
			// wc-ajax=add_to_cart braucht dafuer zwingend eine
			// variation_id) - chat-widget.js zeigt in diesem Fall
			// stattdessen einen "Produktdetails ansehen"-Link auf
			// product_permalink oben (siehe renderProductCard()).
			'ist_variabler_vaterartikel' => $product->is_type( 'variable' ),
		);
	}

	wp_send_json_success( array( 'products' => $products ) );
}

/**
 * DT-45 (Folgeauftrag "WooCommerce-Plugin: Mandanten-Secret nicht mehr im
 * Quelltext, Token serverseitig beziehen"): liefert ein frisches,
 * kurzlebiges Storefront-Token (admin/tenant_registration.py POST
 * /tenants/{tenant_id}/storefront-token, core/tenant/storefront_token.py,
 * 15 Minuten gueltig) an chat-widget.js - das dauerhafte Mandanten-Secret
 * (ki_berater_auth_headers(), ki-berater.php) wird dafuer HIER,
 * SERVERSEITIG verwendet und verlaesst diesen Aufruf nie, der Browser
 * bekommt ausschliesslich das Ausstellungsergebnis. Gleiches
 * Fehlerbehandlungs-Muster wie ki_berater_ajax_connect_store()
 * (ki-berater.php): dieselbe, bewusst generische Fehlermeldung bei
 * Nichterreichbarkeit - der Kern-API-Dienst unterscheidet ohnehin nicht
 * zwischen "Netzwerkfehler" und "falscher Status", und chat-widget.js
 * braucht fuer seine bereits bestehenden Fallbacks (siehe dortiger
 * Modul-Docstring, STR_GENERIC_ERROR_RETRY/stille Catches) keine
 * granularere Unterscheidung.
 *
 * BUGFIX (Befund Infrastruktur 11.10.2026, S2): urspruenglich zusaetzlich
 * per check_ajax_referer()-Nonce geschuetzt - bewusst entfernt, siehe
 * Datei-Docblock oben fuer die volle Begruendung (machte den Abruf vom
 * Seiten-Cache abhaengig, ohne echten Schutzgewinn fuer anonyme Besucher).
 * Die eigentliche Berechtigung ("dieser Shop darf ein Token fuer SEINEN
 * Mandanten bekommen") liegt ausschliesslich im serverseitig gespeicherten
 * Secret, das dieser Aufruf verwendet - anders als bei
 * ki_berater_ajax_fetch_products_by_skus() oben, das weiterhin per Nonce
 * geschuetzt ist (dort unveraendert, kein Caching-Problem: der WooCommerce-
 * Warenkorb selbst ist pro Besucher ohnehin nie Teil einer gecachten Seite).
 */
function ki_berater_ajax_fetch_storefront_token() {
	if ( ! ki_berater_hat_eingerichtete_verbindung() ) {
		wp_send_json_error( array( 'message' => __( 'Not connected.', 'dtpm-ai-sale-assistant-woocommerce' ) ), 401 );
	}

	$tenant_id = get_option( 'ki_berater_tenant_id' );
	$response  = wp_remote_post(
		trailingslashit( KI_BERATER_API_URL ) . 'tenants/' . $tenant_id . '/storefront-token',
		array(
			'headers' => ki_berater_auth_headers(),
			'timeout' => 10,
		)
	);

	if ( is_wp_error( $response ) || 200 !== wp_remote_retrieve_response_code( $response ) ) {
		wp_send_json_error( array( 'message' => __( 'Connecting to the DT-PM AI Sale Assistant service failed - please try again in a moment.', 'dtpm-ai-sale-assistant-woocommerce' ) ), 502 );
	}

	// BUGFIX (Befund Infrastruktur 11.10.2026, Plugin 1.2.0 nicht
	// auslieferbar, B1 blockierend): die Kern-API antwortet mit
	// storefront_token/gueltig_sekunden (admin/tenant_registration.py
	// StorefrontTokenResponse), nicht mit token/gueltig_bis - dieser Aufruf
	// las bisher IMMER ein leeres token, das Widget bekam dadurch NIE ein
	// gueltiges Token (jeder der sechs Kern-API-Aufrufe des Widgets ging
	// ins Leere, siehe BEFUND-plugin-1.2.0-storefront-token-2026-10-11.md).
	// gueltigBis wird hier aus gueltig_sekunden berechnet (absoluter
	// ISO-8601-Zeitpunkt in UTC, siehe frontend/js/chat-widget.js
	// ensureStorefrontToken(), das gueltigBis per "new Date(...)" parst) -
	// die Kern-API liefert bewusst eine Dauer, keinen Zeitpunkt (sie kennt
	// die Browser-Uhrzeit nicht).
	$body = json_decode( wp_remote_retrieve_body( $response ), true );
	if ( empty( $body['storefront_token'] ) || empty( $body['gueltig_sekunden'] ) ) {
		wp_send_json_error( array( 'message' => __( 'Connecting to the DT-PM AI Sale Assistant service failed - please try again in a moment.', 'dtpm-ai-sale-assistant-woocommerce' ) ), 502 );
	}

	wp_send_json_success(
		array(
			'token'      => $body['storefront_token'],
			'gueltigBis' => gmdate( 'c', time() + (int) $body['gueltig_sekunden'] ),
		)
	);
}

/**
 * Minimales, leeres Wurzel-Element im Footer jeder Frontend-Seite - der
 * gesamte Chat wird client-seitig hineingebaut (siehe Docblock oben).
 */
function ki_berater_render_chat_widget_root() {
	if ( ! ki_berater_chat_widget_is_active() ) {
		return;
	}
	?>
	<div id="ki-berater-widget-root"></div>
	<?php
}
