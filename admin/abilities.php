<?php
/**
 * WordPress-Abilities: dieselben neun Werkzeuge wie die MCP-Bruecke der
 * Kern-API (admin/mcp_bridge.py _werkzeuge()), zusaetzlich ueber die
 * Abilities-API von WordPress angeboten. Der Haendler kann damit statt der
 * Bruecke den offiziellen MCP Adapter verwenden - die Bruecke und ihr
 * Schluessel bleiben davon unberuehrt.
 *
 * WEG: Ability -> regulaerer Kern-API-Endpunkt, serverseitig mit dem
 * gespeicherten Mandanten-Secret (ki_berater_auth_headers()). Nicht ueber
 * POST /mcp, dessen Schluessel WordPress nicht kennt. Das Secret verlaesst
 * WordPress nie in Richtung des Aufrufers.
 *
 * ZUGANG: manage_options, wie jede Backoffice-Seite dieses Plugins. Sichtbar
 * nur ueber MCP (meta.mcp.public), nicht ueber die REST-API (show_in_rest).
 *
 * EINGABE: additionalProperties=false in jedem Schema ist sicherheits-
 * relevant - es haelt die Klartext-Schluesselfelder (*_api_key) und eine
 * fremde tenant_id aus PATCH /tenants/settings heraus. Die tenant_id wird
 * immer HIER aus wp_options gesetzt.
 *
 * KOMPATIBILITAET: Die beiden Hooks unten gibt es erst ab WordPress 6.9. In
 * aelteren Fassungen feuern sie nie, das Plugin laeuft unveraendert. Bewusst
 * kein "Requires Plugins: mcp-adapter" - der Adapter ist optional.
 *
 * Ohne output_schema (optional): Die Kern-API darf Antwortfelder ergaenzen,
 * ein festes Schema hier muesste jedes Mal nachziehen.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const KI_BERATER_ABILITY_PREFIX = 'dtpm-ai-sale-assistant';

add_action( 'wp_abilities_api_categories_init', 'ki_berater_register_ability_category' );
add_action( 'wp_abilities_api_init', 'ki_berater_register_abilities' );

/**
 * Muss vor den Abilities registriert sein - ohne bekannte Kategorie lehnt
 * WordPress jede Ability ab.
 */
function ki_berater_register_ability_category() {
	if ( ! function_exists( 'wp_register_ability_category' ) ) {
		return;
	}
	wp_register_ability_category(
		KI_BERATER_ABILITY_PREFIX,
		array(
			'label'       => __( 'DT-PM AI Sale Assistant', 'dtpm-ai-sale-assistant-woocommerce' ),
			'description' => __( 'Read and change the settings of the DT-PM AI Sale Assistant.', 'dtpm-ai-sale-assistant-woocommerce' ),
		)
	);
}

function ki_berater_register_abilities() {
	if ( ! function_exists( 'wp_register_ability' ) ) {
		return;
	}
	foreach ( ki_berater_ability_definitionen() as $name => $definition ) {
		$args = array(
			'label'               => $definition['label'],
			'description'         => $definition['description'],
			'category'            => KI_BERATER_ABILITY_PREFIX,
			'execute_callback'    => $definition['callback'],
			'permission_callback' => 'ki_berater_ability_darf_ausfuehren',
			'meta'                => array(
				'annotations'  => $definition['annotations'],
				'show_in_rest' => false,
				'mcp'          => array( 'public' => true ),
			),
		);
		if ( isset( $definition['input_schema'] ) ) {
			$args['input_schema'] = $definition['input_schema'];
		}
		wp_register_ability( KI_BERATER_ABILITY_PREFIX . '/' . $name, $args );
	}
}

function ki_berater_ability_darf_ausfuehren() {
	return current_user_can( 'manage_options' );
}

/**
 * Die neun Werkzeuge. Felder und Ausschluesse wie admin/mcp_bridge.py.
 */
