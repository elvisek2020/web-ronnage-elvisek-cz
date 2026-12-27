/**
 * The tab „Úkoly“ of „Správa hry“ (docs/modules/client-admin.md): every quest of the game at a glance, what opens it, what it asks for and brings, and
 * how the own character stands with it. Reads the catalog of the client and the own log, sends nothing. An own chunk with its style, loaded with the
 * first look (`quests-panel.ts`).
 *
 * All rows are built once: search and filter only hide them, a change of the own log only writes over their states. So neither scroll nor focus moves.
 */
import type { ItemCatalog, QuestCatalog } from '@ronnage/content-schema';
import { nextMainQuest } from '@ronnage/shared';
import {
  EVERYTHING,
  filterOverview,
  levelBands,
  OVERVIEW_GROUPS,
  overviewGoals,
  overviewOf,
  overviewState,
  rowAfterKey,
  type ClosedReason,
  type NamedQuest,
  type OverviewEntry,
  type OverviewFilter,
  type OverviewSection,
  type OverviewState,
  type StateView,
} from '../../admin/quest-overview';
import type { Translate } from '../../i18n/translator';
import { catalogItem } from '../../inventory/item-catalog';
import { rarityColor } from '../../inventory/loot-model';
import type { OwnQuestLog } from '../../quests/own-log';
import { itemArt } from '../art-icon';
import { el } from '../dom';
import { nextIndex } from '../overlay';
import { adminButton, adminInput, adminSelect, keepFocus, muted, selectBox } from './admin-dom';
import './quests-tab.css';

export interface QuestsTabOptions {
  t: Translate;
  catalog: QuestCatalog;
  items: ItemCatalog | null;
  log: OwnQuestLog;
}

export interface QuestsTab {
  readonly element: HTMLElement;
  /** It hangs in the page now: the chosen row comes into sight. */
  shown(): void;
  dispose(): void;
}

const STATE_CHIP: Readonly<Record<OverviewState, string>> = {
  done: 'ok',
  ready: 'info',
  active: 'warn',
  open: 'open',
  closed: 'quiet',
  over: 'quiet',
  other_class: 'quiet',
  unknown: 'quiet',
};

interface RowView {
  readonly entry: OverviewEntry;
  readonly item: HTMLElement;
  readonly button: HTMLButtonElement;
  readonly chip: HTMLElement;
  readonly why: HTMLElement;
  drawn: string;
}

