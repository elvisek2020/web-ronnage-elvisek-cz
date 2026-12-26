/**
 * R2.4 (docs/modules/client-encounters.md): how the fire in somebody made of it goes (`defeat: fade`). One for the page, as the free ground of
 * the flight (`free-ground.ts`): the feature `encounters` says it, maybe before he comes into sight; whoever draws him asks. Nothing said =
 * he simply stands there and glows.
 */
export interface EmberState {
  /** 0 = the beginning of the fight, 1 = its last phase. */
  readonly heat: number;
  /** He comes out of the fire from then on (`performance.now()`), null = he is there. */
  readonly risesAtMs: number | null;
  /** On his knees until then: his cast was broken. */
  readonly kneelsUntilMs: number;
}

const CALM: EmberState = { heat: 0, risesAtMs: null, kneelsUntilMs: 0 };
const embers = new Map<number, EmberState>();

export const setEmber = (id: number, change: Partial<EmberState>): void =>
  void embers.set(id, { ...emberOf(id), ...change });
export const emberOf = (id: number): EmberState => embers.get(id) ?? CALM;
export const forgetEmbers = (): void => embers.clear();

/**
 * The fire of the bowl kneels beside it, says its last words and goes out: until then (`performance.now()`) nothing can be laid into the
 * bowl (`quest-objects.ts`), or the plate of that would stand over his words. 0 = nothing goes on.
 */
let heldUntilMs = 0;
export const holdBowl = (untilMs: number): void => void (heldUntilMs = untilMs);
export const bowlHeldUntilMs = (): number => heldUntilMs;