function ki_berater_ability_definitionen() {
	$lesend    = array(
		'readonly'    => true,
		'destructive' => false,
		'idempotent'  => true,
	);
	$ersetzend = array(
		'readonly'    => false,
		'destructive' => true,
		'idempotent'  => true,
	);
	$text      = array( 'type' => 'string' );
	$rolle     = array(
		'type' => 'string',
		'enum' => KI_BERATER_RICHTLINIEN_SEITEN_TYPEN,
	);

	return array(
		'einstellungen-lesen'    => array(
			'label'       => __( 'Read settings', 'dtpm-ai-sale-assistant-woocommerce' ),
			'description' => __( 'Reads the current assistant settings of this store (AI provider and model, escalation contact, widget title, knowledge pool participation and more).', 'dtpm-ai-sale-assistant-woocommerce' ),
			'annotations' => $lesend,
			'callback'    => 'ki_berater_ability_einstellungen_lesen',
		),
		'einstellungen-aendern'  => array(
			'label'        => __( 'Change settings', 'dtpm-ai-sale-assistant-woocommerce' ),
			'description'  => __( 'Changes assistant settings of this store. Fields that are not provided stay unchanged. AI provider API keys cannot be set here.', 'dtpm-ai-sale-assistant-woocommerce' ),
			'annotations'  => $ersetzend,
			'callback'     => 'ki_berater_ability_einstellungen_aendern',
			'input_schema' => array(
				'type'                 => 'object',
				'properties'           => array(
					'billing_mode'           => array(
						'type' => 'string',
						'enum' => array( 'wissenspool', 'privat' ),
					),
					'llm_sourcing'           => array(
						'type' => 'string',
						'enum' => array( 'platform', 'byok' ),
					),
					'eskalation_typ'         => array(
						'type' => 'string',
						'enum' => array( 'email', 'url' ),
					),
					'eskalation_ziel'        => $text,
					'chat_widget_titel'      => $text,
					'byok_anbieter'          => array(
						'type' => 'string',
						'enum' => array( 'anthropic', 'mistral', 'openai' ),
					),
					'byok_modell_anthropic'  => $text,
					'byok_modell_mistral'    => $text,
					'byok_modell_openai'     => $text,
					'fragevorschlaege_aktiv' => array( 'type' => 'boolean' ),
					'wissenspool_teilnahme'  => array( 'type' => 'boolean' ),
				),
				'minProperties'        => 1,
				'additionalProperties' => false,
			),
		),
		'richtlinien-lesen'      => array(
			'label'       => __( 'Read store policies', 'dtpm-ai-sale-assistant-woocommerce' ),
			'description' => __( 'Reads the stored policy texts the service assistant answers from (shipping, returns, withdrawal, payment, FAQ).', 'dtpm-ai-sale-assistant-woocommerce' ),
			'annotations' => $lesend,
			'callback'    => 'ki_berater_ability_richtlinien_lesen',
		),
		'richtlinien-aendern'    => array(
			'label'        => __( 'Change store policies', 'dtpm-ai-sale-assistant-woocommerce' ),
			'description'  => __( 'Replaces the policy text of one or more roles (versand = shipping, retoure = returns, widerruf = withdrawal, zahlung = payment, faq). If a page is assigned to a role, the text of that page replaces this text again as soon as the page changes. For a lasting change, edit the page itself.', 'dtpm-ai-sale-assistant-woocommerce' ),
			'annotations'  => $ersetzend,
			'callback'     => 'ki_berater_ability_richtlinien_aendern',
			'input_schema' => array(
				'type'                 => 'object',
				'properties'           => array(
					'richtlinien' => array(
						'type'     => 'array',
						'minItems' => 1,
						'items'    => array(
							'type'                 => 'object',
							'properties'           => array(
								'seiten_typ' => $rolle,
								'text'       => $text,
							),
							'required'             => array( 'seiten_typ', 'text' ),
							'additionalProperties' => false,
						),
					),
				),
				'required'             => array( 'richtlinien' ),
				'additionalProperties' => false,
			),
		),
		'richtlinien-entfernen'  => array(
			'label'        => __( 'Remove a store policy', 'dtpm-ai-sale-assistant-woocommerce' ),
			'description'  => __( 'Removes the stored policy text of one role (versand = shipping, retoure = returns, widerruf = withdrawal, zahlung = payment, faq). A page assigned to the role stays assigned and is sent again as soon as it changes.', 'dtpm-ai-sale-assistant-woocommerce' ),
			'annotations'  => $ersetzend,
			'callback'     => 'ki_berater_ability_richtlinien_entfernen',
			'input_schema' => array(
				'type'                 => 'object',
				'properties'           => array( 'seiten_typ' => $rolle ),
				'required'             => array( 'seiten_typ' ),
				'additionalProperties' => false,
			),
		),
		'tonalitaet-lesen'       => array(
			'label'       => __( 'Read tone of voice', 'dtpm-ai-sale-assistant-woocommerce' ),
			'description' => __( 'Reads the stored tone of voice of the assistant and where it came from.', 'dtpm-ai-sale-assistant-woocommerce' ),
			'annotations' => $lesend,
			'callback'    => 'ki_berater_ability_tonalitaet_lesen',
		),
		'tonalitaet-aendern'     => array(
			'label'        => __( 'Change tone of voice', 'dtpm-ai-sale-assistant-woocommerce' ),
			'description'  => __( 'Sets the tone of voice of the assistant and replaces the previous description completely.', 'dtpm-ai-sale-assistant-woocommerce' ),
			'annotations'  => $ersetzend,
			'callback'     => 'ki_berater_ability_tonalitaet_aendern',
			'input_schema' => array(
				'type'                 => 'object',
				'properties'           => array( 'tonalitaet_beschreibung' => $text ),
				'required'             => array( 'tonalitaet_beschreibung' ),
				'additionalProperties' => false,
			),
		),
		'tonalitaet-analysieren' => array(
			'label'        => __( 'Analyze tone of voice', 'dtpm-ai-sale-assistant-woocommerce' ),
			'description'  => __( 'Analyzes the given store pages with AI and returns suggestions for the tone of voice. Nothing is saved.', 'dtpm-ai-sale-assistant-woocommerce' ),
			// Speichert nichts, loest aber einen KI-Aufruf aus - deshalb nicht
			// als "nur lesend" markiert, damit Clients vorher nachfragen.
			'annotations'  => array(
				'readonly'    => false,
				'destructive' => false,
				'idempotent'  => false,
			),
			'callback'     => 'ki_berater_ability_tonalitaet_analysieren',
			'input_schema' => array(
				'type'                 => 'object',
				'properties'           => array(
					'urls'    => array(
						'type'     => 'array',
						'minItems' => 1,
						'items'    => $text,
					),
					'sprache' => $text,
				),
				'required'             => array( 'urls' ),
				'additionalProperties' => false,
			),
		),
		'guthaben-abrufen'       => array(
			'label'       => __( 'Read conversation credit', 'dtpm-ai-sale-assistant-woocommerce' ),
			'description' => __( 'Reads the conversation credit of this store (purchased, used, remaining, next expiry date). Nothing can be purchased here.', 'dtpm-ai-sale-assistant-woocommerce' ),
			'annotations' => $lesend,
			'callback'    => 'ki_berater_ability_guthaben_abrufen',
		),
	);
}

