/**
 * M6 (docs/milestones/M6.md §4.1): the people of every zone, baked into the client build as
 * `__NPC_GUIDE__` (apps/client/vite.config.ts): figures, plates, minimap, atlas and the shop windows
 * need them. Presentation data only: the server decides everything and never reads it. Pure, no I/O.
 */
import type { AppearanceCatalog } from './appearance';
import type {
  Npc,
  NpcCompanion,
  NpcGarment,
  NpcIdle,
  NpcKit,
  NpcLook,
  NpcPlacement,
  NpcRole,
  NpcRules,
  ShopRules,
  WalkAnimal,
} from './npcs';
import type { BranchesContent } from './branches';
import type { ChestRules } from './chest';
import type { BuckleRules } from './schemas';
import type { WalkPlan } from './walks';

export interface NpcGuideLook {
  /** Key of `appearance.outfits`. */
  outfit: string;
  /** `#rrggbb` of the clothes and of the procedural figure. */
  color: string;
  /** Trousers, null = chosen by the client. */
  legs: string | null;
  /** Pieces over the outfit; a null colour is the hair colour. */
  wear: { piece: NpcGarment; color: string | null }[];
  /** Every slot of the appearance catalog → option (missing ones filled in). */
  appearance: Record<string, string>;
  /** Asset ids in the hands, null = empty. */
  weapon: string | null;
  offhand: string | null;
}

/** M6.5: who walks behind somebody, `behindM` metres further back on the same path. */
export type NpcGuideCompanion =
  | { kind: 'animal'; model: WalkAnimal; behindM: number }
  | { kind: 'person'; look: NpcGuideLook; behindM: number };

/** M6.5: somebody who walks. `x`, `z` and `heading` of the entry are its first stop. */
export interface NpcGuideWalk {
  /** The same data as in the bundle of the server: both sides ask `walkPoseAt` (@ronnage/shared) about it. */
  plan: WalkPlan;
  /** Where it can be met („mezi Lipovcem a Smolnou hutí“). */
  nameKey: string;
  /** Stop id → name of the place. */
  stopKeys: Record<string, string>;
  companion: NpcGuideCompanion | null;
}

export interface NpcGuideEntry {
  id: string;
  nameKey: string;
  role: NpcRole;
  roleKey: string;
  x: number;
  z: number;
  /** Home heading (radians, 0 = +Z, a quarter turn = +X). */
  heading: number;
  look: NpcGuideLook;
  idle: NpcIdle;
  kit: NpcKit;
  /** Has a shop (minimap, atlas, plate icon). */
  sells: boolean;
  /** M6.5: keeps the chests (the chest itself, sign on the atlas and the plate); absent = no, or `balance.chest` is off. */
  chest?: true;
  /** V3 (ADR 0097): tempers buckles; absent = no, or `balance.buckles` is off. */
  buckles?: true;
  /** R3: teaches the buttons of an answer; absent = no, or the content asks nobody (`branches.question`). */
  answers?: true;
  /** M6.5: absent = stands for good. */
  walk?: NpcGuideWalk;
  /** P4: stands there only for whoever has finished a quest, or has not (`isPlacedFor` of @ronnage/shared). Two rows may have one `id`. */
  when?: { quest_done?: string; quest_open?: string };
}

export interface NpcGuide {
  rules: {
    talkRangeM: number;
    approachMaxM: number;
    leaveRangeM: number;
    promptRangeM: number;
  };
  shop: {
    maxBuyQty: number;
    buybackSlots: number;
    confirmPriceShare: number;
  };
  /** Zone id → its people in content order (an index is stable within one build). */
  zones: Record<string, NpcGuideEntry[]>;
}

/** The parts of a content bundle `npcGuideOf` reads. */
export interface NpcGuideSource {
  npcs: Readonly<Record<string, Npc>>;
  zones: Readonly<Record<string, { readonly npcs: readonly NpcPlacement[] }>>;
  appearance: AppearanceCatalog;
  balance: {
    npc: NpcRules;
    shop: ShopRules;
    chest?: Pick<ChestRules, 'enabled'> | undefined;
    buckles?: Pick<BuckleRules, 'enabled'> | undefined;
  };
  walks?: Readonly<Record<string, WalkPlan>> | undefined;
  branches?: Pick<BranchesContent, 'question'> | undefined;
}

