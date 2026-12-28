/**
 * Character appearance rules (M4.3, docs/milestones/M4.3.md §5.2, ADR 0015). Pure: the server
 * validates `POST /api/characters` and resolves stored rows with it, the client resolves other
 * players' `PlayerState.appearance` and the creation screen's choices with it. Content (the
 * catalog and the class defaults) comes in as `AppearanceRules`, built either from the content
 * bundle (`appearanceRulesOf`) or by the client from `/api/meta`.
 */
import type { AppearanceCatalog, ClassAppearance } from '@ronnage/content-schema';

/** A selection: slot id -> option id. */
export type Appearance = Record<string, string>;

export interface AppearanceRuleOption {
  readonly id: string;
  /** Only these classes may pick it; absent = every class. */
  readonly classes?: readonly string[] | undefined;
  /** Only these options of the body (the first slot) may have it; absent = every body. */
  readonly bodies?: readonly string[] | undefined;
  /** Not offered for new characters; still valid when stored. */
  readonly deprecated?: boolean | undefined;
}

export interface AppearanceRules {
  /** Catalog order (= canonical wire order). */
  readonly slots: readonly {
    readonly id: string;
    readonly options: readonly AppearanceRuleOption[];
  }[];
  /** Class id -> default selection of a new character. */
  readonly defaults: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

/** Rules from the content bundle (server, tools). */
export function appearanceRulesOf(content: {
  readonly appearance: AppearanceCatalog;
  readonly classes: Readonly<Record<string, { readonly appearance: ClassAppearance }>>;
}): AppearanceRules {
  return {
    slots: content.appearance.slots.map((slot) => ({
      id: slot.id,
      options: (content.appearance.options[slot.id] ?? []).map((option) => ({
        id: option.id,
        classes: option.classes,
        bodies: option.bodies,
        deprecated: option.deprecated,
      })),
    })),
    defaults: Object.fromEntries(
      Object.entries(content.classes).map(([classId, value]) => [
        classId,
        value.appearance.defaults,
      ]),
    ),
  };
}

/** Slot ids in catalog order (pass to `encodeAppearance` of @ronnage/protocol). */
export function appearanceSlotOrder(rules: AppearanceRules): string[] {
  return rules.slots.map((slot) => slot.id);
}

function allowedFor(option: AppearanceRuleOption, classId: string): boolean {
  return option.classes === undefined || option.classes.includes(classId);
}

/** Whether somebody with the body `bodyId` may have the option (`undefined` = no body chosen yet: yes). */
export function fitsBody(
  option: Pick<AppearanceRuleOption, 'bodies'>,
  bodyId: string | undefined,
): boolean {
  return option.bodies === undefined || bodyId === undefined || option.bodies.includes(bodyId);
}

/** The body of a look that is being put together: the first slot of the catalog, decided before all others. */
const bodyOf = (rules: AppearanceRules, look: Appearance): string | undefined => {
  const first = rules.slots[0]?.id;
  return first === undefined ? undefined : look[first];
};

/**
 * The option a new character of `classId` with the body `bodyId` gets in `slot` (class default, else the first offered one).
 */
function defaultOption(
  rules: AppearanceRules,
  slot: AppearanceRules['slots'][number],
  classId: string,
  bodyId: string | undefined,
): string | undefined {
  const preferred = rules.defaults[classId]?.[slot.id];
  const offered = (option: AppearanceRuleOption) =>
    !option.deprecated && allowedFor(option, classId) && fitsBody(option, bodyId);
  if (preferred !== undefined && slot.options.some((o) => o.id === preferred && offered(o))) {
    return preferred;
  }
  return (slot.options.find(offered) ?? slot.options[0])?.id;
}

/** Every slot set to its default for `classId` (catalog order). */
export function defaultAppearance(rules: AppearanceRules, classId: string): Appearance {
  const result: Appearance = {};
  for (const slot of rules.slots) {
    const option = defaultOption(rules, slot, classId, bodyOf(rules, result));
    if (option !== undefined) result[slot.id] = option;
  }
  return result;
}

export type ValidateAppearanceResult =
  { ok: true; appearance: Appearance } | { ok: false; slot?: string };

/**
 * Checks a requested selection for a new character of `classId`: every given slot must exist and
 * name an offered option (not deprecated, allowed for the class). Missing slots take the class
 * defaults. An option that does not go with the chosen body is no error, the character gets what goes with it. Returns the complete
 * selection in catalog order.
 */
export function validateAppearance(
  requested: Readonly<Record<string, string>> | undefined,
  rules: AppearanceRules,
  classId: string,
): ValidateAppearanceResult {
  if (requested !== undefined && (typeof requested !== 'object' || requested === null)) {
    return { ok: false };
  }
  const slots = new Map(rules.slots.map((slot) => [slot.id, slot]));
  for (const [slotId, optionId] of Object.entries(requested ?? {})) {
    const slot = slots.get(slotId);
    if (!slot) return { ok: false, slot: slotId };
    const option = slot.options.find((candidate) => candidate.id === optionId);
    if (!option || option.deprecated || !allowedFor(option, classId)) {
      return { ok: false, slot: slotId };
    }
  }
  const appearance: Appearance = {};
  for (const slot of rules.slots) {
    const chosen =
      requested !== undefined && Object.hasOwn(requested, slot.id) ? requested[slot.id] : undefined;
    const body = bodyOf(rules, appearance);
    const fits = slot.options.some(({ id, bodies }) => id === chosen && fitsBody({ bodies }, body));
    const option = fits ? chosen : defaultOption(rules, slot, classId, body);
    if (option !== undefined) appearance[slot.id] = option;
  }
  return { ok: true, appearance };
}

/**
 * Resolves a stored or received selection (DB jsonb, decoded `PlayerState.appearance`, anything)
 * for `classId`. Never throws: unknown slots are dropped, unknown or disallowed options and missing
 * slots fall back to the class default, so does what does not go with the body; deprecated options stay (they were valid when
 * chosen).
 */
export function resolveAppearance(
  stored: unknown,
  rules: AppearanceRules,
  classId: string,
): Appearance {
  const source =
    typeof stored === 'object' && stored !== null && !Array.isArray(stored)
      ? (stored as Record<string, unknown>)
      : {};
  const result: Appearance = {};
  for (const slot of rules.slots) {
    const value = Object.hasOwn(source, slot.id) ? source[slot.id] : undefined;
    const body = bodyOf(rules, result);
    const kept =
      typeof value === 'string' &&
      slot.options.some(
        (option) => option.id === value && allowedFor(option, classId) && fitsBody(option, body),
      );
    const option = kept ? value : defaultOption(rules, slot, classId, body);
    if (option !== undefined) result[slot.id] = option;
  }
  return result;
}
