/**
 * Action bar of the world HUD (M4.8.1, replaces the M3 attack button and the M4.8 sit button):
 * square slots between the HP and MP gauges (M4.9: rune crystals, `vital-gauge.ts`).
 *
 * M7 (docs/milestones/M7.md §9.4, ADR 0032): the bar is configurable. Each slot holds an entry of
 * the server-side hotbar (`hotbar`; the class default from the skill catalog until it arrives):
 * a class skill, a usable item, the best draught of a kind (M4.18) or nothing. M4.18 (ADR 0072): the built-in
 * actions attack and sit have their own buttons (`basic-actions.ts`); a bar stored earlier may still hold them.
 * Keys `hotbar_1`…`hotbar_10` (1–9, 0 since M4.9; 1–5 in M7) activate the slots. A skill slot shows its icon, a cooldown
 * sweep (GCD shading on every skill slot), a no-mana tint and a lock badge before the level;
 * right click clears a slot, skill book rows and other slots can be dropped onto it, and a slot dragged
 * well outside the bar is cleared (M4.16, `ui/drag`).
 * Key hints come from the key registry (`primaryKeyText`), so rebinding shows the new key.
 * The view models are pure and tested in node; the DOM part only renders them.
 * M4.10 (ADR 0036): a slot may hold a usable item (`{type: 'item', id}`); its view comes from
 * `hotbar-item-slot.ts` (icon, count in the bag, greyed at 0, the shared item cooldown).
 * R2.1: a bar with more than ten places has pages (`hotbar-pages.ts`): the same ten slots show the places of the page that is
 * shown, ten dots over them the other one. Whatever a slot does names the place on the whole bar.
 */
import './styles/hotbar-items.css';
import './styles/answers.css';
import { HOTBAR_PAGE_SLOTS, type SkillCatalog, type SkillIcon } from '@ronnage/content-schema';
import type { HotbarDraughtKind, HotbarEntry, SitStateMessage } from '@ronnage/protocol';
import type { MessageParams, Translate } from '../i18n/translator';
import { keyOfPlace, pageOfPlace, pagesOf, placeOf, type PageTurn } from '../skills/bar-pages';
import { buttonOf, skillOf, type DeeperOf, type FormOf } from '../skills/catalog';
import { ruleLines, type RuleWords } from '../skills/rule-text';
import { resultLines, type OwnNumbers } from '../skills/skill-results';
import { timerFraction, type Timer } from '../skills/skill-state';
import { skillTooltipLines } from '../skills/skill-text';
import { actionArt, hasSkillArt, itemArt, skillArt } from './art-icon';
import { el } from './dom';
import {
  draughtItemId,
  ITEM_COOLDOWN_KEY,
  itemSlotModel,
  type ItemBarContext,
  type ItemSlotView,
} from './hotbar-item-slot';
import type { DragLayer, DragPayload } from './drag';
import { awayFrom, hotbarPayload } from './hotbar-drag';
import { createPageSwitch, dotState } from './hotbar-pages';
import { icon, type IconName } from './icons';
import { restButtonModel } from './rest-model';

/**
 * Default number of bar slots (`balance.skills.hotbar_slots`: 5 in M4.8.1 and M7, 10 since M4.9);
 * the world HUD passes the content's count (`hotbarSlotsOf`).
 */
export const ACTION_BAR_SLOTS = 10;

/** How the class attacks: picks the attack slot icon. */
export type AttackStyle = 'melee' | 'cast';

/** The part of a class's visuals the bar needs (`ClassAppearance` from the render catalog). */
export interface AttackStyleSource {
  readonly attack_anim?: string;
}

/** Attack style of a class (unknown class or no catalog = melee, i.e. the sword). */
export function attackStyleOf(
  classId: string | undefined,
  classes: Readonly<Record<string, AttackStyleSource>> | null | undefined,
): AttackStyle {
  if (classId === undefined || !classes || !Object.hasOwn(classes, classId)) return 'melee';
  return classes[classId]?.attack_anim === 'cast' ? 'cast' : 'melee';
}

/** One translated line of a slot tooltip. */
export interface TooltipLine {
  key: string;
  params?: MessageParams;
  /** M7: params whose values are i18n keys, translated before `params` are applied. */
  keyParams?: Record<string, string>;
}

/** M7: the sweep overlay of a skill slot: its own cooldown, or the global cooldown shading. */
export interface SlotSweep {
  kind: 'cooldown' | 'gcd';
  /** Share of the timer still left (0..1). */
  fraction: number;
  /** Whole seconds left shown on the slot (cooldowns only). */
  seconds: number | null;
}