export function createQuestsTab({ t, catalog, items, log }: QuestsTabOptions): QuestsTab {
  const { words } = log;
  const sections = overviewOf(catalog, words, t);
  const text = (key: string, params?: Record<string, string | number>) =>
    t(`ui.admin.quests.${key}`, params);

  let filter: OverviewFilter = EVERYTHING;
  let { ids: visible } = filterOverview(sections, filter);
  let selected: string | null = null;
  /** What the page shows, drawn anew only when it changes. */
  let pageKey = '';

  // --- words ----------------------------------------------------------------------------------------

  const listed = (quests: readonly NamedQuest[]) =>
    quests.map(({ name }) => `„${name}“`).join(', ');
  const reasonText = (reason: ClosedReason, entry: OverviewEntry): string => {
    switch (reason.kind) {
      case 'class':
        return text('why.class', { classes: entry.classes.join(', ') });
      case 'quests': {
        const quests = listed(reason.quests);
        return reason.orLevel === null
          ? text('why.quests', { quests })
          : text('why.quests_or_level', { quests, level: reason.orLevel });
      }
      case 'level':
      case 'too_high':
        return text(`why.${reason.kind}`, { level: reason.level });
      case 'limit':
        return text('why.limit', { count: reason.count });
      case 'not_today':
        return text('why.not_today');
    }
  };
  const whyText = ({ reasons }: StateView, entry: OverviewEntry) =>
    reasons.map((reason) => reasonText(reason, entry)).join(' · ');
  const chipOf = (node: HTMLElement, state: OverviewState) => {
    node.className = `admin__chip admin__chip--${STATE_CHIP[state]}`;
    node.textContent = text(`state.${state}`);
  };

  // --- list -----------------------------------------------------------------------------------------

  const rows = new Map<string, RowView>();
  const rowOf = (entry: OverviewEntry): RowView => {
    const chip = el('span');
    const why = el('span', { className: 'admin-quests__why' });
    const button = el(
      'button',
      {
        className: 'admin__bug-row admin-quests__row',
        attrs: { type: 'button', 'data-task': entry.id },
      },
      el(
        'span',
        { className: 'admin__bug-row-head' },
        el('span', { className: 'admin-quests__name', text: entry.name }),
        chip,
      ),
      el('span', {
        className: 'admin__bug-meta',
        text: text('row', { level: entry.level, giver: entry.giver }),
      }),
      why,
    );
    button.addEventListener('click', () => select(entry.id));
    const row = { entry, item: el('li', {}, button), button, chip, why, drawn: '' };
    rows.set(entry.id, row);
    return row;
  };
  const sectionViews = sections.map((section: OverviewSection) => {
    const count = el('span', { className: 'admin-quests__count' });
    const own = section.entries.map(rowOf);
    const element = el(
      'section',
      { className: 'admin-quests__section' },
      el('h3', { className: 'admin-quests__heading' }, el('span', { text: section.title }), count),
      section.note === null
        ? null
        : el('p', { className: 'admin__muted admin-quests__note', text: section.note }),
      el('ul', { className: 'admin__bug-rows' }, ...own.map(({ item }) => item)),
    );
    return { element, count, own };
  });
  const showAll = adminButton(text('show_all'), () => {
    setFilter(EVERYTHING);
    // The button is gone; the search would bring the keyboard of a tablet out.
    if (selected !== null) rows.get(selected)?.button.focus({ preventScroll: true });
  });
  const empty = el(
    'div',
    { className: 'admin-quests__empty', attrs: { role: 'status' } },
    muted(text('no_match')),
    showAll,
  );
  const list = el(
    'div',
    {
      className: 'admin__bug-list admin-quests__list',
      attrs: { role: 'group', 'aria-label': text('list'), 'data-testid': 'admin-quests-list' },
    },
    ...sectionViews.map(({ element }) => element),
    empty,
  );
  const step = (event: KeyboardEvent): boolean => {
    if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
    const next = rowAfterKey(visible, selected, event.key);
    if (next === null) return false;
    event.preventDefault();
    select(next);
    return true;
  };
  list.addEventListener('keydown', (event) => {
    if (step(event) && selected !== null) rows.get(selected)?.button.focus({ preventScroll: true });
  });

  // --- filter ---------------------------------------------------------------------------------------

  const search = adminInput({
    type: 'text',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    enterkeyhint: 'search',
    'aria-label': text('search'),
    placeholder: text('search_placeholder'),
    'data-testid': 'admin-quests-search',
  });
  search.addEventListener('input', () => setFilter({ ...filter, query: search.value }));
  search.addEventListener('keydown', (event) => {
    // Home and End belong to the text.
    if (event.key !== 'Home' && event.key !== 'End') step(event);
  });
  const bands = levelBands(sections);
  const level = adminSelect({ 'aria-label': text('levels'), 'data-testid': 'admin-quests-level' });
  level.append(
    el('option', { attrs: { value: '' }, text: text('all_levels') }),
    ...bands.map(({ from, to }, index) =>
      el('option', { attrs: { value: String(index) }, text: text('band', { from, to }) }),
    ),
  );
  level.addEventListener('change', () =>
    setFilter({
      ...filter,
      band: level.value === '' ? null : (bands[Number(level.value)] ?? null),
    }),
  );

  const groups = (['all', ...OVERVIEW_GROUPS] as const).map((group) => {
    const count = el('span', { className: 'admin-quests__count' });
    const node = adminButton('', () => setFilter({ ...filter, group }), 'secondary', true);
    node.append(el('span', { text: text(`group.${group}`) }), count);
    node.setAttribute('role', 'radio');
    node.setAttribute('data-group', group);
    return { group, node, count };
  });
  const chips = el(
    'div',
    {
      className: 'admin__chips admin-quests__groups',
      attrs: { role: 'radiogroup', 'aria-label': text('groups') },
    },
    ...groups.map(({ node }) => node),
  );
  chips.addEventListener('keydown', (event) => {
    const at = groups.findIndex(({ group }) => group === filter.group);
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const next = by === undefined ? undefined : groups[nextIndex(at, by, groups.length)];
    if (!next) return;
    event.preventDefault();
    setFilter({ ...filter, group: next.group });
    next.node.focus();
  });

  function setFilter(next: OverviewFilter): void {
    filter = next;
    if (search.value !== filter.query) search.value = filter.query;
    if (filter.band === null) level.value = '';
    const { ids, counts } = filterOverview(sections, filter);
    visible = ids;
    const seen = new Set(ids);
    for (const { element, count, own } of sectionViews) {
      let shownRows = 0;
      for (const { entry, item } of own) {
        item.hidden = !seen.has(entry.id);
        if (!item.hidden) shownRows += 1;
      }
      element.hidden = shownRows === 0;
      count.textContent = String(shownRows);
    }
    empty.hidden = ids.length > 0;
    for (const { group, node, count } of groups) {
      const on = group === filter.group;
      count.textContent = String(counts[group]);
      node.setAttribute('aria-checked', String(on));
      node.setAttribute('tabindex', on ? '0' : '-1');
      node.setAttribute(
        'aria-label',
        `${text(`group.${group}`)}, ${text('count', { count: counts[group] })}`,
      );
    }
    // The page always belongs to a row in sight.
    if (selected === null || !seen.has(selected)) selected = ids[0] ?? null;
    paintSelection('center');
  }

  // --- page of one quest ----------------------------------------------------------------------------

  const page = el('div', {
    className: 'admin__bug-detail admin-quests__page',
    attrs: { 'aria-live': 'off', 'data-testid': 'admin-quests-page' },
  });

  /** The name of another quest leads to its row. */
  const link = ({ id, name }: NamedQuest) => {
    const button = el('button', {
      className: 'admin__link admin-quests__link',
      text: name,
      attrs: { type: 'button', 'data-link': id },
    });
    button.addEventListener('click', () => {
      if (!visible.includes(id)) setFilter(EVERYTHING);
      select(id, 'center');
      rows.get(id)?.button.focus({ preventScroll: true });
    });
    return button;
  };
  const thing = (itemId: string, qty = 1) => {
    const item = items ? catalogItem(items, itemId) : undefined;
    const name = el('span', {
      className: 'admin-quests__thing-name',
      text: qty > 1 ? text('thing', { name: words.item(itemId), qty }) : words.item(itemId),
    });
    name.style.setProperty('--rarity-color', rarityColor(items, item?.rarity ?? 'common'));
    const icon = itemArt(itemId, item?.icon ?? 'junk', 'admin-quests__icon');
    return el('li', { className: 'admin-quests__thing' }, icon, name);
  };
  const field = (key: string, ...value: (Node | null)[]): Node[] => [
    el('dt', { text: text(key) }),
    el('dd', {}, ...value),
  ];
  const line = (content: string) => el('p', { className: 'admin-quests__line', text: content });

  function drawPage(entry: OverviewEntry, view: StateView): void {
    const { quest, rewards } = entry.task;
    const section = sections.find((one) => one.entries.includes(entry));
    const kind = [
      text(`group.${entry.group}`),
      section?.title,
      quest?.group && t('ui.quests.kind.group'),
      quest?.rare_hunt && t('ui.quests.kind.rare'),
    ].filter((part) => typeof part === 'string');
    const chip = el('span');
    chipOf(chip, view.state);
    const why = view.state === 'unknown' ? text('unknown_hint') : whyText(view, entry);
    const goals = overviewGoals(entry, words, log);
    const goalText = ({ text: name, have, need }: (typeof goals)[number][number]) =>
      have !== null && have >= need
        ? text('goal_done', { text: name })
        : need === 1
          ? name
          : have === null
            ? text('goal', { text: name, need })
            : text('goal_running', { text: name, have, need });
    const { currency, items: given = [], choice = [], sp, xp } = rewards;
    const things = given.map(({ item, qty }) => thing(item, qty));
    const plainReward = [
      xp > 0 && text('xp', { xp }),
      sp > 0 && text('sp', { sp }),
      currency > 0 && text('gold', { gold: currency }),
    ].filter((part) => typeof part === 'string');
    const nothing = plainReward.length + things.length + choice.length === 0;

    page.replaceChildren(
      el(
        'div',
        { className: 'admin__card-head' },
        el('h3', { className: 'admin__card-title', text: entry.name }),
        chip,
      ),
      el('p', { className: 'admin__muted', text: kind.join(' · ') }),
      el('p', { className: 'admin__description', text: entry.summary }),
      el(
        'dl',
        { className: 'admin__fields admin-quests__fields' },
        ...(why === '' ? [] : field('own', line(why))),
        ...field('giver', line(entry.giver)),
        ...(entry.turnIn === null ? [] : field('turn_in', line(entry.turnIn))),
        ...field(
          'opens',
          line(text('opens_level', { level: entry.level })),
          entry.classes.length > 0
            ? line(text('why.class', { classes: entry.classes.join(', ') }))
            : null,
          entry.after.length > 0
            ? el(
                'p',
                { className: 'admin-quests__line' },
                el('span', { text: text('opens_after') }),
                ...entry.after.map(link),
                entry.orLevel === null
                  ? null
                  : el('span', { text: text('or_level', { level: entry.orLevel }) }),
              )
            : null,
          section?.note ? line(section.note) : null,
        ),
        ...field(
          'goals',
          // One step: its goals one under another, in any order. More steps: numbered.
          goals.length > 1
            ? el(
                'ol',
                { className: 'admin-quests__goals' },
                ...goals.map((step) => el('li', {}, ...step.map((goal) => line(goalText(goal))))),
              )
            : el(
                'ul',
                { className: 'admin-quests__goals' },
                ...goals.flat().map((goal) => el('li', { text: goalText(goal) })),
              ),
        ),
        ...field(
          'reward',
          nothing ? line(text('no_reward')) : null,
          plainReward.length > 0 ? line(plainReward.join(', ')) : null,
          things.length > 0 ? el('ul', { className: 'admin-quests__things' }, ...things) : null,
          choice.length > 0 ? line(`${text('choice')}:`) : null,
          choice.length > 0
            ? el('ul', { className: 'admin-quests__things' }, ...choice.map((id) => thing(id)))
            : null,
        ),
        // Nothing ever waits for a contract.
        ...(entry.group === 'contracts'
          ? []
          : field(
              'follows',
              entry.follows.length > 0
                ? el('p', { className: 'admin-quests__line' }, ...entry.follows.map(link))
                : line(text('follows_none')),
            )),
      ),
      el('p', { className: 'admin__muted admin__mono', text: entry.id }),
    );
  }

  function paintPage(): void {
    const row = selected === null ? undefined : rows.get(selected);
    page.hidden = !row;
    if (!row) {
      pageKey = '';
      return;
    }
    const { entry } = row;
    const view = overviewState(entry, catalog, log);
    const key = JSON.stringify([entry.id, view, overviewGoals(entry, words, log)]);
    if (key === pageKey) return;
    const isOther = !pageKey.startsWith(`["${entry.id}"`);
    pageKey = key;
    const { scrollTop } = page;
    keepFocus(page, () => drawPage(entry, view), ['data-link']);
    page.scrollTop = isOther ? 0 : scrollTop;
  }

  // --- all ------------------------------------------------------------------------------------------

  function paintStates(): void {
    for (const row of rows.values()) {
      const view = overviewState(row.entry, catalog, log);
      const why = whyText(view, row.entry);
      const drawn = `${view.state}\n${why}`;
      if (drawn === row.drawn) continue;
      row.drawn = drawn;
      chipOf(row.chip, view.state);
      row.why.textContent = why;
      row.why.hidden = why === '';
    }
  }

  function paintSelection(to: ScrollLogicalPosition): void {
    for (const [id, { button }] of rows) {
      const on = id === selected;
      button.classList.toggle('admin__bug-row--selected', on);
      button.setAttribute('tabindex', on ? '0' : '-1');
      if (on) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    paintPage();
    reveal(to);
  }
  /** `nearest` keeps the list still when the row is in sight (and clear of the heading: `scroll-margin`); a jump brings it to the middle. */
  function reveal(block: ScrollLogicalPosition): void {
    const button = selected === null ? undefined : rows.get(selected)?.button;
    button?.scrollIntoView?.({ block });
  }
  function select(id: string, to: ScrollLogicalPosition = 'nearest'): void {
    selected = id;
    paintSelection(to);
  }

  const element = el(
    'div',
    { className: 'admin-quests' },
    el('div', { className: 'admin-quests__filter' }, search, selectBox(level), chips),
    el('div', { className: 'admin__bugs admin-quests__split' }, list, page),
  );
  // It opens where the own story is.
  const who = log.who();
  selected = (who && nextMainQuest(catalog, who)?.id) ?? null;
  paintStates();
  setFilter(filter);
  const stop = log.subscribe(() => {
    paintStates();
    paintPage();
  });

  return { element, shown: () => reveal('center'), dispose: stop };
}
