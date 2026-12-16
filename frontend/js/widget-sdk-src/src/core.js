/**
 * Plattformneutraler
 * Kern des Chat-Widgets. Liest NUR das init()-Konfigurationsobjekt
 * (DTPM.init({...}), Anforderung A11 "keine globalen
 * Konfigurationsobjekte") - kein Bezug zu einer bestimmten Shop-Plattform
 * jeder Art (Anforderung A1, automatisch geprueft in
 * test/a1-no-platform-refs.test.mjs - bewusst strikt genug, dass selbst ein
 * Kommentar mit einem Plattform-Eigennamen den Test bricht). Alles Plattformgebundene laeuft
 * ausschliesslich ueber die vom Aufrufer mitgegebenen adapter-Funktionen.
 *
 * init() baut den kompletten Shadow-DOM-
 * Aufbau (Lazy-Loader/A17, Panel/Bubble/Consent/Eingabezeile) und verdrahtet
 * dabei createRenderers()/createKernApiClient()/createConversation()/
 * resolveThemeDesignValues() zu einem lauffaehigen Widget, INKLUSIVE
 * config.consentGate() (A14, Gatekeeping vor dem ersten Server-/Speicher-
 * zugriff, F7 seit 14.11.2026 keine offene Rechtsfrage mehr - ersetzt durch
 * die Designregel selbst, siehe bootstrap()) und config.theme.position
 * (A14, data-kb-position-Attribut) - noch NICHT portiert: ein eigener
 * WordPress-Adapter + Testschnittstelle (A16, Punkt 7), das vollstaendige
 * deutsche Sprachpaket (A6).
 */

// ---------------------------------------------------------------------------
// Farb-/Kontrast-Mathematik (chat-widget.js, ehemals Zeilen 1338-1407 und
// 1652-1691) - 1:1 portiert, reine Funktionen ohne jeden Plattformbezug.
// ---------------------------------------------------------------------------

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

function deriveOnPrimaryColor( rgb ) {
	var primaryLuminance = relativeLuminance( rgb );
	var contrastWithWhite = contrastRatio( primaryLuminance, 1 );
	var contrastWithBlack = contrastRatio( primaryLuminance, relativeLuminance( { r: 26, g: 26, b: 26 } ) );
	return contrastWithWhite >= contrastWithBlack ? '#ffffff' : '#1a1a1a';
}

function deriveLightTint( rgb ) {
	var mix = function ( channel ) {
		return Math.round( channel * 0.12 + 255 * 0.88 );
	};
	return 'rgb(' + mix( rgb.r ) + ', ' + mix( rgb.g ) + ', ' + mix( rgb.b ) + ')';
}

function isUsableColor( colorString ) {
	if ( ! colorString || colorString === 'transparent' || colorString === 'rgba(0, 0, 0, 0)' ) {
		return false;
	}
	return !! parseColorToRgb( colorString );
}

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

function deriveTextOnLight( pageTextRgb, primaryRgb, backgroundRgb ) {
	if ( pageTextRgb && contrastRatio( relativeLuminance( pageTextRgb ), relativeLuminance( backgroundRgb ) ) >= 4.5 ) {
		return 'rgb(' + pageTextRgb.r + ', ' + pageTextRgb.g + ', ' + pageTextRgb.b + ')';
	}
	return fitPrimaryForContrast( primaryRgb, backgroundRgb, 4.5 );
}

function deriveBorderOnLight( primaryRgb, backgroundRgb ) {
	return fitPrimaryForContrast( primaryRgb, backgroundRgb, 3.0 );
}

// ---------------------------------------------------------------------------
// Theme-Ableitung (D8, chat-widget.js ehemals Zeilen 1435-1749) - liest
// Gestaltungswerte (Hauptfarbe/Eckenradius/Schriftfamilie) vom Host-Theme der
// Seite. ABWEICHEND vom Original: die dort hartkodierten, plattformeigenen
// Selektor-/CSS-Variablen-Listen sind NICHT mehr im Kern - config.theme.stages
// (siehe init()) nimmt sie entgegen. Ein einfaches theme.selectors?: string[]
// wuerde die dreistufige, je Stufe unterschiedlich gelesene Werte-Quelle
// NICHT 1:1 abbilden, deshalb: die drei Original-Stufen reduzieren sich auf
// zwei wiederverwendbare Stufen-TYPEN, ohne Reihenfolge oder Verhalten zu
// aendern -
// - 'element': probiert eine Liste von { selector, colorProperty }-
//   Kandidaten (ERSTES Element mit brauchbarer Farbe an colorProperty
//   gewinnt, liefert Radius/Schrift vom SELBEN Element) - deckt sowohl die
//   alte Button-Stufe (nur backgroundColor) als auch die alte generische
//   Stufe (gemischt backgroundColor/color je Kandidat) ab, die im Original
//   nur wegen unterschiedlicher Selektorlisten getrennte Funktionen waren,
//   nicht wegen unterschiedlicher Lese-Mechanik.
// - 'css-custom-property': probiert eine Liste VOLLER CSS-Variablennamen
//   fuer die Farbe (ERSTE brauchbare gewinnt) und UNABHAENGIG davon eine
//   Liste voller Variablennamen fuer die Schrift (ERSTE nicht-leere
//   gewinnt) - Radius kommt hilfsweise vom ersten Treffer einer
//   Selektorliste. Bewusst VOLLE Variablennamen statt bloosser Namens-
//   "Slugs" (anders als im Original): ein fester Praefix im Kern waere
//   wieder eine plattformeigene Annahme (siehe Modul-Docstring oben, A1).
// Der feste Mockup-v2-Standard (FALLBACK_PRIMARY/-RADIUS/-FONT) bleibt
// dagegen im Kern selbst, nicht adapterseitig - er ist das eigene
// Markendefault dieses Produkts, kein Host-Theme-Wert (siehe Rueckmeldung
// Phase 2, "Beispielshop"-Theme).
//
// ANNAHME, NICHT belegt (config.theme.accentColor/A14 "explizite Akzentfarbe
// vor Ableitung" ist nur als Stichwort ueberliefert - die genaue Spezifikation liegt nicht vor): accentColor ersetzt NUR die
// abgeleitete Farbe, Radius/Schrift kommen weiterhin aus der Stufensuche -
// zu bestaetigen, bevor ein Adapter sich darauf verlaesst.
//
// Bewusst KEINE seitenuebergreifende Erinnerung per sessionStorage ("kein
// Flackern zwischen Seiten" im Original): sie liefe vor dem ersten Klick,
// unabhaengig von einem konfigurierten consentGate, und verstiesse damit
// gegen die Designregel "vor dem ersten Klick kein Zugriff auf
// sessionStorage/localStorage". Der Anti-Flackern-Zweck entfaellt dadurch
// NICHT ersatzlos: der Adapter kann stattdessen config.theme.accentColor
// liefern (serverseitig/dauerhaft gespeichert, z. B. ein WordPress-Options-
// Wert) - das ersetzt die Stufensuche fuer die Farbe komplett, ohne jeden
// Speicherzugriff im Browser noetig zu haben.
// ---------------------------------------------------------------------------

var THEME_FALLBACK_PRIMARY = '#2f5d50';
var THEME_FALLBACK_RADIUS = '10px';
var THEME_FALLBACK_FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

function readCssCustomProperty( name ) {
	var value = window.getComputedStyle( document.documentElement ).getPropertyValue( name );
	return value ? value.trim() : '';
}

function readElementThemeStageCandidate( stage ) {
	var candidates = stage.candidates || [];
	for ( var i = 0; i < candidates.length; i++ ) {
		var el = document.querySelector( candidates[ i ].selector );
		if ( ! el ) {
			continue;
		}
		var style = window.getComputedStyle( el );
		var color = style[ candidates[ i ].colorProperty || 'backgroundColor' ];
		if ( isUsableColor( color ) ) {
			return { primaryColor: color, borderRadius: style.borderRadius, fontFamily: style.fontFamily };
		}
	}
	return null;
}

function readCssCustomPropertyThemeStageCandidate( stage ) {
	var color = null;
	( stage.colorNames || [] ).some( function ( name ) {
		var candidate = readCssCustomProperty( name );
		if ( isUsableColor( candidate ) ) {
			color = candidate;
			return true;
		}
		return false;
	} );
	if ( ! color ) {
		return null;
	}
	var font = null;
	( stage.fontNames || [] ).some( function ( name ) {
		var candidate = readCssCustomProperty( name );
		if ( candidate ) {
			font = candidate;
			return true;
		}
		return false;
	} );
	var radiusEl = null;
	( stage.radiusSelectors || [] ).some( function ( selector ) {
		radiusEl = document.querySelector( selector );
		return !! radiusEl;
	} );
	return { primaryColor: color, borderRadius: radiusEl ? window.getComputedStyle( radiusEl ).borderRadius : null, fontFamily: font };
}

function readThemeStageCandidate( stage ) {
	return stage.type === 'css-custom-property'
		? readCssCustomPropertyThemeStageCandidate( stage )
		: readElementThemeStageCandidate( stage );
}

/**
 * Reine Entscheidungsfunktion (kein DOM-Zugriff, daher fuer Node-Tests
 * exportiert): probiert stages der Reihe nach, ERSTE mit brauchbarer Farbe
 * gewinnt. Fehlende Radius-/Schriftwerte werden JE FELD unabhaengig mit dem
 * Mockup-v2-Standard aufgefuellt (Hauptfall: die CSS-Variablen-Stufe findet
 * eine Farbe, aber keine passende Schrift-Variable).
 */
function resolveThemeDesignCandidate( stages, readStageCandidate ) {
	var list = stages || [];
	for ( var i = 0; i < list.length; i++ ) {
		var candidate = readStageCandidate( list[ i ] );
		if ( candidate ) {
			return {
				primaryColor: candidate.primaryColor || THEME_FALLBACK_PRIMARY,
				borderRadius: candidate.borderRadius || THEME_FALLBACK_RADIUS,
				fontFamily: candidate.fontFamily || THEME_FALLBACK_FONT,
			};
		}
	}
	return { primaryColor: THEME_FALLBACK_PRIMARY, borderRadius: THEME_FALLBACK_RADIUS, fontFamily: THEME_FALLBACK_FONT };
}

function readPageTextColor() {
	if ( typeof document === 'undefined' || ! document.body ) {
		return null;
	}
	return parseColorToRgb( window.getComputedStyle( document.body ).color );
}

/**
 * Liest die Design-Werte vom Host-Theme/der Seite (siehe Modul-Docstring
 * oben) - theme ist resolved.theme aus init() (config.theme.stages/
 * .accentColor). onPrimaryColor/primaryTint werden IMMER aus der
 * tatsaechlich verwendeten primaryColor abgeleitet, auch im Fallback-Fall,
 * damit sie zueinander passen; textOnLight/borderOnLight GEGEN primaryTint
 * (nicht gegen reines Weiss), siehe deriveTextOnLight()/deriveBorderOnLight()
 * oben.
 */
export function resolveThemeDesignValues( theme ) {
	var config = theme || {};
	// KEIN sessionStorage-Zugriff hier (siehe Modul-Docstring, Nachtrag
	// 14.11.2026) - winner kommt ausschliesslich aus der aktuellen Seite
	// selbst (DOM-Lesen, kein Speicherzugriff) bzw. aus accentColor.
	var winner = resolveThemeDesignCandidate( config.stages, readThemeStageCandidate );

	var primaryColor = isUsableColor( config.accentColor ) ? config.accentColor : winner.primaryColor;
	var primaryRgb = parseColorToRgb( primaryColor ) || parseColorToRgb( THEME_FALLBACK_PRIMARY );
	var onPrimaryColor = deriveOnPrimaryColor( primaryRgb );
	var primaryTint = deriveLightTint( primaryRgb );
	var primaryTintRgb = parseColorToRgb( primaryTint );
	var textOnLight = deriveTextOnLight( readPageTextColor(), primaryRgb, primaryTintRgb );
	var borderOnLight = deriveBorderOnLight( primaryRgb, primaryTintRgb );

	return {
		primaryColor: primaryColor,
		borderRadius: winner.borderRadius,
		fontFamily: winner.fontFamily,
		onPrimaryColor: onPrimaryColor,
		primaryTint: primaryTint,
		textOnLight: textOnLight,
		borderOnLight: borderOnLight,
	};
}

// ---------------------------------------------------------------------------
// Markdown/HTML-Hilfsfunktionen (chat-widget.js, ehemals Zeilen 1852-1934) -
// 1:1 portiert, reine Textfunktionen ohne DOM-/Plattformzugriff.
// ---------------------------------------------------------------------------

