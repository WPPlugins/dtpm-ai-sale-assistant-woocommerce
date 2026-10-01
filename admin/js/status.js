/**
 * Folgeauftrag "Status-Tab (Tarif + Guthaben) und Upgrade-/Nachkauf-
 * Verlinkung" (26.09.2026) - siehe admin/status-page.php Docblock fuer den
 * vollstaendigen Kontext. Eigenstaendiges Bundle (gleiches Prinzip wie
 * js/settings.js/js/content.js - kein gemeinsames JS-Hilfsmodul zwischen
 * admin/js/*.js-Dateien in diesem Plugin), holt GET /tenants/me + (nur bei
 * tarifstufe='free') POST /tenants/guthaben-stand und zeigt beides an.
 *
 * Auftrag "Billing-API-Umstellung fuer Marketplace-konformen Kaufweg"
 * (01.10.2026): die beiden Links sind NICHT mehr fuer JEDEN Mandanten ein
 * einfacher, bei DOMContentLoaded bereits feststehender Link:
 *   - state.einkaufskanal !== 'woocommerce_marketplace' (dt-pm.eu-
 *     Lizenzschluessel-Mandant ODER noch kein Kauf verbunden): UNVERAENDERT
 *     ein normaler <a href> mit der bereits von GET /tenants/me/POST
 *     /tenants/guthaben-stand gelieferten Ziel-URL, oeffnet wie bisher in
 *     einem neuen Tab (target="_blank") - keine Verhaltensaenderung, keine
 *     zusaetzliche Anfrage beim Klick.
 *   - state.einkaufskanal === 'woocommerce_marketplace': der Klick loest
 *     ERST BEIM KLICK (nicht schon beim Laden - ein POST /subscriptions/
 *     {contractID}/POST /charges legt vermutlich bereits einen schwebenden
 *     Billing-Intent bei WooCommerce.com an, siehe admin/tenant_registration.py
 *     Modul-Docblock) einen eigenen Endpunkt aus (tarif-upgrade-link/
 *     guthaben-aufladen-link), der die echte WooCommerce-Billing-
 *     confirmation_url zurueckliefert - DANACH per window.location.href
 *     navigiert (GLEICHER Tab, bewusst KEIN window.open(): ein asynchron
 *     nach dem Klick geoeffnetes neues Fenster/Tab wird von vielen Browsern
 *     als Popup geblockt, eine Navigation im selben Tab dagegen nie - die
 *     WooCommerce-Billing-API leitet den Haendler nach Abschluss ueber
 *     return_url ohnehin automatisch zurueck auf diese Seite).
 *
 * Nachtrag "USD-Preisliste fuer Billing-API-Umstellung" (01.10.2026, Dirk-
 * Entscheidung "Variante B"): "Guthaben aufladen" bietet fuer den
 * Marketplace-Kanal jetzt vier Paketgroessen statt des anfaenglichen einen
 * provisorischen Pakets - siehe admin/status-page.php
 * #ki-berater-status-guthaben-paket-auswahl (nur fuer
 * einkaufskanal='woocommerce_marketplace' sichtbar) und
 * renderGuthabenKarte()/setzeLinkZiel() unten.
 */
