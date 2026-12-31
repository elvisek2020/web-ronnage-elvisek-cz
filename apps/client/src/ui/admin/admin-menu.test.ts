import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GmCommandPayload } from '@ronnage/protocol';
import { TEST_ADMIN_CATALOG } from '../../admin/admin-catalog';
import { ADMIN_RESULT_OK_MS } from '../../admin/admin-model';
import { TEST_ITEM_CATALOG } from '../../inventory/item-catalog';
import type { OverlayHost, OverlayOptions } from '../overlay';
import { accountId, accountOf, accountsPage } from '../../admin/accounts-fixture';
import { gmBots, gmReport, RUNNING } from '../../admin/bots-fixture';
import { createAdminMenu, tabAfterKey, type AdminMenuOptions, type AdminRoom } from './admin-menu';
import {
  byAttr,
  byClass,
  byTag,
  byTestId,
  find,
  findAll,
  installFakeDocument,
  type FakeElement,
} from './test-dom';

/**
 * M4.12 (docs/milestones/M4.12.md §7.9): DOM structure of „Správa hry“ on a minimal fake DOM
 * (`test-dom.ts`; the client tests run in node). The look itself is checked in the browser.
 */

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const counts = { new: 3, seen: 5, resolved: 12 };

function summary(n: number) {
  return {
    id: id(n),
    ref: id(n).slice(0, 8),
    createdAt: 1_000_000 - n,
    status: 'new',
    category: 'graphics',
    characterName: 'Bořivoj',
    accountRef: '5c1e9a00',
    zoneId: 'zone.vale',
    clientVersion: '20261222.0536',
    preview: 'Strom se vykresluje přes hradbu',
    errorCount: 1,
  };
}

function detailOf(n: number, status = 'new') {
  const { preview: _preview, ...rest } = summary(n);
  return {
    ...rest,
    status,
    description: 'Strom <b>se</b> vykresluje.',
    serverVersion: '20261222.0536',
    statusChangedAt: null,
    position: { x: 112, z: 94 },
    viewport: { width: 1920, height: 1080 },
    userAgent: 'Mozilla/5.0',
    errors: [{ atMs: 5, kind: 'error', message: 'TypeError', source: 'app.js:1:2' }],
  };
}

function who(players: { name: string; role?: string; mutedUntil?: number | null; guest?: true }[]) {
  return {
    zoneId: 'zone.test',
    total: players.length,
    truncated: false,
    players: players.map((p, index) => ({
      entityId: index + 1,
      name: p.name,
      level: 5,
      classId: 'class.warden',
      areaKey: null,
      role: p.role ?? 'player',
      mutedUntil: p.mutedUntil ?? null,
      dead: false,
      ...(p.guest ? { guest: true } : {}),
    })),
  };
}

function setup(role: 'gm' | 'admin' = 'gm', extra: Partial<AdminMenuOptions> = {}) {
  const sent: GmCommandPayload[] = [];
  const overlays: { options: OverlayOptions; closed: boolean }[] = [];
  const host: OverlayHost = {
    open(options) {
      const entry = { options, closed: false };
      overlays.push(entry);
      return {
        element: options.content,
        get closed() {
          return entry.closed;
        },
        close() {
          if (entry.closed) return;
          entry.closed = true;
          options.onClose?.();
        },
      };
    },
    get depth() {
      return overlays.filter((entry) => !entry.closed).length;
    },
    closeTop: () => false,
    closeAll: () => undefined,
  };
  const handlers = new Map<string, (payload: unknown) => void>();
  const room: AdminRoom = {
    onMessage<T>(type: string, callback: (payload: T) => void) {
      handlers.set(type, callback as (payload: unknown) => void);
      return () => undefined;
    },
  };
  const menu = createAdminMenu({
    t: (key, params) => (params ? `${key}${JSON.stringify(params)}` : key),
    overlays: host,
    send: (payload) => {
      sent.push(payload);
      return true;
    },
    ownName: 'Strazce',
    catalog: TEST_ADMIN_CATALOG,
    items: TEST_ITEM_CATALOG,
    quickMuteMinutes: 15,
    events: null,
    ...extra,
  });
  menu.setRoom(room);
  menu.setRole(role);
  menu.open();
  const emit = (type: string, payload: unknown) => handlers.get(type)?.(payload);
  const panel = () => overlays[0]?.options.content as unknown as FakeElement;
  const top = () =>
    [...overlays].reverse().find((entry) => !entry.closed)?.options
      .content as unknown as FakeElement;
  /** Lets the panel queue send everything (≥ 550 ms apart). */
  const flush = () => vi.advanceTimersByTime(5000);
  return { menu, sent, emit, panel, top, flush, overlays, room };
}

const text = (node: FakeElement) => node.textContent;
const buttons = (root: FakeElement) => findAll(root, byTag('button'));
const buttonByText = (root: FakeElement, label: string) =>
  find(root, (node) => node.tagName === 'BUTTON' && node.textContent === label);