export interface ActionSlotModel {
  /** Position 1..slot count (of the whole bar). */
  index: number;
  kind: 'attack' | 'sit' | 'skill' | 'empty' | 'item';
  icon: IconName | null;
  /** M7: icon of a skill slot (null otherwise). */
  skillIcon: SkillIcon | null;
  /** M7: the skill of a skill slot (full tooltip from the catalog), null otherwise. */
  skillId: string | null;
  /** R3: what the button of `skillId` is with an answer (picture, name, numbers); absent = the skill itself. */
  formId?: string;
  /** P6: the rule this form has with the own answer: two lines of the tooltip. */
  rule?: RuleWords;
  /** R3: runes that make the blow of this button harder now, shown as that many points; absent = the button counts none. */
  points?: number;
  /** R3: it is another button now, or ready again before its time: lights up once. */
  flash?: boolean;
  /** `aria-label` key (a skill slot: the skill's name key). */
  labelKey: string;
  /** Key shown in the corner (null = unbound or no action). */
  keyHint: string | null;
  /** Status / hint lines of the tooltip (joined by new lines; skill details come first). */
  tooltip: TooltipLine[];
  /** Cannot be used now (rendered as `aria-disabled`, the tooltip still shows why). */
  disabled: boolean;
  /** Highlighted: auto-attack runs / the character sits / this skill is being cast. */
  active: boolean;
  /** `aria-pressed` of a toggle slot (sit), null for the others. */
  pressed: boolean | null;
  /** M7: cooldown sweep or GCD shading (skill slots), null when ready. */
  sweep: SlotSweep | null;
  /** M7: not enough mana for the skill. */
  noMana: boolean;
  /** M7: the skill is not learned yet (level badge). */
  locked: boolean;
  /** M4.16: the character walks into range for this skill (turning frame). */
  approaching?: boolean;
  /** R2.1: this is the moment for it (`action-slot--calls`). */
  calls?: boolean;
  /** R2.2: not yet: the target is still too strong or too near for it (`action-slot--waits`). A press is answered by the server. */
  waits?: boolean;
  /** R2.1: it has just come to the bar by itself. */
  fresh?: boolean;
  /** M4.10: the item of an item slot (icon, count, first stack), absent otherwise. */
  item?: ItemSlotView;
  /** M4.18: the slot holds „the best draught of this kind“ (`item` = the one it would drink now). */
  draught?: HotbarDraughtKind;
}

export interface ActionBarState {
  attackStyle: AttackStyle;
  /** Display text of the bound keys; null = unbound. */
  attackKey: string | null;
  sitKey: string | null;
  hasTarget: boolean;
  /** The target can be attacked (a living mob). */
  attackable: boolean;
  /** The selected target is dead (explains a disabled attack slot). */
  targetDead: boolean;
  autoAttacking: boolean;
  dead: boolean;
  /** The last `sit_state` (null = none yet in this room). */
  sitState: SitStateMessage | null;
  // --- M7 ------------------------------------------------------------------------------------
  /** The bar's entries (`hotbar`, or the class default); its length is the slot count. */
  entries: readonly (HotbarEntry | null)[];
  /** Display key of each `hotbar_N` action (null = unbound), the same on every page. */
  slotKeys: readonly (string | null)[];
  /** R2.1: the page that is shown (0-based; absent = the first one) and the function that turns it (absent = no switch). */
  page?: number;
  turnPage?: ((page: number, how: PageTurn) => void) | null;
  /** Display key of `hotbar_page`, null or absent = unbound. */
  pageKey?: string | null;
  /** R2.1: skills that have just come to the bar by themselves. */
  fresh?: readonly string[];
  /** R3: what a button is with the own answer; absent = every button is its skill. */
  formOf?: FormOf;
  /** P6: the rule a changed button has as well; absent = none has one. */
  deeperOf?: DeeperOf;
  /** R3: buttons that light up once. */
  flash?: readonly string[];
  /** R3: points of the buttons that count runes, by the skill of the place. */
  points?: Readonly<Record<string, number>>;
  /** Display key of `skill_book` (empty slot hint), null = unbound. */
  skillBookKey: string | null;
  catalog: SkillCatalog | null;
  /** Ids from `skills` (null before it arrives: known = `levelRequired <= level`). */
  known: readonly string[] | null;
  level: number;
  /** Own MP from `vitals` (null = not known yet: never tinted). */
  mp: number | null;
  /** Skill id of the own running cast, null when none. */
  casting: string | null;
  /** M4.16: skill the character walks into range for, absent or null = none. */
  approaching?: string | null;
  /** R2.1: skills whose moment it is: an interrupt while the target casts something it breaks. Absent = none. */
  calls?: readonly string[];
  /** R2.2: skills the selected target is not ready for yet (`only_if`, a run that needs room). Absent = none. */
  waits?: readonly string[];
  /** Running cooldowns at the render moment (skill id → timer) and the global cooldown. */
  cooldowns: Readonly<Record<string, Timer>>;
  gcd: Timer | null;
  /** The numbers of the own character (`stats`), for what a skill does in its hands; null or absent = not known yet. */
  own?: OwnNumbers | null;
  /** M4.10: inventory and item catalog for item slots (absent/null = item slots show no stock). */
  items?: ItemBarContext | null;
}

