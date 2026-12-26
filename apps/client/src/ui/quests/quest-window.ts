/**
 * M6.1 (docs/milestones/M6-UI.md §10, docs/modules/client-quests.md): the window „Úkoly“ (`J`): the twig
 * of the chapters, the list on iron and the picked quest on the one leaf. Drawing and keys only: what is
 * listed comes from `quests/journal-model.ts`, every change from the store.
 *
 * Rows and goals are kept and updated in place; only another tab, filter, chapter or a quest that
 * comes or goes rebuilds the list, so scroll and focus survive the progress of a fight. While the log is
 * closed for a moment the last picture stays, the buttons wait.
 */
import type { ItemCatalog, NpcRole, WorldGuideArea } from '@ronnage/content-schema';
import { mainQuests, runningMark, type QuestMarkKind, type QuestTask } from '@ronnage/shared';
import type { MessageParams, Translate } from '../../i18n/translator';
import type { AtlasThumbnailSource, QuestTarget } from '../../quests/contracts';
import {
  chaptersOf,
  contractRows,
  contractsLeft,
  countsOf,
  doneRows,
  JOURNAL_TABS,
  regionOf,
  sideRows,
  storyHint,
  storyRows,
  type JournalRow,
  type JournalState,
  type JournalTab,
} from '../../quests/journal-model';
import type { QuestNet, QuestOutcome } from '../../quests/quest-net';
import type { GoalView, QuestLogStore } from '../../quests/quest-store';
import { distanceText, metresTo, targetOfGiver } from '../../quests/quest-target';
import { rewardViewOf } from '../../quests/reward-view';
import {
  bindShort,
  closeButton,
  focusOn,
  frame,
  h,
  leaf,
  lineIcon,
  paper,
  pressesButton,
  primaryButton,
  questMark,
  s,
  scrollFade,
  setKids,
  setOff,
  setText,
  setVars,
  stamp,
  stepFocus,
  tabStrip,
  textButton,
  type Kid,
  type KeyUse,
} from '../ledger';
import { wreath, wreathRune } from './completion';
import {
  aboutItem,
  goalRow,
  itemName,
  chapterEmblem,
  keepsake,
  medallion,
  painted,
  rewardList,
  rewardSlot,
  type GoalRow,
} from './parts';
import { createQuestMap, type QuestMap, type SelfPose } from './quest-map';
import { createTwig } from './twig';
import './quest-window.css';

/** Up to so many goals the words of the giver stand under them, beside the map (medium rooms). */
const FEW_GOALS = 4;
/** The log is closed longer than this: the window says so (ms). */
const CLOSED_NOTE_MS = 2_000;

export interface QuestWindowOptions {
  t: Translate;
  characterName: string;
  store: QuestLogStore;
  net: QuestNet;
  items: ItemCatalog | null;
  /** Areas of the zone („Jen tady v kraji“). */
  areas: () => readonly WorldGuideArea[];
  roleOf: (npcId: string) => NpcRole;
  self: () => SelfPose | null;
  thumbnail: AtlasThumbnailSource;
  /** Opens the atlas at the target; the window closes. */
  showOnMap: (target: QuestTarget) => void;
  notice: (i18nKey: string, params?: MessageParams) => void;
  close: () => void;
  now?: () => number;
}

export interface QuestWindow {
  readonly element: HTMLElement;
  /** Opens at a quest (tracker), else where the player was. */
  open(questId: string | null, takeFocus: boolean): void;
  key(event: KeyboardEvent): KeyUse;
  /** „Zahodit úkol?“ is asked. */
  readonly asking: boolean;
  closeQuestion(): void;
  settled(outcome: QuestOutcome): void;
  /** Distances and the small map, a few times a second. */
  tick(): void;
  destroy(): void;
}

interface RowView {
  element: HTMLButtonElement;
  update(row: JournalRow): void;
  /** Metres to whoever gives it, or to the goal of a running contract. */
  tick(self: SelfPose | null): void;
}

interface PageView {
  key: string;
  target(self: SelfPose): QuestTarget | null;
  map: QuestMap | null;
  goals: Map<string, GoalRow>;
  questId: string | null;
  /** Shade at the lower edge while the page goes on. */
  fade: () => void;
}

