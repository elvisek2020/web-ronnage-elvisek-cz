/**
 * R2.4 (docs/modules/client-portals.md): how an arch looks to this character. The server decides who goes through (`travel_rejected`);
 * this is what the own quest log says. Pure.
 */
import type { WorldGuidePortal } from '@ronnage/content-schema';
import type { QuestWho } from '@ronnage/shared';

/** `asleep` = stone; `calling` = its quest runs, it wants the character; `open` = for ever. */
export type PortalLook = 'asleep' | 'calling' | 'open';

export function portalLookOf(
  { quest }: Pick<WorldGuidePortal, 'quest'>,
  who: Pick<QuestWho, 'active' | 'done'> | null,
): PortalLook {
  if (quest === null || who?.done.has(quest)) return 'open';
  return who?.active.has(quest) ? 'calling' : 'asleep';
}

/** A portal of the zone with its look now, `index` as in the content (`PICK_IDS.portal`). */
export interface PortalNow {
  readonly id: string;
  readonly index: number;
  readonly nameKey: string;
  readonly x: number;
  readonly z: number;
  readonly useRadiusM: number;
  readonly look: PortalLook;
  /** P1: a boat at a pier (`portal.look`): plate, key and click as at an arch, no light and no veil. */
  readonly boat?: true;
}

/**
 * All portals of a zone. While the log is closed (`who` null: a quick return, an answer got lost) nothing is known, so every arch keeps
 * the look it had (`before`): a gate that shuts for a second and opens again would only frighten.
 */
export function portalsNow(
  portals: readonly WorldGuidePortal[],
  who: Pick<QuestWho, 'active' | 'done'> | null,
  before: readonly PortalNow[] = [],
): PortalNow[] {
  return portals.map((portal, index): PortalNow => {
    const { boat, id, nameKey, useRadiusM, x, z } = portal;
    const last = before.find((one) => one.id === id);
    const look = who === null && last ? last.look : portalLookOf(portal, who);
    return { id, index, nameKey, x, z, useRadiusM, look, ...(boat && { boat }) };
  });
}