( function () {
	'use strict';

	var config = window.kiBeraterStatusConfig || {};
	var apiUrl = config.apiUrl || '';
	var tenantId = config.tenantId || '';
	var apiSecret = config.apiSecret || '';
	var strings = config.strings || {};

	var STR_LOADING = strings.loading || 'Loading your plan status...';
	var STR_LOAD_FAILED_PREFIX = strings.loadFailedPrefix || 'Plan status could not be loaded: ';
	var STR_PRODUCTS_PROCESSED_OF_LIMIT =
		strings.productsProcessedOfLimit || '{count} of {limit} products processed';
	var STR_PRODUCTS_PROCESSED_NO_LIMIT = strings.productsProcessedNoLimit || '{count} products processed';
	var STR_LIMIT_REACHED_WARNING =
		strings.limitReachedWarning ||
		'You have reached your plan\'s limit of {limit} products - new products will not be processed for AI-powered advice until you upgrade. Products already processed remain fully usable.';
	var STR_GUTHABEN_TEMPLATE = strings.guthabenTemplate || '{uebrig} of {gekauft} purchased conversations remaining';
	var STR_BILLING_LINK_FAILED_PREFIX =
		strings.billingLinkFailedPrefix || 'This could not be started right now: ';
	var STR_BILLING_LINK_LOADING = strings.billingLinkLoading || 'Redirecting you to WooCommerce.com...';
	// Auftrag "Drei Billing-API-Entscheidungen..." (01.10.2026) Teil 1.
	var STR_CANCEL_CONFIRM_PROMPT =
		strings.cancelConfirmPrompt ||
		'Cancel your subscription? It stays active until the end of the already paid period, then your store falls back to the free tier.';
	var STR_CANCEL_IN_PROGRESS = strings.cancelInProgress || 'Cancelling...';
	var STR_CANCEL_FAILED_PREFIX = strings.cancelFailedPrefix || 'This could not be cancelled right now: ';
	var STR_CANCEL_SUCCEEDED =
		strings.cancelSucceeded ||
		'Your subscription has been cancelled. It stays active until the end of the already paid period.';
	// Auftrag "Drei Billing-API-Entscheidungen..." (01.10.2026) Teil 2.
	var STR_KANALWECHSEL_CONFIRM_PROMPT =
		strings.kanalwechselConfirmPrompt ||
		'Switch to dt-pm.eu? You will receive a voucher code for the remaining time on your current plan.';
	var STR_KANALWECHSEL_IN_PROGRESS = strings.kanalwechselInProgress || 'Requesting your voucher...';
	var STR_KANALWECHSEL_FAILED_PREFIX =
		strings.kanalwechselFailedPrefix || 'This could not be started right now: ';
	var STR_KANALWECHSEL_SUCCEEDED_TEMPLATE =
		strings.kanalwechselSucceededTemplate || 'Voucher code: {code}. Redeem it on dt-pm.eu: {link}';
	var STR_KANALWECHSEL_HINWEIS_TEXT =
		strings.kanalwechselHinweisText ||
		'Your account now runs via dt-pm.eu instead of the WooCommerce Marketplace.';

	function showErrorMessage( message ) {
		var el = document.getElementById( 'ki-berater-status-error-message' );
		if ( ! el ) {
			return;
		}
		el.textContent = message;
		el.style.display = 'block';
		el.style.padding = '10px';
		el.style.marginBottom = '10px';
		el.style.border = '1px solid #d63638';
		el.style.background = '#fcf0f1';
		el.style.color = '#8a2424';
	}

	function showLoadingMessage( message ) {
		var el = document.getElementById( 'ki-berater-status-error-message' );
		if ( ! el ) {
			return;
		}
		el.textContent = message;
		el.style.display = 'block';
		el.style.padding = '10px';
		el.style.marginBottom = '10px';
		el.style.border = '1px solid #72aee6';
		el.style.background = '#f0f6fc';
		el.style.color = '#1d4f76';
	}

	function hideErrorMessage() {
		var el = document.getElementById( 'ki-berater-status-error-message' );
		if ( el ) {
			el.style.display = 'none';
		}
	}

	function fetchTenantMe() {
		return fetch( apiUrl + '/tenants/me?tenant_id=' + encodeURIComponent( tenantId ), {
			headers: { 'X-Tenant-Secret': apiSecret },
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_LOAD_FAILED_PREFIX + response.status + ').' );
			}
			return response.json();
		} );
	}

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
				throw new Error( 'guthaben-stand HTTP ' + response.status );
			}
			return response.json();
		} );
	}

	/**
	 * Auftrag "Billing-API-Umstellung...": gemeinsamer Klick-Handler fuer
	 * BEIDE Marketplace-Links (tarif-upgrade-link/guthaben-aufladen-link
	 * haben identische {url: "..."}-Antwortform). Deaktiviert den Button
	 * waehrend der Anfrage laeuft (verhindert einen versehentlichen
	 * Doppelklick -> zwei schwebende Billing-Intents bei WooCommerce.com).
	 */
	function handleMarketplaceLinkClick( event, endpointPfad, requestBody ) {
		event.preventDefault();
		var link = event.currentTarget;
		if ( link.getAttribute( 'aria-disabled' ) === 'true' ) {
			return;
		}
		link.setAttribute( 'aria-disabled', 'true' );
		hideErrorMessage();
		showLoadingMessage( STR_BILLING_LINK_LOADING );

		fetch( apiUrl + '/tenants/' + encodeURIComponent( tenantId ) + endpointPfad, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( requestBody || {} ),
		} )
			.then( function ( response ) {
				if ( ! response.ok ) {
					return response
						.json()
						.catch( function () {
							return {};
						} )
						.then( function ( body ) {
							throw new Error( body.detail || 'HTTP ' + response.status );
						} );
				}
				return response.json();
			} )
			.then( function ( body ) {
				window.location.href = body.url;
			} )
			.catch( function ( error ) {
				link.removeAttribute( 'aria-disabled' );
				showErrorMessage( STR_BILLING_LINK_FAILED_PREFIX + ( error.message || '' ) );
			} );
	}

	/**
	 * Auftrag "Drei Billing-API-Entscheidungen..." (01.10.2026) Teil 1: eigene,
	 * dedizierte Anzeige fuer den Kuendigungs-Erfolg/-Fehlschlag (statt des
	 * gemeinsamen Lade-/Fehler-Banners oben) - der Kuendigungs-Button sitzt in
	 * derselben Karte wie der Upgrade-Button, ein geteiltes Banner wuerde den
	 * Erfolgstext sonst wieder verdeckt/ueberschrieben sehen, sobald js/status.js
	 * irgendwo sonst auf showLoadingMessage()/hideErrorMessage() zurueckgreift.
	 */
	function showCancelMessage( message, istFehler ) {
		var el = document.getElementById( 'ki-berater-status-cancel-confirmation' );
		if ( ! el ) {
			return;
		}
		el.textContent = message;
		el.style.display = 'block';
		el.style.padding = '10px';
		el.style.border = '1px solid ' + ( istFehler ? '#d63638' : '#72aee6' );
		el.style.background = istFehler ? '#fcf0f1' : '#f0f6fc';
		el.style.color = istFehler ? '#8a2424' : '#1d4f76';
	}

	/**
	 * Klick-Handler fuer den Marketplace-Zweig des "Abo kuendigen"-Links -
	 * ruft POST /{tenant_id}/abo-kuendigen auf (DELETE gegen die
	 * WooCommerce-Billing-API, siehe admin/tenant_registration.py
	 * abo_kuendigen()). window.confirm() VOR dem Aufruf (gleiches etabliertes
	 * Muster wie bei anderen schwer rueckgaengig zu machenden Aktionen in
	 * diesem Plugin, siehe js/content.js/js/causal-chain.js) - eine Kuendigung
	 * ist zwar laut Backend-Antwort nicht sofort wirksam, aber trotzdem keine
	 * Aktion, die ein versehentlicher Klick auslösen sollte. KEIN Redirect
	 * danach (anders als handleMarketplaceLinkClick() oben) - DELETE liefert
	 * keine confirmation_url, der Haendler bleibt auf der Status-Seite und
	 * sieht die Bestaetigung inline (siehe showCancelMessage()).
	 */
	function handleCancelClick( event ) {
		event.preventDefault();
		var link = event.currentTarget;
		if ( link.getAttribute( 'aria-disabled' ) === 'true' ) {
			return;
		}
		if ( ! window.confirm( STR_CANCEL_CONFIRM_PROMPT ) ) {
			return;
		}
		link.setAttribute( 'aria-disabled', 'true' );
		showCancelMessage( STR_CANCEL_IN_PROGRESS, false );

		fetch( apiUrl + '/tenants/' + encodeURIComponent( tenantId ) + '/abo-kuendigen', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( {} ),
		} )
			.then( function ( response ) {
				if ( ! response.ok ) {
					return response
						.json()
						.catch( function () {
							return {};
						} )
						.then( function ( body ) {
							throw new Error( body.detail || 'HTTP ' + response.status );
						} );
				}
				return response.json();
			} )
			.then( function () {
				showCancelMessage( STR_CANCEL_SUCCEEDED, false );
			} )
			.catch( function ( error ) {
				link.removeAttribute( 'aria-disabled' );
				showCancelMessage( STR_CANCEL_FAILED_PREFIX + ( error.message || '' ), true );
			} );
	}

	/**
	 * Auftrag "Drei Billing-API-Entscheidungen..." (01.10.2026) Teil 2,
	 * Punkt 3: Klick-Handler fuer "Switch to dt-pm.eu" - ruft
	 * POST /{tenant_id}/kanalwechsel-zu-dtpm auf (admin/tenant_registration.py
	 * kanalwechsel_zu_dtpm()), zeigt den Gutschein-Code/-Link danach INLINE an
	 * (eigener Bereich #ki-berater-status-kanalwechsel-result, GLEICHES
	 * Prinzip wie showCancelMessage() oben) - KEIN Redirect: der Haendler
	 * muss den Code bewusst selbst auf dt-pm.eu einloesen, der eigentliche
	 * Kanalwechsel bei uns passiert ohnehin erst spaeter, beim Eintragen des
	 * dabei erhaltenen neuen Lizenzschluessels (siehe dortiger Docstring).
	 */
	function showKanalwechselResult( message, istFehler ) {
		var el = document.getElementById( 'ki-berater-status-kanalwechsel-result' );
		if ( ! el ) {
			return;
		}
		el.textContent = message;
		el.style.display = 'block';
		el.style.padding = '10px';
		el.style.border = '1px solid ' + ( istFehler ? '#d63638' : '#72aee6' );
		el.style.background = istFehler ? '#fcf0f1' : '#f0f6fc';
		el.style.color = istFehler ? '#8a2424' : '#1d4f76';
	}

	function handleKanalwechselClick( event ) {
		event.preventDefault();
		var link = event.currentTarget;
		if ( link.getAttribute( 'aria-disabled' ) === 'true' ) {
			return;
		}
		if ( ! window.confirm( STR_KANALWECHSEL_CONFIRM_PROMPT ) ) {
			return;
		}
		link.setAttribute( 'aria-disabled', 'true' );
		showKanalwechselResult( STR_KANALWECHSEL_IN_PROGRESS, false );

		fetch( apiUrl + '/tenants/' + encodeURIComponent( tenantId ) + '/kanalwechsel-zu-dtpm', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( {} ),
		} )
			.then( function ( response ) {
				if ( ! response.ok ) {
					return response
						.json()
						.catch( function () {
							return {};
						} )
						.then( function ( body ) {
							throw new Error( body.detail || 'HTTP ' + response.status );
						} );
				}
				return response.json();
			} )
			.then( function ( body ) {
				link.removeAttribute( 'aria-disabled' );
				showKanalwechselResult(
					STR_KANALWECHSEL_SUCCEEDED_TEMPLATE.replace( '{code}', body.gutschein_code ).replace(
						'{link}',
						body.gutschein_link
					),
					false
				);
			} )
			.catch( function ( error ) {
				link.removeAttribute( 'aria-disabled' );
				showKanalwechselResult( STR_KANALWECHSEL_FAILED_PREFIX + ( error.message || '' ), true );
			} );
	}

	/**
	 * Teil 2, Punkt 2: Transparenz-Hinweis, falls ein Kanalwechsel
	 * stattgefunden hat (state.kanalwechsel_hinweis_aktiv, GET /tenants/me) -
	 * quittierbar ueber PATCH /tenants/settings (gleiches Muster wie die
	 * uebrigen Teilupdate-Felder in js/settings.js, HIER dupliziert statt
	 * importiert - kein gemeinsames JS-Hilfsmodul zwischen admin/js/*.js-
	 * Dateien in diesem Plugin, etabliertes Muster).
	 */
	function renderKanalwechselHinweis( state ) {
		var el = document.getElementById( 'ki-berater-status-kanalwechsel-hinweis' );
		var textEl = document.getElementById( 'ki-berater-status-kanalwechsel-hinweis-text' );
		var dismissButton = document.getElementById( 'ki-berater-status-kanalwechsel-hinweis-dismiss' );
		if ( ! el || ! textEl || ! dismissButton ) {
			return;
		}
		if ( ! state.kanalwechsel_hinweis_aktiv ) {
			el.style.display = 'none';
			return;
		}
		textEl.textContent = STR_KANALWECHSEL_HINWEIS_TEXT;
		el.style.display = 'grid';
		dismissButton.onclick = function () {
			dismissButton.disabled = true;
			fetch( apiUrl + '/tenants/settings', {
				method: 'PATCH',
				headers: {
					'Content-Type': 'application/json',
					'X-Tenant-Secret': apiSecret,
				},
				body: JSON.stringify( { tenant_id: tenantId, kanalwechsel_hinweis_aktiv: false } ),
			} )
				.then( function ( response ) {
					if ( response.ok ) {
						el.style.display = 'none';
					}
				} )
				.finally( function () {
					dismissButton.disabled = false;
				} );
		};
	}

	/**
	 * Vorab-Klaerung im Auftrag (Antwort geprueft, nicht angenommen): es
	 * gibt HEUTE KEINE serverseitige Durchsetzung der Katalog-Obergrenze bei
	 * bezahlten Tarifen bei der ersten Umsetzung dieses Tabs (core/tenant/
	 * pricing.py empfohlene_tarifstufe() wurde an keiner Stelle im
	 * Anwendungscode aufgerufen). Folgeauftrag "Echte Durchsetzung der
	 * bezahlten Tarifgrenzen + Downgrade-Moeglichkeit" (26.09.2026): das ist
	 * jetzt korrigiert (admin/content.py process_all_products() lehnt
	 * ueberschuessige Produkte tatsaechlich ab) - diese Meldung ist deshalb
	 * je Tarifstufe unterschiedlich ernst gemeint:
	 *   - Free: KEIN harter Stopp (Ueberschuss wird automatisch zurueckgestellt
	 *     und nachgeholt, siehe admin/content.py process_deferred_free_tier_products()) -
	 *     die "Warteschlange"-Meldung dazu erscheint bereits gezielt im
	 *     Product-Coverage-Tab (js/content.js STR_DEFERRED_MESSAGE_SUFFIX),
	 *     hier deshalb nur die neutrale Auslastungszahl, KEINE Warnbox.
	 *   - Klein/Mittel/Gross: ECHTER harter Stopp, keine automatische
	 *     Nachverarbeitung - deutliche Warnbox MIT direktem Verweis auf den
	 *     bereits vorhandenen "Upgrade plan"-Button oben in derselben Karte.
	 * limit===null bedeutet entweder UNBEGRENZT oder eine dem System
	 * unbekannte tarifstufe (dt-pm.eu-Lizenzdienst haelt keine eigene
	 * Tarifliste) - dann keine Verhaeltnisangabe UND keine Warnung (eine
	 * unbekannte Grenze darf nicht faelschlich als "ueberschritten" gelten).
	 */
	function renderKatalogAuslastung( state ) {
		var valueEl = document.getElementById( 'ki-berater-status-katalog-value' );
		var warningEl = document.getElementById( 'ki-berater-status-near-limit-warning' );
		if ( ! valueEl || ! warningEl ) {
			return;
		}
		var count = state.verarbeitete_vaterprodukte || 0;
		var limit = state.vaterprodukt_obergrenze;
		var tarifstufe = state.tarifstufe || 'free';

		if ( null === limit || undefined === limit ) {
			valueEl.textContent = STR_PRODUCTS_PROCESSED_NO_LIMIT.replace( '{count}', count );
			warningEl.style.display = 'none';
			return;
		}

		valueEl.textContent = STR_PRODUCTS_PROCESSED_OF_LIMIT.replace( '{count}', count ).replace(
			'{limit}',
			limit
		);

		// Free-Tarif: kein harter Stopp, keine Warnbox hier (siehe Docblock
		// oben) - nur bei bezahlten Stufen ist die Grenze tatsaechlich hart.
		if ( 'free' !== tarifstufe && count >= limit ) {
			warningEl.textContent = STR_LIMIT_REACHED_WARNING.replace( '{limit}', limit );
			warningEl.style.display = 'block';
			warningEl.style.padding = '10px';
			warningEl.style.border = '1px solid #d63638';
			warningEl.style.background = '#fcf0f1';
			warningEl.style.color = '#8a2424';
		} else {
			warningEl.style.display = 'none';
		}
	}

	/**
	 * Auftrag "Billing-API-Umstellung...": richtet einen Link entweder als
	 * gewoehnlichen <a href> (dt-pm.eu/noch kein Kauf verbunden,
	 * UNVERAENDERTES Verhalten) oder als Marketplace-Klick-Button ein
	 * (eigener Endpunkt pro Klick, siehe handleMarketplaceLinkClick()).
	 * .onclick statt addEventListener(): ueberschreibt einen vorherigen
	 * Handler, statt ihn zu duplizieren, falls loadState() je erneut
	 * liefe (heute nur einmal bei DOMContentLoaded, defensiv trotzdem
	 * ueberschreibend statt additiv).
	 *
	 * buildRequestBody (optional): Nullargument-Funktion, die ERST BEIM
	 * KLICK ausgewertet wird (nicht schon hier) - fuer
	 * guthaben-aufladen-link liest sie die zu DIESEM Zeitpunkt aktuell
	 * ausgewaehlte Paketgroesse aus dem <select> (Nachtrag "USD-Preisliste
	 * fuer Billing-API-Umstellung", 01.10.2026), der Haendler koennte die
	 * Auswahl sonst noch NACH dem Rendern aendern.
	 */
	function setzeLinkZiel( link, einkaufskanal, staticUrl, marketplaceEndpointPfad, buildRequestBody ) {
		if ( ! link ) {
			return;
		}
		if ( 'woocommerce_marketplace' === einkaufskanal ) {
			link.href = '#';
			link.onclick = function ( event ) {
				handleMarketplaceLinkClick( event, marketplaceEndpointPfad, buildRequestBody ? buildRequestBody() : null );
			};
		} else {
			link.onclick = null;
			link.removeAttribute( 'aria-disabled' );
			if ( staticUrl ) {
				link.href = staticUrl;
			}
		}
	}

	function renderTarifKarte( state ) {
		var tarifstufeEl = document.getElementById( 'ki-berater-status-tarifstufe-value' );
		var upgradeLink = document.getElementById( 'ki-berater-status-upgrade-link' );
		var cancelLink = document.getElementById( 'ki-berater-status-cancel-link' );
		var kanalwechselLink = document.getElementById( 'ki-berater-status-kanalwechsel-link' );
		if ( tarifstufeEl ) {
			tarifstufeEl.textContent = state.tarifstufe || 'free';
		}
		setzeLinkZiel( upgradeLink, state.einkaufskanal, state.tarif_upgrade_url, '/tarif-upgrade-link' );

		// Auftrag "Drei Billing-API-Entscheidungen..." (01.10.2026) Teil 1: nur
		// sichtbar, solange ueberhaupt ein laufendes bezahltes Abo existiert
		// (abo_status='aktiv', siehe admin/tenant_registration.py TenantMeResponse) -
		// ein Free-Mandant ohne Kauf hat nichts zu kuendigen. Marketplace-Zweig
		// ruft handleCancelClick() auf (eigener DELETE-Endpunkt, KEIN
		// confirmation_url-Redirect wie bei handleMarketplaceLinkClick()), dt-pm.eu/
		// 'keiner' bleibt ein normaler Link auf abo_kuendigen_url (Lizenzkarte im
		// dt-pm.eu-Kundenkonto).
		if ( cancelLink ) {
			if ( 'aktiv' !== state.abo_status ) {
				cancelLink.style.display = 'none';
			} else {
				cancelLink.style.display = 'inline-block';
				if ( 'woocommerce_marketplace' === state.einkaufskanal ) {
					cancelLink.href = '#';
					cancelLink.onclick = handleCancelClick;
				} else {
					cancelLink.onclick = null;
					cancelLink.removeAttribute( 'aria-disabled' );
					cancelLink.href = state.abo_kuendigen_url || 'https://dt-pm.eu/';
				}
			}
		}

		// Teil 2, Punkt 3: NUR fuer aktive Marketplace-Mandanten sichtbar - der
		// EINE bewusst vorgesehene Wechselweg (siehe admin/tenant_registration.py
		// kanalwechsel_zu_dtpm()-Docstring). dt-pm.eu-Mandanten sind bereits auf
		// dt-pm.eu, 'keiner' hat noch keinen Vertrag zum Wechseln.
		if ( kanalwechselLink ) {
			if ( 'woocommerce_marketplace' === state.einkaufskanal && 'aktiv' === state.abo_status ) {
				kanalwechselLink.style.display = 'inline-block';
				kanalwechselLink.onclick = handleKanalwechselClick;
			} else {
				kanalwechselLink.style.display = 'none';
			}
		}
		renderKatalogAuslastung( state );
	}

	function renderGuthabenKarte( guthabenState, einkaufskanal ) {
		var card = document.getElementById( 'ki-berater-status-guthaben-card' );
		var valueEl = document.getElementById( 'ki-berater-status-guthaben-value' );
		var topUpLink = document.getElementById( 'ki-berater-status-topup-link' );
		var paketAuswahl = document.getElementById( 'ki-berater-status-guthaben-paket-auswahl' );
		if ( ! card || ! valueEl || ! topUpLink ) {
			return;
		}
		card.style.display = 'flex';
		valueEl.textContent = STR_GUTHABEN_TEMPLATE.replace( '{uebrig}', guthabenState.uebrig ).replace(
			'{gekauft}',
			guthabenState.gekauft
		);
		// Nachtrag "USD-Preisliste fuer Billing-API-Umstellung" (01.10.2026):
		// die Paketauswahl ist NUR fuer den Marketplace-Kanal sichtbar - fuer
		// dt-pm.eu/'keiner' waehlt der Haendler die Paketgroesse weiterhin auf
		// der dt-pm.eu-Seite selbst (dort vier eigene Artikel, siehe
		// admin/guthaben.py Modul-Docstring).
		if ( paketAuswahl ) {
			paketAuswahl.style.display = 'woocommerce_marketplace' === einkaufskanal ? 'inline-block' : 'none';
		}
		setzeLinkZiel( topUpLink, einkaufskanal, guthabenState.aufladen_url, '/guthaben-aufladen-link', function () {
			return { anzahl_gespraeche: paketAuswahl ? parseInt( paketAuswahl.value, 10 ) : 250 };
		} );
	}

	function hideGuthabenKarte() {
		var card = document.getElementById( 'ki-berater-status-guthaben-card' );
		if ( card ) {
			card.style.display = 'none';
		}
	}

	function loadState() {
		showLoadingMessage( STR_LOADING );
		fetchTenantMe()
			.then( function ( state ) {
				hideErrorMessage();
				renderTarifKarte( state );
				renderKanalwechselHinweis( state );
				// Guthaben wirkt ausschliesslich als Verlaengerung der
				// Gratis-Stufe (core/tracking/guthaben.py Docstring) - gleiche
				// Sichtbarkeitsregel wie settings-page.php.
				if ( 'free' === ( state.tarifstufe || 'free' ) ) {
					fetchGuthabenStand()
						.then( function ( guthabenState ) {
							renderGuthabenKarte( guthabenState, state.einkaufskanal );
						} )
						.catch( hideGuthabenKarte );
				} else {
					hideGuthabenKarte();
				}
			} )
			.catch( function ( error ) {
				showErrorMessage( error.message || STR_LOAD_FAILED_PREFIX );
			} );
	}

	document.addEventListener( 'DOMContentLoaded', loadState );
} )();
