/** Signs of the families as outlines (own drawings after the project's own painted icons), about 1 high around 0,0; used by plates and painters. */
const RAW_FLAME = [
  [1205, 965],
  [1213, 1000],
  [1204, 1050],
  [1194, 1100],
  [1206, 1150],
  [1236, 1165],
  [1246, 1120],
  [1231, 1085],
  [1240, 1050],
  [1258, 1100],
  [1282, 1170],
  [1268, 1230],
  [1235, 1278],
  [1202, 1308],
  [1182, 1342],
  [1187, 1290],
  [1210, 1240],
  [1212, 1198],
  [1184, 1158],
  [1172, 1194],
  [1146, 1210],
  [1141, 1240],
  [1163, 1283],
  [1120, 1262],
  [1090, 1220],
  [1078, 1165],
  [1090, 1118],
  [1108, 1080],
  [1110, 1125],
  [1126, 1155],
  [1149, 1148],
  [1150, 1118],
  [1136, 1080],
  [1146, 1040],
  [1180, 1008],
];
export const FLAME = RAW_FLAME.map(([x, y]) => [(x - 1180) / 377, (1153 - y) / 377]);
/** The mountain of highland and ridge: one high peak, a shoulder on each side, open teeth of snow below. */
export const PEAK = [
  [-0.62, -0.2],
  [-0.34, 0.08],
  [-0.24, 0.0],
  [0, 0.46],
  [0.23, 0.02],
  [0.33, 0.11],
  [0.62, -0.2],
  [0.4, -0.08],
  [0.35, -0.24],
  [0.2, -0.04],
  [0.12, -0.26],
  [0, 0.02],
  [-0.1, -0.22],
  [-0.2, -0.05],
  [-0.34, -0.26],
  [-0.39, -0.08],
];
export function inside(list, x, y) {
  let on = false;
  for (let i = 0, j = list.length - 1; i < list.length; j = i, i += 1) {
    const [a, b] = list[i];
    const [c, d] = list[j];
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) on = !on;
  }
  return on;
}
/** Distance to the outline (same units), for soft borders. */
export function border(list, x, y) {
  let best = 9;
  for (let i = 0, j = list.length - 1; i < list.length; j = i, i += 1) {
    const [a, b] = list[i];
    const [c, d] = list[j];
    const t = Math.min(
      Math.max(((x - a) * (c - a) + (y - b) * (d - b)) / ((c - a) ** 2 + (d - b) ** 2 || 1), 0),
      1,
    );
    best = Math.min(best, Math.hypot(x - a - t * (c - a), y - b - t * (d - b)));
  }
  return best;
}
