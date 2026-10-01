/**
 * Reines Tab-Umschalten fuer admin/dashboard-page.php - greift NICHT in
 * settings.js/category-analysis.js/causal-chain.js/content.js ein, kennt
 * nur die generischen .ki-berater-tab-trigger/.ki-berater-tab-panel-
 * Elemente und deren data-tab-target/id-Kopplung. Gleicher Code-Stil wie
 * die vier Feature-Skripte (IIFE, var, DOMContentLoaded).
 *
 * Kein URL-Sync (siehe Auftrag - entspricht dem v0-Mockup, dort auch nur
 * React-State ohne URL-Persistenz): ein Reload springt immer zum
 * serverseitigen Standard-Tab (Einstellungen, siehe dashboard-page.php)
 * zurueck.
 */
( function () {
	'use strict';

	/**
	 * Rein CSS-seitig macht nur das data-active-Attribut auf dem Trigger den
	 * Unterschied sichtbar (siehe admin/css/ki-berater-design.css, aus
	 * components/ui/tabs.tsx kompiliert: [data-active]-Selektoren) - hier
	 * wird es NUR auf dem geklickten Trigger gesetzt, von allen anderen
	 * entfernt.
	 */
	function activateTab( targetPanelId ) {
		var triggers = document.querySelectorAll( '.ki-berater-tab-trigger' );
		Array.prototype.forEach.call( triggers, function ( trigger ) {
			if ( trigger.dataset.tabTarget === targetPanelId ) {
				trigger.dataset.active = 'true';
			} else {
				delete trigger.dataset.active;
			}
		} );

		var panels = document.querySelectorAll( '.ki-berater-tab-panel' );
		Array.prototype.forEach.call( panels, function ( panel ) {
			panel.hidden = panel.id !== targetPanelId;
		} );
	}

	function handleTriggerClick( event ) {
		var targetPanelId = event.currentTarget.dataset.tabTarget;
		if ( ! targetPanelId ) {
			return;
		}
		activateTab( targetPanelId );
	}

	if ( typeof document !== 'undefined' ) {
		document.addEventListener( 'DOMContentLoaded', function () {
			var triggers = document.querySelectorAll( '.ki-berater-tab-trigger' );
			Array.prototype.forEach.call( triggers, function ( trigger ) {
				trigger.addEventListener( 'click', handleTriggerClick );
			} );
		} );
	}
} )();
