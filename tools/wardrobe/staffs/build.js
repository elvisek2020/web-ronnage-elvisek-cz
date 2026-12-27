// The staffs and foci of the rune mage, one shared atlas.
import { ART } from './art.js';
import { writeAtlas } from './atlas.js';
import { FOCI } from './foci.js';
import { clamp, Piece, rad, V, write } from './mesh.js';
import { SEA_STAFFS } from './sea-watch.js';
import { STAFFS } from './staffs.js';

/**
 * The bend of the wood (m per m² of height): the foot stands outside of a robe, the head beside the hood. Searched once over both
 * bodies and all ten sets together with the mounts of content/visuals/characters.yaml: the two belong together.
 */
const BEND = { lowOut: 0.13, lowFwd: -0.006, highOut: 0.16, highFwd: 0.106, power: 2 };
/** Metres added between fist and head: the head clears the shoulder from behind. */
const LIFT = 0.11;
/** From this height of the model (before LIFT) everything belongs to the head. */
const NECK = 0.56;
/** The staff stands leaned back: the head nods forward by this much (degrees), so from behind one sees its side, not its top. */
const NOD = 7;
/** Heads are built as on the icon and look outwards from the figure. */
const TURN = 180;
const HEAD = 1.16;

function bend(piece) {
  const up = V(0, 1, 0);
  piece.warp((p) => {
    // Heads a little larger than a real staff would have: at 17 m they are what one sees of it.
    const k = clamp((p.y - 0.5) / 0.14);
    const w = 1 + (HEAD - 1) * k * k * (3 - 2 * k);
    p.x *= w;
    p.z *= w;
    if (p.y > 0.5) p.y = 0.5 + (p.y - 0.5) * 1.06;
    p.y += LIFT * clamp((p.y - 0.14) / 0.3);
    p.applyAxisAngle(up, rad(TURN));
    // The wood follows the bend, the head keeps its shape: it only leans the way the wood ends.
    const y = Math.min(p.y, NECK + LIFT);
    const [out, fwd] =
      y < 0
        ? [BEND.lowOut * y * y, BEND.lowFwd * y * y]
        : [BEND.highOut * y ** BEND.power, BEND.highFwd * y ** BEND.power];
    if (p.y > y) {
      const h = p.y - y;
      const lean = V(
        -Math.atan(BEND.highOut * BEND.power * y ** (BEND.power - 1)),
        0,
        Math.atan(BEND.highFwd * BEND.power * y ** (BEND.power - 1)) + rad(NOD),
      );
      p.y = h;
      p.applyAxisAngle(V(0, 0, 1), -lean.x).applyAxisAngle(V(1, 0, 0), lean.z);
      p.y += y;
    }
    p.x -= out;
    p.z += fwd;
  });
}

/** Pieces without a painting of their own: the sheets of the cells they borrow. */
const BORROWS = {
  ninth_voice_focus: ['beacon', 'items_misc2', 'misc1'],
  sea_watch_staff: ['guild', 'items_misc2', 'lakeside', 'misc1'],
  sea_watch_focus: ['guild', 'items_misc2', 'lakeside', 'misc1'],
};
/** Whatever stands on the ground is bent (`bend`). */
const isStaff = (item) => item.endsWith('_staff');

/** `{ texture, pieces: [{ item, bytes, triangles, reads }] }`. */
export async function buildStaffs() {
  const texture = await writeAtlas();
  const pieces = [];
  for (const [item, make] of Object.entries({ ...STAFFS, ...FOCI, ...SEA_STAFFS })) {
    const piece = new Piece(item);
    make(piece);
    if (isStaff(item)) bend(piece);
    pieces.push({
      item,
      reads: (BORROWS[item] ?? [ART[item].sheet]).map((sheet) => `paintings:${sheet}`),
      ...(await write(piece, item, item === 'ashen_staff' ? 38 : 62)),
    });
  }
  const sheets = [...new Set(Object.values(ART).map(({ sheet }) => `paintings:${sheet}`))].sort();
  return { texture: { bytes: texture, reads: sheets }, pieces };
}
