// Where every weapon lies on its painted sheet: axis from the butt to the top in raw pixels, `half` = half width of the picture around the axis.
import { painting } from '../lib/paint.js';
export const ARTS = {
  cudgel: { sheet: 'weapons', from: [1075, 648], to: [1284, 374], half: 60 },
  club: { sheet: 'weapons', from: [75, 984], to: [278, 712], half: 75 },
  tusk: { sheet: 'weapons', from: [405, 985], to: [617, 712], half: 95 },
  maul: { sheet: 'weapons', from: [738, 988], to: [948, 712], half: 100 },
  glade: { sheet: 'weapons', from: [1078, 987], to: [1292, 712], half: 80 },
  ridge: { sheet: 'weapons', from: [76, 1300], to: [296, 1040], half: 80 },
  ashen: { sheet: 'weapons', from: [414, 1302], to: [634, 1038], half: 80 },
  guild: { sheet: 'guild', from: [108, 380], to: [385, 82], half: 95 },
  axe: { sheet: 'lakeside', from: [392, 398], to: [105, 85], half: 150 },
  sword: { sheet: 'highland', from: [372, 398], to: [50, 54], half: 90 },
  hammer: { sheet: 'beacon', from: [378, 388], to: [160, 98], half: 150 },
  stoneshell: { sheet: 'armor1', from: [510, 313], to: [510, 46], half: 105 },
  ninth: { sheet: 'misc1', from: [1024, 1302], to: [1262, 1066], half: 130 },
};
const K = {
  weapons: 1360,
  guild: 1792,
  lakeside: 1792,
  highland: 1792,
  beacon: 1792,
  misc1: 1360,
  armor1: 1360,
};
/** (a, b) = share along the axis, raw px beside it (right when the top is up) -> colour. */
export async function lookAlong({ sheet, from, to }) {
  const { at } = await painting(sheet);
  const k = 1500 / K[sheet];
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const L = Math.hypot(dx, dy);
  const [ux, uy] = [dx / L, dy / L];
  const f = (a, b) => at((from[0] + ux * a * L - uy * b) * k, (from[1] + uy * a * L + ux * b) * k);
  f.L = L;
  return f;
}
