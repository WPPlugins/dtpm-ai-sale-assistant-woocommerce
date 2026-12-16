=== DT-PM AI Sale Assistant for WooCommerce ===
Contributors: dtpm
Tags: woocommerce, ai, chatbot, product recommendations, artificial intelligence
Requires at least: 6.4
Tested up to: 7.2
Requires PHP: 7.4
WC requires at least: 8.0
WC tested up to: 11.3
Requires Plugins: woocommerce
Stable tag: 1.8.3
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

AI-powered WooCommerce assistant using a merchant-reviewed decision model per category - not keyword search or generic AI chat.

== Description ==

Turn your WooCommerce shop visitors into buyers with an AI sales assistant that actually understands how your customers make buying decisions—not just keyword matching.

Unlike generic chatbots that guess or quote full product texts, DT-PM AI Sale Assistant uses structured causal decision chains. It asks the right questions (e.g., intended use, must-have features, budget) to guide shoppers directly to the right product—just like an expert salesperson in a physical store.

**What you get:**

* **Smart Sales Advisor (Storefront Widget)** - interactive chat widget placed anywhere on your store with personalized recommendations and direct "Add to Cart" buttons.
* **Causal Decision Chains** - merchant-reviewed decision models per category; you control how the AI recommends products before it ever speaks to a customer.
* **Order Tracking & Support Agent** - handles order status queries, tracking numbers, shipping info, and FAQs for logged-in customers automatically, reducing repetitive support tickets.
* **Bring Your Own Key (BYOK)** - use your own Anthropic, Mistral, or OpenAI API keys (and pick your preferred models) on any plan, including the free tier.
* **Smart Escalation & Human Handover** - smoothly transfers unresolved customer queries via email summary straight to your support team.
* **Custom Brand Voice** - tailor the assistant's tone of voice to match your brand style using presets or by analyzing existing shop pages.
* **MCP Bridge Included** - manage plugin settings remotely using standard Model Context Protocol (MCP) workflows with tools like Claude.

**How it works, in 3 simple steps:**

1. **Connect & Analyze** - connect your store and let the plugin structure your WooCommerce categories into sensible subcategories.
2. **Review the model** - verify the purchase criteria (causal chain) for each category, ensuring the AI gives accurate recommendations.
3. **Go live & convert** - activate the widget and let your AI sales assistant guide customers and handle support 24/7.

**Pricing & getting started:**

* **Free tier included** - includes a free trial month and a one-time conversation allowance, granted once you start processing your catalog.
* **Pay as you grow** - flexible tiers for larger product catalogs or additional conversation credit; check your status anytime in the plugin dashboard.

== External services ==

This plugin relies on our own hosted backend service ("DT-PM AI Sale Assistant service", currently reachable at `https://api.dt-pm.eu`) to do the actual AI work behind the recommendations. Here is exactly what is sent to that service, and when:

1. **When you click "Connect this store"** (shown on every DT-PM AI Sale Assistant admin page until you do, right after activating the plugin): your store's web address and store name are sent once, to set up an account for your store on our service so the advice features can work at all. You confirm the current version of our AVV (data processing agreement) as part of this same step, and that version number is sent along with it; the agreement text itself is read from, and the version number checked against, our service beforehand (no store data sent for that check). If you connected before this confirmation step existed, a dashboard banner asks you to confirm the current AVV version afterwards in the same way. Nothing is sent automatically on activation itself - the plugin waits for this explicit action.

2. **While the plugin stays active, on an ongoing schedule:** the plugin automatically checks in with our service multiple times a day and once a week. These automatic check-ins send only your store's account identifier - never any product information - and are used to keep your account up to date (for example, tracking your free trial month, keeping previously-submitted product availability current, and, if you've connected a dt-pm.eu license key, confirming with our service that it's still valid). These check-ins only happen once your store is actually connected (see "Installation" below) - none of them run beforehand.

