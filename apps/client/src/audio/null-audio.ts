import type { GameAudio } from './types';

/** Silent `GameAudio` (tests, no Web Audio support). */
export function createNullGameAudio(): GameAudio {
  const noop = () => {};
  return {
    state: 'unavailable',
    onStateChange: () => noop,
    setVolumes: noop,
    setScreen: noop,
    ui: noop,
    setZone: noop,
    setSelfPosition: noop,
    setAutoAttacking: noop,
    combatEvents: noop,
    skillSound: noop,
    soundAt: noop,
    setSilence: noop,
    setSurf: noop,
    setIndoors: noop,
    seaTone: noop,
    loadFiles: () => false,
    fileAt: () => null,
    levelUp: noop,
    died: noop,
    prepareSpeech: noop,
    speak: () => Promise.resolve(false),
    speaking: false,
    hush: () => false,
    dispose: noop,
  };
}
