/**
 * Client entrypoint: mounts the 3D view and the HTML overlay, then hands over to the screen state
 * machine (login -> character -> world). The client holds no game rules; it renders what the
 * server decides.
 */
import './ui/hud.css';
import { ApiClient } from './api';
import { App } from './app';
import { LOCALE, t } from './i18n';
import { bindWheelZoom, bindWorldInput } from './input';
import { colyseusEndpoint } from './net';
import { WorldView } from './render';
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

let world: WorldView | null = null;
try {
  world = new WorldView(viewport, t);
  bindWheelZoom(viewport, world.rig);
} catch {
  hud.showError('error.webgl_unavailable');
}

const app = new App({
  t,
  hud,
  api: new ApiClient(),
  world,
  endpoint: colyseusEndpoint(window.location.origin),
  location: window.location,
  history: window.history,
});

if (world) {
  const view = world;
  // Click-to-move, targeting, attack, stop and camera rotation; intents go through the app.
  const input = bindWorldInput(viewport, {
    camera: () => view.camera,
    enabled: () => app.inWorld,
    moveTo: (x, z) => app.moveTo(x, z),
    stop: () => app.stopMoving(),
    rotateByPixels: (dx) => view.rig.rotateByPixels(dx),
    pick: (x, y) => view.pick(x, y),
    select: (id) => app.selectTarget(id),
    attack: (id) => app.attack(id),
    tabTarget: () => app.tabTarget(),
    clearTarget: () => app.clearTarget(),
    toggleStats: () => app.toggleStats(),
  });
  view.setYawInput(() => input.yawDirection());
}
void app.boot();

// Leave with consent when the page goes away so the server frees the seat at once;
// rejoin if the browser restores the page from the back/forward cache.
window.addEventListener('pagehide', () => app.pageHidden());
window.addEventListener('pageshow', (event) => {
  if (event.persisted) app.pageShown();
});
