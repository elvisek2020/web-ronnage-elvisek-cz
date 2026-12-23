/**
 * M4.15 (docs/milestones/M4.15.md §5, docs/modules/client-render-world.md): the loading screen of
 * the world and the veil of a jump to another place, one element of the world HUD.
 *
 * - entry: opaque over the world and every HUD widget (below the maintenance screen and the
 *   overlays): title art, logo, stage text, bar with percent; after `SLOW_MS` a line that it takes
 *   longer and the way back to the characters; both at once, with the reason, when the connection
 *   failed (`setProblem`);
 * - area: a dark veil over the world only (the HUD stays), with a text after a moment (CSS).
 *
 * All motion is CSS on `transform` and `opacity`, so it runs while the scene is built. The decision
 * when to hide it is the app's (`WorldView.cover`).
 */
import type { Translate } from '../i18n/translator';
import { createBackdrop, createLogo } from './backdrop';
import { button, el } from './dom';
import { LoadingProgress, type LoadingShares, type LoadingStage } from './world-loading-model';
import './styles/world-loading.css';

/** After this long the screen says it takes longer and offers the way back (ms). */
export const SLOW_MS = 12_000;
/** Fade of the entry screen (ms, styles/world-loading.css). */
export const ENTRY_FADE_MS = 350;
/** Fade of the area veil, in (before a known jump) and out (ms, styles/world-loading.css). */
export const AREA_FADE_MS = 150;
/** The full bar stands this long before the fade starts, so it is seen full (ms). */
const FULL_BAR_MS = 90;
/** How often the bar reads the progress (ms). */
const SAMPLE_MS = 100;

const STAGE_KEYS: Readonly<Record<LoadingStage, string>> = {
  assets: 'ui.world_loading.assets',
  connect: 'ui.world_loading.connect',
  scene: 'ui.world_loading.scene',
  finish: 'ui.world_loading.finish',
};

export interface WorldLoadingOptions {
  t: Translate;
  /** Finished shares of the stages, read every `SAMPLE_MS` while the entry screen is up. */
  progress: () => LoadingShares;
  /** "Zpět na výběr postavy". */
  back: () => void;
}

export interface WorldLoading {
  readonly element: HTMLElement;
  /** The entry screen covers the world: no world input. */
  readonly entering: boolean;
  /** The area veil is up. */
  readonly veiled: boolean;
  showEntry(): void;
  /** The world is ready: draws the bar full, then fades the entry screen out. */
  finishEntry(): void;
  /**
   * The connection failed and is tried again: `text` says why, with the way back at once. Null when
   * it is connected. Only on the entry screen.
   */
  setProblem(text: string | null): void;
  /** Veil at once (the jump happened), or fading in (`soon`: it is about to happen). */
  showArea(soon?: boolean): void;
  hideArea(): void;
  /** Hides everything at once (an ended connection shows its dialog). */
  hide(): void;
  destroy(): void;
}

export function createWorldLoading(options: WorldLoadingOptions): WorldLoading {
  const { t } = options;
  const backdrop = createBackdrop();
  backdrop.set('title');
  const stageText = el('p', {
    className: 'world-loading__stage',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  const percent = el('span', {
    className: 'world-loading__percent',
    attrs: { 'aria-hidden': 'true' },
  });
  const fill = el('div', { className: 'world-loading__fill' });
  const bar = el(
    'div',
    {
      className: 'world-loading__bar',
      attrs: {
        role: 'progressbar',
        'aria-label': t('ui.world_loading.label'),
        'aria-valuemin': '0',
        'aria-valuemax': '100',
      },
    },
    fill,
  );
  const slowText = el('p', { className: 'world-loading__slow-text' });
  const slow = el(
    'div',
    { className: 'world-loading__slow' },
    slowText,
    button(t('ui.world_loading.back'), () => options.back(), 'button'),
  );
  const entry = el(
    'div',
    { className: 'world-loading__entry' },
    backdrop.element,
    el(
      'div',
      { className: 'world-loading__panel' },
      createLogo(t, 'large'),
      el('div', { className: 'world-loading__line' }, stageText, percent),
      bar,
      slow,
    ),
  );
  const area = el(
    'div',
    { className: 'world-loading__area' },
    el('p', {
      className: 'world-loading__area-text',
      text: t('ui.world_loading.area'),
      attrs: { role: 'status' },
    }),
  );
  const element = el('div', { className: 'world-loading' }, entry, area);
  element.hidden = true;

  let mode: 'none' | 'entry' | 'area' = 'none';
  let progress = new LoadingProgress();
  let sampler: ReturnType<typeof setInterval> | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let shownAtMs = 0;
  let problem: string | null = null;
  /** The full bar is being drawn, the fade comes next. */
  let finishing = false;

  const stopTimers = () => {
    if (sampler) clearInterval(sampler);
    if (hideTimer) clearTimeout(hideTimer);
    sampler = null;
    hideTimer = null;
    finishing = false;
  };
  const setMode = (next: typeof mode) => {
    stopTimers();
    mode = next;
    element.hidden = next === 'none';
    entry.hidden = next !== 'entry';
    area.hidden = next !== 'area';
    element.classList.remove('world-loading--leaving', 'world-loading--soon');
    element.classList.toggle('world-loading--area', next === 'area');
  };
  const render = () => {
    const pct = progress.percent;
    const line = problem ?? t(STAGE_KEYS[progress.stage]);
    if (stageText.textContent !== line) stageText.textContent = line;
    percent.textContent = t('ui.world_loading.percent', { pct });
    fill.style.setProperty('--world-loading-share', String(pct / 100));
    bar.setAttribute('aria-valuenow', String(pct));
    stageText.classList.toggle('world-loading__stage--problem', problem !== null);
    slowText.textContent = t(problem === null ? 'ui.world_loading.slow' : 'ui.world_loading.retry');
    slow.hidden = problem === null && Date.now() - shownAtMs < SLOW_MS;
  };
  /** Fades out over `ms`; the element takes no input meanwhile. */
  const leave = (ms: number) => {
    stopTimers();
    element.classList.remove('world-loading--soon');
    element.classList.add('world-loading--leaving');
    hideTimer = setTimeout(() => setMode('none'), ms);
  };
  const leaving = () => element.classList.contains('world-loading--leaving');

  return {
    element,
    get entering() {
      return mode === 'entry' && !finishing && !leaving();
    },
    get veiled() {
      return mode === 'area' && !leaving();
    },
    showEntry() {
      setMode('entry');
      problem = null;
      progress = new LoadingProgress();
      shownAtMs = Date.now();
      const sample = () => {
        progress.update(options.progress());
        render();
      };
      sample();
      sampler = setInterval(sample, SAMPLE_MS);
    },
    finishEntry() {
      if (mode !== 'entry' || finishing || leaving()) return;
      stopTimers();
      problem = null;
      progress.update({ assets: 1, connect: 1, scene: 1, finish: 1 });
      render();
      finishing = true;
      hideTimer = setTimeout(() => leave(ENTRY_FADE_MS), FULL_BAR_MS);
    },
    setProblem(text) {
      if (mode !== 'entry' || finishing || leaving() || text === problem) return;
      problem = text;
      render();
    },
    showArea(soon = false) {
      if (mode === 'entry') return;
      setMode('area');
      if (soon) element.classList.add('world-loading--soon');
    },
    hideArea() {
      if (mode === 'area' && !leaving()) leave(AREA_FADE_MS);
    },
    hide() {
      setMode('none');
    },
    destroy() {
      stopTimers();
      mode = 'none';
    },
  };
}
