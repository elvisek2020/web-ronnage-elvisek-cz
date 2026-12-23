/**
 * M4.15 (docs/milestones/M4.15.md §3): what the sound buttons say and do (world HUD, title screen,
 * settings). Pure, tested in node. The browser's side (`GameAudio.state`) and the player's side
 * (`settings.audio.master`) become one state, so "on" is shown only when sound can be heard.
 */
import type { AudioState } from '../audio/types';
import { DEFAULT_SETTINGS, type AudioSettings } from '../settings/settings-schema';

export type SoundButtonState = 'muted' | 'waiting' | 'on' | 'unavailable';

/** i18n keys of the state texts (tooltip, settings). */
export const SOUND_STATE_KEYS: Readonly<Record<SoundButtonState, string>> = {
  muted: 'ui.sound.muted',
  waiting: 'ui.sound.waiting',
  on: 'ui.sound.on',
  unavailable: 'ui.sound.unavailable',
};

/** Every state has its own drawing: waves only when something can be heard. */
export const SOUND_STATE_ICONS = {
  muted: 'speaker_off',
  waiting: 'speaker_wait',
  on: 'speaker',
  unavailable: 'speaker_off',
} as const satisfies Readonly<Record<SoundButtonState, string>>;

export function soundButtonState(state: AudioState, settings: AudioSettings): SoundButtonState {
  if (state === 'unavailable') return 'unavailable';
  if (settings.master.muted || settings.master.volume === 0) return 'muted';
  return state === 'running' ? 'on' : 'waiting';
}

/**
 * Audio settings after a click in `state`, or null when nothing changes: waiting (the click itself
 * unlocks the sound) and unavailable. Unmuting at volume 0 returns to the default volume.
 */
export function soundAfterClick(
  state: SoundButtonState,
  settings: AudioSettings,
): AudioSettings | null {
  const { master } = settings;
  switch (state) {
    case 'on':
      return { ...settings, master: { ...master, muted: true } };
    case 'muted':
      return {
        ...settings,
        master: {
          volume: master.volume === 0 ? DEFAULT_SETTINGS.audio.master.volume : master.volume,
          muted: false,
        },
      };
    case 'waiting':
    case 'unavailable':
      return null;
  }
}
