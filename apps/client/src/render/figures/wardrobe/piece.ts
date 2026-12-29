/** M6.5: one finished piece of clothing, as `piece-store.ts` makes it and figures wear it. */
import type { BufferGeometry, Matrix4 } from 'three';
import type { WornSlot } from './pieces';

/** What a head piece leaves of the hair: all of it, one of the two cuts, or nothing. */
export type HairRule = 'whole' | 'hood' | 'cap' | 'none';

export interface Piece {
  readonly slot: WornSlot;
  /** Shared by everybody: never change or dispose it. */
  readonly geometry: BufferGeometry;
  /** Joint names in the order of `skinIndex`, with the inverse bind matrices of the set. */
  readonly joints: readonly string[];
  readonly inverses: readonly Matrix4[];
  /** Some of its cloth takes the colour chosen by the player (`OUTFIT_TINT_ATTRIBUTE` marks it). */
  readonly dyed: boolean;
  readonly hair: HairRule;
  /** False: no beard under it. */
  readonly beard: boolean;
  /** A long robe: nothing of legs and feet is drawn above this height (m). */
  readonly cover: number | null;
  /** The same piece without the hood that lies on its back, for whoever has another hood on the head; null = there is none. */
  readonly unhooded: Piece | null;
}

/** The pieces of one family for one body. */
export type PieceSet = ReadonlyMap<WornSlot, Piece>;
