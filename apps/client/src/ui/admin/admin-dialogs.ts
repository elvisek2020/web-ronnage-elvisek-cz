/**
 * M4.10 / M4.12 (docs/milestones/M4.12.md §7.3 and „Round 1“–„Round 3“): the dialogs of the admin
 * menu „Správa hry“ – overlays above the panel with the same button and form system. The „Sankce…“
 * chooser of a players row (unmute first when muted, mute, kick, ban, with what each does), mute
 * (preset chips from `AdminCatalog.mutePresetsMinutes`, the first preselected, „Vlastní“), ban
 * (chips from `banPresetsDays` + „Natrvalo“ + „Vlastní“, nothing preselected, REQUIRED reason, a
 * summary „bude mít zákaz hry do …“, „Natrvalo“ needs an acknowledgement), unban, kick and give
 * item. Validation is pure in `admin/admin-sanctions.ts`.
 *
 * Round 2: the way out of every dialog is „Zpět“ (never „Zrušit“, so it cannot be read as „Zrušit
 * zákaz“ / „Zrušit umlčení“); the mute dialog has the same live summary line as the ban dialog.
 *
 * Round 3: every sanction dialog starts with the target strip (name, role, in the game or not, the
 * ban and mute in force, from the row or the lookup card); the confirm stays disabled until the
 * dialog is complete and a line next to the buttons says what is missing (no error after a click);
 * severity is graded – mute and kick are `caution` (amber), only a ban is the filled red confirm,
 * lifting a sanction and giving an item stay gold. M4.13: the item picker of „Dát předmět…“ is its
 * own component (`item-picker.ts`).
 */
import type { AdminCatalog, ItemCatalog } from '@ronnage/content-schema';
import {
  ADMIN_TOOLS_LIMITS,
  CHAT_LIMITS,
  type AccountRole,
  type GmCommandPayload,
} from '@ronnage/protocol';
import type { AdminText } from '../../admin/admin-model';
import {
  banDaysLabel,
  banDialogResult,
  banMissing,
  banPresetsOf,
  banSummary,
  durationLabel,
  initialMuteChoice,
  isBannedAt,
  isMutedUntilAt,
  kickMissing,
  lookupBanText,
  lookupMuteText,
  muteDialogResult,
  muteMissing,
  mutePresetsOf,
  muteSummary,
  optionalReason,
  type BanChoice,
  type MuteChoice,
} from '../../admin/admin-sanctions';
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import type { OverlayHandle, OverlayHost } from '../overlay';
import {
  adminButton,
  adminCheck,
  adminInput,
  chipGroup,
  formField,
  labelFor,
  muted,
  tx,
  type ButtonVariant,
} from './admin-dom';
import { createItemPicker, type PickerMemory } from './item-picker';

/** What the dialogs need from the panel. */
export interface DialogContext {
  t: Translate;
  options: {
    overlays: OverlayHost;
    catalog: AdminCatalog | null;
    items: ItemCatalog | null;
    quickMuteMinutes: number | null;
  };
  /** Queues one `gm_command` of the panel. */
  command: (payload: GmCommandPayload) => void;
  /** Epoch ms (the ban summary „do <datum>“). */
  now: () => number;
  /** M4.13: category and search of the item picker, kept while the panel stays open. */
  picker: PickerMemory;
}

/**
 * Round 3: who a sanction dialog is about. `undefined` fields are not known where the dialog was
 * opened (a players row knows no ban: a banned account is never online).
 */
export interface DialogTarget {
  name: string;
  role?: AccountRole;
  online?: boolean;
  /** `null` = not muted, `0` = without end, else the end (epoch ms). */
  mutedUntil?: number | null;
  bannedUntil?: number | null;
  /** Account reference of the lookup card: the sanction applies to exactly this account. */
  account?: string;
  /** Another account has or had a character of this name (M4.11): the dialog warns. */
  reused?: boolean;
  /** G1: a guest has no password, so what ends his key ends his character. */
  guest?: boolean;
}

/** What any ban does to a guest, instead of „dokud zákaz neskončí“ (G1). */
export const GUEST_BAN_KEY = 'ui.admin.guests.ban';

