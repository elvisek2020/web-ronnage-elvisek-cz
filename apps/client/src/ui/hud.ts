import type { Translate } from '../i18n';
import { isTouchMode } from '../input/touch-mode';
import { createBackdrop } from './backdrop';
import { el, type Screen } from './dom';
import { createOverlayHost, type OverlayHost } from './overlay';
import type { BackdropSlot } from './screen-presentation';

/** UI sounds the HUD triggers itself (delegated listeners, M4.4 §3.8). */
export type HudUiSound = 'click' | 'hover';

export interface HudOptions {
  /** Plays a UI one-shot (`audio.ui`); omitted = silent. */
  uiSound?: (sound: HudUiSound) => void;
}

export interface Hud {
  /** Replaces the current screen (auth, characters, world HUD, loading); closes open overlays. */
  show(screen: Screen): void;
  /** Shows a persistent error banner (i18n key) that outlives screen changes, e.g. no WebGL. */
  showError(i18nKey: string): void;
  /** Version of the server the client talks to (shown as a tooltip next to the client version). */
  setServerVersion(version: string): void;
  /** Full-bleed key art behind the screen (M4.4); null = none (the world shows through). */
  setBackdrop(slot: BackdropSlot | null): void;
  /** Modal panels above the screen (settings, controls, about, game menu). */
  readonly overlays: OverlayHost;
}

/** Controls that click (UI sound); `[data-ui-sound="off"]` opts out (they play their own). */
const CLICKABLE =
  'button, [role="tab"], [role="option"], input[type="checkbox"], input[type="radio"]';
/** Big menu items that also make a soft hover sound. */
const HOVERABLE = '.menu-item';
/** At most one hover sound per this many ms. */
const HOVER_SOUND_GAP_MS = 80;

/**
 * HTML overlay above the canvas: the backdrop, a slot for the current screen, the overlay layer,
 * a persistent error banner and the build version. The overlay ignores pointer events except on
 * interactive panels.
 */
export function createHud(
  root: HTMLElement,
  t: Translate,
  version: string,
  options: HudOptions = {},
): Hud {
  root.classList.add('hud');

  const backdrop = createBackdrop();
  const slot = el('div', { className: 'hud__screen' });
  const overlayLayer = el('div', { className: 'hud__overlays' });
  const banner = el('div', { className: 'hud__panel hud__banner', attrs: { role: 'alert' } });
  banner.hidden = true;
  const versionLabel = el('footer', {
    className: 'hud__version',
    text: t('ui.version', { version }),
  });
  root.append(backdrop.element, slot, overlayLayer, banner, versionLabel);
  const overlays = createOverlayHost(overlayLayer, () => [slot]);
  bindUiSounds(root, options.uiSound);

  let current: Screen | null = null;

  return {
    overlays,
    show(screen) {
      overlays.closeAll();
      current?.destroy?.();
      current = screen;
      slot.replaceChildren(screen.element);
      // Move focus into the new screen for keyboard and screen-reader users.
      // Nobody has pressed a key on a tablet yet: a ring that goes with the first touch would make the page jump. Safari knows
      // `focusVisible`, elsewhere the ring stays; Enter and Tab work as ever.
      const quiet: FocusOptions & { focusVisible?: boolean } = isTouchMode()
        ? { focusVisible: false }
        : {};
      const { element } = screen;
      const first =
        element.querySelector<HTMLElement>('[data-autofocus]') ?? element.querySelector('input');
      first?.focus(quiet);
    },
    showError(key) {
      banner.hidden = false;
      banner.textContent = t(key);
    },
    setServerVersion(serverVersion) {
      versionLabel.title = serverVersion;
      versionLabel.dataset.serverVersion = serverVersion;
    },
    setBackdrop(next) {
      backdrop.set(next);
    },
  };
}

function bindUiSounds(root: HTMLElement, play: ((sound: HudUiSound) => void) | undefined): void {
  if (!play) return;
  const soundTarget = (target: EventTarget | null, selector: string): Element | null => {
    if (!(target instanceof Element)) return null;
    const match = target.closest(selector);
    return match && !match.closest('[data-ui-sound="off"]') ? match : null;
  };
  root.addEventListener(
    'click',
    (event) => {
      if (soundTarget(event.target, CLICKABLE)) play('click');
    },
    { capture: true },
  );
  let lastHover = -Infinity;
  root.addEventListener('pointerover', (event) => {
    const item = soundTarget(event.target, HOVERABLE);
    if (!item || (event.relatedTarget instanceof Node && item.contains(event.relatedTarget))) {
      return;
    }
    if ((item as HTMLButtonElement).disabled || event.timeStamp - lastHover < HOVER_SOUND_GAP_MS) {
      return;
    }
    lastHover = event.timeStamp;
    play('hover');
  });
}
