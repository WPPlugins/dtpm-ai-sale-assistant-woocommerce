<?php
/**
 * Service-Agent-Einstellungen in einem eigenen Tab: die drei
 * Service-Agent-Karten (Service-Richtlinien, Sendungsnummer-Fallback,
 * MCP-Bruecke) - eigener Reiter in admin/dashboard-page.php (siehe dortige
 * Tab-Liste), damit die Einstellungen-Seite nicht zu lang wird.
 *
 * Bewusst KEIN eigenes wp_enqueue_script()/wp_localize_script() hier - das
 * bestehende admin/js/settings.js (inkl. aller fuer diese drei Karten
 * benoetigten Nonces/Strings) wird weiterhin von
 * ki_berater_render_settings_page() (admin/settings-page.php) geladen, die
 * bei JEDEM Seitenaufruf unbedingt mitlaeuft (siehe dashboard-page.php -
 * ALLE Tab-Panels werden serverseitig gerendert, nur per CSS/JS
 * ein-/ausgeblendet, siehe admin/js/tabs.js). Die Event-Listener in
 * settings.js finden ihre Elemente ueber document.getElementById()/
 * querySelectorAll() unabhaengig davon, in welchem Tab-Panel sie stehen.
 *
 * Liefert NUR den Karteninhalt (ohne aeussere wrap/h1-Huelle) - wird von
 * admin/dashboard-page.php innerhalb des Tab-Panels "Service Agent"
 * aufgerufen, gleiches Prinzip wie admin/status-page.php.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit; // Kein Direktzugriff.
}

function ki_berater_render_service_agent_page() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}

	$tenant_id = get_option( 'ki_berater_tenant_id' );
	if ( ! $tenant_id ) {
		return;
	}
	?>
	<div class="grid gap-6 lg:grid-cols-2">

		<!-- Card: Service-Richtlinien (lg:col-span-2) - eigener
		"Richtlinien speichern"-Button, ANDERER Endpunkt als der globale
		"Speichern"-Button (reines WP-AJAX, siehe
		ki_berater_ajax_save_richtlinien_seiten() in admin/settings-page.php) -
		speichert NUR die Seitenzuordnung lokal (WordPress-Seiten-IDs haben
		fuer die Kern-API keine Bedeutung), der eigentliche Text wird
		serverseitig per save_post-Hook/taeglichem Cron synchronisiert, siehe
		admin/richtlinien-sync.php. -->
		<div
			data-slot="card"
			class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl lg:col-span-2"
		>
			<div
				data-slot="card-header"
				class="group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)"
			>
				<h2 data-slot="card-title" class="text-base leading-snug font-medium group-data-[size=sm]/card:text-sm">
					<?php esc_html_e( 'Service Assistant Policies', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
				</h2>
				<p data-slot="card-description" class="text-sm text-muted-foreground">
					<?php esc_html_e( 'Pick the pages on your site that answer shipping, returns, withdrawal and payment questions - their text is kept in sync automatically.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
				</p>
			</div>
			<div data-slot="card-content" class="px-(--card-spacing) space-y-4">
				<?php
				$ki_berater_richtlinien_seiten = get_option( 'ki_berater_richtlinien_seiten', array() );
				if ( ! is_array( $ki_berater_richtlinien_seiten ) ) {
					$ki_berater_richtlinien_seiten = array();
				}
				$ki_berater_richtlinien_labels = array(
					'versand'  => __( 'Shipping', 'dtpm-ai-sale-assistant-woocommerce' ),
					'retoure'  => __( 'Returns', 'dtpm-ai-sale-assistant-woocommerce' ),
					'widerruf' => __( 'Withdrawal', 'dtpm-ai-sale-assistant-woocommerce' ),
					'zahlung'  => __( 'Payment', 'dtpm-ai-sale-assistant-woocommerce' ),
					'faq'      => __( 'FAQ', 'dtpm-ai-sale-assistant-woocommerce' ),
				);
				foreach ( $ki_berater_richtlinien_labels as $ki_berater_seiten_typ => $ki_berater_label ) :
					?>
					<div>
						<label for="ki-berater-settings-richtlinien-<?php echo esc_attr( $ki_berater_seiten_typ ); ?>" class="mb-1.5 block text-sm font-medium">
							<?php echo esc_html( $ki_berater_label ); ?>
						</label>
						<?php
						// Plugin Check (WordPress.Security.EscapeOutput.OutputNotEscaped):
						// wp_dropdown_pages() echot standardmaessig direkt - der
						// Scanner erkennt das nicht als bereits escaped, obwohl die
						// Funktion selbst intern escaped. 'echo' => 0 + wp_kses()
						// mit einer expliziten select/option-Erlaubnisliste statt
						// des direkten Echos.
						echo wp_kses(
							wp_dropdown_pages(
								array(
									'name'              => 'ki-berater-settings-richtlinien-' . $ki_berater_seiten_typ,
									'id'                => 'ki-berater-settings-richtlinien-' . $ki_berater_seiten_typ,
									'class'             => 'flex h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm',
									'selected'          => isset( $ki_berater_richtlinien_seiten[ $ki_berater_seiten_typ ] ) ? (int) $ki_berater_richtlinien_seiten[ $ki_berater_seiten_typ ] : 0,
									'show_option_none'  => __( '— Not configured —', 'dtpm-ai-sale-assistant-woocommerce' ),
									'option_none_value' => '0',
									'echo'              => 0,
								)
							),
							array(
								'select' => array(
									'name'  => true,
									'id'    => true,
									'class' => true,
								),
								'option' => array(
									'value'    => true,
									'selected' => true,
								),
							)
						);
						?>
					</div>
				<?php endforeach; ?>
			</div>
			<div data-slot="card-footer" class="flex items-center gap-3 rounded-b-xl border-t bg-muted/50 p-(--card-spacing)">
				<button
					type="button"
					id="ki-berater-settings-richtlinien-save-button"
					class="button button-primary group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/80 h-8 gap-1.5 px-2.5"
				>
					<?php esc_html_e( 'Save page selection', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
				</button>
				<span id="ki-berater-settings-richtlinien-status" class="text-sm text-muted-foreground"></span>
			</div>
		</div>

		<!-- Card: Sendungsnummer-Meta-Key (lg:col-span-2) - eigener
		"Speichern"-Button, ANDERER Endpunkt als der globale "Speichern"-
		Button (reines WP-AJAX, siehe
		ki_berater_ajax_save_sendungsnummer_meta_key() in
		admin/settings-page.php) - rein lokale Shop-Konfiguration, keine
		Bedeutung fuer die Kern-API. -->
		<div
			data-slot="card"
			class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl lg:col-span-2"
		>
			<div
				data-slot="card-header"
				class="group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)"
			>
				<h2 data-slot="card-title" class="text-base leading-snug font-medium group-data-[size=sm]/card:text-sm">
					<?php esc_html_e( 'Shipment Tracking', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
				</h2>
				<p data-slot="card-description" class="text-sm text-muted-foreground">
					<?php esc_html_e( 'The assistant automatically checks the official WooCommerce Shipment Tracking format. If your shipping plugin stores tracking numbers differently, enter its order meta key here as a fallback.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
				</p>
			</div>
			<div data-slot="card-content" class="px-(--card-spacing) space-y-4">
				<div>
					<label for="ki-berater-settings-sendungsnummer-meta-key-input" class="mb-1.5 block text-sm font-medium">
						<?php esc_html_e( 'Custom tracking number meta key (optional)', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</label>
					<input
						type="text"
						id="ki-berater-settings-sendungsnummer-meta-key-input"
						class="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none placeholder:text-muted-foreground md:text-sm"
						placeholder="_tracking_number"
						autocomplete="off"
						value="<?php echo esc_attr( get_option( 'ki_berater_sendungsnummer_meta_key', '' ) ); ?>"
					/>
				</div>
			</div>
			<div data-slot="card-footer" class="flex items-center gap-3 rounded-b-xl border-t bg-muted/50 p-(--card-spacing)">
				<button
					type="button"
					id="ki-berater-settings-sendungsnummer-meta-key-save-button"
					class="button button-primary group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/80 h-8 gap-1.5 px-2.5"
				>
					<?php esc_html_e( 'Save tracking key', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
				</button>
				<span id="ki-berater-settings-sendungsnummer-meta-key-status" class="text-sm text-muted-foreground"></span>
			</div>
		</div>

		<!-- Card: MCP-Bruecke (lg:col-span-2)
		- EIGENER Schluessel je Mandant, direkt gegen die Kern-API
		(POST/DELETE /tenants/{tenant_id}/mcp-bruecke-schluessel...,
		admin/mcp_bridge.py), mit X-Tenant-Secret-Header wie
		handleStartTestmonatClick() in js/settings.js (bereits bekannte
		tenant_id, kein Henne-Ei-Problem wie bei der Ersteinrichtung des
		api_secret selbst) - KEIN WP-AJAX-Umweg, der Schluessel wird NICHT in
		wp_options gespeichert (anders als api_secret): er ist fuer die
		MCP-Bruecke selbst bestimmt (wird in einen MCP-Client eingetragen),
		nicht fuer Aufrufe DIESES Plugins. Der Klartext erscheint GENAU EINMAL,
		direkt nach dem Erzeugen (js/settings.js
		handleMcpBrueckeSchluesselErzeugenClick()) - danach nur noch der
		Status ("Key active ✓"/"No key generated yet"), NIE wieder der Wert
		(gleiches Anzeige-Prinzip wie beim BYOK-Schluesselfeld). -->
		<div
			data-slot="card"
			class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl lg:col-span-2"
		>
			<div
				data-slot="card-header"
				class="group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)"
			>
				<h2 data-slot="card-title" class="text-base leading-snug font-medium group-data-[size=sm]/card:text-sm">
					<?php esc_html_e( 'MCP Bridge', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
				</h2>
				<p data-slot="card-description" class="text-sm text-muted-foreground">
					<?php esc_html_e( 'Let an MCP-capable AI client (e.g. Claude) read and change these settings on your behalf. Generate a key below and enter it as a Bearer token in your MCP client.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
				</p>
				<p class="text-sm text-muted-foreground">
					<?php esc_html_e( 'On WordPress 6.9 or later, the same tools are also available as WordPress abilities: with the official MCP Adapter plugin, an MCP client can log in as an administrator of this site instead of using this key.', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
				</p>
			</div>
			<div data-slot="card-content" class="px-(--card-spacing) space-y-3">
				<div class="flex items-center justify-between gap-4 text-sm">
					<span class="text-muted-foreground"><?php esc_html_e( 'Bridge key', 'dtpm-ai-sale-assistant-woocommerce' ); ?></span>
					<span class="flex items-center gap-2">
						<span id="ki-berater-settings-mcp-bruecke-status" class="text-xs"></span>
						<button
							type="button"
							id="ki-berater-settings-mcp-bruecke-revoke-button"
							class="button inline-flex shrink-0 items-center justify-center rounded-lg border border-input bg-transparent text-sm font-medium whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 h-8 gap-1.5 px-2.5"
							style="display:none;"
						>
							<?php esc_html_e( 'Revoke key', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
						</button>
						<button
							type="button"
							id="ki-berater-settings-mcp-bruecke-erzeugen-button"
							class="button button-primary group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/80 h-8 gap-1.5 px-2.5"
						>
							<?php esc_html_e( 'Generate key', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
						</button>
					</span>
				</div>
				<div id="ki-berater-settings-mcp-bruecke-neuer-schluessel-row" style="display:none;">
					<label for="ki-berater-settings-mcp-bruecke-neuer-schluessel-input" class="mb-1.5 block text-sm font-medium">
						<?php esc_html_e( 'New key - copy it now, it will not be shown again:', 'dtpm-ai-sale-assistant-woocommerce' ); ?>
					</label>
					<input
						type="text"
						id="ki-berater-settings-mcp-bruecke-neuer-schluessel-input"
						class="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base font-mono transition-colors outline-none md:text-sm"
						readonly="readonly"
						onclick="this.select();"
					/>
				</div>
			</div>
		</div>

	</div>
	<?php
}
