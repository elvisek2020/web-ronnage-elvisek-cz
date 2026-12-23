/**
 * M4.15 (docs/milestones/M4.15.md §3): the sound button. One component for the world HUD (small,
 * right of „Herní nabídka“, `WorldHud.mountTopRow`), the title screen (round toggle) and the Zvuk
 * tab. It shows the real state (muted / waiting for a click / on / unavailable) and toggles
 * `settings.audio.master.muted`; the rules are in `sound-model.ts`.
 */
import type { GameAudio } from '../audio/types';
import type { Translate } from '../i18n/translator';
import type { SettingsStore } from '../settings/settings-store';
import { el } from './dom';
import { icon } from './icons';
import {
  SOUND_STATE_ICONS,
  SOUND_STATE_KEYS,
  soundAfterClick,
  soundButtonState,
  type SoundButtonState,
} from './sound-model';
import './styles/sound-button.css';

export interface SoundButtonOptions {
  t: Translate;
  audio: Pick<GameAudio, 'state' | 'onStateChange'>;
  settings: SettingsStore;
  /** Look: the HUD widget, the title screen's round toggle or the settings row. */
  variant: 'hud' | 'round' | 'settings';
  /** Milliseconds on the clock of `Event.timeStamp`. Default `performance.now()` (tests). */
  now?: () => number;
  /** Called with the first state and after every change (the text next to the button). */
  onState?: (state: SoundButtonState, text: string) => void;
}

export interface SoundButton {
  readonly element: HTMLElement;
  destroy(): void;
}

const CLASSES: Readonly<Record<SoundButtonOptions['variant'], string>> = {
  hud: 'hud__panel sound-button sound-button--hud',
  round: 'round-toggle sound-button',
  settings: 'button sound-button sound-button--settings',
};

export function createSoundButton(options: SoundButtonOptions): SoundButton {
  const { t, audio, settings } = options;
  const now = options.now ?? (() => performance.now());
  const button = el('button', {
    className: CLASSES[options.variant],
    attrs: { type: 'button', 'aria-label': t('ui.sound.label') },
  });
  if (options.variant === 'hud') button.setAttribute('data-testid', 'hud-sound');

  let shown: SoundButtonState | null = null;
  /** When the sound the browser was holding started. */
  let startedAt = Number.NEGATIVE_INFINITY;
  const current = () => soundButtonState(audio.state, settings.get().audio);
  const render = () => {
    const state = current();
    if (state === shown) return;
    if (shown === 'waiting' && state === 'on') startedAt = now();
    shown = state;
    const text = t(SOUND_STATE_KEYS[state]);
    button.setAttribute('data-sound', state);
    button.title = text;
    button.setAttribute('aria-pressed', String(state === 'on'));
    button.disabled = state === 'unavailable';
    button.replaceChildren(icon(SOUND_STATE_ICONS[state], 'icon'));
    options.onState?.(state, text);
  };

  // The press itself unlocks the sound (audio/game-audio.ts listens on the window, before this
  // button) and the context may be running before `click` arrives. Such a click only started the
  // sound the player asked for; it must not mute it.
  let pressedAt: number | null = null;
  const press = (event: Event) => {
    pressedAt = event.timeStamp;
  };
  button.addEventListener('pointerdown', press);
  button.addEventListener('keydown', press);
  button.addEventListener('click', (event) => {
    const startedByPress = pressedAt !== null && startedAt >= pressedAt;
    pressedAt = null; // assistive technology may click without a press
    const next = startedByPress ? null : soundAfterClick(current(), settings.get().audio);
    if (next) settings.set({ ...settings.get(), audio: next });
    // After a mouse click the keys belong to the game again (Space would toggle once more).
    if (options.variant === 'hud' && event.detail > 0) button.blur();
  });

  render();
  const offAudio = audio.onStateChange(render);
  const offSettings = settings.subscribe(render);
  return {
    element: button,
    destroy() {
      offAudio();
      offSettings();
    },
  };
}
