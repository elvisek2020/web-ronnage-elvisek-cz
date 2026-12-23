/**
 * What the shell reads from the running game, without any change of the game: whether a character
 * is in the world (the question before quitting) and whether the sound still waits for a gesture.
 * When the game drops those two attributes, the shell just stops asking and the first click starts
 * the sound like in a browser. `started` = the program of the game drew anything at all; it must
 * stay true for every future version of the game, or the shell would load the page again and again.
 */
export const PROBE_WORLD_ID = 1001;

export const PROBE_SCRIPT = `(() => ({
  world: document.querySelector('[data-testid="hud-menu-button"]') !== null,
  sound: document.querySelector('[data-sound]')?.getAttribute('data-sound') ?? null,
  started: document.querySelector('#hud > *, button, canvas') !== null,
}))()`;

/** @typedef {{ world: boolean, sound: string | null, started: boolean }} PageState */

/** @type {PageState} */
export const NO_PAGE = Object.freeze({ world: false, sound: null, started: false });

/** @param {unknown} value @returns {PageState} */
export function readPageState(value) {
  if (typeof value !== 'object' || value === null) return NO_PAGE;
  const { world, sound, started } = /** @type {Record<string, unknown>} */ (value);
  return {
    world: world === true,
    sound: typeof sound === 'string' ? sound : null,
    started: started === true,
  };
}

/** A key no keyboard sends and the game does not bind; it counts as a gesture for the sound. */
export const WAKE_KEY = 'F24';
export const MAX_WAKES_PER_PAGE = 5;

/**
 * Whether to send the wake key now: the game says its sound waits for a gesture, the window is
 * on the screen and the tries of this page are not used up.
 * @param {PageState} state @param {{ visible: boolean, wakes: number }} window
 */
export function shouldWakeSound(state, { visible, wakes }) {
  return state.sound === 'waiting' && visible && wakes < MAX_WAKES_PER_PAGE;
}