function ki_berater_ability_einstellungen_lesen() {
	return ki_berater_ability_kern_api( 'GET', 'tenants/me?tenant_id={tenant_id}' );
}

function ki_berater_ability_einstellungen_aendern( $input ) {
	return ki_berater_ability_kern_api( 'PATCH', 'tenants/settings', (array) $input, true );
}

function ki_berater_ability_richtlinien_lesen() {
	return ki_berater_ability_kern_api( 'GET', 'tenants/{tenant_id}/richtlinien' );
}

function ki_berater_ability_richtlinien_aendern( $input ) {
	return ki_berater_ability_kern_api( 'PATCH', 'tenants/{tenant_id}/richtlinien', (array) $input );
}

function ki_berater_ability_richtlinien_entfernen( $input ) {
	$input = (array) $input;
	return ki_berater_ability_kern_api( 'DELETE', 'tenants/{tenant_id}/richtlinien/' . rawurlencode( $input['seiten_typ'] ) );
}

function ki_berater_ability_tonalitaet_lesen() {
	return ki_berater_ability_kern_api( 'GET', 'tonality?tenant_id={tenant_id}' );
}

function ki_berater_ability_tonalitaet_aendern( $input ) {
	return ki_berater_ability_kern_api( 'POST', 'tonality/save', (array) $input, true );
}

