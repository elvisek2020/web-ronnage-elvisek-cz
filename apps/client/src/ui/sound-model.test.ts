import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type AudioSettings } from '../settings/settings-schema';
import { SOUND_STATE_ICONS, soundAfterClick, soundButtonState } from './sound-model';

function master(volume: number, muted: boolean): AudioSettings {
  return { ...DEFAULT_SETTINGS.audio, master: { volume, muted } };
}

describe('soundButtonState', () => {
  it.each([
    ['running', 80, false, 'on'],
    ['locked', 80, false, 'waiting'],
    ['running', 80, true, 'muted'],
    ['locked', 80, true, 'muted'],
    ['running', 0, false, 'muted'],
    ['unavailable', 80, false, 'unavailable'],
    ['unavailable', 80, true, 'unavailable'],
  ] as const)('%s, volume %i, muted %s → %s', (state, volume, muted, expected) => {
    expect(soundButtonState(state, master(volume, muted))).toBe(expected);
  });
});

describe('soundAfterClick', () => {
  it('toggles the master mute and keeps the volume', () => {
    expect(soundAfterClick('on', master(35, false))?.master).toEqual({ volume: 35, muted: true });
    expect(soundAfterClick('muted', master(35, true))?.master).toEqual({
      volume: 35,
      muted: false,
    });
  });

  it('unmutes a zero volume to the default one', () => {
    expect(soundAfterClick('muted', master(0, false))?.master).toEqual({
      volume: DEFAULT_SETTINGS.audio.master.volume,
      muted: false,
    });
  });

  it('changes nothing while waiting for the browser or without Web Audio', () => {
    expect(soundAfterClick('waiting', master(80, false))).toBeNull();
    expect(soundAfterClick('unavailable', master(80, false))).toBeNull();
  });
});

describe('sound icons', () => {
  it('draws waves only while something can be heard', () => {
    const { on, muted, waiting } = SOUND_STATE_ICONS;
    expect(new Set([on, muted, waiting]).size).toBe(3);
  });
});
