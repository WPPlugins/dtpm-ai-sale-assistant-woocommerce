/**
 * Diagnose-Wizard (ARCHITECTURE.md Abschnitt 4.1 + 2.1): reines Vanilla-JS,
 * kein Framework. Jede Antwort geht per fetch() direkt an die Kern-API.
 * Basis-URL kommt aus der PHP-Konstante KI_BERATER_API_URL, via
 * wp_localize_script() als window.kiBeraterConfig.apiUrl eingespielt.
 */
( function () {
	'use strict';

	var config = ( typeof window !== 'undefined' && window.kiBeraterConfig ) || {};
	var apiUrl = config.apiUrl || 'https://api.dt-pm.eu';
	var tenantId = config.tenantId || '';
	// Folgeauftrag "Zugriffsschutz" TEIL A: GET /subcategories nimmt
	// tenant_id entgegen, braucht deshalb X-Tenant-Secret.
	var apiSecret = config.apiSecret || '';

	// Folgeauftrag "Verbliebene deutsche String-Fragmente": diese Datei war
	// die einzige der sechs JS-Dateien, die "Umstellung auf Englisch als
	// Quelltext-Sprache" TEIL B nicht erfasst hat - gleiches Muster wie dort
	// (siehe z. B. admin/js/content.js Modulanfang), reine Notfall-Fallbacks.
	var strings = config.strings || {};
	var STR_PLEASE_SELECT = strings.pleaseSelect || 'Please select...';
	var STR_SUBCATEGORIES_LOAD_FAILED = strings.subcategoriesLoadFailed || 'Subcategories could not be loaded (HTTP ';
	var STR_PROGRESS_PREFIX = strings.progressPrefix || 'Progress: ';
	var STR_PROGRESS_MIDDLE = strings.progressMiddle || ' of ';
	var STR_PROGRESS_SUFFIX = strings.progressSuffix || ' (classes 1-8).';
	var STR_DIAGNOSIS_RESULT_RECHTECK = strings.diagnosisResultRechteck || 'Rectangle';
	var STR_DIAGNOSIS_RESULT_QUADRAT = strings.diagnosisResultQuadrat || 'Square';
	var STR_CROSS_CUTTING_HITS_PREFIX = strings.crossCuttingHitsPrefix || 'Cross-cutting hits: ';
	var STR_NO_CROSS_CUTTING_HITS = strings.noCrossCuttingHits || 'no cross-cutting hits';
	var STR_RESULT_PREFIX = strings.resultPrefix || 'Result: ';
	var STR_ANSWER_SAVE_FAILED = strings.answerSaveFailed || 'Answer could not be saved (HTTP ';
	var STR_RESULT_LOAD_FAILED = strings.resultLoadFailed || 'Result could not be loaded (HTTP ';
	var STR_PLEASE_SELECT_SUBCATEGORY_FIRST =
		strings.pleaseSelectSubcategoryFirst || 'Please select a subcategory first.';

	function getSubcategoryId() {
		var select = document.getElementById( 'ki-berater-subcategory-select' );
		return select ? select.value : '';
	}

	/**
	 * ARCHITECTURE.md Abschnitt 4.1: "Die Diagnose-Seite sollte bestaetigte
	 * Subkategorien direkt aus Supabase auflisten (statt einer manuell
	 * einzutippenden Subkategorie-ID)". Liefert eine einfache Liste
	 * [{id, name}] - siehe admin/subcategories.py.
	 */
	function fetchSubcategories() {
		return fetch( apiUrl + '/subcategories?tenant_id=' + encodeURIComponent( tenantId ), {
			headers: { 'X-Tenant-Secret': apiSecret },
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_SUBCATEGORIES_LOAD_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	function populateSubcategorySelect( subcategories ) {
		var select = document.getElementById( 'ki-berater-subcategory-select' );
		if ( ! select ) {
			return;
		}

		select.innerHTML = '';

		var placeholderOption = document.createElement( 'option' );
		placeholderOption.value = '';
		placeholderOption.textContent = STR_PLEASE_SELECT;
		select.appendChild( placeholderOption );

		subcategories.forEach( function ( subcategory ) {
			var option = document.createElement( 'option' );
			option.value = subcategory.id;
			option.textContent = subcategory.name;
			select.appendChild( option );
		} );
	}

	/**
	 * Interner Wizard (siehe Modul-Docblock), deshalb bewusst schlicht: ohne
	 * Subkategorien nur ein Hinweistext statt eines leeren Dropdowns, Fehler
	 * gehen wie beim Rest dieser Seite per window.alert() (showError()) raus
	 * - kein eigener Ladezustand/Statusbereich noetig.
	 */
	function loadSubcategories() {
		var picker = document.getElementById( 'ki-berater-subcategory-picker' );
		var hint = document.getElementById( 'ki-berater-no-subcategories-hint' );

		fetchSubcategories()
			.then( function ( subcategories ) {
				if ( ! subcategories.length ) {
					if ( picker ) {
						picker.style.display = 'none';
					}
					if ( hint ) {
						hint.style.display = 'block';
					}
					return;
				}

				populateSubcategorySelect( subcategories );
			} )
			.catch( function ( error ) {
				showError( error.message );
			} );
	}

	function allQuestionsAnswered() {
		var answeredClasses = {};
		document.querySelectorAll( '.ki-berater-answer:checked' ).forEach( function ( radio ) {
			answeredClasses[ radio.dataset.problemClass ] = true;
		} );

		var totalRows = document.querySelectorAll( '#ki-berater-diagnosis-table tbody tr' ).length;
		return Object.keys( answeredClasses ).length === totalRows;
	}

	function updateProgress( progress ) {
		var el = document.getElementById( 'ki-berater-progress' );
		if ( el ) {
			el.textContent =
				STR_PROGRESS_PREFIX + progress.ja_count_1_8 + STR_PROGRESS_MIDDLE + progress.total_1_8 + STR_PROGRESS_SUFFIX;
		}
	}

	function renderResult( result ) {
		var el = document.getElementById( 'ki-berater-result' );
		if ( ! el ) {
			return;
		}

		var badgeLabel = result.diagnosis_result === 'rechteck' ? STR_DIAGNOSIS_RESULT_RECHTECK : STR_DIAGNOSIS_RESULT_QUADRAT;
		var querschnittText = result.querschnitt_hits.length
			? STR_CROSS_CUTTING_HITS_PREFIX + result.querschnitt_hits.join( ', ' )
			: STR_NO_CROSS_CUTTING_HITS;

		el.innerHTML =
			'<strong>' +
			STR_RESULT_PREFIX +
			'<span class="ki-berater-badge ki-berater-badge-' +
			result.diagnosis_result +
			'">' +
			badgeLabel +
			'</span></strong> — ' +
			querschnittText;
	}

	function showError( message ) {
		window.alert( 'DT-PM AI Sale Assistant: ' + message );
	}

	// Folgeauftrag "Zugriffsschutz fuer die verbleibenden Endpunkte": auch
	// /answer und /result nehmen jetzt tenant_id entgegen und brauchen
	// X-Tenant-Secret (exakt dasselbe Muster wie fetchSubcategories() oben).
	function submitAnswer( subcategoryId, problemClass, answer ) {
		return fetch( apiUrl + '/diagnosis/' + encodeURIComponent( subcategoryId ) + '/answer', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Tenant-Secret': apiSecret,
			},
			body: JSON.stringify( { problem_class: problemClass, answer: answer, tenant_id: tenantId } ),
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_ANSWER_SAVE_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	function fetchResult( subcategoryId ) {
		return fetch(
			apiUrl + '/diagnosis/' + encodeURIComponent( subcategoryId ) + '/result?tenant_id=' + encodeURIComponent( tenantId ),
			{
				headers: { 'X-Tenant-Secret': apiSecret },
			}
		).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( STR_RESULT_LOAD_FAILED + response.status + ').' );
			}
			return response.json();
		} );
	}

	function handleAnswerChange( event ) {
		var radio = event.target;
		var subcategoryId = getSubcategoryId();

		if ( ! subcategoryId ) {
			showError( STR_PLEASE_SELECT_SUBCATEGORY_FIRST );
			radio.checked = false;
			return;
		}

		submitAnswer( subcategoryId, radio.dataset.problemClass, radio.value )
			.then( function ( progress ) {
				updateProgress( progress );

				if ( allQuestionsAnswered() ) {
					return fetchResult( subcategoryId ).then( renderResult );
				}
			} )
			.catch( function ( error ) {
				showError( error.message );
			} );
	}

	document.addEventListener( 'DOMContentLoaded', function () {
		document.querySelectorAll( '.ki-berater-answer' ).forEach( function ( radio ) {
			radio.addEventListener( 'change', handleAnswerChange );
		} );

		loadSubcategories();
	} );
} )();
