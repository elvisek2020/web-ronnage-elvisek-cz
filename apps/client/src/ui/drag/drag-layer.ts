/**
 * M4.16 (docs/milestones/M4.16.md §5): the one implementation of `DragLayer` (contracts.ts), pointer
 * events only. A press arms a source, `DRAG_START_PX` of travel starts the drag: a copy of the icon
 * follows the pointer, the target under it lights up. `App.escape` asks `current` first, so `Esc` ends a
 * drag before it closes a window; the right button, `pointercancel` and a lost window do the same.
 * A finger needs more travel, or a rest first where the source says so (`DragSource.finger`); a second finger or a window
 * that dims the world ends what it does.
 *
 * All listeners of a press stand on `window` in the capture phase and only while it lasts: the source
 * may be redrawn meanwhile and nobody below can swallow the release.
 */
import './drag.css';
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import {
  DRAG_START_PX,
  FINGER_DRAG_START_PX,
  HOLD_MS,
  HOLD_TRAVEL_PX,
  type DragLayer,
  type DragPayload,
  type DragSource,
  type DropTarget,
} from './contracts';
import { LATE_CLICK_MS, swallowClick } from './late-click';

/** Not passive: a listener on the window would otherwise not be allowed to cancel `touchmove`. */
const CAPTURE = { capture: true, passive: false };

export interface DragLayerOptions {
  t: Translate;
  /** Where the picture is drawn: covers the screen, above the windows (drag.css). */
  host: HTMLElement;
  /** Tests: a fake window and hit test. */
  view?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  elementAt?: (x: number, y: number) => Element | null;
}

interface Press {
  readonly element: HTMLElement;
  readonly source: DragSource;
  readonly pointerId: number;
  readonly x: number;
  readonly y: number;
  /** Travel that starts the drag, null = only the rest of a finger does. */
  readonly startPx: number | null;
  readonly finger: boolean;
  /** A window was open when it began (only asked for a finger). */
  readonly inWindow: boolean;
  /** Up and down scrolls the list under the finger, only to the side lifts. */
  readonly aside: boolean;
  /** `timeStamp` of the press. */
  readonly atMs: number;
  /** `over`: the drag ended while the button is still down; its release and click are swallowed. */
  phase: 'armed' | 'dragging' | 'over';
}

interface Running {
  readonly payload: DragPayload;
  readonly layer: HTMLElement;
  readonly ghost: HTMLElement;
  readonly label: HTMLElement;
  /** Client px → local px of the (zoomed) HUD. */
  readonly origin: { left: number; top: number; scale: number };
  target: DropTarget | null;
}

