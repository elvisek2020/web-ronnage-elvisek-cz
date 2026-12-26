/**
 * The tab „Boti“ of „Správa hry“ (docs/modules/client-admin.md, docs/modules/bots.md). Bots in the game come first: who
 * is here, how many characters there may be, when and where. Under it what is done once in a while („Začít znovu“), and
 * folded the load test with the report of the last one. Rules in `admin/admin-bots.ts`. `gm_bots` comes every two
 * seconds, so the nodes stay and only their texts change; what the admin typed stays until it is sent.
 */
import {
  BOTS_LIMITS,
  type BotsGmCommand,
  type BotsLoadPlace,
  type GmBotsMessage,
  type GmBotsReport,
} from '@ronnage/protocol';
import {
  backOf,
  clockText,
  endLabel,
  leftText,
  LIFE_ENDS,
  lifeCommand,
  lifeDraftOf,
  lifeOffCommand,
  LOAD_MINUTES,
  loadCommand,
  MOST_PRESETS,
  nothingForBeginners,
  nowText,
  REPORT_COLUMNS,
  reportCells,
  reportText,
  reportVerdict,
  sameLife,
  seatsOf,
  serviceText,
  steppedCount,
  stepText,
  storyOf,
  whenWhereText,
  type LifeDraft,
} from '../../admin/admin-bots';
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import { copyText } from '../perf-monitor/copy-text';
import {
  adminButton,
  adminInput,
  adminSelect,
  errorLine,
  formField,
  labelFor,
  muted,
  selectBox,
  setTitle,
  showError,
  tx,
} from './admin-dom';
import './bots-tab.css';

export interface BotsTabOptions {
  t: Translate;
  command: (payload: BotsGmCommand) => void;
  /** Asks before a test starts while others play (`players` = how many). */
  confirmLoad: (players: number, start: () => void) => void;
  /** Asks before every bot starts again as a new character. */
  confirmReset: (back: ReturnType<typeof backOf>, reset: () => void) => void;
  /** Real players in the game besides the own character. */
  others: () => number;
  /** Tests. */
  copy?: (text: string) => Promise<boolean>;
}

export interface BotsTabState {
  /** The last `gm_bots`, null = none yet. */
  status: GmBotsMessage | null;
  /** Null = not asked or not answered yet. */
  reports: readonly GmBotsReport[] | null;
  /** The viewer is an admin (a gm only looks). */
  admin: boolean;
  /** A change waits for its slot or its answer. */
  busy: boolean;
}

export interface BotsTab {
  readonly element: HTMLElement;
  render(state: BotsTabState): void;
  /** The server took the wish: the form follows the next `gm_bots`. */
  lifeSaved(): void;
}

const setText = (node: HTMLElement, text: string): void => {
  if (node.textContent !== text) node.textContent = text;
};
const focused = (node: HTMLElement): boolean =>
  (globalThis as { document?: Document }).document?.activeElement === node;

