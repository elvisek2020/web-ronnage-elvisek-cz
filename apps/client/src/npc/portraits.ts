/**
 * M6: painted portraits for the arch of the dialogue and trade windows, looked up by NPC id. The
 * convention is the asset id `asset.portrait_<name>` (`npc.smith_radim` → `asset.portrait_smith_radim`),
 * a lazily loaded WebP outside the first entry. Null = the person has no portrait (yet): the window
 * shows the role emblem on the cloth instead, also after a load error.
 */
import { assetUrl, renderCatalog, type RenderCatalog } from '../render/assets/catalog';

const NPC_PREFIX = 'npc.';

/** Asset id the portrait of an NPC would have. */
export function portraitAssetId(npcId: string): string {
  return `asset.portrait_${npcId.startsWith(NPC_PREFIX) ? npcId.slice(NPC_PREFIX.length) : npcId}`;
}

/** URL of the portrait, null when the build ships none for this person. */
export function npcPortraitUrl(
  npcId: string,
  catalog: RenderCatalog | null = renderCatalog(),
): string | null {
  return catalog ? assetUrl(catalog, portraitAssetId(npcId)) : null;
}