3. **Only after you have actively set up the Category Analysis and Causal Chain features yourself:** those same daily/weekly check-ins start additionally including real data from your product catalog (product SKUs and category names), so our service can keep its recommendations accurate. No product data is ever sent before you complete that setup step. Alongside your product data, the causal chain logic generated for your categories (the decision questions and criteria the assistant uses to advise shoppers) is also stored on our servers and used to run your chat assistant. On the free tier, an anonymized summary of that structure - just the category type and the list of decision criteria used, never product names, prices, or customer data, and with no way to trace it back to your store - is additionally used to improve causal chain generation for everyone. On paid plans, you can turn this off in the plugin's settings.

4. **Only after you have started processing your product catalog for a subcategory yourself (the Product Coverage step) and that run appears to have stopped partway through:** the plugin automatically checks once an hour whether previously started catalog processing is still incomplete and, if so, resumes it by resending the full data (name, attributes, price, date last modified) for the still-missing products only - the same data already sent when you click "Process remaining products" or "Update changed products" yourself. This never starts processing for a subcategory you have not already begun yourself.

5. **Every time one of your shoppers uses the chat widget:** their typed messages (and, where relevant, the product page they are viewing and your store's configured language) are sent to our service in order to generate a reply. Our service forwards that message to a third-party AI provider - by default Anthropic (Claude); if your store uses its own AI provider key (BYOK, available on every tier), your configured provider (Anthropic, Mistral AI, or OpenAI) and chosen model are used instead, under your own account with that provider. Separately, finding matching products for that reply uses Mistral AI's embedding service on our account, regardless of your BYOK setting. This only happens while a shopper is actively using the chat widget on your site - no shopper data is sent at any other time. To identify your store for these requests without exposing a long-lived credential to every visitor's browser, your WordPress server itself exchanges your store's permanent credential for a short-lived access token (valid 15 minutes) right before the widget needs one - this is only ever your store's own already-known account identifier, no new data.

6. **When a logged-in customer asks about an order in the chat (their own order history, or one specific order by number):** that order's status, order date, line items, shipping method, tracking numbers, and - where the official WooCommerce Shipment Tracking extension provides them - the shipping provider and tracking link are sent to our service and on to the AI provider in use (see point 5) to generate the reply, the same way a chat message is. This only ever covers orders that already belong to the logged-in customer's own account - never a guest, and never another customer's order.

7. **Once you assign a page to a slot in the "Service Assistant Policies" section (Shipping, Returns, Withdrawal, Payment, FAQ):** that page's text is sent to our service when you save, and again once a day for as long as the slot stays assigned, so the assistant can answer from your own wording instead of guessing. Unassigning a slot (back to "— Not configured —") removes its stored text from our service.

8. **When a customer agrees to a handover to your support team ("Yes, send") in the chat:** the conversation summary and the customer's contact details (email, and phone if given) are not sent to our service - your own WordPress installation emails them directly to your configured support contact (via WordPress's standard mail function), with the customer's address set as the reply-to, so a reply goes straight back to them. Immediately beforehand, the plugin confirms with our service that a genuine handover was actually offered for that conversation - only your store's account identifier and an internal conversation reference are sent for that check, never the summary or the customer's details.

9. **When a logged-in customer asks to report a request about one of their own orders (cancellation, change of delivery address, return, or other) and confirms it ("Yes, send") in the chat:** as with a handover (point 8), the request and the customer's account email are not sent to our service - your own WordPress installation emails them directly to your configured support contact, together with the order number. The plugin first checks that the order belongs to the logged-in customer and confirms with our service that the request was genuinely offered in that conversation (only your store's account identifier and an internal conversation reference are sent for that check). The plugin never changes the order itself - your shop decides on the request.

10. **If you generate a key in the "MCP Bridge" section of the Service Agent tab:** an MCP-capable AI client holding that key (entered there as a Bearer token) can read this store's current backoffice settings (e.g. AI provider/model choice, escalation target, widget title, knowledge-pool participation) from our service, and change most of them the same way the Settings page itself would - never your AI provider API keys, which stay in the browser-based Settings form only and are not exposed through this bridge. This only works while a key exists; revoking it stops it immediately.