/**
 * What the skills tell the bar when it changes (`CombatHud.setSkillContext`): any part of the state that is neither read every
 * frame (`SkillHudSource.timers`) nor known by the HUD itself. A new part of the state needs no line anywhere else.
 */
export type SkillBarContext = Partial<
  Omit<
    ActionBarState,
    | 'attackStyle'
    | 'attackKey'
    | 'sitKey'
    | 'hasTarget'
    | 'attackable'
    | 'targetDead'
    | 'autoAttacking'
    | 'dead'
    | 'sitState'
    | 'mp'
    | 'casting'
    | 'approaching'
    | 'calls'
    | 'waits'
    | 'points'
    | 'cooldowns'
    | 'gcd'
  >
>;

/** The bar without a skill catalog: empty slots. */
export function fallbackEntries(slots = ACTION_BAR_SLOTS): (HotbarEntry | null)[] {
  return Array.from({ length: slots }, () => null);
}

export function initialActionBarState(
  attackStyle: AttackStyle,
  slots = ACTION_BAR_SLOTS,
): ActionBarState {
  return {
    attackStyle,
    attackKey: null,
    sitKey: null,
    hasTarget: false,
    attackable: false,
    targetDead: false,
    autoAttacking: false,
    dead: false,
    sitState: null,
    entries: fallbackEntries(slots),
    slotKeys: Array.from({ length: slots }, () => null),
    skillBookKey: null,
    catalog: null,
    known: null,
    level: 1,
    mp: null,
    casting: null,
    cooldowns: {},
    gcd: null,
  };
}

const NO_M7 = { skillIcon: null, skillId: null, sweep: null, noMana: false, locked: false };

/** Text of the key under a place (1-based), null = unbound. */
const keyAt = (state: Pick<ActionBarState, 'slotKeys'>, index: number): string | null =>
  state.slotKeys[keyOfPlace(index - 1)] ?? null;

/** What attack and sit look like now, on their own button and on a slot of an older bar. */
export function basicSlotModel(
  state: ActionBarState,
  id: 'attack' | 'sit',
): Pick<ActionSlotModel, 'disabled' | 'active' | 'pressed'> & {
  /** Why it cannot be used, or that it runs; null = nothing to say. */
  statusKey: string | null;
} {
  const { dead } = state;
  if (id === 'sit') {
    const { disabled, pressed } = restButtonModel(state.sitState, dead);
    return {
      disabled,
      active: pressed,
      pressed,
      statusKey: dead ? 'ui.action_bar.disabled_dead' : null,
    };
  }
  let statusKey: string | null = null;
  if (dead) statusKey = 'ui.action_bar.disabled_dead';
  else if (state.autoAttacking) statusKey = 'ui.action_bar.attack_active';
  else if (!state.hasTarget) statusKey = 'ui.action_bar.attack_no_target';
  else if (!state.attackable) {
    statusKey = state.targetDead
      ? 'ui.action_bar.attack_target_dead'
      : 'ui.action_bar.attack_not_attackable';
  }
  return {
    disabled: !state.hasTarget || !state.attackable || dead,
    active: state.autoAttacking && !dead,
    pressed: null,
    statusKey,
  };
}

/** Attack or sit on a slot of a bar stored before M4.18; its key is the one of the slot, else the action's own. */
function actionSlot(state: ActionBarState, index: number, id: 'attack' | 'sit'): ActionSlotModel {
  const { statusKey, ...basic } = basicSlotModel(state, id);
  const key = keyAt(state, index) ?? (id === 'attack' ? state.attackKey : state.sitKey);
  const attack = id === 'attack';
  const hint = attack ? 'ui.action_bar.attack_hint' : 'ui.rest.button_hint';
  const unbound = attack ? 'ui.action_bar.attack_hint_unbound' : 'ui.action_bar.sit_hint_unbound';
  const tooltip: TooltipLine[] = statusKey === null ? [] : [{ key: statusKey }];
  if (!attack && !state.dead) {
    tooltip.push({ key: basic.active ? 'ui.rest.stand' : 'ui.rest.sit' });
  }
  tooltip.push(key === null ? { key: unbound } : { key: hint, params: { key } });
  return {
    ...NO_M7,
    ...basic,
    index,
    kind: id,
    icon: attack ? (state.attackStyle === 'cast' ? 'staff' : 'sword') : 'sit',
    labelKey: attack ? 'ui.action_bar.slot_attack' : 'ui.action_bar.slot_sit',
    keyHint: key,
    tooltip,
  };
}

