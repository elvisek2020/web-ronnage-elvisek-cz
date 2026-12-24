/**
 * M4.19 (docs/milestones/M4.19.md §4, docs/modules/client-admin.md): the tab „Boti“ of „Správa hry“: state
 * of the service and live numbers, „Oživení“ (the standing wish), „Zátěžový test“ (one run with an end) and the
 * reports of the last tests. Rules in `admin/admin-bots.ts`. `gm_bots` comes every two seconds, so the nodes
 * stay and only their texts change; what the admin typed stays until it is sent.
 */
import {
  BOTS_LIMITS,
  type BotsGmCommand,
  type BotsLoadPlace,
  type GmBotsMessage,
  type GmBotsReport,
} from '@ronnage/protocol';
import {
  clockText,
  endLabel,
  leftText,
  LIFE_ENDS,
  lifeCommand,
  lifeDraftOf,
  lifeOffCommand,
  lifeStateText,
  LOAD_MINUTES,
  loadCommand,
  movingText,
  nothingForBeginners,
  onTheWay,
  REPORT_COLUMNS,
  reportCells,
  reportText,
  reportVerdict,
  sameLife,
  serviceText,
  stepText,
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

  // --- state of the service and numbers --------------------------------------------------------
  const number = (key: string) => {
    const value = el('dd', { attrs: { 'data-testid': `admin-bots-${key}` } });
    return { value, element: el('div', {}, el('dt', { text: tr(key) }), value) };
  };
  const serviceChip = el('span', { className: 'admin__chip' });
  const serviceVersion = el('span', { className: 'admin__muted' });
  const wanted = number('wanted');
  const online = number('online');
  const joining = number('joining');
  const errors = number('errors');
  errors.element.className = 'admin-bots__errors';
  const stopAll = adminButton(
    tr('stop_all'),
    () => command({ cmd: 'bots_stop', what: 'all' }),
    'danger',
  );
  stopAll.setAttribute('data-testid', 'admin-bots-stop-all');
  const summary = el(
    'div',
    { className: 'admin__group admin-bots__summary' },
    el(
      'dl',
      { className: 'admin-bots__numbers' },
      el(
        'div',
        { attrs: { 'data-testid': 'admin-bots-service' } },
        el('dt', { text: tr('service') }),
        el('dd', { className: 'admin-bots__service' }, serviceChip, serviceVersion),
      ),
      wanted.element,
      online.element,
      joining.element,
      errors.element,
    ),
    stopAll,
  );

  // --- life --------------------------------------------------------------------------------------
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
  const lifeState = el('p', {
    className: 'admin__state',
    attrs: { 'data-testid': 'admin-bots-life-state' },
  });
  const lifeMoving = muted('');
  lifeMoving.setAttribute('data-testid', 'admin-bots-life-moving');
  const lifeEnds = muted('');
  const lifeError = errorLine();
  const lifeSave = adminButton(tr('life_start'), () => sendLife(), 'primary');
  lifeSave.setAttribute('data-testid', 'admin-bots-life-save');
  const lifeStop = adminButton(tr('life_stop'), () => {
    if (state.status) command(lifeOffCommand(state.status));
  });
  lifeStop.setAttribute('data-testid', 'admin-bots-life-stop');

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

  const lifeCard = el(
    'div',
    { className: 'admin__group', attrs: { 'data-testid': 'admin-bots-life' } },
    el(
      'div',
      { className: 'admin__group-head' },
      el('h3', { className: 'admin__heading', text: tr('life') }),
      lifeState,
    ),
    lifeMoving,
    muted(tr('life_hint')),
    el(
      'div',
      { className: 'admin-bots__fields' },
      formField(tr('count'), count),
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
    for (const node of [count, allDay, end, anyRegion]) node.disabled = !admin;
    from.disabled = to.disabled = !admin || draft.allDay;

    const line = lifeStateText(status);
    setText(lifeState, tx(t, line));
    lifeState.classList.toggle('admin-bots__on', life.on);
    const moving = movingText(status);
    lifeMoving.hidden = moving === null;
    if (moving) setText(lifeMoving, tx(t, moving));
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
    formField(tr('count'), loadCount),
    formField(tr('load_minutes'), selectBox(loadMinutes), loadMinutes),
    loadError,
  );
  const loadNow = el('p', {
    className: 'admin__state',
    attrs: { 'data-testid': 'admin-bots-load-now' },
  });
  const loadRest = muted('');
  const stepList = el('ol', { className: 'admin-bots__steps' });
  let stepNodes: HTMLElement[] = [];
  let stepsKey = '';
  const running = el(
    'div',
    { className: 'admin-bots__running', attrs: { 'data-testid': 'admin-bots-running' } },
    loadNow,
    stepList,
    loadRest,
  );
  // The last result, in the place that is empty between two tests: whoever comes back sees it first.
  const last = el('div', {
    className: 'admin-bots__last',
    attrs: { 'data-testid': 'admin-bots-last' },
  });
  const loadHint = muted(tr('load_hint'));
  const loadCard = el(
    'div',
    { className: 'admin__group', attrs: { 'data-testid': 'admin-bots-load' } },
    // Start and stop on the same place, in sight whatever is under it.
    el(
      'div',
      { className: 'admin__group-head' },
      el('h3', { className: 'admin__heading', text: tr('load') }),
      loadStart,
      loadStop,
    ),
    loadHint,
    loadForm,
    running,
    last,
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
    last.hidden = load !== null || !state.reports?.length;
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
      loadNow,
      tr('load_running', {
        step: load.step + 1,
        steps: load.steps.length,
        time: clockText(load.stepRemainingMs),
      }),
    );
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

  // --- reports ------------------------------------------------------------------------------------
  const reportBody = el('div', { className: 'admin-bots__reports' });
  let shownReports: readonly GmBotsReport[] | null | undefined;

  const outcomeChip = ({ outcome }: GmBotsReport) =>
    el('span', {
      className: `admin__chip admin__chip--${outcome === 'finished' ? 'ok' : outcome === 'guard' ? 'active' : 'warn'}`,
      text: tr('outcome', { outcome }),
    });
  const titleOf = ({ startedAt, count: bots }: GmBotsReport) =>
    el('strong', { text: tr('report_title', { at: startedAt, count: bots }) });

  function drawLast(report: GmBotsReport): void {
    const more = adminButton(tr('last_more'), () => showNewest(), 'secondary', true);
    more.setAttribute('data-testid', 'admin-bots-last-more');
    last.replaceChildren(
      el('span', { className: 'admin__label', text: tr('last') }),
      el('p', { className: 'admin-bots__last-head' }, titleOf(report), outcomeChip(report)),
      el('p', { className: 'admin-bots__verdict', text: reportVerdict(report, t) }),
      more,
    );
  }

  /** Opens the newest report and goes there. */
  function showNewest(): void {
    const newest = reportBody.querySelector<HTMLElement>('[data-testid="admin-bots-report"]');
    newest?.setAttribute('open', '');
    newest?.scrollIntoView({ block: 'nearest' });
    reportBody.querySelector<HTMLElement>('[data-report-head]')?.focus();
  }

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

  function reportView(report: GmBotsReport, open: boolean): HTMLElement {
    const { minutes, serverVersion, budgetMs, steps } = report;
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
    const view = el(
      'details',
      {
        className: 'admin__details admin-bots__report',
        attrs: { 'data-testid': 'admin-bots-report' },
      },
      el(
        'summary',
        { attrs: { 'data-report-head': '' } },
        titleOf(report),
        el('span', { text: tr('load_minutes_value', { count: minutes }) }),
        outcomeChip(report),
      ),
      el('p', { className: 'admin-bots__verdict', text: reportVerdict(report, t) }),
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
      el(
        'div',
        { className: 'admin-bots__report-foot' },
        copyButton,
        said,
        el('span', {
          className: 'admin__muted',
          text: `${tr('budget_hint', { budget: budgetMs })} ${tr('report_version', { version: serverVersion })}`,
        }),
      ),
    );
    if (open) view.setAttribute('open', '');
    return view;
  }

  function drawReports(): void {
    const { reports } = state;
    if (reports === shownReports) return;
    shownReports = reports;
    legend.hidden = !reports?.length;
    if (reports?.[0]) drawLast(reports[0]);
    if (!reports) reportBody.replaceChildren(muted(t('ui.loading')));
    else if (reports.length === 0) reportBody.replaceChildren(muted(tr('reports_empty')));
    else reportBody.replaceChildren(...reports.map((report, i) => reportView(report, i === 0)));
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
    summary,
    el('div', { className: 'admin-bots__cards' }, loadCard, lifeCard),
    el(
      'div',
      { className: 'admin__group', attrs: { 'data-testid': 'admin-bots-reports' } },
      el('h3', { className: 'admin__heading', text: tr('reports') }),
      reportBody,
      legend,
    ),
  );

  function drawSummary(status: GmBotsMessage): void {
    const { text, tone } = serviceText(status);
    setText(serviceChip, tx(t, text));
    serviceChip.className = `admin__chip admin__chip--${tone}`;
    const { version } = status.service;
    setText(serviceVersion, version === null ? '' : tr('service_version', { version }));
    setText(wanted.value, String(status.wanted));
    setText(online.value, String(status.online));
    setText(joining.value, String(onTheWay(status)));
    setText(
      errors.value,
      status.errors.length === 0
        ? tr('errors_none')
        : status.errors
            .map(({ reason, count: n }) =>
              tr('error_line', { reason: tr('error_reason', { reason }), count: n }),
            )
            .join(', '),
    );
    errors.value.classList.toggle('admin-bots__near', status.errors.length > 0);
    const any = status.online > 0 || status.wanted > 0 || status.life.on || status.load !== null;
    stopAll.disabled = !state.admin || !any;
  }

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
      drawSummary(status);
      drawRegions(status);
      drawLife();
      drawLoad();
      drawReports();
    },
    lifeSaved() {
      if (draft && base && sameLife({ ...draft, end: base.end }, base)) draft = base;
      else follow = true;
    },
  };
}