beforeEach(() => {
  installFakeDocument();
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('admin panel structure (M4.12 §7.1, §7.2)', () => {
  it('tabs in order, no footer, every action button is .admin-btn and none uses shell classes', () => {
    const { panel } = setup();
    const root = panel();
    expect(findAll(root, byClass('admin__tab')).map((tab) => tab.getAttribute('data-tab'))).toEqual(
      ['players', 'super', 'bugs', 'announce', 'events', 'quests', 'bots', 'maintenance'],
    );
    expect(findAll(root, byTag('footer'))).toEqual([]);
    expect(root.textContent).not.toContain('help_ban');
    for (const node of buttons(root)) {
      const classes = node.className.split(' ');
      expect(classes.some((c) => c === 'button' || c.startsWith('button--'))).toBe(false);
      expect(
        classes.includes('admin-btn') ||
          classes.includes('admin__tab') ||
          classes.includes('admin-switch') ||
          classes.includes('admin__bug-row'),
      ).toBe(true);
    }
    expect(root.classList.contains('shell-panel')).toBe(false);
  });

  it('announce input and button share one row; XP input with both buttons; maintenance columns', () => {
    const { panel } = setup('admin');
    const root = panel();
    const announceRow = find(root, byTestId('admin-announce-row'));
    expect(findAll(announceRow, byTestId('admin-announce-text'))).toHaveLength(1);
    expect(buttons(announceRow).map(text)).toEqual(['ui.admin.announce_send']);
    const xpRow = find(root, byTestId('admin-xp-row'));
    expect(buttons(xpRow).map(text)).toEqual(['ui.admin.events_xp_set', 'ui.admin.events_xp_off']);
    const head = find(root, byTestId('admin-invasion-head'));
    expect(findAll(head, byTestId('admin-event-stop'))).toHaveLength(1);
    const form = find(root, byTestId('admin-maintenance-form'));
    expect(form.classList.contains('admin-form--cols')).toBe(true);
    const actions = find(form, byClass('admin-form__actions'));
    expect(buttons(actions).map(text)).toEqual([
      'ui.admin.maintenance_announce',
      'ui.admin.maintenance_cancel',
    ]);
    // Nothing announced: cancel disabled.
    expect(buttons(actions)[1]?.disabled).toBe(true);
  });

  it('opens with who and the first page of new bug reports; the badge shows the new count', () => {
    const { sent, emit, panel, flush } = setup();
    flush();
    expect(sent).toEqual([
      { cmd: 'who' },
      { cmd: 'bug_reports_list', status: 'new', limit: 25 },
      { cmd: 'guests' },
    ]);
    const badge = find(panel(), byTestId('admin-bugs-badge'));
    expect(badge.hidden).toBe(true);
    emit('gm_bug_reports', { status: 'new', before: null, reports: [], hasMore: false, counts });
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe('3');
    expect(badge.getAttribute('aria-label')).toBe('ui.admin.bugs.tab_badge{"count":3}');
  });
});

describe('the card „Hosté“ of the players tab (G1)', () => {
  const guests = { open: true, present: 2, max: 20, today: 3, perDay: 200, kept: 41 };

  it('is there once the server answered, shows its state and asks for the other one', () => {
    const { panel, sent, emit, flush } = setup();
    const card = () => find(panel(), byTestId('admin-guests'));
    const door = () => find(panel(), byTestId('admin-guests-open'));
    const section = () => findAll(panel(), byClass('admin__card'))[0];
    expect(section()?.hidden).toBe(true);
    emit('gm_guests', guests);
    expect(section()?.hidden).toBe(false);
    const { open: _open, ...counts } = guests;
    expect(card().textContent).toBe(`ui.admin.guests.count${JSON.stringify(counts)}`);
    expect(door().getAttribute('aria-checked')).toBe('true');
    flush();
    sent.length = 0;
    door().click();
    flush();
    expect(sent).toEqual([{ cmd: 'guests', open: false }]);
    // It never flips by itself, and nonsense changes nothing.
    expect(door().getAttribute('aria-checked')).toBe('true');
    for (const wrong of [null, { ...guests, open: 1 }, { ...guests, kept: -1 }]) {
      emit('gm_guests', wrong);
    }
    expect(door().getAttribute('aria-checked')).toBe('true');
    emit('gm_guests', { ...guests, open: false });
    emit('gm_result', { cmd: 'guests', ok: true, params: { open: 'no' } });
    expect(door().getAttribute('aria-checked')).toBe('false');
    // The card says it, no line of the header does.
    expect(find(panel(), byTestId('admin-result')).textContent).toBe('');
  });

  it('a server without guests says so and has no switch', () => {
    const { panel, emit } = setup();
    emit('gm_guests', { ...guests, max: 0 });
    const section = findAll(panel(), byClass('admin__card'))[0] as FakeElement;
    const [head, ...rest] = section.children.filter((node) => !node.hidden);
    expect(head?.children.filter((node) => !node.hidden).map(text)).toEqual([
      'ui.admin.guests.title',
    ]);
    expect(rest.map(text)).toEqual(['ui.admin.guests.off']);
  });
});

describe('the tab „Uživatelé“ (U1)', () => {
  const ACCOUNTS = ['accounts_list', 'account_show', 'account_items'];
  const tabOf = (root: FakeElement) => findAll(root, byAttr('data-tab', 'accounts'));
  const rows = (root: FakeElement) => findAll(root, byClass('admin-accounts__row'));
  async function onTab() {
    const all = setup('admin');
    all.flush();
    all.sent.length = 0;
    tabOf(all.panel())[0]?.click();
    // Its chunk comes with the first look.
    await vi.waitFor(() => find(all.panel(), byTestId('admin-accounts-list')));
    all.flush();
    return all;
  }

  it('is there for an admin only and goes with the role, and everything it knew with it', async () => {
    const gm = setup('gm');
    expect(tabOf(gm.panel())).toEqual([]);
    gm.menu.close();
    gm.menu.open('accounts');
    expect(find(gm.top(), byAttr('aria-selected', 'true')).getAttribute('data-tab')).toBe(
      'players',
    );

    const { emit, menu, panel, sent, flush } = await onTab();
    expect(sent).toEqual([
      { cmd: 'accounts_list', kind: 'player', order: 'seen', offset: 0, limit: 25 },
    ]);
    emit('gm_accounts', accountsPage());
    emit('gm_result', { cmd: 'accounts_list', ok: true, params: { count: 2 } });
    expect(rows(panel())).toHaveLength(2);
    // The tab says it, no line of the panel does.
    expect(find(panel(), byTestId('admin-result')).textContent).toBe('');
    rows(panel())[0]?.click();
    sent.length = 0;
    menu.setRole('gm');
    expect(tabOf(panel())).toEqual([]);
    expect(panel().textContent).not.toContain('ronnage.test');
    expect(find(panel(), byAttr('aria-selected', 'true')).getAttribute('data-tab')).toBe('players');
    flush();
    expect(sent.filter(({ cmd }) => ACCOUNTS.includes(cmd))).toEqual([]);
  });

  it('a closed panel has forgotten all of it, the question that waits and the answer on its way', async () => {
    const { emit, menu, sent, flush, top } = await onTab();
    menu.close();
    menu.open('accounts');
    await vi.waitFor(() => find(top(), byTestId('admin-accounts-list')));
    vi.advanceTimersByTime(3_000);
    // The answer to the panel before.
    emit('gm_accounts', accountsPage());
    emit('gm_result', { cmd: 'accounts_list', ok: true });
    expect(rows(top())).toEqual([]);
    emit('gm_accounts', accountsPage());
    emit('gm_result', { cmd: 'accounts_list', ok: true });
    expect(rows(top())).toHaveLength(2);
    // Two rows at once: only the second one is asked for once there is a turn.
    sent.length = 0;
    for (const row of rows(top())) row.click();
    find(top(), byTestId('admin-accounts-refresh')).click();
    menu.close();
    flush();
    expect(sent.filter(({ cmd }) => ACCOUNTS.includes(cmd))).toEqual([
      { cmd: 'account_show', account: accountId(1) },
    ]);
  });

  it('a sanction asks again for what is on screen; a new room starts anew', async () => {
    const { emit, menu, room, panel, sent, flush } = await onTab();
    emit('gm_accounts', accountsPage());
    emit('gm_result', { cmd: 'accounts_list', ok: true });
    rows(panel())[0]?.click();
    flush();
    emit('gm_account', accountOf(1, { mutedUntil: 0 }));
    emit('gm_result', { cmd: 'account_show', ok: true });
    sent.length = 0;
    find(panel(), (node) => node.textContent === 'ui.admin.action_unmute').click();
    flush();
    expect(sent).toEqual([{ cmd: 'unmute', target: 'Miki1', account: accountId(1).slice(0, 8) }]);
    emit('gm_result', { cmd: 'unmute', ok: true, params: { name: 'Miki1' } });
    flush();
    expect(sent.slice(1).map(({ cmd }) => cmd)).toEqual(['who', 'accounts_list', 'account_show']);

    menu.setRoom(null);
    expect(panel().textContent).not.toContain('ronnage.test');
    sent.length = 0;
    menu.setRoom(room);
    await vi.waitFor(() => find(panel(), byTestId('admin-accounts-list')));
    flush();
    expect(sent.map(({ cmd }) => cmd)).toContain('accounts_list');
    expect(rows(panel())).toEqual([]);
  });
});

describe('players tab (M4.12 §7.3)', () => {
  it('fixed action columns (round 3): every row has the same four slots, off ones say why', () => {
    const { emit, panel, top } = setup();
    emit(
      'gm_who',
      who([{ name: 'Kvido' }, { name: 'Ardena', role: 'gm' }, { name: 'Strazce', role: 'gm' }]),
    );
    const row = (name: string) => find(panel(), byAttr('data-name', name));
    const slotsOf = (name: string) =>
      findAll(row(name), byClass('admin__slot')).map((cell) => {
        const node = cell.children[0];
        if (!node) return 'empty';
        if (node.tagName !== 'BUTTON') return node.getAttribute('data-testid');
        return `${node.getAttribute('data-action')}${node.disabled ? ':off' : ''}`;
      });
    expect(slotsOf('Kvido')).toEqual(['sanctions', 'teleport_to', 'summon', 'give']);
    expect(slotsOf('Ardena')).toEqual(['admin-protected', 'teleport_to', 'summon:off', 'give']);
    expect(slotsOf('Strazce')).toEqual(['admin-own', 'teleport_to:off', 'summon:off', 'give']);
    const off = find(row('Ardena'), byAttr('data-action', 'summon'));
    expect(off.getAttribute('title')).toBe('ui.admin.slots.summon_protected_hint');
    // „Akce“ spans the four columns; „Sankce…“ is amber (caution), not red.
    expect(find(panel(), byClass('admin__col-actions')).getAttribute('colspan')).toBe('4');
    const sanctions = find(row('Kvido'), byAttr('data-action', 'sanctions'));
    expect(sanctions.classList.contains('admin-btn--caution')).toBe(true);
    // The chooser shows the target strip and lists the sanctions by severity.
    sanctions.click();
    const chooser = top();
    expect(chooser.getAttribute('data-testid')).toBe('admin-sanctions-dialog');
    const picks = findAll(chooser, byTag('button')).filter((b) => b.hasAttribute('data-action'));
    expect(picks.map((b) => b.getAttribute('data-action'))).toEqual(['mute', 'kick', 'ban']);
    expect(picks.map((b) => b.className)).toEqual([
      'admin-btn admin-btn--caution',
      'admin-btn admin-btn--caution',
      'admin-btn admin-btn--danger',
    ]);
    const strip = find(chooser, byTestId('admin-dialog-target'));
    expect(text(strip)).toContain('Kvido');
    expect(text(strip)).toContain('ui.admin.lookup.online');
    expect(text(strip)).toContain('ui.admin.lookup.not_muted');
  });

  it('a muted row offers „Zrušit umlčení“ first in the chooser and right in its status', () => {
    const { emit, panel, top, sent, flush } = setup();
    emit('gm_who', who([{ name: 'Kvido', mutedUntil: 0 }]));
    flush();
    sent.length = 0;
    const row = find(panel(), byAttr('data-name', 'Kvido'));
    const status = find(row, byClass('admin__status'));
    find(status, byAttr('data-action', 'unmute')).click();
    flush();
    expect(sent).toEqual([{ cmd: 'unmute', target: 'Kvido' }]);
    find(row, byAttr('data-action', 'sanctions')).click();
    const picks = findAll(top(), byTag('button')).filter((b) => b.hasAttribute('data-action'));
    expect(picks.map((b) => b.getAttribute('data-action'))).toEqual(['unmute', 'kick', 'ban']);
    expect(text(find(top(), byTestId('admin-dialog-target')))).toContain(
      'ui.admin.lookup.muted_permanent',
    );
  });

  it('focus starts on the first tab, never on „Zavřít“; the result line sits in the tab bar', () => {
    const { panel } = setup();
    const root = panel();
    const focused = findAll(root, (node) => node.hasAttribute('data-autofocus'));
    expect(focused.map((node) => node.getAttribute('data-tab'))).toEqual(['players']);
    const header = find(root, byClass('admin__header'));
    expect(findAll(header, byTestId('admin-close'))).toHaveLength(1);
    expect(findAll(header, byTestId('admin-result'))).toHaveLength(0);
    expect(findAll(find(root, byClass('admin__tabbar')), byTestId('admin-result'))).toHaveLength(1);
  });

  it('ban dialog: no default duration, reason required, then sends ban and re-asks who', () => {
    const { emit, panel, top, sent, flush } = setup();
    emit('gm_who', who([{ name: 'Kvido' }]));
    flush();
    sent.length = 0;
    find(panel(), byAttr('data-action', 'sanctions')).click();
    find(top(), byAttr('data-action', 'ban')).click();
    const dialog = top();
    expect(dialog.getAttribute('data-testid')).toBe('admin-ban-dialog');
    const confirm = find(dialog, (node) => node.hasAttribute('data-confirm'));
    expect(confirm.disabled).toBe(true);
    const summaryLine = find(dialog, byTestId('admin-ban-summary'));
    expect(summaryLine.hidden).toBe(true);
    // Round 3: the dialog says what keeps the confirm disabled, all the time (no error on click).
    const needs = find(dialog, byTestId('admin-dialog-needs'));
    expect(needs.textContent).toBe('ui.admin.ban.duration_required');
    buttonByText(dialog, 'ui.admin.duration.days{"count":7}').click();
    expect(summaryLine.hidden).toBe(false);
    expect(summaryLine.textContent).toBe(
      `ui.admin.ban.summary_until{"name":"Kvido","at":${Date.now() + 7 * 86_400_000}}`,
    );
    expect(confirm.disabled).toBe(true);
    expect(needs.textContent).toBe('ui.admin.ban.reason_required');
    confirm.click();
    expect(sent).toEqual([]);
    const reason = find(
      dialog,
      (node) => node.tagName === 'INPUT' && node.hasAttribute('required'),
    );
    reason.value = 'podvod';
    reason.dispatch('input');
    expect(confirm.disabled).toBe(false);
    expect(needs.hidden).toBe(true);
    confirm.click();
    flush();
    expect(sent).toEqual([{ cmd: 'ban', target: 'Kvido', days: 7, reason: 'podvod' }]);
    emit('gm_result', { cmd: 'ban', ok: true, params: { name: 'Kvido', days: 7 } });
    flush();
    expect(sent.at(-1)).toEqual({ cmd: 'who' });
    expect(find(panel(), byTestId('admin-result')).textContent).toBe(
      'ui.gm.result.banned{"name":"Kvido","days":7}',
    );
  });

  it('G1: for a guest the dialogs say that a ban is final, from the row and from the card', () => {
    const { emit, panel, top, flush } = setup();
    emit('gm_who', who([{ name: 'HostTichýRys', guest: true }, { name: 'Kvido' }]));
    flush();
    const banOf = (name: string) => {
      const row = find(panel(), byAttr('data-name', name));
      find(row, byAttr('data-action', 'sanctions')).click();
      const chooser = text(top());
      find(top(), byAttr('data-action', 'ban')).click();
      return [chooser, text(top())].map((words) => words.includes('ui.admin.guests.ban'));
    };
    expect(banOf('HostTichýRys')).toEqual([true, true]);
    expect(text(top())).not.toContain('ui.admin.ban.text');
    expect(banOf('Kvido')).toEqual([false, false]);
    expect(text(top())).toContain('ui.admin.ban.text');

    const player = {
      ...{ name: 'HostTichýRys', level: 1, classId: 'class.warden', accountRef: '5c1e9a00' },
      ...{ role: 'player', online: false, own: false, bannedUntil: 0, mutedUntil: null },
      ...{ sanctions: [], guest: true },
    };
    find(panel(), byTestId('admin-lookup-name')).value = player.name;
    buttonByText(panel(), 'ui.admin.lookup.search').click();
    flush();
    emit('gm_player', player);
    const card = find(panel(), byTestId('admin-lookup'));
    find(card, byAttr('data-action', 'unban')).click();
    expect(text(top())).toContain('ui.admin.guests.unban');
  });

  it('mute dialog preselects the first preset; permanent ban via „Natrvalo“ needs the acknowledgement', () => {
    const { emit, panel, top, sent, flush } = setup();
    emit('gm_who', who([{ name: 'Kvido' }]));
    flush();
    sent.length = 0;
    find(panel(), byAttr('data-action', 'sanctions')).click();
    find(top(), byAttr('data-action', 'mute')).click();
    const mute = top();
    const pressed = findAll(mute, byAttr('aria-pressed', 'true')).map(text);
    expect(pressed).toEqual(['ui.admin.duration.minutes{"count":15}']);
    find(mute, (node) => node.hasAttribute('data-confirm')).click();
    flush();
    expect(sent).toEqual([{ cmd: 'mute', target: 'Kvido', minutes: 15 }]);
    sent.length = 0;
    find(panel(), byAttr('data-action', 'sanctions')).click();
    find(top(), byAttr('data-action', 'ban')).click();
    const ban = top();
    const confirm = find(ban, (node) => node.hasAttribute('data-confirm'));
    const ack = find(ban, byTestId('admin-ban-permanent-ack'));
    expect(ack.parent?.hidden).toBe(true);
    buttonByText(ban, 'ui.admin.ban.permanent').click();
    expect(ack.parent?.hidden).toBe(false);
    expect(confirm.disabled).toBe(true);
    expect(find(ban, byTestId('admin-ban-summary')).textContent).toBe(
      'ui.admin.ban.summary_permanent{"name":"Kvido"}',
    );
    const reason = find(ban, (node) => node.tagName === 'INPUT' && node.hasAttribute('required'));
    reason.value = 'boti';
    reason.dispatch('input');
    expect(confirm.disabled).toBe(true);
    expect(text(find(ban, byTestId('admin-dialog-needs')))).toBe(
      'ui.admin.confirm_needs.permanent_ack',
    );
    ack.checked = true;
    ack.dispatch('change');
    expect(confirm.disabled).toBe(false);
    confirm.click();
    flush();
    expect(sent).toEqual([{ cmd: 'ban', target: 'Kvido', days: null, reason: 'boti' }]);
  });

  it('lookup card for an offline player: actions by rank, refreshed after a sanction', () => {
    const { emit, panel, top, sent, flush } = setup();
    flush();
    sent.length = 0;
    const input = find(panel(), byTestId('admin-lookup-name'));
    input.value = 'kvido2';
    buttonByText(panel(), 'ui.admin.lookup.search').click();
    expect(sent).toEqual([]);
    input.value = 'kvido';
    buttonByText(panel(), 'ui.admin.lookup.search').click();
    flush();
    expect(sent).toEqual([{ cmd: 'player_lookup', target: 'kvido' }]);
    const card = find(panel(), byTestId('admin-lookup'));
    expect(card.hidden).toBe(true);
    emit('gm_player', {
      name: 'Kvido',
      level: 7,
      classId: 'class.warden',
      accountRef: '5c1e9a00',
      role: 'player',
      online: false,
      own: false,
      bannedUntil: 0,
      mutedUntil: null,
      sanctions: [
        { kind: 'ban', createdAt: 1, expiresAt: null, revokedAt: null, by: 'gm:Ája', reason: 'x' },
      ],
    });
    emit('gm_result', { cmd: 'player_lookup', ok: true, params: { name: 'Kvido' } });
    expect(card.hidden).toBe(false);
    expect(findAll(card, byTag('button')).map((b) => b.getAttribute('data-action'))).toEqual([
      null, // hide („Skrýt“, not a second „Zavřít“)
      'mute',
      'unban',
    ]);
    expect(text(find(card, byTestId('admin-lookup-hide')))).toBe('ui.admin.lookup.hide');
    expect(text(find(card, byClass('admin__card-title')))).toContain(
      'ui.admin.lookup.card_offline{"name":"Kvido"}',
    );
    // Round 2: one grid row per sanction (kind chip, period, state chip, who, reason).
    const historyRow = find(card, byClass('admin__history-row'));
    expect(historyRow.classList.contains('admin__history-row--active')).toBe(true);
    expect(text(historyRow)).toContain('ui.admin.history.by_gm{"name":"Ája"}');
    expect(text(historyRow)).toContain('ui.admin.history.period_open{"from":1}');
    // Quiet success does not overwrite the result line.
    expect(find(panel(), byTestId('admin-result')).classList.contains('admin__result--empty')).toBe(
      true,
    );
    sent.length = 0;
    find(card, byAttr('data-action', 'unban')).click();
    const unban = top();
    expect(unban.getAttribute('data-testid')).toBe('admin-unban-dialog');
    find(unban, (node) => node.hasAttribute('data-confirm')).click();
    flush();
    // The commands of the card name its account (a name can change hands).
    expect(sent).toEqual([{ cmd: 'unban', target: 'Kvido', account: '5c1e9a00' }]);
    sent.length = 0;
    emit('gm_result', { cmd: 'unban', ok: true, params: { name: 'Kvido' } });
    flush();
    expect(sent).toEqual([
      { cmd: 'who' },
      { cmd: 'player_lookup', target: 'Kvido', account: '5c1e9a00' },
    ]);
    // A failed lookup closes the card and is shown.
    emit('gm_result', {
      cmd: 'player_lookup',
      ok: false,
      reason: 'not_found',
      params: { name: 'Kvido' },
    });
    expect(card.hidden).toBe(true);
    expect(find(panel(), byTestId('admin-result')).classList.contains('admin__result--error')).toBe(
      true,
    );
  });
});

describe('a reused character name (M4.11)', () => {
  it('the card and the ban dialog warn; the other account opens by its reference', () => {
    const { emit, panel, top, sent, flush } = setup();
    flush();
    find(panel(), byTestId('admin-lookup-name')).value = 'Kvido';
    buttonByText(panel(), 'ui.admin.lookup.search').click();
    flush();
    const player = {
      name: 'Kvido',
      level: 7,
      classId: 'class.warden',
      accountRef: '5c1e9a00',
      role: 'player',
      online: false,
      own: false,
      bannedUntil: null,
      mutedUntil: null,
      sanctions: [],
      otherAccounts: ['aabbccdd'],
    };
    find(panel(), byTestId('admin-lookup-name')).value = player.name;
    buttonByText(panel(), 'ui.admin.lookup.search').click();
    flush();
    emit('gm_player', player);
    const card = find(panel(), byTestId('admin-lookup'));
    expect(text(find(card, byTestId('admin-lookup-reused')))).toContain('ui.admin.lookup.reused');
    find(card, byAttr('data-action', 'ban')).click();
    expect(text(find(top(), byTestId('admin-dialog-reused')))).toBe(
      'ui.admin.sanctions.reused_note{"account":"5c1e9a00"}',
    );
    sent.length = 0;
    find(card, byAttr('data-action', 'account-aabbccdd')).click();
    flush();
    expect(sent).toEqual([{ cmd: 'player_lookup', target: 'Kvido', account: 'aabbccdd' }]);
    // A late answer about the other owner of the name is not taken for it.
    emit('gm_player', { ...player, level: 9 });
    expect(text(card)).not.toContain('"level":9');
    emit('gm_player', {
      ...player,
      accountRef: 'aabbccdd',
      deleted: true,
      otherAccounts: ['5c1e9a00'],
    });
    expect(text(card)).toContain('ui.admin.lookup.deleted_tag');
  });
});

describe('bug report inbox (M4.12 §7.4)', () => {
  it('opens the view of the player, when his report has one', () => {
    const { emit, panel } = setup();
    const page = { status: 'new', before: null, reports: [summary(1)], hasMore: false, counts };
    emit('gm_bug_reports', page);
    const link = (more: object) => {
      emit('gm_bug_report', { report: { ...detailOf(1), ...more }, counts });
      return findAll(find(panel(), byTestId('admin-bug-detail')), byTag('a'))[0];
    };
    expect(link({})).toBeUndefined();
    const view = {
      camera: { look: 10, tilt: 42, dist: 21.5 },
      ...{ heading: 90, floorM: 1, time: 0.5, weather: 'rain', quality: 'high' },
      ...{ touch: false, windows: [] },
    };
    const open = link({ view, characterLevel: 7, characterClass: 'class.warden' });
    expect(open?.getAttribute('href')).toMatch(/^\/\?debug=photo&x=112\..*&turn=80&class=warden$/);
    expect(open?.getAttribute('target')).toBe('_blank');
    expect(text(panel())).toContain('"level":7,"class":"class.warden.name"');
  });

  it('lists, shows, marks, updates the row and the badge; untrusted text stays text', () => {
    const { emit, panel, sent, flush } = setup();
    flush();
    sent.length = 0;
    emit('gm_bug_reports', {
      status: 'new',
      before: null,
      reports: [summary(1), summary(2)],
      hasMore: true,
      counts,
    });
    const list = find(panel(), byTestId('admin-bug-list'));
    const rows = findAll(list, byClass('admin__bug-row'));
    expect(rows).toHaveLength(2);
    expect(
      buttonByText(
        panel(),
        'ui.admin.bugs.filter_count{"label":"ui.admin.bugs.filter_new","count":3}',
      ),
    ).toBeTruthy();
    rows[1]?.click();
    flush();
    expect(sent).toEqual([{ cmd: 'bug_report_show', id: id(2) }]);
    emit('gm_bug_report', { report: detailOf(2), counts });
    emit('gm_result', { cmd: 'bug_report_show', ok: true, params: { ref: '00000000' } });
    const detail = find(panel(), byTestId('admin-bug-detail'));
    expect(findAll(detail, byTag('button')).map((b) => b.getAttribute('data-mark'))).toEqual([
      'seen',
      'resolved',
    ]);
    expect(find(detail, byClass('admin__description')).textContent).toBe(
      'Strom <b>se</b> vykresluje.',
    );
    // The description comes right after the mark buttons, before the context fields.
    const order = detail.children.map((node) => node.className.split(' ')[0] || node.tagName);
    expect(order.indexOf('admin__description')).toBeLessThan(order.indexOf('admin__fields'));
    // The place uses the zone's text; a zone without one (the test translator has none) falls
    // back to its id.
    expect(text(detail)).toContain('ui.admin.bugs.value_position{"zone":"zone.vale","x":112');
    expect(text(find(panel(), byTestId('admin-bugs-shown')))).toBe(
      'ui.admin.bugs.shown{"shown":2,"total":3}',
    );
    sent.length = 0;
    find(detail, byAttr('data-mark', 'resolved')).click();
    flush();
    expect(sent).toEqual([{ cmd: 'bug_report_mark', id: id(2), status: 'resolved' }]);
    emit('gm_bug_report', {
      report: detailOf(2, 'resolved'),
      counts: { new: 2, seen: 5, resolved: 13 },
    });
    const updated = findAll(find(panel(), byTestId('admin-bug-list')), byClass('admin__bug-row'));
    expect(updated[1]?.classList.contains('admin__bug-row--dimmed')).toBe(true);
    expect(find(panel(), byTestId('admin-bugs-badge')).textContent).toBe('2');
    // „Načíst další“ asks for the page after the last row.
    sent.length = 0;
    buttonByText(panel(), 'ui.admin.bugs.load_more').click();
    flush();
    expect(sent).toEqual([{ cmd: 'bug_reports_list', status: 'new', before: id(2), limit: 25 }]);
  });

  it('bug_reports_disabled shows the result text instead of the list', () => {
    const { emit, panel, flush } = setup();
    flush();
    emit('gm_result', { cmd: 'who', ok: true, params: { count: 0 } });
    emit('gm_result', { cmd: 'bug_reports_list', ok: false, reason: 'bug_reports_disabled' });
    const split = find(panel(), byClass('admin__bugs'));
    expect(split.hidden).toBe(true);
    const state = find(find(panel(), byAttr('data-panel', 'bugs')), byClass('admin__state'));
    expect(state.hidden).toBe(false);
    expect(state.textContent).toBe('ui.gm.result.bug_reports_disabled');
    expect(find(panel(), byTestId('admin-bugs-badge')).hidden).toBe(true);
  });
});

describe('round 2 polish (M4.12 §16)', () => {
  it('dialogs leave with „Zpět“; mute and kick confirms are caution, only the ban is danger', () => {
    const { emit, panel, top } = setup();
    emit('gm_who', who([{ name: 'Kvido' }]));
    const row = find(panel(), byAttr('data-name', 'Kvido'));
    const sanctions = find(row, byAttr('data-action', 'sanctions'));
    expect(sanctions.getAttribute('title')).toBe(
      'ui.admin.sanctions.tooltip{"list":"ui.admin.sanctions.short_mute, ui.admin.sanctions.short_kick, ui.admin.sanctions.short_ban"}',
    );
    const confirmOf = (action: string) => {
      find(row, byAttr('data-action', 'sanctions')).click();
      const chooser = top();
      expect(buttons(chooser).map(text)).toContain('ui.admin.dialog.back');
      find(chooser, byAttr('data-action', action)).click();
      const dialog = top();
      expect(text(find(dialog, (node) => node.hasAttribute('data-cancel')))).toBe(
        'ui.admin.dialog.back',
      );
      const confirm = find(dialog, (node) => node.hasAttribute('data-confirm'));
      find(dialog, (node) => node.hasAttribute('data-cancel')).click();
      return confirm;
    };
    expect(confirmOf('mute').classList.contains('admin-btn--caution')).toBe(true);
    expect(confirmOf('kick').classList.contains('admin-btn--caution')).toBe(true);
    expect(confirmOf('ban').classList.contains('admin-btn--danger')).toBe(true);
  });

  it('the mute dialog shows until when the account stays muted', () => {
    const { emit, panel, top } = setup();
    emit('gm_who', who([{ name: 'Kvido' }]));
    find(find(panel(), byAttr('data-name', 'Kvido')), byAttr('data-action', 'sanctions')).click();
    find(top(), byAttr('data-action', 'mute')).click();
    expect(text(find(top(), byTestId('admin-mute-summary')))).toBe(
      `ui.admin.mute.summary_until{"name":"Kvido","at":${1_000_000 + 15 * 60_000}}`,
    );
  });

  it('a same or higher role row says why there is no „Sankce…“; statuses are chips', () => {
    const { emit, panel } = setup();
    emit(
      'gm_who',
      who([
        { name: 'Ardena', role: 'admin' },
        { name: 'Kvido', mutedUntil: 0 },
        { name: 'Strazce' },
      ]),
    );
    const protectedOf = (name: string) =>
      findAll(find(panel(), byAttr('data-name', name)), byTestId('admin-protected')).length;
    expect(protectedOf('Ardena')).toBe(1);
    expect(protectedOf('Kvido')).toBe(0);
    expect(protectedOf('Strazce')).toBe(0);
    const chip = find(find(panel(), byAttr('data-name', 'Kvido')), byClass('admin__chip'));
    expect(chip.classList.contains('admin__chip--warn')).toBe(true);
  });

  it('the result line fades and clears on a tab change; „Všechna“ shows the sum', () => {
    const { emit, panel } = setup();
    const result = () => find(panel(), byTestId('admin-result'));
    emit('gm_who', who([{ name: 'Kvido' }]));
    find(find(panel(), byAttr('data-name', 'Kvido')), byAttr('data-action', 'teleport_to')).click();
    vi.advanceTimersByTime(5000);
    emit('gm_result', { cmd: 'teleport_to', ok: true, params: { name: 'Kvido' } });
    expect(result().classList.contains('admin__result--ok')).toBe(true);
    vi.advanceTimersByTime(ADMIN_RESULT_OK_MS + 10);
    expect(result().classList.contains('admin__result--empty')).toBe(true);
    find(find(panel(), byAttr('data-name', 'Kvido')), byAttr('data-action', 'summon')).click();
    vi.advanceTimersByTime(1000);
    emit('gm_result', { cmd: 'summon', ok: false, reason: 'not_found', params: { name: 'Kvido' } });
    expect(result().classList.contains('admin__result--error')).toBe(true);
    find(panel(), byAttr('data-tab', 'bugs')).click();
    expect(result().classList.contains('admin__result--empty')).toBe(true);
    emit('gm_bug_reports', { status: 'new', before: null, reports: [], hasMore: false, counts });
    expect(text(find(panel(), byAttr('data-filter', 'all')))).toBe(
      'ui.admin.bugs.filter_count{"label":"ui.admin.bugs.filter_all","count":20}',
    );
  });

  it('Oznámení and Údržba ask their history once per opening and render it', () => {
    const { emit, panel, sent, flush } = setup('admin');
    flush();
    sent.length = 0;
    find(panel(), byAttr('data-tab', 'announce')).click();
    find(panel(), byAttr('data-tab', 'players')).click();
    find(panel(), byAttr('data-tab', 'announce')).click();
    flush();
    expect(sent).toEqual([{ cmd: 'announce_history' }]);
    emit('gm_announcements', {
      entries: [{ at: 5, by: 'gm:Ája', text: '<b>Restart</b> v 18:00' }, { at: 'x' }],
    });
    const announced = find(panel(), byTestId('admin-announce-history-table'));
    expect(findAll(announced, byTag('tr'))).toHaveLength(2); // head + one valid entry
    expect(text(announced)).toContain('<b>Restart</b> v 18:00');
    // A sent announcement refreshes the list.
    find(panel(), byTestId('admin-announce-text')).value = 'Restart v 18:00';
    buttonByText(panel(), 'ui.admin.announce_send').click();
    flush();
    sent.length = 0;
    emit('gm_result', { cmd: 'announce', ok: true });
    flush();
    expect(sent).toEqual([{ cmd: 'announce_history' }]);

    sent.length = 0;
    find(panel(), byAttr('data-tab', 'maintenance')).click();
    flush();
    expect(sent).toEqual([{ cmd: 'maintenance_history' }]);
    emit('gm_maintenance_history', {
      entries: [
        {
          announcedAt: 10,
          shutdownAt: 2_000_000,
          reason: 'fix',
          announcedBy: 'cli:ops',
          cancelledAt: null,
          cancelledBy: null,
          completedAt: null,
        },
      ],
    });
    const history = find(panel(), byTestId('admin-maintenance-history-table'));
    expect(text(history)).toContain('ui.admin.history.maintenance_scheduled');
    expect(text(history)).toContain('ui.admin.reason_fix');
    // Presets fill the minutes field.
    const presets = find(panel(), byTestId('admin-maintenance-presets'));
    buttonByText(presets, 'ui.admin.duration.minutes{"count":30}').click();
    expect(find(panel(), byTestId('admin-maintenance-minutes')).value).toBe('30');
  });

  it('the lookup card of a higher role explains why there are no actions', () => {
    const { emit, panel } = setup();
    find(panel(), byTestId('admin-lookup-name')).value = 'Ardena';
    buttonByText(panel(), 'ui.admin.lookup.search').click();
    emit('gm_player', {
      name: 'Ardena',
      level: 9,
      classId: 'class.warden',
      accountRef: 'aa11bb22',
      role: 'admin',
      online: true,
      own: false,
      bannedUntil: null,
      mutedUntil: null,
      sanctions: [],
    });
    const card = find(panel(), byTestId('admin-lookup'));
    expect(text(find(card, byTestId('admin-lookup-why')))).toBe('ui.admin.lookup.protected_note');
    expect(findAll(card, byAttr('data-action', 'ban'))).toHaveLength(0);
  });
});

describe('round 3 polish (M4.12 §17)', () => {
  it('after „Označit jako přečtené“ the next new report opens', () => {
    const { emit, panel, sent, flush } = setup();
    flush();
    emit('gm_bug_reports', {
      status: 'new',
      before: null,
      reports: [summary(1), summary(2), summary(3)],
      hasMore: false,
      counts,
    });
    find(panel(), byAttr('data-report', id(1))).click();
    emit('gm_bug_report', { report: detailOf(1), counts });
    flush();
    sent.length = 0;
    find(find(panel(), byTestId('admin-bug-detail')), byAttr('data-mark', 'seen')).click();
    flush();
    emit('gm_bug_report', { report: detailOf(1, 'seen'), counts: { ...counts, new: 2 } });
    flush();
    expect(sent).toEqual([
      { cmd: 'bug_report_mark', id: id(1), status: 'seen' },
      { cmd: 'bug_report_show', id: id(2) },
    ]);
    // The list meta says „zachycené chyby“, not a bug count.
    expect(text(find(panel(), byClass('admin__bug-meta')))).toContain(
      'ui.admin.bugs.captured_errors{"count":1}',
    );
  });

  it('a new room has no maintenance until it says so: it can be announced after a restart', () => {
    const { menu, panel } = setup('admin');
    const form = find(panel(), byTestId('admin-maintenance-form'));
    const [announce, cancel] = buttons(find(form, byClass('admin-form__actions')));
    menu.notice({ kind: 'restarting', i18nKey: 'notice.maintenance.restarting' });
    expect(announce?.disabled).toBe(true);
    menu.setRoom(null);
    menu.setRoom({ onMessage: () => undefined });
    menu.setRole('admin');
    expect(announce?.disabled).toBe(false);
    expect(cancel?.disabled).toBe(true);
  });

  it('state-aware buttons: announcing maintenance again needs the open window cancelled', () => {
    const { menu, panel } = setup('admin');
    const form = find(panel(), byTestId('admin-maintenance-form'));
    const [announce, cancel] = buttons(find(form, byClass('admin-form__actions')));
    expect(announce?.disabled).toBe(false);
    expect(cancel?.disabled).toBe(true);
    menu.notice({
      kind: 'scheduled',
      i18nKey: 'notice.maintenance.scheduled',
      shutdownAt: Date.now() + 600_000,
      remainingMs: 600_000,
    });
    expect(announce?.disabled).toBe(true);
    expect(announce?.getAttribute('title')).toBe('ui.admin.state_hints.maintenance_open');
    expect(cancel?.disabled).toBe(false);
    expect(text(find(form.parent as FakeElement, byClass('admin__state')))).toBe(
      `ui.admin.state_hints.maintenance_scheduled{"at":${Date.now() + 600_000}}`,
    );
    // No manual XP factor: „Vypnout ruční násobek“ is off.
    expect(find(panel(), byTestId('admin-xp-off')).disabled).toBe(true);
  });
});

describe('round 4 fixes (M4.12 §18)', () => {
  const active = () =>
    (globalThis as unknown as { document: { activeElement: FakeElement | null } }).document
      .activeElement;
  const page = (reports: ReturnType<typeof summary>[]) => ({
    status: 'new',
    before: null,
    reports,
    hasMore: false,
    counts,
  });

  it('↑/↓ keep moving through the inbox although every answer rebuilds the rows', () => {
    const { emit, panel, sent, flush } = setup();
    flush();
    emit('gm_bug_reports', page([summary(1), summary(2), summary(3)]));
    const list = () => find(panel(), byTestId('admin-bug-list'));
    find(list(), byAttr('data-report', id(1))).click();
    emit('gm_bug_report', { report: detailOf(1), counts });
    find(list(), byAttr('data-report', id(1))).focus();
    list().dispatch('keydown', { key: 'ArrowDown' });
    expect(active()?.getAttribute('data-report')).toBe(id(2));
    // The show answer rebuilds the list: the focus stays on the (new) row of report 2.
    emit('gm_bug_report', { report: detailOf(2), counts });
    expect(active()?.getAttribute('data-report')).toBe(id(2));
    expect(list().contains(active())).toBe(true);
    list().dispatch('keydown', { key: 'ArrowDown' });
    emit('gm_bug_report', { report: detailOf(3), counts });
    expect(active()?.getAttribute('data-report')).toBe(id(3));
    flush();
    expect(sent.filter((entry) => entry.cmd === 'bug_report_show')).toEqual([
      { cmd: 'bug_report_show', id: id(1) },
      { cmd: 'bug_report_show', id: id(2) },
      { cmd: 'bug_report_show', id: id(3) },
    ]);
  });

  it('after a mark the next new report keeps the focus through its show answer', () => {
    const { emit, panel, flush } = setup();
    flush();
    emit('gm_bug_reports', page([summary(1), summary(2)]));
    find(panel(), byAttr('data-report', id(1))).click();
    emit('gm_bug_report', { report: detailOf(1), counts });
    const detail = find(panel(), byTestId('admin-bug-detail'));
    const seen = find(detail, byAttr('data-mark', 'seen'));
    seen.focus();
    seen.click();
    flush();
    emit('gm_bug_report', { report: detailOf(1, 'seen'), counts: { ...counts, new: 2 } });
    expect(active()?.getAttribute('data-report')).toBe(id(2));
    emit('gm_bug_report', { report: detailOf(2), counts: { ...counts, new: 2 } });
    expect(active()?.getAttribute('data-report')).toBe(id(2));
    expect(find(panel(), byTestId('admin-bug-list')).contains(active())).toBe(true);
  });

  it('a refreshed players table keeps the focused action; a row that left hands it to „Obnovit“', () => {
    const { emit, panel } = setup();
    emit('gm_who', who([{ name: 'Kvido' }, { name: 'Ludmila' }]));
    const row = (name: string) => find(panel(), byAttr('data-name', name));
    find(row('Ludmila'), byAttr('data-action', 'sanctions')).focus();
    emit('gm_who', who([{ name: 'Kvido' }, { name: 'Ludmila', mutedUntil: 2_000_000 }]));
    const focused = active();
    expect(focused?.getAttribute('data-action')).toBe('sanctions');
    expect(row('Ludmila').contains(focused)).toBe(true);
    // Ludmila was banned (disconnected): her row is gone.
    emit('gm_who', who([{ name: 'Kvido' }]));
    expect(active()?.textContent).toBe('ui.admin.players_refresh');
  });

  it('a render never takes the focus from outside the rebuilt list', () => {
    const { emit, panel } = setup();
    const tab = find(panel(), byAttr('data-tab', 'bugs'));
    tab.focus();
    emit('gm_who', who([{ name: 'Kvido' }]));
    emit('gm_bug_reports', page([summary(1)]));
    expect(active()).toBe(tab);
  });

  it('a new room while the panel is open asks its data again (players, inbox, tab history)', () => {
    const { menu, panel, sent, flush } = setup('admin');
    find(panel(), byAttr('data-tab', 'announce')).click();
    flush();
    sent.length = 0;
    menu.setRoom({ onMessage: () => () => undefined });
    flush();
    expect(sent).toEqual([
      { cmd: 'who' },
      { cmd: 'bug_reports_list', status: 'new', limit: 25 },
      { cmd: 'guests' },
      { cmd: 'announce_history' },
    ]);
    // Read-only history shows „Načítám…“ (never „Odesílám…“) until its answer.
    const history = find(panel(), byTestId('admin-announce-history'));
    expect(text(history)).toContain('ui.loading');
    expect(text(history)).not.toContain('ui.admin.pending');
  });

  it('tabs and panels are linked both ways; Home/End jump to the first/last tab', () => {
    const { panel } = setup();
    const tabs = findAll(panel(), byAttr('role', 'tab'));
    expect(tabs).toHaveLength(8);
    for (const tab of tabs) {
      const controls = tab.getAttribute('aria-controls') ?? '';
      const target = find(panel(), byAttr('id', controls));
      expect(target.getAttribute('role')).toBe('tabpanel');
      expect(target.getAttribute('aria-labelledby')).toBe(tab.id);
      expect(target.getAttribute('data-panel')).toBe(tab.getAttribute('data-tab'));
    }
    expect(tabAfterKey('announce', 'Home')).toBe('players');
    expect(tabAfterKey('announce', 'End')).toBe('maintenance');
    expect(tabAfterKey('players', 'ArrowLeft')).toBe('maintenance');
    expect(tabAfterKey('maintenance', 'ArrowRight')).toBe('players');
    expect(tabAfterKey('players', 'a')).toBeNull();
    find(panel(), byAttr('data-tab', 'bugs')).dispatch('keydown', { key: 'End' });
    expect(active()?.getAttribute('data-tab')).toBe('maintenance');
    expect(find(panel(), byAttr('data-tab', 'maintenance')).getAttribute('aria-selected')).toBe(
      'true',
    );
  });
});

describe('item picker of „Dát předmět…“ (M4.13)', () => {
  const openGive = (panel: () => FakeElement, top: () => FakeElement) => {
    find(find(panel(), byAttr('data-name', 'Kvido')), byAttr('data-action', 'give')).click();
    const dialog = top();
    return {
      search: find(dialog, byTestId('admin-give-search')),
      qty: find(dialog, byTestId('admin-give-qty')),
      confirm: find(dialog, byAttr('data-confirm', '')),
      showAll: find(dialog, byTestId('admin-give-show-all')),
      list: find(dialog, byTestId('admin-give-item')),
      items: () =>
        findAll(find(dialog, byTestId('admin-give-item')), byAttr('role', 'option')).map((row) =>
          row.getAttribute('data-item'),
        ),
      selected: () =>
        findAll(dialog, byAttr('aria-selected', 'true')).map((row) =>
          row.getAttribute('data-item'),
        ),
      chip: (category: string) => find(dialog, byAttr('data-category', category)),
      chipBar: find(dialog, byAttr('role', 'radiogroup')),
    };
  };
  const ready = () => {
    const context = setup();
    context.emit('gm_who', who([{ name: 'Kvido' }]));
    context.flush();
    context.sent.length = 0;
    return context;
  };
  const type = (node: FakeElement, value: string) => {
    node.value = value;
    node.dispatch('input');
  };

  it('lists the catalogue with icon and rarity; ↑/↓ and Enter give the item', () => {
    const { panel, top, sent, flush } = ready();
    const give = openGive(panel, top);
    expect(give.list.tagName).toBe('UL');
    expect(give.list.getAttribute('role')).toBe('listbox');
    expect(give.items()).toEqual([
      'item.test_club',
      'item.test_cap',
      'item.test_draught',
      'currency.gold',
    ]);
    expect(give.selected()).toEqual(['item.test_club']);
    const first = give.list.children[0] as FakeElement;
    expect(text(find(first, byClass('admin-pick__rarity')))).toBe('ui.inventory.rarity.uncommon');
    expect(text(find(first, byClass('admin-pick__classes')))).toBe('class.warden.name');
    expect(text(find(first, byClass('admin-pick__level')))).toBe(
      'ui.admin.picker.req_level{"level":2}',
    );
    // Level 1 and „every class“ stay empty.
    const cap = give.list.children[1] as FakeElement;
    expect(text(find(cap, byClass('admin-pick__level')))).toBe('');
    expect(text(find(cap, byClass('admin-pick__classes')))).toBe('');
    give.search.dispatch('keydown', { key: 'ArrowDown' });
    give.search.dispatch('keydown', { key: 'ArrowDown' });
    expect(give.selected()).toEqual(['item.test_draught']);
    expect(give.search.getAttribute('aria-activedescendant')).toBe(
      (give.list.children[2] as FakeElement).id,
    );
    type(give.qty, '5');
    give.search.dispatch('keydown', { key: 'Enter' });
    flush();
    expect(sent).toEqual([{ cmd: 'give', target: 'Kvido', itemId: 'item.test_draught', qty: 5 }]);
  });

  it('a press on a row leaves the focus in the search, so Enter and the arrows go on (M4.13)', () => {
    const { panel, top, sent, flush } = ready();
    const give = openGive(panel, top);
    const preventDefault = vi.fn();
    give.list.dispatch('mousedown', { preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    (give.list.children[1] as FakeElement).click();
    expect(give.selected()).toEqual(['item.test_cap']);
    give.search.dispatch('keydown', { key: 'Enter' });
    flush();
    expect(sent).toEqual([{ cmd: 'give', target: 'Kvido', itemId: 'item.test_cap', qty: 1 }]);
  });

  it('equipment goes one piece at a time: the quantity is fixed to 1', () => {
    const { panel, top, sent, flush } = ready();
    const give = openGive(panel, top);
    expect(give.qty.value).toBe('1');
    expect(give.qty.disabled).toBe(true);
    // A forced value cannot be sent either.
    type(give.qty, '5');
    expect(give.confirm.disabled).toBe(true);
    give.search.dispatch('keydown', { key: 'Enter' });
    flush();
    expect(sent).toEqual([]);
    give.search.dispatch('keydown', { key: 'End' });
    expect(give.selected()).toEqual(['currency.gold']);
    expect(give.qty.disabled).toBe(false);
    expect(give.confirm.disabled).toBe(false);
  });

  it('chips filter by category (arrow keys move), count the matches and are a radio group', () => {
    const { panel, top } = ready();
    const give = openGive(panel, top);
    expect(give.chip('all').getAttribute('aria-checked')).toBe('true');
    expect(give.chip('all').getAttribute('tabindex')).toBe('0');
    expect(give.chip('head').getAttribute('tabindex')).toBe('-1');
    give.chipBar.dispatch('keydown', { key: 'ArrowRight' });
    expect(give.chip('weapon').getAttribute('aria-checked')).toBe('true');
    expect(give.items()).toEqual(['item.test_club']);
    give.chipBar.dispatch('keydown', { key: 'End' });
    expect(give.items()).toEqual(['currency.gold']);
    give.chip('head').click();
    expect(give.items()).toEqual(['item.test_cap']);
    expect(give.chip('head').getAttribute('aria-label')).toBe(
      'ui.admin.picker.head, ui.admin.picker.count{"count":1}',
    );
    expect(findAll(give.chipBar, byAttr('data-category', 'feet'))).toHaveLength(0);
  });

  it('nothing in the category but elsewhere: offers the search in all of them', () => {
    const { panel, top } = ready();
    const give = openGive(panel, top);
    give.chip('head').click();
    type(give.search, 'draught');
    expect(give.items()).toEqual([]);
    expect(give.confirm.disabled).toBe(true);
    expect(give.showAll.isHiddenDeep).toBe(false);
    give.showAll.click();
    expect(give.items()).toEqual(['item.test_draught']);
    expect(give.confirm.disabled).toBe(false);
    type(give.search, 'xyz');
    expect(give.showAll.hidden).toBe(true);
    expect(give.selected()).toEqual([]);
  });

  it('remembers the category and the search while the panel stays open', () => {
    const { panel, top, overlays } = ready();
    const first = openGive(panel, top);
    first.chip('consumable').click();
    type(first.search, 'dra');
    const opened = overlays.at(-1);
    if (opened) opened.closed = true;
    const second = openGive(panel, top);
    expect(second.search.value).toBe('dra');
    expect(second.chip('consumable').getAttribute('aria-checked')).toBe('true');
    expect(second.items()).toEqual(['item.test_draught']);
  });
});

describe('the switches of the super mode in the HUD', () => {
  const on = { speed: true, health: false, oneHit: false, speedFactor: 3 };
  const off = { speed: false, health: false, oneHit: false, speedFactor: 1 };
  function hud(role: 'player' | 'gm' | 'admin', extra: Partial<AdminMenuOptions> = {}) {
    const s = setup(role === 'admin' ? 'admin' : 'gm', extra);
    // What the opened panel asked for is another matter.
    s.menu.close();
    s.flush();
    s.sent.length = 0;
    s.menu.setRole(role);
    const group = s.menu.superSwitches as unknown as FakeElement;
    const button = (name: string) => find(group, byTestId(`hud-super-${name}`));
    const pressed = () =>
      ['speed', 'health', 'one_hit'].filter(
        (name) => button(name).getAttribute('aria-pressed') === 'true',
      );
    return { ...s, group, button, pressed };
  }

  it('are always there for staff, also with everything off, and never for a player', () => {
    const player = hud('player');
    expect(player.group.hidden).toBe(true);
    player.button('speed').click();
    vi.advanceTimersByTime(2000);
    expect(player.sent).toEqual([]);
    for (const role of ['gm', 'admin'] as const) {
      const staff = hud(role);
      expect(staff.group.hidden).toBe(false);
      expect(staff.pressed()).toEqual([]);
      staff.menu.setRole('player');
      expect(staff.group.hidden).toBe(true);
    }
  });

  it('one tap asks for that ability, what is on says only the server', () => {
    const s = hud('gm');
    s.button('speed').click();
    expect(s.sent).toEqual([{ cmd: 'super_mode', speed: true }]);
    expect(s.pressed()).toEqual([]);
    // The same one waits for its answer, another one does not.
    s.button('speed').click();
    s.button('one_hit').click();
    expect(s.button('speed').getAttribute('aria-disabled')).toBe('true');
    expect(s.button('health').getAttribute('aria-disabled')).toBe('false');
    vi.advanceTimersByTime(1000);
    expect(s.sent).toEqual([
      { cmd: 'super_mode', speed: true },
      { cmd: 'super_mode', oneHit: true },
    ]);
    s.menu.setSuper(on);
    s.emit('gm_result', { cmd: 'super_mode', ok: true, i18nKey: 'x' });
    expect(s.pressed()).toEqual(['speed']);
    vi.advanceTimersByTime(1000);
    s.button('speed').click();
    expect(s.sent.at(-1)).toEqual({ cmd: 'super_mode', speed: false });
  });

  it('go together with the tab, whoever of them was pressed', () => {
    const s = hud('admin');
    s.menu.open('super');
    const tab = () => find(s.top(), byTestId('admin-super-health'));
    s.menu.setSuper({ ...off, health: true });
    expect(s.pressed()).toEqual(['health']);
    expect(tab().getAttribute('aria-checked')).toBe('true');
    s.menu.setSuper(off);
    expect(s.pressed()).toEqual([]);
    expect(tab().getAttribute('aria-checked')).toBe('false');
  });

  it('a refusal is said also with the panel closed', () => {
    const announce = vi.fn();
    const s = hud('gm', { announce });
    s.button('health').click();
    expect(s.sent).toHaveLength(1);
    const i18nKey = 'ui.gm.result.super_unavailable';
    s.emit('gm_result', { cmd: 'super_mode', ok: false, reason: 'super_unavailable', i18nKey });
    expect(announce).toHaveBeenCalledWith(i18nKey, {}, false);
    expect(s.pressed()).toEqual([]);
  });
});

describe('Super režim (M4.15)', () => {
  const on = { speed: true, health: false, oneHit: false, speedFactor: 3 };
  const off = { speed: false, health: false, oneHit: false, speedFactor: 1 };
  const isOn = (node: FakeElement) => node.getAttribute('aria-checked') === 'true';
  const locked = (node: FakeElement) => node.getAttribute('aria-disabled') === 'true';

  function ready() {
    const ctx = setup();
    ctx.flush();
    ctx.sent.length = 0;
    const speed = () => find(ctx.panel(), byTestId('admin-super-speed'));
    const answer = (ok = true) =>
      ctx.emit('gm_result', {
        cmd: 'super_mode',
        ok,
        i18nKey: 'x',
        ...(ok ? { params: { speed: 'on', health: 'off', oneHit: 'off' } } : { reason: 'error' }),
      });
    return { ...ctx, speed, answer };
  }

  it('shows the server state, never its own guess, and is locked until the answer', () => {
    const { menu, sent, speed, answer, flush } = ready();
    expect(isOn(speed())).toBe(false);
    speed().click();
    speed().click();
    vi.advanceTimersByTime(600);
    expect(sent).toEqual([{ cmd: 'super_mode', speed: true }]);
    expect(isOn(speed())).toBe(false);
    expect(locked(speed())).toBe(true);
    menu.setSuper(on);
    expect(isOn(speed())).toBe(true);
    answer();
    expect(locked(speed())).toBe(false);
    speed().click();
    flush();
    expect(sent.at(-1)).toEqual({ cmd: 'super_mode', speed: false });
  });

  it('unlocks after a refusal and when no answer ever comes', () => {
    const { speed, answer } = ready();
    speed().click();
    vi.advanceTimersByTime(600);
    answer(false);
    expect(locked(speed())).toBe(false);
    speed().click();
    vi.advanceTimersByTime(600);
    expect(locked(speed())).toBe(true);
    vi.advanceTimersByTime(12_000);
    expect(locked(speed())).toBe(false);
  });

  it('„Vypnout vše“ works only while something is on', () => {
    const { menu, sent, panel, flush } = ready();
    const allOff = find(panel(), byTestId('admin-super-off'));
    expect(allOff.disabled).toBe(true);
    menu.setSuper(on);
    expect(allOff.disabled).toBe(false);
    allOff.click();
    flush();
    expect(sent).toEqual([{ cmd: 'super_mode', speed: false, health: false, oneHit: false }]);
    menu.setSuper(off);
    expect(allOff.disabled).toBe(true);
  });

  it('opens on the tab, also when the panel is open already', () => {
    const { menu, overlays, panel } = setup();
    menu.open('super');
    const tab = () => find(panel(), byAttr('data-tab', 'super'));
    expect(tab().getAttribute('aria-selected')).toBe('true');
    menu.close();
    menu.open('super');
    const second = overlays.at(-1)?.options.content as unknown as FakeElement;
    expect(find(second, byAttr('data-panel', 'super')).hidden).toBe(false);
    expect(find(second, byAttr('data-tab', 'super')).hasAttribute('data-autofocus')).toBe(true);
  });
});

describe('Boti (M4.19)', () => {
  const life = {
    on: true,
    count: 15,
    hours: { from: 8, to: 23 },
    regions: [],
    remainingMs: null,
    awake: true,
  };
  const ok = (cmd: string) => ({ cmd, ok: true, i18nKey: 'x' });
  function bots(role: 'gm' | 'admin' = 'admin', extra: Partial<AdminMenuOptions> = {}) {
    const s = setup(role, extra);
    s.menu.open('bots');
    s.flush();
    const node = (testId: string) => find(s.panel(), byTestId(testId));
    const of = (prefix: string) => s.sent.filter(({ cmd }) => cmd.startsWith(prefix));
    return { ...s, node, of, click: (testId: string) => node(testId).click() };
  }
  const start = (s: ReturnType<typeof bots>) => {
    node15(s).selectedIndex = 2; // 15 minutes (the fake select has no value setter)
    s.click('admin-bots-load-start');
  };
  const node15 = (s: ReturnType<typeof bots>) => s.node('admin-bots-load-minutes');

  it('watches only while the tab is on screen and asks the reports once', () => {
    const s = bots();
    expect(s.of('bots_')).toEqual([{ cmd: 'bots_watch', on: true }]);
    s.emit('gm_bots', gmBots());
    s.emit('gm_bots', gmBots());
    s.flush();
    expect(s.of('bots_reports')).toHaveLength(1);
    s.menu.open('players');
    s.flush();
    expect(s.sent.at(-1)).toEqual({ cmd: 'bots_watch', on: false });
    // There and back before the queue moved: one question, the last one counts.
    s.menu.open('bots');
    s.menu.open('events');
    s.menu.open('bots');
    s.flush();
    expect(s.sent.at(-1)).toEqual({ cmd: 'bots_watch', on: true });
    s.menu.close();
    s.flush();
    expect(s.sent.at(-1)).toEqual({ cmd: 'bots_watch', on: false });
  });

  it('a server without the token says how to switch the feature on', () => {
    const s = bots();
    s.emit('gm_bots', gmBots({ enabled: false }));
    s.flush();
    expect(s.node('admin-bots-disabled').isHiddenDeep).toBe(false);
    expect(s.node('admin-bots-load').isHiddenDeep).toBe(true);
    expect(s.of('bots_reports')).toEqual([]);
  });

  it('a gm sees everything and changes nothing', () => {
    const s = bots('gm');
    s.emit('gm_bots', gmBots({ life, wanted: 14, online: 14, people: 1, load: RUNNING }));
    expect(text(s.node('admin-bots-now'))).toBe('ui.admin.bots.now{"people":1,"bots":14}');
    for (const id of [
      ...['life-save', 'life-stop', 'load-start', 'load-stop', 'stop-all', 'reset'],
      ...['count', 'less', 'more', 'most-30'],
    ]) {
      expect(s.node(`admin-bots-${id}`).disabled, id).toBe(true);
    }
  });

  it('the number of characters: typed, one more, or one tap', () => {
    const s = bots();
    s.emit('gm_bots', gmBots({ life }));
    const count = s.node('admin-bots-count');
    s.click('admin-bots-more');
    expect(count.value).toBe('16');
    s.click('admin-bots-most-30');
    expect(count.value).toBe('30');
    expect(s.node('admin-bots-most-30').getAttribute('aria-pressed')).toBe('true');
    s.click('admin-bots-less');
    expect(count.value).toBe('29');
    expect(s.node('admin-bots-most-30').getAttribute('aria-pressed')).toBe('false');
    s.click('admin-bots-life-save');
    s.flush();
    expect(s.sent.at(-1)).toMatchObject({ cmd: 'bots_life', on: true, count: 29 });
  });

  it('„Začít znovu“ asks first, and only the yes is sent', () => {
    const s = bots();
    s.emit('gm_bots', gmBots({ life, wanted: 14, online: 14 }));
    s.click('admin-bots-reset');
    s.flush();
    expect(s.of('bots_reset')).toEqual([]);
    expect(s.top().textContent).toContain('ui.admin.bots.reset_text');
    find(s.top(), (node) => node.hasAttribute('data-confirm')).click();
    s.flush();
    expect(s.of('bots_reset')).toEqual([{ cmd: 'bots_reset' }]);
    // Not twice, and not while they are starting again.
    expect(s.node('admin-bots-reset').disabled).toBe(true);
    s.emit('gm_bots', gmBots({ life, resetting: true }));
    s.emit('gm_result', ok('bots_reset'));
    expect(s.node('admin-bots-reset').disabled).toBe(true);
    expect(s.node('admin-bots-story').textContent).toBe(
      'ui.admin.bots.story_resetting{"back":"soon"}',
    );
    s.emit('gm_bots', gmBots({ life }));
    expect(s.node('admin-bots-reset').disabled).toBe(false);
    s.emit('gm_bots', gmBots({ life, load: RUNNING }));
    expect(s.node('admin-bots-reset').disabled).toBe(true);
  });

  it('keeps what the admin typed until it is sent, then follows the server', () => {
    const s = bots();
    s.emit('gm_bots', gmBots({ life }));
    const count = s.node('admin-bots-count');
    expect(count.value).toBe('15');
    expect(s.node('admin-bots-life-save').disabled).toBe(true);
    count.value = '30';
    count.dispatch('input');
    s.emit('gm_bots', gmBots({ life, online: 9 }));
    expect(count.value).toBe('30');
    s.click('admin-bots-life-save');
    expect(s.node('admin-bots-life-save').disabled).toBe(true);
    s.flush();
    expect(s.sent.at(-1)).toMatchObject({ cmd: 'bots_life', on: true, count: 30, minutes: null });
    s.emit('gm_result', ok('bots_life'));
    s.emit('gm_bots', gmBots({ life: { ...life, count: 30 } }));
    s.emit('gm_bots', gmBots({ life: { ...life, count: 7 } })); // another admin
    expect(count.value).toBe('7');
  });

  it('asks before a test that others would feel, not when alone', () => {
    let players = 1;
    const s = bots('admin', { players: () => players });
    s.emit('gm_bots', gmBots());
    start(s);
    s.flush();
    expect(s.of('bots_load')).toEqual([{ cmd: 'bots_load_start', count: 50, minutes: 15 }]);
    s.emit('gm_result', ok('bots_load_start'));
    players = 3;
    start(s);
    expect(s.top().textContent).toContain('load_players_warning{"count":2}');
    find(s.top(), (node) => node.hasAttribute('data-confirm')).click();
    s.flush();
    expect(s.of('bots_load')).toHaveLength(2);
  });

  it('needs the service for a test, not for the wish', () => {
    const s = bots();
    s.emit(
      'gm_bots',
      gmBots({ service: { state: 'silent', lastContactMs: 60_000, version: '1' } }),
    );
    expect(s.node('admin-bots-load-start').disabled).toBe(true);
    expect(s.node('admin-bots-life-save').disabled).toBe(false);
  });

  it('„Zastavit test“ goes before everything that waits', () => {
    const s = setup('admin');
    s.menu.open('bots');
    s.emit('gm_bots', gmBots({ load: RUNNING }));
    find(s.panel(), byTestId('admin-bots-load-stop')).click();
    vi.advanceTimersByTime(600);
    expect(s.sent[1]).toEqual({ cmd: 'bots_stop', what: 'load' });
  });

  it('a test is watched to its end and says how it ended, also with the panel closed', () => {
    const announce = vi.fn();
    const s = bots('admin', { announce });
    s.emit('gm_bots_reports', { reports: [gmReport('old')] });
    s.emit('gm_bots', gmBots({ load: RUNNING }));
    s.menu.close();
    s.flush();
    expect(s.sent.at(-1)).not.toEqual({ cmd: 'bots_watch', on: false });
    s.emit('gm_bots', gmBots());
    s.emit('gm_bots_reports', {
      reports: [gmReport('new', { outcome: 'guard' }), gmReport('old')],
    });
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(
      'ui.admin.bots.load_ended',
      { outcome: 'ui.admin.bots.outcome{"outcome":"guard"}' },
      false,
    );
    s.flush();
    expect(s.sent.at(-1)).toEqual({ cmd: 'bots_watch', on: false });
  });

  it('the test is folded, shows only the last result and opens when one starts', () => {
    const announce = vi.fn();
    const s = bots('admin', { announce });
    const card = () => s.node('admin-bots-load');
    s.emit('gm_bots', gmBots());
    s.emit('gm_bots_reports', { reports: [] });
    expect(card().hasAttribute('open')).toBe(false);
    expect(s.node('admin-bots-load-note').textContent).toBe('ui.admin.bots.reports_empty');
    s.emit('gm_bots_reports', { reports: [gmReport('old'), gmReport('older')] });
    const shown = () => findAll(s.panel(), byTestId('admin-bots-report'));
    expect(shown()).toHaveLength(1);
    expect(shown()[0]?.textContent).toContain('ui.admin.bots.verdict_near');
    s.emit('gm_bots', gmBots({ load: RUNNING }));
    expect(card().hasAttribute('open')).toBe(true);
    expect(s.node('admin-bots-reports').hidden).toBe(true);
    expect(s.node('admin-bots-load-note').textContent).toContain('ui.admin.bots.load_running');
    s.emit('gm_bots', gmBots());
    s.emit('gm_bots_reports', {
      reports: [gmReport('new', { outcome: 'guard' }), gmReport('old')],
    });
    expect(shown()).toHaveLength(1);
    expect(shown()[0]?.textContent).toContain('ui.admin.bots.verdict_over');
    // The chat keeps the line although the panel is open.
    expect(announce).toHaveBeenCalledWith('ui.admin.bots.load_ended', expect.anything(), true);
  });

  it('a filling world says so, and a service that is away as well', () => {
    const s = bots();
    s.emit(
      'gm_bots',
      gmBots({ life, wanted: 15, online: 3, moving: { to: 'in', etaMs: 270_000 } }),
    );
    const line = s.node('admin-bots-story');
    expect(line.textContent).toBe('ui.admin.bots.story_in{"minutes":5}');
    expect(s.node('admin-bots-alarm').hidden).toBe(true);
    s.emit('gm_bots', gmBots({ life, wanted: 15, online: 15 }));
    expect(line.textContent).toBe('ui.admin.bots.story_full');
    const service = { state: 'silent' as const, lastContactMs: 60_000, version: '1' };
    s.emit('gm_bots', gmBots({ life, service }));
    expect(s.node('admin-bots-alarm').hidden).toBe(false);
  });

  it('stops watching when the report of the test never comes', () => {
    const s = bots();
    s.emit('gm_bots', gmBots({ load: RUNNING }));
    s.menu.close();
    for (let i = 0; i < 6; i += 1) s.emit('gm_bots', gmBots());
    s.flush();
    expect(s.sent.at(-1)).toEqual({ cmd: 'bots_watch', on: false });
  });

  it('bots stand last among the players, counted apart, without sanctions and gifts', () => {
    const { panel, emit } = setup('admin');
    const list = who([{ name: 'Adam' }, { name: 'Zora' }]);
    const [bot, player] = list.players;
    emit('gm_who', { ...list, total: 1, bots: 1, players: [{ ...bot, bot: true }, player] });
    const rows = findAll(
      panel(),
      (node) => node.tagName === 'TR' && node.hasAttribute('data-name'),
    );
    expect(rows.map((row) => row.getAttribute('data-name'))).toEqual(['Zora', 'Adam']);
    const enabled = (row?: FakeElement) =>
      row &&
      findAll(row, byTag('button'))
        .filter((node) => !node.disabled)
        .map((node) => node.getAttribute('data-action'));
    expect(enabled(rows[0])).toEqual(['sanctions', 'teleport_to', 'summon', 'give']);
    expect(enabled(rows[1])).toEqual(['teleport_to', 'summon']);
    expect(panel().textContent).toContain('ui.admin.bots_count{"count":1}');
  });
});