function emptySlot(state: Readonly<ActionBarState>, index: number): ActionSlotModel {
  return {
    ...NO_M7,
    index,
    kind: 'empty',
    icon: null,
    labelKey: 'ui.action_bar.slot_empty',
    // M4.9: the key shows on free slots too (dimmed), so the ten positions read as 1–9, 0.
    keyHint: keyAt(state, index),
    tooltip: [
      state.catalog === null
        ? { key: 'ui.action_bar.empty_hint' }
        : state.skillBookKey === null
          ? { key: 'ui.skills.slot_empty_hint_unbound' }
          : { key: 'ui.skills.slot_empty_hint', params: { key: state.skillBookKey } },
    ],
    disabled: true,
    active: false,
    pressed: null,
  };
}

/** Whether the skill is known now (`skills`, or by level before the first `skills`). */
export function skillKnown(
  state: Pick<ActionBarState, 'known' | 'level'>,
  skillId: string,
  levelRequired: number,
): boolean {
  return state.known === null ? levelRequired <= state.level : state.known.includes(skillId);
}

/** The button of a skill on its place of the bar, also for whoever shows the same button elsewhere (`touch/skill-buttons.ts`). */
export function skillSlot(
  state: Readonly<ActionBarState>,
  index: number,
  skillId: string,
): ActionSlotModel {
  // R3: `skillId` is the place: its key, its cooldown, what is sent and stored. The rest is asked of what lies there now.
  const entry = buttonOf(state.catalog, skillId, state.formOf);
  if (!entry) return emptySlot(state, index);
  const locked = !skillKnown(state, skillId, entry.levelRequired);
  const noMana = !locked && state.mp !== null && state.mp < entry.mpCost;
  const noTarget = entry.target === 'enemy' && !state.attackable;
  const castingThis = state.casting === entry.id;
  const castingOther = state.casting !== null && !castingThis;
  const approaching = state.approaching === skillId && !state.dead;
  const cooldown = state.cooldowns[skillId] ?? null;
  const gcd = state.gcd;
  let sweep: SlotSweep | null = null;
  if (!locked && cooldown) {
    sweep = {
      kind: 'cooldown',
      fraction: timerFraction(cooldown),
      seconds: Math.ceil(cooldown.remainingMs / 1000),
    };
  } else if (!locked && gcd) {
    sweep = { kind: 'gcd', fraction: timerFraction(gcd), seconds: null };
  }
  const tooltip: TooltipLine[] = [];
  if (state.dead) tooltip.push({ key: 'ui.action_bar.disabled_dead' });
  if (locked) {
    tooltip.push({
      key: 'ui.skills.slot_locked',
      params: { level: entry.levelRequired },
      keyParams: { name: entry.nameKey },
    });
  } else if (!state.dead) {
    if (approaching) tooltip.push({ key: 'ui.skill_approach.walking' });
    if (castingOther) tooltip.push({ key: 'error.skill_casting' });
    if (noTarget) {
      tooltip.push({
        key:
          state.hasTarget && !state.targetDead
            ? 'error.skill_invalid_target'
            : 'error.skill_no_target',
      });
    }
    if (!noTarget && state.waits?.includes(skillId)) {
      tooltip.push({ key: entry.onlyIf ? 'error.skill_not_yet' : 'error.skill_too_close' });
    }
    if (sweep?.kind === 'cooldown') {
      tooltip.push({ key: 'ui.skills.slot_cooldown', params: { seconds: sweep.seconds ?? 0 } });
    }
    if (noMana) tooltip.push({ key: 'ui.skills.slot_no_mana' });
  }
  const changed = entry.id !== skillId;
  if (changed)
    tooltip.push({
      key: 'ui.branch.instead_of',
      keyParams: { name: skillOf(state.catalog, skillId)?.nameKey ?? '' },
    });
  tooltip.push({ key: 'ui.skills.slot_clear_hint' });
  const points = locked ? undefined : state.points?.[skillId];
  const rule = changed ? state.deeperOf?.(entry.id) : null;
  return {
    ...(changed ? { formId: entry.id } : {}),
    ...(rule ? { rule } : {}),
    ...(points === undefined ? {} : { points }),
    ...(state.flash?.includes(skillId) ? { flash: true } : {}),
    index,
    kind: 'skill',
    icon: null,
    skillIcon: entry.icon,
    skillId,
    labelKey: entry.nameKey,
    keyHint: keyAt(state, index),
    tooltip,
    disabled: locked || state.dead || castingOther || noTarget,
    active: castingThis && !state.dead,
    approaching,
    calls:
      !locked &&
      !state.dead &&
      !castingThis &&
      sweep?.kind !== 'cooldown' &&
      state.calls?.includes(skillId) === true,
    waits: !locked && !state.dead && !noTarget && state.waits?.includes(skillId) === true,
    fresh: state.fresh?.includes(skillId) === true,
    pressed: null,
    sweep,
    noMana,
    locked,
  };
}

