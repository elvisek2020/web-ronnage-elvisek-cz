/**
 * Client entrypoint: mounts the 3D view and the HTML overlay, then hands over to the screen state
 * machine (title -> login -> character -> world). The client holds no game rules; it renders what
 * the server decides.
 */
import './ui/hud.css';
// M4.4: one stylesheet per feature (docs/milestones/M4.4.md §10); order = cascade order.
import './ui/styles/shell.css';
import './ui/styles/settings.css';
import './ui/styles/lobby.css';
// M4.3: optional OFL web fonts (W1's `@font-face` sheet); the glob imports it only if it exists.
import.meta.glob('./ui/styles/fonts.css', { eager: true });
import { ApiClient } from './api';
import { App } from './app';
import { bakedAudioManifest, createGameAudio } from './audio';
import { LOCALE, t } from './i18n';
import { bindWheelZoom, bindWorldInput } from './input';
import { bindEscapeKey } from './input/escape-key';
import { colyseusEndpoint } from './net';
import { WorldView } from './render';
import {
  createSettingsStore,
  qualityProfile,
  scaleDragPixels,
  scaleTiltPixels,
  scaleYawDirection,
  type SettingsStorage,
} from './settings';
import { createHud } from './ui';
import { createFpsMeter } from './ui/fps-meter';

function requireElement(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id} in index.html`);
  return el;
}

/** `localStorage`, or null when the browser blocks it (settings then live in memory only). */
function browserStorage(): SettingsStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

document.documentElement.lang = LOCALE;
document.title = t('app.title');

// M4.4: settings first (the renderer is created with the stored quality), then audio.
const settings = createSettingsStore({ storage: browserStorage() });
const audio = createGameAudio({
  manifest: bakedAudioManifest(),
  baseUrl: import.meta.env.BASE_URL,
  // Stereo panning of other players' combat sounds follows the camera (read lazily per sound).
  listenerYaw: () => world?.rig.currentYaw ?? null,
});
audio.setVolumes(settings.get().audio);

const viewport = requireElement('viewport');
const hudRoot = requireElement('hud');
const hud = createHud(hudRoot, t, __APP_VERSION__, { uiSound: (sound) => audio.ui(sound) });
const fpsMeter = createFpsMeter(t);
hudRoot.append(fpsMeter.element);
fpsMeter.setVisible(settings.get().graphics.showFps);

let world: WorldView | null = null;
try {
  world = new WorldView(viewport, t, qualityProfile(settings.get().graphics.quality));
  bindWheelZoom(viewport, world.rig);
} catch {
  hud.showError('error.webgl_unavailable');
}

// Every settings change applies at once (M4.4 §4).
settings.subscribe((next) => {
  audio.setVolumes(next.audio);
  world?.applyQuality(qualityProfile(next.graphics.quality));
  fpsMeter.setVisible(next.graphics.showFps);
});

const app = new App({
  t,
  hud,
  api: new ApiClient(),
  world,
  endpoint: colyseusEndpoint(window.location.origin),
  location: window.location,
  history: window.history,
  settings,
  audio,
});

if (world) {
  const view = world;
  // Click-to-move, targeting, attack, stop and camera rotation; intents go through the app.
  const input = bindWorldInput(viewport, {
    camera: () => view.camera,
    enabled: () => app.inWorld,
    moveTo: (x, z) => app.moveTo(x, z),
    stop: () => app.stopMoving(),
    rotateByPixels: (dx) => view.rig.rotateByPixels(scaleDragPixels(dx, settings.get().camera)),
    tiltByPixels: (dy) => view.rig.tiltByPixels(scaleTiltPixels(dy, settings.get().camera)),
    pick: (x, y) => view.pick(x, y),
    select: (id) => app.selectTarget(id),
    attack: (id) => app.attack(id),
    tabTarget: () => app.tabTarget(),
    clearTarget: () => app.clearTarget(),
    toggleStats: () => app.toggleStats(),
  });
  view.setYawInput(() => scaleYawDirection(input.yawDirection(), settings.get().camera));
  view.setPitchInput(() => input.pitchDirection());
}
// M4.4: the one Esc handler (capture phase, before the world input): overlays, game menu, panels.
bindEscapeKey((context) => app.escape(context));
void app.boot();

// Leave with consent when the page goes away so the server frees the seat at once;
// rejoin if the browser restores the page from the back/forward cache.
window.addEventListener('pagehide', () => app.pageHidden());
window.addEventListener('pageshow', (event) => {
  if (event.persisted) app.pageShown();
});