function ki_berater_ability_tonalitaet_analysieren( $input ) {
	// Laedt mehrere Seiten und wartet auf eine KI-Antwort.
	return ki_berater_ability_kern_api( 'POST', 'tonality/analyze', (array) $input, true, 60 );
}

function ki_berater_ability_guthaben_abrufen() {
	return ki_berater_ability_kern_api( 'POST', 'tenants/guthaben-stand', array(), true );
}

/**
 * Gemeinsamer Kern-API-Aufruf aller Abilities.
 *
 * @param string     $methode               HTTP-Methode.
 * @param string     $pfad                  Pfad ohne fuehrenden Schraegstrich, {tenant_id} wird ersetzt.
 * @param array|null $daten                 JSON-Body oder null fuer keinen Body.
 * @param bool       $tenant_id_im_body     Ob der Endpunkt die tenant_id im Body erwartet.
 * @param int        $timeout               Sekunden.
 * @return array|WP_Error Dekodierte Antwort oder Fehler.
 */
function ki_berater_ability_kern_api( $methode, $pfad, $daten = null, $tenant_id_im_body = false, $timeout = 15 ) {
	if ( ! ki_berater_hat_eingerichtete_verbindung() ) {
		return new WP_Error(
			'ki_berater_nicht_verbunden',
			__( 'This store is not connected to the DT-PM AI Sale Assistant service yet.', 'dtpm-ai-sale-assistant-woocommerce' )
		);
	}

	$tenant_id = get_option( 'ki_berater_tenant_id' );
	$args      = array(
		'method'  => $methode,
		'headers' => ki_berater_auth_headers(),
		'timeout' => $timeout,
	);
	if ( null !== $daten ) {
		if ( $tenant_id_im_body ) {
			// Nach den Eingaben gesetzt - die Eingabe kann sie nie ueberschreiben.
			$daten['tenant_id'] = $tenant_id;
		}
		$args['headers']['Content-Type'] = 'application/json';
		$args['body']                    = wp_json_encode( $daten );
	}

	$response = wp_remote_request(
		trailingslashit( KI_BERATER_API_URL ) . str_replace( '{tenant_id}', rawurlencode( $tenant_id ), $pfad ),
		$args
	);
	if ( is_wp_error( $response ) ) {
		return new WP_Error(
			'ki_berater_nicht_erreichbar',
			__( 'The DT-PM AI Sale Assistant service could not be reached - please try again in a moment.', 'dtpm-ai-sale-assistant-woocommerce' )
		);
	}

	$status = (int) wp_remote_retrieve_response_code( $response );
	$body   = json_decode( wp_remote_retrieve_body( $response ), true );
	if ( 200 === $status && is_array( $body ) ) {
		return $body;
	}

	$meldung = sprintf(
		/* translators: %d: HTTP status code */
		__( 'The DT-PM AI Sale Assistant service rejected the request (HTTP %d).', 'dtpm-ai-sale-assistant-woocommerce' ),
		$status
	);
	$detail = is_array( $body ) && isset( $body['detail'] ) ? ki_berater_ability_fehlerdetail( $body['detail'] ) : '';
	return new WP_Error( 'ki_berater_abgelehnt', '' !== $detail ? $meldung . ' ' . $detail : $meldung );
}

/**
 * "detail" der Kern-API ist entweder ein Text oder (HTTP 422) eine Liste von
 * Pruefmeldungen. Von diesen nur "msg" - "input" wiederholt die Eingabe.
 */
function ki_berater_ability_fehlerdetail( $detail ) {
	if ( is_string( $detail ) ) {
		return $detail;
	}
	if ( ! is_array( $detail ) ) {
		return '';
	}
	$meldungen = array();
	foreach ( $detail as $eintrag ) {
		if ( is_array( $eintrag ) && isset( $eintrag['msg'] ) && is_string( $eintrag['msg'] ) ) {
			$meldungen[] = $eintrag['msg'];
		}
	}
	return implode( ' ', $meldungen );
}