/** M4.10: an item slot (the view from `itemSlotModel`, ADR 0036). */
function itemSlot(state: ActionBarState, index: number, itemId: string): ActionSlotModel {
  const item = itemSlotModel(
    itemId,
    state.items,
    state.cooldowns[ITEM_COOLDOWN_KEY] ?? null,
    state.dead,
  );
  const nameLine: TooltipLine =
    item.nameKey === null
      ? { key: 'ui.hotbar_item.tooltip_use', params: { item: itemId } }
      : { key: 'ui.hotbar_item.tooltip_use', keyParams: { item: item.nameKey } };
  const tooltip: TooltipLine[] = [nameLine];
  if (state.dead) tooltip.push({ key: 'ui.action_bar.disabled_dead' });
  tooltip.push({ key: 'ui.hotbar_item.count_title', params: { count: item.count } });
  if (item.count === 0) tooltip.push({ key: 'ui.hotbar_item.none_left' });
  if (item.sweep)
    tooltip.push({ key: 'ui.skills.slot_cooldown', params: { seconds: item.sweep.seconds } });
  tooltip.push({ key: 'ui.skills.slot_clear_hint' });
  return {
    ...NO_M7,
    index,
    kind: 'item',
    icon: null,
    labelKey: item.nameKey ?? 'ui.action_bar.slot_empty',
    keyHint: keyAt(state, index),
    tooltip,
    disabled: item.disabled,
    active: false,
    pressed: null,
    sweep: item.sweep
      ? { kind: 'cooldown', fraction: item.sweep.fraction, seconds: item.sweep.seconds }
      : null,
    item,
  };
}

/** M4.18: „the best draught of this kind“: the slot of the one it would drink now, named by what it is for. */
function draughtSlot(
  state: ActionBarState,
  index: number,
  draught: HotbarDraughtKind,
): ActionSlotModel {
  const itemId = draughtItemId(draught, state.items, state.level);
  if (itemId === null) return emptySlot(state, index);
  const slot = itemSlot(state, index, itemId);
  const none = slot.item?.count === 0;
  // The lines of the item („Použít: …“, how many) belong to the one it drinks; without any there is none to name.
  const lines = none ? [] : slot.tooltip.filter(({ key }) => key !== 'ui.skills.slot_clear_hint');
  if (none && state.dead) lines.push({ key: 'ui.action_bar.disabled_dead' });
  return {
    ...slot,
    draught,
    labelKey: `ui.draught.${draught}`,
    tooltip: [
      { key: `ui.draught.${draught}` },
      { key: 'ui.draught.hint' },
      ...lines,
      ...(none ? [{ key: 'ui.draught.none' }] : []),
      { key: 'ui.skills.slot_clear_hint' },
    ],
  };
}

/** All slots of the bar for a state, in order (as many as `state.entries`). */
export function actionBarModel(state: ActionBarState): ActionSlotModel[] {
  return state.entries.map((entry, i) => {
    const index = i + 1;
    if (entry === null) return emptySlot(state, index);
    if (entry.type === 'skill') return skillSlot(state, index, entry.id);
    if (entry.type === 'item') return itemSlot(state, index, entry.id);
    if (entry.type === 'draught') return draughtSlot(state, index, entry.id);
    return actionSlot(state, index, entry.id);
  });
}

/**
 * Normalises a key text from `primaryKeyText` for the bar: empty or the "unbound" text (or null)
 * means no key.
 */
export function boundKeyText(keyText: string | null, unboundText: string): string | null {
  if (keyText === null) return null;
  const trimmed = keyText.trim();
  return trimmed === '' || trimmed === unboundText ? null : trimmed;
}

/** The tooltip text of a slot: skill details first (name with key, numbers, effects), then lines. */
export function slotTooltipText(
  model: ActionSlotModel,
  catalog: SkillCatalog | null,
  t: Translate,
  /** Text of the key of the other page: a place on the second one is named with both. */
  pageKey: string | null = null,
  /** False = the button lies nowhere one could take it from. */
  onBar = true,
  own: OwnNumbers | null = null,
): string {
  const key =
    model.keyHint !== null && pageKey !== null && pageOfPlace(model.index - 1) > 0
      ? t('ui.skillbar.keys', { page_key: pageKey, key: model.keyHint })
      : model.keyHint;
  const translate = (line: TooltipLine) => {
    if (!line.keyParams) return t(line.key, line.params);
    const named: MessageParams = { ...line.params };
    for (const [param, key] of Object.entries(line.keyParams)) named[param] = t(key);
    return t(line.key, named);
  };
  const lines: string[] = [];
  const { formId } = model;
  const entry =
    model.skillId === null
      ? undefined
      : buttonOf(catalog, model.skillId, formId === undefined ? undefined : () => formId);
  if (entry) {
    const [name = '', ...details] = skillTooltipLines(
      entry,
      t,
      resultLines(entry, own, catalog, t),
    );
    lines.push(key === null ? name : t('ui.skills.slot_skill_hint', { key, name }), ...details);
  }
  lines.push(...ruleLines(model.rule, t), ...model.tooltip.map(translate));
  if (onBar && model.kind !== 'empty') lines.push(t('ui.bar_drag.slot_hint')); // M4.16
  return lines.join('\n');
}

