/**
 * M6 (docs/milestones/M6.md §4.3, §11): what a person of the world (`NpcGuideEntry`) is drawn with.
 * The same body, hair and outfit models as the players, but the clothes take the person's own colour
 * (`look.color`) instead of one of the six outfit colours of the creation screen, so twenty people do
 * not share six dresses. `outfit_color: natural` keeps the colours of the texture.
 *
 * Tools and blades hang on the belt or the back (`STOWED`), as a craftsman carries them; long shafts
 * stand on the ground beside the free hand, a shield stays on the arm of who has it free. Pure; the figure itself is `npc-figure.ts`.
 */
import type { NpcClip, NpcGuideEntry, NpcIdle } from '@ronnage/content-schema';
import type { RenderCatalog } from '../assets/catalog';
import type { Garment } from './garments';
import {
  DEFAULT_HAIR_COLOR,
  DEFAULT_OUTFIT_TINT,
  DEFAULT_SKIN_COLOR,
  resolveLook,
  type CharacterLook,
} from './appearance-render';

/** A tool on a bone: position (m) and Euler angles XYZ (deg) in the space of the bone. */
export interface PersonGear {
  readonly assetId: string;
  readonly bone: string;
  readonly position: readonly [number, number, number];
  readonly rotationDeg: readonly [number, number, number];
  readonly scale: number;
  /**
   * Stands upright on the ground beside the hand instead of following it (walking staff, spear): the
   * fist slides along the shaft while the person breathes.
   */
  readonly upright?: boolean;
}

export interface PersonLook {
  /** Body, parts, required files and tints; `gear` and the class fields are unused. */
  readonly character: CharacterLook;
  /** Cloth of the outfit above and below the waist, null = the colours of the texture. */
  readonly shirt: string | null;
  readonly legs: string | null;
  readonly wear: readonly Garment[];
  readonly gear: readonly PersonGear[];
  readonly idle: NpcIdle;
  /** A lit lantern in the raised right hand (idle `lantern`). */
  readonly lantern: boolean;
}

type Mount = Omit<PersonGear, 'assetId'>;

const back = (
  position: readonly [number, number, number],
  rotationDeg: readonly [number, number, number],
): Mount => ({ bone: 'spine_03', position, rotationDeg, scale: 1 });

/**
 * Where a tool hangs while the hands are busy, by asset id. Bone space of the shared skeleton:
 * `spine_03` +Y runs up the back, +Z out of the chest; `pelvis` the same at the hips.
 */
const STOWED: Readonly<Record<string, Mount>> = {
  'asset.weapon_cudgel': {
    bone: 'pelvis',
    position: [-0.2, 0.02, 0.02],
    rotationDeg: [172, 0, 6],
    scale: 0.85,
  },
  'asset.weapon_axe': back([0.02, -0.12, -0.17], [0, 90, 28]),
  'asset.weapon_sword': {
    bone: 'pelvis',
    position: [0.2, 0.06, 0.06],
    rotationDeg: [205, 0, 0],
    scale: 0.92,
  },
  'asset.weapon_war_hammer': back([0.02, -0.18, -0.19], [0, 0, 32]),
  'asset.weapon_spear': back([0.02, -0.1, -0.17], [0, 0, 24]),
  'asset.shield_heater': back([0, 0.02, -0.16], [0, 180, 0]),
  'asset.shield_round': back([0, 0.02, -0.16], [0, 180, 0]),
};

/** Long shafts people lean on; a lantern in the right hand sends them to the left one. */
const LONG_SHAFTS: ReadonlySet<string> = new Set([
  'asset.staff',
  'asset.staff_rune',
  'asset.staff_walk',
  'asset.weapon_spear',
]);

/** Trousers of people whose content names none: worn, earthy, never the colour of the shirt. */
export const LEG_TONES = [
  '#4f4236',
  '#5d5344',
  '#3f4348',
  '#6a5a43',
  '#48463c',
  '#574238',
] as const;

/** Stable value 0–1 of a content id (trousers, phase of the loops). */
export function variationOf(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i += 1) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return ((hash >>> 0) % 1000) / 1000;
}

/** Clip of the standing loop, null = the plain idle of the players. */
export function idleClipOf(idle: NpcIdle): NpcClip | null {
  if (idle === 'fold_arms') return 'npc_fold_arms';
  return idle === 'lantern' ? 'npc_lantern' : null;
}

/** Resolves a person against the render catalog (null = colours of the procedural figure only). */
export function resolvePersonLook(
  catalog: RenderCatalog | null,
  entry: Pick<NpcGuideEntry, 'id' | 'look' | 'idle'>,
): PersonLook {
  const { look, idle } = entry;
  const natural = look.appearance.outfit_color === 'natural';
  const tone = LEG_TONES[Math.floor(variationOf(entry.id) * LEG_TONES.length)] ?? LEG_TONES[0];
  const clothes = {
    shirt: natural ? null : look.color,
    legs: natural ? null : (look.legs ?? tone),
  };
  const base = resolveLook(catalog, '', look.color, look.appearance, {
    weapon: look.weapon,
    offhand: look.offhand,
  });
  const lantern = idle === 'lantern';
  if (!catalog) {
    return {
      character: {
        ...base,
        tints: { skin: DEFAULT_SKIN_COLOR, hair: DEFAULT_HAIR_COLOR, outfit: DEFAULT_OUTFIT_TINT },
      },
      ...clothes,
      wear: [],
      gear: [],
      idle,
      lantern,
    };
  }
  const outfits = catalog.appearance.outfits;
  const outfit = Object.hasOwn(outfits, look.outfit) ? outfits[look.outfit] : undefined;
  const worn = outfit?.parts_by_body[base.appearance.body ?? ''] ?? [];
  // `resolveLook` puts the parts of the class outfit first; a person has an outfit of its own.
  const extra = base.parts.filter((id) => !base.required.includes(id));
  const lite = (id: string) => (Object.hasOwn(catalog.assets, `${id}_lite`) ? `${id}_lite` : id);
  const body = base.body === null ? null : lite(base.body);
  const parts = (worn.length > 0 ? [...worn, ...extra] : base.parts).map(lite);
  const busy = idle === 'fold_arms';
  const gear = base.gear.map(({ assetId, mount }): PersonGear => {
    const slot = mount.socket === 'hand_r' ? 0 : 1;
    const held = { bone: mount.socket, position: mount.position, rotationDeg: mount.rotation_deg };
    if (LONG_SHAFTS.has(assetId) && !busy) {
      const bone = lantern ? 'hand_l' : 'hand_r';
      return { assetId, ...held, bone, scale: 1, upright: true };
    }
    // Nobody greets a customer with a drawn blade; only a shield stays on the arm.
    const stowed = busy || lantern || slot === 0 ? STOWED[assetId] : undefined;
    return stowed ? { assetId, ...stowed } : { assetId, ...held, scale: mount.scale };
  });
  return {
    character: {
      ...base,
      body,
      parts,
      required: body === null ? [] : [body, ...worn.map(lite)],
      // The cloth is coloured in the merge (`shirt`, `legs`); this is the procedural figure.
      tints: { ...base.tints, outfit: DEFAULT_OUTFIT_TINT },
      gear: [],
    },
    ...clothes,
    wear: look.wear.map(({ piece, color }) => ({ piece, color: color ?? base.tints.hair })),
    gear,
    idle,
    lantern,
  };
}