11. **On WordPress 6.9 or later, if you install an MCP adapter (e.g. the official MCP Adapter plugin) and a client runs one of this plugin's WordPress abilities as an administrator of your site:** your WordPress server sends that one request to our service with your store's account identifier and returns the answer to the client. The abilities cover the same tools as the MCP Bridge (point 10): reading and changing the assistant settings, store policy texts and tone of voice, and reading the conversation credit. The tone of voice analysis sends the page addresses given by the client to our service, which loads those pages and has their text analyzed by Mistral AI. AI provider API keys can neither be read nor changed this way, and nothing is sent unless an administrator's client runs an ability.

By using this plugin you agree to our [Terms of Service](https://dt-pm.eu/en/agb/).

== Installation ==

1. Make sure WooCommerce is installed and active.
2. Upload the plugin files to `/wp-content/plugins/dtpm-ai-sale-assistant-woocommerce`, or install the plugin through the WordPress plugins screen directly.
3. Activate the plugin through the "Plugins" screen in WordPress.
4. Go to the new "DT-PM AI Sale Assistant" menu item in your WordPress admin and click "Connect this store" - this registers your store with our backend service (see "External services" above). You can then review your connection status, run the Category Analysis, and set up your first Causal Chain.
5. Once you're happy with the setup, place the chat widget on your storefront by completing the Product Coverage step - the widget then appears automatically across your storefront (product pages, homepage, cart, and more, except the checkout page).

== Frequently Asked Questions ==

= Do I need WooCommerce for this plugin to work? =

Yes. This plugin is built specifically for WooCommerce stores and will not do anything useful without it active.

= Does this plugin work offline, or without sending any data anywhere? =

No. The actual AI processing happens on our hosted backend service, not inside WordPress. See the "External services" section above for exactly what is sent and when.

= Is this plugin free? =

The plugin itself is free and GPL-licensed. Every store also gets a free usage tier plus a one-time trial month on our backend service. Stores with larger catalogs or higher usage may need a paid plan with our service - your current tier and catalog usage are always visible in the plugin's Status tab.

= What happens to my data if I deactivate the plugin? =

Deactivating the plugin stops the scheduled check-ins described in "External services" above. It does not delete your account or data on our service - reactivating the plugin resumes where you left off.

= Where can I get support? =

Use the support contact configured in the plugin's settings page (email or a link of your choice) - this is the same contact your customers see when the assistant escalates a conversation to a human.

= How can the assistant explain order statuses and expected delivery times? =

The assistant only states what your shop has told it. Add a short section to the page you assign to the "FAQ" or "Shipping" slot in "Service Assistant Policies", for example:

"Order status - Pending payment: we are waiting for your payment. Processing: payment received, we are packing your order. Completed: your order has been shipped; you will find the tracking number in your account. On hold: we will contact you. Delivery time: orders placed on working days before 2 pm are usually shipped the same day; delivery within Germany usually takes 1-3 working days."

Adjust the wording and times to your shop. Without such a text the assistant names the status but does not promise a delivery date.

= Where is the source code of the minified chat widget script? =

The storefront chat widget loads `frontend/js/widget-sdk-bundle.js`, a minified build. Its human-readable source ships with the plugin in `frontend/js/widget-sdk-src/`, together with a `README.txt` describing the build command.

== Screenshots ==

1. Settings: connection status and connecting a purchase (WooCommerce.com contract number or dt-pm.eu license key).
2. Settings: AI model (standard or your own API key), support contact, chat widget title and position, suggested questions.
3. Settings: tone of voice - analyze pages of your own shop or choose a preset.
4. Category analysis: AI-suggested grouping of WooCommerce categories into subcategories, reviewed and confirmed by you.
5. Causal chain: coverage check showing product characteristics the decision model does not cover yet.
6. Causal chain: the decision model for a subcategory, with price tolerances and the questions that drive a recommendation.
7. The chat widget in the storefront, with suggested starter questions.
8. A conversation in the chat widget: the assistant asks about budget and taste, then recommends matching products with an add-to-cart button.

== Changelog ==

= 1.8.3 =
Requires Kern-API >= v1.12.1 for recommendation cards that appear one by one, and >= v1.10.0 for answer text that appears while it is being written (unchanged from 1.8.2).
* Fixed: the cart button in the chat now works for product variations. Until now it failed with "Error - try again". If an option of the variation is set to "Any", the card links to the product page instead, because the customer has to choose there.
* Fixed: products without an SKU can now be recommended with a product card. Until now the widget looked them up by SKU only and never found them. Nothing has to be processed again.
* Fixed: after a page change, a recommended product could appear without picture and link, and its cart button could send the wrong product. The widget now loads the missing shop data first. If that fails, the card shows the recommendation only, without link and cart button.
* No new strings. Added later for 1.8.2: that version also contained neutral wording for three German texts in the handover and request forms.

= 1.8.2 =
Requires Kern-API >= v1.12.1 for recommendation cards that appear one by one, and >= v1.10.0 for answer text that appears while it is being written (unchanged from 1.8.1).
* Changed: the chat widget no longer appears on the checkout page (classic checkout, block checkout and "pay for order"), where its button could cover error messages above the order button on phones. It stays available in the cart, on the order confirmation and on all other pages.
* 1 changed string (help page), translated in the bundled German files.

= 1.8.1 =
Requires Kern-API >= v1.12.1 for recommendation cards that appear one by one, and >= v1.10.0 for answer text that appears while it is being written (unchanged from 1.8.0).
* Fixed: widget core 1.4.2 - web addresses in chat answers become links only if the browser reads them as valid https addresses without user name or password. Quotation marks, backticks and closing punctuation are no longer part of the link, and a Markdown link no longer swallows the following text.
* No new strings.

= 1.8.0 =
Requires Kern-API >= v1.12.1 for recommendation cards that appear one by one, and >= v1.10.0 for answer text that appears while it is being written (unchanged from 1.7.0).
* Added: on WordPress 6.9 and later, the nine management tools of the MCP bridge are also available as WordPress abilities (settings, policy texts, tone of voice, credit balance). AI clients can use them through the separate MCP Adapter plugin, signed in as a WordPress administrator. Provider API keys can neither be read nor set this way.
* Fixed: the chat no longer shows a status such as "checking current prices" once the answer or the first product card is visible.
* Fixed: while a form for forwarding a request is open, the chat no longer shows a progress indicator, and the following answer appears below the form instead of above it.
* 23 new strings, translated in the bundled German files.

= 1.7.0 =
Requires Kern-API >= v1.12.1 for recommendation cards that appear one by one, and >= v1.10.0 for answer text that appears while it is being written. With an older Kern-API the chat works as before and shows the answer and the cards when they are complete.
* Changed: widget core 1.4.0 - the answer text appears while it is being written, and recommendation cards appear one by one as soon as each is ready, instead of everything at the end. The final cards replace the provisional ones without a visible jump.
* No new strings.

= 1.6.0 =
Requires Kern-API >= v1.9.0 for the batch features below; with an older Kern-API the causal chain page works as before, without the batch functions. Order tracking links and the "report an issue" handover need Kern-API >= v1.7.6.
* Added: Causal Chain page - create drafts for all open subcategories in one go. The drafts are generated in the background and shown in a review list; you still review and save each one individually, and can discard a draft or jump to the next finished one.
* Added: Product Coverage - "Process all" queues every subcategory with a confirmed causal chain and processes them one after another in the background (WP-Cron, every 5 minutes). Subcategories with unconfirmed variation attributes are skipped, a stalled run is detected, and the queue can be stopped at any time.
* Added: order questions in the chat can include the shipment tracking link (provider and https link) if WooCommerce Shipment Tracking is used. Links in chat answers are clickable (https only).
* Added: logged-in customers can report an issue with their own order from the chat; the store's WordPress installation sends the handover email to your escalation address, as with the existing handover.
* Added: the Status tab shows a hint with a link to Product Coverage as long as no product has been processed yet.
* Added: a clear message if an AI draft of a causal chain was incomplete ("Please request the draft again") instead of a bare HTTP 502.
* Changed: the plugin now runs on WordPress 6.4 or later and PHP 7.4 or later (previously 7.0 and 8.2); below WordPress 6.8 the bundled translations are registered by the plugin itself. Tested up to WordPress 7.2 and WooCommerce 11.3.
* Changed: in the causal chain draft, a fixed stage heading appears only once per category.
* Changed: upgrade and top-up links in the Status tab carry fixed, non-personal campaign parameters (utm_source=plugin, utm_medium=backoffice); no store data is added.
* Changed: widget core 1.2.0 - every Kern-API call is checked against a fixed list of allowed paths before it is sent.
* Changed: code comments cleaned up (no internal ticket references).
* Fixed: the changelog heading for 1.4.5 was missing in this readme since 1.5.0.
* New strings show in English on WordPress.org installations until the translations are available on translate.wordpress.org; the bundled German files already contain them.

= 1.5.0 =
Requires Kern-API >= commit 1dfcb9a (unchanged from 1.4.5) - the new widget core calls exactly the same Kern-API endpoints as before, no new Kern-API dependency.
* Changed: the storefront chat widget now runs on a new, platform-independent widget core (`frontend/js/widget-sdk-bundle.js`, readable source in `frontend/js/widget-sdk-src/`) instead of the previous single script. It looks and behaves the same, with these deliberate differences:
* Changed: the widget loads lazily - before a visitor first opens the chat, it only shows the chat button, contacts no server and writes nothing to the browser's storage. Your configured widget title and bottom spacing therefore apply once the chat has been opened; until then the button uses the default label and position.
* Changed: the widget no longer remembers your shop's detected colors across pages in the browser's storage; each page detects them on its own.
* Added: if our service briefly limits the number of requests, the chat now says so and, where known, how many seconds to wait, instead of a generic error.

= 1.4.5 =
Requires Kern-API >= commit 1dfcb9a (unchanged from 1.4.4) - no new Kern-API dependency, though this release also removes a Kern-API endpoint (see below).
* Removed: the "Switch to dt-pm.eu" button and voucher flow in the Status tab, only ever shown to stores activated through a WooCommerce Marketplace contract - this channel is not yet live, so no store was actually affected.
* Changed: the plugin's own description, author, and author URI (shown in your Plugins list and on WordPress.org) now use plain, customer-facing wording instead of internal architecture notes.

= 1.4.4 =
Requires Kern-API >= commit 1dfcb9a (unchanged from 1.4.2) - this is a translation-only release, no Kern-API dependency change.
* Added: around 100 strings to the bundled German/Austrian/Swiss/formal translations that had been missing since before 1.4.0 (mainly Settings, Service Agent, and Category Analysis screens).
* Fixed: several bundled German translations did not yet follow the WordPress German Polyglots team's style guide (non-breaking space before an em dash and in two-part abbreviations like "z. B."); an admin-only "categories were merged" message was restructured so translators get the full sentence instead of three separate fragments; a couple of example placeholder texts had been translated when they should have stayed as-is; one outdated string ("Only available on paid pricing tiers.") was removed.

= 1.4.2 =
Requires Kern-API >= commit 1dfcb9a (unchanged from 1.4.1) - no Kern-API dependency change.
* Changed: the assistant now has a default name, "Nori" - the chat button, panel title and settings placeholder now default to "Ask Nori" (German: "Frag Nori", or "Fragen Sie Nori" with formal address) instead of the previous generic "Start assistant"/"Start consultation" wording. You can still set your own title at any time; if you already have, this change does not affect you.

= 1.4.1 =
Requires Kern-API >= commit 1dfcb9a (unchanged from 1.4.0) - this is a documentation/translation-only release, no Kern-API dependency change.
* Changed: this readme now describes the Service Agent features added in 1.4.0 (order lookup, handover to support, store policy answers, shipment tracking, per-provider model choice, MCP Bridge) and discloses the external-service data flows they add; it previously still described only the product-advice features. Corrected the 1.4.0 changelog entries below that still said "Settings" for the three sections that actually live in their own "Service Agent" tab.
* Added: the three German translations ("Service Agent" and its two Help-tab paragraphs) that were still missing from the bundled German/Austrian/Swiss translations in 1.4.0.

= 1.4.0 =
Requires Kern-API >= commit 1dfcb9a - this version calls several new Kern-API endpoints (among others `POST /chat/turn`, `POST /agent/continue-with-bestellhistorie`, `POST /agent/continue-with-uebergabe`, `POST /agent/uebergabe-autorisieren`, `POST /agent/uebergabe-fehlgeschlagen`, `GET /tenants/byok-modelle`); an older Kern-API without these would reject or silently ignore the new capabilities below.
* Added: the assistant can now look up a logged-in customer's own order history to answer "same as last time, but in green"-style questions, instead of asking for an order number.
* Added: the assistant can now also look up one specific order by its order number when a logged-in customer asks about it directly in the chat.
* Added: when the assistant can't help further, it can now draft a short summary of the conversation and - only after the customer sees it and clicks "Yes, send" - email it to your configured support contact, instead of only showing a static contact link. An independent security review found two gaps in this before release (a way to trigger a send without the customer ever having chatted, and the "once per conversation" limit being bypassable) - both are closed server-side now.
* Added: a new "Service Assistant Policies" section in the Service Agent tab lets you pick existing pages on your site that answer shipping, returns, withdrawal, payment, and FAQ questions - their text is kept in sync automatically so the assistant can answer from them.
* Added: a new "Shipment Tracking" section in the Service Agent tab lets you enter your shipping plugin's own meta key as a fallback if it doesn't use the official WooCommerce Shipment Tracking format; an order with several packages now reports all of its tracking numbers instead of just one.
* Added: you can now pick a specific AI model per provider (Anthropic, Mistral, OpenAI) in Settings when using your own API key, instead of always getting our default.
* Added: bringing your own API key (BYOK) is now available on the free tier too, not just paid plans.
* Added: OpenAI now has its own API key field in Settings, alongside Anthropic and Mistral - previously missing entirely, and a key entered elsewhere would always have failed verification.
* Added: a new "MCP Bridge" section in the Service Agent tab lets you generate a key so an MCP-capable AI client (e.g. Claude) can read and change these settings on your behalf.
* Fixed: the hourly catalog availability sync could silently merge two genuinely different products into one row when they happened to share the same parent-product ID, dropping the second product's availability without any visible error.

= 1.3.0 =
Requires Kern-API >= commit 9a769d8 - this version tracks a server-issued conversation identifier (`konversation_id`) across turns, shows the new mandatory AVV-consent checkbox/catch-up banner, and uses a new non-destructive category-save endpoint; an older Kern-API without `GET /avv/aktuelle-fassung`, `POST /tenants/{tenant_id}/avv-zustimmung`, `POST /categories/aenderungen-speichern`, or the `konversation_id` handling in `POST /agent/turn`/`POST /agent/continue-with-live-data` would reject or silently ignore these calls.
* Added: a conversation of up to 20 customer messages now counts as a single billable conversation instead of billing every message separately.
* Added: connecting your store now requires agreeing to the current AVV (data processing agreement); an existing store that hasn't yet agreed sees a dashboard reminder, with no interruption to the chat widget.
* Added: the Category Analysis page can now save small changes (rename, move, add, or remove a group) without rebuilding everything from scratch, keeping causal chains and already-processed products for unchanged groups.
* Changed: the "Standalone variant" vs. "Order option only" explanation on the Product Coverage page is now also shown above the table, not just as a tooltip.
* Changed: the free-tier catalog-limit queue message no longer implies your current plan is the one limiting it.

= 1.2.0 =
Requires Kern-API >= commit a2995ac - the plugin now requests a short-lived Storefront-Token (`POST /tenants/{tenant_id}/storefront-token`) instead of sending the permanent tenant secret directly from the browser; an older Kern-API without this endpoint would reject every browser request once the plugin stops also offering the secret, so this is a hard requirement starting with this version.
* Changed: the chat widget's own secret no longer appears in the page source sent to shoppers' browsers - it now fetches a short-lived access token from the store's own server right when the widget loads, instead.

= 1.1.3 =
Requires Kern-API >= commit 3c31fd7 (unchanged from 1.1.2) - this is a pure frontend/JS fix, no Kern-API dependency.
* Fixed: after confirming a Category Analysis, the Causal Chains tab (and, after confirming a Causal Chain, the Product Coverage tab) still said "not done yet" for it until the page was reloaded - switching tabs without reloading now refreshes that status correctly.

= 1.1.2 =
Requires Kern-API >= commit 3c31fd7 (unchanged from 1.1.1) - this fix calls only the already-existing `GET /variation-attributes` endpoint, no new Kern-API dependency.
* Fixed: the hourly catch-up check for incomplete product processing could report the wrong price/SKU for a product with multiple customer-relevant option combinations (e.g. several colors), using the overall product's own (often blank) price/SKU instead of the matching option's - the manual "Process remaining" button already handled this correctly; the hourly check now uses the same logic.

= 1.1.1 =
Requires Kern-API >= commit 3c31fd7 - an older Kern-API simply ignores the new `vollstaendiger_katalog` field this version adds to its "process subcategory" request (safe, additive field), but without it the orphan-cleanup fix below has no effect server-side.
* Fixed: an automatic catch-up run for a handful of still-missing products (the hourly background check, or clicking "Process remaining" right after a few products failed to process) could wipe out the rest of an already-processed subcategory's recommendations - the run now only clears out genuinely removed products when it actually has the complete, current product list, not a partial one.
* Fixed: the product name, price, panel title and footer text in the chat widget now match the intended design sizes (price in particular was noticeably too small).
* Changed: the short "thinking trace" line during a search now shows only the current step and disappears once the answer arrives, instead of staying visible afterwards as a summary.
* Fixed: a rare layout glitch where the widget's header could scroll out of view, leaving empty space at the bottom of the panel.
* Fixed: several backoffice screens (status/plan, settings, catalog diagnosis, product coverage, causal chains) had untranslated text in the bundled German translations; also made the informal/formal address consistent throughout (previously mixed within the same file) and corrected a few translation errors and missing umlauts. Austrian and Swiss German now match the informal German translation.

= 1.1.0 =
Requires Kern-API >= commit 06b1350 (current production state at release time) - older plugin versions keep working against this Kern-API, but the "In stock" label, the real search-hit count, and the "What I understood" box need this Kern-API version to actually show (both fields are purely additive, an older plugin simply ignores them).
* Added: the chat widget's look now matches the current design, with a readable color contrast guaranteed against the shop's own theme and corner rounding that no longer overlaps longer, wrapped text.
* Added: a recommended product card now states "In stock"; the assistant's short progress line names the real number of matching products found and shows which of the customer's own stated preferences it picked up on.
* Added: the widget now picks up the shop's color/corner-radius/font from more sources (a real button, the theme's own design settings, or a generic page element) instead of only the product page's "Add to cart" button, so it matches the theme consistently on every page, not just product pages.
* Changed: the widget's default title is now the English "Start assistant" instead of a hardcoded German phrase, shown in the merchant's own configured language if they haven't set a custom title.
* Fixed: proactively suggested starter questions are now kept short enough to read as one concrete question and fit on at most two lines, instead of a long message with backstory.

