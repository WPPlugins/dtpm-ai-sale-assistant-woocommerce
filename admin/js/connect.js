/**
 * "Connect this store"-Button (ki-berater.php ki_berater_maybe_show_connection_notice())
 * - siehe dortigen Docblock und ki_berater_activate() fuer den Anlass
 * (WordPress.org-Review 28.09.2026, Guideline 7). Bewusst eigene,
 * eigenstaendige Datei statt Teil von settings.js: settings.js wird nur
 * geladen, wenn bereits eine Tenant-ID existiert (admin/settings-page.php
 * ki_berater_render_settings_page(), frueher Return sonst) - genau der
 * Zustand, den dieser Button erst herstellt.
 *
 * DT-72 (Entscheidung DT/Infrastruktur 11.10.2026): der Button beginnt
 * serverseitig DEAKTIVIERT (ki-berater.php, "disabled"-Attribut) - der
 * AVV-Haken schaltet ihn erst frei. Fehlte die aktuelle Fassungsnummer
 * beim Rendern (ki_berater_fetch_avv_fassung() dort lieferte null),
 * fehlt der gesamte Haken/Button im Markup, dieses Skript findet dann
 * gar keinen Button (siehe Guard unten) - bewusst kein Rueckfall auf
 * "Button ohne Haken freischalten".
 */
( function () {
	var config = window.kiBeraterConnectConfig;
	if ( ! config ) {
		return;
	}

	var button = document.getElementById( 'ki-berater-connect-button' );
	var status = document.getElementById( 'ki-berater-connect-status' );
	var avvCheckbox = document.getElementById( 'ki-berater-avv-checkbox' );
	if ( ! button ) {
		return;
	}

	var strings = config.strings || {};

	if ( avvCheckbox ) {
		avvCheckbox.addEventListener( 'change', function () {
			button.disabled = ! avvCheckbox.checked;
		} );
	}

	button.addEventListener( 'click', function () {
		if ( avvCheckbox && ! avvCheckbox.checked ) {
			if ( status ) {
				status.textContent = strings.avvRequired || 'Please accept the Data Processing Agreement first.';
			}
			return;
		}

		button.disabled = true;
		if ( status ) {
			status.textContent = strings.connecting || 'Connecting…';
		}

		var body = new URLSearchParams();
		body.set( 'action', config.action );
		body.set( 'nonce', config.nonce );
		if ( avvCheckbox && config.avvFassung ) {
			body.set( 'avv_fassung', config.avvFassung );
		}

		fetch( config.ajaxUrl, { method: 'POST', body: body } )
			.then( function ( response ) {
				return response.json();
			} )
			.then( function ( data ) {
				if ( ! data || ! data.success ) {
					throw new Error( 'connect failed' );
				}
				// Laedt die Seite neu, damit ki_berater_maybe_show_connection_notice()
				// (jetzt mit gespeicherter Tenant-ID) verschwindet und alle
				// anderen DT-PM-AI-Sale-Assistant-Tabs (bisher leer, siehe deren
				// eigener "kein Tenant-ID -> nichts rendern"-Guard) normal
				// rendern.
				window.location.reload();
			} )
			.catch( function () {
				if ( status ) {
					status.textContent = strings.failed || 'Connecting failed - please try again in a moment.';
				}
				button.disabled = false;
			} );
	} );
} )();
