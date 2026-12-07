/**
 * A4: WordPress-/WooCommerce-Adapter fuer den
 * plattformneutralen Kern (../../src/core.js) - implementiert die
 * Adapter-Schnittstelle, indem es GENAU die admin-ajax.php-Aktionen und das
 * wc-ajax=add_to_cart der bereits produktiven
 * dtpm-ai-sale-assistant-woocommerce/frontend/chat-widget.php (vormals
 * chat-widget.js) aufruft (D3-D7).
 *
 * KEIN Platzbezug-Verbot hier (anders als src/core.js, A1) - das IST der
 * Ort, an dem WordPress-/WooCommerce-Eigennamen hingehoeren, deshalb
 * absichtlich AUSSERHALB von src/ (test/a1-no-platform-refs.test.mjs scannt
 * nur src/*.js).
 *
 * config (von chat-widget.php ki_berater_enqueue_chat_widget() 1:1 aus
 * kiBeraterChatWidgetConfig uebergeben, siehe dortige Feldnamen):
 * { ajaxUrl, storefrontTokenAction, apiUrl, tenantId,
 *   fetchProductsBySkusAction, fetchProductsBySkusNonce,
 *   fetchOrderAction, fetchOrderNonce,
 *   fetchBestellhistorieAction, fetchBestellhistorieNonce,
 *   sendUebergabeAction, sendUebergabeNonce,
 *   sendAnliegenAction, sendAnliegenNonce (optional, nur dann anliegen_melden),
 *   currencySymbol, currencyPosition, currencyDecimalSeparator,
 *   currencyThousandSeparator, currencyDecimals }
 */

// STOREFRONT_TOKEN_VORLAUF_MS (D3, chat-widget.js ehemals Zeile ~690):
// 1:1 uebernommen, wie die 15-Minuten-Gueltigkeit selbst.
const STOREFRONT_TOKEN_VORLAUF_MS = 30000;