= 1.0.14 =
* Changed: screenshot 8 now shows an actual conversation in the chat widget (budget/taste question, matching product recommendation with an "Add to cart" button) instead of just the closed chat button.
* Changed: noted in "External services" that the store's configured language is sent along with each shopper's chat message (added with the language-matching improvement in 1.0.9, not previously listed here).

= 1.0.13 =
* Fixed: the "Screenshots" section in this readme listed only three outdated captions that no longer matched the screenshots actually on the plugin's listing - replaced with eight captions matching the current screenshots in order.

= 1.0.12 =
* Changed: refreshed store banner artwork (larger, more legible title lettering) - also applied the same adjustment to the banner shown at the top of the plugin's own wp-admin pages, for visual consistency.

= 1.0.11 =
* Added: "Switch to dt-pm.eu" button in the Status tab for stores activated via a WooCommerce Marketplace contract number - requests a voucher for the remaining time on the current plan, to redeem on a dt-pm.eu purchase. Entering a dt-pm.eu license key for a store already activated via the Marketplace is now rejected unless this voucher flow was used first, closing a previous gap where simply entering a key could silently switch the purchase channel. If a channel switch happens, a dismissible notice on the Status tab confirms it.

= 1.0.10 =
* Added: "Cancel subscription" link in the Status tab - stores activated via a WooCommerce Marketplace contract number cancel directly through the WooCommerce Billing API; stores activated via a dt-pm.eu license key are directed to the existing cancellation option in their dt-pm.eu customer account. A cancelled subscription stays active until the end of the already paid period.