/** The optional `account` of a sanction command (`GmAccountRefSchema`). */
export function accountOf(target: DialogTarget): { account?: string } {
  return target.account === undefined ? {} : { account: target.account };
}

interface DialogSpec {
  title: string;
  /** Round 3: the target strip under the title. */
  target?: DialogTarget;
  body: HTMLElement[];
  confirmLabel: string;
  variant?: ButtonVariant;
  /** Round 3: what keeps the confirm disabled (null = ready); re-read by `refresh()`. */
  missing?: () => AdminText | null;
  /** Called only when `missing()` is null; returns true when the command went out. */
  confirm: () => boolean;
  testId?: string;
}

function targetStrip(context: DialogContext, target: DialogTarget): HTMLElement {
  const { t } = context;
  const nowMs = context.now();
  const name = el('span', { className: 'admin-target__name', text: target.name });
  const strip = el(
    'div',
    { className: 'admin-target', attrs: { 'data-testid': 'admin-dialog-target' } },
    name,
  );
  if (target.role && target.role !== 'player') {
    strip.append(el('span', { className: 'admin__tag', text: t(`ui.admin.role_${target.role}`) }));
  }
  const chips = el('span', { className: 'admin__chips admin-target__chips' });
  if (target.online !== undefined) {
    chips.append(
      el('span', {
        className: `admin__chip ${target.online ? 'admin__chip--ok' : 'admin__chip--quiet'}`,
        text: t(target.online ? 'ui.admin.lookup.online' : 'ui.admin.lookup.offline'),
      }),
    );
  }
  if (target.bannedUntil !== undefined) {
    const banned = isBannedAt(target.bannedUntil, nowMs);
    chips.append(
      el('span', {
        className: `admin__chip ${banned ? 'admin__chip--danger' : 'admin__chip--quiet'}`,
        text: tx(t, lookupBanText(target.bannedUntil, nowMs)),
      }),
    );
  }
  if (target.mutedUntil !== undefined) {
    const mutedNow = isMutedUntilAt(target.mutedUntil, nowMs);
    chips.append(
      el('span', {
        className: `admin__chip ${mutedNow ? 'admin__chip--warn' : 'admin__chip--quiet'}`,
        text: tx(t, lookupMuteText(target.mutedUntil, nowMs)),
      }),
    );
  }
  if (chips.childElementCount > 0) strip.append(chips);
  return strip;
}

function dialog(
  context: DialogContext,
  spec: DialogSpec,
): { confirm: HTMLButtonElement; refresh: () => void; close: () => void } {
  const { t } = context;
  let handle: OverlayHandle | null = null;
  const cancel = adminButton(t('ui.admin.dialog.back'), () => handle?.close());
  cancel.setAttribute('data-cancel', '');
  // Round 3: why the confirm is still disabled, left of the buttons (polite live region).
  const needs = el('p', {
    className: 'admin-dialog__needs',
    attrs: { 'data-testid': 'admin-dialog-needs', 'aria-live': 'polite' },
  });
  const refresh = () => {
    const missing = spec.missing?.() ?? null;
    ok.disabled = missing !== null;
    needs.textContent = missing === null ? '' : tx(t, missing);
    needs.hidden = missing === null;
  };
  const ok = adminButton(
    spec.confirmLabel,
    () => {
      if ((spec.missing?.() ?? null) !== null) return;
      if (spec.confirm()) handle?.close();
    },
    spec.variant ?? 'primary',
  );
  ok.setAttribute('data-confirm', '');
  const content = el(
    'section',
    { className: 'admin-dialog', attrs: spec.testId ? { 'data-testid': spec.testId } : {} },
    el('h2', { className: 'admin__title', text: spec.title }),
    spec.target ? targetStrip(context, spec.target) : null,
    spec.target?.reused && spec.target.account !== undefined
      ? el('p', {
          className: 'admin__reused',
          text: t('ui.admin.sanctions.reused_note', { account: spec.target.account }),
          attrs: { 'data-testid': 'admin-dialog-reused' },
        })
      : null,
    ...spec.body,
    el('div', { className: 'admin-dialog__actions' }, needs, cancel, ok),
  );
  refresh();
  handle = context.options.overlays.open({ content, label: spec.title, variant: 'menu' });
  return { confirm: ok, refresh, close: () => handle?.close() };
}