export function createWordPressAdapter( config ) {
	// Wie chat-widget.js (ehemals Zeile 302): ohne apiUrl aus PHP gilt die
	// Produktiv-Adresse, nie localhost (tests/KiBeraterJsApiUrlFallbackTest.php).
	var apiUrl = config.apiUrl || 'https://api.dt-pm.eu';
	var storefrontToken = null;
	var storefrontTokenExpiresAtMs = 0;
	var storefrontTokenFetchPromise = null;

	/**
	 * D3 (chat-widget.php ki_berater_ajax_fetch_storefront_token(), BEWUSST
	 * ohne Nonce - Cache-Altlast-Bugfix 11.10.2026, siehe dortiger Docblock)
	 * + chat-widget.js ensureStorefrontToken() - 1:1 uebernommen. Liefert
	 * {token, apiUrl, tenantId} fuer adapter.getSession() (ohne settings -
	 * A12 bleibt damit unveraendert: der Kern faellt in diesem Fall weiterhin
	 * auf GET /tenants/me zurueck, siehe core.js ensurePanelBuilt()).
	 */
	function ensureStorefrontToken( forceRefresh ) {
		var hatGenugVorlauf = storefrontToken && storefrontTokenExpiresAtMs - Date.now() > STOREFRONT_TOKEN_VORLAUF_MS;
		if ( hatGenugVorlauf && ! forceRefresh ) {
			return Promise.resolve( storefrontToken );
		}
		if ( storefrontTokenFetchPromise && ! forceRefresh ) {
			return storefrontTokenFetchPromise;
		}

		storefrontTokenFetchPromise = fetch( config.ajaxUrl + '?action=' + config.storefrontTokenAction )
			.then( function ( response ) {
				return response.json();
			} )
			.then(
				function ( result ) {
					storefrontTokenFetchPromise = null;
					if ( ! result.success ) {
						throw new Error( 'Storefront token fetch failed.' );
					}
					// Antwort von chat-widget.php ki_berater_ajax_fetch_storefront_token():
					// { token, gueltigBis } - PHP bildet storefront_token/gueltig_sekunden
					// der Kern-API darauf ab (gueltigBis = ISO-8601-Zeitpunkt in UTC).
					storefrontToken = result.data.token;
					storefrontTokenExpiresAtMs = new Date( result.data.gueltigBis ).getTime();
					return storefrontToken;
				},
				function ( error ) {
					storefrontTokenFetchPromise = null;
					throw error;
				}
			);
		return storefrontTokenFetchPromise;
	}

	function getSession( options ) {
		var forceRefresh = !! ( options && options.forceRefresh );
		return ensureStorefrontToken( forceRefresh ).then( function ( token ) {
			return { token: token, apiUrl: apiUrl, tenantId: config.tenantId };
		} );
	}

	/**
	 * D4 (chat-widget.php ki_berater_ajax_fetch_products_by_skus(), Nonce-
	 * geschuetzt, max. 20 SKUs serverseitig) + chat-widget.js
	 * fetchProductsBySkus() - 1:1 uebernommen. PHP liefert zusaetzlich
	 * parent_product_id - vom Kern nicht gelesen (vaterprodukt_id uebernimmt
	 * dieselbe Rolle), bewusst trotzdem durchgereicht statt herausgefiltert,
	 * kein Grund, die PHP-Antwort hier zu beschneiden.
	 */
	function getProductsBySkus( skus ) {
		var params = new URLSearchParams();
		params.set( 'action', config.fetchProductsBySkusAction );
		params.set( 'nonce', config.fetchProductsBySkusNonce );
		( skus || [] ).forEach( function ( sku ) {
			params.append( 'skus[]', sku );
		} );

		return fetch( config.ajaxUrl + '?' + params.toString() )
			.then( function ( response ) {
				if ( ! response.ok ) {
					throw new Error( 'Product lookup failed (HTTP ' + response.status + ').' );
				}
				return response.json();
			} )
			.then( function ( body ) {
				if ( ! body.success ) {
					throw new Error( ( body.data && body.data.message ) || 'Product lookup failed.' );
				}
				return body.data.products;
			} );
	}

	/**
	 * D7 - WooCommerce's eigener wc-ajax=add_to_cart-Endpunkt, keine
	 * Plugin-eigene AJAX-Aktion (chat-widget.js addToCart(), 1:1
	 * uebernommen). variationId optional - WooCommerce braucht sie zwingend
	 * fuer ein Variationsprodukt, siehe dortiger Kommentar.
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
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: body.toString(),
		} )
			.then( function ( response ) {
				if ( ! response.ok ) {
					throw new Error( 'Adding to cart failed (HTTP ' + response.status + ').' );
				}
				return response.json();
			} )
			.then( function ( result ) {
				if ( result && result.error ) {
					throw new Error( 'Adding to cart failed.' );
				}
				return result;
			} );
	}

	/**
	 * D5 (chat-widget.php ki_berater_ajax_fetch_order(), NUR eingeloggt, kein
	 * Gast-Pfad) + chat-widget.js fetchOrder() -
	 * 1:1 uebernommen. LOEST NIE AB (siehe core.js continueAgentLoopForOrder(),
	 * erwartet {bestellung} ODER {fehlermeldung}, nie eine Promise-Ablehnung).
	 */
	function getOrderStatus( bestellnummer ) {
		var params = new URLSearchParams();
		params.set( 'action', config.fetchOrderAction );
		params.set( 'nonce', config.fetchOrderNonce );
		params.set( 'bestellnummer', bestellnummer || '' );

		return fetch( config.ajaxUrl + '?' + params.toString() ).then( function ( response ) {
			return response.json().then( function ( body ) {
				if ( ! response.ok || ! body.success ) {
					return { fehlermeldung: ( body.data && body.data.message ) || 'Something went wrong - please try again.' };
				}
				return { bestellung: body.data.bestellung };
			} );
		} );
	}

	/**
	 * D5 (chat-widget.php ki_berater_ajax_fetch_bestellhistorie()) +
	 * chat-widget.js fetchBestellhistorie() - 1:1 uebernommen, gleiches
	 * Nie-ablehnen-Prinzip wie getOrderStatus() oben.
	 */
	function getOrderHistory() {
		var params = new URLSearchParams();
		params.set( 'action', config.fetchBestellhistorieAction );
		params.set( 'nonce', config.fetchBestellhistorieNonce );

		return fetch( config.ajaxUrl + '?' + params.toString() ).then( function ( response ) {
			return response.json().then( function ( body ) {
				if ( ! response.ok || ! body.success ) {
					return { fehlermeldung: ( body.data && body.data.message ) || 'Something went wrong - please try again.' };
				}
				return { bestellungen: body.data.bestellungen };
			} );
		} );
	}

	/**
	 * D6 (chat-widget.php ki_berater_ajax_send_uebergabe(): konversation_id
	 * ist dort PFLICHT - beweist bei der
	 * Kern-API, dass eine echte an_mitarbeiter_uebergeben-Pause stattfand,
	 * verhindert einen offenen Mail-Relay) + chat-widget.js sendUebergabe() -
	 * 1:1 uebernommen. konversationId als VIERTER Parameter (siehe core.js
	 * renderUebergabeBestaetigung() - ohne dieses
	 * Feld koennte dieser Adapter den PHP-Endpunkt gar nicht korrekt
	 * aufrufen). LOEST NIE AB (eigener catch(), siehe core.js
	 * renderUebergabeBestaetigung()-Modul-Docstring fuer die Annahme zur
	 * Rueckgabeform).
	 */
	function sendHandover( zusammenfassung, kontaktadresse, telefon, konversationId ) {
		var body = new URLSearchParams();
		body.set( 'action', config.sendUebergabeAction );
		body.set( 'nonce', config.sendUebergabeNonce );
		body.set( 'zusammenfassung', zusammenfassung || '' );
		body.set( 'konversation_id', konversationId || '' );
		if ( kontaktadresse ) {
			body.set( 'kontaktadresse', kontaktadresse );
		}
		if ( telefon ) {
			body.set( 'telefon', telefon );
		}

		return fetch( config.ajaxUrl, { method: 'POST', body: body } )
			.then( function ( response ) {
				return response.json().then( function ( result ) {
					if ( ! response.ok || ! result.success ) {
						return { versendet: false, hinweis: ( result.data && result.data.message ) || 'Something went wrong - please try again.' };
					}
					return { versendet: true, kontaktadresse: result.data.kontaktadresse };
				} );
			} )
			.catch( function () {
				return { versendet: false, hinweis: 'Something went wrong - please try again.' };
			} );
	}

	/**
	 * DT-276 Schritt 3: anliegen_melden - chat-widget.php
	 * ki_berater_ajax_send_anliegen() prueft Login und Besitz der Bestellung,
	 * autorisiert bei der Kern-API (POST /service-agent/anliegen-autorisieren)
	 * und versendet per wp_mail(). Gleiche Rueckgabeform wie sendHandover(),
	 * LOEST NIE AB.
	 */
	function sendAnliegen( anliegenTyp, bestellnummer, zusammenfassung, konversationId ) {
		var body = new URLSearchParams();
		body.set( 'action', config.sendAnliegenAction );
		body.set( 'nonce', config.sendAnliegenNonce );
		body.set( 'anliegen_typ', anliegenTyp || '' );
		body.set( 'bestellnummer', bestellnummer || '' );
		body.set( 'zusammenfassung', zusammenfassung || '' );
		body.set( 'konversation_id', konversationId || '' );

		return fetch( config.ajaxUrl, { method: 'POST', body: body } )
			.then( function ( response ) {
				return response.json().then( function ( result ) {
					if ( ! response.ok || ! result.success ) {
						return { versendet: false, hinweis: ( result.data && result.data.message ) || 'Something went wrong - please try again.' };
					}
					return { versendet: true, kontaktadresse: result.data.kontaktadresse };
				} );
			} )
			.catch( function () {
				return { versendet: false, hinweis: 'Something went wrong - please try again.' };
			} );
	}

	/**
	 * chat-widget.js formatPrice() (ehemals Zeilen 1761-1793) - 1:1
	 * uebernommen, NICHT der Kern-Standard (resolveThemeDesignValues()-
	 * Geschwister defaultFormatPrice(), siehe core.js "Grenzfall, geklaert"):
	 * fuer A5 (Regression "verhaelt sich exakt wie vorher") muss die
	 * Formatierung PIXELGENAU WooCommerce's eigener wc_price()-Ausgabe
	 * entsprechen, nicht nur "irgendein plausibles Format fuer dieselbe
	 * Sprache" (Intl.NumberFormat kann bei denselben Einstellungen
	 * geringfuegig abweichen, z. B. beim Leerzeichen-Zeichen selbst).
	 */
	function formatPrice( amount ) {
		var fixed = amount.toFixed( config.currencyDecimals );
		var teile = fixed.split( '.' );
		var ganzzahlTeil = teile[ 0 ];
		var nachkommaTeil = teile.length > 1 ? teile[ 1 ] : '';

		var vorzeichen = '';
		if ( ganzzahlTeil.charAt( 0 ) === '-' ) {
			vorzeichen = '-';
			ganzzahlTeil = ganzzahlTeil.slice( 1 );
		}
		var ganzzahlMitTrennzeichen = ganzzahlTeil.replace( /\B(?=(\d{3})+(?!\d))/g, config.currencyThousandSeparator );

		var zahl = vorzeichen + ganzzahlMitTrennzeichen;
		if ( config.currencyDecimals > 0 ) {
			zahl += config.currencyDecimalSeparator + nachkommaTeil;
		}

		switch ( config.currencyPosition ) {
			case 'left':
				return config.currencySymbol + zahl;
			case 'right':
				return zahl + config.currencySymbol;
			case 'left_space':
				return config.currencySymbol + ' ' + zahl;
			case 'right_space':
			default:
				return zahl + ' ' + config.currencySymbol;
		}
	}

	var adapter = {
		getSession: getSession,
		getProductsBySkus: getProductsBySkus,
		addToCart: addToCart,
		getOrderStatus: getOrderStatus,
		getOrderHistory: getOrderHistory,
		sendHandover: sendHandover,
		formatPrice: formatPrice,
	};
	// DT-276 Schritt 3: nur anbieten, wenn das Plugin den Versandweg kennt
	// (Aktion + Nonce gesetzt) - sonst fordert der Kern anliegen_melden gar
	// nicht erst an.
	if ( config.sendAnliegenAction && config.sendAnliegenNonce ) {
		adapter.sendAnliegen = sendAnliegen;
	}
	return adapter;
}

export default { createWordPressAdapter };
