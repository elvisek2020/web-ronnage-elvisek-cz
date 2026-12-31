/**
 * Client entrypoint: mounts the 3D view and the HTML overlay, then hands over to the screen state
 * machine (title -> login -> character -> world). The client holds no game rules; it renders what
 * the server decides. M6.2: loaded by `entry.ts` (index.html) unless photo mode is requested.
 */
// P1: first import, so the client error capture is installed before any other module runs
// (bug reports attach the newest errors, redacted).
import { clientErrors } from './diagnostics/capture';
import './ui/hud.css';
// M4.4: one stylesheet per feature (docs/milestones/M4.4.md §10); order = cascade order.
import './ui/styles/shell.css';
import './ui/styles/settings.css';
import './ui/styles/lobby.css';
import './ui/styles/nav.css';
import './ui/styles/controls.css';
// M4.3: optional OFL web fonts (W1's `@font-face` sheet); the glob imports it only if it exists.
import.meta.glob('./ui/styles/fonts.css', { eager: true });
// P1: password reset screens and the bug report dialog.
import './ui/styles/ops.css';
// M4.6: first-steps guide panel (W4's sheet).
import './ui/styles/tutorial.css';
// M6.7: a tablet (docs/modules/client-touch.md); all values are zero without one.
import './ui/touch/page.css';
import { createAccountSettings } from './account-settings/account-settings';
import { createSyncedStorage } from './account-settings/synced-storage';
import { App } from './app';
import { bakedAudioManifest, createGameAudio } from './audio';
import { createChatSettingsStore } from './chat/chat-settings';
import { clientSystem, isPad, isTablet } from './desktop/client-system';
import { i18nKeys, LOCALE, t } from './i18n';
import { newsReleases } from './news/news-model';
import { createApiClient } from './session/icon-sign-in';
import {
  bindWheelZoom,
  bindWorldInput,
  isKeyboardWidget,
  isTypingTarget,
  trackKeyboardFocus,
} from './input';
import { keepPageStill } from './input/browser-gestures';
import { bindEscapeKey } from './input/escape-key';
import { bindAdminKeys } from './input/admin-keys';
import { bindInventoryKeys } from './input/inventory-keys';
import { actionsByCode } from './input/keymap';
import { bindPhoneCamera } from './input/phone-camera';
import { bindPhoneMode, isPhoneMode } from './input/phone-mode';
import { bindTouchMode, isTouchMode, whenTouch } from './input/touch-mode';
import { colyseusEndpoint, simulatedLagFromSearch } from './net';
import { WorldView } from './render';
import {
  createSettingsStore,
  firstQuality,
  rememberChosenQuality,
  renderQualityOf,
  scaleDragPixels,
  scaleTiltPixels,
  scaleYawDirection,
  type ClientSettings,
} from './settings';
import { createHud } from './ui';
import { dropMapPins } from './ui/nav/nav-storage';
import { createFullscreen, inOwnWindow, installHint } from './ui/fullscreen';
import { bakedTutorial } from './ui/tutorial';
import { bakedWorldGuide } from './world-guide';
import { showHeld, startTouch } from './ui/touch';
// Last: over the sheet of every window.
import './ui/touch/touch.css';
// A phone, over all of that.
import './ui/touch/phone/phone-lanes.css';
import './ui/touch/phone/phone-keyboard.css';
import './ui/touch/phone/phone-windows.css';
import './ui/touch/phone/phone-map.css';
import './ui/touch/phone/phone-lobby.css';
import './ui/touch/phone/phone.css';

