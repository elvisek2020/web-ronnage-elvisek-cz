/**
 * Pure mapping from a character's class + appearance selection to what the renderer draws
 * (M4.3 §7.3): body model, part models (outfit, hair, beard), tints per mesh role, gear with its
 * mount and the attack clip. Everything comes from the baked render catalog; without a catalog
 * (bundle without M4.3 parts, unit tests) the look carries only colours for the procedural figure.
 */
import type {
  CharacterClip,
  CharacterVisuals,
  ClipRef,
  GearMount,
  ItemCatalog,
  TintTarget,
} from '@ronnage/content-schema';
import { decodeAppearance } from '@ronnage/protocol';
import {
  appearanceRulesOf,
  resolveAppearance,
  type Appearance,
  type AppearanceRules,
} from '@ronnage/shared';
import type { RenderCatalog } from '../assets/catalog';
import { multiplyColors } from './colors';
import { wornKey, type WornPieces } from './wardrobe/pieces';
import type { WornLook } from './wardrobe/worn-parts';

export { multiplyColors };

/** Default colours of a look without catalog data (match the pre-M4.3 figure). */
export const DEFAULT_SKIN_COLOR = '#e2c29f';
export const DEFAULT_HAIR_COLOR = '#4b3526';
export const DEFAULT_OUTFIT_TINT = '#ffffff';

export interface GearPiece {
  readonly assetId: string;
  readonly mount: GearMount;
  /** P2: colour over its painted one (`item.dye`, `#rrggbb`). */
  readonly dye?: string;
}

export interface CharacterLook {
  readonly classId: string;
  /** Class colour `#rrggbb` (procedural fallback, nameplate swatch). */
  readonly classColor: string;
  /** Resolved selection (every slot of the catalog). */
  readonly appearance: Appearance;
  /** Body model asset id (skeleton owner), null = procedural only. */
  readonly body: string | null;
  /** Skinned parts re-bound to the body skeleton: outfit first, then hair/beard (slot order). */
  readonly parts: readonly string[];
  /**
   * M6.5: the pieces of its clothes; then `parts` holds no outfit. Absent = the outfit of the class.
   */
  readonly worn?: WornLook;
  /** Asset ids that must load for the model to be shown (body + outfit parts). */
  readonly required: readonly string[];
  readonly tints: Readonly<Record<TintTarget, string>>;
  readonly gear: readonly GearPiece[];
  readonly attackClip: 'attack_melee' | 'attack_cast';
  /** R2.2: clips beyond those of its class (`act:<name>`); under `attack` its plain blow. A missing one is left out. */
  readonly acts?: Readonly<Record<string, ClipRef>>;
  /** The procedural fallback draws a hair cap (a hair part is chosen). */
  readonly hasHair: boolean;
  /** HN: nobody is in the clothes: no head, no hair, only what is worn. Needs `worn`. */
  readonly headless?: true;
}

const rulesCache = new WeakMap<RenderCatalog, AppearanceRules>();

/** Appearance rules built from the render catalog (cached per catalog object). */
export function rulesOfCatalog(catalog: RenderCatalog): AppearanceRules {
  let rules = rulesCache.get(catalog);
  if (!rules) {
    rules = appearanceRulesOf({
      appearance: catalog.appearance,
      classes: Object.fromEntries(
        Object.entries(catalog.classes).map(([id, appearance]) => [id, { appearance }]),
      ),
    });
    rulesCache.set(catalog, rules);
  }
  return rules;
}

/**
 * M5: gear asset ids from the equipped items (`PlayerState.weapon/offhand` → item catalog
 * `visual`). `null` = nothing in that hand; `undefined` = the class default (lobby preview, and an
 * equipped item without its own model).
 */
export interface EquippedGear {
  readonly weapon?: string | null;
  readonly offhand?: string | null;
  /** P2: `item.dye` of what is in that hand. */
  readonly dyes?: Readonly<Partial<Record<'weapon' | 'offhand', string>>>;
}

