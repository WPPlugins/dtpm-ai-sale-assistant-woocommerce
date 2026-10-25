<?php
/**
 * Zentrale Dashboard-Seite: fasst die vier bisher getrennten wp-admin-Seiten
 * (Einstellungen, Kategorien-Analyse, Kausalketten, Produktabdeckung) als
 * echte, clientseitig umschaltbare Tabs auf EINER Seite zusammen - ersetzt
 * die bisherige, rein optische Verlinkung ueber separate wp-admin-Unterseiten
 * (admin/partials/tab-nav.php, jetzt ungenutzt).
 *
 * Jede der vier admin/*-page.php-Dateien behaelt ihre eigene
 * ki_berater_render_*_page()-Funktion UNVERAENDERT samt eigenem
 * wp_enqueue_script()/wp_localize_script()-Aufruf und eigener
 * current_user_can()/tenant_id-Pruefung - diese Datei ruft alle vier
 * einfach direkt hintereinander auf (statt sie einzeln als
 * add_submenu_page()-Callback zu registrieren) und blendet je nach Tab nur
 * das jeweilige Panel ein. Dadurch laufen zwangslaeufig alle vier
 * enqueue/localize-Aufrufe bei jedem Aufruf dieser Seite mit - keine
 * Codeverschiebung/-duplizierung noetig (insbesondere kein zweiter
 * WooCommerce-Query fuer die Kategorien-Analyse-Daten).
 *
 * Sechster Tab "Hilfe" (Folgeauftrag "Onboarding-Funktionen: Hilfe-Reiter +
 * einfache Guided Tour" TEIL A, admin/help-page.php): rein statischer
 * Inhalt ohne eigenes JS-Bundle, folgt ansonsten demselben
 * Tab-Panel-Muster wie die vier obigen Seiten.
 *
 * Tab-Umschalten: admin/js/tabs.js (neu) - reines Ein-/Ausblenden per
 * hidden-Attribut + data-active auf dem geklickten Trigger, KEIN Eingriff in
 * die vier bestehenden JS-Module. Standard-aktiver Tab: Einstellungen (wie
 * im v0-Mockup, app/page.tsx: useState('settings')). Kein URL-Sync (siehe
 * Auftrag) - rein clientseitiger Zustand, geht bei Reload verloren.
 *
 * Tab-Leiste: 1:1-Klassenketten aus components/ui/tabs.tsx (TabsList/
 * TabsTrigger, "default"-Variante). Der frueher hier vorhandene 5. Tab
 * "A/B-Test & KVP" (deaktivierter "Konzept"-Platzhalter ohne Backend,
 * siehe ARCHITECTURE.md Abschnitt 4.5) ist per explizitem Auftrag
 * entfernt (Folgeauftrag "A/B-Test & KVP-Reiter tatsaechlich entfernen") -
 * NUR die UI-Sichtbarkeit, das zugehoerige Backend (admin/ab_testing.py)
 * bleibt weiterhin deaktiviert (_AB_TESTING_ENABLED = False) bestehen,
 * wird hier nicht geloescht.
 *
 * Aktiver-Tab-Kontrast (Folgeauftrag "Kontrast des aktiven Reiters
 * verbessern"): die Klassenketten "data-active:bg-background
 * data-active:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-sm"
 * unten fehlten bisher komplett gegenueber dem v0-Original
 * (design-reference/components/ui/tabs.tsx, TabsTrigger) - dadurch gab es
 * BISHER GAR KEINEN sichtbaren Unterschied zwischen aktivem und inaktivem
 * Tab (beide blieben bei text-foreground/60 auf bg-muted). Jetzt wie im
 * Original: aktiver Tab bekommt einen weissen Kartenhintergrund
 * (bg-background) + vollen Text-Kontrast (text-foreground statt /60) +
 * dezenten Schatten.
 *
 * Willkommens-Hinweis (Folgeauftrag "Onboarding-Funktionen: Hilfe-Reiter +
 * einfache Guided Tour" TEIL B): rein statisches Markup hier, EIN einmalig
 * schliessbarer Hinweisblock oben im Dashboard, ausserhalb aller
 * Tab-Panels. Anzeige-/Speicherlogik (Einblenden nach dem Uebergang "noch
 * nicht eingerichtet" -> "Eingerichtet ✓" per API-Zugangsdaten-Button ODER
 * "Kauf verbinden", AJAX-Speichern beim Schliessen) lebt bewusst in
 * admin/js/settings.js/admin/settings-page.php, NICHT hier - genau dort
 * liegen bereits BEIDE bestehenden Erfolgs-Callbacks dieser zwei Ausloeser
 * (handleApiSecretSetupClick()/handleKaufVerbindenClick()), siehe dortiger
 * Docblock. Serverseitig bestimmt das nur den Ausgangszustand beim Laden:
 * sichtbar, wenn bereits ein API-Secret hinterlegt ist (derselbe Zustand,
 * den js/settings.js renderApiSecretStatus() als "Eingerichtet ✓" anzeigt)
 * UND der Hinweis noch nie geschlossen wurde - der "Kauf verbinden"-Zustand
 * selbst liegt nur SERVERSEITIG in der Kern-API, WordPress kennt ihn beim
 * Seitenaufruf nicht, deshalb kann dieser zweite Ausloeser nur rein
 * clientseitig (direkt nach einem erfolgreichen Klick, ohne Neuladen)
 * greifen, siehe settings.js.
 *
 * Visueller Stil: Auftrag verlangt "denselben Stil wie der bestehende
 * Einwilligungshinweis im Chat-Widget" (frontend/js/chat-widget.js
 * ".kb-consent"/".kb-consent-accept"). Dessen CSS
 * (frontend/css/chat-widget.css) ist ausschliesslich fuer das
 * Shop-Frontend geladen (eigene CSS-Variablen wie --kb-widget-primary) und
 * hier in wp-admin gar nicht vorhanden - uebertragen wird deshalb die
 * WIRKUNG (auffaellige, umrandete Box mit Text + einem eindeutig
 * beschrifteten Bestaetigungs-Button "Verstanden", genau wie dort
 * "kb-consent-accept"), umgesetzt mit den im Dashboard bereits
 * etablierten Alert-Box-Klassen (siehe z. B.
 * admin/causal-chain-page.php #ki-berater-causal-chain-api-secret-hint)
 * plus einem farbigen linken Rand, der die Box von den uebrigen, neutralen
 * Hinweisboxen abhebt.
 *
 * Dashboard-Banner (Folgeauftrag "auffaelliges, volle Breite umspannendes
 * Banner oberhalb der Reiter-Navigation"): erscheint hier EINMAL ganz oben
 * im Inhaltsbereich, weil diese Datei bereits alle Tab-Panels rendert -
 * dadurch automatisch auf jedem Reiter sichtbar, ohne Code-Duplizierung.
 * (Urspruenglich 5 Reiter, seit dem "Status"-Tab unten sind es 6 - dieser
 * Kommentar zaehlt bewusst nicht mehr die exakte Anzahl mit, um bei
 * kuenftigen Tabs nicht erneut zu veralten.)
 * Bewusst NICHT die mitgelieferten WordPress.org-Store-Banner-Dateien
 * (admin/assets/banner-source.svg / banner-772x250.png / banner-1544x500.png,
 * festes Seitenverhaeltnis ca. 3,09:1 fuer die Store-Eintragsseite) direkt
 * verwendet: dieser Inhaltsbereich ist bis zu max-w-[1500px] breit, aber nur
 * wenige Reiter-Leisten hoch - ein 3,09:1-Bild wuerde bei voller Breite
 * entweder stark verzerrt oder (bei object-fit:cover) im unteren Bereich
 * beschnitten, wo im Original der Marken-Schriftzug sitzt. Stattdessen ein
 * eigenes, schmales SVG (admin/assets/banner-dashboard.svg, Seitenverhaeltnis
 * ca. 10,7:1) in denselben Markenfarben/demselben Icon-Motiv wie die
 * Store-Banner-Datei - als Vektorgrafik ohne feste Pixelhoehe skaliert es
 * bei jeder Bildschirmbreite (WordPress-Seitenmenue ein-/ausgeklappt) verzerrungs-
 * und beschneidungsfrei mit, siehe .kb-dashboard-banner in
 * admin/css/ki-berater-design.css.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function ki_berater_render_dashboard_page() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}

	$tenant_id = get_option( 'ki_berater_tenant_id' );
	if ( ! $tenant_id ) {
		return;
	}

	// Reines Tab-Umschalten (siehe Docblock oben) - unabhaengig von den vier
	// Feature-Skripten, deshalb eigenes, eigenstaendiges Bundle.
	wp_enqueue_script(
		'ki-berater-tabs',
		KI_BERATER_PLUGIN_URL . 'admin/js/tabs.js',
		array(),
		KI_BERATER_VERSION,
		true
	);

	// Willkommens-Hinweis (siehe Docblock oben) - Ausgangszustand beim Laden:
	// sichtbar, wenn bereits ein API-Secret hinterlegt ist (derselbe Zustand
	// wie "Eingerichtet ✓" auf der Einstellungsseite) UND der Hinweis noch
	// nie geschlossen wurde. js/settings.js kann diesen Zustand nach den
	// beiden bestehenden Ausloesern (API-Zugangsdaten einrichten/Kauf
	// verbinden) zusaetzlich OHNE Neuladen einblenden, siehe dortiger
	// Docblock.
	$ki_berater_show_welcome_banner = get_option( 'ki_berater_api_secret' ) && ! get_option( 'ki_berater_willkommen_gezeigt' );
	?>
	<div class="wrap">
		<h1>DT-PM AI Sale Assistant</h1>

		<div class="kb-scope">
			<div class="mx-auto max-w-[1500px] px-4 py-6 sm:px-6">

				<!-- Dashboard-Banner (siehe Docblock oben) - rein dekoratives
				Markenelement, keine eigene JS-Logik/kein eigenes Enqueue noetig. -->
				<img
					src="<?php echo esc_url( KI_BERATER_PLUGIN_URL . 'admin/assets/banner-dashboard.svg' ); ?>"
					alt="<?php echo esc_attr( 'DT-PM AI Sale Assistant' ); ?>"
					class="kb-dashboard-banner"
				/>

				<!-- Willkommens-Hinweis (siehe Docblock oben) - Anzeige-/
				Speicherlogik in js/settings.js, dieses Markup liefert nur
				die statische Huelle + den serverseitig berechneten
				Ausgangszustand. -->
				<div
					id="ki-berater-willkommen-banner"
					class="group/alert relative grid w-full gap-2 rounded-lg border border-l-4 border-l-primary px-4 py-3 text-left text-sm bg-card text-card-foreground mb-6"
					style="<?php echo $ki_berater_show_welcome_banner ? '' : 'display:none;'; ?>"
				>
					<p class="font-medium"><?php esc_html_e( 'Welcome to DT-PM AI Sale Assistant! 👋', 'dtpm-ai-sale-assistant-woocommerce' ); ?></p>
					<p>
						<?php esc_html_e( 'To get your chat assistant ready for your customers, we recommend going through these steps in order:', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</p>
					<ol class="list-decimal pl-5">
						<li><?php esc_html_e( 'Category Analysis', 'dtpm-ai-sale-assistant-woocommerce' ); ?></li>
						<li><?php esc_html_e( 'Causal Chains', 'dtpm-ai-sale-assistant-woocommerce' ); ?></li>
						<li><?php esc_html_e( 'Product Coverage', 'dtpm-ai-sale-assistant-woocommerce' ); ?></li>
					</ol>
					<p>
						<?php
						printf(
							/* translators: %s: "Help" tab link */
							esc_html__( 'You can find a detailed explanation of each step in the %s.', 'dtpm-ai-sale-assistant-woocommerce' ),
							'<button type="button" class="ki-berater-tab-trigger text-primary underline-offset-4 hover:underline font-medium" data-tab-target="ki-berater-tab-panel-help">'
							. esc_html__( 'Help tab', 'dtpm-ai-sale-assistant-woocommerce' )
							. '</button>'
						);
						?>
					</p>
					<div>
						<button
							type="button"
							id="ki-berater-willkommen-banner-close"
							class="button button-primary"
						><?php esc_html_e( 'Got it', 'dtpm-ai-sale-assistant-woocommerce' ); ?></button>
					</div>
				</div>

				<!-- DT-72 Abschnitt 2 (siehe
				VORSCHLAG-DT-72-avv-zustimmung-backoffice-2026-10-11.md):
				Nachhol-Banner fuer eine bereits verbundene Installation, die
				die aktuelle AVV-Fassung noch nicht bestaetigt hat - gleicher
				visueller Stil wie der Willkommens-Hinweis oben. IMMER
				gerendert, aber per Default versteckt (anders als der
				Willkommens-Hinweis oben: dessen Ausgangszustand kommt aus
				einer LOKALEN wp_options-Spalte, hier gibt es keinen
				aequivalenten lokalen Wert - die Kern-API ist die einzige
				Quelle, ob eine Zustimmung noch fehlt). js/settings.js blendet
				es ein, NACHDEM die bereits bestehende GET /tenants/me-Antwort
				(loadState(), fuer die Verbindungsstatus-Karte ohnehin bei
				JEDEM Laden abgerufen) avv_zustimmung_erforderlich=true
				meldet - bewusst KEIN zusaetzlicher, eigener Kern-API-Aufruf
				nur fuer dieses Banner. Der Chat laeuft waehrenddessen normal
				weiter (Entscheidung DT 11.10.2026), dies ist reine
				Erinnerung, keine Sperre. #ki-berater-avv-banner-text bleibt
				LEER im Markup - js/settings.js befuellt ihn (Praefix + rohe
				Fassungsnummer + Suffix, siehe dortige STR_AVV_BANNER_*-Strings,
				gleiches Zusammensetzungs-Prinzip wie ueberall sonst in dieser
				Datei statt eines serverseitigen printf(), die Fassungsnummer
				ist erst nach der Antwort bekannt). -->
				<div
					id="ki-berater-avv-banner"
					class="group/alert relative grid w-full gap-2 rounded-lg border border-l-4 border-l-primary px-4 py-3 text-left text-sm bg-card text-card-foreground mb-6"
					style="display:none;"
				>
					<p id="ki-berater-avv-banner-text" class="font-medium"></p>
					<p>
						<?php esc_html_e( 'Your chat widget keeps working in the meantime - this is just a reminder.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</p>
					<div>
						<button
							type="button"
							id="ki-berater-avv-banner-button"
							class="button button-primary"
						><?php esc_html_e( 'I agree', 'dtpm-ai-sale-assistant-woocommerce' ); ?></button>
						<span id="ki-berater-avv-banner-status"></span>
					</div>
				</div>

				<nav
					class="ki-berater-tabs-list group/tabs-list inline-flex w-fit items-center justify-center rounded-lg bg-muted p-[3px] text-muted-foreground mb-6"
					data-variant="default"
					aria-label="<?php esc_attr_e( 'DT-PM AI Sale Assistant sections', 'dtpm-ai-sale-assistant-woocommerce' ); ?>"
				>
					<button
						type="button"
						class="ki-berater-tab-trigger relative inline-flex h-[calc(100%-1px)] items-center justify-center gap-1.5 rounded-md border border-transparent px-3 py-1 text-sm font-medium whitespace-nowrap text-foreground/60 transition-all hover:text-foreground data-active:bg-background data-active:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-sm"
						data-tab-target="ki-berater-tab-panel-settings"
						data-active="true"
					>
						<?php esc_html_e( 'Settings', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</button>
					<!-- Fund DT (25.10.2026, Plugin 1.4.0 im Testshop): die drei
					Service-Agent-Karten standen bisher am Ende der langen
					Einstellungen-Seite - eigener Reiter, admin/service-agent-page.php,
					gleiches Tab-Prinzip wie die uebrigen fuenf. -->
					<button
						type="button"
						class="ki-berater-tab-trigger relative inline-flex h-[calc(100%-1px)] items-center justify-center gap-1.5 rounded-md border border-transparent px-3 py-1 text-sm font-medium whitespace-nowrap text-foreground/60 transition-all hover:text-foreground data-active:bg-background data-active:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-sm"
						data-tab-target="ki-berater-tab-panel-service-agent"
					>
						<?php esc_html_e( 'Service Agent', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</button>
					<button
						type="button"
						class="ki-berater-tab-trigger relative inline-flex h-[calc(100%-1px)] items-center justify-center gap-1.5 rounded-md border border-transparent px-3 py-1 text-sm font-medium whitespace-nowrap text-foreground/60 transition-all hover:text-foreground data-active:bg-background data-active:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-sm"
						data-tab-target="ki-berater-tab-panel-status"
					>
						<?php esc_html_e( 'Status', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</button>
					<button
						type="button"
						class="ki-berater-tab-trigger relative inline-flex h-[calc(100%-1px)] items-center justify-center gap-1.5 rounded-md border border-transparent px-3 py-1 text-sm font-medium whitespace-nowrap text-foreground/60 transition-all hover:text-foreground data-active:bg-background data-active:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-sm"
						data-tab-target="ki-berater-tab-panel-categories"
					>
						<?php esc_html_e( 'Category Analysis', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</button>
					<button
						type="button"
						class="ki-berater-tab-trigger relative inline-flex h-[calc(100%-1px)] items-center justify-center gap-1.5 rounded-md border border-transparent px-3 py-1 text-sm font-medium whitespace-nowrap text-foreground/60 transition-all hover:text-foreground data-active:bg-background data-active:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-sm"
						data-tab-target="ki-berater-tab-panel-causal-chain"
					>
						<?php esc_html_e( 'Causal Chains', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</button>
					<button
						type="button"
						class="ki-berater-tab-trigger relative inline-flex h-[calc(100%-1px)] items-center justify-center gap-1.5 rounded-md border border-transparent px-3 py-1 text-sm font-medium whitespace-nowrap text-foreground/60 transition-all hover:text-foreground data-active:bg-background data-active:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-sm"
						data-tab-target="ki-berater-tab-panel-content"
					>
						<?php esc_html_e( 'Product Coverage', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</button>
					<button
						type="button"
						class="ki-berater-tab-trigger relative inline-flex h-[calc(100%-1px)] items-center justify-center gap-1.5 rounded-md border border-transparent px-3 py-1 text-sm font-medium whitespace-nowrap text-foreground/60 transition-all hover:text-foreground data-active:bg-background data-active:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-sm"
						data-tab-target="ki-berater-tab-panel-help"
					>
						<?php esc_html_e( 'Help', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</button>
				</nav>

				<div id="ki-berater-tab-panel-settings" class="ki-berater-tab-panel">
					<?php ki_berater_render_settings_page(); ?>
				</div>
				<div id="ki-berater-tab-panel-service-agent" class="ki-berater-tab-panel" hidden>
					<?php ki_berater_render_service_agent_page(); ?>
				</div>
				<div id="ki-berater-tab-panel-status" class="ki-berater-tab-panel" hidden>
					<?php ki_berater_render_status_page(); ?>
				</div>
				<div id="ki-berater-tab-panel-categories" class="ki-berater-tab-panel" hidden>
					<?php ki_berater_render_category_analysis_page(); ?>
				</div>
				<div id="ki-berater-tab-panel-causal-chain" class="ki-berater-tab-panel" hidden>
					<?php ki_berater_render_causal_chain_page(); ?>
				</div>
				<div id="ki-berater-tab-panel-content" class="ki-berater-tab-panel" hidden>
					<?php ki_berater_render_content_page(); ?>
				</div>
				<div id="ki-berater-tab-panel-help" class="ki-berater-tab-panel" hidden>
					<?php ki_berater_render_help_page(); ?>
				</div>

			</div>
		</div>
	</div>
	<?php
}
