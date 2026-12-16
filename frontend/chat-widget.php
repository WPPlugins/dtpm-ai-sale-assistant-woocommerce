<?php
/**
 * Chat-Widget-Rahmen: Shop-Frontend, NICHT wp-admin - eigener Hook
 * wp_enqueue_scripts (nicht admin_enqueue_scripts) und wp_footer statt
 * einer wp-admin-Seite. Rendert selbst nur ein minimales, leeres
 * Wurzel-Element - der gesamte Chat wird client-seitig in einem
 * Shadow-DOM-Container aufgebaut (siehe frontend/js/chat-widget.js), um
 * Style-Kollisionen mit dem Shop-Theme in beide Richtungen zu vermeiden.
 *
 * Komplett getrennt vom wp-admin-Dashboard (admin/dashboard-page.php) -
 * kein gemeinsamer Code, kein gemeinsames CSS/JS-Bundle.
 *
 * ki_berater_ajax_fetch_products_by_skus() und
 * ki_berater_ajax_fetch_storefront_token() unten registrieren zusaetzlich
 * zu wp_ajax_ auch wp_ajax_nopriv_ - beide bedienen anonyme Shop-Kunden im
 * Chat-Widget. Die AJAX-Handler unter admin/*.php sind dagegen
 * current_user_can('manage_options')-geschuetzte wp-admin-Werkzeuge.
 *
 * Das dauerhafte Mandanten-Secret (ki_berater_api_secret) wird NICHT per
 * wp_localize_script() in den Seitenquelltext eingebettet - chat-widget.js
 * fordert statt des Secrets selbst ein kurzlebiges Storefront-Token ueber
 * ki_berater_ajax_fetch_storefront_token() unten an (admin-ajax.php-
 * Antworten werden von JEDEM gaengigen Seiten-Cache-Plugin/CDN
 * grundsaetzlich NICHT mitgecacht, anders als der server-gerenderte
 * Seitenquelltext selbst). Das Secret selbst bleibt dabei vollstaendig
 * serverseitig (ki_berater_auth_headers(), ki-berater.php) - identisches
 * Prinzip wie ki_berater_ajax_connect_store() dort.
 *
 * ki_berater_ajax_fetch_storefront_token() ist bewusst OHNE
 * check_ajax_referer()-Nonce: die Nonce stuende im server-gerenderten
 * Seitenquelltext und ist wie jeder andere Teil davon 12-24 Stunden
 * gueltig. Eine aus einem Seiten-Cache/CDN ausgelieferte, aeltere Seite
 * lieferte dadurch eine abgelaufene Nonce aus - der Token-Abruf schluege
 * mit 403 fehl, das Widget startete gar nicht. Die Nonce schuetzte hier
 * zudem ohnehin nichts: sie ist fuer ALLE anonymen Besucher identisch und
 * oeffentlich im Quelltext sichtbar, keine besucherspezifische
 * Berechtigung. Die eigentliche Berechtigung liegt ausschliesslich im
 * serverseitig gespeicherten Mandanten-Secret. Die kurze Lebensdauer des
 * ausgestellten Tokens begrenzt den Schaden bei Missbrauch (15 Minuten,
 * core/tenant/storefront_token.py) - eine Ratenbremse der Kern-API gibt es
 * dafuer NICHT (core/llm/rate_limiter.py begrenzt ausschliesslich eigene
 * Mistral-API-Aufrufe, keine Browser-Endpunkte). Weder hier noch bei
 * POST /agent/continue-with-live-data existiert eine Begrenzung je
 * Besucher/IP.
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
// bestellung_abrufen-Pause, gleiches
// Nonce-Schutz-Muster wie ki_berater_fetch_products_by_skus (anders als
// ki_berater_fetch_storefront_token - dieser Aufruf laeuft NICHT bei jedem
// Seitenaufruf, sondern nur waehrend eines aktiven Chat-Gespraechs, kein
// Seiten-Cache-Problem wie beim Token-Abruf, siehe dortiger Docblock).
add_action( 'wp_ajax_ki_berater_fetch_order', 'ki_berater_ajax_fetch_order' );
add_action( 'wp_ajax_nopriv_ki_berater_fetch_order', 'ki_berater_ajax_fetch_order' );
// bestellhistorie_abrufen-Pause,
// gleiches Nonce-Schutz-Muster wie ki_berater_fetch_order oben.
add_action( 'wp_ajax_ki_berater_fetch_bestellhistorie', 'ki_berater_ajax_fetch_bestellhistorie' );
add_action( 'wp_ajax_nopriv_ki_berater_fetch_bestellhistorie', 'ki_berater_ajax_fetch_bestellhistorie' );
// an_mitarbeiter_uebergeben-Bestaetigung,
// gleiches Nonce-Schutz-Muster wie oben.
add_action( 'wp_ajax_ki_berater_send_uebergabe', 'ki_berater_ajax_send_uebergabe' );
add_action( 'wp_ajax_nopriv_ki_berater_send_uebergabe', 'ki_berater_ajax_send_uebergabe' );
// DT-276 Schritt 3: anliegen_melden-Bestaetigung - BEWUSST ohne nopriv,
// ein Anliegen gibt es nur zu einer eigenen Bestellung eines eingeloggten
// Kunden (der Handler prueft das zusaetzlich selbst).
add_action( 'wp_ajax_ki_berater_send_anliegen', 'ki_berater_ajax_send_anliegen' );

/**
 * Nur aktiv, wenn der Shop tatsaechlich verbunden ist (Tenant-
 * Selbstregistrierung, ki-berater.php ki_berater_activate()) - ein Widget ohne Tenant dahinter haette ohnehin
 * nichts zu tun. Gleiche Pruefung wie ki_berater_is_own_screen()-Kontext
 * in wp-admin, hier fuers Frontend.
 */
function ki_berater_chat_widget_is_active() {
	return (bool) get_option( 'ki_berater_tenant_id' );
}

/**
 * DT-518: In der Kasse erscheint das Widget nicht. Der Chat-Button haengt
 * fest unten rechts und verdeckte am Telefon den Bereich direkt ueber
 * "Zahlungspflichtig bestellen", z. B. die Fehlermeldung zur
 * Altersbestaetigung (Fund in DT-515). In der Kasse soll nichts den
 * Abschluss stoeren. Das gilt fuer die klassische und die Block-Kasse und
 * fuer "Bestellung bezahlen" (is_checkout() deckt alle ab).
 * Die Bestellbestaetigung gehoert fuer WooCommerce ebenfalls zur Kasse,
 * behaelt das Widget aber: dort steht kein Formular, und Fragen zur
 * gerade aufgegebenen Bestellung sind dort sinnvoll.
 */
function ki_berater_chat_widget_auf_kassenseite() {
	if ( ! function_exists( 'is_checkout' ) || ! is_checkout() ) {
		return false;
	}
	if ( function_exists( 'is_order_received_page' ) && is_order_received_page() ) {
		return false;
	}
	return true;
}

