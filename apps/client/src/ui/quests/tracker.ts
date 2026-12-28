/**
 * M6.1 (docs/milestones/M6-UI.md §11): the tracked quests under the minimap: mark, name, arrow turned by
 * the camera and distance, goals of the current stage. Rows are kept and updated. When the column is too
 * low for all of them, the last ones fold to one line (name, arrow, distance), and only then the list
 * scrolls: every tracked quest stays in it. Without a tracked quest one row says how the story goes on.
 *
 * Folded, beside the panel of a waystone and beside a window, the header itself is one line of the first quest: its
 * mark, what to do and how far that is. M4.18: it never goes away (`tracker-place.ts`): without room under the
 * minimap the line stands above the input of the chat.
 */
import { runningMark, type QuestMarkKind } from '@ronnage/shared';
import type { Translate } from '../../i18n/translator';
import type { QuestTarget } from '../../quests/contracts';
import { storyHint, storyHintLines } from '../../quests/journal-model';
import type { QuestLogStore } from '../../quests/quest-store';
import { bearingTo, distanceText, isHere, metresTo } from '../../quests/quest-target';
import { bindShort, h, keyCap, lineIcon, questMark, setKids, setText, setVars } from '../ledger';
import { goalRow, type GoalRow } from './parts';
import type { SelfPose } from './quest-map';
import {
  COLUMN_WINDOWS,
  keptScroll,
  LINE_PX,
  listWidth,
  NARROW_PX,
  trackerPlace,
  UNDER_QUESTS,
  wholeRows,
  type Box,
  type TrackerPlace,
} from './tracker-place';
import './quest-hud.css';

export interface QuestTrackerOptions {
  t: Translate;
  store: QuestLogStore;
  self: () => SelfPose | null;
  /** Direction the camera looks, clockwise from north (radians). */
  cameraBearing: () => number;
  /** Click on a quest (null = the window as it was). */
  open: (questId: string | null) => void;
}

export interface QuestTracker {
  readonly element: HTMLElement;
  setKey(text: string | null): void;
  /** Arrows and distances, at most ten times a second. */
  tick(): void;
  /** Which rows keep their goals in the height of the column. */
  fit(): void;
  /** M4.18: looks for its place in the world screen: list, one line, or one line at the chat. */
  place(host: HTMLElement): void;
  destroy(): void;
}

interface RowView {
  element: HTMLElement;
  questId: string;
  target: (self: SelfPose) => QuestTarget | null;
  way: HTMLElement;
  metres: HTMLElement;
  update(): void;
}

