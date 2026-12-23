import { beforeEach, describe, expect, it } from 'vitest';
import type { AudioState } from '../audio/types';
import { createSettingsStore } from '../settings/settings-store';
import { installFakeDocument, type FakeElement } from './admin/test-dom';
import { createSoundButton } from './sound-button';

function setup(initial: AudioState = 'locked') {
  const listeners = new Set<() => void>();
  let state = initial;
  const settings = createSettingsStore({ storage: null });
  const texts: string[] = [];
  const clock = { ms: 100 };
  const sound = createSoundButton({
    t: (key) => key,
    audio: {
      get state() {
        return state;
      },
      onStateChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    settings,
    variant: 'settings',
    now: () => clock.ms,
    onState: (_state, text) => texts.push(text),
  });
  return {
    sound,
    settings,
    texts,
    listeners,
    clock,
    button: sound.element as unknown as FakeElement,
    browser: (next: AudioState) => {
      state = next;
      for (const listener of listeners) listener();
    },
  };
}

describe('createSoundButton', () => {
  beforeEach(() => installFakeDocument());

  it('shows waiting, on and muted and toggles the master mute', () => {
    const { button, settings, browser, texts } = setup();
    expect(button.getAttribute('data-sound')).toBe('waiting');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    browser('running');
    expect(button.getAttribute('data-sound')).toBe('on');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    button.click();
    expect(settings.get().audio.master).toEqual({ volume: 80, muted: true });
    expect(button.getAttribute('data-sound')).toBe('muted');
    button.click();
    expect(settings.get().audio.master).toEqual({ volume: 80, muted: false });
    expect(texts).toEqual(['ui.sound.waiting', 'ui.sound.on', 'ui.sound.muted', 'ui.sound.on']);
  });

  it.each(['pointerdown', 'keydown'])(
    'does not mute when the %s of the click already started the sound',
    (press) => {
      // The window listener starts the sound before the button sees the press (Chrome: at once).
      const { button, settings, browser, clock } = setup();
      clock.ms = 501;
      browser('running');
      button.dispatch(press, { timeStamp: 500 });
      button.click();
      expect(settings.get().audio.master.muted).toBe(false);
      button.dispatch(press, { timeStamp: 900 });
      button.click();
      expect(settings.get().audio.master.muted).toBe(true);
    },
  );

  it('is disabled without Web Audio and stops listening when destroyed', () => {
    const { button, sound, listeners } = setup('unavailable');
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('data-sound')).toBe('unavailable');
    sound.destroy();
    expect(listeners.size).toBe(0);
  });
});
