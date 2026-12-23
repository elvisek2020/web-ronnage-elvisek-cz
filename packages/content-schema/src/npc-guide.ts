/**
 * M6 (docs/milestones/M6.md §4.1): the people of every zone, baked into the client build as
 * `__NPC_GUIDE__` (apps/client/vite.config.ts): figures, plates, minimap, atlas and the shop windows
 * need them. Presentation data only: the server decides everything and never reads it. Pure, no I/O.
 */
import type { AppearanceCatalog } from './appearance';
import type {
  Npc,
  NpcGarment,
  NpcIdle,
  NpcKit,
  NpcLook,
  NpcPlacement,
  NpcRole,
  NpcRules,
  ShopRules,
} from './npcs';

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
  balance: { npc: NpcRules; shop: ShopRules };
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

/** Builds the guide from a (validated) bundle; zones sorted for a deterministic build. */
export function npcGuideOf(bundle: NpcGuideSource): NpcGuide {
  const zones: Record<string, NpcGuideEntry[]> = {};
  for (const zoneId of Object.keys(bundle.zones).sort()) {
    zones[zoneId] = (bundle.zones[zoneId]?.npcs ?? []).flatMap((placement) => {
      const npc = bundle.npcs[placement.npc];
      if (!npc) return [];
      return [
        {
          id: npc.id,
          nameKey: npc.name_key,
          role: npc.role,
          roleKey: npc.role_key,
          x: placement.x,
          z: placement.z,
          heading: npcHeading(placement),
          look: npcGuideLookOf(npc.look, bundle.appearance),
          idle: npc.idle,
          kit: npc.kit,
          sells: npc.shop !== undefined,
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
