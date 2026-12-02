// Bundle-Einstiegspunkt fuer scripts/build.mjs - buendelt Kern +
// WordPress-Adapter zu einem globalen DTPM (IIFE), geladen von
// frontend/chat-widget.php. Das Zusammenbauen von config (aus
// window.kiBeraterChatWidgetConfig) + adapter.getSession() usw. erledigt
// das Inline-Skript in chat-widget.php, nicht diese Bundle-Datei - sie
// liefert nur beide Bausteine fertig zusammengepackt aus.
import { init } from '../../src/core.js';
import { createWordPressAdapter } from './index.js';

export { init, createWordPressAdapter };