function reasonInput(attrs: Record<string, string> = {}): HTMLInputElement {
  return adminInput({
    type: 'text',
    maxlength: String(CHAT_LIMITS.maxGmReasonCodePoints),
    ...attrs,
  });
}

export function openMuteDialog(context: DialogContext, target: DialogTarget): void {
  const { t, options } = context;
  const presets = mutePresetsOf(options.catalog, options.quickMuteMinutes);
  let choice: MuteChoice = initialMuteChoice(presets);
  const custom = adminInput({
    type: 'number',
    min: '1',
    max: String(CHAT_LIMITS.maxMuteMinutes),
    step: '1',
    inputmode: 'numeric',
  });
  const customField = formField(t('ui.admin.duration.mute_custom'), custom);
  let refresh = () => undefined as void;
  const chips = chipGroup<MuteChoice>(
    t('ui.admin.duration.mute_label'),
    [
      ...presets.map((minutes) => ({
        text: tx(t, durationLabel(minutes)),
        value: { kind: 'preset' as const, minutes },
      })),
      { text: t('ui.admin.duration.custom'), value: { kind: 'custom' } },
    ],
    (a, b) =>
      a.kind === b.kind && (a.kind !== 'preset' || b.kind !== 'preset' || a.minutes === b.minutes),
    (value) => {
      choice = value;
      sync();
      if (value.kind === 'custom') custom.focus();
    },
  );
  const summary = el('p', {
    className: 'admin-dialog__summary admin-dialog__summary--caution',
    attrs: { 'data-testid': 'admin-mute-summary', 'aria-live': 'polite' },
  });
  const reason = reasonInput();
  const sync = () => {
    chips.set(choice);
    customField.hidden = choice.kind !== 'custom';
    const text = muteSummary(choice, custom.value, target.name, context.now());
    summary.hidden = text === null;
    summary.textContent = text === null ? '' : tx(t, text);
    refresh();
  };
  custom.addEventListener('input', sync);
  reason.addEventListener('input', sync);
  const opened = dialog(context, {
    title: t('ui.admin.mute_title', { name: target.name }),
    target,
    testId: 'admin-mute-dialog',
    body: [
      el(
        'div',
        { className: 'admin-form' },
        el('span', { className: 'admin__label', text: t('ui.admin.duration.mute_label') }),
        chips.element,
      ),
      customField,
      formField(t('ui.admin.mute_reason'), reason),
      summary,
    ],
    confirmLabel: t('ui.admin.mute_confirm'),
    variant: 'caution',
    missing: () => muteMissing(choice, custom.value, reason.value),
    confirm: () => {
      const outcome = muteDialogResult(choice, custom.value, reason.value);
      if (!outcome.ok) return false;
      context.command({
        cmd: 'mute',
        target: target.name,
        minutes: outcome.minutes,
        ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
        ...accountOf(target),
      });
      return true;
    },
  });
  refresh = opened.refresh;
  sync();
}

