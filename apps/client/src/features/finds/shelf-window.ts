/**
 * P1: the window „Hubertova sbírka“ at the shelf in Brodec: sixteen niches, under them the words of the one that is chosen. What is not there yet is
 * an empty place without a name. Parts: ui/ledger. When it opens and closes is the business of `feature.ts`, by the rules of a totem.
 */
import type { FindsMessage } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { leftInHud } from '../../ui/dom';
import {
  bindShort,
  bindWindowKeys,
  closeButton,
  focusOn,
  frame,
  h,
  paper,
  pressesButton,
  setKids,
  setText,
  stepFocus,
  type KeyUse,
} from '../../ui/ledger';
import '../../ui/ledger/ledger.css';
import { isTextEntry } from '../../input/escape-key';
import { oneWindow, type ClientFeaturePart } from '../../host/parts';
import { findDrawing } from './drawings';
import { shelfLineKey, type ZoneFinds } from './model';
import './finds.css';

export interface ShelfHudOptions {
  readonly t: Translate;
  readonly slot: HTMLElement;
  readonly sounds: { open(): void; close(): void };
  changed(open: boolean): void;
  /** The keys belong to the window (nothing modal lies above it). */
  keysEnabled(): boolean;
  /** Tests: a fake target. */
  readonly keyTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
}
export interface ShelfHud {
  readonly isOpen: boolean;
  /** `chosen` = the one whose words show, null = the last one found. */
  open(finds: ZoneFinds, state: FindsMessage): void;
  /** The state changed while it is open. */
  update(finds: ZoneFinds, state: FindsMessage): void;
  close(): void;
  readonly part: ClientFeaturePart;
  destroy(): void;
}

/** Niches in a row (finds.css). */
const COLUMNS = 4;
/** Longest entrance of the window (ledger.css, ms). */
const ENTER_MS = 450;

interface View {
  readonly element: HTMLElement;
  update(finds: ZoneFinds, state: FindsMessage): void;
  key(event: KeyboardEvent): KeyUse;
  focus(): void;
}

function createView(t: Translate, close: () => void): View {
  const line = h('p', 'find-shelf__line', { role: 'status' });
  const count = h('strong', 'find-shelf__count');
  const grid = h('div', 'find-grid', { role: 'group', 'aria-label': t('ui.finds.shelf') });
  const name = h('h3', '');
  const words = h('p', '');
  const page = h('div', 'find-shelf__words', { 'aria-live': 'polite' }, name, words);
  const element = frame('find-shelf', t('ui.finds.shelf'));
  element.setAttribute('data-testid', 'find-shelf');
  element.append(
    h(
      'header',
      'find-shelf__head',
      {},
      h(
        'div',
        '',
        {},
        h('h2', 'rl-title', {}, t('ui.finds.shelf')),
        h('p', 'rl-sub', {}, bindShort(t('ui.finds.intro'))),
      ),
      closeButton(t('ui.finds.close'), close),
    ),
    grid,
    paper('find-shelf__paper', page, h('footer', 'find-shelf__foot', {}, line, count)),
  );
  let chosen: string | null = null;
  let ids: readonly string[] = [];
  let found: readonly string[] = [];
  let niches: HTMLButtonElement[] = [];

  const choose = (id: string) => {
    chosen = id;
    const has = found.includes(id);
    niches.forEach((niche, i) => niche.setAttribute('aria-pressed', String(ids[i] === id)));
    setText(name, has ? t(`find.${id}.name`) : t('ui.finds.empty'));
    setText(words, has ? bindShort(t(`find.${id}.desc`)) : '');
  };
  const step = (by: number) => {
    const at = niches.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      niches[Math.min(Math.max((at < 0 ? 0 : at) + (at < 0 ? 0 : by), 0), niches.length - 1)];
    const id = next && ids[niches.indexOf(next)];
    if (!next || id === undefined) return;
    focusOn(next);
    choose(id);
  };
  const STEPS: Readonly<Record<string, number>> = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowUp: -COLUMNS,
    ArrowDown: COLUMNS,
  };

  return {
    element,
    update(finds, state) {
      const news = state.found.filter((id) => !found.includes(id));
      ({ ids } = finds);
      ({ found } = state);
      niches = ids.map((id) => {
        const has = found.includes(id);
        const label = has ? t(`find.${id}.name`) : t('ui.finds.empty');
        const niche = h(
          'button',
          has ? 'find-niche' : 'find-niche is-empty',
          { type: 'button', 'aria-label': label, title: label },
          has && findDrawing(id),
        );
        niche.addEventListener('click', () => choose(id));
        return niche;
      });
      setKids(grid, niches);
      setText(line, t(shelfLineKey(finds, state)));
      setText(count, `${found.length} / ${ids.length}`);
      const last = [...ids].reverse().find((id) => found.includes(id));
      choose(news.at(-1) ?? chosen ?? last ?? ids[0] ?? '');
    },
    focus: () => focusOn(niches.find((niche) => niche.getAttribute('aria-pressed') === 'true')),
    key(event) {
      const by = STEPS[event.key];
      if (by !== undefined) {
        step(by);
        return 'used';
      }
      if (event.key === 'Tab') {
        stepFocus(element, event.shiftKey);
        return 'used';
      }
      if (event.key === 'Enter') return pressesButton(element) ? 'native' : 'used';
      if (event.key === ' ') return pressesButton(element) ? 'native' : 'pass';
      return 'pass';
    },
  };
}

export function createShelfHud(options: ShelfHudOptions): ShelfHud {
  const { slot, sounds, t } = options;
  let view: View | null = null;

  function close(): void {
    if (!view) return;
    const { activeElement } = document;
    const focused = activeElement instanceof HTMLElement && view.element.contains(activeElement);
    view.element.remove();
    view = null;
    // The keys go back to the world.
    if (focused) activeElement.blur();
    sounds.close();
    options.changed(false);
  }
  const unbindKeys = bindWindowKeys(options.keyTarget ?? window, {
    current: () => (view && options.keysEnabled() ? view : null),
  });

  return {
    get isOpen() {
      return view !== null;
    },
    open(finds, state) {
      if (view) return;
      // Never out of a text the player is writing.
      const takeFocus = !isTextEntry(document.activeElement);
      const opened = createView(t, close);
      view = opened;
      opened.update(finds, state);
      opened.element.classList.add('is-entering');
      setTimeout(() => opened.element.classList.remove('is-entering'), ENTER_MS);
      slot.append(opened.element);
      options.changed(true);
      sounds.open();
      if (takeFocus) opened.focus();
    },
    update: (finds, state) => view?.update(finds, state),
    close,
    part: oneWindow({
      id: 'finds',
      group: 'large',
      isOpen: () => view !== null,
      close,
      rect: () => view?.element.getBoundingClientRect() ?? null,
      left: () => leftInHud(view?.element),
      dims: true,
      hidesPlates: true,
      coversChat: 'when_narrow',
      takesKey: true,
    }),
    destroy() {
      close();
      unbindKeys();
    },
  };
}