export interface ActionBarOptions {
  t: Translate;
  /** Activates slot `slot` (0-based place of the whole bar; key or click), whatever it holds. */
  activate: (slot: number) => void;
  /** M7: right click on a slot (0-based): clear it. */
  clear?: (slot: number) => void;
  /** M7: something was dropped onto slot `slot` (0-based). */
  drop?: (slot: number, payload: DragPayload) => void;
  /** M4.16: dragging of this world visit (absent = none). */
  drag?: DragLayer;
  /** Number of places on all pages (default `ACTION_BAR_SLOTS`). */
  slots?: number;
}

export interface ActionBar {
  readonly element: HTMLElement;
  /** Renders the slots for a state (cheap; only changed attributes are written). */
  render(state: ActionBarState): void;
  /** The slot element at a position 1..10 of the page (tests, focus). */
  slot(index: number): HTMLElement | undefined;
}

interface SlotView {
  element: HTMLButtonElement;
  key: HTMLElement;
  sweep: HTMLElement;
  seconds: HTMLElement;
  lock: HTMLElement;
  /** M4.10: count badge of an item slot. */
  count: HTMLElement;
  /** M4.18: the star of „the best draught“. */
  best: HTMLElement;
  /** R3: corner and points of a changed button, null until the first one. */
  answer: HTMLElement | null;
  /** Its icon now, null = none. */
  art: HTMLElement | null;
}

function setAttr(element: HTMLElement, name: string, value: string | null): void {
  if (value === null) element.removeAttribute(name);
  else if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}

function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

/** The drawing of a slot (M4.15: painted, the vector icon until it has loaded), null when free. */
export function slotArt(
  model: ActionSlotModel,
  className = 'action-slot__icon',
): HTMLElement | null {
  if (model.item) return itemArt(model.item.itemId, model.item.icon, className);
  if (model.skillIcon && model.skillId)
    return skillArt(model.formId ?? model.skillId, model.skillIcon, className, model.skillId);
  if (model.kind === 'sit') return actionArt('sit', 'melee', className);
  if (model.kind === 'attack') {
    return actionArt('attack', model.icon === 'staff' ? 'cast' : 'melee', className);
  }
  return null;
}

/** M4.10: count badge, `data-item`, rarity colour and the "none left" state of an item slot. */
function writeItemExtras(slot: HTMLElement, badge: HTMLElement, item: ItemSlotView | null): void {
  badge.hidden = item === null;
  setText(badge, item === null ? '' : String(item.count));
  setAttr(slot, 'data-item', item?.itemId ?? null);
  slot.classList.toggle('action-slot--none-left', item !== null && item.count === 0);
  if (item) slot.style.setProperty('--rarity-color', item.color);
  else slot.style.removeProperty('--rarity-color');
}

/** R3: the most points a button shows. */
export const MOST_POINTS = 3;
/**
 * R3: a changed button has a gold corner as long as it has no picture of its own, and points for the runes it counts (`answers.css`). Nothing is
 * made before the first answer. Returns what it made.
 */
export function writeAnswer(
  button: HTMLElement,
  mark: HTMLElement | null,
  { formId, points }: Pick<ActionSlotModel, 'formId' | 'points'>,
): HTMLElement | null {
  if (mark === null && formId === undefined) return null;
  const made =
    mark ??
    el(
      'span',
      { className: 'answer-mark', attrs: { 'aria-hidden': 'true' } },
      ...Array.from({ length: MOST_POINTS }, () => el('i', { className: 'answer-mark__point' })),
    );
  if (mark === null) button.append(made);
  made.hidden = formId === undefined;
  setAttr(button, 'data-form', formId ?? null);
  made.classList.toggle('answer-mark--corner', formId !== undefined && !hasSkillArt(formId));
  setAttr(made, 'data-points', points === undefined ? null : String(points));
  return made;
}

/** A click (and the right button) belongs to the press before it when it comes within this time (ms). */
const PRESS_MS = 2000;