function escapeHtml( text ) {
	return String( text )
		.replace( /&/g, '&amp;' )
		.replace( /</g, '&lt;' )
		.replace( />/g, '&gt;' )
		.replace( /"/g, '&quot;' )
		.replace( /'/g, '&#39;' );
}

// DT-276 Schritt 2: https-Adressen in Antworten (Verfolgungslinks aus der
// Bestellauskunft) werden klickbar. Arbeitet auf dem BEREITS escapten Text:
// die Adresse endet vor Leerzeichen, '<', den Entitaeten fuer
// Anfuehrungszeichen und spitze Klammern, typografischen Anfuehrungszeichen,
// Backticks und dem "](" eines Markdown-Links. Nur https - http, javascript:
// usw. bleiben reiner Text.
// Die Kern-API laesst fuer sendungen.link ohnehin nur https ohne
// HTML-Sonderzeichen durch (admin/agent.py SendungIn), das hier ist die
// zweite Linie fuer jede Adresse, die das Modell selbst schreibt.
var HTTPS_ADRESSE = /https:\/\/(?:(?!&quot;|&#39;|&lt;|&gt;|\]\()[^\s<`\u201c-\u201e\u00ab\u00bb])+/g;

// Gehoert am Ende einer Adresse zum Satz: . , ; : ! ? * sowie einfache
// typografische Anfuehrungszeichen, Gedankenstriche und Auslassungspunkte.
var SATZZEICHEN_AM_ENDE = /[.,;:!?*\u2018-\u201a\u2039\u203a\u2013\u2014\u2026]/;

// Eine schliessende Klammer gehoert nur zum Satz, wenn ihr in der Adresse die
// oeffnende fehlt: "(https://a.de/x)", aber "https://a.de/A_(B)".
function ohneSatzzeichenAmEnde( adresse ) {
	var ueberzaehlig = {
		')': adresse.split( ')' ).length - adresse.split( '(' ).length,
		']': adresse.split( ']' ).length - adresse.split( '[' ).length,
	};
	var ende = adresse.length;
	while ( ende > 0 ) {
		var zeichen = adresse.charAt( ende - 1 );
		if ( ueberzaehlig[ zeichen ] > 0 ) {
			ueberzaehlig[ zeichen ] -= 1;
		} else if ( ! SATZZEICHEN_AM_ENDE.test( zeichen ) ) {
			break;
		}
		ende -= 1;
	}
	return adresse.slice( 0, ende );
}

// DT-446: zusaetzlich muss der Browser die Adresse selbst als https lesen.
// new URL() wirft bei ungueltigen Zeichen im Host (WHATWG "forbidden host
// code point", z. B. "|", "<", Leerzeichen, auch prozentkodiert) - solche
// Adressen bleiben Text. Zugangsdaten vor dem Host ("https://bekannt.de@anderer.de") taeuschen ein
// anderes Ziel vor und werden deshalb nicht verlinkt.
function istGueltigeHttpsAdresse( adresse ) {
	try {
		var url = new URL( adresse );
		return url.protocol === 'https:' && ! url.username && ! url.password;
	} catch ( error ) {
		return false;
	}
}

function verlinkeHttpsAdressen( escapedText ) {
	return escapedText.replace( HTTPS_ADRESSE, function ( treffer ) {
		// Entmaskiert begrenzen und pruefen, sonst verliert ein "&amp;" am Ende
		// sein Semikolon. HTTPS_ADRESSE laesst nur diese eine Entitaet durch.
		var klartext = treffer.replace( /&amp;/g, '&' );
		var adresse = ohneSatzzeichenAmEnde( klartext );
		if ( ! istGueltigeHttpsAdresse( adresse ) ) {
			return treffer;
		}
		var escapedAdresse = escapeHtml( adresse );
		return (
			'<a href="' +
			escapedAdresse +
			'" target="_blank" rel="noopener noreferrer nofollow">' +
			escapedAdresse +
			'</a>' +
			escapeHtml( klartext.slice( adresse.length ) )
		);
	} );
}

function renderInlineMarkdown( escapedText ) {
	return verlinkeHttpsAdressen( escapedText.replace( /\*\*([^*]+?)\*\*/g, '<strong>$1</strong>' ) );
}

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

// ---------------------------------------------------------------------------
// Preisformatierung - ABWEICHEND vom Original (chat-widget.js formatPrice(),
// ehemals Zeilen 1761-1793, liest dort shop-eigene Formateinstellungen):
// der Kern nutzt
// stattdessen Intl.NumberFormat mit config.currency.code/.locale - ein
// sinnvoller, plattformneutraler Standard, den ein Adapter ueber
// config.adapter.formatPrice() optional ueberschreiben kann (siehe init()
// unten, wo diese Entscheidung in resolved.formatPrice eingehaengt wird).
// ---------------------------------------------------------------------------

function defaultFormatPrice( amount, currency ) {
	try {
		return new Intl.NumberFormat( currency.locale, { style: 'currency', currency: currency.code } ).format(
			amount
		);
	} catch ( error ) {
		// Ungueltiger/unbekannter locale- oder code-Wert - kein harter Fehler
		// fuer den Endkunden, einfache Notloesung statt eines Absturzes.
		return amount.toFixed( 2 ) + ' ' + currency.code;
	}
}

// ---------------------------------------------------------------------------
// Sitzungs-/Einwilligungs-Speicher (chat-widget.js, ehemals Zeilen 463-631
// und 2248-2265) - 1:1 portiert, reines localStorage/sessionStorage, kein
// Plattformbezug. ABWEICHEND vom Original: storeSession()/loadStoredSession()
// lesen/schreiben dort stillschweigend geschlossene Variablen von
// buildWidget() (messages/renderedTurns/konversationId/letzterAgent/
// panel.hidden) - hier nimmt storeSession(state) den Zustand explizit als
// Parameter entgegen (die Zustandsverwaltung liegt in createConversation(),
// siehe "Pause/Continue-Orchestrierung" weiter unten).
// ---------------------------------------------------------------------------

const CONSENT_STORAGE_KEY = 'ki_berater_consent_given';
const SESSION_STORAGE_KEY = 'ki_berater_session_state';
const INACTIVITY_RESET_MINUTES = 30;
const INACTIVITY_RESET_MS = INACTIVITY_RESET_MINUTES * 60 * 1000;

function hasStoredConsent() {
	try {
		return window.localStorage.getItem( CONSENT_STORAGE_KEY ) === 'true';
	} catch ( error ) {
		return false;
	}
}

function storeConsent() {
	try {
		window.localStorage.setItem( CONSENT_STORAGE_KEY, 'true' );
	} catch ( error ) {
		// Speichern fehlgeschlagen (z. B. Privacy-Modus/voller Storage) - kein
		// harter Fehler fuer den Endkunden, siehe chat-widget.js-Vorbild.
	}
}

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
 * state: { messages, renderedTurns, konversationId, letzterAgent, panelOpen } -
 * siehe loadStoredSession() fuer die Gegenseite. lastActivityAt wird HIER bei
 * jedem Aufruf neu gesetzt (nicht nur beim erstmaligen Anlegen), siehe
 * chat-widget.js AUFTRAG 3.
 */
function storeSession( state ) {
	try {
		window.sessionStorage.setItem(
			SESSION_STORAGE_KEY,
			JSON.stringify( {
				messages: state.messages,
				renderedTurns: state.renderedTurns,
				konversationId: state.konversationId,
				letzterAgent: state.letzterAgent,
				panelOpen: state.panelOpen,
				lastActivityAt: Date.now(),
			} )
		);
	} catch ( error ) {
		// Siehe hasStoredConsent()/storeConsent() oben - kein harter Fehler.
	}
}

// ---------------------------------------------------------------------------
// DOM-Rendering: Produktkarten, Feedback-Prompt, Begruessung, Typing-
// Indikator, Uebergabe-Bestaetigung (chat-widget.js, ehemals Zeilen 2302-
// 3004 und 3165-3289, Teil von buildWidget()) - KEIN eigener Plattformbezug,
// aber ECHTE DOM-Funktionen (document.createElement() usw.), deshalb als
// Factory statt als Modul-weite Funktion: createRenderers() nimmt die
// DOM-Einbettung (messagesEl) UND ihre Abhaengigkeiten als injizierte
// Parameter entgegen, statt sie selbst zu implementieren:
// - adapter.addToCart()/adapter.sendHandover() (D3-D7, Punkt 5) - beide laut
//   Adapter-Schnittstelle OPTIONAL, deshalb hier mit einem Fallback-Verhalten
//   abgesichert (Button entfaellt/Versand gilt als fehlgeschlagen), statt
//   anzunehmen, dass sie immer existieren (anders als chat-widget.js, wo die
//   entsprechenden Mechanismen der dort fest verdrahteten Plattform auf
//   jedem Shop vorhanden sind).
// - sendAgentFeedback()/sendAgentFeedbackKontext()/fetchGreeting() (SSE-/
//   Kern-API-Pfad, Punkt 4) - noch NICHT implementiert, deshalb hier als
//   optionale Parameter: fehlen sie, unterbleibt der jeweilige Netzwerk-
//   Aufruf (kein Absturz), der eigentliche Verdrahtungspunkt folgt mit
//   Punkt 4.
//
// ANNAHME zu adapter.sendHandover() (noch nicht in der Konzept-Dokumentation
// mit exakter Rueckgabeform belegt, siehe chat-widget.js sendUebergabe()
// ehemals Zeilen 1232-1265 als Vorbild): liefert ein Promise, das NIE ablehnt,
// sondern immer { versendet: boolean, hinweis?: string, kontaktadresse?:
// string } - wie sendUebergabe() im Original. Falls das bei der Abstimmung
// mit der Kern-API anders entschieden wird, muss renderUebergabeBestaetigung()
// unten entsprechend angepasst werden.
//
// NEUES Konfigurationsfeld config.isLoggedIn (siehe deps.isLoggedIn unten) -
// im Original chat-widget.js Zeile 331 ein eigenes config.isLoggedIn (von
// WordPress is_user_logged_in()), in der bisherigen Umsetzungskonzept-
// Adapter-/Konfigurationsschnittstelle ABER NICHT aufgefuehrt - hier
// mechanisch mit demselben Namen/derselben Bedeutung uebernommen.
// ---------------------------------------------------------------------------

/**
 * DT-485: Adresse eines Partnerlinks - nur https, alles andere (auch
 * "javascript:" oder eine kaputte Adresse) gilt als nicht vorhanden.
 */
function httpsAdresse( wert ) {
	try {
		return new URL( wert ).protocol === 'https:' ? wert : null;
	} catch ( error ) {
		return null;
	}
}

export function createRenderers( deps ) {
	const messagesEl = deps.messagesEl;
	const str = deps.str;
	const formatPrice = deps.formatPrice;
	const buildWishesChipTexte = deps.buildWishesChipTexte;
	const adapter = deps.adapter || {};
	const privacyUrl = deps.privacyUrl || '';
	const isLoggedIn = !! deps.isLoggedIn;
	const sendAgentFeedback = deps.sendAgentFeedback;
	const sendAgentFeedbackKontext = deps.sendAgentFeedbackKontext;

	function scrollMessagesToEnd() {
		messagesEl.scrollTop = messagesEl.scrollHeight;
	}

	function renderMessageElement( rolle, text ) {
		var isBot = rolle !== 'kunde';
		var el = document.createElement( isBot ? 'div' : 'p' );
		el.className = isBot ? 'kb-message kb-message-bot' : 'kb-message kb-message-user';
		if ( isBot ) {
			el.innerHTML = markdownToHtml( text );
		} else {
			var srPrefix = document.createElement( 'span' );
			srPrefix.className = 'kb-sr-only';
			srPrefix.textContent = str.youPrefix;

			var bubble = document.createElement( 'span' );
			bubble.className = 'kb-message-user-bubble';
			bubble.textContent = text;

			el.appendChild( srPrefix );
			el.appendChild( bubble );
		}
		messagesEl.appendChild( el );
		return el;
	}

	function renderWishesBox( wuensche ) {
		var texte = buildWishesChipTexte( wuensche );
		if ( ! texte.length ) {
			return false;
		}
		var box = document.createElement( 'div' );
		box.className = 'kb-wishes';
		var label = document.createElement( 'span' );
		label.className = 'kb-wishes-label';
		label.textContent = str.wishesBoxLabel;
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

	function setButtonLoading( button, isLoadingNow, loadingText ) {
		if ( isLoadingNow ) {
			if ( button.dataset.originalText === undefined ) {
				button.dataset.originalText = button.textContent;
			}
			button.textContent = loadingText || button.dataset.originalText;
			button.disabled = true;
		} else if ( button.dataset.originalText !== undefined ) {
			button.textContent = button.dataset.originalText;
		}
	}

	function handleAddToCart( vaterproduktId, variationId, button ) {
		if ( ! vaterproduktId ) {
			button.textContent = str.pleaseReloadPage;
			button.disabled = true;
			return;
		}

		setButtonLoading( button, true, str.addingToCart );

		adapter
			.addToCart( vaterproduktId, variationId )
			.then( function () {
				button.textContent = str.addedToCart;
				button.disabled = true;
				// A18 (Umsetzungskonzept Widget-SDK): Ereignis
				// nach erfolgreichem Warenkorb-Hinzufuegen, damit die Host-Seite
				// reagieren kann (z. B. eigenes Mini-Warenkorb-Icon aktualisieren) -
				// NEU verdrahtet (14.11.2026, war vorher uebersehen). Auf window,
				// nicht im Shadow-Tree - die Host-Seite hoert dort, nicht im
				// Shadow-DOM des Widgets.
				if ( typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' ) {
					window.dispatchEvent(
						new window.CustomEvent( 'dtpm:cart-added', { detail: { productId: vaterproduktId, variationId: variationId } } )
					);
				}
			} )
			.catch( function () {
				setButtonLoading( button, false );
				button.disabled = false;
				button.textContent = str.addToCartErrorRetry;
			} );
	}

	// DT-485: Partnerprodukte (product.produkttyp === 'extern') werden nicht
	// in diesem Shop verkauft. Ohne eindeutige Einwilligung gilt "nein", dann
	// fuehrt der Knopf zur Adresse ohne Tracking.
	const partnerHinweisEl = deps.partnerHinweisEl || null;
	const partnerAktualisierungen = [];

	function hatPartnerEinwilligung() {
		try {
			return typeof adapter.hatPartnerEinwilligung === 'function' && adapter.hatPartnerEinwilligung() === true;
		} catch ( error ) {
			return false;
		}
	}

	function partnerHinweisText() {
		return hatPartnerEinwilligung() ? str.partnerHinweisMitProvision : str.partnerHinweisOhneProvision;
	}

	function aktualisierePartner() {
		if ( ! partnerAktualisierungen.length ) {
			return;
		}
		if ( partnerHinweisEl ) {
			partnerHinweisEl.textContent = partnerHinweisText();
			partnerHinweisEl.hidden = ! partnerHinweisEl.textContent;
		}
		partnerAktualisierungen.forEach( function ( aktualisieren ) {
			aktualisieren();
		} );
	}

	if ( typeof adapter.beiPartnerEinwilligungAenderung === 'function' ) {
		adapter.beiPartnerEinwilligungAenderung( aktualisierePartner );
	}

	function createPartnerLink( product ) {
		var link = document.createElement( 'a' );
		link.className = 'kb-add-to-cart kb-product-details-link kb-partner-link';
		link.textContent = str.partnerKnopf;
		link.target = '_blank';
		// Bewusst ohne noreferrer, der Partner muss die Herkunft sehen.
		link.rel = 'sponsored nofollow noopener';

		// Kein Knopf ohne Adresse und nie ohne sichtbare Kennzeichnung.
		function aktualisieren() {
			var adresse = httpsAdresse( hatPartnerEinwilligung() ? product.ziel_url : product.ziel_url_direkt );
			link.hidden = ! ( adresse && str.partnerKnopf && partnerHinweisEl && partnerHinweisText() );
			if ( link.hidden ) {
				link.removeAttribute( 'href' );
			} else {
				link.href = adresse;
			}
		}
		partnerAktualisierungen.push( aktualisieren );

		// Vor jedem Oeffnen neu pruefen. pointerdown deckt auch die mittlere
		// Maustaste und das Kontextmenue ab, click die Tastatur.
		link.addEventListener( 'pointerdown', aktualisierePartner );
		link.addEventListener( 'click', function ( event ) {
			aktualisierePartner();
			if ( link.hidden ) {
				event.preventDefault();
			}
		} );
		return link;
	}

	function renderProductCard( product ) {
		var istExtern = product.produkttyp === 'extern';
		// DT-552: Ohne Shopdaten ist unklar, welche Variante gemeint ist und ob
		// es das Produkt noch gibt - dann nur die Empfehlung zeigen, ohne Link,
		// Lagerangabe und Warenkorb-Knopf.
		var ohneShopdaten = !! product.ohne_shopdaten;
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

		var name = document.createElement( istExtern || ohneShopdaten ? 'span' : 'a' );
		name.className = 'kb-product-name';
		name.textContent = product.name;
		if ( ! istExtern && ! ohneShopdaten ) {
			name.href = product.product_permalink || '#';
			name.target = '_blank';
			name.rel = 'noopener noreferrer';
		}

		var price = document.createElement( 'p' );
		price.className = 'kb-product-price';
		price.textContent = formatPrice( product.preis );

		var availability = document.createElement( 'p' );
		availability.className = 'kb-product-availability';
		availability.textContent = str.inStock;

		var reasoning = document.createElement( 'p' );
		reasoning.className = 'kb-product-reasoning';
		reasoning.textContent = product.kurzbegruendung;

		info.appendChild( name );
		info.appendChild( price );
		if ( ! istExtern && ! ohneShopdaten ) {
			// Ob der Partner liefern kann, weiss dieser Shop nicht.
			info.appendChild( availability );
		}
		info.appendChild( reasoning );
		main.appendChild( info );

		if ( ohneShopdaten ) {
			card.appendChild( main );
			messagesEl.appendChild( card );
			scrollMessagesToEnd();
			return;
		}

		if ( istExtern ) {
			card.appendChild( main );
			card.appendChild( createPartnerLink( product ) );
			messagesEl.appendChild( card );
			aktualisierePartner();
			scrollMessagesToEnd();
			return;
		}

		if ( product.ist_variabler_vaterartikel ) {
			var detailsLink = document.createElement( 'a' );
			detailsLink.className = 'kb-add-to-cart kb-product-details-link';
			detailsLink.textContent = str.viewProductDetails;
			detailsLink.href = product.product_permalink || '#';
			detailsLink.target = '_blank';
			detailsLink.rel = 'noopener noreferrer';

			card.appendChild( main );
			card.appendChild( detailsLink );
			messagesEl.appendChild( card );
			scrollMessagesToEnd();
			return;
		}

		card.appendChild( main );
		// A3 (Adapter-Schnittstelle): adapter.addToCart() ist optional - ohne
		// Adapter-Unterstuetzung blendet sich der Button komplett aus, statt
		// beim Klick unvermeidlich zu scheitern (siehe Modul-Docstring oben).
		if ( typeof adapter.addToCart === 'function' ) {
			var addButton = document.createElement( 'button' );
			addButton.type = 'button';
			addButton.className = 'kb-add-to-cart';
			addButton.textContent = str.addToCartButton;
			addButton.addEventListener( 'click', function () {
				handleAddToCart( product.vaterprodukt_id, product.ist_variation ? product.variation_id : null, addButton );
			} );
			card.appendChild( addButton );
		}
		messagesEl.appendChild( card );
		scrollMessagesToEnd();
	}

	function renderFeedbackPrompt( subcategoryIds, kundenanfrage, gezeigteProdukte ) {
		var wrapper = document.createElement( 'div' );
		wrapper.className = 'kb-feedback';

		var thumbsUp = document.createElement( 'button' );
		thumbsUp.type = 'button';
		thumbsUp.className = 'kb-feedback-button';
		thumbsUp.setAttribute( 'aria-label', str.thumbsUpLabel );
		thumbsUp.textContent = '👍';

		var thumbsDown = document.createElement( 'button' );
		thumbsDown.type = 'button';
		thumbsDown.className = 'kb-feedback-button';
		thumbsDown.setAttribute( 'aria-label', str.thumbsDownLabel );
		thumbsDown.textContent = '👎';

		function handleFeedbackClick( hilfreich ) {
			wrapper.innerHTML = '';
			var thanks = document.createElement( 'p' );
			thanks.className = 'kb-feedback-thanks';
			thanks.textContent = str.feedbackThanks;
			wrapper.appendChild( thanks );

			if ( typeof sendAgentFeedback === 'function' ) {
				sendAgentFeedback( subcategoryIds, hilfreich ).catch( function () {
					// Nicht fatal, siehe chat-widget.js-Vorbild.
				} );
			}

			if ( ! hilfreich && typeof sendAgentFeedbackKontext === 'function' ) {
				sendAgentFeedbackKontext( subcategoryIds, kundenanfrage, gezeigteProdukte ).catch( function () {
					// Nicht fatal, gleiches Prinzip.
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

	function appendTypingIndicator() {
		var el = document.createElement( 'p' );
		el.className = 'kb-message kb-message-bot kb-typing';
		el.setAttribute( 'role', 'status' );
		el.setAttribute( 'aria-label', str.answerLoadingLabel );
		el.innerHTML =
			'<svg class="kb-spinner" viewBox="0 0 24 24" aria-hidden="true">' +
				'<circle class="kb-spinner-track" cx="12" cy="12" r="10" fill="none" stroke-width="3"></circle>' +
				'<circle class="kb-spinner-arc" cx="12" cy="12" r="10" fill="none" stroke-width="3" stroke-linecap="round" pathLength="100"></circle>' +
			'</svg>';

		var statusText = document.createElement( 'span' );
		statusText.className = 'kb-typing-status';
		el.appendChild( statusText );

		messagesEl.appendChild( el );
		scrollMessagesToEnd();
		return el;
	}

	function updateTypingStatus( typingEl, message ) {
		var statusText = typingEl.querySelector( '.kb-typing-status' );
		if ( statusText ) {
			statusText.textContent = message;
		}
	}

	function finalizeTypingIndicator( typingEl ) {
		typingEl.classList.remove( 'kb-typing' );
		typingEl.remove();
	}

	function appendGreetingLoadingIndicator() {
		var el = document.createElement( 'div' );
		el.className = 'kb-greeting-loading';
		el.setAttribute( 'role', 'status' );
		el.setAttribute( 'aria-label', str.greetingLoadingLabel );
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
	 * onSuggestionClick(vorschlagText) - im Original direkt handleSendMessage()
	 * (Punkt 4, noch nicht portiert) - hier als injizierter Callback, siehe
	 * Modul-Docstring oben.
	 */
	function renderGreetingSuggestions( vorschlaege, onSuggestionClick ) {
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
			suggestionButton.title = vorschlag;
			suggestionButton.addEventListener( 'click', function () {
				suggestionsWrapper.remove();
				if ( typeof onSuggestionClick === 'function' ) {
					onSuggestionClick( vorschlag );
				}
			} );
			suggestionsWrapper.appendChild( suggestionButton );
		} );

		messagesEl.appendChild( suggestionsWrapper );
		scrollMessagesToEnd();
	}

	/**
	 * Gegenstueck zu chat-widget.js renderUebergabeBestaetigung() (ehemals
	 * Zeilen 3165-3289) - liefert ein Promise, das NIE ablehnt ("Nein, doch
	 * nicht" loest sofort mit einem abgelehnten Ergebnis auf, ein
	 * fehlgeschlagener Versand haelt das Promise offen, siehe dort). Nutzt
	 * adapter.sendHandover() direkt (D3-D7) statt eines injizierten
	 * Parameters, da dies - anders als sendAgentFeedback()/fetchGreeting() -
	 * bereits Teil der dokumentierten Adapter-Schnittstelle ist.
	 *
	 * NEU (14.11.2026, beim Bau des WordPress-Adapters entdeckt - echte
	 * Luecke, nicht geraten): konversationId als zweiter Parameter. Das
	 * Original sendUebergabe() (chat-widget.js ehemals Zeile 1232) las
	 * konversationId aus einer eigenen, geschlossenen Variable der
	 * buildWidget()-Closure - createRenderers() hat dort aber BEWUSST keinen
	 * Zugriff auf den von createConversation() verwalteten Zustand (siehe
	 * Modul-Docstring dort, "kennt bewusst keine Eingabeelemente/keinen
	 * Konversationszustand"). Der WordPress-Adapter (D6,
	 * ki_berater_ajax_send_uebergabe()) braucht konversation_id ZWINGEND
	 * (Sicherheitspruefung: beweist bei der Kern-API, dass eine echte
	 * Pause stattfand, verhindert einen offenen Relay) - ohne diesen
	 * Parameter koennte ein echter Adapter sendHandover() gar nicht korrekt
	 * implementieren. Deshalb hier nachgezogen, Aufruferstelle in
	 * createConversation() (continueAgentLoopForUebergabe()) entsprechend
	 * erweitert.
	 */
	function renderUebergabeBestaetigung( zusammenfassung, konversationId, optionen ) {
		// DT-276 Schritt 3: dasselbe Formular fuer anliegen_melden.
		// optionen.intro ersetzt den Einleitungstext, optionen.send(text) den
		// Versand ueber adapter.sendHandover(). Ein Anliegen gibt es nur fuer
		// eingeloggte Kunden (die Kern-API bietet das Werkzeug nur dann an),
		// deshalb ohne Kontaktfelder.
		var anliegenModus = !! ( optionen && typeof optionen.send === 'function' );
		var mitKontaktfeldern = ! isLoggedIn && ! anliegenModus;
		return new Promise( function ( resolve ) {
			var wrapper = document.createElement( 'div' );
			wrapper.className = 'kb-uebergabe';

			var introP = document.createElement( 'p' );
			introP.className = 'kb-uebergabe-intro';
			introP.textContent = ( optionen && optionen.intro ) || str.uebergabeSummaryIntro;
			wrapper.appendChild( introP );

			var textarea = document.createElement( 'textarea' );
			textarea.className = 'kb-uebergabe-summary';
			textarea.value = zusammenfassung || '';
			wrapper.appendChild( textarea );

			var purposeP = document.createElement( 'p' );
			purposeP.className = 'kb-uebergabe-purpose';
			purposeP.textContent = str.uebergabePurposeNote + ' ';
			if ( privacyUrl ) {
				var privacyLink = document.createElement( 'a' );
				privacyLink.href = privacyUrl;
				privacyLink.target = '_blank';
				privacyLink.rel = 'noopener noreferrer';
				privacyLink.textContent = str.privacyPolicyLinkText;
				purposeP.appendChild( privacyLink );
			}
			wrapper.appendChild( purposeP );

			var emailInput = null;
			var phoneInput = null;
			if ( mitKontaktfeldern ) {
				var contactHeading = document.createElement( 'p' );
				contactHeading.className = 'kb-uebergabe-contact-heading';
				contactHeading.textContent = str.uebergabeContactHeading;
				wrapper.appendChild( contactHeading );

				emailInput = document.createElement( 'input' );
				emailInput.type = 'email';
				emailInput.placeholder = str.uebergabeEmailLabel;
				emailInput.className = 'kb-uebergabe-email';
				wrapper.appendChild( emailInput );

				phoneInput = document.createElement( 'input' );
				phoneInput.type = 'tel';
				phoneInput.placeholder = str.uebergabePhoneLabel;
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
			sendButton.textContent = str.uebergabeSendButton;

			var cancelButton = document.createElement( 'button' );
			cancelButton.type = 'button';
			cancelButton.className = 'kb-uebergabe-cancel-button';
			cancelButton.textContent = str.uebergabeCancelButton;

			function lockButtons( loading ) {
				sendButton.disabled = loading;
				cancelButton.disabled = loading;
			}

			cancelButton.addEventListener( 'click', function () {
				lockButtons( true );
				wrapper.innerHTML = '';
				var declinedP = document.createElement( 'p' );
				declinedP.className = 'kb-uebergabe-declined';
				declinedP.textContent = str.uebergabeCancelButton;
				wrapper.appendChild( declinedP );
				resolve( { versendet: false, hinweis: str.uebergabeDeclinedHint } );
			} );

			sendButton.addEventListener( 'click', function () {
				errorP.style.display = 'none';
				var kontaktadresse = null;
				var telefon = '';
				if ( mitKontaktfeldern ) {
					kontaktadresse = ( emailInput.value || '' ).trim();
					telefon = ( phoneInput.value || '' ).trim();
					if ( ! kontaktadresse || kontaktadresse.indexOf( '@' ) === -1 ) {
						errorP.textContent = str.uebergabeInvalidEmailError;
						errorP.style.display = 'block';
						return;
					}
				}

				lockButtons( true );
				var sendHandover =
					typeof adapter.sendHandover === 'function'
						? adapter.sendHandover
						: function () {
								return Promise.resolve( { versendet: false, hinweis: str.genericErrorRetry } );
						  };
				var versand = anliegenModus
					? optionen.send( textarea.value )
					: sendHandover( textarea.value, kontaktadresse, telefon, konversationId );
				versand.then( function ( ergebnis ) {
					if ( ! ergebnis.versendet ) {
						lockButtons( false );
						errorP.textContent = ergebnis.hinweis || str.uebergabeFailurePrefix;
						errorP.style.display = 'block';
						return;
					}
					wrapper.innerHTML = '';
					var resultP = document.createElement( 'p' );
					resultP.className = 'kb-uebergabe-success';
					resultP.textContent = str.uebergabeSuccessPrefix + ergebnis.kontaktadresse + '.';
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

	return {
		scrollMessagesToEnd,
		renderMessageElement,
		renderWishesBox,
		setButtonLoading,
		handleAddToCart,
		renderProductCard,
		renderFeedbackPrompt,
		appendTypingIndicator,
		updateTypingStatus,
		finalizeTypingIndicator,
		appendGreetingLoadingIndicator,
		renderGreetingSuggestions,
		renderUebergabeBestaetigung,
	};
}

// ---------------------------------------------------------------------------
// SSE-/Kern-API-Aufrufpfad (chat-widget.js, ehemals Zeilen 651-1091) - 1:1
// portiert bis auf die Session-Beschaffung selbst: ensureStorefrontToken()
// (D3 aus dem Befund) rief dort einen eigenen WP-AJAX-Endpunkt auf, um NUR
// ein Token zu holen (apiUrl/tenantId kamen separat aus der statischen
// Konfiguration). Laut Adapter-Schnittstelle liefert adapter.getSession()
// jetzt alle drei zusammen ({token, apiUrl, tenantId, settings?}) - die
// Retry-bei-401-Logik bleibt erhalten, ruft bei einem 401 aber
// adapter.getSession() ERNEUT auf (siehe fetchKernApi() unten).
//
// ANNAHME (noch nicht in der Konzept-Dokumentation belegt): adapter.getSession()
// nimmt dafuer optional ein Options-Objekt { forceRefresh: true } entgegen,
// analog zum ehemaligen ensureStorefrontToken(forceRefresh)-Parameter - ein
// Adapter, der das ignoriert, bekommt einfach denselben (dann ggf. noch
// ungueltigen) Wert zurueck, kein Absturz, aber auch keine echte Erneuerung.
// Muss bei der naechsten Abstimmung mit der Kern-API-Seite bestaetigt oder
// korrigiert werden.
//
// ANNAHME (ebenfalls noch nicht belegt): seiten_sprache (an JEDEN Konversations-
// Endpunkt mitgeschickt, server-seitiger Sprachfallback fuer die erste
// Antwort) hat in der bisherigen Adapter-/Konfigurationsschnittstelle KEIN
// eigenes Feld (nur `locale`, das dort die WIDGET-UI-Sprache meint, siehe
// chat-widget.js config.seitenSprache vs. config.locale - zwei getrennte
// Felder im Original). Hier ersatzweise mit resolved.locale gleichgesetzt,
// siehe createConversation() unten, bis die Schnittstelle das klaert.
// ---------------------------------------------------------------------------

/**
 * Siehe chat-widget.js readSseStream() (ehemals Zeilen 651-680) - 1:1
 * portiert, reine Streams-API, kein Plattformbezug.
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
			buffer = parts.pop();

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

/**
 * Siehe chat-widget.js collectSubcategoryIdsFromMessages() (ehemals Zeilen
 * 1104-1127) - 1:1 portiert.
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
 * Siehe chat-widget.js buildLiveProduktdaten() (ehemals Zeilen 1274-1284) -
 * 1:1 portiert.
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
 * A7 (Umsetzungskonzept Widget-SDK): "429 mit Retry-After wird angezeigt,
 * keine Wiederholungsschleife" - Retry-After kommt laut HTTP-Spezifikation
 * entweder als Sekundenzahl oder als HTTP-Datum. Liefert null, wenn der
 * Header fehlt oder sich nicht auswerten laesst (dann zeigt der Aufrufer
 * str.rateLimitedGeneric statt einer konkreten Wartezeit).
 */
function parseRetryAfterSeconds( headerValue ) {
	if ( ! headerValue ) {
		return null;
	}
	var seconds = Number( headerValue );
	if ( ! isNaN( seconds ) ) {
		return Math.max( 0, Math.round( seconds ) );
	}
	var dateMs = Date.parse( headerValue );
	if ( ! isNaN( dateMs ) ) {
		return Math.max( 0, Math.round( ( dateMs - Date.now() ) / 1000 ) );
	}
	return null;
}

function createRateLimitError( retryAfterSeconds ) {
	var error = new Error( 'Kern-API: 429 (Rate-Limit).' );
	error.isRateLimit = true;
	error.retryAfterSeconds = retryAfterSeconds;
	return error;
}

// Pfad fuer den Gespraechszug. Standard
// ist der gemeinsame Einstieg /chat/turn (Beratung UND Service). Ein Adapter
// ohne Service-Funktionen (Bestellung, Uebergabe) kann /agent/turn waehlen -
// dort kommen nur Beratungs-Pausen, die der Kern immer bedienen kann. Nur
// diese zwei Werte sind erlaubt (Allow-Liste), jeder andere faellt auf den
// Standard zurueck, damit kein beliebiger Pfad konfiguriert werden kann.
//
// Zwei Listen mit unterschiedlichem Zweck (Pruefbericht v1.7.0 F04/F05/F06/F09):
//
// 1. CHAT_PATHS_ERLAUBT - die EINZIGEN Pfade, die ein Adapter per
//    config.chatPath als Einstiegspunkt eines Gespraechszugs waehlen darf.
//    Service-Agent-Pfade stehen hier bewusst nicht, aus zwei Gruenden:
//    (a) einen ersten Service-Zug gibt es als eigenen Endpunkt gar nicht -
//    die Kern-API waehlt Beratung oder Service selbst hinter /chat/turn
//    (Router, core/tracking/router.py), inklusive Guthaben- und
//    Zugangspruefung; (b) /service-agent/continue-with-* setzen eine bereits
//    vom Router gestartete Service-Pause fort und waeren als Einstieg ohne
//    diese Pause sinnlos. Ein Adapter soll den Router nicht umgehen koennen.
// 2. KERN_API_PFADE - ALLE Pfade, die dieser Client ueberhaupt aufrufen darf,
//    einschliesslich der Service-Agent-Fortsetzungen. fetchKernApi() prueft
//    JEDEN Aufruf dagegen, bevor etwas an session.apiUrl gehaengt wird.
const CHAT_PATH_DEFAULT = '/chat/turn';
const CHAT_PATHS_ERLAUBT = Object.freeze( [ '/chat/turn', '/agent/turn' ] );

// Herkunft der Pfade (Pruefbericht v1.7.0 F07): jeder buildRequest() in
// createKernApiClient() liefert einen festen Text aus dieser Liste - einzige
// Ausnahme ist chatPath, der vorher durch resolveChatPath() auf
// CHAT_PATHS_ERLAUBT begrenzt wird. Keine Kundeneingabe und keine Antwort
// der Kern-API fliesst in einen Pfad. Die Pruefung in fetchKernApi() faengt
// trotzdem jede kuenftige Abweichung ab (Verteidigung in der Tiefe).
const KERN_API_PFADE = Object.freeze( [
	'/chat/turn',
	'/agent/turn',
	'/agent/continue-with-live-data',
	'/agent/continue-with-order-data',
	'/service-agent/continue-with-order-data',
	'/agent/continue-with-bestellhistorie',
	'/service-agent/continue-with-bestellhistorie',
	'/agent/continue-with-uebergabe',
	'/service-agent/continue-with-uebergabe',
	'/service-agent/continue-with-anliegen',
	'/agent/feedback',
	'/agent/feedback/kontext',
	'/tenants/me',
	'/agent/greeting',
] );

// Pruefbericht v1.7.0 F08/F09: einziger erlaubter Query-String ist
// tenant_id, und NUR fuer die beiden GET-Pfade, die ihn tatsaechlich
// brauchen.
//
// Format der tenant_id (Pruefbericht v1.7.0 F08/F11, vierter Lauf):
// tenants.id ist in der Kern-API eine UUID (db/schema.sql). Erlaubt sind
// deshalb nur Buchstaben, Ziffern und Bindestrich, 1 bis 64 Zeichen - eine
// UUID (36 Zeichen) passt immer, Prozent-Kodierungen, '&', '=', '/', '?',
// '#' oder ueberlange Werte nie. Buchstaben jenseits a-f bleiben erlaubt,
// weil Testdaten Kennungen wie 'tenant-1' verwenden; die Kern-API prueft
// die Kennung ohnehin selbst gegen das Storefront-Token.
const PFADE_MIT_TENANT_ID_QUERY = Object.freeze( [ '/tenants/me', '/agent/greeting' ] );
const ERLAUBTER_QUERY_STRING = /^tenant_id=[A-Za-z0-9-]{1,64}$/;

export function resolveChatPath( value ) {
	// Pruefbericht v1.7.0 F06: null/undefined (kein chatPath konfiguriert)
	// ausdruecklich als Standard behandelt, jeder Nicht-String ebenso.
	if ( value === null || value === undefined || typeof value !== 'string' ) {
		return CHAT_PATH_DEFAULT;
	}
	return CHAT_PATHS_ERLAUBT.indexOf( value ) !== -1 ? value : CHAT_PATH_DEFAULT;
}

export function istErlaubterKernApiPfad( path ) {
	if ( typeof path !== 'string' ) {
		return false;
	}
	var fragezeichen = path.indexOf( '?' );
	var reinerPfad = fragezeichen === -1 ? path : path.slice( 0, fragezeichen );
	if ( KERN_API_PFADE.indexOf( reinerPfad ) === -1 ) {
		return false;
	}
	if ( fragezeichen === -1 ) {
		return true;
	}
	return PFADE_MIT_TENANT_ID_QUERY.indexOf( reinerPfad ) !== -1 && ERLAUBTER_QUERY_STRING.test( path.slice( fragezeichen + 1 ) );
}

/**
 * deps: { adapter, str, chatPath? }. Buendelt fetchKernApi()/streamAgentEndpoint() (chat-
 * widget.js ehemals Zeilen 753-802) und jeden einzelnen Kern-API-Aufruf
 * (ehemals Zeilen 822-1091) - siehe Modul-Docstring oben fuer die
 * Abweichungen bei der Session-Beschaffung. Die acht fast identischen
 * call*ContinueWith*()-Varianten (Original: separate, fast wortgleiche
 * Funktionen) teilen sich hier buildContinuePayload()/streamAgentEndpoint(),
 * um das Risiko eines Kopierfehlers zwischen ihnen zu verringern - neue
 * Buendelung, keine Vorgabe aus chat-widget.js selbst.
 */
export function createKernApiClient( deps ) {
	const adapter = deps.adapter;
	const str = deps.str;
	const chatPath = resolveChatPath( deps.chatPath );

	function fetchKernApi( buildRequest, method ) {
		function performFetch( session ) {
			var request = buildRequest( session );
			if ( ! istErlaubterKernApiPfad( request.path ) ) {
				throw new Error( 'Kern-API: Pfad nicht erlaubt.' );
			}
			var headers = { 'X-Storefront-Token': session.token };
			var init = { method: method || 'GET', headers: headers };
			if ( request.body !== undefined ) {
				headers[ 'Content-Type' ] = 'application/json';
				init.body = JSON.stringify( request.body );
			}
			return fetch( session.apiUrl + request.path, init );
		}

		function rejectIfRateLimited( response ) {
			if ( response.status === 429 ) {
				throw createRateLimitError( parseRetryAfterSeconds( response.headers.get( 'Retry-After' ) ) );
			}
			return response;
		}

		return adapter.getSession().then( performFetch ).then( function ( response ) {
			if ( response.status !== 401 ) {
				return rejectIfRateLimited( response );
			}
			return adapter.getSession( { forceRefresh: true } ).then( performFetch ).then( rejectIfRateLimited );
		} );
	}

	function streamAgentEndpoint( buildRequest, onEvent ) {
		return fetchKernApi( buildRequest, 'POST' ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( str.agentRequestFailed + response.status + ').' );
			}

			var finalResultData = null;
			return readSseStream( response, function ( event ) {
				onEvent( event );
				if ( event.event === 'fertig' || event.event === 'pause' ) {
					finalResultData = event.data;
				}
			} ).then( function () {
				if ( ! finalResultData ) {
					throw new Error( str.streamEndedWithoutFinish );
				}
				return finalResultData;
			} );
		} );
	}

	function buildContinuePayload( session, context, extra ) {
		var payload = {
			tenant_id: session.tenantId,
			messages: context.messages,
			seiten_sprache: context.seitenSprache,
			konversation_id: context.konversationId,
		};
		// DT-276 Schritt 3: nur mitschicken, wenn es etwas zu melden gibt -
		// sonst bleibt jede Anfrage byte-gleich zum bisherigen Stand.
		if ( Array.isArray( context.faehigkeiten ) && context.faehigkeiten.length ) {
			payload.faehigkeiten = context.faehigkeiten;
		}
		Object.keys( extra ).forEach( function ( key ) {
			payload[ key ] = extra[ key ];
		} );
		return payload;
	}

	function callAgentTurn( context, onEvent ) {
		return streamAgentEndpoint( function ( session ) {
			return {
				path: chatPath,
				body: buildContinuePayload( session, context, {
					letzter_agent: context.letzterAgent,
					produktseiten_external_category_ids: context.productPageCategoryIds,
				} ),
			};
		}, onEvent );
	}

	function callAgentContinueWithLiveData( context, liveProduktdaten, onEvent ) {
		return streamAgentEndpoint( function ( session ) {
			return {
				path: '/agent/continue-with-live-data',
				body: buildContinuePayload( session, context, {
					live_produktdaten: liveProduktdaten,
					produktseiten_external_category_ids: context.productPageCategoryIds,
				} ),
			};
		}, onEvent );
	}

	function callAgentContinueWithOrderData( context, bestellung, fehlermeldung, onEvent ) {
		return streamAgentEndpoint( function ( session ) {
			return {
				path: '/agent/continue-with-order-data',
				body: buildContinuePayload( session, context, {
					bestellung: bestellung,
					fehlermeldung: fehlermeldung,
					produktseiten_external_category_ids: context.productPageCategoryIds,
				} ),
			};
		}, onEvent );
	}

	function callServiceAgentContinueWithOrderData( context, bestellung, fehlermeldung, onEvent ) {
		return streamAgentEndpoint( function ( session ) {
			return {
				path: '/service-agent/continue-with-order-data',
				body: buildContinuePayload( session, context, {
					bestellung: bestellung,
					fehlermeldung: fehlermeldung,
				} ),
			};
		}, onEvent );
	}

	function callAgentContinueWithBestellhistorie( context, bestellungen, fehlermeldung, onEvent ) {
		return streamAgentEndpoint( function ( session ) {
			return {
				path: '/agent/continue-with-bestellhistorie',
				body: buildContinuePayload( session, context, {
					bestellungen: bestellungen,
					fehlermeldung: fehlermeldung,
					produktseiten_external_category_ids: context.productPageCategoryIds,
				} ),
			};
		}, onEvent );
	}

	function callServiceAgentContinueWithBestellhistorie( context, bestellungen, fehlermeldung, onEvent ) {
		return streamAgentEndpoint( function ( session ) {
			return {
				path: '/service-agent/continue-with-bestellhistorie',
				body: buildContinuePayload( session, context, {
					bestellungen: bestellungen,
					fehlermeldung: fehlermeldung,
				} ),
			};
		}, onEvent );
	}

	function callAgentContinueWithUebergabe( context, ergebnis, onEvent ) {
		return streamAgentEndpoint( function ( session ) {
			return {
				path: '/agent/continue-with-uebergabe',
				body: buildContinuePayload( session, context, {
					ergebnis: ergebnis,
					produktseiten_external_category_ids: context.productPageCategoryIds,
				} ),
			};
		}, onEvent );
	}

	function callServiceAgentContinueWithUebergabe( context, ergebnis, onEvent ) {
		return streamAgentEndpoint( function ( session ) {
			return {
				path: '/service-agent/continue-with-uebergabe',
				body: buildContinuePayload( session, context, {
					ergebnis: ergebnis,
				} ),
			};
		}, onEvent );
	}

	function callServiceAgentContinueWithAnliegen( context, ergebnis, onEvent ) {
		return streamAgentEndpoint( function ( session ) {
			return {
				path: '/service-agent/continue-with-anliegen',
				body: buildContinuePayload( session, context, {
					ergebnis: ergebnis,
				} ),
			};
		}, onEvent );
	}

	function sendAgentFeedback( subcategoryIds, hilfreich ) {
		return fetchKernApi( function ( session ) {
			return {
				path: '/agent/feedback',
				body: { tenant_id: session.tenantId, subcategory_ids: subcategoryIds, hilfreich: hilfreich },
			};
		}, 'POST' ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( str.feedbackSendFailed + response.status + ').' );
			}
			return response.json();
		} );
	}

	function sendAgentFeedbackKontext( subcategoryIds, anfrage, gezeigteProdukte ) {
		return fetchKernApi( function ( session ) {
			return {
				path: '/agent/feedback/kontext',
				body: {
					tenant_id: session.tenantId,
					subcategory_ids: subcategoryIds,
					anfrage: anfrage,
					gezeigte_produkte: gezeigteProdukte,
				},
			};
		}, 'POST' ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( str.feedbackContextSendFailed + response.status + ').' );
			}
			return response.json();
		} );
	}

	function fetchTenantConfig() {
		return fetchKernApi( function ( session ) {
			return { path: '/tenants/me?tenant_id=' + encodeURIComponent( session.tenantId ) };
		}, 'GET' ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( str.tenantConfigLoadFailed + response.status + ').' );
			}
			return response.json();
		} );
	}

	function fetchGreeting() {
		return fetchKernApi( function ( session ) {
			return { path: '/agent/greeting?tenant_id=' + encodeURIComponent( session.tenantId ) };
		}, 'GET' ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( str.greetingLoadFailed + response.status + ').' );
			}
			return response.json();
		} );
	}

	return {
		fetchKernApi,
		streamAgentEndpoint,
		callAgentTurn,
		callAgentContinueWithLiveData,
		callAgentContinueWithOrderData,
		callServiceAgentContinueWithOrderData,
		callAgentContinueWithBestellhistorie,
		callServiceAgentContinueWithBestellhistorie,
		callAgentContinueWithUebergabe,
		callServiceAgentContinueWithUebergabe,
		callServiceAgentContinueWithAnliegen,
		sendAgentFeedback,
		sendAgentFeedbackKontext,
		fetchTenantConfig,
		fetchGreeting,
	};
}

// ---------------------------------------------------------------------------
// Pause/Continue-Orchestrierung + Konversationszustand (chat-widget.js,
// ehemals Zeilen 3018-3346 und 3360-3583, Teil von buildWidget()):
// appendUserMessage/
// appendBotMessage/maybeShowGreeting brauchen echten Konversationszustand
// (messages/renderedTurns/konversationId/letzterAgent/productContextBySku),
// der hier jetzt entsteht. D4-D6 (fetchProductsBySkus/fetchOrder/
// fetchBestellhistorie -> adapter.getProductsBySkus()/getOrderStatus()/
// getOrderHistory()) werden hier verdrahtet.
//
// ZWEI DOM-Elemente des noch nicht portierten Shadow-DOM-Skeletts (Punkt 6:
// input/sendButton fuer das Eingabefeld) fasst createConversation() bewusst
// NICHT an - im Original deaktiviert/reaktiviert sowohl der inputRow-Submit-
// Handler als auch renderGreetingSuggestions() diese Elemente VOR/NACH
// handleSendMessage(). Dafuer zwei injizierte, optionale Hooks:
// deps.onBeforeSend()/deps.onRoundFinished() - die kuenftige Shadow-DOM-
// Verdrahtung (Punkt 6) haengt sich dort ein, statt dass createConversation()
// selbst Eingabeelemente kennen muesste.
// ---------------------------------------------------------------------------

/**
 * deps: { adapter, kernApiClient, renderers, str, formatSearchHitsLabel,
 * buildWishesChipTexte, messagesEl, productPageCategoryIds, seitenSprache,
 * storeSession?, isPanelOpen?, restoredSession?, onBeforeSend?,
 * onRoundFinished? }.
 */
export function createConversation( deps ) {
	const adapter = deps.adapter;
	const kernApiClient = deps.kernApiClient;
	const renderers = deps.renderers;
	const str = deps.str;

	const MAX_LIVE_DATA_ROUNDS = 5;
	const MAX_ORDER_LOOKUP_ROUNDS = 5;
	// Die Antwort steht beim Nachladen schon fest und soll nicht lange warten.
	const NACHLADEN_HOECHSTENS_MS = 5000;

	var state = { messages: [], renderedTurns: [], konversationId: null, letzterAgent: null };
	// DT-276 Schritt 3: anliegen_melden nur anfordern, wenn der Kunde
	// eingeloggt ist UND der Adapter es versenden kann - sonst bietet die
	// Kern-API das Werkzeug gar nicht an.
	var faehigkeiten =
		deps.isLoggedIn && typeof adapter.sendAnliegen === 'function' ? [ 'anliegen_melden' ] : [];
	// DT-511: Faehigkeiten, die nur der Adapter kennt (heute
	// "weiterleitung_statt_warenkorb" beim internen Affiliate-Plugin).
	if ( Array.isArray( adapter.faehigkeiten ) ) {
		faehigkeiten = faehigkeiten.concat( adapter.faehigkeiten );
	}
	var productContextBySku = {};
	var greetingRequested = false;

	if ( deps.restoredSession && deps.restoredSession.renderedTurns && deps.restoredSession.renderedTurns.length ) {
		state.renderedTurns = deps.restoredSession.renderedTurns;
		state.messages = deps.restoredSession.messages;
		state.konversationId = deps.restoredSession.konversationId || null;
		state.letzterAgent = deps.restoredSession.letzterAgent || null;
		state.renderedTurns.forEach( function ( turn ) {
			renderers.renderMessageElement( turn.rolle, turn.text );
			if ( turn.rolle === 'bot' && turn.erkannte_wuensche ) {
				renderers.renderWishesBox( turn.erkannte_wuensche );
			}
			if ( turn.rolle === 'bot' && Array.isArray( turn.empfehlungen ) ) {
				turn.empfehlungen.forEach( function ( produkt ) {
					if ( ! produkt.ohne_shopdaten ) {
						productContextBySku[ produkt.sku ] = produkt;
					}
				} );
				turn.empfehlungen.forEach( renderers.renderProductCard );
			}
		} );
		renderers.scrollMessagesToEnd();
	}

	function persist() {
		if ( typeof deps.storeSession === 'function' ) {
			deps.storeSession( {
				messages: state.messages,
				renderedTurns: state.renderedTurns,
				konversationId: state.konversationId,
				letzterAgent: state.letzterAgent,
				panelOpen: typeof deps.isPanelOpen === 'function' && deps.isPanelOpen(),
			} );
		}
	}

	function buildContext() {
		return {
			messages: state.messages,
			konversationId: state.konversationId,
			letzterAgent: state.letzterAgent,
			productPageCategoryIds: deps.productPageCategoryIds || [],
			seitenSprache: deps.seitenSprache,
			faehigkeiten: faehigkeiten,
		};
	}

	function appendUserMessage( text ) {
		renderers.renderMessageElement( 'kunde', text );
		renderers.scrollMessagesToEnd();
		state.renderedTurns.push( { rolle: 'kunde', text: text } );
		state.messages.push( { role: 'user', content: text } );
		persist();
	}

	function appendBotMessage( text, empfehlungen, existingEl, erkannteWuensche ) {
		var el = existingEl || renderers.renderMessageElement( 'bot', text );
		if ( existingEl ) {
			el.innerHTML = markdownToHtml( text );
		}
		renderers.scrollMessagesToEnd();
		var turn = { rolle: 'bot', text: text };
		if ( empfehlungen && empfehlungen.length ) {
			turn.empfehlungen = empfehlungen;
		}
		if ( deps.buildWishesChipTexte( erkannteWuensche ).length ) {
			turn.erkannte_wuensche = erkannteWuensche;
		}
		state.renderedTurns.push( turn );
		persist();
		return el;
	}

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
		if ( result.status === 'benoetigt_anliegen_bestaetigung' ) {
			return continueAgentLoopForAnliegen( result, round, onEvent );
		}
		if ( result.status !== 'benoetigt_live_daten' ) {
			return Promise.resolve( result );
		}
		if ( round >= MAX_LIVE_DATA_ROUNDS ) {
			throw new Error( str.tooManyLiveDataRequests );
		}

		state.konversationId = result.konversation_id;
		// MUSS vor buildContext() passieren - result.messages
		// trägt den fuer DIESE Pause maßgeblichen Verlauf INKLUSIVE des offenen
		// tool_use-Blocks, den die Kern-API bei der Fortsetzung per
		// find_pending_tool_use() erwartet (chat-widget.js-Vorbild: reichte
		// result.messages dort direkt als Aufrufparameter durch statt eine
		// geschlossene Variable zu lesen, siehe ehemals Zeile 3058). Ohne diese
		// Zeile blieb state.messages bis zum naechsten "fertig"-Ergebnis auf dem
		// Stand VOR der Pause stehen - buildContext() schickte dadurch bei JEDER
		// Fortsetzung den falschen (um den tool_use-Block verkuerzten) Verlauf,
		// die Kern-API lehnte mit 400 ab.
		state.messages = result.messages;

		return adapter.getProductsBySkus( result.skus ).then( function ( products ) {
			products.forEach( function ( product ) {
				productContextBySku[ product.sku ] = product;
			} );

			return kernApiClient
				.callAgentContinueWithLiveData( buildContext(), buildLiveProduktdaten( products ), onEvent )
				.then( function ( nextResult ) {
					nextResult.agent = result.agent;
					return continueAgentLoop( nextResult, round + 1, onEvent );
				} );
		} );
	}

	function continueAgentLoopForOrder( result, round, onEvent ) {
		if ( round >= MAX_ORDER_LOOKUP_ROUNDS ) {
			throw new Error( str.genericErrorRetry );
		}

		state.konversationId = result.konversation_id;
		state.messages = result.messages; // siehe Bugfix-Kommentar in continueAgentLoop() oben.
		var callContinueWithOrderData =
			result.agent === 'service'
				? kernApiClient.callServiceAgentContinueWithOrderData
				: kernApiClient.callAgentContinueWithOrderData;
		// A5/D5 (Adapter-Schnittstelle): adapter.getOrderStatus() ist optional
		// - fehlt er, gilt dieselbe Fallback-Regel wie bei adapter.addToCart()/
		// adapter.sendHandover() in createRenderers() (kein Absturz, stattdessen
		// eine Fehlermeldung, die der Agent dem Kunden in eigenen Worten
		// mitteilen kann).
		var getOrderStatus =
			typeof adapter.getOrderStatus === 'function'
				? adapter.getOrderStatus
				: function () {
						return Promise.resolve( { fehlermeldung: str.genericErrorRetry } );
				  };

		return getOrderStatus( result.bestellnummer ).then( function ( lookup ) {
			return callContinueWithOrderData( buildContext(), lookup.bestellung, lookup.fehlermeldung, onEvent ).then(
				function ( nextResult ) {
					nextResult.agent = result.agent;
					return continueAgentLoop( nextResult, round + 1, onEvent );
				}
			);
		} );
	}

	function continueAgentLoopForBestellhistorie( result, round, onEvent ) {
		if ( round >= MAX_ORDER_LOOKUP_ROUNDS ) {
			throw new Error( str.genericErrorRetry );
		}

		state.konversationId = result.konversation_id;
		state.messages = result.messages; // siehe Bugfix-Kommentar in continueAgentLoop() oben.
		var callContinueWithBestellhistorie =
			result.agent === 'service'
				? kernApiClient.callServiceAgentContinueWithBestellhistorie
				: kernApiClient.callAgentContinueWithBestellhistorie;
		var getOrderHistory =
			typeof adapter.getOrderHistory === 'function'
				? adapter.getOrderHistory
				: function () {
						return Promise.resolve( { fehlermeldung: str.genericErrorRetry } );
				  };

		return getOrderHistory().then( function ( lookup ) {
			return callContinueWithBestellhistorie(
				buildContext(),
				lookup.bestellungen,
				lookup.fehlermeldung,
				onEvent
			).then( function ( nextResult ) {
				nextResult.agent = result.agent;
				return continueAgentLoop( nextResult, round + 1, onEvent );
			} );
		} );
	}

	// Solange ein Formular auf den Kunden wartet, arbeitet niemand im
	// Hintergrund: die Warteanzeige wird ausgeblendet und erst nach Absenden
	// oder Abbrechen wieder gezeigt. Die beiden Ereignisse sind rein intern
	// (siehe handleStreamEvent()), die Kern-API schickt sie nicht.
	function mitPausierterWarteanzeige( onEvent, formularZeigen ) {
		onEvent( { event: 'formular_offen' } );
		return formularZeigen().then( function ( ergebnis ) {
			onEvent( { event: 'formular_fertig' } );
			return ergebnis;
		} );
	}

	function continueAgentLoopForUebergabe( result, round, onEvent ) {
		if ( round >= MAX_ORDER_LOOKUP_ROUNDS ) {
			throw new Error( str.genericErrorRetry );
		}

		state.konversationId = result.konversation_id;
		state.messages = result.messages; // siehe Bugfix-Kommentar in continueAgentLoop() oben.
		var callContinueWithUebergabe =
			result.agent === 'service'
				? kernApiClient.callServiceAgentContinueWithUebergabe
				: kernApiClient.callAgentContinueWithUebergabe;

		var bereitsGesendetKey = 'ki_berater_uebergabe_gesendet_' + ( state.konversationId || '' );
		var bereitsGesendet = false;
		try {
			bereitsGesendet = window.sessionStorage.getItem( bereitsGesendetKey ) === 'true';
		} catch ( error ) {
			// sessionStorage evtl. nicht verfuegbar - konservativ weiter anbieten,
			// siehe chat-widget.js-Vorbild.
		}

		var ergebnisPromise = bereitsGesendet
			? Promise.resolve( { versendet: false, hinweis: str.uebergabeLimitReachedHint } )
			: mitPausierterWarteanzeige( onEvent, function () {
					return renderers.renderUebergabeBestaetigung( result.zusammenfassung, state.konversationId );
			  } );

		return ergebnisPromise.then( function ( ergebnis ) {
			if ( ergebnis.versendet ) {
				try {
					window.sessionStorage.setItem( bereitsGesendetKey, 'true' );
				} catch ( error ) {
					// Siehe oben.
				}
			}
			return callContinueWithUebergabe( buildContext(), ergebnis, onEvent ).then( function ( nextResult ) {
				nextResult.agent = result.agent;
				return continueAgentLoop( nextResult, round + 1, onEvent );
			} );
		} );
	}

	/**
	 * DT-276 Schritt 3: anliegen_melden (nur Service-Agent). Gleiches
	 * Formular wie die Uebergabe, Versand ueber adapter.sendAnliegen()
	 * (prueft serverseitig, dass die Bestellung dem eingeloggten Kunden
	 * gehoert, und autorisiert bei der Kern-API). Keine eigene
	 * sessionStorage-Sperre: die Einmal-Grenze erzwingt die Kern-API.
	 */
	function continueAgentLoopForAnliegen( result, round, onEvent ) {
		if ( round >= MAX_ORDER_LOOKUP_ROUNDS ) {
			throw new Error( str.genericErrorRetry );
		}

		state.konversationId = result.konversation_id;
		state.messages = result.messages; // siehe Bugfix-Kommentar in continueAgentLoop() oben.
		var konversationId = state.konversationId;
		var bestellnummer = result.bestellnummer || '';

		var ergebnisPromise =
			typeof adapter.sendAnliegen === 'function'
				? mitPausierterWarteanzeige( onEvent, function () {
						return renderers.renderUebergabeBestaetigung( result.zusammenfassung, konversationId, {
							intro: str.anliegenSummaryIntro.replace( '%s', bestellnummer ),
							send: function ( text ) {
								return adapter.sendAnliegen( result.anliegen_typ, bestellnummer, text, konversationId );
							},
						} );
				  } )
				: Promise.resolve( { versendet: false, hinweis: str.genericErrorRetry } );

		return ergebnisPromise.then( function ( ergebnis ) {
			return kernApiClient
				.callServiceAgentContinueWithAnliegen( buildContext(), ergebnis, onEvent )
				.then( function ( nextResult ) {
					nextResult.agent = result.agent;
					return continueAgentLoop( nextResult, round + 1, onEvent );
				} );
		} );
	}

	// DT-552: Nach einem Seitenwechsel sind nur die Shopdaten der gezeigten
	// Karten noch da. Empfiehlt der Assistent dann ein Produkt, das er frueher
	// nur geladen hatte, werden dessen Daten hier geholt. Schlaegt nie fehl:
	// Was fehlt, zeigt renderProductCard() ohne Warenkorb-Knopf.
	function ladeFehlendeShopdaten( empfehlungen ) {
		var fehlend = empfehlungen
			.map( function ( empfehlung ) {
				return empfehlung.sku;
			} )
			.filter( function ( sku ) {
				return sku && ! productContextBySku[ sku ];
			} );
		if ( ! fehlend.length ) {
			return Promise.resolve();
		}

		var zeitgrenze;
		return Promise.race( [
			Promise.resolve().then( function () {
				return adapter.getProductsBySkus( fehlend );
			} ),
			new Promise( function ( resolve ) {
				zeitgrenze = setTimeout( resolve, NACHLADEN_HOECHSTENS_MS );
			} ),
		] )
			.then( function ( products ) {
				( products || [] ).forEach( function ( product ) {
					productContextBySku[ product.sku ] = product;
				} );
			} )
			.catch( function () {} )
			.finally( function () {
				clearTimeout( zeitgrenze );
			} );
	}

	// Kern-API-Empfehlung (fertig.empfehlungen bzw. empfehlung_karte) plus
	// die Shopdaten aus der Live-Daten-Pause -> Daten fuer renderProductCard.
	function produktFuerAnzeige( empfehlung ) {
		var context = productContextBySku[ empfehlung.sku ];
		return {
			sku: empfehlung.sku,
			vaterprodukt_id: empfehlung.vaterprodukt_id,
			name: empfehlung.name,
			preis: empfehlung.preis,
			ohne_shopdaten: ! context,
			kurzbegruendung: empfehlung.kurzbegruendung,
			image_url: context && context.image_url ? context.image_url : null,
			ist_variation: !! ( context && context.ist_variation ),
			variation_id: context && context.variation_id ? context.variation_id : null,
			product_permalink: context && context.product_permalink ? context.product_permalink : null,
			ist_variabler_vaterartikel: !! ( context && context.ist_variabler_vaterartikel ),
			// DT-485: nur fuer die Karte, nie Teil der Live-Daten an die
			// Kern-API (siehe buildLiveProduktdaten()).
			produkttyp: context && context.produkttyp ? context.produkttyp : null,
			ziel_url: context && context.ziel_url ? context.ziel_url : null,
			ziel_url_direkt: context && context.ziel_url_direkt ? context.ziel_url_direkt : null,
		};
	}

	function handleSendMessage( text ) {
		if ( typeof deps.onBeforeSend === 'function' ) {
			deps.onBeforeSend();
		}

		appendUserMessage( text );
		var roundStartIndex = state.messages.length;
		var typingEl = renderers.appendTypingIndicator();

		var streamingBotEl = null;
		var streamingText = '';
		// Live-Text (Kern-API ab v1.10.0): text_delta kommt sofort waehrend
		// des Streamens. Der Text erscheint vorlaeufig ueber der
		// Warteanzeige; folgt doch ein Werkzeugaufruf, schickt die Kern-API
		// text_verwerfen und der Text verschwindet wieder. Die danach noch
		// kommenden text_chunk-Ereignisse (fuer aeltere Widgets) enthalten
		// denselben Text und werden dann nur noch zum Abschliessen genutzt.
		var liveTextGezeigt = false;
		// Empfehlung live (Kern-API ab v1.12.0, Widget-Kern 1.4.0): fertige
		// Produktkarten kommen schon waehrend des Schreibens als
		// empfehlung_karte. Sie stehen vorlaeufig ueber der Warteanzeige und
		// werden beim fertig-Ergebnis (oder bei text_verwerfen/Fehler) wieder
		// entfernt - die endgueltige Darstellung baut wie bisher das
		// fertig-Ergebnis.
		var vorschauKarten = [];

		function vorschauKartenEntfernen() {
			vorschauKarten.forEach( function ( karte ) {
				if ( karte.parentNode ) {
					karte.parentNode.removeChild( karte );
				}
			} );
			vorschauKarten = [];
		}

		function handleStreamEvent( event ) {
			if ( event.event === 'status' ) {
				renderers.updateTypingStatus( typingEl, event.data.message );
				return;
			}
			if ( event.event === 'formular_offen' ) {
				typingEl.style.display = 'none';
				return;
			}
			if ( event.event === 'formular_fertig' ) {
				renderers.updateTypingStatus( typingEl, '' );
				typingEl.style.display = '';
				// Unter das Formular ruecken, sonst erschiene auch der folgende
				// Live-Text darueber (er wird vor der Warteanzeige eingefuegt).
				if ( typingEl.parentNode === deps.messagesEl ) {
					deps.messagesEl.appendChild( typingEl );
					renderers.scrollMessagesToEnd();
				}
				return;
			}
			if ( event.event === 'treffer' ) {
				if ( event.data && typeof event.data.anzahl === 'number' ) {
					renderers.updateTypingStatus( typingEl, deps.formatSearchHitsLabel( event.data.anzahl ) );
				}
				return;
			}
			if ( event.event === 'text_delta' ) {
				if ( ! event.data || typeof event.data.text !== 'string' ) {
					return;
				}
				if ( ! streamingBotEl ) {
					streamingBotEl = document.createElement( 'div' );
					streamingBotEl.className = 'kb-message kb-message-bot';
					if ( typingEl.parentNode === deps.messagesEl ) {
						deps.messagesEl.insertBefore( streamingBotEl, typingEl );
					} else {
						deps.messagesEl.appendChild( streamingBotEl );
					}
				}
				liveTextGezeigt = true;
				// Der letzte Status ("Ich pruefe aktuelle Preise ...") stimmt nicht
				// mehr, sobald die Antwort erscheint (DT-440). Der Kreis bleibt,
				// bis die Antwort fertig ist; ein neues status-Ereignis setzt den
				// Text wieder.
				renderers.updateTypingStatus( typingEl, '' );
				streamingText += event.data.text;
				// Sicher gegen eingeschleustes HTML: markdownToHtml() escaped den
				// gesamten Text mit escapeHtml(), BEVOR es die wenigen eigenen
				// Tags (p, ul, li, strong, em, a nur fuer https) erzeugt -
				// derselbe Weg wie bei text_chunk. Rohes HTML aus dem
				// Modelltext erreicht innerHTML nie (Test in
				// test/conversation.test.mjs).
				streamingBotEl.innerHTML = markdownToHtml( streamingText );
				renderers.scrollMessagesToEnd();
				return;
			}
			if ( event.event === 'empfehlung_karte' ) {
				if ( ! event.data || ! event.data.empfehlung || typeof event.data.empfehlung !== 'object' ) {
					return;
				}
				renderers.updateTypingStatus( typingEl, '' ); // siehe text_delta
				var vorher = deps.messagesEl.lastChild;
				renderers.renderProductCard( produktFuerAnzeige( event.data.empfehlung ) );
				var karte = deps.messagesEl.lastChild;
				if ( karte && karte !== vorher ) {
					if ( typingEl.parentNode === deps.messagesEl && karte !== typingEl ) {
						deps.messagesEl.insertBefore( karte, typingEl );
					}
					vorschauKarten.push( karte );
				}
				renderers.scrollMessagesToEnd();
				return;
			}
			if ( event.event === 'text_verwerfen' ) {
				vorschauKartenEntfernen();
				if ( streamingBotEl && streamingBotEl.parentNode ) {
					streamingBotEl.parentNode.removeChild( streamingBotEl );
				}
				streamingBotEl = null;
				streamingText = '';
				liveTextGezeigt = false;
				return;
			}
			if ( event.event === 'text_chunk' && liveTextGezeigt ) {
				if ( typingEl.classList.contains( 'kb-typing' ) ) {
					renderers.finalizeTypingIndicator( typingEl );
				}
				return;
			}
			if ( event.event === 'text_chunk' ) {
				if ( ! streamingBotEl ) {
					renderers.finalizeTypingIndicator( typingEl );
					streamingBotEl = document.createElement( 'div' );
					streamingBotEl.className = 'kb-message kb-message-bot';
					deps.messagesEl.appendChild( streamingBotEl );
				}
				streamingText += event.data.text;
				streamingBotEl.innerHTML = markdownToHtml( streamingText );
				renderers.scrollMessagesToEnd();
			}
		}

		return kernApiClient
			.callAgentTurn( buildContext(), handleStreamEvent )
			.then( function ( result ) {
				return continueAgentLoop( result, 0, handleStreamEvent );
			} )
			.then( function ( result ) {
				return ladeFehlendeShopdaten( result.empfehlungen || [] ).then( function () {
					return result;
				} );
			} )
			.then( function ( result ) {
				// chat-widget.js setzt an GENAU dieser Stelle
				// (ehemals Zeile 3429) messages = result.messages - das war beim
				// Portieren uebersehen worden. Der frueher behobene
				// state.messages-Bug (Commit 5be0b82) deckte nur die Zwischenstaende
				// INNERHALB einer Pause-Fortsetzung ab, nicht den finalen
				// "fertig"-Abschluss einer Runde (egal ob mit oder ohne
				// vorherige Pause) - ohne diese Zeile blieb state.messages auf dem
				// Stand VOR der zuletzt beantworteten Nachricht stehen, die naechste
				// Kundennachricht schickte dadurch ein Transkript ohne die
				// Antwort des Agenten aus der vorigen Runde.
				state.messages = result.messages;
				state.konversationId = result.konversation_id;
				state.letzterAgent = result.agent;

				vorschauKartenEntfernen();
				var produkte = ( result.empfehlungen || [] ).map( produktFuerAnzeige );

				var introEl = appendBotMessage( result.antwort_text, produkte, streamingBotEl, result.erkannte_wuensche );
				renderers.renderWishesBox( result.erkannte_wuensche );
				produkte.forEach( renderers.renderProductCard );

				if ( result.abschluss_frage ) {
					appendBotMessage( result.abschluss_frage );
				}

				deps.messagesEl.scrollTop += introEl.getBoundingClientRect().top - deps.messagesEl.getBoundingClientRect().top;

				if ( produkte.length ) {
					var gezeigteProdukteFuerFeedback = produkte.map( function ( produkt ) {
						return { name: produkt.name, kurzbegruendung: produkt.kurzbegruendung };
					} );
					renderers.renderFeedbackPrompt(
						collectSubcategoryIdsFromMessages( state.messages.slice( roundStartIndex ) ),
						text,
						gezeigteProdukteFuerFeedback
					);
				}
			} )
			.catch( function ( error ) {
				vorschauKartenEntfernen();
				// A7: 429 mit Retry-After wird angezeigt statt des generischen
				// Fehlertexts - und ausdruecklich ohne Wiederholungsschleife (hier
				// endet die Promise-Kette, es folgt kein erneuter Aufruf).
				if ( error && error.isRateLimit ) {
					appendBotMessage(
						typeof error.retryAfterSeconds === 'number' && error.retryAfterSeconds > 0
							? str.rateLimited.replace( '%d', String( error.retryAfterSeconds ) )
							: str.rateLimitedGeneric
					);
					return;
				}
				appendBotMessage( str.genericErrorRetry );
			} )
			.finally( function () {
				if ( typingEl.classList.contains( 'kb-typing' ) ) {
					renderers.finalizeTypingIndicator( typingEl );
				}
				if ( typeof deps.onRoundFinished === 'function' ) {
					deps.onRoundFinished();
				}
			} );
	}

	function shouldShowGreeting() {
		return state.renderedTurns.length === 0;
	}

	function maybeShowGreeting() {
		if ( greetingRequested || ! shouldShowGreeting() ) {
			return;
		}
		greetingRequested = true;

		var loadingEl = renderers.appendGreetingLoadingIndicator();

		kernApiClient
			.fetchGreeting()
			.then( function ( result ) {
				loadingEl.remove();
				renderers.renderMessageElement( 'bot', result.begruessung || str.defaultGreeting );
				renderers.scrollMessagesToEnd();
				renderers.renderGreetingSuggestions( result.vorschlaege, function ( vorschlag ) {
					handleSendMessage( vorschlag );
				} );
			} )
			.catch( function () {
				loadingEl.remove();
			} );
	}

	return {
		getState: function () {
			return { messages: state.messages, renderedTurns: state.renderedTurns, konversationId: state.konversationId, letzterAgent: state.letzterAgent };
		},
		appendUserMessage,
		appendBotMessage,
		handleSendMessage,
		maybeShowGreeting,
	};
}

export function init( rawConfig ) {
	const config = rawConfig || {};

	if ( ! config.adapter || typeof config.adapter.getSession !== 'function' ) {
		throw new Error( 'DTPM.init(): config.adapter.getSession ist Pflicht (siehe Umsetzungskonzept, Adapter-Schnittstelle).' );
	}
	if ( typeof config.adapter.getProductsBySkus !== 'function' ) {
		throw new Error( 'DTPM.init(): config.adapter.getProductsBySkus ist Pflicht (siehe Umsetzungskonzept, Adapter-Schnittstelle).' );
	}

	// A2/Adapter-Schnittstelle: init() gibt { open() } zurueck.
	// Fuer einen Adapter, dessen EIGENER Lade-Knopf das Widget-Skript erst
	// nach einem Klick nachlaedt (Shopify, Shopware - der "erste Klick" im
	// Sinne der Designregel hat dann bereits stattgefunden, bevor init()
	// ueberhaupt laeuft), ersetzt open() den bisherigen Workaround eines
	// programmatischen Klicks auf die Bubble. panelOpenRequested/
	// applyPanelOpenRequest ueberbruecken den Fall, dass open() aufgerufen
	// wird, BEVOR buildWidget() gelaufen ist (z. B. waehrend ein
	// konfiguriertes consentGate noch offen ist) - applyPanelOpenRequest
	// wird erst innerhalb von buildWidget() gesetzt.
	var panelOpenRequested = false;
	var applyPanelOpenRequest = null;
	var widgetApi = {
		open: function () {
			panelOpenRequested = true;
			if ( applyPanelOpenRequest ) {
				applyPanelOpenRequest();
			}
		},
	};

	const strings = config.strings || {};
	// Englische Vorgabewerte, 1:1 aus chat-widget.js uebernommen (dort
	// "Notfall-Fallbacks", falls PHP strings nicht vollstaendig liefert) -
	// hier die PRIMAERE Quelle, da der Kern kein WordPress-__() hat.
	// Anforderung A6: Sprachpakete liegen unter i18n/ und werden vom Adapter
	// ueber config.strings uebergeben.
	const str = {
		agentRequestFailed: strings.agentRequestFailed || 'Advisor request failed (HTTP ',
		streamEndedWithoutFinish:
			strings.streamEndedWithoutFinish || 'The response stream ended without a completion event.',
		feedbackSendFailed: strings.feedbackSendFailed || 'Feedback could not be sent (HTTP ',
		feedbackContextSendFailed:
			strings.feedbackContextSendFailed || 'Feedback context could not be sent (HTTP ',
		tenantConfigLoadFailed:
			strings.tenantConfigLoadFailed || 'Tenant configuration could not be loaded (HTTP ',
		greetingLoadFailed: strings.greetingLoadFailed || 'Greeting could not be loaded (HTTP ',
		defaultGreeting: strings.defaultGreeting || "Nice that you're here! How can I help you today?",
		productFetchFailed: strings.productFetchFailed || 'Product lookup failed (HTTP ',
		productFetchFailedGeneric: strings.productFetchFailedGeneric || 'Product lookup failed.',
		addToCartFailed: strings.addToCartFailed || 'Adding to cart failed (HTTP ',
		addToCartFailedGeneric: strings.addToCartFailedGeneric || 'Adding to cart failed.',
		bubbleOpenLabel: strings.bubbleOpenLabel || 'Open consultation',
		closeLabel: strings.closeLabel || 'Close',
		consentIntro: strings.consentIntro || 'Your messages are sent to an AI service to generate a reply. ',
		privacyPolicyLinkText: strings.privacyPolicyLinkText || 'Privacy Policy',
		consentFeedbackHint:
			strings.consentFeedbackHint ||
			'If you rate a recommendation as not helpful, an anonymized summary of your request may be stored for improvement.',
		consentAccept: strings.consentAccept || 'Got it',
		inputPlaceholder: strings.inputPlaceholder || 'Your message...',
		sendButton: strings.sendButton || 'Send',
		escalationEmailLinkText: strings.escalationEmailLinkText || 'Contact us by email',
		escalationUrlLinkText: strings.escalationUrlLinkText || 'More help',
		youPrefix: strings.youPrefix || 'You: ',
		greetingLoadingLabel: strings.greetingLoadingLabel || 'Loading greeting',
		answerLoadingLabel: strings.answerLoadingLabel || 'Loading response',
		pleaseReloadPage: strings.pleaseReloadPage || 'Please reload the page',
		addingToCart: strings.addingToCart || 'Adding...',
		addedToCart: strings.addedToCart || 'Added ✓',
		addToCartErrorRetry: strings.addToCartErrorRetry || 'Error - try again',
		viewProductDetails: strings.viewProductDetails || 'View product details',
		addToCartButton: strings.addToCartButton || 'Add to cart',
		thumbsUpLabel: strings.thumbsUpLabel || 'Helpful',
		thumbsDownLabel: strings.thumbsDownLabel || 'Not helpful',
		feedbackThanks: strings.feedbackThanks || 'Thanks for your feedback!',
		tooManyLiveDataRequests: strings.tooManyLiveDataRequests || 'Too many consecutive live-data requests.',
		genericErrorRetry: strings.genericErrorRetry || 'Something went wrong - please try again.',
		rateLimited:
			strings.rateLimited || 'Too many requests right now - please try again in %d seconds.',
		rateLimitedGeneric:
			strings.rateLimitedGeneric || 'Too many requests right now - please wait a moment and try again.',
		uebergabeSummaryIntro:
			strings.uebergabeSummaryIntro || 'This would be forwarded to our team - you can still edit it:',
		uebergabePurposeNote:
			strings.uebergabePurposeNote || 'This message will be sent by email to our shop.',
		uebergabeContactHeading: strings.uebergabeContactHeading || 'How can we reach you?',
		uebergabeEmailLabel: strings.uebergabeEmailLabel || 'Email address (required)',
		uebergabePhoneLabel: strings.uebergabePhoneLabel || 'Phone number (optional)',
		uebergabeSendButton: strings.uebergabeSendButton || 'Yes, send now',
		uebergabeCancelButton: strings.uebergabeCancelButton || 'No, not now',
		uebergabeSuccessPrefix: strings.uebergabeSuccessPrefix || 'Sent - the reply will arrive by email at ',
		uebergabeFailurePrefix:
			strings.uebergabeFailurePrefix || 'Sending failed. Please contact us directly instead: ',
		uebergabeInvalidEmailError: strings.uebergabeInvalidEmailError || 'Please enter a valid email address.',
		uebergabeDeclinedHint: strings.uebergabeDeclinedHint || 'The customer chose not to send this.',
		anliegenSummaryIntro:
			strings.anliegenSummaryIntro ||
			'This request about order %s would be forwarded to the shop, which decides on it - you can still edit it:',
		uebergabeLimitReachedHint:
			strings.uebergabeLimitReachedHint ||
			'Only one handover is allowed per conversation; a handover was already sent earlier in this chat.',
		defaultWidgetTitle: strings.defaultWidgetTitle || 'Ask Nori',
		panelSubtitle: strings.panelSubtitle || 'AI assistant for this catalog',
		footerAiDisclosure: strings.footerAiDisclosure || 'Responses are generated by an AI.',
		inStock: strings.inStock || 'In stock',
		searchHitsOne: strings.searchHitsOne || '1 match checked',
		searchHitsOther: strings.searchHitsOther || '%d matches checked',
		wishesBoxLabel: strings.wishesBoxLabel || 'What I understood:',
		priceUpTo: strings.priceUpTo || 'up to %s',
		priceFrom: strings.priceFrom || 'from %s',
		priceBetween: strings.priceBetween || '%1$s–%2$s',
	};
	// DT-485: nicht Teil der Sprachpakete, diese Texte liefert nur ein Adapter
	// mit Partnerprodukten. Bewusst ohne Ersatztext - ohne Kennzeichnung gibt
	// es keinen Partnerknopf.
	[ 'partnerKnopf', 'partnerHinweisMitProvision', 'partnerHinweisOhneProvision' ].forEach( function ( key ) {
		str[ key ] = strings[ key ] || '';
	} );

	const currency = config.currency || { code: 'EUR', locale: config.locale || 'en' };

	// adapter.formatPrice() ist laut Adapter-Schnittstelle optional - nur wenn
	// ein Adapter ihn liefert, ueberschreibt er den Intl.NumberFormat-Standard
	// (siehe defaultFormatPrice() oben).
	const formatPrice =
		typeof config.adapter.formatPrice === 'function'
			? config.adapter.formatPrice
			: function ( amount ) {
					return defaultFormatPrice( amount, currency );
			  };

	// Chat-widget.js formatSearchHitsLabel()/buildWishesChipTexte() (ehemals
	// Zeilen 1802-1843) - 1:1 portiert, haengen nur von str.* und formatPrice
	// ab, deshalb hier als Closures ueber die aufgeloesten str/formatPrice
	// gebaut statt als Modul-weite Funktionen mit globalem str-Zugriff.
	function formatSearchHitsLabel( anzahl ) {
		if ( anzahl === 1 ) {
			return str.searchHitsOne;
		}
		return str.searchHitsOther.replace( '%d', String( anzahl ) );
	}

	function buildWishesChipTexte( wuensche ) {
		if ( ! wuensche ) {
			return [];
		}
		var texte = ( wuensche.attributwerte || [] ).slice();
		var hatMin = typeof wuensche.preis_min_cents === 'number';
		var hatMax = typeof wuensche.preis_max_cents === 'number';
		if ( hatMin && hatMax ) {
			texte.push(
				str.priceBetween
					.replace( '%1$s', formatPrice( wuensche.preis_min_cents / 100 ) )
					.replace( '%2$s', formatPrice( wuensche.preis_max_cents / 100 ) )
			);
		} else if ( hatMax ) {
			texte.push( str.priceUpTo.replace( '%s', formatPrice( wuensche.preis_max_cents / 100 ) ) );
		} else if ( hatMin ) {
			texte.push( str.priceFrom.replace( '%s', formatPrice( wuensche.preis_min_cents / 100 ) ) );
		}
		return texte;
	}

	const resolved = {
		locale: config.locale || 'en',
		// Eigenes, optionales Feld - faellt ohne eigenen Wert auf locale
		// zurueck.
		pageLanguage: config.pageLanguage || config.locale || 'en',
		// 1:1 wie deps.isLoggedIn in createRenderers().
		isLoggedIn: !! config.isLoggedIn,
		formalAddress: !! config.formalAddress,
		str,
		privacyUrl: config.privacyUrl || '',
		shopEmail: config.shopEmail || '',
		currency,
		formatPrice,
		formatSearchHitsLabel,
		buildWishesChipTexte,
		productPageCategoryIds: config.productPageCategoryIds || [],
		theme: config.theme || {},
		consentGate: typeof config.consentGate === 'function' ? config.consentGate : null,
		adapter: config.adapter,
		// NEU, keine eigene Schnittstellen-Entscheidung von DT noetig (siehe
		// Commit-Begruendung): das Original kennt NUR ein hartkodiertes
		// '#ki-berater-widget-root' (WordPress-PHP-Seite); der Kern darf keine
		// eigene ID annehmen, OHNE sie konfigurierbar zu machen (A1-Prinzip) -
		// Default bleibt derselbe Wert, also 1:1 rueckwaertskompatibel zu einem
		// Adapter, der nichts Eigenes setzt.
		rootElementId: config.rootElementId || 'ki-berater-widget-root',
		cssUrl: config.cssUrl || '',
	};

	/**
	 * A15 ("spaetes Init nach DOMContentLoaded" als Kern-Anforderung) - der Kern bringt diese Wartelogik HIER
	 * selbst mit (Entscheidung dieser Portierung: ein Adapter/Loader kann
	 * DTPM.init(config) deshalb GEFAHRLOS sofort beim Laden seines eigenen
	 * Skripts aufrufen, ohne selbst auf DOMContentLoaded warten zu muessen -
	 * im Original lag dieselbe Wartelogik dagegen fest in chat-widget.js
	 * selbst, ehemals Zeile 3637). typeof document whendefined()-Schutz:
	 * init() bleibt in einer Umgebung ganz ohne DOM (z. B. ein Node-Test ohne
	 * jsdom) ein folgenloses No-Op statt mit einem ReferenceError abzustuerzen.
	 */
	if ( typeof document === 'undefined' ) {
		return;
	}
	if ( document.readyState === 'loading' ) {
		document.addEventListener( 'DOMContentLoaded', bootstrap );
	} else {
		bootstrap();
	}

	/**
	 * config.consentGate (Konfiguration, NICHT Adapter): `() => Promise<void>`.
	 * F7 ("Datenschutz-Einordnung vor Einwilligung") ist damit KEINE offene
	 * Rechtsfrage mehr, sondern durch die Designregel "vor dem ersten Klick
	 * kein Serverkontakt, kein Browser-Speicher" ERSETZT - solange ein
	 * konfigurierter consentGate() noch nicht aufgeloest hat, darf buildWidget()
	 * NICHT laufen: kein attachShadow(), keine Bubble im DOM ("der Startknopf
	 * wird nicht angezeigt"), UND kein resolveThemeDesignValues()-Aufruf (der
	 * liest/schreibt sessionStorage fuer die Seiten-uebergreifende Erinnerung,
	 * also selbst bereits "Browser-Speicher"). Ohne consentGate laeuft
	 * startWidget() wie bisher sofort. Eine ablehnende/fehlschlagende
	 * consentGate()-Promise wird bewusst NICHT abgefangen - der Kern bleibt
	 * dann dauerhaft unsichtbar (sicherer Default), der Fehler bleibt aber als
	 * unbehandelte Ablehnung fuer den Adapter-Entwickler sichtbar, statt
	 * stillschweigend verschluckt zu werden.
	 */
	function bootstrap() {
		var root = document.getElementById( resolved.rootElementId );
		if ( ! root || ! root.attachShadow ) {
			return;
		}

		function startWidget() {
			// Auf dem Host-Element (Light-DOM-Seite des Shadow-Root) gesetzt -
			// CSS Custom Properties vererben sich ueber die Shadow-Grenze hinweg
			// an den gesamten Shadow-Tree (chat-widget.js ehemals Zeilen
			// 3607-3619, 1:1 uebernommen, jetzt mit resolveThemeDesignValues()
			// aus Punkt 5).
			var design = resolveThemeDesignValues( resolved.theme );
			root.style.setProperty( '--kb-widget-primary', design.primaryColor );
			root.style.setProperty( '--kb-widget-radius', design.borderRadius );
			root.style.setProperty( '--kb-widget-font', design.fontFamily );
			root.style.setProperty( '--kb-widget-on-primary', design.onPrimaryColor );
			root.style.setProperty( '--kb-widget-primary-tint', design.primaryTint );
			root.style.setProperty( '--kb-widget-text-on-light', design.textOnLight );
			root.style.setProperty( '--kb-widget-border-on-light', design.borderOnLight );

			var shadow = root.attachShadow( { mode: 'open' } );

			// Ein Shadow-Root bekommt Stylesheets aus <head> NICHT automatisch -
			// deshalb ein eigener <link> innerhalb des Shadow-Trees, NUR wenn der
			// Adapter eine URL liefert (das Original hatte dafuer immer eine,
			// ueber die WordPress-eigene frontend/chat-widget.php - der Kern
			// erzwingt das nicht, ein Adapter kann sein CSS auch anders
			// einbringen).
			if ( resolved.cssUrl ) {
				var styleLink = document.createElement( 'link' );
				styleLink.rel = 'stylesheet';
				styleLink.href = resolved.cssUrl;
				shadow.appendChild( styleLink );
			}

			buildWidget( shadow );
		}

		if ( typeof resolved.consentGate === 'function' ) {
			resolved.consentGate().then( startWidget );
		} else {
			startWidget();
		}
	}

	/**
	 * A17 (Lazy-Loader als fest verdrahtetes Standardverhalten): NUR die Bubble
	 * (Launcher) entsteht hier sofort, OHNE jeden Kern-API-Aufruf. Der
	 * eigentliche Panel-Inhalt (Consent/Verlauf/Eingabezeile) UND
	 * kernApiClient.fetchTenantConfig()/conversation.maybeShowGreeting()
	 * entstehen erst in ensurePanelBuilt() weiter unten, ausgeloest durch den
	 * ERSTEN Klick auf die Bubble - ODER durch eine wiederhergestellte
	 * Sitzung mit bereits offenem Panel (das ist dann bereits die Folge eines
	 * FRUEHEREN Klicks in einer frueheren Sitzung, kein Verstoss gegen "kein
	 * Aufruf vor dem ersten Klick"). ABWEICHUNG vom Original (buildWidget()
	 * baute dort alles synchron in einem Zug, ehemals Zeilen 1941-2228) -
	 * direkte Folge von A17.
	 */
	function buildWidget( shadow ) {
		var wrapper = document.createElement( 'div' );
		wrapper.className = 'kb-widget';
		// A14 theme.position (im Original nicht vorhanden, deshalb kein
		// 1:1-Vorbild): die Lese-MECHANIK bleibt generisch wie bei
		// theme.stages - der Kern setzt nur ein data-Attribut, die konkrete
		// CSS-Regel (links/rechts positionieren) liegt beim jeweiligen
		// Adapter-Stylesheet ([data-kb-position="bottom-left"]), nicht hier.
		// Strikte Allow-Liste statt freien Strings: ein unbekannter/fehlender
		// Wert setzt das Attribut gar nicht, Fallback bleibt die bisherige
		// WordPress-Standardposition (unten rechts) - rueckwaertskompatibel.
		if ( resolved.theme.position === 'bottom-left' || resolved.theme.position === 'bottom-right' ) {
			wrapper.setAttribute( 'data-kb-position', resolved.theme.position );
		}

		var bubbleRow = document.createElement( 'div' );
		bubbleRow.className = 'kb-bubble-row';

		var bubbleLabel = document.createElement( 'span' );
		bubbleLabel.className = 'kb-bubble-label';
		bubbleLabel.textContent = str.defaultWidgetTitle;

		var bubble = document.createElement( 'button' );
		bubble.type = 'button';
		bubble.className = 'kb-bubble';
		bubble.setAttribute( 'aria-label', str.bubbleOpenLabel );
		bubble.setAttribute( 'aria-expanded', 'false' );
		bubble.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v12H8l-4 4V4z"/></svg>';

		bubbleRow.appendChild( bubbleLabel );
		bubbleRow.appendChild( bubble );

		var panel = document.createElement( 'div' );
		panel.className = 'kb-panel';
		panel.hidden = true;

		wrapper.appendChild( bubbleRow );
		wrapper.appendChild( panel );
		shadow.appendChild( wrapper );

		// Erzeugen allein loest noch KEINEN Netzwerkaufruf aus (nur Closures) -
		// unproblematisch fuer A17, siehe Modul-Docstring oben.
		// Pruefbericht v1.7.0 F07: config.chatPath schon hier auf die
		// Allow-Liste begrenzt (createKernApiClient() prueft zusaetzlich).
		var kernApiClient = createKernApiClient( { adapter: resolved.adapter, str, chatPath: resolveChatPath( config.chatPath ) } );
		var storedSession = loadStoredSession();

		var panelBuilt = false;
		var consent = null;
		var input = null;
		var sendButton = null;
		var conversation = null;

		/**
		 * Gemeinsame Grundlage fuer togglePanel() (echter Klick) UND die
		 * oeffentliche open()-Methode aus init()s Rueckgabewert (manche
		 * Adapter laden ihr Widget-Skript erst nach einem eigenen
		 * Lade-Klick - der "erste Klick" im
		 * Sinne der Designregel hat zu dem Zeitpunkt, an dem DTPM.init()
		 * laeuft, bereits stattgefunden). open( true ) baut/oeffnet
		 * idempotent, open( false ) entspricht einem Schliessen-Klick.
		 */
		function setPanelOpen( open ) {
			ensurePanelBuilt();
			panel.hidden = ! open;
			bubble.setAttribute( 'aria-expanded', String( open ) );
			// Das Bubble-Label verschwindet, sobald das Panel geoeffnet wird.
			bubbleLabel.hidden = open;
			storeSession( Object.assign( {}, conversation.getState(), { panelOpen: ! panel.hidden } ) );
			// PROAKTIVE BEGRUESSUNG MIT THEMENVORSCHLAEGEN: nur wenn das Panel
			// gerade OEFFNET (nicht beim Schliessen) UND die Einwilligung
			// bereits vorliegt (consent.hidden wird vom consentAccept-Klick
			// unten selbst gesetzt) - ohne Einwilligung uebernimmt dessen
			// Klick-Handler den Aufruf.
			if ( open && consent.hidden ) {
				conversation.maybeShowGreeting();
			}
		}

		function togglePanel() {
			setPanelOpen( panel.hidden );
		}

		bubble.addEventListener( 'click', togglePanel );

		// Oeffentliche open()-Methode anwenden, falls sie VOR dem Fertigbauen
		// des Panels aufgerufen wurde (siehe applyPanelOpenRequest unten) -
		// und zukuenftige Aufrufe direkt auf setPanelOpen() durchreichen.
		applyPanelOpenRequest = function () {
			setPanelOpen( true );
		};
		if ( panelOpenRequested ) {
			applyPanelOpenRequest();
		}

		/**
		 * Baut den eigentlichen Panel-Inhalt EINMAL (panelBuilt-Schutz vor
		 * einem zweiten Aufbau bei wiederholtem Klick) und verdrahtet dabei
		 * createRenderers()/createConversation() sowie die Session-
		 * Wiederherstellung - chat-widget.js ehemals Zeilen 1968-2300
		 * (DOM-Gerueste), 2529-2587 (Wiederherstellung), 3585-3598
		 * (Eingabezeile-Submit).
		 */
		function ensurePanelBuilt() {
			if ( panelBuilt ) {
				return;
			}
			panelBuilt = true;

			var panelGrip = document.createElement( 'div' );
			panelGrip.className = 'kb-panel-grip';
			panelGrip.setAttribute( 'aria-hidden', 'true' );

			var header = document.createElement( 'div' );
			header.className = 'kb-panel-header';

			var headerText = document.createElement( 'div' );
			headerText.className = 'kb-panel-header-text';

			var title = document.createElement( 'span' );
			title.className = 'kb-panel-title';
			title.textContent = str.defaultWidgetTitle;

			var subtitle = document.createElement( 'div' );
			subtitle.className = 'kb-panel-subtitle';
			subtitle.textContent = str.panelSubtitle;

			headerText.appendChild( title );
			headerText.appendChild( subtitle );

			var headerActions = document.createElement( 'div' );
			headerActions.className = 'kb-panel-header-actions';

			var closeButton = document.createElement( 'button' );
			closeButton.type = 'button';
			closeButton.className = 'kb-panel-close';
			closeButton.setAttribute( 'aria-label', str.closeLabel );
			closeButton.textContent = '×';

			// Eskalationslink: Ausgangszustand ist der mailto-Fallback
			// (resolved.shopEmail) - aktualisiert sich unten, sobald
			// fetchTenantConfig() eintrifft, bleibt sonst unveraendert bestehen.
			var escalationLink = document.createElement( 'a' );
			escalationLink.className = 'kb-escalation';
			escalationLink.href = 'mailto:' + resolved.shopEmail;
			escalationLink.textContent = str.escalationEmailLinkText;
			// NACHTRAG (14.11.2026, Befund aus der Shopware-Adapter-Sitzung):
			// ohne shopEmail waere dies ein funktionsloser "mailto:"-Link (kein
			// Empfaenger) - ausgeblendet, bis fetchTenantConfig() unten evtl.
			// doch noch ein echtes eskalation_ziel liefert. Gleiches Prinzip wie
			// der Datenschutz-Link oben (privacyUrl, nur wenn vorhanden).
			escalationLink.hidden = ! resolved.shopEmail;

			headerActions.appendChild( escalationLink );
			headerActions.appendChild( closeButton );
			header.appendChild( headerText );
			header.appendChild( headerActions );

			consent = document.createElement( 'div' );
			consent.className = 'kb-consent';

			var consentText = document.createElement( 'p' );
			consentText.appendChild( document.createTextNode( str.consentIntro ) );
			if ( resolved.privacyUrl ) {
				var consentLink = document.createElement( 'a' );
				consentLink.href = resolved.privacyUrl;
				consentLink.target = '_blank';
				consentLink.rel = 'noopener noreferrer';
				consentLink.textContent = str.privacyPolicyLinkText;
				consentText.appendChild( consentLink );
			}

			var consentFeedbackHintEl = document.createElement( 'p' );
			consentFeedbackHintEl.textContent = str.consentFeedbackHint;

			var consentAccept = document.createElement( 'button' );
			consentAccept.type = 'button';
			consentAccept.className = 'kb-consent-accept';
			consentAccept.textContent = str.consentAccept;

			consent.appendChild( consentText );
			consent.appendChild( consentFeedbackHintEl );
			consent.appendChild( consentAccept );

			var messagesEl = document.createElement( 'div' );
			messagesEl.className = 'kb-messages';

			var inputRow = document.createElement( 'form' );
			inputRow.className = 'kb-input-row';

			input = document.createElement( 'textarea' );
			input.className = 'kb-input';
			input.placeholder = str.inputPlaceholder;
			input.rows = 3;

			sendButton = document.createElement( 'button' );
			sendButton.type = 'submit';
			sendButton.className = 'kb-send';
			sendButton.setAttribute( 'aria-label', str.sendButton );
			sendButton.innerHTML =
				'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4l-8 8h5v8h6v-8h5z"/></svg>';

			// <textarea> loest
			// bei Enter KEIN automatisches Form-Submit aus - hier nachgebildet,
			// Shift+Enter bleibt bewusst UNBEHANDELT (normaler Zeilenumbruch).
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

			var footer = document.createElement( 'div' );
			footer.className = 'kb-footer';
			footer.textContent = str.footerAiDisclosure;

			// DT-485: Werbekennzeichnung, sichtbar ab der ersten Partnerkarte.
			var partnerHinweisEl = document.createElement( 'div' );
			partnerHinweisEl.className = 'kb-footer kb-partner-hinweis';
			partnerHinweisEl.hidden = true;

			panel.appendChild( panelGrip );
			panel.appendChild( header );
			panel.appendChild( consent );
			panel.appendChild( messagesEl );
			panel.appendChild( inputRow );
			panel.appendChild( partnerHinweisEl );
			panel.appendChild( footer );

			// Einwilligungs-Ausgangszustand: OHNE gespeicherte Einwilligung
			// bleibt das Eingabefeld deaktiviert und der Hinweis sichtbar - MIT
			// gespeicherter Einwilligung startet der Chat direkt nutzbar.
			var consentAlreadyGiven = hasStoredConsent();
			consent.hidden = consentAlreadyGiven;
			input.disabled = ! consentAlreadyGiven;
			sendButton.disabled = ! consentAlreadyGiven;

			var renderers = createRenderers( {
				messagesEl: messagesEl,
				partnerHinweisEl: partnerHinweisEl,
				str: str,
				formatPrice: resolved.formatPrice,
				buildWishesChipTexte: resolved.buildWishesChipTexte,
				adapter: resolved.adapter,
				privacyUrl: resolved.privacyUrl,
				isLoggedIn: resolved.isLoggedIn,
				sendAgentFeedback: kernApiClient.sendAgentFeedback,
				sendAgentFeedbackKontext: kernApiClient.sendAgentFeedbackKontext,
			} );

			conversation = createConversation( {
				adapter: resolved.adapter,
				kernApiClient: kernApiClient,
				renderers: renderers,
				str: str,
				formatSearchHitsLabel: resolved.formatSearchHitsLabel,
				buildWishesChipTexte: resolved.buildWishesChipTexte,
				messagesEl: messagesEl,
				productPageCategoryIds: resolved.productPageCategoryIds,
				seitenSprache: resolved.pageLanguage,
				// DT-276 Schritt 3: entscheidet mit, ob anliegen_melden angefordert wird.
				isLoggedIn: resolved.isLoggedIn,
				storeSession: storeSession,
				isPanelOpen: function () {
					return ! panel.hidden;
				},
				restoredSession: storedSession,
				// Siehe Modul-Docstring bei createConversation() oben - ersetzt
				// die direkten input.disabled/sendButton.disabled-Zugriffe des
				// Originals (ehemals an JEDER Aufrufstelle von handleSendMessage()
				// wiederholt: Eingabezeile-Submit UND Begruessungsvorschlag-Klick).
				onBeforeSend: function () {
					input.disabled = true;
					sendButton.disabled = true;
				},
				onRoundFinished: function () {
					input.disabled = false;
					sendButton.disabled = false;
					input.focus();
				},
			} );

			// FIX 2 (Sitzungswiederherstellung): der Nachrichtenverlauf selbst
			// wurde bereits INNERHALB von createConversation() wiederhergestellt
			// (deps.restoredSession oben) - hier bleibt nur die Panel-OFFEN-
			// Wiederherstellung, die bewusst NICHT Teil von createConversation()
			// ist (siehe dortiger Modul-Docstring).
			if ( storedSession && storedSession.panelOpen ) {
				panel.hidden = false;
				bubble.setAttribute( 'aria-expanded', 'true' );
				bubbleLabel.hidden = true;
			}

			// Deckt den automatischen Panel-Wiederaufbau oben ab (laeuft NICHT
			// ueber togglePanel()) - maybeShowGreeting() selbst filtert einen
			// wiederhergestellten echten Verlauf bereits per shouldShowGreeting()
			// heraus.
			if ( ! panel.hidden && consent.hidden ) {
				conversation.maybeShowGreeting();
			}

			closeButton.addEventListener( 'click', togglePanel );

			consentAccept.addEventListener( 'click', function () {
				storeConsent();
				consent.hidden = true;
				input.disabled = false;
				sendButton.disabled = false;
				// Die Einwilligung wird HIER erst erteilt - das Panel ist zu
				// diesem Zeitpunkt zwangslaeufig bereits offen (lebt innerhalb
				// des Panels).
				conversation.maybeShowGreeting();
			} );

			inputRow.addEventListener( 'submit', function ( event ) {
				event.preventDefault();
				var text = input.value.trim();
				if ( ! text ) {
					return;
				}
				input.value = '';
				conversation.handleSendMessage( text );
			} );

			// A12 (Umsetzungskonzept Widget-SDK, "Anforderungen an den
			// Kern"): liefert adapter.getSession() bereits
			// ein settings-Feld, macht das GET /tenants/me ueberfluessig - NEU
			// verdrahtet (14.11.2026, war vorher uebersehen: fetchTenantConfig()
			// lief bisher IMMER, unabhaengig von einem evtl. vorhandenen
			// session.settings). Ohne settings bleibt das Verhalten unveraendert.
			resolved.adapter
				.getSession()
				.then( function ( session ) {
					return session && session.settings ? session.settings : kernApiClient.fetchTenantConfig();
				} )
				.then( function ( tenant ) {
					// 'url' MIT eskalation_ziel verlinkt direkt dorthin, in einem
					// NEUEN Tab - jeder andere Fall bleibt/wird ein mailto-Link.
					if ( tenant.eskalation_typ === 'url' && tenant.eskalation_ziel ) {
						escalationLink.href = tenant.eskalation_ziel;
						escalationLink.target = '_blank';
						escalationLink.rel = 'noopener noreferrer';
						escalationLink.textContent = str.escalationUrlLinkText;
						escalationLink.hidden = false;
					} else {
						var zielEmail =
							tenant.eskalation_typ === 'email' && tenant.eskalation_ziel
								? tenant.eskalation_ziel
								: resolved.shopEmail;
						escalationLink.href = 'mailto:' + zielEmail;
						escalationLink.textContent = str.escalationEmailLinkText;
						// Siehe Kommentar bei der Erzeugung oben - weiterhin
						// ausgeblendet, falls auch hier kein brauchbares Ziel
						// zustandekommt (kein eskalation_ziel UND kein shopEmail).
						escalationLink.hidden = ! zielEmail;
					}

					// Widget-Titel: ein leerer/fehlender Wert laesst den bereits gesetzten Standardtitel
					// unangetastet, statt ein leeres Label anzuzeigen.
					if ( tenant.chat_widget_titel ) {
						title.textContent = tenant.chat_widget_titel;
						bubbleLabel.textContent = tenant.chat_widget_titel;
					}

					// Abstand nach unten: 0/fehlend/negativ laesst die CSS-Variable auf
					// ihrem Fallback (0px) - kein sichtbarer Unterschied.
					var bottomOffsetPx = parseInt( tenant.chat_widget_bottom_offset_px, 10 );
					if ( bottomOffsetPx && bottomOffsetPx > 0 ) {
						wrapper.style.setProperty( '--kb-widget-bottom-offset', bottomOffsetPx + 'px' );
					}
				} )
				.catch( function () {
					// Bleibt beim mailto-Fallback/Standardtitel - kein sichtbarer
					// Fehler fuer den Kunden.
				} );
		}

		// Siehe Modul-Docstring oben (A17): eine wiederhergestellte Sitzung mit
		// bereits offenem Panel baut den Panel-Inhalt SOFORT, nicht erst beim
		// naechsten Klick - das Panel war in einer fruehereren Sitzung bereits
		// offen, ein spaeterer Klick hat also bereits stattgefunden.
		if ( storedSession && storedSession.panelOpen ) {
			ensurePanelBuilt();
		}
	}

	return widgetApi;
}

export default { init };

// Fuer Tests (Node/jsdom, kein Browser/Build-Step) - gleiches Muster wie das
// bisherige module.exports in chat-widget.js (siehe dortiges Zeilenende).
// Nur die reinen, DOM-freien Funktionen - resolveThemeDesignValues() selbst
// braucht echtes document/getComputedStyle() (siehe jsdom-Test), ist aber
// bereits ein benannter Export (siehe oben), ebenso createRenderers()/
// createKernApiClient()/createConversation(), deshalb hier nicht nochmal
// aufgefuehrt.
export const testExports = {
	parseColorToRgb,
	relativeLuminance,
	contrastRatio,
	deriveOnPrimaryColor,
	deriveLightTint,
	isUsableColor,
	fitPrimaryForContrast,
	deriveTextOnLight,
	deriveBorderOnLight,
	escapeHtml,
	markdownToHtml,
	defaultFormatPrice,
	hasStoredConsent,
	storeConsent,
	loadStoredSession,
	storeSession,
	readSseStream,
	collectSubcategoryIdsFromMessages,
	buildLiveProduktdaten,
	resolveThemeDesignCandidate,
};
