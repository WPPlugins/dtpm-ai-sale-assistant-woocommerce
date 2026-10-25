<?php
/**
 * Hilfe-Seite (Folgeauftrag "Onboarding-Funktionen: Hilfe-Reiter + einfache
 * Guided Tour" TEIL A, heute in ARCHITECTURE.md dokumentiert): sechster
 * Tab neben Einstellungen/Kategorien-Analyse/Kausalketten/Produktabdeckung,
 * siehe admin/dashboard-page.php.
 *
 * Rein statischer Inhalt, KEIN AJAX, KEIN eigenes JS-Bundle - anders als die
 * uebrigen fuenf admin/*-page.php-Dateien gibt es hier nichts zu laden oder
 * zu speichern. Der Text wurde als Markdown-Entwurf verfasst und dem
 * Haendler zur Durchsicht vorgelegt (siehe Chat-Verlauf), dann EINMALIG von
 * Hand in dieses statische Markup uebertragen - bewusst KEIN
 * Markdown-Parser als neue Laufzeit-Abhaengigkeit (Auftrag: "KEIN
 * Runtime-Markdown-Parser als neue Abhaengigkeit").
 *
 * Abschnitt "Support" bleibt bewusst ein reiner Platzhalter ("Coming soon")
 * - die eigentliche Support-Loesung wird separat mit dem DT-Consent-Team
 * abgestimmt (Auftrag: hier NICHT vorwegnehmen).
 *
 * Section-IDs (ki-berater-help-section-*) dienen ausschliesslich dem
 * Playwright-Test (tests-e2e/specs/help.spec.ts) als stabile Anker - keine
 * fachliche Bedeutung.
 *
 * Liefert NUR den Karteninhalt (ohne die aeussere wrap/h1-Seitenhuelle) -
 * wird von admin/dashboard-page.php als Tab-Panel eingebunden, gleiches
 * Prinzip wie bei den anderen vier Seiten (siehe dortiger Docblock).
 *
 * Design-System: gleiche Card-Klassenkette (components/ui/card.tsx) wie in
 * admin/settings-page.php, damit der neue Tab sich optisch nicht vom Rest
 * des Dashboards unterscheidet.
 *
 * Folgeauftrag "Umstellung auf Englisch als Quelltext-Sprache": alle Texte
 * hier auf Englisch, in esc_html_e()/esc_html__() gewrappt - Deutsch wird
 * zur ersten vollstaendigen Uebersetzung (siehe languages/).
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function ki_berater_render_help_page() {
	?>
	<div class="grid gap-6">

		<div id="ki-berater-help-section-erste-schritte" data-slot="card" class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)]">
			<div data-slot="card-header" class="grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing)">
				<h2 data-slot="card-title" class="text-base leading-snug font-medium"><?php esc_html_e( 'Getting Started', 'dtpm-ai-sale-assistant-woocommerce' ); ?></h2>
			</div>
			<div data-slot="card-content" class="px-(--card-spacing) space-y-4">
				<p>
					<?php
					esc_html_e( 'DT-PM AI Sale Assistant gives your customers a chat assistant that provides real purchase advice based on your own product catalog - not generic answers, but logic tailored to your categories that reflects how people actually decide between products in your store.', 'dtpm-ai-sale-assistant-woocommerce' );
					?>
				</p>
				<p><?php esc_html_e( 'The path to your first live use consists of three steps that build on each other:', 'dtpm-ai-sale-assistant-woocommerce' ); ?></p>
				<ol class="list-decimal space-y-2 pl-5">
					<li>
						<?php
						printf(
							/* translators: %s: "Category Analysis" step name */
							esc_html__( '%s – your WooCommerce categories are analyzed and grouped into meaningful subcategories.', 'dtpm-ai-sale-assistant-woocommerce' ),
							'<strong>' . esc_html__( 'Category Analysis', 'dtpm-ai-sale-assistant-woocommerce' ) . '</strong>'
						);
						?>
					</li>
					<li>
						<?php
						printf(
							/* translators: %s: "Causal Chains" step name */
							esc_html__( '%s – for each subcategory, this defines which questions and criteria actually drive a purchase decision.', 'dtpm-ai-sale-assistant-woocommerce' ),
							'<strong>' . esc_html__( 'Causal Chains', 'dtpm-ai-sale-assistant-woocommerce' ) . '</strong>'
						);
						?>
					</li>
					<li>
						<?php
						printf(
							/* translators: %s: "Product Coverage" step name */
							esc_html__( '%s – your products are linked to this decision logic so the assistant can make real recommendations.', 'dtpm-ai-sale-assistant-woocommerce' ),
							'<strong>' . esc_html__( 'Product Coverage', 'dtpm-ai-sale-assistant-woocommerce' ) . '</strong>'
						);
						?>
					</li>
				</ol>
				<p>
					<?php
					printf(
						/* translators: %s: "Settings" tab name */
						esc_html__( 'The assistant can only really help with a subcategory once these three steps are complete for it. You can see the current connection status and your pricing tier at any time on the "%s" tab.', 'dtpm-ai-sale-assistant-woocommerce' ),
						esc_html__( 'Settings', 'dtpm-ai-sale-assistant-woocommerce' )
					);
					?>
				</p>
			</div>
		</div>

		<div id="ki-berater-help-section-kategorien-analyse" data-slot="card" class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)]">
			<div data-slot="card-header" class="grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing)">
				<h2 data-slot="card-title" class="text-base leading-snug font-medium"><?php esc_html_e( 'Category Analysis', 'dtpm-ai-sale-assistant-woocommerce' ); ?></h2>
			</div>
			<div data-slot="card-content" class="px-(--card-spacing) space-y-4">
				<p>
					<?php
					esc_html_e( 'This step reviews your existing WooCommerce categories and suggests a grouping into subcategories - the level at which the assistant later thinks and decides (e.g. not "power tools" as a whole, but "cordless drills" as its own subcategory with its own decision logic).', 'dtpm-ai-sale-assistant-woocommerce' );
					?>
				</p>
				<p>
					<?php
					printf(
						/* translators: 1: "Use" lead-in, 2: "Causal Chains" tab name */
						esc_html__( '%1$s Start the analysis and review the result. The suggested grouping can be adjusted before it is applied. Only confirmed subcategories are then available for selection on the "%2$s" tab.', 'dtpm-ai-sale-assistant-woocommerce' ),
						'<strong>' . esc_html__( 'Use:', 'dtpm-ai-sale-assistant-woocommerce' ) . '</strong>',
						esc_html__( 'Causal Chains', 'dtpm-ai-sale-assistant-woocommerce' )
					);
					?>
				</p>
			</div>
		</div>

		<div id="ki-berater-help-section-kausalketten" data-slot="card" class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)]">
			<div data-slot="card-header" class="grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing)">
				<h2 data-slot="card-title" class="text-base leading-snug font-medium"><?php esc_html_e( 'Causal Chains', 'dtpm-ai-sale-assistant-woocommerce' ); ?></h2>
			</div>
			<div data-slot="card-content" class="px-(--card-spacing) space-y-4">
				<p>
					<?php
					esc_html_e( 'A causal chain shows which considerations actually play a role in a purchase decision within a subcategory - such as intended use, must-have criteria, or budget - and in which order the assistant should ask about them.', 'dtpm-ai-sale-assistant-woocommerce' );
					?>
				</p>
				<p>
					<?php
					printf(
						/* translators: %s: "Use" lead-in */
						esc_html__( '%s Select a subcategory and review the AI-generated causal chain. You can adjust questions and criteria before confirming the chain. Only a confirmed causal chain is used in the chat widget. Hints about possible coverage gaps (example item numbers not covered by the causal chain) are also shown here.', 'dtpm-ai-sale-assistant-woocommerce' ),
						'<strong>' . esc_html__( 'Use:', 'dtpm-ai-sale-assistant-woocommerce' ) . '</strong>'
					);
					?>
				</p>
			</div>
		</div>

		<div id="ki-berater-help-section-produktabdeckung" data-slot="card" class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)]">
			<div data-slot="card-header" class="grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing)">
				<h2 data-slot="card-title" class="text-base leading-snug font-medium"><?php esc_html_e( 'Product Coverage', 'dtpm-ai-sale-assistant-woocommerce' ); ?></h2>
			</div>
			<div data-slot="card-content" class="px-(--card-spacing) space-y-4">
				<p>
					<?php
					esc_html_e( 'This checks and prepares how well your product catalog (descriptions, attributes) matches the relevant causal chain - in other words, whether the assistant actually finds matching products for the criteria it asks about there.', 'dtpm-ai-sale-assistant-woocommerce' );
					?>
				</p>
				<p>
					<?php
					printf(
						/* translators: %s: "Use" lead-in */
						esc_html__( '%s View coverage per subcategory, identify open gaps, and add or confirm product candidates. The assistant can only reliably recommend for a subcategory once coverage is sufficient.', 'dtpm-ai-sale-assistant-woocommerce' ),
						'<strong>' . esc_html__( 'Use:', 'dtpm-ai-sale-assistant-woocommerce' ) . '</strong>'
					);
					?>
				</p>
			</div>
		</div>

		<div id="ki-berater-help-section-kauf-verbinden" data-slot="card" class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)]">
			<div data-slot="card-header" class="grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing)">
				<h2 data-slot="card-title" class="text-base leading-snug font-medium"><?php esc_html_e( 'Connecting a Purchase / Pricing Tiers', 'dtpm-ai-sale-assistant-woocommerce' ); ?></h2>
			</div>
			<div data-slot="card-content" class="px-(--card-spacing) space-y-4">
				<p>
					<?php
					esc_html_e( 'Every store gets a free usage tier including a one-time trial month. Larger catalogs or higher usage may require a paid plan.', 'dtpm-ai-sale-assistant-woocommerce' );
					?>
				</p>
				<p>
					<?php
					printf(
						/* translators: 1: "Use" lead-in, 2: "Connect purchase" action name, 3: "Settings" tab name */
						esc_html__( '%1$s Use "%2$s" on the "%3$s" tab to link a purchased plan to your store. You can see your current connection and plan status there at any time.', 'dtpm-ai-sale-assistant-woocommerce' ),
						'<strong>' . esc_html__( 'Use:', 'dtpm-ai-sale-assistant-woocommerce' ) . '</strong>',
						esc_html__( 'Connect purchase', 'dtpm-ai-sale-assistant-woocommerce' ),
						esc_html__( 'Settings', 'dtpm-ai-sale-assistant-woocommerce' )
					);
					?>
				</p>
			</div>
		</div>

		<div id="ki-berater-help-section-chat-widget" data-slot="card" class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)]">
			<div data-slot="card-header" class="grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing)">
				<h2 data-slot="card-title" class="text-base leading-snug font-medium"><?php esc_html_e( "The Chat Widget from the Customer's Perspective", 'dtpm-ai-sale-assistant-woocommerce' ); ?></h2>
			</div>
			<div data-slot="card-content" class="px-(--card-spacing) space-y-4">
				<p>
					<?php
					esc_html_e( 'Once product coverage is sufficient for a subcategory, the chat widget automatically appears across your storefront (product pages, homepage, cart, checkout, and more). Customers can ask the assistant questions and receive matching product suggestions, including direct "Add to cart" buttons. Recommendations can be rated - negative feedback is summarized for you so you can improve the causal chain in a targeted way. If the assistant cannot help, it points to the support contact configured in the settings.', 'dtpm-ai-sale-assistant-woocommerce' );
					?>
				</p>
			</div>
		</div>

		<!-- Fund DT (25.10.2026, Plugin 1.4.0 im Testshop): neuer Abschnitt fuer
		den DT-101/103/108/119-Service-Agent und dessen eigenen Tab
		(admin/service-agent-page.php), gleiches Prinzip wie die uebrigen
		Abschnitte hier (kurze Erklaerung + "Use:"-Absatz mit Verweis auf den
		zugehoerigen Tab-Namen). -->
		<div id="ki-berater-help-section-service-agent" data-slot="card" class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)]">
			<div data-slot="card-header" class="grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing)">
				<h2 data-slot="card-title" class="text-base leading-snug font-medium"><?php esc_html_e( 'Service Agent', 'dtpm-ai-sale-assistant-woocommerce' ); ?></h2>
			</div>
			<div data-slot="card-content" class="px-(--card-spacing) space-y-4">
				<p>
					<?php
					esc_html_e( 'Alongside product advice, a second, separate agent automatically handles service-type questions - order status, a customer\'s own past orders, shipping, returns, and other policy questions - and can hand a conversation to your team by email, with the customer\'s explicit confirmation, when it cannot help further. Which agent answers is decided automatically for each message; there is nothing to switch between.', 'dtpm-ai-sale-assistant-woocommerce' );
					?>
				</p>
				<p>
					<?php
					printf(
						/* translators: 1: "Use" lead-in, 2: "Service Agent" tab name */
						esc_html__( '%1$s On the "%2$s" tab, pick the pages on your site that answer shipping, returns, withdrawal, payment and FAQ questions (their text is kept in sync automatically), enter a fallback meta key if your shipping plugin does not use the official WooCommerce Shipment Tracking format, and, if you want to manage these settings from an MCP-capable AI client, generate an MCP Bridge key there.', 'dtpm-ai-sale-assistant-woocommerce' ),
						'<strong>' . esc_html__( 'Use:', 'dtpm-ai-sale-assistant-woocommerce' ) . '</strong>',
						esc_html__( 'Service Agent', 'dtpm-ai-sale-assistant-woocommerce' )
					);
					?>
				</p>
			</div>
		</div>

		<div id="ki-berater-help-section-support" data-slot="card" class="group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)]">
			<div data-slot="card-header" class="grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing)">
				<h2 data-slot="card-title" class="text-base leading-snug font-medium"><?php esc_html_e( 'Support', 'dtpm-ai-sale-assistant-woocommerce' ); ?></h2>
			</div>
			<div data-slot="card-content" class="px-(--card-spacing) space-y-4">
				<p class="text-muted-foreground"><?php esc_html_e( 'Coming soon.', 'dtpm-ai-sale-assistant-woocommerce' ); ?></p>
			</div>
		</div>

	</div>
	<?php
}