export function createBotsTab(options: BotsTabOptions): BotsTab {
  const { t, command } = options;
  const copy = options.copy ?? copyText;
  const tr = (key: string, params?: Record<string, string | number>) =>
    t(`ui.admin.bots.${key}`, params);
  let state: BotsTabState = { status: null, reports: null, admin: false, busy: false };
  /** What the form shows and what the server said when it was filled. */
  let draft: LifeDraft | null = null;
  let base: LifeDraft | null = null;
  let follow = false;

  const mark = <T extends HTMLElement>(node: T, testId: string): T => {
    node.setAttribute('data-testid', `admin-bots-${testId}`);
    return node;
  };

  // --- now --------------------------------------------------------------------------------------
  const nowLine = mark(el('p', { className: 'admin-bots__now' }), 'now');
  const seats = mark(
    el('div', { className: 'admin-bots__seats', attrs: { 'aria-hidden': 'true' } }),
    'seats',
  );
  let seatsKey = '';
  const story = mark(
    el('div', { className: 'admin-bots__story', attrs: { role: 'status' } }),
    'story',
  );
  let storyKey = '';
  const alarm = mark(
    el('p', { className: 'admin-bots__alarm', attrs: { role: 'status' } }),
    'alarm',
  );

  function drawNow(status: GmBotsMessage): void {
    setText(nowLine, tx(t, nowText(status)));
    const row = seatsOf(status);
    if (row.join() !== seatsKey) {
      seatsKey = row.join();
      seats.replaceChildren(
        ...row.map((seat) => el('i', { className: `admin-bots__seat admin-bots__seat--${seat}` })),
      );
    }
    const lines = storyOf(status).map((line) => tx(t, line));
    if (lines.join('\n') !== storyKey) {
      storyKey = lines.join('\n');
      story.replaceChildren(...lines.map((text) => el('p', { text })));
    }
    // Without the service nobody comes, whatever is set.
    const { text, tone } = serviceText(status);
    alarm.hidden = tone === 'ok';
    if (tone !== 'ok') setText(alarm, tr('service_alarm', { state: tx(t, text) }));
  }

  // --- the wish ----------------------------------------------------------------------------------
  const edit = (change: Partial<LifeDraft>) => {
    if (!draft) return;
    draft = { ...draft, ...change };
    showError(lifeError, null);
    drawLife();
  };
  const count = adminInput(
    {
      type: 'number',
      min: '1',
      max: String(BOTS_LIMITS.maxBots),
      step: '1',
      inputmode: 'numeric',
      'data-testid': 'admin-bots-count',
    },
    true,
  );
  count.addEventListener('input', () => edit({ count: count.value }));
  const step = (by: 1 | -1) => {
    const node = adminButton(
      by > 0 ? '+' : '−',
      () => draft && edit({ count: steppedCount(draft.count, by) }),
      'secondary',
      true,
    );
    node.setAttribute('aria-label', tr(by > 0 ? 'most_more' : 'most_less'));
    return mark(node, by > 0 ? 'more' : 'less');
  };
  const fewer = step(-1);
  const more = step(1);
  const presets = MOST_PRESETS.map((most) => {
    const node = adminButton(String(most), () => edit({ count: String(most) }), 'secondary', true);
    return { most: String(most), node: mark(node, `most-${most}`) };
  });
  const hourSelect = (key: 'from' | 'to', first: number) => {
    const select = adminSelect({
      'aria-label': tr(`hours_${key}`),
      'data-testid': `admin-bots-${key}`,
    });
    for (let hour = first; hour < first + 24; hour += 1) {
      select.append(el('option', { attrs: { value: String(hour) }, text: String(hour) }));
    }
    select.addEventListener('change', () => edit({ [key]: Number(select.value) }));
    return select;
  };
  const from = hourSelect('from', 0);
  const to = hourSelect('to', 1);
  const allDay = adminButton(
    tr('hours_all'),
    () => edit({ allDay: draft?.allDay !== true }),
    'secondary',
    true,
  );
  allDay.setAttribute('data-testid', 'admin-bots-all-day');
  const word = (key: string) => el('span', { className: 'admin-unit__text', text: tr(key) });
  const hours = el(
    'div',
    { className: 'admin-bots__hours', attrs: { role: 'group', 'aria-label': tr('hours') } },
    allDay,
    word('hours_from'),
    selectBox(from),
    word('hours_to'),
    selectBox(to),
    word('hours_unit'),
  );
  const end = adminSelect({ 'data-testid': 'admin-bots-end' });
  const keepOption = el('option', { attrs: { value: 'keep' } });
  end.append(
    keepOption,
    el('option', { attrs: { value: '' }, text: tr('ends_never') }),
    ...LIFE_ENDS.map((minutes) =>
      el('option', { attrs: { value: String(minutes) }, text: tx(t, endLabel(minutes)) }),
    ),
  );
  end.addEventListener('change', () => {
    const { value } = end;
    edit({ end: value === 'keep' ? 'keep' : value === '' ? null : Number(value) });
  });
  const regionChips = el('div', {
    className: 'admin__chips',
    attrs: { role: 'group', 'aria-label': tr('regions'), 'data-testid': 'admin-bots-regions' },
  });
  const anyRegion = adminButton(tr('regions_all'), () => edit({ regions: [] }), 'secondary', true);
  const regionsHigh = muted(tr('regions_high'));
  regionsHigh.setAttribute('role', 'status');
  regionsHigh.setAttribute('data-testid', 'admin-bots-regions-high');
  let regionButtons = new Map<string, HTMLButtonElement>();
  let regionKey = '';
  const lifeEnds = muted('');
  const lifeError = errorLine();
  const lifeSave = adminButton(tr('life_start'), () => sendLife(), 'primary');
  mark(lifeSave, 'life-save');
  const lifeStop = mark(
    adminButton(tr('life_stop'), () => {
      if (state.status) command(lifeOffCommand(state.status));
    }),
    'life-stop',
  );

  const onEnter = (input: HTMLInputElement, button: HTMLButtonElement) =>
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (!button.disabled) button.click();
    });
  onEnter(count, lifeSave);

  function sendLife(): void {
    if (!draft || !state.status) return;
    const result = lifeCommand(draft, state.status, true);
    showError(lifeError, result.ok ? null : tx(t, result.error));
    if (result.ok) command(result.payload);
  }

  const whenWhere = mark(el('span', { className: 'admin-bots__fold-note' }), 'when-where');
  const lifeCard = el(
    'div',
    {
      className: 'admin__group admin-bots__crew',
      attrs: { 'data-testid': 'admin-bots-life' },
    },
    alarm,
    nowLine,
    seats,
    story,
    el(
      'div',
      { className: 'admin-bots__most' },
      labelFor(tr('most'), count),
      el('div', { className: 'admin-bots__stepper' }, fewer, count, more),
      el(
        'div',
        { className: 'admin__chips', attrs: { role: 'group', 'aria-label': tr('most') } },
        ...presets.map(({ node }) => node),
      ),
      muted(tr('most_hint')),
    ),
    el(
      'details',
      { className: 'admin__details admin-bots__fold', attrs: { 'data-testid': 'admin-bots-when' } },
      el('summary', {}, el('strong', { text: tr('when_where') }), whenWhere),
      el(
        'div',
        { className: 'admin-bots__fields' },
        el(
          'div',
          { className: 'admin-form__field' },
          el('span', { className: 'admin__label', text: tr('hours') }),
          hours,
        ),
        formField(tr('ends'), selectBox(end), end),
      ),
      el(
        'div',
        { className: 'admin-form__field' },
        el('span', { className: 'admin__label', text: tr('regions') }),
        regionChips,
        regionsHigh,
      ),
    ),
    lifeError,
    el('div', { className: 'admin-form__actions' }, lifeEnds, lifeStop, lifeSave),
  );

  function drawRegions(status: GmBotsMessage): void {
    const key = JSON.stringify(status.regions);
    if (key === regionKey) return;
    regionKey = key;
    regionButtons = new Map(
      status.regions.map(({ id, nameKey, minLevel, maxLevel }) => {
        const node = adminButton(
          t(nameKey),
          () => {
            const chosen = draft?.regions ?? [];
            const next = chosen.includes(id)
              ? chosen.filter((other) => other !== id)
              : status.regions
                  .map((region) => region.id)
                  .filter((other) => other === id || chosen.includes(other));
            edit({ regions: next });
          },
          'secondary',
          true,
        );
        node.append(el('small', { text: `${minLevel}–${maxLevel}` }));
        node.setAttribute('title', tr('region_levels', { min: minLevel, max: maxLevel }));
        node.setAttribute('data-region', id);
        return [id, node];
      }),
    );
    regionChips.replaceChildren(anyRegion, ...regionButtons.values());
  }

  function drawLife(): void {
    const { status, admin, busy } = state;
    if (!status || !draft) return;
    const { life } = status;
    // Not while it is typed into: the caret would jump.
    if (count.value !== draft.count) count.value = draft.count;
    for (const { most, node } of presets) {
      node.setAttribute('aria-pressed', String(draft.count.trim() === most));
      node.disabled = !admin;
    }
    const names = status.regions
      .filter(({ id }) => draft?.regions.includes(id))
      .map(({ nameKey }) => t(nameKey));
    setText(whenWhere, whenWhereText(draft, t, names));
    from.value = String(draft.from);
    to.value = String(draft.to);
    allDay.setAttribute('aria-pressed', String(draft.allDay));
    keepOption.hidden = keepOption.disabled = life.remainingMs === null;
    if (life.remainingMs !== null) {
      setText(keepOption, tr('ends_left', { time: tx(t, leftText(life.remainingMs)) }));
    }
    end.value = draft.end === null ? '' : String(draft.end);
    const { regions } = draft;
    anyRegion.setAttribute('aria-pressed', String(regions.length === 0));
    for (const [id, node] of regionButtons) {
      node.setAttribute('aria-pressed', String(regions.includes(id)));
      node.disabled = !admin;
    }
    regionsHigh.hidden = !nothingForBeginners(status, regions);
    for (const node of [count, fewer, more, allDay, end, anyRegion]) node.disabled = !admin;
    from.disabled = to.disabled = !admin || draft.allDay;

    setText(
      lifeEnds,
      life.on && life.remainingMs !== null
        ? tr('life_ends', { time: tx(t, leftText(life.remainingMs)) })
        : '',
    );
    setText(lifeSave, tr(life.on ? 'life_save' : 'life_start'));
    const same = base !== null && sameLife(draft, base);
    lifeSave.disabled = !admin || busy || (life.on && same);
    lifeStop.hidden = !life.on;
    lifeStop.disabled = !admin || busy;
  }

  // --- once in a while ---------------------------------------------------------------------------
  const stopAll = mark(
    adminButton(tr('stop_all'), () => command({ cmd: 'bots_stop', what: 'all' }), 'danger'),
    'stop-all',
  );
  const reset = mark(
    adminButton(
      tr('reset'),
      () =>
        options.confirmReset(state.status ? backOf(state.status) : 'soon', () =>
          command({ cmd: 'bots_reset' }),
        ),
      'caution',
    ),
    'reset',
  );
  const deed = (button: HTMLButtonElement, title: string, text: string) =>
    el(
      'div',
      { className: 'admin-bots__deed' },
      el('div', {}, el('strong', { text: tr(title) }), muted(tr(text))),
      button,
    );
  const deeds = el(
    'div',
    { className: 'admin__group admin-bots__deeds' },
    deed(reset, 'reset_title', 'reset_hint'),
    deed(stopAll, 'stop_title', 'stop_hint'),
  );

  function drawDeeds(status: GmBotsMessage): void {
    const { admin, busy } = state;
    const isBusy = status.resetting === true;
    const any = status.online > 0 || status.wanted > 0 || status.life.on || status.load !== null;
    stopAll.disabled = !admin || !any;
    reset.disabled = !admin || busy || isBusy || status.load !== null;
    setTitle(reset, admin && status.load ? t('ui.gm.result.bots_load_running') : '');
  }

  // --- load test --------------------------------------------------------------------------------
  const loadCount = adminInput(
    {
      type: 'number',
      min: String(BOTS_LIMITS.minLoadBots),
      max: String(BOTS_LIMITS.maxBots),
      step: '1',
      inputmode: 'numeric',
      value: String(BOTS_LIMITS.maxBots),
      'data-testid': 'admin-bots-load-count',
    },
    true,
  );
  const loadMinutes = adminSelect({ 'data-testid': 'admin-bots-load-minutes' });
  for (const minutes of LOAD_MINUTES) {
    loadMinutes.append(
      el('option', {
        attrs: { value: String(minutes) },
        text: tr('load_minutes_value', { count: minutes }),
      }),
    );
  }
  loadMinutes.value = String(BOTS_LIMITS.defaultLoadMinutes);
  const loadError = errorLine();
  loadCount.addEventListener('input', () => showError(loadError, null));
  const loadStart = adminButton(tr('load_start'), () => startLoad(), 'primary');
  loadStart.setAttribute('data-testid', 'admin-bots-load-start');
  const loadStop = adminButton(
    tr('load_stop'),
    () => command({ cmd: 'bots_stop', what: 'load' }),
    'danger',
  );
  loadStop.setAttribute('data-testid', 'admin-bots-load-stop');

  onEnter(loadCount, loadStart);

  function startLoad(): void {
    const payload = loadCommand(loadCount.value, Number(loadMinutes.value));
    const { minLoadBots: min, maxBots: max } = BOTS_LIMITS;
    showError(loadError, payload ? null : t('ui.admin.invalid_number', { min, max }));
    if (!payload) return;
    const others = options.others();
    if (others > 0) options.confirmLoad(others, () => command(payload));
    else command(payload);
  }

  const loadForm = el(
    'div',
    { className: 'admin-bots__fields' },
    formField(tr('load_count'), loadCount),
    formField(tr('load_minutes'), selectBox(loadMinutes), loadMinutes),
    loadError,
  );
  const loadRest = muted('');
  const stepList = el('ol', { className: 'admin-bots__steps' });
  let stepNodes: HTMLElement[] = [];
  let stepsKey = '';
  const running = el(
    'div',
    { className: 'admin-bots__running', attrs: { 'data-testid': 'admin-bots-running' } },
    stepList,
    loadRest,
  );
  const loadHint = muted(tr('load_hint'));
  const loadNote = mark(el('span', { className: 'admin-bots__fold-note' }), 'load-note');
  const reportBody = mark(el('div', { className: 'admin-bots__report-body' }), 'reports');
  const loadCard = el(
    'details',
    {
      className: 'admin__group admin__details admin-bots__fold',
      attrs: { 'data-testid': 'admin-bots-load' },
    },
    el('summary', {}, el('strong', { text: tr('load') }), loadNote),
    loadHint,
    // Start and stop on the same place.
    el('div', { className: 'admin-bots__load-head' }, loadForm, loadStart, loadStop),
    running,
    reportBody,
  );

  const label = (step: { place: BotsLoadPlace; count: number }) => tx(t, stepText(step));

  function drawLoad(): void {
    const { status, admin, busy } = state;
    if (!status) return;
    const { load } = status;
    // The two stand on the same place: the focus goes with the place.
    const hadFocus = focused(loadStart) || focused(loadStop);
    const changed = loadStop.hidden === (load !== null);
    loadHint.hidden = loadForm.hidden = loadStart.hidden = load !== null;
    running.hidden = loadStop.hidden = load === null;
    reportBody.hidden = load !== null;
    // Whoever started it wants to see it.
    if (changed && load) loadCard.setAttribute('open', '');
    const [newest] = state.reports ?? [];
    setText(
      loadNote,
      load
        ? tr('load_running', {
            step: load.step + 1,
            steps: load.steps.length,
            time: clockText(load.stepRemainingMs),
          })
        : newest
          ? tr('last_note', { at: newest.startedAt, outcome: newest.outcome })
          : state.reports
            ? tr('reports_empty')
            : '',
    );
    if (changed && hadFocus) (load ? loadStop : loadStart).focus();
    for (const node of [loadCount, loadMinutes]) node.disabled = !admin;
    const offline = status.service.state !== 'ok';
    loadStart.disabled = !admin || busy || offline;
    setTitle(loadStart, admin && offline ? t('ui.gm.result.bots_service_offline') : '');
    loadStop.disabled = !admin;
    if (!load) return;
    const key = JSON.stringify(load.steps);
    if (key !== stepsKey) {
      stepsKey = key;
      stepNodes = load.steps.map((step) => el('li', { text: label(step) }));
      stepList.replaceChildren(...stepNodes);
    }
    stepNodes.forEach((node, index) => {
      node.dataset.state = index < load.step ? 'done' : index === load.step ? 'now' : 'next';
      if (index === load.step) node.setAttribute('aria-current', 'step');
      else node.removeAttribute('aria-current');
    });
    setText(
      loadRest,
      [
        tr('load_ends', { time: clockText(load.remainingMs) }),
        load.steps[load.step]?.place === 'gathered' && tr('load_around', { name: load.anchor }),
      ]
        .filter(Boolean)
        .join(' '),
    );
  }

  // --- the last report ------------------------------------------------------------------------------
  let shownReport: GmBotsReport | null | undefined;

  /** The columns in plain words; the head of each says the same on hover. */
  const legend = el(
    'details',
    { className: 'admin__details admin-bots__legend' },
    el('summary', { text: tr('legend') }),
    el(
      'dl',
      {},
      ...REPORT_COLUMNS.filter((column) => column !== 'step').map((column) =>
        el(
          'div',
          {},
          el('dt', { text: tr(`col_${column}`) }),
          el('dd', { text: tr(`about_${column}`) }),
        ),
      ),
    ),
  );

  function reportView(report: GmBotsReport): HTMLElement {
    const { startedAt, count: bots, minutes, outcome, serverVersion, budgetMs, steps } = report;
    const said = el('span', { className: 'admin__muted', attrs: { role: 'status' } });
    const copyButton = adminButton(
      tr('report_copy'),
      () =>
        void copy(reportText(report, t)).then((ok) => {
          said.textContent = tr(ok ? 'report_copied' : 'report_copy_failed');
        }),
      'secondary',
      true,
    );
    copyButton.setAttribute('data-testid', 'admin-bots-copy');
    const head = el('tr');
    for (const column of REPORT_COLUMNS) {
      const th = el('th', { attrs: { scope: 'col' }, text: tr(`col_${column}`) });
      if (column !== 'step') th.setAttribute('title', tr(`about_${column}`));
      head.append(th);
    }
    const rows = steps.map((step) =>
      el(
        'tr',
        {},
        ...reportCells(step, budgetMs, t).map(({ column, text, bad }) =>
          el(column === 'step' ? 'th' : 'td', {
            text,
            className: bad ? `admin-bots__${bad}` : '',
            attrs: column === 'step' ? { scope: 'row' } : {},
          }),
        ),
      ),
    );
    return el(
      'div',
      { className: 'admin-bots__report', attrs: { 'data-testid': 'admin-bots-report' } },
      el('span', { className: 'admin__label', text: tr('last') }),
      el(
        'p',
        { className: 'admin-bots__last-head' },
        el('strong', { text: tr('report_title', { at: startedAt, count: bots }) }),
        el('span', { text: tr('load_minutes_value', { count: minutes }) }),
        el('span', {
          className: `admin__chip admin__chip--${outcome === 'finished' ? 'ok' : outcome === 'guard' ? 'active' : 'warn'}`,
          text: tr('outcome', { outcome }),
        }),
      ),
      el('p', { className: 'admin-bots__verdict', text: reportVerdict(report, t) }),
      el(
        'details',
        { className: 'admin__details' },
        el('summary', { text: tr('numbers') }),
        steps.length > 0
          ? el(
              'div',
              { className: 'admin-bots__table' },
              el(
                'table',
                { className: 'admin__history' },
                el('thead', {}, head),
                el('tbody', {}, ...rows),
              ),
            )
          : null,
        el('span', {
          className: 'admin__muted',
          text: `${tr('budget_hint', { budget: budgetMs })} ${tr('report_version', { version: serverVersion })}`,
        }),
        legend,
      ),
      el('div', { className: 'admin-bots__report-foot' }, copyButton, said),
    );
  }

  function drawReport(): void {
    const newest = state.reports && (state.reports[0] ?? null);
    const report = newest ?? null;
    if (state.reports === null || report === shownReport) return;
    shownReport = report;
    reportBody.replaceChildren(...(report ? [reportView(report)] : []));
  }

  // --- the service ----------------------------------------------------------------------------------
  const serviceChip = el('span', { className: 'admin__chip' });
  const serviceNote = el('span', { className: 'admin__muted' });
  const service = el(
    'p',
    { className: 'admin-bots__service', attrs: { 'data-testid': 'admin-bots-service' } },
    el('span', { className: 'admin__muted', text: tr('service') }),
    serviceChip,
    serviceNote,
  );

  function drawService(status: GmBotsMessage): void {
    const { text, tone } = serviceText(status);
    setText(serviceChip, tx(t, text));
    serviceChip.className = `admin__chip admin__chip--${tone}`;
    const { version } = status.service;
    const errors = status.errors
      .map(({ reason, count: n }) =>
        tr('error_line', { reason: tr('error_reason', { reason }), count: n }),
      )
      .join(', ');
    setText(
      serviceNote,
      [
        version !== null && tr('service_version', { version }),
        tr('service_bots', { wanted: status.wanted, joining: status.joining }),
        tr('errors', { list: errors || tr('errors_none') }),
      ]
        .filter(Boolean)
        .join(' · '),
    );
    serviceNote.classList.toggle('admin-bots__near', status.errors.length > 0);
  }

  // --- the tab --------------------------------------------------------------------------------------
  const loading = muted(t('ui.loading'));
  const off = el(
    'div',
    { className: 'admin__group', attrs: { 'data-testid': 'admin-bots-disabled' } },
    el('p', { className: 'admin__state', text: tr('disabled') }),
    muted(tr('disabled_hint')),
  );
  const readOnly = muted(tr('read_only'));
  const main = el(
    'div',
    { className: 'admin-bots__main' },
    readOnly,
    lifeCard,
    deeds,
    loadCard,
    service,
  );

  return {
    element: el('div', { className: 'admin__tab-panel admin-bots' }, loading, off, main),
    render(next) {
      const fresh = next.status !== state.status;
      state = next;
      const { status } = next;
      loading.hidden = status !== null;
      off.hidden = status?.enabled !== false;
      main.hidden = status?.enabled !== true;
      if (!status) {
        draft = base = null;
        return;
      }
      readOnly.hidden = next.admin;
      if (fresh) {
        const said = lifeDraftOf(status);
        if (follow || !draft || !base || sameLife(draft, base)) draft = said;
        base = said;
        follow = false;
      }
      drawNow(status);
      drawRegions(status);
      drawLife();
      drawDeeds(status);
      drawLoad();
      drawReport();
      drawService(status);
    },
    lifeSaved() {
      if (draft && base && sameLife({ ...draft, end: base.end }, base)) draft = base;
      else follow = true;
    },
  };
}
