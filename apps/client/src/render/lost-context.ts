/**
 * M6.7: a tablet short of memory takes the WebGL context of the world away and mostly gives it back (docs/modules/
 * client-touch.md „Ztracený obraz“). Made after the renderer: three's own listeners then run first, they stop its drawing
 * and rebuild its state.
 */
export interface LostContext {
  /** Nothing can be drawn now. */
  readonly lost: boolean;
  /** How many times it was taken in this visit of the page. */
  readonly count: number;
  /** One listener for the life of the page: `true` at the loss, `false` after the first frame that is drawn again. */
  listen(listener: (lost: boolean) => void): void;
  /** A frame is on the canvas. */
  drawn(): void;
  dispose(): void;
}

/**
 * `returned` measures again: the drawing buffer is a new one. `unseen`: no frame is drawn now and none is missed (the
 * lobby, the loading screen), so the picture counts as back at once.
 */
export function watchContext(
  canvas: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
  returned: () => void,
  unseen: () => boolean = () => false,
): LostContext {
  let state: 'here' | 'lost' | 'returning' = 'here';
  let count = 0;
  let tell: (lost: boolean) => void = () => undefined;
  const drawn = () => {
    if (state !== 'returning') return;
    state = 'here';
    tell(false);
  };
  const onLost = (event: Event) => {
    // Else the browser never gives it back.
    event.preventDefault();
    if (state === 'lost') return;
    count++;
    if (state === 'here') tell(true);
    state = 'lost';
  };
  const onRestored = () => {
    if (state !== 'lost') return;
    state = 'returning';
    returned();
    if (unseen()) drawn();
  };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  return {
    get lost() {
      return state === 'lost';
    },
    get count() {
      return count;
    },
    listen(listener) {
      tell = listener;
    },
    drawn,
    dispose() {
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
    },
  };
}
