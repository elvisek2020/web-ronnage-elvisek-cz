/**
 * Character customisation catalog (M4.3, docs/milestones/M4.3.md §5.1, ADR 0015):
 * `content/appearance.yaml` → `ContentBundle.appearance`. The player picks one option per slot
 * on the character creation screen; the server validates the choice against this catalog
 * (`validateAppearance` in @ronnage/shared), stores the resolved `slot -> option` map in
 * `character.appearance` and projects it as `PlayerState.appearance` (encoded, @ronnage/protocol
 * `encodeAppearance`). The client maps options to model parts and colours.
 *
 * Ids are stored in the database: never rename or remove an option, mark it `deprecated: true`
 * instead (hidden in the UI, still resolvable). Cross-references (assets, classes, i18n, class
 * defaults, encoded length) are checked by tools/content-build.
 */
import { z } from 'zod';
import { ClassId, HexColor, I18nKey, contentId } from './common';

/** Reference to a shipped asset of `content/assets.yaml` (`asset.<snake_case>`). */
export const AssetId = contentId('asset');
export type AssetId = z.output<typeof AssetId>;

/** Longest slot or option id (also the wire limit, `PROTOCOL_LIMITS.maxAppearanceIdLength`). */
export const APPEARANCE_ID_MAX_LENGTH = 32;
/** Most slots a catalog may define (`PROTOCOL_LIMITS.maxAppearanceSlots`). */
export const APPEARANCE_MAX_SLOTS = 12;

/** Slot or option id: snake_case, at most APPEARANCE_ID_MAX_LENGTH characters. */
export const AppearanceId = z
  .string()
  .max(APPEARANCE_ID_MAX_LENGTH)
  .regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must be snake_case');
export type AppearanceId = z.output<typeof AppearanceId>;

/**
 * What a slot changes:
 * - `body`: the base body (option `model`: skeleton + head GLB). Exactly one, the first slot.
 *   Other options may vary their parts by the chosen body option (`parts_by_body`).
 * - `part`: extra meshes on the skeleton (hair, beard). An option without parts means "none".
 * - `tint`: a colour multiplied into every mesh of `target` role (`MESH_ROLES`).
 */
export const APPEARANCE_SLOT_KINDS = ['body', 'part', 'tint'] as const;
export type AppearanceSlotKind = (typeof APPEARANCE_SLOT_KINDS)[number];

/**
 * Mesh roles of character model parts. The asset pipeline writes the role of every mesh into the
 * glTF node `extras.role` (three.js: `object.userData.role`); the client tints by role and never by
 * mesh name. `gear` = weapons and shields (never tinted). `armour` (M6.5) = a piece of a worn set, drawn
 * with the atlas of its class; only the triangles of `extras.dye` take the outfit colour.
 */
export const MESH_ROLES = ['skin', 'eyes', 'hair', 'outfit', 'gear', 'armour'] as const;
export type MeshRole = (typeof MESH_ROLES)[number];

/** Roles a `tint` slot may target. */
export const TINT_TARGETS = ['skin', 'hair', 'outfit'] as const satisfies readonly MeshRole[];
export type TintTarget = (typeof TINT_TARGETS)[number];

export const AppearanceSlotSchema = z
  .strictObject({
    id: AppearanceId,
    kind: z.enum(APPEARANCE_SLOT_KINDS),
    /** Label of the slot row on the creation screen, e.g. `ui.appearance.slot.hair`. */
    name_key: I18nKey,
    /** `tint` only (required there): which mesh role the colour applies to. */
    target: z.enum(TINT_TARGETS).optional(),
  })
  .superRefine((slot, ctx) => {
    if (slot.kind === 'tint' && slot.target === undefined) {
      ctx.addIssue({ code: 'custom', path: ['target'], message: 'tint slots need a target' });
    }
    if (slot.kind !== 'tint' && slot.target !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['target'], message: 'only tint slots have a target' });
    }
  });
export type AppearanceSlot = z.output<typeof AppearanceSlotSchema>;

/**
 * One choice of a slot. Which fields are allowed depends on the slot kind (content-build checks):
 * `body` → `model` (required); `part` → `parts` and/or `parts_by_body` (both absent = none);
 * `tint` → `color` (required).
 */
export const AppearanceOptionSchema = z.strictObject({
  id: AppearanceId,
  /** Neutral Czech name, e.g. `appearance.hair.long`. */
  name_key: I18nKey,
  /** Only these classes may pick the option; absent = every class. */
  classes: z.array(ClassId).min(1).optional(),
  /**
   * Only these body options may have it (a beard belongs to a man); absent = every body. Whoever stored it with another body is
   * drawn without it (`resolveAppearance`), so old characters need no migration. Not for the `body` slot itself.
   */
  bodies: z.array(AppearanceId).min(1).optional(),
  /** Hidden on the creation screen but still valid for stored characters (never delete ids). */
  deprecated: z.boolean().default(false),
  /** `body`: base body GLB (skeleton, head, eyes, eyebrows), an `asset.*` of kind `model`. */
  model: AssetId.optional(),
  /** `part`: model parts used with every body. */
  parts: z.array(AssetId).min(1).optional(),
  /** `part`: body option id -> model parts (overrides `parts` for that body). */
  parts_by_body: z.record(AppearanceId, z.array(AssetId).min(1)).optional(),
  /** `tint`: colour multiplied into the target role's material colour. */
  color: HexColor.optional(),
});
export type AppearanceOption = z.output<typeof AppearanceOptionSchema>;

/**
 * Clothing set of a class (class `appearance.outfit` names it). Parts per body option; every
 * non-deprecated body option needs an entry (content-build). Paid outfit packs (armour, robe)
 * become new entries here, later possibly a `part` slot.
 */
export const OutfitSchema = z.strictObject({
  parts_by_body: z.record(AppearanceId, z.array(AssetId).min(1)),
});
export type Outfit = z.output<typeof OutfitSchema>;

export const AppearanceCatalogSchema = z.strictObject({
  /** Order = UI order = canonical order of the encoded wire string. */
  slots: z.array(AppearanceSlotSchema).min(1).max(APPEARANCE_MAX_SLOTS),
  /** Slot id -> options (UI order). */
  options: z.record(AppearanceId, z.array(AppearanceOptionSchema).min(1)),
  /** Outfit id -> parts. */
  outfits: z.record(AppearanceId, OutfitSchema),
});
export type AppearanceCatalog = z.output<typeof AppearanceCatalogSchema>;

/** Class `appearance` (M4.3; `color` existed since M1). */
export const ClassAppearanceSchema = z.strictObject({
  /** `#rrggbb`: nameplate swatch, UI and the tint of the procedural fallback figure. */
  color: HexColor,
  /** Key of `appearance.outfits`. */
  outfit: AppearanceId,
  /** Held in the right hand (`gear` entry of content/visuals/characters.yaml gives the socket). */
  weapon: AssetId.optional(),
  /** Held in the left hand (shield). */
  offhand: AssetId.optional(),
  /** Which attack clip the auto-attack plays (`melee` → `attack_melee`, `cast` → `attack_cast`). */
  attack_anim: z.enum(['melee', 'cast']),
  /** Slot id -> option id picked for a new character of the class (and for characters without a stored choice). */
  defaults: z.record(AppearanceId, AppearanceId),
});
export type ClassAppearance = z.output<typeof ClassAppearanceSchema>;