export function createQuestWindow(options: QuestWindowOptions): QuestWindow {
  const { t, store, net, items } = options;
  const { words } = store;
  const now = options.now ?? (() => performance.now());

  let tab: JournalTab = 'main';
  /** Chapter picked on the twig, null = the current one. */
  let chapter: string | null = null;
  let region = false;
  let readyOnly = false;
  /** Picked row per tab. */
  const picked: Record<JournalTab, string | null> = {
    main: null,
    side: null,
    contracts: null,
    done: null,
  };
  let asking = false;
  /** Quest whose abandoning waits for the answer; the player may look at another one meanwhile. */
  let abandoning: string | null = null;
  let refusal: string | null = null;
  let closedSinceMs: number | null = null;
  /** The log is closed: the last picture stands, nothing on it can be pressed. */
  let frozen = false;

  // --- frame ----------------------------------------------------------------------------------------

  const root = frame('quest-window', t('ui.quests.title'));
  root.dataset.testid = 'quest-window';
  const sub = h('p', 'rl-sub jr-head__sub');
  const twig = createTwig(t, (id) => {
    if (frozen) return;
    chapter = id;
    picked.main = null;
    setTab('main');
  });
  const strip = tabStrip(
    t('ui.quests.title'),
    JOURNAL_TABS.map((id) => ({ id, text: t(`ui.quests.tab.${id}`) })),
    (id) => {
      if (frozen) return;
      if (id === 'main') chapter = null;
      setTab(id);
    },
  );
  const pills = h('div', 'jr-chips');
  const note = h('p', 'jr-note');
  const list = h('div', 'jr-list', {
    role: 'listbox',
    'aria-label': t('ui.quests.title'),
    'data-ui-sound': 'off',
  });
  const fade = scrollFade(list);
  const side = h('div', 'jr-side');
  root.append(
    h(
      'header',
      'jr-head',
      {},
      h('div', 'jr-head__who', {}, h('h2', 'rl-title', {}, t('ui.quests.title')), sub),
      twig.element,
      closeButton(t('ui.quests.close'), options.close),
    ),
    h('div', 'jr-index', {}, strip.element, pills, note, list),
    side,
  );

  const pill = (text: string, on: () => boolean, toggle: () => void) => {
    const button = h('button', 'rl-filter', { type: 'button', 'aria-pressed': false }, text);
    button.addEventListener('click', () => {
      if (frozen) return;
      toggle();
      button.setAttribute('aria-pressed', String(on()));
      draw();
    });
    return button;
  };
  pills.append(
    pill(
      t('ui.quests.filter.region'),
      () => region,
      () => (region = !region),
    ),
    pill(
      t('ui.quests.filter.ready'),
      () => readyOnly,
      () => (readyOnly = !readyOnly),
    ),
  );

  // --- list -----------------------------------------------------------------------------------------

  let rows: JournalRow[] = [];
  const views = new Map<string, RowView>();
  let listKey = '';

  function rowsOfTab(): JournalRow[] {
    switch (tab) {
      case 'main':
        return storyRows(store, shownChapter(), t);
      case 'side': {
        const self = options.self();
        const areas = options.areas();
        const here = region && self ? regionOf(areas, self) : null;
        return sideRows(store, { region: here, ready: readyOnly }, areas, self, t);
      }
      case 'contracts':
        return contractRows(store, t);
      case 'done':
        return doneRows(store);
    }
  }

  function shownChapter(): string | null {
    const chapters = chaptersOf(store, t);
    return (
      chapter ?? (chapters.find(({ state }) => state === 'now') ?? chapters.at(-1))?.id ?? null
    );
  }

  function rowView(row: JournalRow): RowView {
    const mark = h('span', 'jr-row__mark');
    const name = h('b', '');
    const line = h('small', '');
    const far = h('span', 'jr-row__far');
    const fill = h('i', '');
    const bar = h('span', 'goal__bar', { 'aria-hidden': true }, fill);
    const eye = h('span', 'jr-row__eye', { title: t('ui.quests.track') }, lineIcon('eye'));
    const element = h(
      'button',
      'jr-row',
      { type: 'button', role: 'option', 'data-row': row.questId, 'aria-selected': false },
      mark,
      h('span', 'jr-row__text', {}, name, line, bar),
      far,
      eye,
    );
    const task = store.task(row.questId);
    /** Where the metres at the end lead: to whoever gives the quest, of a running contract to its goal. */
    const way: ((self: SelfPose) => QuestTarget | null) | null =
      row.giver !== undefined && task
        ? (self) => targetOfGiver(task, self, words)
        : tab === 'contracts' && row.state !== 'done'
          ? (self) => store.targetOf(row.questId, self)
          : null;
    element.addEventListener('click', () => {
      if (element.getAttribute('aria-disabled') !== 'true' && !frozen) pick(row.questId, false);
    });
    let drawnMark = '';
    return {
      element,
      update(next) {
        if (drawnMark !== next.mark) {
          drawnMark = next.mark;
          setKids(mark, questMark(next.mark));
        }
        setText(name, bindShort(next.name));
        setText(line, next.note);
        bar.hidden = next.share === undefined;
        setVars(bar, { '--v': next.share ?? 0 });
        eye.hidden = !next.tracked;
        far.hidden = way === null;
        element.dataset.state = next.state;
        setOff(element, !next.usable);
      },
      tick(self) {
        const target = self && way?.(self);
        setText(far, target ? distanceText(metresTo(target, self), t) : '');
      },
    };
  }

  /** „Rozdělané“, „K převzetí“ and „Dnes hotové“ over the parts of the contracts. */
  function withHeadings(nodes: readonly HTMLElement[]): Kid[] {
    if (tab !== 'contracts') return [...nodes];
    const running = rows.filter(({ state }) => state === 'active' || state === 'ready').length;
    const open = rows.filter(({ state }) => state !== 'done').length;
    const heading = (key: string) => h('h4', 'jr-list__head', { role: 'presentation' }, t(key));
    return [
      running > 0 && heading('ui.quests.tag.active'),
      ...nodes.slice(0, running),
      running < open && heading('ui.quests.list_offers'),
      ...nodes.slice(running, open),
      open < nodes.length && heading('ui.quests.list_done'),
      ...nodes.slice(open),
    ];
  }

  function drawList(): void {
    const key = JSON.stringify([
      tab,
      shownChapter(),
      // The state moves a contract under another heading even when the order stays.
      rows.map(({ questId, giver, state }) => [questId, giver, tab === 'contracts' ? state : '']),
    ]);
    if (key !== listKey) {
      listKey = key;
      views.clear();
      const nodes = rows.map((row) => {
        const view = rowView(row);
        views.set(row.questId, view);
        return view.element;
      });
      list.classList.toggle('is-vine', tab === 'main');
      list.scrollTop = 0;
      setKids(list, ...(rows.length > 0 ? withHeadings(nodes) : [emptyList()]));
    }
    const self = options.self();
    for (const row of rows) {
      const view = views.get(row.questId);
      view?.update(row);
      view?.tick(self);
    }
    const current = picked[tab];
    for (const [id, { element }] of views) {
      element.setAttribute('aria-selected', String(id === current));
      element.tabIndex = id === current ? 0 : -1;
    }
    if (current === null || !views.has(current)) {
      const first = rows.find(({ usable }) => usable);
      const view = first && views.get(first.questId);
      if (view) view.element.tabIndex = 0;
    }
    fade();
  }

  const emptyList = (): Kid =>
    h(
      'div',
      'rl-empty',
      {},
      leaf(),
      h('p', '', {}, t('ui.quests.empty')),
      h('small', '', {}, t('ui.quests.empty_hint')),
    );

  function drawNote(): void {
    const who = store.who();
    const left = store.resetAtMs === null ? null : Math.max(0, store.resetAtMs - now());
    note.hidden = tab !== 'contracts' || !who || left === null;
    if (note.hidden || !who || left === null) return;
    const minutes = Math.ceil(left / 60_000);
    const text = t('ui.quests.resets_in', {
      hours: Math.floor(minutes / 60),
      minutes: minutes % 60,
    });
    const count = contractsLeft(store);
    // „Pro dnešek hotovo“ only when every contract of the day is really paid.
    const over = rows.length > 0 && rows.every(({ state }) => state === 'done');
    const quota =
      count > 0
        ? t('ui.quests.contracts_left', { count })
        : t(over ? 'ui.quests.contracts_over' : 'ui.quests.contracts_none');
    if (note.dataset.text === text + quota) return;
    note.dataset.text = text + quota;
    setKids(note, lineIcon('clock'), h('span', '', {}, text), h('b', '', {}, quota));
  }

  // --- page -----------------------------------------------------------------------------------------

  const blank = (key: string, questId: string | null = null): PageView => ({
    key,
    target: () => null,
    map: null,
    goals: new Map(),
    questId,
    fade: () => {},
  });
  let page = blank('');

  const kindLine = (task: QuestTask): string => {
    const { quest } = task;
    const number = quest?.chapter
      ? chaptersOf(store, t).find(({ id }) => id === quest.chapter)?.number
      : undefined;
    return [
      t(`ui.quests.kind.${task.kind}`),
      number !== undefined && t('ui.quests.chapter', { n: number }),
      quest?.group && t('ui.quests.kind.group'),
      quest?.rare_hunt && t('ui.quests.kind.rare'),
      t('ui.quests.level', { level: task.minLevel }),
    ]
      .filter((part) => typeof part === 'string')
      .join(' · ');
  };

  const pageHead = (task: QuestTask, line: string, npcId: string, from: string): HTMLElement =>
    h(
      'header',
      'jr-page__head',
      {},
      medallion(npcId, options.roleOf(npcId)),
      h(
        'div',
        '',
        {},
        h('p', 'rl-eyebrow', {}, line),
        h('h3', 'rl-ink-title', {}, bindShort(words.name(task.id))),
        h('p', 'jr-page__from', {}, from),
      ),
    );

  function rewardPart(task: QuestTask, title = t('ui.quests.reward')): HTMLElement {
    const reward = rewardViewOf(task.rewards, store.classId, items);
    return h(
      'section',
      'jr-reward',
      {},
      h('h4', 'rl-ink-h', {}, title),
      rewardList(reward, items, t, 'rl-rewards--row', (id) => aboutItem(id, store, items, t)),
      reward.choice.length > 0 &&
        h(
          'div',
          'jr-choice',
          {},
          h('span', '', {}, `${t('ui.quests.reward_choose')}:`),
          reward.choice.map((id) =>
            h(
              'span',
              'jr-choice__item',
              { title: aboutItem(id, store, items, t) },
              rewardSlot(id, 1, items),
              h('b', '', {}, itemName(id, items, t)),
            ),
          ),
        ),
    );
  }

  const mapButton = (questId: string) => {
    const button = primaryButton('', () => {
      const self = options.self();
      const target = pageTarget(questId, self ?? { x: 0, z: 0, heading: 0 });
      if (target) options.showOnMap(target);
    });
    button.set({ text: t('ui.quests.show_on_map'), keyless: true });
    return button.element;
  };

  /** Where „Ukázat na mapě“ leads: the goal of a running quest, the giver of any other. */
  function pageTarget(questId: string, self: SelfPose): QuestTarget | null {
    const task = store.task(questId);
    if (!task) return null;
    return store.progress(questId)
      ? store.targetOf(questId, self)
      : targetOfGiver(task, self, words);
  }

  function footer(task: QuestTask, state: JournalState): HTMLElement {
    const foot = h('footer', 'jr-foot');
    if (state === 'offer') {
      foot.append(mapButton(task.id));
      return foot;
    }
    const waits = abandoning === task.id;
    if (asking || waits) {
      const keep = textButton('ink', closeQuestion, t('ui.quests.abandon_keep'));
      keep.dataset.focus = 'keep';
      const drop = textButton('danger', () => abandon(task.id), t('ui.quests.abandon'));
      setOff(drop, waits);
      setOff(keep, waits);
      foot.classList.add('is-question');
      foot.setAttribute('role', 'group');
      foot.setAttribute('aria-label', t('ui.quests.abandon'));
      foot.append(h('span', 'jr-foot__ask', {}, t('ui.quests.abandon_confirm')), keep, drop);
      return foot;
    }
    const tracked = store.tracked().includes(task.id);
    const track = textButton(
      'ink',
      () => {
        if (!store.setTracked(task.id, !store.tracked().includes(task.id))) {
          options.notice('ui.quests.track_full');
        }
      },
      lineIcon('eye'),
      t(tracked ? 'ui.quests.untrack' : 'ui.quests.track'),
    );
    track.setAttribute('aria-pressed', String(tracked));
    track.dataset.focus = 'track';
    const drop = h('button', 'rl-link', { type: 'button' }, t('ui.quests.abandon'));
    drop.addEventListener('click', () => {
      if (frozen) return;
      asking = true;
      refusal = null;
      draw();
      focusOn(side.querySelector<HTMLElement>('[data-focus="keep"]'));
    });
    foot.append(
      mapButton(task.id),
      track,
      h('span', 'jr-foot__reason', { role: 'alert' }, refusal),
      drop,
    );
    return foot;
  }

  function leafOf(content: HTMLElement, foot: HTMLElement | null): HTMLElement {
    const leafNode = paper('jr-paper', content, foot);
    page.fade = scrollFade(content);
    return leafNode;
  }

  function questPage(task: QuestTask, state: JournalState): HTMLElement {
    const ready = state === 'ready';
    const offered: QuestMarkKind = task.kind === 'contract' ? 'daily' : task.kind;
    const map = createQuestMap({
      t,
      words,
      thumbnail: options.thumbnail,
      mark: state === 'offer' ? offered : runningMark(task.kind, ready),
    });
    page.map = map;
    page.target = (self) => pageTarget(task.id, self);
    const goals = goalRows(ready ? store.goals(task.id) : store.steps(task.id));
    const story = words.text(
      task.id,
      task.kind === 'contract' || state === 'offer' ? 'summary' : 'offer',
    );
    const content = h(
      'div',
      `jr-page ${goals.length <= FEW_GOALS ? 'jr-page--few' : ''}`.trimEnd(),
      {},
      pageHead(
        task,
        kindLine(task),
        task.giver,
        t('ui.quests.from', { npc: words.personAtPlace(task.giver) }),
      ),
      h(
        'div',
        'jr-cols',
        {},
        h(
          'div',
          'jr-main',
          {},
          ready &&
            h(
              'p',
              'jr-ready',
              {},
              questMark('ready'),
              h('span', '', {}, t('ui.quests.ready_row', { name: words.person(task.turnIn) })),
            ),
          h('h4', 'rl-ink-h', {}, t('ui.quests.objectives')),
          h('ul', 'goals', {}, goals),
        ),
        map.element,
        // In a medium room it flows beside the map (quest-window.css).
        !ready && h('p', 'jr-story', {}, bindShort(story)),
      ),
      rewardPart(task),
    );
    return leafOf(content, footer(task, state));
  }

  const goalRows = (goals: readonly GoalView[]): HTMLElement[] =>
    goals.map((goal) => {
      const row = goalRow(t, goal);
      page.goals.set(goal.id, row);
      return row.element;
    });

  /** The memory of a quest: the last words, what was done and what it brought. */
  function donePage(task: QuestTask): HTMLElement {
    const objects = task.stages
      .flat()
      .flatMap((objective) => (objective.kind === 'use' ? [objective.object] : []));
    const models = objects.flatMap(
      (id) => store.catalog?.objects.find((object) => object.id === id)?.model ?? [],
    );
    const contract = task.kind === 'contract';
    return leafOf(
      h(
        'div',
        'jr-page jr-page--done',
        {},
        pageHead(task, t('ui.quests.completed'), task.turnIn, words.personAtPlace(task.turnIn)),
        h(
          'p',
          'jr-story',
          {},
          bindShort(contract ? t('ui.quests.contract_done') : words.text(task.id, 'complete')),
        ),
        h(
          'div',
          'jr-cols',
          {},
          h(
            'div',
            'jr-main',
            {},
            h('h4', 'rl-ink-h', {}, t('ui.quests.objectives_done')),
            h(
              'ul',
              'goals',
              {},
              goalRows(
                store
                  .goals(task.id)
                  .map((goal) => ({ ...goal, have: goal.need, done: true, later: false })),
              ),
            ),
          ),
          h(
            'div',
            'jr-keep',
            {},
            keepsake(models, task.kind === 'main'),
            stamp(t('ui.quests.state.done')),
          ),
        ),
        rewardPart(task, t('ui.quests.done_reward')),
      ),
      null,
    );
  }

  /** The piece the last quest gave (what this class can carry), else the rune. */
  function trophyPiece(): HTMLElement | null {
    const last = store.catalog && mainQuests(store.catalog).at(-1);
    const reward = last && rewardViewOf(last.rewards, store.classId, items);
    const piece = reward && [...reward.choice, ...reward.items.map(({ itemId }) => itemId)];
    const name = piece?.find((id) => id.startsWith('item.'))?.slice('item.'.length);
    return (name && painted(`item_${name}`, 'jr-trophy__piece')) || null;
  }

  /** The whole story is told: who did it, the piece in the wreath, the chapters and where to go on. */
  function trophyPage(): HTMLElement {
    const chapters = chaptersOf(store, t);
    const total = chapters.reduce((sum, { done }) => sum + done, 0);
    const go = primaryButton('', () => {
      setTab('contracts');
      strip.focus('contracts');
    });
    go.set({ text: t('ui.quests.tab.contracts'), keyless: true });
    const piece = trophyPiece();
    return leafOf(
      h(
        'div',
        'jr-page jr-trophy',
        {},
        h(
          'div',
          'jr-trophy__hero',
          {},
          painted('ui_rune', 'jr-trophy__side'),
          painted('ui_bell', 'jr-trophy__side'),
          wreath(piece ? s('g', {}) : wreathRune()),
          piece,
          stamp(t('ui.quests.state.done')),
        ),
        h('p', 'rl-eyebrow', {}, t('ui.quests.story_done')),
        h('h3', 'rl-ink-title', {}, options.characterName),
        h(
          'p',
          'jr-trophy__line',
          {},
          h('b', '', {}, bindShort(t('ui.quests.story_done_line'))),
          ` ${t('ui.quests.done_total', { count: total })}`,
        ),
        h(
          'ol',
          'jr-trophy__chapters',
          {},
          chapters.map(({ id, name }) =>
            h('li', '', {}, chapterEmblem(id), h('b', '', {}, bindShort(name))),
          ),
        ),
        h(
          'div',
          'jr-trophy__end',
          {},
          h('p', '', {}, bindShort(t('ui.quests.story_end'))),
          go.element,
        ),
      ),
      null,
    );
  }

  /** Nothing is picked: where the story goes on, or what the list of finished quests is. */
  function restPage(): HTMLElement {
    const hint = tab === 'done' ? null : storyHint(store);
    if (hint?.kind === 'end' && tab === 'main') return trophyPage();
    if (hint?.kind === 'quest') {
      const task = store.task(hint.questId);
      if (task) {
        const content = questPage(task, hint.running ? 'active' : 'offer');
        const line = content.querySelector('.rl-eyebrow');
        if (line) setText(line, t('ui.quests.story_next'));
        return content;
      }
    }
    const words_ =
      tab === 'done'
        ? [t('ui.quests.done_pick'), t('ui.quests.done_pick_hint')]
        : hint?.kind === 'level'
          ? [t('ui.quests.story_from', { level: hint.level }), null]
          : hint?.kind === 'end'
            ? [t('ui.quests.story_end'), null]
            : [t('ui.quests.empty'), t('ui.quests.empty_hint')];
    const [title, text] = words_;
    return leafOf(
      h(
        'div',
        'rl-empty rl-empty--ink',
        {},
        leaf(),
        h('p', '', {}, bindShort(title ?? '')),
        typeof text === 'string' && h('small', '', {}, bindShort(text)),
      ),
      null,
    );
  }

  function drawPage(): void {
    const id = picked[tab];
    const row = id === null ? undefined : rows.find(({ questId }) => questId === id);
    const hint = row || tab === 'done' ? null : storyHint(store);
    const shownId = row?.questId ?? (hint?.kind === 'quest' ? hint.questId : null);
    const key = JSON.stringify([
      tab,
      row?.questId ?? null,
      row?.state ?? null,
      hint,
      shownId === null ? null : (store.progress(shownId)?.stage ?? null),
      shownId !== null && store.tracked().includes(shownId),
      asking,
      abandoning !== null && abandoning === shownId,
      refusal,
    ]);
    if (key !== page.key) {
      const { activeElement } = document;
      const focus =
        activeElement instanceof HTMLElement && side.contains(activeElement)
          ? (activeElement.dataset.focus ?? '')
          : null;
      const scroll = page.questId === shownId ? side.querySelector('.jr-page')?.scrollTop : 0;
      page = blank(key, shownId);
      const task = row && store.task(row.questId);
      setKids(
        side,
        !task ? restPage() : row.state === 'done' ? donePage(task) : questPage(task, row.state),
      );
      const content = side.querySelector('.jr-page');
      if (content && scroll) content.scrollTop = scroll;
      if (focus !== null) {
        focusOn(
          side.querySelector<HTMLElement>(`[data-focus="${focus}"]`) ??
            side.querySelector<HTMLElement>('.rl-btn'),
        );
      }
    } else if (shownId !== null && row?.state !== 'done') {
      for (const goal of store.goals(shownId)) page.goals.get(goal.id)?.update(goal);
    }
    tickPage();
  }

  function tickPage(): void {
    const self = options.self();
    if (page.map) page.map.update(page.target(self ?? { x: 0, z: 0, heading: 0 }), self);
    page.fade();
  }

  // --- all ------------------------------------------------------------------------------------------

  function drawHead(): void {
    const chapters = chaptersOf(store, t);
    const shown = chapters.find(({ id }) => id === shownChapter());
    twig.update(chapters, tab === 'main' ? (shown?.id ?? null) : null);
    const now_ = chapters.find(({ state }) => state === 'now') ?? shown;
    const head = tab === 'main' ? shown : now_;
    setText(
      sub,
      head
        ? [
            t('ui.quests.chapter', { n: head.number }),
            head.name,
            t('ui.quests.chapter_progress', { done: head.done, total: head.total }),
          ].join(' · ')
        : '',
    );
    const counts = countsOf(store);
    for (const id of JOURNAL_TABS) strip.count(id, counts[id] > 0 ? String(counts[id]) : null);
  }

  function draw(): void {
    if (!root.isConnected) return;
    if (!store.available) {
      drawClosed();
      return;
    }
    // The buttons of the frozen page work again.
    if (frozen) page.key = '';
    frozen = false;
    closedSinceMs = null;
    root.removeAttribute('aria-busy');
    strip.select(tab);
    pills.hidden = tab !== 'side';
    rows = rowsOfTab();
    keepPicked();
    drawHead();
    drawNote();
    drawList();
    drawPage();
  }

  /** A quest that left this list is not picked any more; the first useful one takes its place. */
  function keepPicked(): void {
    const id = picked[tab];
    if (id !== null && rows.some((row) => row.questId === id && row.usable)) return;
    asking = false;
    refusal = null;
    const first =
      tab === 'done'
        ? undefined
        : (rows.find(({ state }) => state === 'ready' || state === 'active') ??
          rows.find(({ state, usable }) => state === 'offer' && usable));
    picked[tab] = first?.questId ?? null;
  }

  /** The last picture stays; a longer wait is said on the leaf. */
  function drawClosed(): void {
    root.setAttribute('aria-busy', 'true');
    closedSinceMs ??= now();
    if (!frozen) {
      frozen = true;
      asking = false;
      for (const button of side.querySelectorAll('button')) setOff(button, true);
    }
    if (page.key !== '' && now() - closedSinceMs < CLOSED_NOTE_MS) return;
    if (page.key === 'closed') return;
    page = blank('closed');
    listKey = '';
    views.clear();
    setKids(list);
    note.hidden = true;
    strip.select(tab);
    pills.hidden = tab !== 'side';
    setKids(
      side,
      leafOf(
        h(
          'div',
          'rl-empty rl-empty--ink',
          { role: 'status' },
          leaf(),
          h('p', '', {}, t('ui.quests.unavailable')),
        ),
        null,
      ),
    );
  }

  function setTab(id: JournalTab): void {
    if (frozen) return;
    tab = id;
    asking = false;
    refusal = null;
    draw();
    // Another list: its picked row comes into view.
    selectedRow()?.scrollIntoView({ block: 'nearest' });
  }

  const selectedRow = (): HTMLElement | null => {
    const id = picked[tab];
    return id === null ? null : (views.get(id)?.element ?? null);
  };

  function pick(questId: string, focus: boolean): void {
    if (frozen) return;
    if (picked[tab] !== questId) {
      picked[tab] = questId;
      asking = false;
      refusal = null;
      draw();
    }
    if (!focus) return;
    const row = selectedRow();
    focusOn(row);
    row?.scrollIntoView({ block: 'nearest' });
  }

  function move(step: number | 'first' | 'last'): void {
    const usable = rows.filter((row) => row.usable);
    if (usable.length === 0) return;
    const at = usable.findIndex(({ questId }) => questId === picked[tab]);
    const index =
      step === 'first'
        ? 0
        : step === 'last'
          ? usable.length - 1
          : Math.min(usable.length - 1, Math.max(0, at + step));
    const row = usable[index];
    if (row) pick(row.questId, true);
  }

  function closeQuestion(): void {
    if (!asking) return;
    asking = false;
    draw();
    focusOn(selectedRow());
  }

  function abandon(questId: string): void {
    asking = false;
    if (net.start({ action: 'abandon', questId })) abandoning = questId;
    // Another quest is still being abandoned.
    else refusal = t('error.quest_busy');
    draw();
  }

  const stop = store.subscribe(draw);

  return {
    element: root,
    get asking() {
      return asking;
    },
    closeQuestion,
    open(questId, takeFocus) {
      if (questId !== null) {
        const task = store.task(questId);
        tab = task?.kind === 'contract' ? 'contracts' : task?.kind === 'side' ? 'side' : 'main';
        region = false;
        readyOnly = false;
        for (const node of pills.children) node.setAttribute('aria-pressed', 'false');
        chapter = task?.quest?.chapter ?? null;
        picked[tab] = questId;
      } else if (tab === 'main') {
        chapter = null;
      }
      asking = false;
      refusal = null;
      page.key = '';
      draw();
      const row = selectedRow();
      row?.scrollIntoView({ block: 'nearest' });
      if (takeFocus) focusOn(row ?? root, false);
    },
    settled(outcome) {
      if (outcome.request.action !== 'abandon') return;
      const shown = page.questId === outcome.request.questId;
      abandoning = null;
      if (outcome.kind === 'refused') {
        if (shown) refusal = t(outcome.i18nKey, outcome.params);
        else options.notice(outcome.i18nKey, outcome.params);
      }
      draw();
      // The player looks at another quest already.
      if (!shown) return;
      if (root.contains(document.activeElement) || document.activeElement === document.body) {
        focusOn(selectedRow() ?? root, false);
      }
    },
    tick() {
      if (!store.available) drawClosed();
      else {
        drawNote();
        const self = options.self();
        for (const view of views.values()) view.tick(self);
        tickPage();
      }
    },
    key(event) {
      if (event.key === 'Tab') {
        stepFocus(root, event.shiftKey);
        return 'used';
      }
      switch (event.key) {
        case 'ArrowDown':
          move(1);
          return 'used';
        case 'ArrowUp':
          move(-1);
          return 'used';
        case 'Home':
          move('first');
          return 'used';
        case 'End':
          move('last');
          return 'used';
        case 'ArrowLeft':
        case 'ArrowRight': {
          if (frozen) return 'used';
          const next = strip.beside(event.key === 'ArrowLeft' ? -1 : 1);
          if (next === null) return 'pass';
          if (next === 'main') chapter = null;
          setTab(next);
          strip.focus(next);
          return 'used';
        }
        case 'Enter':
          // Without a focused button (a row, or Safari after a click) it does nothing: no chat.
          return pressesButton(root) ? 'native' : 'used';
        case ' ':
          // M4.16: Space also talks and picks up; on a row or a button of the window it does not.
          return root.contains(document.activeElement) ? 'native' : 'pass';
        default:
          return 'pass';
      }
    },
    destroy() {
      stop();
      root.remove();
    },
  };
}