/**
 * M5: the gear of a world figure from `PlayerState.weapon` / `offhand` (item ids): '' = nothing in
 * that hand, an item with a `visual` = that model, an item without one (or unknown to this build)
 * = the class default.
 */
export function equippedGearOf(
  weapon: string,
  offhand: string,
  catalog: ItemCatalog | null,
): EquippedGear {
  const entryOf = (itemId: string) =>
    catalog && Object.hasOwn(catalog.items, itemId) ? catalog.items[itemId] : undefined;
  const visualOf = (itemId: string) =>
    itemId === '' ? null : (entryOf(itemId)?.visual ?? undefined);
  const dyeOf = (itemId: string) => (entryOf(itemId)?.visual ? entryOf(itemId)?.dye : undefined);
  const dyes = {
    ...(dyeOf(weapon) ? { weapon: dyeOf(weapon) } : {}),
    ...(dyeOf(offhand) ? { offhand: dyeOf(offhand) } : {}),
  };
  return {
    ...{ weapon: visualOf(weapon), offhand: visualOf(offhand) },
    ...(Object.keys(dyes).length > 0 ? { dyes } : {}),
  };
}

const DEFAULT_MOUNTS: Record<'weapon' | 'offhand', GearMount> = {
  weapon: { socket: 'hand_r', position: [0, 0, 0], rotation_deg: [0, 0, 0], scale: 1 },
  offhand: { socket: 'hand_l', position: [0, 0, 0], rotation_deg: [0, 0, 0], scale: 1 },
};

/** The mount in the hand of a body. Pure. */
export function mountFor(mount: GearMount, body: string | undefined): GearMount {
  const { by_body: byBody, ...common } = mount;
  const own = byBody && body !== undefined && Object.hasOwn(byBody, body) ? byBody[body] : null;
  if (!own) return common;
  return {
    ...common,
    ...(own.position ? { position: own.position } : {}),
    ...(own.rotation_deg ? { rotation_deg: own.rotation_deg } : {}),
    ...(own.hang ? { hang: own.hang } : {}),
  };
}

/**
 * Resolves a selection (object from HTTP/meta or an encoded `PlayerState.appearance` string) for
 * `classId`. Never throws; unknown slots/options fall back to the class defaults. M5: `equipped`
 * replaces the class default gear per hand (world figures; the lobby passes nothing). M6.5: `worn`
 * replaces the outfit of the class (`piecesOf`); null or absent = that outfit.
 */