/** Heading from the NPC towards its `face` point (0 when both are the same point). */
export function npcHeading(placement: NpcPlacement): number {
  return Math.atan2(placement.face.x - placement.x, placement.face.z - placement.z);
}

/** Every slot with its option; M6.3: also for the townsfolk of `visuals.world`. */
export function npcGuideLookOf(look: NpcLook, catalog: AppearanceCatalog): NpcGuideLook {
  const appearance: Record<string, string> = {};
  for (const slot of catalog.slots) {
    const options = catalog.options[slot.id] ?? [];
    const chosen = look.appearance[slot.id];
    const option = chosen ?? options.find((entry) => !entry.deprecated)?.id;
    if (option !== undefined) appearance[slot.id] = option;
  }
  return {
    outfit: look.outfit,
    color: look.color,
    legs: look.legs ?? null,
    wear: (look.wear ?? []).map(({ piece, color }) => ({ piece, color: color ?? null })),
    appearance,
    weapon: look.weapon ?? null,
    offhand: look.offhand ?? null,
  };
}

function walkOf(
  { npc, route }: NpcPlacement,
  { walks, appearance }: NpcGuideSource,
): NpcGuideWalk | null {
  const plan = walks?.[npc];
  if (!route || !plan) return null;
  const { companion } = route;
  return {
    plan,
    nameKey: route.name_key,
    stopKeys: Object.fromEntries(route.stops.map(({ id, name_key }) => [id, name_key])),
    companion: companion ? companionOf(companion, appearance) : null,
  };
}

function companionOf(companion: NpcCompanion, catalog: AppearanceCatalog): NpcGuideCompanion {
  const { behind_m: behindM } = companion;
  return companion.kind === 'animal'
    ? { kind: 'animal', model: companion.model, behindM }
    : { kind: 'person', look: npcGuideLookOf(companion.look, catalog), behindM };
}

/** Builds the guide from a (validated) bundle; zones sorted for a deterministic build. */
export function npcGuideOf(bundle: NpcGuideSource): NpcGuide {
  const zones: Record<string, NpcGuideEntry[]> = {};
  for (const zoneId of Object.keys(bundle.zones).sort()) {
    zones[zoneId] = (bundle.zones[zoneId]?.npcs ?? []).flatMap((placement) => {
      const npc = bundle.npcs[placement.npc];
      if (!npc) return [];
      const walk = walkOf(placement, bundle);
      return [
        {
          id: npc.id,
          nameKey: npc.name_key,
          role: npc.role,
          roleKey: placement.role_key ?? npc.role_key,
          x: placement.x,
          z: placement.z,
          heading: npcHeading(placement),
          look: npcGuideLookOf(npc.look, bundle.appearance),
          idle: npc.idle,
          kit: npc.kit,
          sells: npc.shop !== undefined,
          ...(npc.chest && bundle.balance.chest?.enabled ? { chest: true as const } : {}),
          ...(npc.buckles && bundle.balance.buckles?.enabled ? { buckles: true as const } : {}),
          ...(npc.answers && bundle.branches?.question ? { answers: true as const } : {}),
          ...(walk ? { walk } : {}),
          ...(placement.when ? { when: placement.when } : {}),
        },
      ];
    });
  }
  const { npc, shop } = bundle.balance;
  return {
    rules: {
      talkRangeM: npc.talk_range_m,
      approachMaxM: npc.approach_max_m,
      leaveRangeM: npc.leave_range_m,
      promptRangeM: npc.prompt_range_m,
    },
    shop: {
      maxBuyQty: shop.max_buy_qty,
      buybackSlots: shop.buyback_slots,
      confirmPriceShare: shop.confirm_price_share,
    },
    zones,
  };
}
