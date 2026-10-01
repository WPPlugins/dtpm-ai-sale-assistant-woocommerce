/**
 * "Connect this store"-Button (ki-berater.php ki_berater_maybe_show_connection_notice())
 * - siehe dortigen Docblock und ki_berater_activate() fuer den Anlass
 * (WordPress.org-Review 28.09.2026, Guideline 7). Bewusst eigene,
 * eigenstaendige Datei statt Teil von settings.js: settings.js wird nur
 * geladen, wenn bereits eine Tenant-ID existiert (admin/settings-page.php
 * ki_berater_render_settings_page(), frueher Return sonst) - genau der
 * Zustand, den dieser Button erst herstellt.
 */
( function () {
	var config = window.kiBeraterConnectConfig;
	if ( ! config ) {
		return;
	}

	var button = document.getElementById( 'ki-berater-connect-button' );
	var status = document.getElementById( 'ki-berater-connect-status' );
	if ( ! button ) {
		return;
	}

	var strings = config.strings || {};

	button.addEventListener( 'click', function () {
		button.disabled = true;
		if ( status ) {
			status.textContent = strings.connecting || 'Connecting…';
		}

		var body = new URLSearchParams();
		body.set( 'action', config.action );
		body.set( 'nonce', config.nonce );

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
