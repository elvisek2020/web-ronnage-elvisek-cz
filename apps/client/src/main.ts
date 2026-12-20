/**
 * Client entrypoint: renders the placeholder zone, mounts the HUD and keeps a connection to the
 * zone room. The client holds no game rules; it renders what the server decides.
 */
import './ui/hud.css';
import { LOCALE, t } from './i18n';
import { bindWheelZoom } from './input';
import { ZoneConnection, colyseusEndpoint } from './net';
import { CameraRig, createWorldScene, startRenderer } from './render';
import { createHud } from './ui';

function requireElement(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id} in index.html`);
  return el;
}

document.documentElement.lang = LOCALE;
document.title = t('app.title');

const viewport = requireElement('viewport');
const hud = createHud(requireElement('hud'), t, __APP_VERSION__);

const rig = new CameraRig();
try {
  startRenderer(viewport, createWorldScene(), rig);
  bindWheelZoom(viewport, rig);
} catch {
  hud.showError('error.webgl_unavailable');
}

const connection = new ZoneConnection({
  endpoint: colyseusEndpoint(window.location.origin),
  onStatus: (status) => hud.setStatus(status),
});
connection.start();

// Leave with consent when the page goes away so the server frees the seat at once;
// rejoin if the browser restores the page from the back/forward cache.
window.addEventListener('pagehide', () => void connection.stop());
window.addEventListener('pageshow', (event) => {
  if (event.persisted) connection.start();
});
