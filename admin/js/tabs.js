/**
 * Reines Tab-Umschalten fuer admin/dashboard-page.php - kennt nur die
 * generischen .ki-berater-tab-trigger/.ki-berater-tab-panel-Elemente und
 * deren data-tab-target/id-Kopplung. Gleicher Code-Stil wie die vier
 * Feature-Skripte (IIFE, var, DOMContentLoaded).
 *
 * Kein URL-Sync (siehe Auftrag - entspricht dem v0-Mockup, dort auch nur
 * React-State ohne URL-Persistenz): ein Reload springt immer zum
 * serverseitigen Standard-Tab (Einstellungen, siehe dashboard-page.php)
 * zurueck.
 *
 * BUGFIX (Fund 10.10.2026, Dirk): category-analysis.js/causal-chain.js/
 * content.js laden ihren jeweiligen Anfangszustand (u. a. die
 * Subkategorie-Liste, "Noch offen"-Uebersicht) bisher NUR EINMAL beim
 * DOMContentLoaded dieser Seite - ein rein client-seitiger Tab-Wechsel
 * (GENAU das, was dieses Skript tut) loeste seitdem NIE einen erneuten
 * Abruf aus. Wer z. B. in "Kategorien-Analyse" etwas bestaetigt und DANN
 * ohne Seiten-Reload zu "Kausalketten" wechselt, sah dort weiterhin den
 * Stand von vor der Bestaetigung ("Kategorie-Analyse noch nicht gemacht") -
 * derselbe Effekt beim Wechsel von "Kausalketten" zu "Produktabdeckung".
 * activateTab() loest deshalb jetzt zusaetzlich ein generisches
 * CustomEvent "ki-berater-tab-activated" aus (detail.panelId = die Ziel-
 * Panel-ID) - jedes Feature-Skript kann darauf lauschen und seinen
 * eigenen Anfangszustand bei Bedarf erneut laden, OHNE dass dieses Skript
 * (oder ein anderes Feature-Skript) die Feature-Skripte direkt kennen
 * oder aufrufen muss (bleibt bewusst entkoppelt, siehe Modul-Docstrings
 * dort - "bewusst dupliziert, nicht importiert"). NUR bei einem
 * tatsaechlichen Klick ausgeloest (siehe handleTriggerClick() unten),
 * NICHT beim initialen Seitenaufbau - der server-seitig aktive Standard-
 * Tab hat seinen Anfangszustand ohnehin schon ueber sein eigenes
 * DOMContentLoaded geladen, ein zusaetzlicher Abruf dafuer waere
 * redundant.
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

		document.dispatchEvent(
			new CustomEvent( 'ki-berater-tab-activated', { detail: { panelId: targetPanelId } } )
		);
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
