/**
 * M4.14: outermost points of both classes in the preview (m, turntable space: feet at y = 0, facing
 * +Z), measured in the browser on the GLB figures with weapon and off-hand over the whole idle clip,
 * both builds together. The gear models are shared by all weapons of a class. Tests project them to
 * see that the figure stays inside its canvas.
 */
type Point = readonly [x: number, y: number, z: number];

export const PREVIEW_REACH: Readonly<Record<'attack_melee' | 'attack_cast', readonly Point[]>> = {
  attack_melee: [
    [-0.72, 1.29, 0.2],
    [-0.71, 1.27, 0.17],
    [-0.69, 1.22, 0.24],
    [-0.69, 1.26, 0.26],
    [-0.69, 1.3, 0.23],
    [-0.67, 1.25, 0.29],
    [-0.66, 1.18, 0.06],
    [-0.63, 1.14, 0.11],
    [-0.48, 1.22, 0.38],
    [-0.47, 0, -0.11],
    [-0.38, 0, 0.3],
    [-0.21, 0, -0.43],
    [-0.21, 1.36, 0.45],
    [-0.2, 1.36, 0.45],
    [-0.09, 1.26, 0.49],
    [-0.06, 1.21, 0.48],
    [0, 0, 0.48],
    [0, 1.25, 0.5],
    [0, 1.55, 0.46],
    [0, 1.87, -0.11],
    [0.04, 1.86, 0.06],
    [0.21, 0, -0.43],
    [0.21, 1.27, 0.4],
    [0.38, 0, 0.3],
    [0.47, 0, -0.11],
  ],
  attack_cast: [
    [-0.51, 1.77, -0.17],
    [-0.47, 0, -0.11],
    [-0.47, 1.74, -0.12],
    [-0.47, 1.75, -0.1],
    [-0.47, 1.76, -0.27],
    [-0.44, 1.74, -0.19],
    [-0.38, 0, 0.3],
    [-0.38, 1.81, -0.33],
    [-0.28, 2, -0.19],
    [-0.25, 1.98, -0.1],
    [-0.21, 0, -0.43],
    [0, 0, 0.48],
    [0, 1.55, 0.46],
    [0.21, 0, -0.43],
    [0.38, 0, 0.3],
    [0.47, 0, -0.11],
  ],
};