export function createDragLayer(options: DragLayerOptions): DragLayer {
  const { t, host } = options;
  const view = options.view ?? window;
  const elementAt = options.elementAt ?? ((x, y) => document.elementFromPoint(x, y));
  const targets = new Map<Element, DropTarget>();
  let press: Press | null = null;
  let running: Running | null = null;
  let hold: ReturnType<typeof setTimeout> | undefined;

  /** `<html>`: the closed hand over everything (drag.css). */
  const page = () => host.ownerDocument.documentElement as HTMLElement | undefined;
  const stop = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  // --- a press ----------------------------------------------------------------------------------------

  const listeners: readonly [string, (event: Event) => void][] = [
    ['pointermove', (event) => onMove(event as PointerEvent)],
    ['pointerup', (event) => onUp(event as PointerEvent)],
    ['pointercancel', (event) => onLost(event as PointerEvent)],
    ['pointerdown', (event) => onOther(event as PointerEvent)],
    [
      'blur',
      (event) => {
        // The capture phase also brings the blur of every element.
        if (event.target === view) onLost(null);
      },
    ],
    [
      'contextmenu',
      (event) => {
        if (press?.phase !== 'armed') stop(event);
      },
    ],
    ['selectstart', (event) => event.preventDefault()],
    [
      // Safari takes a finger back for the list under it (`touch-action: pan-y`) even after it has lifted a thing.
      'touchmove',
      (event) => {
        if (press && press.phase !== 'armed' && event.cancelable) event.preventDefault();
      },
    ],
  ];

  function arm(next: Press): void {
    if (press) release();
    press = next;
    if (next.startPx === null) hold = setTimeout(rested, HOLD_MS);
    for (const [type, listener] of listeners) view.addEventListener(type, listener, CAPTURE);
  }

  function release(): void {
    clearTimeout(hold);
    if (running) finish(null);
    press = null;
    for (const [type, listener] of listeners) view.removeEventListener(type, listener, true);
  }

  /** Takes the thing of the press along; without one it stays a click. */
  function lift(): boolean {
    const payload = press?.source.payload();
    if (press && payload) {
      begin(press, payload);
      return true;
    }
    release();
    return false;
  }

  /** The finger has rested: the picture appears under it at once, before it moves. */
  function rested(): void {
    if (press && lift()) follow(press.x, press.y);
  }

  /** On a page that stood still the timer of the rest comes before what the finger did in time: it did not rest. */
  function tooSoon(from: Press, event: PointerEvent): boolean {
    return from.startPx === null && event.timeStamp - from.atMs < HOLD_MS;
  }

  /** Where the thing is carried: a finger that has only rested leaves it in its place, however it trembles. */
  function spot(from: Press, event: PointerEvent): { x: number; y: number } {
    const at = { x: event.clientX, y: event.clientY };
    const rests =
      from.startPx === null && Math.hypot(at.x - from.x, at.y - from.y) < HOLD_TRAVEL_PX;
    return rests ? { x: from.x, y: from.y } : at;
  }

  function onMove(event: PointerEvent): void {
    if (!press || event.pointerId !== press.pointerId) return;
    if (event.pointerType === 'mouse') {
      // Released outside of the window: the browser did not tell.
      if ((event.buttons & 1) === 0) {
        release();
        return;
      }
      if (press.phase === 'dragging' && (event.buttons & 2) !== 0) {
        cancel();
        return;
      }
    }
    const [dx, dy] = [event.clientX - press.x, event.clientY - press.y];
    const travel = Math.hypot(dx, dy);
    if (press.phase === 'armed') {
      if (travel < (press.startPx ?? HOLD_TRAVEL_PX)) return;
      if (press.startPx === null || (press.aside && Math.abs(dx) <= Math.abs(dy))) {
        // It slipped before it had rested, or it scrolls: a tap or nothing, as the browser decides.
        release();
        return;
      }
      if (!lift()) return;
    } else if (tooSoon(press, event)) {
      if (travel >= HOLD_TRAVEL_PX) release();
      return;
    }
    if (press.phase === 'dragging' && !covered()) {
      const { x, y } = spot(press, event);
      follow(x, y);
    }
  }

  function onUp(event: PointerEvent): void {
    if (!press || event.pointerId !== press.pointerId) return;
    const carried = press.phase !== 'armed' && !tooSoon(press, event);
    if (carried) swallowClick(view, press.finger ? LATE_CLICK_MS : 0);
    if (carried && press.phase === 'dragging' && !covered()) {
      const at = spot(press, event);
      follow(at.x, at.y);
      finish(at);
    }
    release();
  }

  function onLost(event: PointerEvent | null): void {
    if (event === null || event.pointerId === press?.pointerId) release();
  }

  /** Two fingers carry nothing: a drag ends, a press that only waited is a plain one again (`ui/touch/second-finger.ts`). */
  function onOther(event: PointerEvent): void {
    if (press?.finger && event.pointerId !== press.pointerId) cancel();
  }

  /** A window has come over the bar meanwhile: letting go on it must not take the thing off. */
  function covered(): boolean {
    if (!press?.finger || press.inWindow || !windowOpen()) return false;
    cancel();
    return true;
  }

  /** A window lies over the darkened world (`ui/window-stage.ts`). */
  const windowOpen = () => host.querySelector('.rl-scrim')?.classList.contains('is-on') === true;

  // --- the drag ---------------------------------------------------------------------------------------

  function begin(from: Press, payload: DragPayload): void {
    const { element, source } = from;
    from.phase = 'dragging';
    const picture = source.picture();
    const label = el('span', { className: 'drag-ghost__label', text: t('ui.bar_drag.remove') });
    label.hidden = true;
    const ghost = el('div', { className: 'drag-ghost' }, picture, label);
    const layer = el('div', { className: 'drag-layer', attrs: { 'aria-hidden': 'true' } }, ghost);
    const size = element.getBoundingClientRect();
    host.append(layer);
    const box = layer.getBoundingClientRect();
    const scale = layer.offsetWidth > 0 ? box.width / layer.offsetWidth : 1;
    picture.classList.add('drag-ghost__picture');
    ghost.style.setProperty('--drag-size', `${Math.min(size.width, size.height) / scale}px`);
    running = {
      payload,
      layer,
      ghost,
      label,
      origin: { left: box.left, top: box.top, scale },
      target: null,
    };
    element.classList.add('drag-source--lifted');
    page()?.classList.add('is-dragging');
    source.started?.(payload);
  }

  function follow(x: number, y: number): void {
    if (!running || !press) return;
    const { ghost, label, origin, payload } = running;
    ghost.style.transform = `translate3d(${(x - origin.left) / origin.scale}px, ${(y - origin.top) / origin.scale}px, 0)`;
    const target = targetAt(x, y, payload);
    if (target !== running.target) {
      running.target?.over(false);
      running.target = target;
      target?.over(true);
    }
    label.hidden =
      target !== null || (press.source.outside?.(payload, { x, y }) ?? 'nothing') === 'nothing';
  }

  /** The innermost registered element under the pointer, when a drop does something there. */
  function targetAt(x: number, y: number, payload: DragPayload): DropTarget | null {
    for (let node = elementAt(x, y); node; node = node.parentElement) {
      const target = targets.get(node);
      if (target) return target.accepts(payload) ? target : null;
    }
    return null;
  }

  /** Ends the running drag: a drop at `at`, or without a change (null). */
  function finish(at: { x: number; y: number } | null): void {
    if (!running || !press) return;
    const { payload, target, layer } = running;
    const { source, element } = press;
    running = null;
    press.phase = 'over';
    target?.over(false);
    layer.remove();
    element.classList.remove('drag-source--lifted');
    page()?.classList.remove('is-dragging');
    try {
      if (at && target) target.drop(payload);
      else if (at) source.droppedOutside?.(payload, at);
    } finally {
      source.ended?.();
      for (const each of [...targets.values()]) each.ended?.();
    }
  }

  function cancel(): void {
    if (running) finish(null);
    else if (press?.phase === 'armed') release();
  }

  return {
    source(element, source) {
      const onDown = (event: PointerEvent) => {
        // Ctrl + click is the right button of a Mac.
        if (!event.isPrimary || event.button !== 0 || event.ctrlKey) return;
        const { pointerId, clientX: x, clientY: y, timeStamp: atMs } = event;
        const finger = event.pointerType === 'touch';
        const lifts = finger ? (source.finger ?? 'move') : null;
        let startPx: number | null = DRAG_START_PX;
        if (lifts) startPx = lifts === 'hold' ? null : FINGER_DRAG_START_PX;
        const aside = lifts === 'aside';
        const inWindow = finger && windowOpen();
        arm({
          element,
          source,
          pointerId,
          x,
          y,
          startPx,
          finger,
          inWindow,
          aside,
          atMs,
          phase: 'armed',
        });
      };
      const noNative = (event: Event) => event.preventDefault();
      element.classList.add('drag-source');
      element.addEventListener('pointerdown', onDown);
      element.addEventListener('dragstart', noNative);
      return () => {
        element.classList.remove('drag-source');
        element.removeEventListener('pointerdown', onDown);
        element.removeEventListener('dragstart', noNative);
      };
    },
    target(element, target) {
      targets.set(element, target);
      return () => {
        if (running?.target === target) {
          target.over(false);
          running.target = null;
        }
        targets.delete(element);
      };
    },
    get current() {
      return running?.payload ?? null;
    },
    cancel,
    destroy() {
      if (press) release();
      targets.clear();
    },
  };
}