function requireElement(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id} in index.html`);
  return el;
}

/** `localStorage`, or null when the browser blocks it (settings then live in memory only). */
function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

keepPageStill({ document, window, touchPoints: navigator.maxTouchPoints });
bindPhoneMode(document.documentElement, {
  handheld: isTablet(navigator),
  screen: window.screen,
  search: window.location.search,
});
// M6.7: before the first text, fingers have some of their own.
bindTouchMode({
  root: document.documentElement,
  window,
  touchPoints: navigator.maxTouchPoints,
  finePointer: window.matchMedia('(any-pointer: fine)').matches,
  tablet: isTablet(navigator) || isPhoneMode(),
  search: window.location.search,
  gameKey: (code) => actionsByCode(settings.get().controls.bindings).has(code),
  isTyping: isTypingTarget,
});
document.documentElement.lang = LOCALE;
document.title = t('app.title');

// M4.4: settings first (the renderer is created with the stored quality), then audio.
// M4.16 (ADR 0056): the stores write through `synced`, so what belongs to the account is noticed.
const synced = createSyncedStorage(browserStorage());
const { storage } = synced;
dropMapPins(storage); // M4.18: the map pin is gone
const first = firstQuality(navigator);
const settings = rememberChosenQuality(
  createSettingsStore({ storage, firstQuality: first }),
  storage,
  { first, fingers: isTouchMode },
);
const chatSettings = createChatSettingsStore({ storage });

/** M4.5: HUD scale (`.hud { zoom: var(--ui-scale) }` in hud.css; CSSOM, not an inline attribute). */
function applyUiScale(scale: number): void {
  // On a phone the size of a button is the size of a thumb; the choice of the account stays as it is.
  document.documentElement.style.setProperty('--ui-scale', String(isPhoneMode() ? 1 : scale));
}
applyUiScale(settings.get().interface.uiScale);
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

let world: WorldView | null = null;
try {
  world = new WorldView(viewport, t, renderQualityOf(settings.get().graphics));
  bindWheelZoom(viewport, world.rig);
  if (isPhoneMode()) bindPhoneCamera(window, world.rig);
} catch {
  hud.showError('error.webgl_unavailable');
}

/** „Šetřit baterii“ also ends what only decorates the page (hud.css, quest-marks.css). */
function applySaving({ saveBattery }: ClientSettings['graphics']): void {
  document.documentElement.classList.toggle('saves-battery', saveBattery);
}
applySaving(settings.get().graphics);

// Every settings change applies at once (M4.4 §4).
settings.subscribe((next) => {
  audio.setVolumes(next.audio);
  world?.applyQuality(renderQualityOf(next.graphics));
  applySaving(next.graphics);
  applyUiScale(next.interface.uiScale);
});

const system = clientSystem(navigator); // ADR 0054
const app = new App({
  t,
  hud,
  api: createApiClient(navigator, storage),
  world,
  endpoint: colyseusEndpoint(window.location.origin),
  location: window.location,
  history: window.history,
  desktopClient: system,
  news: () => newsReleases(i18nKeys(), t),
  settings,
  chatSettings,
  accountSettings: (api) =>
    createAccountSettings({
      synced,
      settings,
      chat: chatSettings,
      tutorialVersion: bakedTutorial()?.version ?? null,
      api,
      events: window,
    }),
  // M6.7: on an iPad a page in full screen ends by a swipe or by the keyboard; the icon on the home screen is better.
  ...(isPad(navigator)
    ? {}
    : {
        fullscreen: createFullscreen({
          document,
          window,
          keyboard: (
            navigator as Navigator & { keyboard?: { lock?(codes: string[]): Promise<void> } }
          ).keyboard,
          shell: system.kind === 'shell',
          mac: /Macintosh/.test(navigator.userAgent),
        }),
      }),
  installHint: installHint(system, navigator, inOwnWindow(window, navigator)),
  audio,
  worldGuide: bakedWorldGuide(),
  navStorage: storage,
  errors: clientErrors,
  // M4.6: first-steps guide progress; dev-only latency simulation (`?lag=150`).
  tutorialStorage: storage,
  simulatedLagMs: simulatedLagFromSearch(window.location.search, import.meta.env.DEV),
});

// M6.7: what listens to fingers; on a computer never.
whenTouch(() => startTouch({ hud: hudRoot, t, view: world }));

if (world) {
  const view = world;
  // Click-to-move, targeting, attack, stop and camera rotation; intents go through the app.
  // M4.5: keys from the binding registry (settings `controls.bindings`), run, map, minimap zoom.
  const input = bindWorldInput(
    viewport,
    {
      camera: () => view.camera,
      enabled: () => app.inWorld,
      moveTo: (x, z) => app.moveTo(x, z),
      stop: () => app.stopMoving(),
      rotateByPixels: (dx) => view.rig.rotateByPixels(scaleDragPixels(dx, settings.get().camera)),
      tiltByPixels: (dy) => view.rig.tiltByPixels(scaleTiltPixels(dy, settings.get().camera)),
      zoomBy: (factor) => view.rig.zoomBy(factor),
      pick: (x, y, reachPx) => view.pick(x, y, reachPx),
      // M6.2: clicks hit the terrain surface, not the y = 0 plane.
      groundHeight: (x, z) => view.heightAt(x, z),
      // M4.8: click scheme (left click on a creature attacks, right click interacts, `sit`).
      classify: (id) => app.classifyEntity(id),
      targetId: () => app.targetId,
      clickAttackMode: () => settings.get().controls.clickAttack,
      select: (id) => app.selectTarget(id),
      attack: (id) => app.attack(id),
      interact: (id) => app.interact(id),
      held: (entity, at) => showHeld(entity, at, { t, view, actions: app.actions }),
      pickup: (id) => app.pickupAt(id),
      toggleSit: () => app.toggleSit(),
      tabTarget: () => app.tabTarget(),
      toggleStats: () => app.toggleCharacterWindow('character'),
      overlayOpen: () => app.overlayOpen,
      mapOpen: () => app.mapOpen,
      toggleMap: () => app.toggleMap(),
      zoomMinimap: (steps) => app.zoomMinimap(steps),
      runHoldChanged: (held) => app.setRunHold(held),
      toggleRun: () => app.toggleRun(),
      moveKeysChanged: () => app.moveKeysChanged(),
      // M7: action bar slots 1–5, the skill book (K), "target my attacker" (T).
      hotbar: (slot) => app.useHotbarSlot(slot),
      toggleSkillBook: () => app.toggleSkillBook(),
      targetAttacker: () => app.targetAttacker(),
    },
    () => settings.get().controls.bindings,
  );
  view.setYawInput(() => scaleYawDirection(input.yawDirection(), settings.get().camera));
  view.setPitchInput(() => input.pitchDirection());
  // M4.6: WASD steering reads the held keys every frame; the player's rotation beats camera follow.
  app.setSteerInput(input);
  view.setUserRotating(() => input.cameraRotating());
}
// M4.4: the one Esc handler (capture phase, before the world input): overlays, game menu, panels.
bindEscapeKey((context) => app.escape(context));
// M5: `pickup` (F, Space) picks up the nearest drop or talks to a person (M6), `inventory` (I, B) is the bag part of
// the character window (M4.14); own listener (clicks on drops go through `bindWorldInput`: left click `pickup`, right click `interact`).
trackKeyboardFocus(window); // M4.16: which control keeps Space for itself
bindInventoryKeys(window, {
  bindings: () => settings.get().controls.bindings,
  state: () => ({ inWorld: app.inWorld }),
  toggleInventory: () => app.toggleCharacterWindow('bag'),
  pickup: () => app.pickupOrTalk(),
  toggleQuests: () => app.toggleQuests(), // M6.1: `J`
  isTyping: isTypingTarget,
  isWidget: isKeyboardWidget,
});
// M4.10: `F10` admin menu „Správa hry“ (staff only; own listener, also closes the open panel).
bindAdminKeys(window, {
  bindings: () => settings.get().controls.bindings,
  state: () => ({
    inWorld: app.inWorld,
    adminOpen: app.adminOpen,
    // M4.14: a dialog above the admin window (its text must not be lost by F10).
    dialogOpen: app.adminDialogOpen,
    staff: app.staff,
  }),
  toggle: () => app.toggleAdminMenu(),
  isTyping: isTypingTarget,
});
void app.boot();

// Leave with consent when the page goes away so the server frees the seat at once;
// rejoin if the browser restores the page from the back/forward cache.
window.addEventListener('pagehide', () => app.pageHidden());
// M4.5: the orientation HUD stops redrawing while the tab is hidden.
document.addEventListener('visibilitychange', () => app.visibilityChanged(document.hidden));
window.addEventListener('pageshow', (event) => {
  if (event.persisted) app.pageShown();
});