/**
 * Siehe core/tracking/agent.py Modul-Docstring: liefert die WooCommerce-
 * Kategorie-IDs des Produkts, auf dessen Seite sich der Kunde GERADE
 * befindet - is_product() ist WooCommerce's eigene, zuverlaessige Pruefung
 * fuer "ist das hier eine einzelne Produktseite" (Startseite/Shop-Uebersicht/
 * jede andere Seite liefern false). Leeres Array in JEDEM anderen Fall
 * (keine Produktseite, WooCommerce/get_the_ID() nicht verfuegbar, Produkt
 * ohne zugeordnete Kategorie) - kein Fehler, admin/agent.py behandelt ein
 * leeres/fehlendes produktseiten_external_category_ids identisch zum
 * Verhalten ohne Produktseite (voller Subkategorien-Katalog).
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
	if ( ! $tenant_id || ki_berater_chat_widget_auf_kassenseite() ) {
		return;
	}

	wp_enqueue_style(
		'ki-berater-chat-widget',
		KI_BERATER_PLUGIN_URL . 'frontend/css/chat-widget.css',
		array(),
		KI_BERATER_VERSION
	);

	// Plattformneutraler Widget-Kern + WordPress-Adapter.
	// widget-sdk-bundle.js wird von
	// widget-sdk/scripts/build.mjs erzeugt und eingecheckt, der lesbare
	// Quelltext liegt daneben in frontend/js/widget-sdk-src/.
	wp_enqueue_script(
		'ki-berater-chat-widget',
		KI_BERATER_PLUGIN_URL . 'frontend/js/widget-sdk-bundle.js',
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
			// Eskalation: mailto an die WordPress-Standard-Admin-E-Mail, kein
			// neues Setting noetig - nur die manuelle, jederzeit verfuegbare
			// Eskalation.
			// Im Widget-Kern heisst dieses Feld shopEmail, nicht adminEmail.
			'shopEmail'                 => get_option( 'admin_email' ),
			// Empfehlungs-Anbindung: direkter Aufruf der Kern-API aus dem
			// Shop-Frontend, gleiches Muster wie admin/js/*.js
			// (apiUrl+tenantId).
			'apiUrl'                    => KI_BERATER_API_URL,
			'tenantId'                  => $tenant_id,
			// KEIN Secret hier (siehe Datei-Docblock oben fuer die volle
			// Begruendung - es landete sonst im gerenderten Seitenquelltext
			// JEDES Besuchers). chat-widget.js fordert sich selbst ein
			// kurzlebiges Storefront-Token ueber diese Aktion an
			// (ki_berater_ajax_fetch_storefront_token() unten) - BEWUSST OHNE
			// Nonce (siehe dortiger Docblock): eine Nonce ist 12-24 Stunden
			// gueltig und stuende hier im Seitenquelltext - genau der Wert, der
			// bei einer aelteren, aus einem Seiten-Cache/CDN ausgelieferten
			// Seite veraltet waere und den Token-Abruf mit 403 scheitern liesse.
			'storefrontTokenAction'     => 'ki_berater_fetch_storefront_token',
			'ajaxUrl'                   => admin_url( 'admin-ajax.php' ),
			'fetchProductsBySkusAction' => 'ki_berater_fetch_products_by_skus',
			'fetchProductsBySkusNonce'  => wp_create_nonce( 'ki_berater_fetch_products_by_skus' ),
			// bestellung_abrufen-Pause, gleiches Nonce-Muster wie oben.
			'fetchOrderAction'         => 'ki_berater_fetch_order',
			'fetchOrderNonce'          => wp_create_nonce( 'ki_berater_fetch_order' ),
			// bestellhistorie_abrufen-Pause, gleiches Nonce-Muster wie oben.
			'fetchBestellhistorieAction' => 'ki_berater_fetch_bestellhistorie',
			'fetchBestellhistorieNonce'  => wp_create_nonce( 'ki_berater_fetch_bestellhistorie' ),
			// an_mitarbeiter_uebergeben-Bestaetigung, gleiches Nonce-Muster wie oben.
			'sendUebergabeAction'       => 'ki_berater_send_uebergabe',
			'sendUebergabeNonce'        => wp_create_nonce( 'ki_berater_send_uebergabe' ),
			// DT-276 Schritt 3: nur fuer eingeloggte Kunden gesetzt - ohne
			// beide Werte bietet der WordPress-Adapter sendAnliegen() nicht
			// an, und der Widget-Kern fordert anliegen_melden nicht an.
			'sendAnliegenAction'        => is_user_logged_in() ? 'ki_berater_send_anliegen' : '',
			'sendAnliegenNonce'         => is_user_logged_in() ? wp_create_nonce( 'ki_berater_send_anliegen' ) : '',
			// Entscheidet, ob das Widget ein Kontaktformular (Gast)
			// oder die Konto-E-Mail (eingeloggt, siehe
			// ki_berater_ajax_send_uebergabe()) fuer die Uebergabe-Bestaetigung
			// zeigt - rein fuer die ANZEIGE, die eigentliche Adresse wird im
			// eingeloggten Fall ausschliesslich serverseitig ermittelt.
			'isLoggedIn'                => is_user_logged_in(),
			// Siehe core/tracking/agent.py Modul-Docstring: auf einer echten
			// WooCommerce-Produktseite die WooCommerce-Kategorie-IDs DIESES
			// Produkts mitgeben - chat-widget.js schickt sie unveraendert als
			// produktseiten_external_category_ids an POST /agent/turn
			// (admin/agent.py), das dort ueber subcategory_category_mappings
			// aufgeloest wird. Leeres Array auf jeder Nicht-Produktseite
			// (Startseite usw.) - ki_berater_produktseiten_kategorie_ids()
			// liefert dafuer bereits ein leeres Array zurueck, kein
			// zusaetzlicher is_product()-Check hier noetig.
			'productPageCategoryIds'   => ki_berater_produktseiten_kategorie_ids(),
			// get_locale() liefert den
			// WordPress-Sprachcode DIESES Shops (z. B. 'en_US', 'de_DE',
			// 'de_DE_formal', 'de_AT', 'de_CH' - dieselben fuenf Codes wie die
			// gebuendelten languages/dtpm-ai-sale-assistant-woocommerce-*.po/mo-
			// Dateinamen dieses Plugins). chat-widget.js schickt diesen Wert
			// unveraendert als seiten_sprache an POST /agent/turn/POST /agent/
			// continue-with-live-data (admin/agent.py). Dient dort NUR als Fallback/verstaerkender Hinweis (core/tracking/
			// agent.py _build_system_prompt() Abschnitt 19), NICHT als
			// Ersatz fuer die eigentliche, aus der tatsaechlichen
			// Kundennachricht erkannte Sprache - siehe dortige Begruendung.
			// Im Widget-Kern heisst dieses Feld pageLanguage, dazu zusaetzlich
			// locale (beide mit demselben Wert, da WordPress nur EINE
			// get_locale() fuer beide Zwecke hat).
			'pageLanguage'             => get_locale(),
			'locale'                   => get_locale(),
			// Zahlen und Preise nach Shop-/WooCommerce-Einstellung, nicht nach
			// Widget-Sprache: ein fest angehaengtes " €" waere falsch sowohl
			// fuer eine andere Shop-Waehrung (z. B. USD) als auch fuer eine
			// andere Symbolposition/Dezimaltrennzeichen. Deshalb reicht das
			// Plugin WooCommerce's EIGENE, bereits konfigurierte Formatierung
			// durch (dieselben Werte, aus denen wc_price() selbst sein
			// Ergebnis baut) -
			// function_exists()-Checks defensiv, falls WooCommerce ausnahmsweise
			// nicht aktiv ist (ki_berater_chat_widget_is_active() gated bereits
			// auf einen verbundenen Tenant, nicht explizit auf WooCommerce
			// selbst).
			'currencySymbol'           => function_exists( 'get_woocommerce_currency_symbol' ) ? get_woocommerce_currency_symbol() : '€',
			'currencyPosition'         => get_option( 'woocommerce_currency_pos', 'right_space' ),
			'currencyDecimalSeparator' => function_exists( 'wc_get_price_decimal_separator' ) ? wc_get_price_decimal_separator() : ',',
			'currencyThousandSeparator' => function_exists( 'wc_get_price_thousand_separator' ) ? wc_get_price_thousand_separator() : '.',
			'currencyDecimals'         => function_exists( 'wc_get_price_decimals' ) ? wc_get_price_decimals() : 2,
			// Einwilligungshinweis-Link: die tatsaechlich in Einstellungen >
			// Datenschutz hinterlegte Seite. Leerer String, wenn keine gesetzt
			// ist (get_privacy_policy_url() liefert dann selbst '') -
			// chat-widget.js blendet den Link in diesem Fall aus, KEIN
			// Rueckfall auf einen festen Slug (der koennte auf einer anderen
			// Website ins Leere laufen).
			// Im Widget-Kern heisst dieses Feld privacyUrl, nicht privacyPolicyUrl.
			'privacyUrl'               => function_exists( 'get_privacy_policy_url' ) ? get_privacy_policy_url() : '',
			// WordPress-spezifische Selektor-/CSS-Variablenlisten fuer die
			// Uebernahme der Theme-Gestaltung, als theme.stages fuer
			// resolveThemeDesignValues() im Widget-Kern - adapterseitig statt
			// im Kern hartkodiert, damit der Kern plattformneutral bleibt.
			'theme'                    => array(
				'stages' => array(
					array(
						'type'       => 'element',
						'candidates' => array(
							array( 'selector' => '.single_add_to_cart_button', 'colorProperty' => 'backgroundColor' ),
							array( 'selector' => '.add_to_cart_button', 'colorProperty' => 'backgroundColor' ),
							array( 'selector' => '.wp-element-button', 'colorProperty' => 'backgroundColor' ),
							array( 'selector' => '.wc-block-components-button', 'colorProperty' => 'backgroundColor' ),
							array( 'selector' => '.button.alt', 'colorProperty' => 'backgroundColor' ),
						),
					),
					array(
						'type'           => 'css-custom-property',
						'colorNames'     => array(
							'--wp--preset--color--primary',
							'--wp--preset--color--contrast',
							'--wp--preset--color--accent',
							'--wp--preset--color--accent-1',
							'--wp--preset--color--secondary',
						),
						'fontNames'      => array(
							'--wp--preset--font-family--body',
							'--wp--preset--font-family--heading',
							'--wp--preset--font-family--system-font',
							'--wp--preset--font-family--system-sans-serif',
						),
						'radiusSelectors' => array( '.wp-element-button', '.wc-block-components-button', 'button' ),
					),
					array(
						'type'       => 'element',
						'candidates' => array(
							array( 'selector' => 'input[type="submit"]', 'colorProperty' => 'backgroundColor' ),
							array( 'selector' => '.button', 'colorProperty' => 'backgroundColor' ),
							array( 'selector' => 'a', 'colorProperty' => 'color' ),
						),
					),
				),
			),
			// ALLE sichtbaren Text-Literale des Widgets - JS selbst kann
			// WordPress-Uebersetzungsfunktionen nicht direkt nutzen, deshalb
			// hier mit englischem Quelltext gewrappt und per
			// wp_localize_script() durchgereicht. chat-widget.js liest NUR
			// aus diesem strings-Objekt (mit hartcodierten englischen
			// Fallbacks fuer den unwahrscheinlichen Fall eines leeren/fehlenden
			// Objekts), keine eigenen Text-Literale.
			//
			// 'defaultWidgetTitle' ist der JS-Anfangsstandard fuer den
			// Widget-Titel. Der Datenbank-Default (tenants.chat_widget_titel)
			// liefert NULL statt eines hartcodierten Strings, wenn der
			// Haendler nichts gesetzt hat (admin/tenant_registration.py) -
			// dieser Wert HIER greift dadurch auf JEDEM Shop ohne eigenen
			// Titel. Vom Haendler weiterhin ueber chat_widget_titel aenderbar;
			// ein bereits gesetzter eigener Titel bleibt unberuehrt.
			// Bestandsmandanten mit einem aelteren, in der DB gespeicherten
			// Wert (z. B. 'Beratung starten') behalten diesen.
			'strings'                   => array(
				'defaultWidgetTitle'        => __( 'Ask Nori', 'dtpm-ai-sale-assistant-woocommerce' ),
				'agentRequestFailed'        => __( 'Advisor request failed (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'streamEndedWithoutFinish'  => __( 'The response stream ended without a completion event.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'feedbackSendFailed'        => __( 'Feedback could not be sent (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'feedbackContextSendFailed' => __( 'Feedback context could not be sent (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'tenantConfigLoadFailed'    => __( 'Tenant configuration could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'greetingLoadFailed'        => __( 'Greeting could not be loaded (HTTP ', 'dtpm-ai-sale-assistant-woocommerce' ),
				// GET /agent/greeting liefert begruessung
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
				// Antwort bei HTTP 429 (Rate-Limit der Kern-API).
				/* translators: %d: number of seconds the visitor should wait before sending again. */
				'rateLimited'               => __( 'Too many requests right now - please try again in %d seconds.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'rateLimitedGeneric'        => __( 'Too many requests right now - please wait a moment and try again.', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Untertitel im Kopfbereich + Fusstext, beide verstaerken die
				// sichtbare KI-Kennzeichnung strukturell (zusaetzlich zum
				// bestehenden Einwilligungshinweis).
				'panelSubtitle'             => __( 'AI assistant for this catalog', 'dtpm-ai-sale-assistant-woocommerce' ),
				'footerAiDisclosure'        => __( 'Responses are generated by an AI.', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Aussage zum
				// LAGERSTATUS zum Zeitpunkt des Abrufs - KEINE Lieferzeitangabe
				// (siehe frontend/js/chat-widget.js renderProductCard()).
				/* translators: Shown on a recommended product card. States stock
				status only, not delivery time. */
				'inStock'                   => __( 'In stock', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Echte produkte_suchen-Trefferzahl in der Denkspur -
				// zwei getrennte Formen (Mehrzahlregeln EN/DE sind hier
				// identisch: 1 -> Singular, sonst Plural, auch fuer 0), die
				// Auswahl passiert in JS (formatSearchHitsLabel()), nicht hier -
				// _n() kann zur Renderzeit dieser Seite die spaetere Laufzeit-
				// Zahl noch nicht kennen.
				'searchHitsOne'             => __( '1 match checked', 'dtpm-ai-sale-assistant-woocommerce' ),
				/* translators: %d: number of product candidates checked during the search (0 or more than 1). */
				'searchHitsOther'           => __( '%d matches checked', 'dtpm-ai-sale-assistant-woocommerce' ),
				// "Das habe ich verstanden"-Chipbox, reine Anzeige
				// (kein Entfernen einzelner Eintraege).
				'wishesBoxLabel'            => __( 'What I understood:', 'dtpm-ai-sale-assistant-woocommerce' ),
				/* translators: %s: a formatted price, e.g. "40.00 €" - shown as "up to 40.00 €". */
				'priceUpTo'                 => __( 'up to %s', 'dtpm-ai-sale-assistant-woocommerce' ),
				/* translators: %s: a formatted price, e.g. "15.00 €" - shown as "from 15.00 €". */
				'priceFrom'                 => __( 'from %s', 'dtpm-ai-sale-assistant-woocommerce' ),
				/* translators: 1: lower formatted price, e.g. "15.00 €". 2: upper formatted price, e.g. "40.00 €" - shown as "15.00 €–40.00 €". */
				'priceBetween'              => __( '%1$s–%2$s', 'dtpm-ai-sale-assistant-woocommerce' ),
				// an_mitarbeiter_uebergeben-
				// Bestaetigungskarte (siehe js/chat-widget.js appendUebergabeBestaetigung()).
				// privacyPolicyLinkText (oben, bereits vorhanden) wird fuer den
				// Datenschutz-Link wiederverwendet, kein neuer String dafuer noetig.
				'uebergabeSummaryIntro'     => __( "This would be forwarded to our team - you can still edit it:", 'dtpm-ai-sale-assistant-woocommerce' ),
				/* translators: %s: order number */
				'anliegenSummaryIntro'      => __( 'This request about order %s would be forwarded to the shop, which decides on it - you can still edit it:', 'dtpm-ai-sale-assistant-woocommerce' ),
				'uebergabePurposeNote'      => __( 'This message will be sent by email to our shop.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'uebergabeContactHeading'   => __( 'How can we reach you?', 'dtpm-ai-sale-assistant-woocommerce' ),
				'uebergabeEmailLabel'       => __( 'Email address (required)', 'dtpm-ai-sale-assistant-woocommerce' ),
				'uebergabePhoneLabel'       => __( 'Phone number (optional)', 'dtpm-ai-sale-assistant-woocommerce' ),
				'uebergabeSendButton'       => __( 'Yes, send now', 'dtpm-ai-sale-assistant-woocommerce' ),
				'uebergabeCancelButton'     => __( 'No, not now', 'dtpm-ai-sale-assistant-woocommerce' ),
				/* translators: %s: the customer's own contact email address, appended by chat-widget.js - shown as "Sent - the reply will arrive by email at jane@example.com." */
				'uebergabeSuccessPrefix'    => __( 'Sent - the reply will arrive by email at ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'uebergabeFailurePrefix'    => __( 'Sending failed. Please contact us directly instead: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'uebergabeInvalidEmailError' => __( 'Please enter a valid email address.', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Werden bereits lokalisiert als tool_result-Hinweis an die
				// Kern-API durchgereicht (admin/agent.py UebergabeErgebnisIn),
				// NICHT nur im Widget angezeigt - siehe core/tracking/agent.py
				// build_uebergabe_tool_result()-Docstring.
				'uebergabeDeclinedHint'     => __( 'The customer chose not to send this.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'uebergabeLimitReachedHint' => __( 'Only one handover is allowed per conversation; a handover was already sent earlier in this chat.', 'dtpm-ai-sale-assistant-woocommerce' ),
			),
		)
	);

	// widget-sdk-bundle.js liefert das globale DTPM ({init,
	// createWordPressAdapter}). Der Kern wartet selbst auf DOMContentLoaded,
	// deshalb kann init() hier sofort laufen.
	wp_add_inline_script(
		'ki-berater-chat-widget',
		'kiBeraterChatWidgetConfig.adapter = DTPM.createWordPressAdapter( kiBeraterChatWidgetConfig ); DTPM.init( kiBeraterChatWidgetConfig );'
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
 * image_url: reines Anzeige-Feld fuer die
 * Produktkarten-Thumbnails in chat-widget.js - geht NICHT an
 * POST /recommend/finalize (ShopProductIn/product_context hat kein
 * Bild-Feld, die Kern-API braucht es nicht fuer ihre Logik), bleibt rein
 * client-seitig. null statt Fehler, falls kein Bild hinterlegt ist.
 *
 * ist_variation/variation_id/parent_product_id/product_permalink: die
 * SKU-Suche laeuft bewusst NICHT ueber wc_get_products(['sku' => ...]), das
 * NUR den post_type 'product' durchsucht. Variationen sind in WooCommerce
 * ein EIGENER post_type ('product_variation') mit eigener SKU, getrennt von
 * der SKU des Elternprodukts - eine Variations-SKU wuerde dort NIE gefunden.
 * wc_get_product_id_by_sku() (WooCommerce-Kernfunktion)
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

	// wp_unslash() UND sanitize_text_field() in EINEM Ausdruck - Plugin
	// Check erkennt eine Bereinigung nur, wenn sie im selben Ausdruck wie
	// der Zugriff auf die Superglobale steht.
	$skus = isset( $_GET['skus'] ) ? array_map( 'sanitize_text_field', (array) wp_unslash( $_GET['skus'] ) ) : array();

	// Obergrenze fuer die Anzahl SKUs je Aufruf - ohne sie koennte ein
	// einzelner Besucher beliebig viele WooCommerce-Datenbankzugriffe (wc_get_product_id_by_sku()/
	// wc_get_product() je SKU) in einem Aufruf ausloesen. Bewusst
	// abschneiden statt mit einem Fehler abzulehnen - der Agent fragt laut
	// Systemprompt ohnehin nur wenige SKUs je Zug ab (siehe
	// KI_BERATER_LIVE_DATA_MAX_SKUS-Default in admin/agent.py, derselbe
	// Wert - beide Grenzen halten, weil hier wie dort 20 hartcodiert ist,
	// nicht weil sie technisch gekoppelt sind). Die eigentliche, gepruefte
	// Durchsetzung inkl. Protokollierung passiert in der Kern-API
	// (POST /agent/continue-with-live-data) - diese Grenze hier ist nur
	// eine fruehe, lastsenkende Vorfilterung.
	if ( count( $skus ) > 20 ) {
		$skus = array_slice( $skus, 0, 20 );
	}

	$products = array();
	foreach ( $skus as $sku ) {
		$product_id = wc_get_product_id_by_sku( $sku );
		$product    = $product_id ? wc_get_product( $product_id ) : ki_berater_produkt_ohne_sku_laden( $sku );
		if ( ! $product || 'publish' !== $product->get_status() || ! $product->is_in_stock() ) {
			continue;
		}

		$is_variation = $product->is_type( 'variation' );
		$parent_id    = $is_variation ? $product->get_parent_id() : $product->get_id();

		$attributes = array();
		foreach ( $product->get_attributes() as $attribute_name => $attribute ) {
			$attributes[ wc_attribute_label( $attribute_name ) ] = $product->get_attribute( $attribute_name );
		}

		// Thumbnail-Bild-URL: get_image_id() liefert 0,
		// wenn kein Bild hinterlegt ist - wp_get_attachment_image_url()
		// dafuer bewusst NICHT direkt aufgerufen, das wuerde bei 0
		// falsch-negativ akzeptiert (Attachment-ID 0 ist ungueltig). Eine
		// Variation OHNE eigenes Bild faellt automatisch auf get_image_id()
		// des Elternprodukts zurueck (WC_Product_Variation::get_image_id()
		// macht das bereits selbst, kein Sonderfall hier noetig).
		//
		// Standard-Platzhalter bei fehlendem Bild: statt in diesem Fall
		// null zu liefern (Karte dann ganz ohne Bildbereich, siehe
		// chat-widget.js renderProductCard()), WooCommerce's eigenes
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
			// Dank des Platzhalter-Fallbacks oben praktisch immer
			// eine echte URL - null bleibt trotzdem als letzte Absicherung
			// bestehen, falls wc_placeholder_img_src() ausnahmsweise nichts
			// liefert (chat-widget.js rendert dann bewusst gar keinen
			// Bildbereich statt eines kaputten <img>, siehe dort).
			'image_url'         => $image_url ? $image_url : null,
			'ist_variation'     => $is_variation,
			'variation_id'      => $is_variation ? (string) $product->get_id() : null,
			'parent_product_id' => (string) $parent_id,
			'product_permalink' => get_permalink( $parent_id ),
			// Das empfohlene SKU kann auch das
			// VATERPRODUKT eines Variationsprodukts selbst sein - naemlich
			// dann, wenn die Produktabdeckung (content-page.php)
			// dieses Produkt als EINE Zeile embedded hat, weil keines seiner
			// unterscheidenden Attribute als relevant bestaetigt ist. Ein
			// direktes "In den Warenkorb" fuer ein variables Vaterprodukt
			// OHNE gewaehlte Variante schlaegt bei WooCommerce fehl (dessen
			// wc-ajax=add_to_cart braucht dafuer zwingend eine
			// variation_id) - chat-widget.js zeigt in diesem Fall
			// stattdessen einen "Produktdetails ansehen"-Link auf
			// product_permalink oben (siehe renderProductCard()).
			//
			// Dasselbe gilt fuer eine Variante, bei der ein Merkmal auf
			// "Beliebig" steht (leerer Wert): WooCommerce verlangt dafuer die
			// Auswahl des Kunden, die es nur auf der Produktseite gibt (DT-560).
			'ist_variabler_vaterartikel' => $product->is_type( 'variable' )
				|| ( $is_variation && in_array( '', $product->get_variation_attributes(), true ) ),
		);
	}

	wp_send_json_success( array( 'products' => $products ) );
}

/**
 * Produkte ohne SKU: die Produktabdeckung speichert fuer sie die Produkt-ID
 * als Schluessel (ki_berater_build_content_product_row(), admin/content-page.php).
 * Diese Funktion loest genau solche Schluessel wieder auf, nachdem die
 * SKU-Suche nichts gefunden hat (DT-544).
 *
 * Zwei Bedingungen, weil IDs sich anders als SKUs einfach durchzaehlen lassen:
 * - Das Produkt hat wirklich keine SKU. get_sku() liefert bei Variationen die
 *   SKU des Elternprodukts mit, genau wie beim Bilden des Schluessels.
 * - Bei Variationen ist auch das Elternprodukt veroeffentlicht. Eine Variation
 *   behaelt den Status "publish", wenn das Elternprodukt zum Entwurf wird.
 * Status und Verfuegbarkeit des Produkts selbst prueft der Aufrufer.
 *
 * @param string $schluessel Angefragter Schluessel aus der Produktabdeckung.
 * @return WC_Product|null
 */
function ki_berater_produkt_ohne_sku_laden( $schluessel ) {
	if ( ! is_string( $schluessel ) || ! ctype_digit( $schluessel ) ) {
		return null;
	}

	$product = wc_get_product( (int) $schluessel );
	if ( ! $product || '' !== (string) $product->get_sku() ) {
		return null;
	}

	if ( $product->is_type( 'variation' ) && 'publish' !== get_post_status( $product->get_parent_id() ) ) {
		return null;
	}

	return $product;
}

// Fenster/Obergrenzen der
// Rate-Begrenzung fuer ki_berater_ajax_fetch_order() unten - ZWEI
// unabhaengige Zaehlerpaare (Gesamtversuche UND Fehlversuche, je einmal
// pro IP UND pro Besucher-Cookie, siehe
// ki_berater_bestellung_rate_limit_erreicht()): Gesamtversuche verhindern
// massenhaftes Durchprobieren EIGENER/erratener Bestellnummern
// (Enumeration), die engere Fehlversuchs-Grenze mit laengerer Sperrdauer
// zielt gezielt auf wiederholtes FALSCHES Raten (Bestellnummer+E-Mail-
// Kombination) ab (Sperre nach wiederholten Fehlern). Transients statt einer eigenen Tabelle -
// WordPress' eingebauter Mechanismus, kein Migrationsaufwand, verfaellt
// automatisch.
define( 'KI_BERATER_BESTELLUNG_FENSTER_SEKUNDEN', 15 * MINUTE_IN_SECONDS );
define( 'KI_BERATER_BESTELLUNG_MAX_VERSUCHE', 10 );
define( 'KI_BERATER_BESTELLUNG_FEHLER_SPERRE_SEKUNDEN', 30 * MINUTE_IN_SECONDS );
define( 'KI_BERATER_BESTELLUNG_MAX_FEHLVERSUCHE', 5 );
// Muss mit admin/agent.py
// _BESTELLHISTORIE_MAX_ANZAHL uebereinstimmen (die Kern-API wuerde
// ueberschuessige Eintraege ohnehin per Field(max_length=...) ablehnen -
// dieser Wert hier vermeidet lediglich, unnoetig mehr zu laden/zu
// uebertragen, als die Kern-API ohnehin entgegennimmt).
define( 'KI_BERATER_BESTELLHISTORIE_MAX_ANZAHL', 5 );
// EIGENE Rate-Begrenzung fuer
// ki_berater_ajax_send_uebergabe() unten - bewusst NICHT die
// KI_BERATER_BESTELLUNG_*-Zaehler wiederverwendet (strukturell andere
// Missbrauchsart: Mail-Relay-Missbrauch statt Bestellnummer-Enumeration),
// aber dieselbe generische Zaehlfunktion (ki_berater_bestellung_zaehler_erhoehen()
// ist bereits produktneutral, kein Fachbezug zu Bestellungen). Enger als
// die Bestellungs-Grenzen - ein Mitarbeiter-Versand ist ohnehin auf einen
// je Konversation beschraenkt (siehe JS, sessionStorage), diese Grenze
// deckt nur den missbraeuchlichen Versuch VIELER verschiedener
// Konversationen/Browser-Sitzungen von derselben IP ab.
define( 'KI_BERATER_UEBERGABE_FENSTER_SEKUNDEN', 60 * MINUTE_IN_SECONDS );
define( 'KI_BERATER_UEBERGABE_MAX_VERSUCHE', 5 );
// sanitize_textarea_field()/sanitize_text_field() in ki_berater_ajax_send_uebergabe()
// entfernen nur Tags/Steuerzeichen, begrenzen aber NICHT die Zeichenzahl -
// analog zur Kern-API-seitigen _LIVE_DATA_MAX_FELDLAENGE (admin/agent.py),
// hier bewusst eigene, groessere Werte (Zusammenfassung darf laenger sein
// als ein einzelnes Live-Daten-Feld).
define( 'KI_BERATER_UEBERGABE_MAX_ZUSAMMENFASSUNG_LAENGE', 2000 );
define( 'KI_BERATER_UEBERGABE_MAX_TELEFON_LAENGE', 50 );

/**
 * Liest/erzeugt einen zufaelligen, rein technischen
 * Besucher-Bezeichner - AUSSCHLIESSLICH zur Rate-Begrenzung gegen
 * wiederholtes Raten von Bestellnummer+E-Mail (siehe
 * ki_berater_bestellung_rate_limit_erreicht() unten), KEIN
 * Marketing-/Tracking-Zweck, KEIN Bezug zu einer WordPress-Nutzer-ID
 * (gilt identisch fuer eingeloggte UND Gast-Besucher). Das Plugin hat
 * sonst KEINE Besucher-Identitaet - dieser Cookie ist die einzige
 * dauerhafte Kennung dafuer.
 */
function ki_berater_bestellung_besucher_id() {
	if ( ! empty( $_COOKIE['ki_berater_besucher'] ) ) {
		return sanitize_text_field( wp_unslash( $_COOKIE['ki_berater_besucher'] ) );
	}

	$besucher_id = wp_generate_password( 32, false, false );
	// setcookie() muss VOR jeder Ausgabe laufen - admin-ajax.php hat an
	// dieser Stelle noch nichts ausgegeben, unproblematisch.
	setcookie(
		'ki_berater_besucher',
		$besucher_id,
		array(
			'expires'  => time() + ( 30 * DAY_IN_SECONDS ),
			'path'     => '/',
			'secure'   => is_ssl(),
			'httponly' => true,
			'samesite' => 'Lax',
		)
	);
	return $besucher_id;
}

/**
 * NUR REMOTE_ADDR (kein X-Forwarded-For o. Ae.) - ein vom Client
 * frei waehlbarer Header liesse sich trivial faelschen, um die
 * IP-Zaehlung zu umgehen. Hinter einem Reverse-Proxy/CDN kann das zur
 * Proxy- statt der echten Besucher-IP fuehren - der zweite, vom Cookie
 * abgeleitete Zaehler (siehe ki_berater_bestellung_besucher_id()) deckt
 * diesen Fall trotzdem ab.
 */
function ki_berater_bestellung_client_ip() {
	return isset( $_SERVER['REMOTE_ADDR'] ) ? sanitize_text_field( wp_unslash( $_SERVER['REMOTE_ADDR'] ) ) : '';
}

/**
 * True, falls IRGENDEINER der vier Zaehler (Gesamtversuche/
 * Fehlversuche, je IP/Besucher) seine Obergrenze schon erreicht hat -
 * erhoeht dabei NICHT selbst (siehe ki_berater_ajax_fetch_order(), das
 * Gesamtversuche bei JEDEM Aufruf zaehlt, Fehlversuche nur bei
 * abgelehnter Berechtigung).
 */
function ki_berater_bestellung_rate_limit_erreicht( $besucher_id ) {
	$ip_hash = md5( ki_berater_bestellung_client_ip() );
	$besucher_hash = md5( $besucher_id );

	$obergrenzen = array(
		'ki_berater_bo_v_ip_' . $ip_hash => KI_BERATER_BESTELLUNG_MAX_VERSUCHE,
		'ki_berater_bo_v_bs_' . $besucher_hash => KI_BERATER_BESTELLUNG_MAX_VERSUCHE,
		'ki_berater_bo_f_ip_' . $ip_hash => KI_BERATER_BESTELLUNG_MAX_FEHLVERSUCHE,
		'ki_berater_bo_f_bs_' . $besucher_hash => KI_BERATER_BESTELLUNG_MAX_FEHLVERSUCHE,
	);
	foreach ( $obergrenzen as $transient_key => $obergrenze ) {
		if ( (int) get_transient( $transient_key ) >= $obergrenze ) {
			return true;
		}
	}
	return false;
}

function ki_berater_bestellung_versuch_zaehlen( $besucher_id ) {
	ki_berater_bestellung_zaehler_erhoehen( 'ki_berater_bo_v_ip_' . md5( ki_berater_bestellung_client_ip() ), KI_BERATER_BESTELLUNG_FENSTER_SEKUNDEN );
	ki_berater_bestellung_zaehler_erhoehen( 'ki_berater_bo_v_bs_' . md5( $besucher_id ), KI_BERATER_BESTELLUNG_FENSTER_SEKUNDEN );
}

function ki_berater_bestellung_fehlversuch_zaehlen( $besucher_id ) {
	ki_berater_bestellung_zaehler_erhoehen( 'ki_berater_bo_f_ip_' . md5( ki_berater_bestellung_client_ip() ), KI_BERATER_BESTELLUNG_FEHLER_SPERRE_SEKUNDEN );
	ki_berater_bestellung_zaehler_erhoehen( 'ki_berater_bo_f_bs_' . md5( $besucher_id ), KI_BERATER_BESTELLUNG_FEHLER_SPERRE_SEKUNDEN );
}

function ki_berater_bestellung_zaehler_erhoehen( $transient_key, $ttl_sekunden ) {
	// set_transient() setzt bei jedem Aufruf die TTL NEU (kein
	// gleitendes/festes Fenster-Unterschied relevant hier, anders als
	// core/llm/rate_limiter.py SlidingWindowRateLimiter - fuer eine grobe
	// Missbrauchsbremse ausreichend einfach).
	set_transient( $transient_key, (int) get_transient( $transient_key ) + 1, $ttl_sekunden );
}

/**
 * EIGENE Zaehlerpaare (je IP UND je
 * Besucher-Cookie, siehe KI_BERATER_UEBERGABE_*-Konstanten oben) fuer
 * ki_berater_ajax_send_uebergabe() unten - wiederverwendet NUR die bereits
 * produktneutrale ki_berater_bestellung_zaehler_erhoehen(), nicht die
 * bestellungsspezifischen Zaehler-SCHLUESSEL selbst (andere Missbrauchsart,
 * siehe Konstanten-Kommentar).
 */
function ki_berater_uebergabe_rate_limit_erreicht( $besucher_id ) {
	$ip_hash = md5( ki_berater_bestellung_client_ip() );
	$besucher_hash = md5( $besucher_id );

	$obergrenzen = array(
		'ki_berater_ub_ip_' . $ip_hash => KI_BERATER_UEBERGABE_MAX_VERSUCHE,
		'ki_berater_ub_bs_' . $besucher_hash => KI_BERATER_UEBERGABE_MAX_VERSUCHE,
	);
	foreach ( $obergrenzen as $transient_key => $obergrenze ) {
		if ( (int) get_transient( $transient_key ) >= $obergrenze ) {
			return true;
		}
	}
	return false;
}

function ki_berater_uebergabe_versuch_zaehlen( $besucher_id ) {
	ki_berater_bestellung_zaehler_erhoehen( 'ki_berater_ub_ip_' . md5( ki_berater_bestellung_client_ip() ), KI_BERATER_UEBERGABE_FENSTER_SEKUNDEN );
	ki_berater_bestellung_zaehler_erhoehen( 'ki_berater_ub_bs_' . md5( $besucher_id ), KI_BERATER_UEBERGABE_FENSTER_SEKUNDEN );
}

/**
 * WooCommerce selbst hat KEIN natives Sendungsnummer-Feld, und es gibt
 * KEINEN einheitlichen Standard ueber Versand-/Tracking-Erweiterungen
 * hinweg -
 * '_wc_shipment_tracking_items' (offizielle "WooCommerce Shipment
 * Tracking"-Erweiterung von woocommerce.com) ist die EINZIGE gegen
 * WooCommerce-eigene Dokumentation bestaetigte Quelle, serialisiertes
 * Array mehrerer {tracking_number, tracking_provider, ...}-Eintraege (eine
 * Bestellung kann mehrere Pakete haben). Andere Erweiterungen (Germanized,
 * AfterShip, YITH, ...) nutzen jeweils eigene, NICHT verifizierte
 * Meta-Keys/Tabellen - werden deshalb NICHT einzeln geraten/hartcodiert
 * (nicht raten).
 *
 * FALLS die offizielle Erweiterung nichts
 * liefert, liest ein zweiter, vom Haendler selbst im Backoffice
 * eingetragener Meta-Key (ki_berater_sendungsnummer_meta_key, siehe
 * admin/settings-page.php) - macht das Plugin unabhaengig davon, jede
 * einzelne Versand-Erweiterung separat zu unterstuetzen.
 *
 * Liefert IMMER ein Array (leer, falls nichts gefunden) - NIE einen
 * einzelnen String/null.
 */
function ki_berater_bestellung_sendungsnummern( $order ) {
	$sendungsnummern = array();

	$tracking_items = $order->get_meta( '_wc_shipment_tracking_items' );
	if ( is_array( $tracking_items ) ) {
		foreach ( $tracking_items as $item ) {
			if ( is_array( $item ) && ! empty( $item['tracking_number'] ) ) {
				$sendungsnummern[] = sanitize_text_field( $item['tracking_number'] );
			}
		}
	}

	if ( ! $sendungsnummern ) {
		// Zeichenliste ausdruecklich: der Standardwert von trim() aendert sich mit PHP 8.6.
		$eigener_meta_key = trim( (string) get_option( 'ki_berater_sendungsnummer_meta_key', '' ), " \n\r\t\v\0" );
		if ( '' !== $eigener_meta_key ) {
			$wert = $order->get_meta( $eigener_meta_key );
			if ( is_array( $wert ) ) {
				foreach ( $wert as $einzelwert ) {
					if ( ! empty( $einzelwert ) && is_scalar( $einzelwert ) ) {
						$sendungsnummern[] = sanitize_text_field( (string) $einzelwert );
					}
				}
			} elseif ( ! empty( $wert ) && is_scalar( $wert ) ) {
				$sendungsnummern[] = sanitize_text_field( (string) $wert );
			}
		}
	}

	return $sendungsnummern;
}

/**
 * DT-276 Schritt 2: Sendungen mit Anbieter und Verfolgungslink - nur aus
 * der offiziellen Erweiterung "WooCommerce Shipment Tracking"
 * (_wc_shipment_tracking_items), weil nur sie den Anbieter mitliefert. Ist
 * die Erweiterung aktiv, liefert ihr eigener Formatierer den fertigen Link
 * (bekannte Anbieter aus ihrer Liste, eigene Anbieter ueber
 * custom_tracking_link), sonst wird nur ein gespeicherter
 * custom_tracking_link genommen.
 *
 * Ein Link wird nur mitgegeben, wenn der Anbieter bekannt ist und der Link
 * mit https:// beginnt (die Kern-API prueft das noch einmal, siehe
 * admin/agent.py SendungIn). Der freie Meta-Key aus den Einstellungen
 * liefert nur Nummern ohne Anbieter - dafuer gibt es hier keinen Eintrag,
 * die Nummern laufen weiter ueber ki_berater_bestellung_sendungsnummern().
 *
 * Liefert IMMER ein Array.
 */
function ki_berater_bestellung_sendungen( $order ) {
	$sendungen = array();
	$tracking_items = $order->get_meta( '_wc_shipment_tracking_items' );
	if ( ! is_array( $tracking_items ) ) {
		return $sendungen;
	}

	$formatierer = null;
	if ( function_exists( 'wc_shipment_tracking' ) ) {
		$erweiterung = wc_shipment_tracking();
		if ( is_object( $erweiterung ) && isset( $erweiterung->actions ) && is_object( $erweiterung->actions )
			&& method_exists( $erweiterung->actions, 'get_formatted_tracking_item' ) ) {
			$formatierer = $erweiterung->actions;
		}
	}

	foreach ( $tracking_items as $item ) {
		if ( ! is_array( $item ) || empty( $item['tracking_number'] ) ) {
			continue;
		}
		$anbieter = '';
		$link     = '';
		if ( $formatierer ) {
			$formatiert = $formatierer->get_formatted_tracking_item( $order->get_id(), $item );
			if ( is_array( $formatiert ) ) {
				$anbieter = isset( $formatiert['formatted_tracking_provider'] ) ? (string) $formatiert['formatted_tracking_provider'] : '';
				$link     = isset( $formatiert['formatted_tracking_link'] ) ? (string) $formatiert['formatted_tracking_link'] : '';
			}
		}
		if ( '' === $anbieter ) {
			$anbieter = ! empty( $item['custom_tracking_provider'] ) ? (string) $item['custom_tracking_provider'] : ( ! empty( $item['tracking_provider'] ) ? (string) $item['tracking_provider'] : '' );
		}
		if ( '' === $link && ! empty( $item['custom_tracking_link'] ) ) {
			$link = (string) $item['custom_tracking_link'];
		}
		$anbieter = sanitize_text_field( $anbieter );
		$link     = esc_url_raw( $link, array( 'https' ) );
		$sendungen[] = array(
			'nummer'   => sanitize_text_field( $item['tracking_number'] ),
			'anbieter' => '' !== $anbieter ? $anbieter : null,
			'link'     => ( '' !== $anbieter && 0 === strpos( $link, 'https://' ) ) ? $link : null,
		);
	}
	return $sendungen;
}

/**
 * Liefert Status/Datum/Positionen/
 * Versandinformationen EINER WooCommerce-Bestellung an die Kern-API-
 * Fortsetzung (POST /agent/continue-with-order-data) - Gegenstueck zu
 * ki_berater_ajax_fetch_products_by_skus() oben, fuer das
 * bestellung_abrufen-Werkzeug (core/tracking/agent.py).
 *
 * BERECHTIGUNGSPRUEFUNG, NIE IM MODELL: passiert
 * VOLLSTAENDIG hier, PHP-seitig:
 * - NUR eingeloggte Kunden bekommen Auskunft, und NUR zu eigenen
 *   Bestellungen (Besitzvergleich ueber get_customer_id()).
 * - Bewusst KEIN Gast-Pfad (Bestellnummer + passende E-Mail statt Login) -
 *   er erlaubte einem nicht eingeloggten Besucher, mit einer
 *   erratenen/durchprobierten Bestellnummer + zugehoeriger E-Mail an
 *   Bestelldaten zu kommen, ohne jeden Kontobezug. E-Mail wird deshalb
 *   nicht entgegengenommen.
 * - EIGENE, klare Fehlermeldung fuer "nicht eingeloggt" (siehe unten) -
 *   bewusst KEIN Orakel-Risiko, da diese Meldung IMMER vor jedem
 *   Bestellnummer-Abgleich zurueckkommt, also unabhaengig davon ist, ob
 *   eine angegebene Bestellnummer ueberhaupt existiert.
 * - GLEICHE, generische Fehlermeldung in JEDEM anderen Fehlschlagsfall
 *   (Bestellung existiert nicht, gehoert einem anderen Kunden) - kein
 *   Orakel, ob eine Bestellnummer ueberhaupt existiert.
 *
 * BESTELLNUMMER = WOOCOMMERCE-BESTELLUNGS-ID -
 * kein eigenes Nummerierungsschema.
 *
 * DATENMINIMIERUNG: status/bestelldatum/positionen
 * (Name+Menge)/versandart/sendungsnummer - KEINE Zahlungsdaten, KEINE
 * vollstaendige Adresse. Die Kern-API bekommt diese Felder NIE
 * mitgeschickt, kann sie also technisch nicht versehentlich durchreichen.
 */
function ki_berater_ajax_fetch_order() {
	check_ajax_referer( 'ki_berater_fetch_order', 'nonce' );

	if ( ! function_exists( 'wc_get_order' ) ) {
		wp_send_json_error( array( 'message' => __( 'Order lookup unavailable.', 'dtpm-ai-sale-assistant-woocommerce' ) ) );
	}

	$besucher_id = ki_berater_bestellung_besucher_id();
	if ( ki_berater_bestellung_rate_limit_erreicht( $besucher_id ) ) {
		wp_send_json_error(
			array( 'message' => __( 'Too many attempts - please try again later.', 'dtpm-ai-sale-assistant-woocommerce' ) )
		);
	}
	ki_berater_bestellung_versuch_zaehlen( $besucher_id );

	if ( ! is_user_logged_in() ) {
		wp_send_json_error(
			array( 'message' => __( 'Please log in to your account to view order details.', 'dtpm-ai-sale-assistant-woocommerce' ) )
		);
	}

	$bestellnummer = isset( $_GET['bestellnummer'] ) ? sanitize_text_field( wp_unslash( $_GET['bestellnummer'] ) ) : '';

	$generische_fehlermeldung = __( 'We could not find an order matching the given details.', 'dtpm-ai-sale-assistant-woocommerce' );

	// Bestellnummer = Bestellungs-ID - ein
	// nicht-numerischer Wert kann strukturell keine gueltige ID sein,
	// wc_get_order() bekommt deshalb erst gar keinen ungueltigen Typ.
	$order = ( '' !== $bestellnummer && ctype_digit( $bestellnummer ) ) ? wc_get_order( (int) $bestellnummer ) : false;

	$berechtigt = $order && ( (int) $order->get_customer_id() === get_current_user_id() );

	if ( ! $berechtigt ) {
		ki_berater_bestellung_fehlversuch_zaehlen( $besucher_id );
		wp_send_json_error( array( 'message' => $generische_fehlermeldung ) );
	}

	$positionen = array();
	foreach ( $order->get_items() as $item ) {
		$positionen[] = array(
			'name'  => $item->get_name(),
			'menge' => (int) $item->get_quantity(),
		);
	}

	$erstellt_am = $order->get_date_created();
	// Mehrzahl, kann 0/1/mehrere Eintraege enthalten (siehe
	// ki_berater_bestellung_sendungsnummern()) - sendungsnummer (Einzahl)
	// bleibt zusaetzlich fuer eine aeltere, noch nicht aktualisierte
	// Kern-API-Fassung erhalten (erster Eintrag oder null).
	$sendungsnummern = ki_berater_bestellung_sendungsnummern( $order );

	wp_send_json_success(
		array(
			'bestellung' => array(
				'status'          => wc_get_order_status_name( $order->get_status() ),
				'bestelldatum'    => $erstellt_am ? $erstellt_am->date( 'Y-m-d' ) : '',
				'positionen'      => $positionen,
				'versandart'      => $order->get_shipping_method() ? $order->get_shipping_method() : null,
				'sendungsnummer'  => $sendungsnummern ? $sendungsnummern[0] : null,
				'sendungsnummern' => $sendungsnummern,
				// DT-276 Schritt 2: Kern-API >= v1.7.6, aeltere ignorieren das Feld.
				'sendungen'       => ki_berater_bestellung_sendungen( $order ),
			),
		)
	);
}

/**
 * Liefert die letzten eigenen
 * Bestellungen DES EINGELOGGTEN Kunden an die Kern-API-Fortsetzung (POST
 * /agent/continue-with-bestellhistorie bzw. /service-agent/continue-
 * with-bestellhistorie) - fuer das bestellhistorie_abrufen-Werkzeug
 * (core/tracking/agent.py), Gegenstueck zu ki_berater_ajax_fetch_order()
 * oben, aber fuer Anfragen OHNE konkrete Bestellnummer ("wie letztes Mal,
 * aber in Gruen").
 *
 * BERECHTIGUNG (identisches Prinzip wie ki_berater_ajax_fetch_order(),
 * siehe dortiger Docblock): NUR eingeloggte Kunden, und AUSSCHLIESSLICH
 * ihre EIGENEN Bestellungen (wc_get_orders() mit 'customer' =>
 * get_current_user_id() - WooCommerce filtert serverseitig, kein
 * zusaetzlicher Besitzvergleich noetig wie bei der Einzelbestellung).
 * KEIN Gast-Pfad ("wie letztes Mal" wird NIE ueber
 * Bestellnummer+E-Mail aufgeloest).
 *
 * wc_get_orders() statt direkter SQL/wc_get_order()-Schleife - HPOS- UND
 * Altbestand-faehig ueber dieselbe Funktion, siehe WooCommerce-eigene
 * CRUD-Abstraktion.
 *
 * DATENMINIMIERUNG (gleiches Prinzip wie ki_berater_ajax_fetch_order()):
 * je Bestellung status/bestelldatum/positionen (Name+Menge+SKU)/
 * versandart/sendungsnummer(n) - KEINE Zahlungsdaten, KEINE vollstaendige
 * Adresse. SKU zusaetzlich zu Name/Menge (anders als dort NICHT additiv
 * ergaenzt, siehe admin/agent.py BestellungPositionIn) - ohne SKU koennte
 * der Beratungs-Agent das gemeinte Produkt nicht im Katalog wiederfinden,
 * genau der Zweck dieses Werkzeugs.
 *
 * Liefert IMMER Erfolg mit (ggf. leerem) 'bestellungen'-Array, solange der
 * Kunde eingeloggt ist - eine leere Liste ist KEIN Fehler (siehe
 * core/tracking/agent.py build_bestellhistorie_tool_result()).
 */
function ki_berater_ajax_fetch_bestellhistorie() {
	check_ajax_referer( 'ki_berater_fetch_bestellhistorie', 'nonce' );

	if ( ! function_exists( 'wc_get_orders' ) ) {
		wp_send_json_error( array( 'message' => __( 'Order lookup unavailable.', 'dtpm-ai-sale-assistant-woocommerce' ) ) );
	}

	$besucher_id = ki_berater_bestellung_besucher_id();
	if ( ki_berater_bestellung_rate_limit_erreicht( $besucher_id ) ) {
		wp_send_json_error(
			array( 'message' => __( 'Too many attempts - please try again later.', 'dtpm-ai-sale-assistant-woocommerce' ) )
		);
	}
	ki_berater_bestellung_versuch_zaehlen( $besucher_id );

	if ( ! is_user_logged_in() ) {
		wp_send_json_error(
			array( 'message' => __( 'Please log in to your account to view order details.', 'dtpm-ai-sale-assistant-woocommerce' ) )
		);
	}

	$orders = wc_get_orders(
		array(
			'customer' => get_current_user_id(),
			'limit'    => KI_BERATER_BESTELLHISTORIE_MAX_ANZAHL,
			'orderby'  => 'date',
			'order'    => 'DESC',
		)
	);

	$bestellungen = array();
	foreach ( $orders as $order ) {
		$positionen = array();
		foreach ( $order->get_items() as $item ) {
			$produkt = $item->get_product();
			$positionen[] = array(
				'name'  => $item->get_name(),
				'menge' => (int) $item->get_quantity(),
				'sku'   => ( $produkt && $produkt->get_sku() ) ? $produkt->get_sku() : null,
			);
		}

		$erstellt_am = $order->get_date_created();
		$sendungsnummern = ki_berater_bestellung_sendungsnummern( $order );

		$bestellungen[] = array(
			'status'          => wc_get_order_status_name( $order->get_status() ),
			'bestelldatum'    => $erstellt_am ? $erstellt_am->date( 'Y-m-d' ) : '',
			'positionen'      => $positionen,
			'versandart'      => $order->get_shipping_method() ? $order->get_shipping_method() : null,
			'sendungsnummer'  => $sendungsnummern ? $sendungsnummern[0] : null,
			'sendungsnummern' => $sendungsnummern,
			// DT-276 Schritt 2: siehe ki_berater_ajax_fetch_order().
			'sendungen'       => ki_berater_bestellung_sendungen( $order ),
		);
	}

	wp_send_json_success( array( 'bestellungen' => $bestellungen ) );
}

/**
 * Fuehrt den tatsaechlichen E-Mail-
 * Versand fuer an_mitarbeiter_uebergeben aus - NACH einer bereits im
 * Widget eingeholten, expliziten Kundenbestaetigung (Ja-Klick), siehe
 * js/chat-widget.js. GENAU EINMAL je Klick aufgerufen, KEIN automatischer
 * Wiederholungsversuch verdrahtet (anders als die Kern-API-Fortsetzung
 * danach, die diesen Versand selbst NIE erneut ausloest - siehe
 * admin/agent.py UebergabeErgebnisIn-Docstring, "idempotent").
 *
 * SICHERHEIT ("Der Browser ist nicht vertrauenswuerdig"):
 * eskalation_typ/eskalation_ziel werden HIER,
 * SERVERSEITIG per POST /agent/uebergabe-autorisieren (mit dem dauerhaften
 * Mandanten-Secret, ki_berater_auth_headers()) aus der Kern-API geladen -
 * NIE wird ein vom Browser mitgeschickter Wert fuer die Zieladresse
 * uebernommen. DIESER Endpunkt prueft zusaetzlich (anders als
 * GET /tenants/me): dass fuer die mitgeschickte konversation_id
 * tatsaechlich eine echte an_mitarbeiter_uebergeben-Pause stattgefunden
 * hat (core/tracking/konversation.py markiere_uebergabe_angefordert()),
 * UND claimt atomar, dass dies der ERSTE Versand fuer diese
 * konversation_id ist (dieselbe Funktion, autorisiere_uebergabe_versand()) -
 * ohne beide Gegenpruefungen waere dieser Endpunkt ein offener Relay
 * (jeder Besucher, der die Seite laedt und die Nonce ausliest, koennte
 * beliebige Inhalte an die Eskalationsadresse senden, ohne je mit dem
 * Modell interagiert zu haben) UND die "nur einmal je Gespraech"-Grenze
 * nur ein UX-Hinweis (sessionStorage).
 * Schlaegt der Versand (wp_mail()) danach trotzdem fehl, gibt
 * POST /agent/uebergabe-fehlgeschlagen den Claim wieder frei (ein
 * Fehlschlag sperrt den Kunden nicht).
 *
 * KONTAKTADRESSE: eingeloggter Kunde -> IMMER die Konto-E-Mail
 * (wp_get_current_user()), NIE eine vom Browser mitgeschickte Adresse fuer
 * einen bekannten Account (zweite Verteidigungslinie, gleiches Prinzip wie
 * ki_berater_ajax_fetch_order() beim Besitzvergleich). Gast -> die vom
 * Kunden eingegebene, serverseitig validierte (is_email()) Adresse ist
 * PFLICHT, ohne sie kein Versand.
 */
function ki_berater_ajax_send_uebergabe() {
	check_ajax_referer( 'ki_berater_send_uebergabe', 'nonce' );

	$besucher_id = ki_berater_bestellung_besucher_id();
	if ( ki_berater_uebergabe_rate_limit_erreicht( $besucher_id ) ) {
		wp_send_json_error(
			array( 'message' => __( 'Too many attempts - please try again later.', 'dtpm-ai-sale-assistant-woocommerce' ) )
		);
	}
	ki_berater_uebergabe_versuch_zaehlen( $besucher_id );

	$zusammenfassung = isset( $_POST['zusammenfassung'] ) ? sanitize_textarea_field( wp_unslash( $_POST['zusammenfassung'] ) ) : '';
	// sanitize_textarea_field()/sanitize_text_field() entfernen
	// nur Tags/Steuerzeichen, begrenzen aber NICHT die Zeichenzahl - ohne
	// diese Kappung koennte beliebig viel Text in die Mail gelangen.
	$zusammenfassung = mb_substr( $zusammenfassung, 0, KI_BERATER_UEBERGABE_MAX_ZUSAMMENFASSUNG_LAENGE );
	if ( '' === $zusammenfassung ) {
		wp_send_json_error( array( 'message' => __( 'Please enter a message before sending.', 'dtpm-ai-sale-assistant-woocommerce' ) ) );
	}

	// Ohne eine echte konversation_id kann die Kern-API-
	// Autorisierung unten gar nicht erst nachweisen, dass eine echte
	// an_mitarbeiter_uebergeben-Pause stattgefunden hat.
	$konversation_id = isset( $_POST['konversation_id'] ) ? sanitize_text_field( wp_unslash( $_POST['konversation_id'] ) ) : '';
	if ( '' === $konversation_id ) {
		wp_send_json_error(
			array( 'message' => __( 'Sending failed - please try again later.', 'dtpm-ai-sale-assistant-woocommerce' ) )
		);
	}

	if ( is_user_logged_in() ) {
		$kontaktadresse = wp_get_current_user()->user_email;
		$telefon = sanitize_text_field( (string) get_user_meta( get_current_user_id(), 'billing_phone', true ) );
	} else {
		$kontaktadresse = isset( $_POST['kontaktadresse'] ) ? sanitize_email( wp_unslash( $_POST['kontaktadresse'] ) ) : '';
		$telefon = isset( $_POST['telefon'] ) ? sanitize_text_field( wp_unslash( $_POST['telefon'] ) ) : '';
		if ( '' === $kontaktadresse || ! is_email( $kontaktadresse ) ) {
			wp_send_json_error( array( 'message' => __( 'Please enter a valid email address.', 'dtpm-ai-sale-assistant-woocommerce' ) ) );
		}
	}
	$telefon = mb_substr( $telefon, 0, KI_BERATER_UEBERGABE_MAX_TELEFON_LAENGE );

	// Bewusst NICHT GET /tenants/me - das prueft nur eskalation_typ/-ziel,
	// OHNE nachzuweisen, dass fuer diese konversation_id tatsaechlich eine
	// echte Pause stattfand, und OHNE einen Mehrfachversand serverseitig zu
	// verhindern (das sessionStorage-Limit im JS ist dort selbst als reines
	// UX-Limit kommentiert). POST /agent/uebergabe-autorisieren
	// (admin/agent.py) prueft BEIDES in einem Schritt und liefert
	// eskalation_ziel gleich mit aus.
	$tenant_id = get_option( 'ki_berater_tenant_id' );
	$response = wp_remote_post(
		trailingslashit( KI_BERATER_API_URL ) . 'agent/uebergabe-autorisieren?tenant_id=' . rawurlencode( $tenant_id ) . '&konversation_id=' . rawurlencode( $konversation_id ),
		array(
			'headers' => ki_berater_auth_headers(),
			'timeout' => 15,
		)
	);
	if ( is_wp_error( $response ) || 200 !== wp_remote_retrieve_response_code( $response ) ) {
		wp_send_json_error(
			array( 'message' => __( 'Sending failed - please try again later.', 'dtpm-ai-sale-assistant-woocommerce' ) )
		);
	}
	$autorisierung = json_decode( wp_remote_retrieve_body( $response ), true );
	if ( ! is_array( $autorisierung ) || empty( $autorisierung['erlaubt'] ) ) {
		wp_send_json_error(
			array( 'message' => __( 'Message forwarding is not available for this store.', 'dtpm-ai-sale-assistant-woocommerce' ) )
		);
	}
	// Gleicher Rueckfall wie js/chat-widget.js updateEscalationLink() fuer
	// den statischen Link: eskalation_typ='email' OHNE gesetztes
	// eskalation_ziel faellt auf die WordPress-Standard-Admin-Adresse
	// zurueck, statt den Versand ganz abzulehnen.
	$ziel_email = ! empty( $autorisierung['eskalation_ziel'] ) ? $autorisierung['eskalation_ziel'] : get_option( 'admin_email' );

	$betreff = sprintf(
		/* translators: %s: Shop-Name */
		__( 'New chat handover from %s', 'dtpm-ai-sale-assistant-woocommerce' ),
		get_bloginfo( 'name' )
	);
	$text_zeilen = array(
		$zusammenfassung,
		'',
		__( 'Contact details', 'dtpm-ai-sale-assistant-woocommerce' ) . ':',
		$kontaktadresse,
	);
	if ( '' !== $telefon ) {
		$text_zeilen[] = $telefon;
	}
	$nachricht = implode( "\n", $text_zeilen );

	$erfolgreich = wp_mail( $ziel_email, $betreff, $nachricht, array( 'Reply-To: ' . $kontaktadresse ) );

	if ( ! $erfolgreich ) {
		// Der Claim oben (POST /agent/uebergabe-
		// autorisieren) gilt bereits VOR diesem wp_mail()-Aufruf (atomar,
		// siehe dortigen Docstring) - bei einem Fehlschlag HIER wird er
		// wieder freigegeben, damit ein Fehlschlag den Kunden nicht
		// sperrt. Rueckgabewert
		// bewusst ignoriert - best effort, der Kunde sieht ohnehin die
		// ehrliche Fehlermeldung unten, ein zusaetzlicher Netzwerkfehler
		// hier aendert daran nichts.
		wp_remote_post(
			trailingslashit( KI_BERATER_API_URL ) . 'agent/uebergabe-fehlgeschlagen?tenant_id=' . rawurlencode( $tenant_id ) . '&konversation_id=' . rawurlencode( $konversation_id ),
			array(
				'headers' => ki_berater_auth_headers(),
				'timeout' => 15,
			)
		);
		wp_send_json_error(
			array( 'message' => __( 'Sending failed - please try again later.', 'dtpm-ai-sale-assistant-woocommerce' ) )
		);
	}

	wp_send_json_success( array( 'kontaktadresse' => $kontaktadresse ) );
}

/**
 * DT-276 Schritt 3: Versand eines Anliegens (Storno, Adressaenderung,
 * Retoure, Sonstiges) zu einer EIGENEN Bestellung - Gegenstueck zu
 * ki_berater_ajax_send_uebergabe() oben, mit denselben Schutzschichten:
 * Nonce, Rate-Begrenzung (dieselben Zaehler wie die Uebergabe, gleiche
 * Missbrauchsart "Mail ausloesen"), Autorisierung bei der Kern-API (POST
 * /service-agent/anliegen-autorisieren: echte anliegen_melden-Pause,
 * einmal je Gespraech, eskalation_ziel serverseitig).
 *
 * Zusaetzlich zur Uebergabe:
 * - NUR eingeloggte Kunden (kein nopriv-Hook, und hier noch einmal geprueft).
 * - Die Bestellung muss dem eingeloggten Kunden gehoeren (gleicher
 *   Besitzvergleich wie ki_berater_ajax_fetch_order()), sonst dieselbe
 *   allgemeine Meldung wie dort - kein Hinweis, ob es die Bestellung gibt.
 * - Die Kontaktadresse ist immer die Konto-E-Mail.
 *
 * Das Plugin aendert an der Bestellung NICHTS - der Shop bekommt eine Mail
 * und entscheidet selbst.
 */
function ki_berater_ajax_send_anliegen() {
	check_ajax_referer( 'ki_berater_send_anliegen', 'nonce' );

	if ( ! is_user_logged_in() ) {
		wp_send_json_error(
			array( 'message' => __( 'Please log in to your account to view order details.', 'dtpm-ai-sale-assistant-woocommerce' ) )
		);
	}

	$besucher_id = ki_berater_bestellung_besucher_id();
	if ( ki_berater_uebergabe_rate_limit_erreicht( $besucher_id ) ) {
		wp_send_json_error(
			array( 'message' => __( 'Too many attempts - please try again later.', 'dtpm-ai-sale-assistant-woocommerce' ) )
		);
	}
	ki_berater_uebergabe_versuch_zaehlen( $besucher_id );

	$typ_bezeichnungen = array(
		'storno'          => __( 'Cancellation', 'dtpm-ai-sale-assistant-woocommerce' ),
		'adressaenderung' => __( 'Change of delivery address', 'dtpm-ai-sale-assistant-woocommerce' ),
		'retoure'         => __( 'Return', 'dtpm-ai-sale-assistant-woocommerce' ),
		'sonstiges'       => __( 'Other request', 'dtpm-ai-sale-assistant-woocommerce' ),
	);
	$anliegen_typ = isset( $_POST['anliegen_typ'] ) ? sanitize_key( wp_unslash( $_POST['anliegen_typ'] ) ) : '';
	if ( ! isset( $typ_bezeichnungen[ $anliegen_typ ] ) ) {
		$anliegen_typ = 'sonstiges';
	}

	$zusammenfassung = isset( $_POST['zusammenfassung'] ) ? sanitize_textarea_field( wp_unslash( $_POST['zusammenfassung'] ) ) : '';
	$zusammenfassung = mb_substr( $zusammenfassung, 0, KI_BERATER_UEBERGABE_MAX_ZUSAMMENFASSUNG_LAENGE );
	if ( '' === $zusammenfassung ) {
		wp_send_json_error( array( 'message' => __( 'Please enter a message before sending.', 'dtpm-ai-sale-assistant-woocommerce' ) ) );
	}

	$konversation_id = isset( $_POST['konversation_id'] ) ? sanitize_text_field( wp_unslash( $_POST['konversation_id'] ) ) : '';
	if ( '' === $konversation_id ) {
		wp_send_json_error(
			array( 'message' => __( 'Sending failed - please try again later.', 'dtpm-ai-sale-assistant-woocommerce' ) )
		);
	}

	$bestellnummer = isset( $_POST['bestellnummer'] ) ? sanitize_text_field( wp_unslash( $_POST['bestellnummer'] ) ) : '';
	$order = ( function_exists( 'wc_get_order' ) && '' !== $bestellnummer && ctype_digit( $bestellnummer ) ) ? wc_get_order( (int) $bestellnummer ) : false;
	if ( ! $order || (int) $order->get_customer_id() !== get_current_user_id() ) {
		ki_berater_bestellung_fehlversuch_zaehlen( $besucher_id );
		wp_send_json_error(
			array( 'message' => __( 'We could not find an order matching the given details.', 'dtpm-ai-sale-assistant-woocommerce' ) )
		);
	}

	$kontaktadresse = wp_get_current_user()->user_email;

	$tenant_id = get_option( 'ki_berater_tenant_id' );
	$abfrage   = '?tenant_id=' . rawurlencode( $tenant_id ) . '&konversation_id=' . rawurlencode( $konversation_id );
	$response  = wp_remote_post(
		trailingslashit( KI_BERATER_API_URL ) . 'service-agent/anliegen-autorisieren' . $abfrage,
		array(
			'headers' => ki_berater_auth_headers(),
			'timeout' => 15,
		)
	);
	if ( is_wp_error( $response ) || 200 !== wp_remote_retrieve_response_code( $response ) ) {
		wp_send_json_error(
			array( 'message' => __( 'Sending failed - please try again later.', 'dtpm-ai-sale-assistant-woocommerce' ) )
		);
	}
	$autorisierung = json_decode( wp_remote_retrieve_body( $response ), true );
	if ( ! is_array( $autorisierung ) || empty( $autorisierung['erlaubt'] ) ) {
		wp_send_json_error(
			array( 'message' => __( 'Message forwarding is not available for this store.', 'dtpm-ai-sale-assistant-woocommerce' ) )
		);
	}
	$ziel_email = ! empty( $autorisierung['eskalation_ziel'] ) ? $autorisierung['eskalation_ziel'] : get_option( 'admin_email' );

	$betreff = sprintf(
		/* translators: 1: request type (e.g. Cancellation), 2: order number, 3: shop name */
		__( '%1$s request for order %2$s (%3$s)', 'dtpm-ai-sale-assistant-woocommerce' ),
		$typ_bezeichnungen[ $anliegen_typ ],
		$order->get_order_number(),
		get_bloginfo( 'name' )
	);
	$nachricht = implode(
		"\n",
		array(
			/* translators: %s: request type (e.g. Cancellation) */
			sprintf( __( 'Request type: %s', 'dtpm-ai-sale-assistant-woocommerce' ), $typ_bezeichnungen[ $anliegen_typ ] ),
			/* translators: %s: order number */
			sprintf( __( 'Order: %s', 'dtpm-ai-sale-assistant-woocommerce' ), $order->get_order_number() ),
			'',
			$zusammenfassung,
			'',
			__( 'Contact details', 'dtpm-ai-sale-assistant-woocommerce' ) . ':',
			$kontaktadresse,
		)
	);

	$erfolgreich = wp_mail( $ziel_email, $betreff, $nachricht, array( 'Reply-To: ' . $kontaktadresse ) );

	if ( ! $erfolgreich ) {
		// Wie bei der Uebergabe: Claim freigeben, ein Fehlschlag sperrt nicht.
		wp_remote_post(
			trailingslashit( KI_BERATER_API_URL ) . 'service-agent/anliegen-fehlgeschlagen' . $abfrage,
			array(
				'headers' => ki_berater_auth_headers(),
				'timeout' => 15,
			)
		);
		wp_send_json_error(
			array( 'message' => __( 'Sending failed - please try again later.', 'dtpm-ai-sale-assistant-woocommerce' ) )
		);
	}

	wp_send_json_success( array( 'kontaktadresse' => $kontaktadresse ) );
}

/**
 * Liefert ein frisches,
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
 * Bewusst OHNE check_ajax_referer()-Nonce, siehe Datei-Docblock oben fuer
 * die volle Begruendung (machte den Abruf vom Seiten-Cache abhaengig, ohne
 * echten Schutzgewinn fuer anonyme Besucher).
 * Die eigentliche Berechtigung ("dieser Shop darf ein Token fuer SEINEN
 * Mandanten bekommen") liegt ausschliesslich im serverseitig gespeicherten
 * Secret, das dieser Aufruf verwendet - anders als bei
 * ki_berater_ajax_fetch_products_by_skus() oben, das per Nonce
 * geschuetzt ist (dort kein Caching-Problem: der WooCommerce-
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

	// Die Kern-API antwortet mit storefront_token/gueltig_sekunden
	// (admin/tenant_registration.py StorefrontTokenResponse), nicht mit
	// token/gueltig_bis. gueltigBis wird hier aus gueltig_sekunden berechnet (absoluter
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
	if ( ! ki_berater_chat_widget_is_active() || ki_berater_chat_widget_auf_kassenseite() ) {
		return;
	}
	?>
	<div id="ki-berater-widget-root"></div>
	<?php
}
