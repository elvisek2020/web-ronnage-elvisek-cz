/**
 * M4.16 (docs/milestones/M4.16.md §5): the one implementation of `DragLayer` (contracts.ts), pointer
 * events only. A press arms a source, `DRAG_START_PX` of travel starts the drag: a copy of the icon
 * follows the pointer, the target under it lights up. `App.escape` asks `current` first, so `Esc` ends a
 * drag before it closes a window; the right button, `pointercancel` and a lost window do the same.
 *
 * All listeners of a press stand on `window` in the capture phase and only while it lasts: the source
 * may be redrawn meanwhile and nobody below can swallow the release.
 */
import './drag.css';
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import {
  DRAG_START_PX,
  type DragLayer,
  type DragPayload,
  type DragSource,
  type DropTarget,
} from './contracts';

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
  ];

  function arm(next: Press): void {
    if (press) release();
    press = next;
    for (const [type, listener] of listeners) view.addEventListener(type, listener, true);
  }

  function release(): void {
    if (running) finish(null);
    press = null;
    for (const [type, listener] of listeners) view.removeEventListener(type, listener, true);
  }

  /** The browser sends the click of a press right after its `pointerup`, in the same task. */
  function swallowClick(): void {
    view.addEventListener('click', stop, true);
    setTimeout(() => view.removeEventListener('click', stop, true));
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
    if (press.phase === 'armed') {
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_START_PX) return;
      const payload = press.source.payload();
      if (!payload) {
        release();
        return;
      }
      begin(press, payload);
    }
    if (press.phase === 'dragging') follow(event.clientX, event.clientY);
  }

  function onUp(event: PointerEvent): void {
    if (!press || event.pointerId !== press.pointerId) return;
    if (press.phase !== 'armed') swallowClick();
    if (press.phase === 'dragging') {
      follow(event.clientX, event.clientY);
      finish({ x: event.clientX, y: event.clientY });
    }
    release();
  }

  function onLost(event: PointerEvent | null): void {
    if (event === null || event.pointerId === press?.pointerId) release();
  }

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
        const { pointerId, clientX: x, clientY: y } = event;
        arm({ element, source, pointerId, x, y, phase: 'armed' });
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