export function openBanDialog(context: DialogContext, target: DialogTarget): void {
  const { t, options } = context;
  let choice: BanChoice = null;
  const custom = adminInput({
    type: 'number',
    min: '1',
    max: String(ADMIN_TOOLS_LIMITS.maxBanDays),
    step: '1',
    inputmode: 'numeric',
  });
  const customField = formField(t('ui.admin.ban.custom'), custom);
  let refresh = () => undefined as void;
  type Chosen = Exclude<BanChoice, null>;
  const chips = chipGroup<Chosen>(
    t('ui.admin.ban.duration'),
    [
      ...banPresetsOf(options.catalog).map((days) => ({
        text: tx(t, banDaysLabel(days)),
        value: { kind: 'days' as const, days },
      })),
      { text: t('ui.admin.ban.permanent'), value: { kind: 'permanent' } },
      { text: t('ui.admin.duration.custom'), value: { kind: 'custom' } },
    ],
    (a, b) => a.kind === b.kind && (a.kind !== 'days' || b.kind !== 'days' || a.days === b.days),
    (value) => {
      choice = value;
      sync();
      if (value.kind === 'custom') custom.focus();
    },
  );
  const reason = reasonInput({ 'data-autofocus': '', required: '' });
  // Second step of a permanent ban: an explicit acknowledgement (M4.12 round 1).
  const ack = adminCheck(t('ui.admin.ban.permanent_ack'), 'admin-ban-permanent-ack');
  // Until when, in words, right above the buttons (updates with the choice).
  const summary = el('p', {
    className: 'admin-dialog__summary',
    attrs: { 'data-testid': 'admin-ban-summary', 'aria-live': 'polite' },
  });
  const sync = () => {
    chips.set(choice);
    customField.hidden = choice?.kind !== 'custom';
    ack.element.hidden = choice?.kind !== 'permanent';
    if (choice?.kind !== 'permanent') ack.box.checked = false;
    const text = banSummary(choice, custom.value, target.name, context.now());
    summary.hidden = text === null;
    summary.textContent = text === null ? '' : tx(t, text);
    refresh();
  };
  custom.addEventListener('input', sync);
  reason.addEventListener('input', sync);
  ack.box.addEventListener('change', sync);
  const opened = dialog(context, {
    title: t('ui.admin.ban.title', { name: target.name }),
    target,
    testId: 'admin-ban-dialog',
    body: [
      el('p', {
        className: 'admin__muted',
        text: t(target.guest ? GUEST_BAN_KEY : 'ui.admin.ban.text'),
      }),
      el(
        'div',
        { className: 'admin-form' },
        el('span', { className: 'admin__label', text: t('ui.admin.ban.duration') }),
        chips.element,
      ),
      customField,
      ack.element,
      el(
        'div',
        { className: 'admin-form__field' },
        labelFor(t('ui.admin.ban.reason'), reason),
        reason,
        muted(t('ui.admin.ban.reason_hint')),
      ),
      summary,
    ],
    confirmLabel: t('ui.admin.ban.confirm'),
    variant: 'danger',
    missing: () => banMissing(choice, custom.value, reason.value, ack.box.checked),
    confirm: () => {
      const outcome = banDialogResult(choice, custom.value, reason.value);
      if (!outcome.ok) return false;
      context.command({
        cmd: 'ban',
        target: target.name,
        days: outcome.days,
        reason: outcome.reason,
        ...accountOf(target),
      });
      return true;
    },
  });
  refresh = opened.refresh;
  sync();
}

/** One entry of the „Sankce…“ chooser. */
export interface SanctionChoice {
  action: 'mute' | 'unmute' | 'kick' | 'ban';
  label: string;
  hint: string;
}

/** Severity of a sanction (round 3): lifting = secondary, mute/kick = caution, ban = danger. */
export function sanctionVariant(action: SanctionChoice['action'] | 'unban'): ButtonVariant {
  switch (action) {
    case 'unmute':
    case 'unban':
      return 'secondary';
    case 'mute':
    case 'kick':
      return 'caution';
    case 'ban':
      return 'danger';
  }
}

/**
 * The „Sankce…“ chooser of a players row (M4.12 round 1): the target strip and one row per
 * sanction (button + what it does); while the account is muted, „Zrušit umlčení“ is the first row.
 * Picking one closes the chooser and runs `onPick` (the mute, kick or ban dialog; unmute is sent
 * directly). Esc and „Zpět“ close it without effect.
 */