/** Builds the bar (a labelled group of slots); call `render` to fill it. */
export function createActionBar(options: ActionBarOptions): ActionBar {
  const { t } = options;
  const count = options.slots ?? ACTION_BAR_SLOTS;
  const element = el('div', {
    className: 'action-bar',
    attrs: { role: 'group', 'aria-label': t('ui.action_bar.label'), 'data-testid': 'action-bar' },
  });
  const views: SlotView[] = [];
  let catalog: SkillCatalog | null = null;
  const { drag } = options;
  /** The page that is shown, the places of all pages, and the picture of each (a turn of the page builds nothing). */
  let page = 0;
  let models: readonly ActionSlotModel[] = [];
  const arts = new Map<number, { key: string; art: HTMLElement | null }>();
  const entryOf = (model: ActionSlotModel | null | undefined): HotbarEntry | null => {
    if (!model || model.kind === 'empty') return null;
    if (model.draught) return { type: 'draught', id: model.draught };
    if (model.item) return { type: 'item', id: model.item.itemId };
    if (model.skillId !== null) return { type: 'skill', id: model.skillId };
    return { type: 'action', id: model.kind === 'sit' ? 'sit' : 'attack' };
  };
  const away = (at: { x: number; y: number }) => awayFrom(element.getBoundingClientRect(), at);
  for (let i = 0; i < Math.min(count, HOTBAR_PAGE_SLOTS); i += 1) {
    const place = () => placeOf(page, i);
    const slot = el('button', {
      className: 'action-slot action-slot--empty',
      attrs: { type: 'button', 'data-slot': String(i + 1), 'data-hotbar-slot': String(i + 1) },
    });
    const sweep = el('span', { className: 'action-slot__sweep', attrs: { 'aria-hidden': 'true' } });
    const seconds = el('span', {
      className: 'action-slot__seconds',
      attrs: { 'aria-hidden': 'true' },
    });
    const lock = el('span', { className: 'action-slot__lock', attrs: { 'aria-hidden': 'true' } });
    lock.append(icon('lock', 'icon action-slot__lock-icon'));
    const key = el('kbd', { className: 'action-slot__key', attrs: { 'aria-hidden': 'true' } });
    const countBadge = el('span', {
      className: 'action-slot__count',
      attrs: { 'aria-hidden': 'true' },
    });
    // M4.18: tells „the best one“ from a fixed item (also in the tooltip and the name).
    const best = el('span', { className: 'action-slot__best', attrs: { 'aria-hidden': 'true' } });
    best.append(icon('star', 'icon action-slot__best-icon'));
    best.hidden = true;
    sweep.hidden = true;
    seconds.hidden = true;
    lock.hidden = true;
    countBadge.hidden = true;
    slot.append(sweep, seconds, lock, countBadge, best, key);
    // A mouse click must not keep the focus on the slot (Space / Enter would press it again);
    // keyboard users still reach it with Tab.
    slot.addEventListener('mousedown', (event) => event.preventDefault());
    // R2.1: Shift may be let go between the press and what comes of it: what was pressed counts, not what lies there now.
    let pressed: { place: number; atMs: number } | null = null;
    slot.addEventListener('pointerdown', (event) => {
      pressed = { place: place(), atMs: event.timeStamp };
      pageSwitch?.touched();
    });
    const meant = (event: MouseEvent) => {
      const at = pressed && event.timeStamp - pressed.atMs < PRESS_MS ? pressed.place : place();
      pressed = null;
      return at;
    };
    slot.addEventListener('click', (event) => {
      const at = meant(event);
      if (models[at]?.disabled !== false) return;
      options.activate(at);
    });
    slot.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      if (event.pointerType === 'touch') return; // A long press of a finger is no right button.
      const at = meant(event);
      if (entryOf(models[at])) options.clear?.(at);
    });
    /** Where the thing that is carried now was taken from (the page may turn meanwhile). */
    let from = i;
    drag?.source(slot, {
      // A finger that slips while it uses a skill must not take it off the bar.
      finger: 'hold',
      payload: () => {
        // A finger rests before it lifts, the page may turn back under it.
        from = pressed?.place ?? place();
        const entry = entryOf(models[from]);
        return entry && { entry, fromSlot: from };
      },
      picture: () => {
        const model = models[from];
        return el('div', {}, model ? slotArt(model) : null);
      },
      outside: (_, at) => (away(at) ? 'remove' : 'nothing'),
      droppedOutside: (_, at) => {
        if (away(at)) options.clear?.(from);
      },
    });
    drag?.target(slot, {
      accepts: (payload) =>
        hotbarPayload(payload) !== null && payload.fromSlot !== place() && place() < count,
      over: (on) => slot.classList.toggle('action-slot--drop', on),
      drop: (payload) => options.drop?.(place(), payload),
    });
    element.append(slot);
    views.push({
      element: slot,
      key,
      sweep,
      seconds,
      lock,
      count: countBadge,
      best,
      answer: null,
      art: null,
    });
  }

  // R2.1: the other page: the switch, and a dot over each slot.
  let turn: ActionBarState['turnPage'] = null;
  const pages = pagesOf(count);
  const pageSwitch =
    pages > 1 ? createPageSwitch({ t, drag, turn: (next, how) => turn?.(next, how) }) : null;
  const dots = views.map(() => el('span', { className: 'bar-dot' }));
  if (pageSwitch) {
    const row = el('div', { className: 'bar-dots', attrs: { 'aria-hidden': 'true' } }, ...dots);
    element.append(row, pageSwitch.element);
  }
  const renderPages = (state: ActionBarState) => {
    if (!pageSwitch) return;
    turn = state.turnPage ?? null;
    if (element.dataset.page !== String(page + 1)) element.dataset.page = String(page + 1);
    // An interrupt that lies on both pages calls on the one that is seen: two signs over each other say nothing more.
    const callsHere = views.some((_, i) => models[placeOf(page, i)]?.calls === true);
    const other = (i: number) => {
      const model = models[placeOf(1 - page, i)];
      return model?.calls === true && callsHere ? { ...model, calls: false } : model;
    };
    dots.forEach((dot, i) => {
      const model = other(i);
      if (model) artOf(placeOf(1 - page, i), model); // Loaded before the page turns.
      // The sign of a call on the edge of the place reaches as high as its dot.
      const covered = models[placeOf(page, i)]?.calls === true;
      const now = model && !covered ? dotState(model) : 'empty';
      if (dot.dataset.state !== now) dot.dataset.state = now;
    });
    const all = dots.map((_, i) => other(i));
    const pageKey = state.pageKey ?? null;
    pageSwitch.render(
      page,
      pageKey === null
        ? t('ui.skillbar.switch')
        : t('ui.skillbar.switch_key', { page_key: pageKey }),
      all.some((model) => model?.calls === true),
      all.some((model) => model?.fresh === true),
    );
  };

  /** The picture of a place, built once for what lies there. */
  const artOf = (place: number, model: ActionSlotModel): HTMLElement | null => {
    const key = model.item?.itemId ?? model.formId ?? model.skillId ?? model.icon ?? '';
    const known = arts.get(place);
    if (known?.key === key) return known.art;
    const art = slotArt(model);
    arts.set(place, { key, art });
    return art;
  };

  return {
    element,
    render(state) {
      catalog = state.catalog;
      page = pageSwitch ? (state.page ?? 0) : 0;
      models = actionBarModel(state);
      views.forEach((view, i) => {
        const model = models[placeOf(page, i)];
        const slot = view.element;
        slot.classList.toggle('action-slot--beyond', !model);
        // The place that is empty in the hand, also after the page turned.
        const lifted = drag?.current?.fromSlot;
        if (lifted !== undefined) {
          slot.classList.toggle('drag-source--lifted', lifted === placeOf(page, i));
        }
        if (!model) return;
        const art = artOf(placeOf(page, i), model);
        if (view.art !== art) {
          view.art?.remove();
          if (art) slot.prepend(art);
          view.art = art;
        }
        const drawing = model.item?.icon ?? model.skillIcon ?? model.icon ?? '';
        if ((slot.dataset.icon ?? '') !== drawing) slot.dataset.icon = drawing;
        // M4.10: item slot extras (count badge, rarity colour, greyed when none is left).
        writeItemExtras(slot, view.count, model.item ?? null);
        view.best.hidden = model.draught === undefined;
        setAttr(slot, 'data-draught', model.draught ?? null);
        for (const kind of ['attack', 'sit', 'skill', 'empty', 'item'] as const) {
          slot.classList.toggle(`action-slot--${kind}`, model.kind === kind);
        }
        setAttr(slot, 'data-skill', model.skillId);
        setAttr(slot, 'aria-label', t(model.labelKey));
        const title = slotTooltipText(
          model,
          catalog,
          t,
          state.pageKey ?? null,
          true,
          state.own ?? null,
        );
        if (slot.title !== title) slot.title = title;
        setText(view.key, model.keyHint ?? '');
        view.key.hidden = model.keyHint === null;
        setAttr(slot, 'aria-disabled', model.disabled ? 'true' : 'false');
        setAttr(slot, 'aria-pressed', model.pressed === null ? null : String(model.pressed));
        slot.classList.toggle('action-slot--disabled', model.disabled);
        slot.classList.toggle('action-slot--active', model.active);
        slot.classList.toggle('action-slot--no-mana', model.noMana);
        const approaching = model.approaching === true; // M4.16
        slot.classList.toggle('action-slot--approach', approaching);
        slot.classList.toggle('action-slot--calls', model.calls === true);
        slot.classList.toggle('action-slot--waits', model.waits === true);
        slot.classList.toggle('action-slot--fresh', model.fresh === true);
        slot.classList.toggle('action-slot--flash', model.flash === true);
        view.answer = writeAnswer(slot, view.answer, model);
        setAttr(slot, 'aria-description', approaching ? t('ui.skill_approach.walking') : null);
        slot.classList.toggle('action-slot--locked', model.locked);
        view.lock.hidden = !model.locked;
        const sweep = model.sweep;
        view.sweep.hidden = sweep === null;
        slot.classList.toggle('action-slot--cooldown', sweep?.kind === 'cooldown');
        slot.classList.toggle('action-slot--gcd', sweep?.kind === 'gcd');
        if (sweep) view.sweep.style.setProperty('--sweep', sweep.fraction.toFixed(3));
        const seconds = sweep?.seconds ?? null;
        view.seconds.hidden = seconds === null;
        setText(view.seconds, seconds === null ? '' : String(seconds));
      });
      renderPages(state);
    },
    slot(index) {
      return views[index - 1]?.element;
    },
  };
}