export function createQuestTracker(options: QuestTrackerOptions): QuestTracker {
  const { t, store } = options;
  const { words } = store;
  const count = h('span', 'rl-tab__count');
  const key = keyCap('');
  const briefMark = h('span', 'qt__mark');
  const briefGoal = h('span', 'quest-tracker__goal');
  const briefWay = wayPart();
  const head = h(
    'button',
    'quest-tracker__head',
    { type: 'button', 'aria-expanded': true },
    h('span', 'quest-tracker__title', {}, t('ui.quests.title')),
    h('span', 'quest-tracker__brief', {}, briefMark, briefGoal, briefWay.element),
    count,
    key,
  );
  const list = h('ul', 'quest-tracker__list rl-scroll');
  const element = h(
    'aside',
    'quest-tracker',
    { 'aria-label': t('ui.quests.title'), 'data-testid': 'quest-tracker' },
    head,
    list,
  );
  element.hidden = true;
  /** A pointer click leaves the focus where it was: `Enter` goes on opening the chat. */
  const pressable = (button: HTMLElement, press: () => void) => {
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', (event) => {
      if (event.detail > 0) button.blur();
      press();
    });
  };
  pressable(head, () => {
    // One line has no room to unfold: the window tells the rest.
    if (where !== 'list') options.open(store.leads()[0]?.questId ?? null);
    else store.setFolded(!store.tracking.folded);
  });

  let rows: RowView[] = [];
  let drawn = '';
  let where: TrackerPlace['place'] = 'list';
  /** First quest of the list when it was laid out last. */
  let topQuest: string | null = null;

  // In the next frame: a layout inside the notification makes Safari report a loop as an error.
  const observer =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => requestAnimationFrame(() => fit()))
      : null;
  observer?.observe(element);
  /** The column grows with the window; the tracker alone would not notice. */
  let column: Element | null = null;

  function wayPart(): { element: HTMLElement; metres: HTMLElement } {
    const metres = h('small', '');
    return {
      element: h('span', 'qt__way', {}, lineIcon('pointer'), metres),
      metres,
    };
  }

  function rowOf(questId: string): RowView {
    const mark = h('span', 'qt__mark');
    const name = h('b', '');
    const way = wayPart();
    const goals = h('ul', 'qt__goals');
    const button = h(
      'button',
      'qt__name',
      { type: 'button', 'data-quest': questId },
      mark,
      name,
      way.element,
    );
    pressable(button, () => {
      store.trackFirst(questId);
      options.open(questId);
    });
    const element_ = h('li', 'qt', {}, button, goals);
    element_.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      if (event.pointerType === 'touch') return; // A long press of a finger is no right button.
      store.setTracked(questId, false);
    });
    let kind: QuestMarkKind | null = null;
    let goalKey = '';
    let goalViews: GoalRow[] = [];
    return {
      element: element_,
      questId,
      way: way.element,
      metres: way.metres,
      target: (self) => store.targetOf(questId, self),
      update() {
        const task = store.task(questId);
        if (!task) return;
        const ready = store.isReady(questId);
        const next = runningMark(task.kind, ready);
        if (next !== kind) {
          kind = next;
          setKids(mark, questMark(next, true));
        }
        element_.classList.toggle('is-ready', ready);
        setText(name, bindShort(words.name(questId)));
        const views = ready ? [] : store.goals(questId, false);
        const keyOf = ready ? 'ready' : views.map(({ id }) => id).join();
        if (keyOf !== goalKey) {
          goalKey = keyOf;
          goalViews = views.map((goal) => goalRow(t, goal));
          setKids(
            goals,
            ready
              ? h('li', 'goal', {}, h('span', 'goal__text', {}, words.goTo(task)))
              : goalViews.map((view) => view.element),
          );
        } else views.forEach((goal, index) => goalViews[index]?.update(goal));
      },
    };
  }

  /** Nothing is tracked: the next step of the story as an instruction. */
  function hintRow(): RowView | null {
    const hint = storyHint(store);
    if (!hint || hint.kind === 'end') return null;
    const { title, step } = storyHintLines(hint, store, t);
    const way = wayPart();
    const leads = hint.kind === 'quest';
    const button = h(
      'button',
      'qt__name',
      { type: 'button' },
      h(
        'span',
        'qt__mark',
        {},
        questMark(hint.kind === 'level' ? 'soon' : hint.running ? 'main_run' : 'main', true),
      ),
      h(step === null ? 'span' : 'b', step === null ? 'qt__quiet' : '', {}, bindShort(title)),
      leads && way.element,
    );
    pressable(button, () => options.open(hint.questId));
    return {
      element: h(
        'li',
        'qt qt--hint',
        {},
        button,
        step !== null &&
          h(
            'ul',
            'qt__goals',
            {},
            h('li', 'goal', {}, h('span', 'goal__text', {}, bindShort(step))),
          ),
      ),
      questId: hint.questId,
      way: way.element,
      metres: way.metres,
      target: (self) => store.leads()[0]?.target(self) ?? null,
      update: () => {},
    };
  }

  function draw(): void {
    // A closed log keeps the last picture; before the first one there is nothing to show.
    if (!store.available) return;
    element.hidden = false;
    if (column !== element.parentElement) {
      column = element.parentElement;
      if (column) observer?.observe(column);
    }
    const tracked = store.tracked().filter((id) => store.progress(id) !== null);
    const { folded } = store.tracking;
    const hint = tracked.length === 0 ? storyHint(store) : null;
    const lines = hint && hint.kind !== 'end' ? storyHintLines(hint, store, t) : null;
    const drawKey = JSON.stringify([tracked, hint, lines]);
    if (drawKey !== drawn) {
      drawn = drawKey;
      const known = new Map(rows.map((row) => [row.questId, row]));
      const quiet = hint && hintRow();
      rows =
        tracked.length > 0
          ? tracked.map((id) => {
              const row = known.get(id);
              return row && !row.element.classList.contains('qt--hint') ? row : rowOf(id);
            })
          : quiet
            ? [quiet]
            : [];
      setKids(
        list,
        rows.map((row) => row.element),
      );
    }
    for (const row of rows) row.update();
    element.classList.toggle('is-folded', folded);
    head.setAttribute('aria-expanded', String(where === 'list' && !folded));
    list.hidden = folded || rows.length === 0;
    count.hidden = tracked.length < 2;
    setText(count, String(tracked.length));
    tick();
    fit();
  }

  function fit(): void {
    briefText = null;
    if (list.hidden || where !== 'list' || element.offsetParent === null) return;
    // Only here: a hidden list cannot scroll, so a change behind a window waits until it is shown.
    const first = rows[0]?.questId ?? null;
    const scrollTop = keptScroll(topQuest, first, list.scrollTop);
    topQuest = first;
    const foldFrom = (from: number) => {
      rows.forEach(({ element: row, questId }, index) => {
        row.classList.toggle('is-short', index >= from);
        // A long name is cut there.
        row.title = index >= from ? words.name(questId) : '';
      });
    };
    const heights = () => rows.map((row) => row.element.offsetHeight);
    foldFrom(rows.length);
    // Two layouts however many rows fold: all of them whole, all of them short.
    const { clientHeight } = list;
    if (list.scrollHeight <= clientHeight + 1) return;
    const whole = heights();
    foldFrom(1);
    foldFrom(wholeRows(clientHeight - LIST_PADDING, whole, heights()));
    list.scrollTop = scrollTop;
  }

  function tick(): void {
    const self = options.self();
    // While the log is closed the last arrows stay.
    if (element.hidden || !self || !store.available) return;
    const bearing = options.cameraBearing();
    tickBrief(self, bearing);
    if (list.hidden || where !== 'list') return;
    for (const row of rows) showWay(row, row.target(self), self, bearing);
  }

  function showWay(
    { way, metres: text }: Pick<RowView, 'way' | 'metres'>,
    target: QuestTarget | null,
    self: SelfPose,
    bearing: number,
  ): void {
    way.hidden = target === null;
    if (!target) return;
    const metres = metresTo(target, self);
    way.classList.toggle('is-here', isHere(metres));
    setText(text, distanceText(metres, t));
    const turn = `${Math.round(((bearingTo(target, self) - bearing) * 180) / Math.PI)}deg`;
    if (way.style.getPropertyValue('--turn') !== turn) setVars(way, { '--turn': turn });
  }

  let briefKind: QuestMarkKind | null = null;
  /** Goal the line was measured for, null = measure again. */
  let briefText: string | null = null;
  /** The header as one line of the first quest. */
  function tickBrief(self: SelfPose, bearing: number): void {
    const lead = store.leads()[0];
    element.classList.toggle('has-lead', lead !== undefined);
    if (!lead) return;
    if (lead.kind !== briefKind) {
      briefKind = lead.kind;
      setKids(briefMark, questMark(lead.kind, true));
    }
    const target = lead.target(self);
    showWay({ way: briefWay.element, metres: briefWay.metres }, target, self, bearing);
    const goal = target?.goal ?? words.name(lead.questId);
    if (goal !== briefText) {
      briefText = goal;
      setText(briefGoal, bindShort(goal));
      // Too long for the narrow column: the place or the person alone, never „Dotkni s…“.
      const cut = briefGoal.scrollWidth > briefGoal.clientWidth + 1;
      if (cut && target && target.label !== '') setText(briefGoal, bindShort(target.label));
    }
    briefGoal.classList.toggle('is-ready', lead.kind === 'ready');
  }

  const stop = store.subscribe(draw);

  /** The column under the minimap, where the tracker was mounted. */
  let home: HTMLElement | null = null;
  /** Header and first row as they were measured last: a list that is not shown has no height. */
  let least = LINE_PX + LIST_PADDING + 48;
  let shape = '';
  function place(host: HTMLElement): void {
    home ??= element.parentElement;
    if (!home || element.hidden) return;
    const screen = host.getBoundingClientRect();
    const scale = screen.width / host.offsetWidth || 1;
    const local = (node: Element): Box => {
      const { left, top, right, bottom } = node.getBoundingClientRect();
      return {
        left: (left - screen.left) / scale,
        top: (top - screen.top) / scale,
        right: (right - screen.left) / scale,
        bottom: (bottom - screen.top) / scale,
      };
    };
    const shown = (selector: string) =>
      [...host.querySelectorAll(selector)].map(local).filter((box) => box.right > box.left);
    const beside = host.querySelector(NARROWING) !== null;
    const width = listWidth(host.offsetWidth, beside);
    const first = list.hidden ? undefined : rows[0]?.element;
    if (where === 'list' && first && first.offsetHeight > 0) {
      least = head.offsetHeight + first.offsetHeight + LIST_PADDING;
    }
    const [stone] = shown('.hud__right .travel-panel:not([hidden])');
    const chat = dockOf(host);
    const bar = chat && local(chat.before);
    const next = trackerPlace({
      column: local(home),
      stone: stone?.bottom ?? null,
      list: { width, height: list.hidden ? LINE_PX : least },
      lineWidth: NARROW_PX,
      dock: bar && { ...bar, top: bar.top - LINE_PX, bottom: bar.top },
      windows: shown(COLUMN_WINDOWS),
    });
    const wide = stone && !beside ? stone.right - stone.left : NARROW_PX;
    const height = next.place === 'list' ? next.height : null;
    const to = next.place;
    const foot = to === 'foot' ? host.querySelector('.hud__meta') : null;
    const parent = to === 'dock' && chat ? chat.parent : (foot ?? home);
    const before =
      to === 'dock' && chat
        ? chat.before
        : parent === home
          ? home.querySelector(`:scope > [${UNDER_QUESTS}]`)
          : null;
    const key = [to, height, Math.round(to === 'list' ? width : wide)].join();
    if (key === shape && element.parentElement === parent && element.nextSibling === before) return;
    shape = key;
    where = to;
    if (element.parentElement !== parent || element.nextSibling !== before) {
      parent.insertBefore(element, before);
    }
    element.dataset.place = to;
    element.classList.toggle('is-narrow', to === 'line' && wide <= NARROW_PX);
    head.setAttribute('aria-expanded', String(to === 'list' && !store.tracking.folded));
    element.style.maxHeight = height === null ? '' : `${height}px`;
    setVars(element, { '--tracker-w': `${Math.round(to === 'list' ? width : wide)}px` });
    fit();
    tick();
  }

  return {
    element,
    setKey(text) {
      key.hidden = text === null;
      setText(key, text ?? '');
    },
    tick,
    fit,
    place,
    destroy() {
      stop();
      observer?.disconnect();
      element.remove();
    },
  };
}

/** Lower padding of the list (quest-hud.css). */
const LIST_PADDING = 6;
/** Windows that leave the column under the minimap its width. */
const NARROWING = '.character-window:not([hidden]), .hud__skills:not([hidden])';

/** Above the input of the chat, or above the tab of a folded one. */
function dockOf(host: HTMLElement): { parent: Element; before: Element } | null {
  const chat = host.querySelector('.hud__chat > .chat');
  if (!chat?.parentElement) return null;
  if (chat.classList.contains('chat--collapsed'))
    return { parent: chat.parentElement, before: chat };
  const bar = chat.querySelector('.chat__bar');
  return bar?.parentElement ? { parent: bar.parentElement, before: bar } : null;
}