export function openSanctionsDialog(
  context: DialogContext,
  target: DialogTarget,
  choices: readonly SanctionChoice[],
  onPick: (action: SanctionChoice['action']) => void,
): void {
  const { t } = context;
  let handle: OverlayHandle | null = null;
  const list = el('ul', { className: 'admin-choices' });
  const ordered = [
    ...choices.filter((choice) => choice.action === 'unmute'),
    ...choices.filter((choice) => choice.action !== 'unmute'),
  ];
  ordered.forEach((choice, index) => {
    const node = adminButton(
      choice.label,
      () => {
        handle?.close();
        onPick(choice.action);
      },
      sanctionVariant(choice.action),
    );
    node.setAttribute('data-action', choice.action);
    if (index === 0) node.setAttribute('data-autofocus', '');
    list.append(
      el(
        'li',
        { className: 'admin-choices__item' },
        node,
        el('span', { className: 'admin__muted', text: choice.hint }),
      ),
    );
  });
  const title = t('ui.admin.sanctions.title', { name: target.name });
  const content = el(
    'section',
    { className: 'admin-dialog', attrs: { 'data-testid': 'admin-sanctions-dialog' } },
    el('h2', { className: 'admin__title', text: title }),
    targetStrip(context, target),
    el('p', { className: 'admin__muted', text: t('ui.admin.sanctions.text') }),
    list,
    el(
      'div',
      { className: 'admin-dialog__actions' },
      adminButton(t('ui.admin.dialog.back'), () => handle?.close()),
    ),
  );
  handle = context.options.overlays.open({ content, label: title, variant: 'menu' });
}

export function openUnbanDialog(context: DialogContext, target: DialogTarget): void {
  const { t } = context;
  dialog(context, {
    title: t('ui.admin.ban.unban_title', { name: target.name }),
    target,
    testId: 'admin-unban-dialog',
    body: [
      el('p', {
        className: 'admin__muted',
        text: t(target.guest ? 'ui.admin.guests.unban' : 'ui.admin.ban.unban_text'),
      }),
    ],
    confirmLabel: t('ui.admin.ban.unban_confirm'),
    confirm: () => {
      context.command({ cmd: 'unban', target: target.name, ...accountOf(target) });
      return true;
    },
  });
}

/** M4.19: one question before a change that others feel. */
export function openConfirmDialog(
  context: DialogContext,
  question: Pick<DialogSpec, 'title' | 'confirmLabel' | 'variant'> & {
    /** Every line a paragraph of its own. */
    text: string;
    confirm: () => void;
  },
): void {
  dialog(context, {
    title: question.title,
    testId: 'admin-confirm-dialog',
    body: question.text
      .trim()
      .split('\n')
      .map((text) => el('p', { className: 'admin__muted', text })),
    confirmLabel: question.confirmLabel,
    ...(question.variant ? { variant: question.variant } : {}),
    confirm: () => {
      question.confirm();
      return true;
    },
  });
}

export function openKickDialog(context: DialogContext, target: DialogTarget): void {
  const { t } = context;
  const reason = reasonInput({ 'data-autofocus': '' });
  const opened = dialog(context, {
    title: t('ui.admin.kick_title', { name: target.name }),
    target,
    testId: 'admin-kick-dialog',
    body: [
      el('p', { className: 'admin__muted', text: t('ui.admin.kick_text') }),
      formField(t('ui.admin.kick_reason'), reason),
    ],
    confirmLabel: t('ui.admin.kick_confirm'),
    variant: 'caution',
    missing: () => kickMissing(reason.value),
    confirm: () => {
      const outcome = optionalReason(reason.value);
      if (!outcome.ok) return false;
      context.command(
        outcome.reason === undefined
          ? { cmd: 'kick', target: target.name }
          : { cmd: 'kick', target: target.name, reason: outcome.reason },
      );
      return true;
    },
  });
  reason.addEventListener('input', opened.refresh);
}

/**
 * „Dát předmět…“ (M4.13): the item picker (`item-picker.ts`: categories, search, quantity) in a
 * dialog of the system.
 */
export function openGiveDialog(context: DialogContext, target: DialogTarget): void {
  const { t, options } = context;
  let opened: ReturnType<typeof dialog> | null = null;
  const picker = createItemPicker({
    t,
    catalog: options.items,
    memory: context.picker,
    onChange: () => opened?.refresh(),
    onSubmit: () => opened?.confirm.click(),
  });
  opened = dialog(context, {
    title: t('ui.admin.give_title', { name: target.name }),
    testId: 'admin-give-dialog',
    body: [picker.element],
    confirmLabel: t('ui.admin.give_confirm'),
    missing: () => picker.missing(),
    confirm: () => {
      const value = picker.value();
      if (!value) return false;
      context.command({ cmd: 'give', target: target.name, ...value });
      return true;
    },
  });
}
