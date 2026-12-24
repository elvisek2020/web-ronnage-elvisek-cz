/**
 * M6.4 point 3 (docs/milestones/M6.4.md §5): one walks on the deck one sees. The painters lay `bridge` and `boardwalk` along the
 * line of a road, the client draws a straight, turned deck with railings. After all roads are painted this module makes
 * the cells follow the drawn decks: planks end where the deck ends, the railings close, water beside them is water again.
 *
 * Owner: L1. The stone bridge of Kotvín has its own parapets (./south-solid `blockMasonry`).
 */
import { MAP_CELL_SIZE_M } from '@ronnage/content-schema';
import type { Canvas } from './canvas';
import { GROUND_INDEX, inValley } from './canvas';
import type { PropSpec } from './prop-spec';

const G = GROUND_INDEX;
/** The railing of a bridge stands this far inside the edge of its deck, and half its thickness (m). */
export const RAILING_INSET_M = 0.15;
const RAILING_HALF_M = 0.3;
/** Reach around a deck in which planks of the road are taken back (m). */
const AROUND_M = 3;

/** Position in the frame of a prop: `u` along its width (local x), `v` along its depth (local z). */
export function inPropFrame(
  prop: Pick<PropSpec, 'x' | 'z' | 'rotationDeg'>,
  x: number,
  z: number,
): { u: number; v: number } {
  const turn = ((prop.rotationDeg ?? 0) * Math.PI) / 180;
  const [dx, dz] = [x - prop.x, z - prop.z];
  return {
    u: dx * Math.cos(turn) + dz * Math.sin(turn),
    v: -dx * Math.sin(turn) + dz * Math.cos(turn),
  };
}

/**
 * Width of the closed strip under a railing: a turned line of cells has no gap from this width on. Over the banks, where no
 * water closes the other side, it reaches at most a hand (0.26 m) beyond the edge of the deck.
 */
function railingStripM(prop: Pick<PropSpec, 'rotationDeg'>): number {
  const turn = ((prop.rotationDeg ?? 0) * Math.PI) / 180;
  return MAP_CELL_SIZE_M * (Math.abs(Math.cos(turn)) + Math.abs(Math.sin(turn)));
}

export type DeckPart = 'deck' | 'railing' | 'outside';

/** Which part of a drawn deck lies at (x, z): `bridge` with railings along its width, `dock` without any. */
export function deckPart(prop: PropSpec, x: number, z: number): DeckPart {
  const { u, v } = inPropFrame(prop, x, z);
  const [half, side] = [(prop.width ?? 0) / 2, (prop.depth ?? 0) / 2];
  if (prop.model !== 'bridge') return Math.abs(u) > half || Math.abs(v) > side ? 'outside' : 'deck';
  const inner = side - RAILING_INSET_M - RAILING_HALF_M;
  if (Math.abs(u) > half || Math.abs(v) > inner + railingStripM(prop)) return 'outside';
  return Math.abs(v) > inner ? 'railing' : 'deck';
}

/** Radius in which the ground beside a deck decides what lies under planks that are taken back (m). */
const BESIDE_M = 1.5;
/** The land that surrounds (x, z), null where most of it is water: planks before the landing of a pier lie on the shore. */
function shoreBeside(canvas: Canvas, before: Uint8Array, x: number, z: number): number | null {
  const count = new Map<number, number>();
  canvas.forCircle(x, z, BESIDE_M, (index) => {
    const ground = before[index] ?? G.water;
    if (ground !== G.bridge && ground !== G.boardwalk)
      count.set(ground, (count.get(ground) ?? 0) + 1);
  });
  const water = count.get(G.water) ?? 0;
  count.delete(G.water);
  const land = [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  return land.reduce((sum, [, n]) => sum + n, 0) > water ? (land[0]?.[0] ?? null) : null;
}

/** A `dock` from this height on is a pier to walk on (client `propBaseY`); lower planks only lie at a bank. */
const PIER_M = 0.5;
/** Timber decks drawn turned: bridges of the roads and the piers of Rákosná. */
export const isTurnedDeck = (prop: PropSpec): boolean =>
  prop.style === undefined &&
  (prop.model === 'bridge' || (prop.model === 'dock' && (prop.height ?? 0) >= PIER_M));

export function settleDecks(canvas: Canvas, props: readonly PropSpec[]): void {
  const decks = props.filter(isTurnedDeck);
  const before = canvas.ground.slice();
  for (const deck of decks) {
    const reach = Math.hypot(deck.width ?? 0, deck.depth ?? 0) / 2 + AROUND_M;
    canvas.forRect(
      { x0: deck.x - reach, z0: deck.z - reach, x1: deck.x + reach, z1: deck.z + reach },
      (index, x, z) => {
        if (inValley(x, z)) return;
        const part = deckPart(deck, x, z);
        const ground = canvas.ground[index];
        const planks = ground === G.bridge || ground === G.boardwalk;
        if (part === 'railing') {
          canvas.blocked[index] = 1;
          if (planks) canvas.ground[index] = G.water;
        } else if (part === 'deck') {
          if (ground === G.water)
            canvas.ground[index] = deck.model === 'dock' ? G.boardwalk : G.bridge;
          canvas.blocked[index] = 0;
        } else if (planks && !decks.some((other) => deckPart(other, x, z) !== 'outside')) {
          const shore = shoreBeside(canvas, before, x, z);
          canvas.ground[index] = shore ?? G.water;
          canvas.blocked[index] = shore === null ? 1 : 0;
        }
      },
    );
  }
}
