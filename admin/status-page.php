<?php
/**
 * Folgeauftrag "Status-Tab (Tarif + Guthaben) und Upgrade-/Nachkauf-
 * Verlinkung" (26.09.2026): eigener, dedizierter Tab fuer den aktuellen
 * Tarif-/Guthaben-Stand PLUS ausgehende Verlinkung zum Upgraden/Nachkaufen -
 * beides gab es bisher NICHT im Plugin (die Einstellungsseite zeigt
 * Tarifstufe/Guthaben zwar bereits an, aber ohne Katalogauslastung und ohne
 * einen Upgrade-Weg fuer bezahlte Tarife, siehe Auftrag). Datenquelle:
 * GET /tenants/me (admin/tenant_registration.py, jetzt zusaetzlich mit
 * verarbeitete_vaterprodukte/vaterprodukt_obergrenze/einkaufskanal/
 * tarif_upgrade_url) + POST /tenants/guthaben-stand (admin/guthaben.py,
 * jetzt kanal-bewusste aufladen_url) - reine Anzeige, KEIN eingebetteter
 * Checkout (Kapselungsregel: keine Zahlungslogik im Plugin), nur
 * Verlinkung nach draussen, passend zur bestehenden "Kauf verbinden"-
 * Architektur (settings-page.php).
 *
 * Kanal-Routing (dt-pm.eu vs. WooCommerce Marketplace): bis zum Auftrag
 * "Billing-API-Umstellung fuer Marketplace-konformen Kaufweg" (01.10.2026)
 * passierte das AUSSCHLIESSLICH serverseitig (tarif_upgrade_url/aufladen_url
 * waren bereits die fertig aufgeloeste Ziel-URL, dieses PHP/JS wusste nichts
 * von den beiden Kaufkanaelen selbst). Seit diesem Auftrag kaufen
 * Marketplace-Mandanten (tenants.woocommerce_vertrags_id) ausschliesslich
 * ueber die WooCommerce-Billing-API statt ueber dt-pm.eu - js/status.js
 * liest dafuer state.einkaufskanal (GET /tenants/me) und loest bei diesen
 * beiden Links je nach Kanal entweder weiterhin einen einfachen <a href>
 * (dt-pm.eu, unveraendert) oder einen eigenen, erst beim Klick aufgerufenen
 * Endpunkt aus (siehe js/status.js setzeLinkZiel()/handleMarketplaceLinkClick(),
 * admin/tenant_registration.py tarif_upgrade_link()/guthaben_aufladen_link()).
 *
 * Guthaben-Karte NUR bei tarifstufe='free' sichtbar - identisches Prinzip
 * wie settings-page.php/js/settings.js renderGuthabenStatus() (Guthaben
 * wirkt ausschliesslich als Verlaengerung der Gratis-Stufe, siehe
 * core/tracking/guthaben.py Docstring).
 *
 * Liefert NUR den Karteninhalt (ohne aeussere wrap/h1-Huelle) - wird von
 * admin/dashboard-page.php als eigenes Tab-Panel eingebunden, siehe dort.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function ki_berater_render_status_page() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}

	$tenant_id = get_option( 'ki_berater_tenant_id' );
	if ( ! $tenant_id ) {
		return;
	}

	wp_enqueue_script(
		'ki-berater-status',
		KI_BERATER_PLUGIN_URL . 'admin/js/status.js',
		array(),
		KI_BERATER_VERSION,
		true
	);

	wp_localize_script(
		'ki-berater-status',
		'kiBeraterStatusConfig',
		array(
			'apiUrl'    => KI_BERATER_API_URL,
			'tenantId'  => $tenant_id,
			'apiSecret' => get_option( 'ki_berater_api_secret' ),
			'strings'   => array(
				'loading'                  => __( 'Loading your plan status...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'loadFailedPrefix'         => __( 'Plan status could not be loaded: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'productsProcessedOfLimit' => __( '{count} of {limit} products processed', 'dtpm-ai-sale-assistant-woocommerce' ),
				'productsProcessedNoLimit' => __( '{count} products processed', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Folgeauftrag "Echte Durchsetzung der bezahlten Tarifgrenzen +
				// Downgrade-Moeglichkeit": {limit} wird durch js/status.js
				// ersetzt - nur fuer bezahlte Tarife gezeigt (siehe dort,
				// renderKatalogAuslastung()), Free hat keinen harten Stopp.
				'limitReachedWarning'      => __( 'You have reached your plan\'s limit of {limit} products - new products will not be processed for AI-powered advice until you upgrade. Products already processed remain fully usable.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'guthabenTemplate'         => __( '{uebrig} of {gekauft} purchased conversations remaining', 'dtpm-ai-sale-assistant-woocommerce' ),
				'upgradeButton'            => __( 'Upgrade plan', 'dtpm-ai-sale-assistant-woocommerce' ),
				'topUpButton'              => __( 'Top up conversation credit', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Auftrag "Billing-API-Umstellung fuer Marketplace-konformen
				// Kaufweg" (01.10.2026): nur fuer Marketplace-Mandanten
				// sichtbar (siehe js/status.js handleMarketplaceLinkClick()) -
				// dt-pm.eu-Mandanten sehen weiterhin den unveraenderten,
				// einfachen Link ohne eigene Ladezustaende.
				'billingLinkLoading'       => __( 'Redirecting you to WooCommerce.com...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'billingLinkFailedPrefix'  => __( 'This could not be started right now: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Auftrag "Drei Billing-API-Entscheidungen..." (01.10.2026) Teil 1.
				'cancelButton'             => __( 'Cancel subscription', 'dtpm-ai-sale-assistant-woocommerce' ),
				'cancelConfirmPrompt'      => __( 'Cancel your subscription? It stays active until the end of the already paid period, then your store falls back to the free tier.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'cancelInProgress'         => __( 'Cancelling...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'cancelFailedPrefix'       => __( 'This could not be cancelled right now: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'cancelSucceeded'          => __( 'Your subscription has been cancelled. It stays active until the end of the already paid period.', 'dtpm-ai-sale-assistant-woocommerce' ),
				// Auftrag "Drei Billing-API-Entscheidungen..." (01.10.2026) Teil 2.
				'kanalwechselConfirmPrompt' => __( 'Switch to dt-pm.eu? You will receive a voucher code for the remaining time on your current plan, to use on your next dt-pm.eu purchase. Your WooCommerce Marketplace subscription keeps running until you redeem it and connect the new dt-pm.eu license key.', 'dtpm-ai-sale-assistant-woocommerce' ),
				'kanalwechselInProgress'    => __( 'Requesting your voucher...', 'dtpm-ai-sale-assistant-woocommerce' ),
				'kanalwechselFailedPrefix'  => __( 'This could not be started right now: ', 'dtpm-ai-sale-assistant-woocommerce' ),
				'kanalwechselSucceededTemplate' => __( 'Voucher code: {code}. Redeem it on dt-pm.eu: {link}', 'dtpm-ai-sale-assistant-woocommerce' ),
				'kanalwechselHinweisText'   => __( 'Your account now runs via dt-pm.eu instead of the WooCommerce Marketplace.', 'dtpm-ai-sale-assistant-woocommerce' ),
			),
		)
	);
	?>
	<div class="grid gap-6 lg:grid-cols-2">

		<div
			id="ki-berater-status-error-message"
			class="group/alert relative col-span-full grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground"
			style="display:none;"
		></div>

		<!-- Auftrag "Drei Billing-API-Entscheidungen..." (01.10.2026) Teil 2,
		Punkt 2: nur sichtbar bei kanalwechsel_hinweis_aktiv=true (js/status.js
		renderKanalwechselHinweis()) - quittierbar ueber den Knopf darin (PATCH
		/tenants/settings). -->
		<div
			id="ki-berater-status-kanalwechsel-hinweis"
			class="group/alert relative col-span-full grid w-full gap-2 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground"
			style="display:none;"
		>
			<span id="ki-berater-status-kanalwechsel-hinweis-text"></span>
			<div>
				<button
					type="button"
					id="ki-berater-status-kanalwechsel-hinweis-dismiss"
					class="button button-secondary"
				><?php esc_html_e( 'Got it', 'dtpm-ai-sale-assistant-woocommerce' ); ?></button>
			</div>
		</div>

		<!-- Card: Aktueller Tarif -->
		<div
			data-slot="card"
			class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl"
		>
			<div
				data-slot="card-header"
				class="group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)"
			>
				<h2 data-slot="card-title" class="text-base leading-snug font-medium group-data-[size=sm]/card:text-sm">
					<?php esc_html_e( 'Your Plan', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
				</h2>
			</div>
			<div data-slot="card-content" class="px-(--card-spacing) space-y-4">
				<div class="flex items-center justify-between gap-4 border-b pb-3 text-sm last:border-0 last:pb-0">
					<span class="text-muted-foreground"><?php esc_html_e( 'Pricing Tier', 'dtpm-ai-sale-assistant-woocommerce' ); ?></span>
					<span id="ki-berater-status-tarifstufe-value" class="font-mono text-xs"></span>
				</div>
				<div class="flex items-center justify-between gap-4 border-b pb-3 text-sm last:border-0 last:pb-0">
					<span class="text-muted-foreground"><?php esc_html_e( 'Catalog Usage', 'dtpm-ai-sale-assistant-woocommerce' ); ?></span>
					<span id="ki-berater-status-katalog-value" class="font-mono text-xs"></span>
				</div>
				<!-- Nur sichtbar bei tarifstufe!='free' UND verarbeitete_vaterprodukte
				>= Obergrenze (siehe js/status.js renderKatalogAuslastung()).
				Folgeauftrag "Echte Durchsetzung der bezahlten Tarifgrenzen +
				Downgrade-Moeglichkeit" (26.09.2026): admin/content.py
				process_all_products() lehnt neue Produkte oberhalb dieser
				Grenze jetzt TATSAECHLICH ab (echter harter Stopp, kein
				automatisches Nachholen wie beim Free-Tarif) - dieser Hinweis
				ist deshalb keine Vermutung mehr, sondern beschreibt einen
				real greifenden Zustand. -->
				<div
					id="ki-berater-status-near-limit-warning"
					class="group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground"
					style="display:none;"
				></div>
				<div class="flex items-center gap-2">
					<a
						id="ki-berater-status-upgrade-link"
						href="https://dt-pm.eu/"
						target="_blank"
						rel="noopener noreferrer"
						class="button button-primary"
					><?php esc_html_e( 'Upgrade plan', 'dtpm-ai-sale-assistant-woocommerce' ); ?></a>
					<!-- Auftrag "Drei Billing-API-Entscheidungen..." (01.10.2026) Teil 1:
					nur sichtbar, solange abo_status='aktiv' ist (js/status.js
					renderTarifKarte()) - ohne laufendes bezahltes Abo gibt es nichts
					zu kuendigen. -->
					<a
						id="ki-berater-status-cancel-link"
						href="https://dt-pm.eu/"
						target="_blank"
						rel="noopener noreferrer"
						class="button button-secondary"
						style="display:none;"
					><?php esc_html_e( 'Cancel subscription', 'dtpm-ai-sale-assistant-woocommerce' ); ?></a>
					<!-- Auftrag "Drei Billing-API-Entscheidungen..." (01.10.2026)
					Teil 2, Punkt 3: nur fuer aktive Marketplace-Mandanten sichtbar
					(js/status.js renderTarifKarte()) - der EINE bewusst vorgesehene
					Wechselweg (siehe admin/tenant_registration.py
					kanalwechsel_zu_dtpm()-Docstring). -->
					<a
						id="ki-berater-status-kanalwechsel-link"
						href="#"
						class="button button-secondary"
						style="display:none;"
					><?php esc_html_e( 'Switch to dt-pm.eu', 'dtpm-ai-sale-assistant-woocommerce' ); ?></a>
				</div>
				<div
					id="ki-berater-status-cancel-confirmation"
					class="group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground"
					style="display:none;"
				></div>
				<div
					id="ki-berater-status-kanalwechsel-result"
					class="group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm bg-card text-card-foreground"
					style="display:none;"
				></div>
			</div>
		</div>

		<!-- Card: Gespraechsguthaben - nur bei tarifstufe='free' sichtbar
		(js/status.js), identisches Prinzip wie settings-page.php. -->
		<div
			id="ki-berater-status-guthaben-card"
			data-slot="card"
			class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl"
			style="display:none;"
		>
			<div
				data-slot="card-header"
				class="group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)"
			>
				<h2 data-slot="card-title" class="text-base leading-snug font-medium group-data-[size=sm]/card:text-sm">
					<?php esc_html_e( 'Conversation Credit', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
				</h2>
			</div>
			<div data-slot="card-content" class="px-(--card-spacing) space-y-4">
				<div class="flex items-center justify-between gap-4 text-sm">
					<span class="text-muted-foreground"><?php esc_html_e( 'Remaining', 'dtpm-ai-sale-assistant-woocommerce' ); ?></span>
					<span id="ki-berater-status-guthaben-value" class="font-mono text-xs"></span>
				</div>
				<div class="flex items-center gap-2">
					<!-- Nachtrag "USD-Preisliste fuer Billing-API-Umstellung"
					(01.10.2026): NUR fuer einkaufskanal='woocommerce_marketplace'
					sichtbar (js/status.js setzeLinkZiel()) - die vier Paketgroessen
					entsprechen admin/tenant_registration.py
					_GUTHABEN_MARKETPLACE_PAKETE. dt-pm.eu-Mandanten sehen dieses
					Auswahlfeld nie, waehlen ihre Paketgroesse weiterhin auf der
					dt-pm.eu-Seite selbst. -->
					<select
						id="ki-berater-status-guthaben-paket-auswahl"
						style="display:none;"
					>
						<option value="250"><?php esc_html_e( '250 conversations', 'dtpm-ai-sale-assistant-woocommerce' ); ?></option>
						<option value="1000"><?php esc_html_e( '1,000 conversations', 'dtpm-ai-sale-assistant-woocommerce' ); ?></option>
						<option value="5000"><?php esc_html_e( '5,000 conversations', 'dtpm-ai-sale-assistant-woocommerce' ); ?></option>
						<option value="20000"><?php esc_html_e( '20,000 conversations', 'dtpm-ai-sale-assistant-woocommerce' ); ?></option>
					</select>
					<a
						id="ki-berater-status-topup-link"
						href="https://dt-pm.eu/"
						target="_blank"
						rel="noopener noreferrer"
						class="button button-secondary"
					><?php esc_html_e( 'Top up conversation credit', 'dtpm-ai-sale-assistant-woocommerce' ); ?></a>
				</div>
			</div>
		</div>

	</div>
	<?php
}
