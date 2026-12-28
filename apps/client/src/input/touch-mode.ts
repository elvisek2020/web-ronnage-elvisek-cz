/**
 * The page is used by fingers (docs/modules/client-touch.md): one state for the whole client, `html.is-touch` for the
 * sheets, `isTouchMode()` for the code and the texts (`touch.<key>`, i18n/index.ts). On from the start on a tablet, also with
 * a trackpad or a pencil beside it (its first page jumped at the first touch), else from the first finger; then it stays for the life of the page, because a layout that jumps harms more than a few big
 * buttons beside a mouse. Without it nothing in the client is different.
 */

/** `html.is-touch`. */
export const TOUCH_CLASS = 'is-touch';
/** `html.has-keys`: a tablet with a real keyboard, the names of the keys are shown again. */
export const KEYS_CLASS = 'has-keys';

export interface TouchDevice {
  /** `navigator.maxTouchPoints`. */
  readonly touchPoints: number;
  /** `(any-pointer: fine)`: a mouse, a trackpad or a pen is there. */
  readonly finePointer: boolean;
  /** `isTablet` (desktop/client-system.ts): a tablet or a phone, by what the device is. */
  readonly tablet?: boolean;
  /** Query of the address: `?touch=1|0` decides for tests and pictures. */
  readonly search: string;
}

/** `on` and `off` for good, `first_finger` = once one comes. A notebook with a touch screen waits: most use its mouse. */
export function touchStart(device: TouchDevice): 'on' | 'off' | 'first_finger' {
  const forced = new URLSearchParams(device.search).get('touch');
  if (forced === '1') return 'on';
  if (forced === '0' || device.touchPoints < 1) return 'off';
  if (device.tablet === true) return 'on';
  return device.touchPoints > 1 && !device.finePointer ? 'on' : 'first_finger';
}

let on = false;
let waiting = new Set<() => void>();

export const isTouchMode = (): boolean => on;

/** Runs now, or once the mode comes. Returns how to give that up. */
export function whenTouch(run: () => void): () => void {
  if (on) {
    run();
    return () => undefined;
  }
  waiting.add(run);
  return () => void waiting.delete(run);
}

export interface TouchModePage extends TouchDevice {
  readonly root: Pick<HTMLElement, 'classList'>;
  readonly window: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  /** A key the game is bound to (`KeyboardEvent.code`). */
  readonly gameKey: (code: string) => boolean;
  /** What is written there is no key of the game. */
  readonly isTyping: (target: EventTarget | null) => boolean;
}

/** Once per page, before the first text is made. */
export function bindTouchMode(page: TouchModePage): void {
  const { window: win, root } = page;
  on = false;
  waiting = new Set();

  const onKey = (event: KeyboardEvent) => {
    if (page.isTyping(event.target) || !page.gameKey(event.code)) return;
    root.classList.add(KEYS_CLASS);
    win.removeEventListener('keydown', onKey, true);
  };
  const start = () => {
    on = true;
    root.classList.add(TOUCH_CLASS);
    win.addEventListener('keydown', onKey, true);
    const runs = waiting;
    waiting = new Set();
    for (const run of runs) run();
  };

  const decision = touchStart(page);
  if (decision === 'on') start();
  if (decision !== 'first_finger') return;
  const onFinger = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') return;
    win.removeEventListener('pointerdown', onFinger, true);
    start();
  };
  win.addEventListener('pointerdown', onFinger, true);
}
