/**
 * DOM-free logic of the appearance picker on the character creation screen (M4.3,
 * docs/milestones/M4.3.md §7.9): rules from `/api/meta` (`appearance` catalog + class
 * `appearanceDefaults`), the options a class may pick, class defaults, "Náhodně" and the row view
 * model. The server validates the final choice again (`validateAppearance`); the client always
 * sends the full selection. Unit-tested; `appearance-panel.ts` wires it to the DOM.
 */
import type { AppearanceOptionView, MetaResponse } from '@ronnage/protocol';
import {
  defaultAppearance,
  fitsBody,
  resolveAppearance,
  type Appearance,
  type AppearanceRules,
} from '@ronnage/shared';
import { drawnPerson, firstPerson, pick } from './lobby/people';

type MetaAppearance = Pick<MetaResponse, 'appearance' | 'classes'>;
type SlotView = MetaResponse['appearance']['slots'][number];

/** Rules for `@ronnage/shared` from the meta response (meta lists offered options only). */
export function appearanceRulesFromMeta(meta: MetaAppearance): AppearanceRules {
  return {
    slots: meta.appearance.slots.map((slot) => ({
      id: slot.id,
      options: slot.options.map(({ id, classes, bodies }) => ({ id, classes, bodies })),
    })),
    defaults: Object.fromEntries(
      meta.classes.map((playable) => [playable.id, playable.appearanceDefaults]),
    ),
  };
}

/** Options of a slot that `classId` with the body `bodyId` may pick (UI order); without a body all bodies count. */
export function offeredOptions(
  slot: SlotView,
  classId: string,
  bodyId?: string,
): AppearanceOptionView[] {
  return slot.options.filter(
    (option) =>
      (option.classes === undefined || option.classes.includes(classId)) &&
      fitsBody(option, bodyId),
  );
}

/** The chosen body: the first slot of the catalog (`packages/content-schema/src/appearance.ts`). */
export function bodyOf(
  meta: MetaAppearance,
  selection: Readonly<Record<string, string>>,
): string | undefined {
  const first = meta.appearance.slots[0];
  return first?.kind === 'body' ? selection[first.id] : undefined;
}

/**
 * The look the form starts with for `classId` (every slot): the first person of the class and body (`lobby/people.ts`) over the
 * class defaults.
 */
export function defaultSelection(
  meta: MetaAppearance,
  classId: string,
  bodyId?: string,
): Appearance {
  const rules = appearanceRulesFromMeta(meta);
  const start = defaultAppearance(rules, classId);
  const body = bodyId ?? bodyOf(meta, start) ?? '';
  return resolveAppearance({ ...start, ...firstPerson(classId, body) }, rules, classId);
}

/**
 * A complete, valid selection for `classId` from anything (missing slots, options of another class
 * → class defaults). A class change runs every choice through this, but the form resets to the
 * new class's defaults instead (`defaultSelection`).
 */
export function completeSelection(
  meta: MetaAppearance,
  classId: string,
  selection: Readonly<Record<string, string>>,
): Appearance {
  return resolveAppearance(selection, appearanceRulesFromMeta(meta), classId);
}

/**
 * `selection` with `slotId` set to `optionId`, or unchanged when the class or the body may not pick it. Another body takes the
 * choices with it that do not go with it (a beard).
 */
export function selectOption(
  meta: MetaAppearance,
  classId: string,
  selection: Readonly<Record<string, string>>,
  slotId: string,
  optionId: string,
): Appearance {
  const slot = meta.appearance.slots.find((candidate) => candidate.id === slotId);
  const next = completeSelection(meta, classId, selection);
  const body = slot === meta.appearance.slots[0] ? undefined : bodyOf(meta, next);
  if (!slot || !offeredOptions(slot, classId, body).some((o) => o.id === optionId)) return next;
  return completeSelection(meta, classId, { ...next, [slotId]: optionId });
}

/**
 * Somebody by chance ("Náhodně"): a body, then a person whose skin, hair and cloth go together (`lobby/people.ts`). What the
 * class, the body or the catalog does not offer is drawn from what they do. `random` returns [0, 1).
 */