= 1.0.9 =
* Fixed: the chat widget now tells the backend which language the store is set to, so the very first reply (e.g. right after clicking a suggested starter question) and the brief status messages shown while the assistant is working reliably match the store's language, instead of sometimes defaulting to German regardless of the store's configured language.

= 1.0.8 =
* Changed: "Top up conversation credit" now offers four package sizes for stores activated via a WooCommerce Marketplace contract number (250/1,000/5,000/20,000 conversations), matching the existing dt-pm.eu package structure, instead of a single placeholder package.

= 1.0.7 =
* Changed: "Upgrade plan" and "Top up conversation credit" now go through the WooCommerce Billing API for stores activated via a WooCommerce Marketplace contract number, instead of linking to dt-pm.eu - stores activated via a dt-pm.eu license key are unaffected and keep working exactly as before.

= 1.0.6 =
* Added: `WC requires at least`/`WC tested up to` headers (WooCommerce Marketplace submission requirement).
* Added: High-Performance Order Storage (HPOS/`custom_order_tables`) compatibility declaration - this plugin never accesses order data directly (no direct database access to order tables), so no code changes were needed beyond the declaration itself.
* Changed: corrected the description of where the chat widget appears - it shows on every storefront page (including cart and checkout), not just product pages and the homepage as previously stated. Same correction applied to the matching text on the plugin's own Help page.

= 1.0.5 =
* Changed: reverted the plugin slug/text domain to "dtpm-ai-sale-assistant-woocommerce" (was "dtpm-ai-sale-assistant-for-woocommerce" in 1.0.4) - the WordPress.org reviewer reserved the slug without "for-" during the review of this submission, and that reservation is authoritative. The display name stays "DT-PM AI Sale Assistant for WooCommerce". No functional change.
* Added: `Requires Plugins: woocommerce` header, so WordPress 6.5+ automatically checks that WooCommerce is active before this plugin.

= 1.0.4 =
* Changed: corrected the plugin slug to "dtpm-ai-sale-assistant-for-woocommerce" (was "dtpm-ai-sale-assistant-woocommerce") to comply with the WooCommerce trademark policy for plugin slugs. No functional change.

= 1.0.3 =
* Changed: renamed the plugin from "DT AI Sale Assistant" to "DT-PM AI Sale Assistant for WooCommerce" - the plugin itself works exactly as before, only the name/slug changed.

For the complete version history, see `changelog.txt` in the plugin's own folder.
