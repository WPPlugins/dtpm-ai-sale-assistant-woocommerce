// DT-196 Punkt 7: Bundle-Einstiegspunkt fuer scripts/build.mjs - buendelt
// Kern + WordPress-Adapter zu einem globalen DTPM (IIFE), fuer ein
// KUENFTIGES <script>-Tag in frontend/chat-widget.php (NOCH NICHT so
// verdrahtet, siehe BERICHT-DT-196.md Abschnitt 5/Punkt 7). Das eigentliche
// Zusammenbauen von config (aus window.kiBeraterChatWidgetConfig oder einem
// Nachfolger davon) + adapter.getSession() usw. bleibt bewusst Sache des
// kuenftigen Verdrahtungspunkts selbst, nicht dieser Bundle-Datei - sie
// liefert nur beide Bausteine fertig zusammengepackt aus.
import { init } from '../../src/core.js';
import { createWordPressAdapter } from './index.js';

export { init, createWordPressAdapter };
