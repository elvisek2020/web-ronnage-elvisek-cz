/**
 * R3: cards that features add to the tab „Super režim“ of „Správa hry“. `app.ts` makes the panel and knows no feature, so they are left here, as
 * `BAG` and the others are left for a token: made anew with every opening of the panel, gone with the visit of the world.
 */
import type { GmCommandPayload } from '@ronnage/protocol';

export interface SuperCardContext {
  /** Sends it like every command of the panel; its answer is shown there. */
  readonly command: (payload: GmCommandPayload) => void;
}
export type MakeSuperCard = (ctx: SuperCardContext) => HTMLElement | null;

const makers = new Set<MakeSuperCard>();

/** Returns how to take it away. */
export function addSuperCard(make: MakeSuperCard): () => void {
  makers.add(make);
  return () => void makers.delete(make);
}

export const makeSuperCards = (ctx: SuperCardContext): HTMLElement[] =>
  [...makers].flatMap((make) => make(ctx) ?? []);