export function resolveLook(
  catalog: RenderCatalog | null,
  classId: string,
  classColor: string,
  selection: unknown,
  equipped?: EquippedGear,
  worn: WornPieces | null = null,
): CharacterLook {
  const source = typeof selection === 'string' ? decodeAppearance(selection) : selection;
  if (!catalog) {
    return {
      classId,
      classColor,
      appearance: {},
      body: null,
      parts: [],
      required: [],
      tints: { skin: DEFAULT_SKIN_COLOR, hair: DEFAULT_HAIR_COLOR, outfit: DEFAULT_OUTFIT_TINT },
      gear: [],
      attackClip: 'attack_melee',
      hasHair: false,
    };
  }
  const rules = rulesOfCatalog(catalog);
  const appearance = resolveAppearance(source, rules, classId);
  const classVisual = Object.hasOwn(catalog.classes, classId)
    ? catalog.classes[classId]
    : undefined;
  const tints: Record<TintTarget, string> = {
    skin: DEFAULT_SKIN_COLOR,
    hair: DEFAULT_HAIR_COLOR,
    outfit: DEFAULT_OUTFIT_TINT,
  };
  let body: string | null = null;
  let bodyOption: string | undefined;
  const extraParts: string[] = [];
  const partsOf: Record<'hair' | 'beard', string[]> = { hair: [], beard: [] };
  let hasHair = false;

  for (const slot of catalog.appearance.slots) {
    const optionId = appearance[slot.id];
    const option = catalog.appearance.options[slot.id]?.find((o) => o.id === optionId);
    if (!option) continue;
    if (slot.kind === 'body') {
      body = option.model ?? null;
      bodyOption = option.id;
    } else if (slot.kind === 'tint') {
      if (slot.target && option.color) tints[slot.target] = option.color;
    } else {
      const parts =
        (bodyOption !== undefined ? option.parts_by_body?.[bodyOption] : undefined) ??
        option.parts ??
        [];
      extraParts.push(...parts);
      if (slot.id === 'hair' || slot.id === 'beard') partsOf[slot.id].push(...parts);
      if (slot.id === 'hair' && parts.length > 0) hasHair = true;
    }
  }

  const outfits = catalog.appearance.outfits;
  const outfit =
    (classVisual && Object.hasOwn(outfits, classVisual.outfit)
      ? outfits[classVisual.outfit]
      : undefined) ?? Object.values(outfits)[0];
  const outfitParts =
    (bodyOption !== undefined ? outfit?.parts_by_body[bodyOption] : undefined) ??
    Object.values(outfit?.parts_by_body ?? {})[0] ??
    [];

  const gear: GearPiece[] = [];
  const mounts = catalog.visuals.characters.gear;
  for (const [slot, classAsset] of [
    ['weapon', classVisual?.weapon],
    ['offhand', classVisual?.offhand],
  ] as const) {
    const chosen = equipped?.[slot];
    const assetId = chosen === undefined ? classAsset : chosen;
    if (assetId === undefined || assetId === null) continue;
    const mount = Object.hasOwn(mounts, assetId)
      ? mounts[assetId as keyof typeof mounts]
      : undefined;
    const dye = equipped?.dyes?.[slot];
    gear.push({
      ...{ assetId, mount: mount ? mountFor(mount, bodyOption) : DEFAULT_MOUNTS[slot] },
      ...(dye ? { dye } : {}),
    });
  }

  const dressed: WornLook | null =
    worn && bodyOption !== undefined ? { ...worn, body: bodyOption, ...partsOf } : null;

  return {
    classId,
    classColor,
    appearance,
    body,
    parts: dressed ? extraParts : [...outfitParts, ...extraParts],
    ...(dressed ? { worn: dressed } : {}),
    required: body === null ? [] : [body, ...(dressed ? [] : outfitParts)],
    tints,
    gear,
    attackClip: classVisual?.attack_anim === 'cast' ? 'attack_cast' : 'attack_melee',
    hasHair,
  };
}

/** Identity of the models a look needs (equal keys = only tints differ, update in place). */
export function lookModelKey(look: CharacterLook): string {
  const worn = look.worn ? ['|', wornKey(look.worn)] : [];
  return [
    look.body ?? '-',
    ...look.parts,
    '|',
    ...look.gear.map((g) => g.assetId + (g.dye ?? '')),
    ...worn,
    ...(look.headless ? ['headless'] : []),
  ].join(',');
}

/**
 * The clip ref drawing logical clip `clip` for class `classId` (M4.3.1 §6.2):
 * `animation_overrides[classId][clip]` when set, else the shared `animations[clip]`. Pure.
 */
export function resolveClipRef(
  visuals: Pick<CharacterVisuals, 'animations' | 'animation_overrides'>,
  classId: string,
  clip: CharacterClip,
): ClipRef {
  const overrides = visuals.animation_overrides;
  const own =
    overrides && Object.hasOwn(overrides, classId)
      ? overrides[classId as keyof typeof overrides]?.[clip]
      : undefined;
  return own ?? visuals.animations[clip];
}

/**
 * Clip refs to try for a logical clip, best first: the class override (if any), then the shared
 * clip (so a missing override clip or a failed override asset falls back). Pure.
 */
export function clipRefCandidates(
  visuals: Pick<CharacterVisuals, 'animations' | 'animation_overrides'>,
  classId: string,
  clip: CharacterClip,
): readonly ClipRef[] {
  const resolved = resolveClipRef(visuals, classId, clip);
  const shared = visuals.animations[clip];
  return resolved === shared || (resolved.asset === shared.asset && resolved.clip === shared.clip)
    ? [shared]
    : [resolved, shared];
}