export function randomSelection(
  meta: MetaAppearance,
  classId: string,
  random: () => number = Math.random,
): Appearance {
  const result = defaultSelection(meta, classId);
  let person: Appearance = {};
  // Catalog order: the body comes first and says what goes with it.
  for (const [index, slot] of meta.appearance.slots.entries()) {
    const ids = offeredOptions(slot, classId, index === 0 ? undefined : bodyOf(meta, result)).map(
      ({ id }) => id,
    );
    const wanted = person[slot.id];
    const id = wanted !== undefined && ids.includes(wanted) ? wanted : pick(ids, random);
    if (id !== undefined) result[slot.id] = id;
    if (index === 0) person = drawnPerson(bodyOf(meta, result) ?? '', random);
  }
  return result;
}

/** Whether two selections pick the same option in every slot of the catalog. */
export function sameSelection(
  meta: MetaAppearance,
  a: Readonly<Record<string, string>>,
  b: Readonly<Record<string, string>>,
): boolean {
  return meta.appearance.slots.every((slot) => a[slot.id] === b[slot.id]);
}

export interface AppearanceOptionRow {
  readonly id: string;
  readonly nameKey: string;
  /** `#rrggbb` swatch of a tint option, else null (labelled chip). */
  readonly color: string | null;
  readonly selected: boolean;
}

export interface AppearanceSlotRow {
  readonly id: string;
  readonly kind: SlotView['kind'];
  readonly nameKey: string;
  /** `tint` slots render swatches, the rest labelled chips. */
  readonly swatches: boolean;
  readonly options: readonly AppearanceOptionRow[];
}

/**
 * One row per catalog slot with at least one option for `classId` (catalog order), the selected
 * option marked. `selection` is completed first, so exactly one option per row is selected. A slot in which the body leaves no
 * choice (a woman's beard) has no row.
 */
export function appearanceRows(
  meta: MetaAppearance,
  classId: string,
  selection: Readonly<Record<string, string>>,
): AppearanceSlotRow[] {
  const complete = completeSelection(meta, classId, selection);
  const rows: AppearanceSlotRow[] = [];
  const body = bodyOf(meta, complete);
  for (const [index, slot] of meta.appearance.slots.entries()) {
    const all = offeredOptions(slot, classId);
    const options = index === 0 ? all : offeredOptions(slot, classId, body);
    if (options.length === 0 || (options.length === 1 && all.length > 1)) continue;
    rows.push({
      id: slot.id,
      kind: slot.kind,
      nameKey: slot.nameKey,
      swatches: slot.kind === 'tint',
      options: options.map((option) => ({
        id: option.id,
        nameKey: option.nameKey,
        color: slot.kind === 'tint' && option.color ? option.color : null,
        selected: complete[slot.id] === option.id,
      })),
    });
  }
  return rows;
}

/** M4.14: the visual groups of the picker, divided by thin lines (docs/milestones/M4.14.md §5.3). */
const SLOT_GROUPS: readonly (readonly string[])[] = [
  ['body', 'skin'],
  ['hair', 'hair_color', 'beard'],
  ['outfit_color'],
];

/**
 * M4.14: the rows split into body, hair and clothing, each in catalog order; a slot this client does
 * not know goes to the last group. Empty groups are left out. Presentation only: ids, options and the
 * wire order stay the catalog's.
 */
export function appearanceGroups(rows: readonly AppearanceSlotRow[]): AppearanceSlotRow[][] {
  const groups: AppearanceSlotRow[][] = SLOT_GROUPS.map(() => []);
  for (const row of rows) {
    const known = SLOT_GROUPS.findIndex((ids) => ids.includes(row.id));
    groups[known >= 0 ? known : SLOT_GROUPS.length - 1]?.push(row);
  }
  return groups.filter((group) => group.length > 0);
}

/** M4.14: equal chip columns of a row: a pair shares the width, more options stand in threes. */
export function chipColumns(optionCount: number): 2 | 3 {
  return optionCount <= 2 ? 2 : 3;
}
