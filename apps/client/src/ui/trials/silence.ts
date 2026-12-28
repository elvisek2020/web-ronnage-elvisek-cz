/**
 * PV1 „Ruce pryč.“ (docs/milestones/HN-PV1.md §11): the silence on the screen: a frame of stone that closes round the whole picture while the music fades, stands while he listens
 * and breaks where somebody was loud, and one word across the middle. It is part of the page, so it is the same on every quality, needs no sound, and lies over
 * everything a thumb may cover: its upper half is never under one. Nothing here takes a finger or a click.
 */
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import './silence.css';

export type SilenceState = 'closes' | 'listens' | 'loud';

/** So long the frame needs to open again (ms), and a word stays (`silence.css`). */
export const OPENS_MS = 380;
export const WORD_MS = 1_900;
export const SENTENCE_MS = 3_200;

export interface SilenceScreen {
  readonly element: HTMLElement;
  /** `ofMs` = how long this lasts from its beginning to its end, `leftMs` = from now on. */
  show(state: SilenceState, ofMs: number, leftMs: number): void;
  /** It is over: the frame opens. `now` = it is simply gone (a lost connection, the end of the fight). */
  open(now?: boolean): void;
  /** `loud` = in the colour of an attack. `keep` = until the next one or `silent`. `long` = a whole sentence, smaller and to be read. */
  say(
    key: string,
    how?: { readonly loud?: boolean; readonly keep?: boolean; readonly long?: boolean },
  ): void;
  silent(): void;
  update(nowMs: number): void;
}

const STATES: readonly SilenceState[] = ['closes', 'listens', 'loud'];

export function createSilenceScreen(t: Translate): SilenceScreen {
  const left = el('i', { className: 'silence__left' });
  const frame = el(
    'div',
    { className: 'silence__frame', attrs: { 'aria-hidden': 'true' } },
    el('i', { className: 'silence__shade' }),
    ...(['top', 'right', 'bottom', 'left'] as const).map((side) =>
      el('i', { className: `silence__bar silence__bar--${side}` }),
    ),
    left,
  );
  // Assertive: it is an order that holds for two seconds.
  const word = el('div', { className: 'silence__word', attrs: { role: 'alert' } });
  const element = el(
    'div',
    { className: 'silence', attrs: { 'data-testid': 'silence' } },
    frame,
    word,
  );
  frame.hidden = true;
  word.hidden = true;
  let state: SilenceState | null = null;
  let opensUntilMs: number | null = null;
  let saidUntilMs = 0;
  const mark = (next: SilenceState | 'opens' | null) => {
    for (const one of [...STATES, 'opens'] as const)
      frame.classList.toggle(`is-${one}`, one === next);
  };
  return {
    element,
    show(next, ofMs, leftMs) {
      if (next === state) return;
      state = next;
      opensUntilMs = null;
      frame.hidden = false;
      frame.style.setProperty('--silence-of', `${Math.round(ofMs)}ms`);
      frame.style.setProperty('--silence-past', `${Math.round(Math.min(leftMs - ofMs, 0))}ms`);
      mark(next);
    },
    open(now = false) {
      if (state === null) return;
      state = null;
      if (now) {
        frame.hidden = true;
        return mark(null);
      }
      opensUntilMs = performance.now() + OPENS_MS;
      mark('opens');
    },
    say(key, { keep = false, long = false, loud = false } = {}) {
      word.textContent = t(key);
      word.classList.toggle('is-loud', loud);
      word.classList.toggle('is-kept', keep);
      word.classList.toggle('is-long', long);
      word.hidden = false;
      saidUntilMs = keep ? Infinity : performance.now() + (long ? SENTENCE_MS : WORD_MS);
    },
    silent() {
      saidUntilMs = 0;
      word.hidden = true;
    },
    update(nowMs) {
      if (opensUntilMs !== null && nowMs >= opensUntilMs) {
        opensUntilMs = null;
        frame.hidden = true;
        mark(null);
      }
      if (!word.hidden && nowMs >= saidUntilMs) word.hidden = true;
    },
  };
}
