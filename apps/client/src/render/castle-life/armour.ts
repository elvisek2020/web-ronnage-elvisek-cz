/**
 * H1 (docs/modules/client-castle-life.md „Zbroje“): the suits of armour the watch put up where people were missing, and the biggest one, Nikdo, at the head of the
 * table. Nobody is in them. Written in code and not dressed in the plate family of the characters: one of those has 13 000 triangles and a skeleton, and here stand
 * nine. All that stand are one draw call: every vertex knows where it goes when the suit salutes, the helmet turns after whoever walks by.
 */
import {
  BoxGeometry,
  Color,
  ConeGeometry,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  MeshPhongMaterial,
  OctahedronGeometry,
  PlaneGeometry,
  SphereGeometry,
  TorusGeometry,
  type BufferGeometry,
} from 'three';
import { HEARTH_LIGHT, lathe, Pieces, rod } from './pieces';

const STEEL = '#98a1ab';
const STEEL_LIGHT = '#b8c0c8';
const STEEL_DARK = '#5f6872';
const BRASS = '#b9934a';
const LEATHER = '#4a3526';
/** The colours of the castle (`town/castle-sign.ts`). */
const CLOTH = '#7f2a26';
const NIGHT = '#0c0f13';
const EYES = '#12c4b4';
const LIGHTS = '#f2dc9c';
const WOOD = '#5f4630';

/** How the limbs of a suit are held (radians). An arm hangs down, `out` lifts it sideways, `ahead` forwards; the elbow bends forwards and `inward` to the middle. */
interface Arm {
  readonly out: number;
  readonly ahead: number;
  readonly elbow: number;
  readonly inward: number;
}
interface Pose {
  readonly left: Arm;
  readonly right: Arm;
  readonly sits: boolean;
  /** The halberd is held upright beside the right foot. */
  readonly halberd: boolean;
}

const STANDS: Pose = {
  right: { out: 0.5, ahead: 0.35, elbow: 1.15, inward: -0.35 },
  left: { out: 0.13, ahead: 0.05, elbow: 0.25, inward: 0.1 },
  sits: false,
  halberd: true,
};
/** The left fist comes to the breast. */
const SALUTES: Pose = { ...STANDS, left: { out: 0.6, ahead: 0.2, elbow: 2.15, inward: 0.95 } };
const SITS: Pose = {
  right: { out: 0.14, ahead: 0.78, elbow: 0.3, inward: 0.1 },
  left: { out: 0.14, ahead: 0.78, elbow: 0.3, inward: 0.1 },
  sits: true,
  halberd: false,
};

const HIP_M = 0.96;
const KNEE_M = 0.5;
/** Nikdo is so much bigger than the others. */
export const NOBODY_SCALE = 1.45;
/** The ninth chair is 0.62 m high (`town/castle-hooks.ts`), here in metres of a suit of the usual size. */
const SEAT_M = 0.62 / NOBODY_SCALE;
const NECK_M = 1.56;

/** Which vertices belong to the helmet. */
interface Suit {
  readonly pieces: Pieces;
  readonly helmet: readonly [from: number, to: number];
}

function leg(p: Pieces, side: number, sits: boolean): void {
  const thigh = HIP_M - KNEE_M;
  p.within({ at: [side * 0.115, HIP_M, 0], turn: [sits ? -Math.PI / 2 + 0.06 : 0, 0, 0] }, () => {
    p.add(rod(0.098, 0.078, thigh, 8), STEEL, { at: [0, -thigh / 2, 0] });
    p.add(new BoxGeometry(0.03, thigh * 0.8, 0.02), STEEL_LIGHT, { at: [0, -thigh / 2, 0.09] });
    p.within({ at: [0, -thigh, 0], turn: [sits ? Math.PI / 2 - 0.06 : 0, 0, 0] }, () => {
      p.add(new SphereGeometry(0.092, 8, 5), STEEL_LIGHT, {
        at: [0, 0, 0.012],
        scale: [1, 0.85, 1.05],
      });
      p.add(new ConeGeometry(0.05, 0.09, 4), BRASS, { at: [0, 0, 0.1], turn: [Math.PI / 2, 0, 0] });
      p.add(rod(0.077, 0.055, 0.38, 8), STEEL, { at: [0, -0.23, 0] });
      p.add(new BoxGeometry(0.022, 0.32, 0.02), STEEL_LIGHT, { at: [0, -0.22, 0.068] });
      // Three plates over the foot, the last one is the toe.
      for (const [z, long, high] of [
        [-0.01, 0.15, 0.09],
        [0.09, 0.12, 0.075],
        [0.175, 0.1, 0.055],
      ] as const)
        p.add(new BoxGeometry(0.1 - z * 0.08, high, long), z > 0.1 ? STEEL : STEEL_DARK, {
          at: [0, -0.5 + high / 2 + 0.005, z],
          turn: [0.12, 0, 0],
        });
    });
  });
}

function arm(p: Pieces, side: number, { out, ahead, elbow, inward }: Arm): void {
  p.within({ at: [side * 0.225, 1.42, 0] }, () => {
    // Two plates over the shoulder, a brass edge under them.
    p.add(new SphereGeometry(0.135, 9, 4, 0, Math.PI * 2, 0, Math.PI / 2), STEEL_LIGHT, {
      ...{ at: [side * 0.035, 0.02, 0], turn: [0, 0, -side * 0.42], scale: [1.05, 0.85, 1.1] },
    });
    p.add(new TorusGeometry(0.137, 0.013, 4, 12), BRASS, {
      ...{
        at: [side * 0.035, 0.018, 0],
        turn: [Math.PI / 2, side * 0.42, 0],
        scale: [1.05, 1.1, 1],
      },
    });
    p.within({ turn: [-ahead, 0, side * out] }, () => {
      p.add(rod(0.066, 0.056, 0.28, 8), STEEL_DARK, { at: [0, -0.15, 0] });
      p.add(rod(0.078, 0.07, 0.12, 8), STEEL, { at: [0, -0.12, 0] });
      p.within({ at: [0, -0.29, 0], turn: [-elbow, 0, -side * inward] }, () => {
        p.add(new SphereGeometry(0.07, 7, 4), STEEL_LIGHT);
        p.add(rod(0.06, 0.048, 0.24, 8), STEEL, { at: [0, -0.14, 0] });
        p.add(rod(0.075, 0.056, 0.09, 8), BRASS, { at: [0, -0.22, 0] });
        p.add(new BoxGeometry(0.085, 0.11, 0.075), STEEL_DARK, { at: [0, -0.31, 0.005] });
        p.add(new BoxGeometry(0.075, 0.05, 0.05), STEEL, { at: [0, -0.355, 0.035] });
      });
    });
  });
}

/** Closed, a crest of cloth over it; behind the slit is only the dark, and a light at night. */
function helmet(p: Pieces): void {
  p.within({ at: [0, NECK_M, 0.01] }, () => {
    p.add(rod(0.1, 0.125, 0.09, 10), STEEL_DARK, { at: [0, 0, 0] });
    const shell = [
      [0.118, 0.02],
      [0.132, 0.1],
      [0.134, 0.2],
      [0.112, 0.295],
      [0.055, 0.35],
      [0.001, 0.362],
    ] as const;
    p.add(lathe(shell, 12), STEEL, { scale: [0.94, 1, 1.12] });
    p.add(new BoxGeometry(0.19, 0.036, 0.05), NIGHT, { at: [0, 0.185, 0.128] });
    for (const x of [-0.045, 0.045])
      p.add(new BoxGeometry(0.062, 0.024, 0.012), EYES, { at: [x, 0.185, 0.151], glow: 1 });
    // The visor comes to an edge in front, brass round the slit.
    for (const side of [-1, 1])
      p.add(new BoxGeometry(0.13, 0.14, 0.018), STEEL_LIGHT, {
        ...{ at: [side * 0.054, 0.09, 0.133], turn: [0.14, side * 0.5, 0] },
      });
    for (const y of [0.158, 0.212])
      p.add(new BoxGeometry(0.205, 0.014, 0.06), BRASS, { at: [0, y, 0.126] });
    for (let i = 0; i < 6; i += 1)
      p.add(new BoxGeometry(0.012, 0.012, 0.01), NIGHT, {
        at: [(i % 3) * 0.028 + 0.03, 0.105 - Math.floor(i / 3) * 0.032, 0.142 - (i % 3) * 0.012],
      });
    p.add(new BoxGeometry(0.022, 0.09, 0.2), CLOTH, { at: [0, 0.385, -0.02], turn: [0.1, 0, 0] });
    p.add(new BoxGeometry(0.024, 0.12, 0.09), CLOTH, { at: [0, 0.33, -0.14], turn: [0.7, 0, 0] });
  });
}

function halberd(p: Pieces): void {
  p.within({ at: [-0.455, 0, 0.3] }, () => {
    p.add(rod(0.019, 0.022, 2.35, 6), WOOD, { at: [0, 1.175, 0], grain: 0.1 });
    p.add(new ConeGeometry(0.03, 0.34, 4), STEEL_LIGHT, { at: [0, 2.5, 0] });
    p.add(rod(0.032, 0.032, 0.32, 6), STEEL_DARK, { at: [0, 2.18, 0] });
    p.add(new OctahedronGeometry(1, 0), STEEL_LIGHT, {
      at: [0, 2.2, 0.13],
      scale: [0.012, 0.19, 0.14],
    });
    p.add(new ConeGeometry(0.035, 0.2, 4), STEEL, {
      at: [0, 2.2, -0.11],
      turn: [-Math.PI / 2, 0, 0],
    });
    p.add(new BoxGeometry(0.014, 0.2, 0.075), CLOTH, { at: [0, 1.93, 0.03], turn: [0.1, 0, 0] });
  });
}

/** One suit, 1.92 m high, on the ground; it looks along +z. */
function suit(pose: Pose): Suit {
  const p = new Pieces();
  const { sits } = pose;
  const down = sits ? SEAT_M + 0.1 - HIP_M : 0;
  // Whoever sits comes down as a whole, only the shins hang from the edge of the chair.
  p.within({ at: [0, down, 0] }, () => {
    for (const side of [-1, 1]) leg(p, side, sits);
    // Skirt of plates, one over the other.
    for (const [y, r] of sits
      ? ([
          [1.06, 0.205],
          [1.0, 0.225],
        ] as const)
      : ([
          [1.06, 0.2],
          [0.98, 0.222],
          [0.9, 0.243],
        ] as const))
      p.add(rod(r - 0.022, r, 0.1, 10), y > 1.03 ? STEEL_LIGHT : STEEL, {
        at: [0, y, 0],
        scale: [1, 1, 0.78],
      });
    p.add(rod(0.186, 0.186, 0.05, 10), LEATHER, { at: [0, 1.115, 0], scale: [1, 1, 0.8] });
    p.add(new BoxGeometry(0.06, 0.055, 0.02), BRASS, { at: [0, 1.115, 0.152] });
    const breast = [
      [0.165, 1.1],
      [0.205, 1.2],
      [0.232, 1.32],
      [0.215, 1.43],
      [0.13, 1.52],
      [0.09, 1.55],
    ] as const;
    p.add(lathe(breast, 12), STEEL, { scale: [1, 1, 0.76] });
    p.add(new BoxGeometry(0.02, 0.3, 0.03), STEEL_LIGHT, {
      at: [0, 1.32, 0.168],
      turn: [0, Math.PI / 4, 0],
    });
    // The cloth of the watch: nine lights.
    const cloth = (back: boolean) =>
      p.within({ turn: [0, back ? Math.PI : 0, 0] }, () => {
        p.add(new PlaneGeometry(0.25, 0.26, 2, 2), CLOTH, {
          at: [0, 1.31, 0.19],
          turn: [-0.08, 0, 0],
        });
        const low = sits && !back ? 0.16 : 0.42;
        p.add(new PlaneGeometry(0.22, low, 2, 2), CLOTH, {
          at: [0, 1.09 - low / 2, 0.2],
          turn: [-0.05, 0, 0],
        });
      });
    cloth(false);
    cloth(true);
    for (let i = 0; i < 9; i += 1) {
      // Eight in a ring and the ninth, larger, in the middle.
      const [a, r] = [((i + 0.5) / 8) * Math.PI * 2, i === 8 ? 0 : 0.078];
      p.add(new OctahedronGeometry(i === 8 ? 0.03 : 0.016, 0), LIGHTS, {
        at: [r * Math.sin(a), 1.32 + r * Math.cos(a), 0.193 - 0.08 * r * Math.cos(a)],
        scale: [0.75, 1.5, 0.5],
        glow: 0.16,
      });
    }
    arm(p, -1, pose.right);
    arm(p, 1, pose.left);
  });
  if (pose.halberd) halberd(p);
  const from = p.count;
  p.within({ at: [0, down, 0] }, () => helmet(p));
  return { pieces: p, helmet: [from, p.count] };
}

/** Height of a suit of the usual size (m): the words over it stand there. */
export const SUIT_M = 2.05;
/**
 * `aSalute` = how far each vertex goes for the salute, `aHelmet` = 1 for what turns. A step of stone under those that stand in the court.
 */
function withLife({ pieces, helmet: [from, to] }: Suit, other: Suit | null): BufferGeometry {
  const geometry = pieces.build();
  const { count, position } = pieces;
  const salute = new Float32Array(count * 3);
  if (other)
    for (let i = 0; i < salute.length; i += 1) salute[i] = other.pieces.position[i]! - position[i]!;
  const helmets = Float32Array.from({ length: count }, (_, i) => (i >= from && i < to ? 1 : 0));
  geometry.setAttribute('aSalute', new Float32BufferAttribute(salute, 3));
  geometry.setAttribute('aHelmet', new Float32BufferAttribute(helmets, 1));
  geometry.deleteAttribute('questMove');
  return geometry;
}

export const standingSuit = (): BufferGeometry => withLife(suit(STANDS), suit(SALUTES));
/** With both hands on the table and his feet on the ground. */
export const sittingSuit = (): BufferGeometry => withLife(suit(SITS), null);

/** Per suit: x = how far the salute has come (0–1), y = where the helmet looks (radians from the front), z = 1 in the light of a hearth. */
export const lifeAttribute = (count: number): InstancedBufferAttribute =>
  new InstancedBufferAttribute(new Float32Array(count * 3), 3);

/** Steel that catches the sun; `eyes` = light behind the visor (0–1). */
export function armourMaterial(): { material: MeshPhongMaterial; eyes: { value: number } } {
  const eyes = { value: 0 };
  const material = new MeshPhongMaterial({
    name: 'castle-life:armour',
    vertexColors: true,
    flatShading: true,
    shininess: 46,
    specular: new Color('#6f7883'),
  });
  material.customProgramCacheKey = () => 'castle-armour';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uEyes = eyes;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          'attribute float questGlow;',
          'attribute vec3 aSalute;',
          'attribute float aHelmet;',
          'attribute vec3 iLife;',
          'varying float vOwnLight;',
          'varying float vHearth;',
        ].join('\n'),
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          'vOwnLight = questGlow;',
          'vHearth = iLife.z;',
          'transformed += aSalute * iLife.x;',
          'float lifeTurn = aHelmet * iLife.y;',
          'float lifeSin = sin( lifeTurn );',
          'float lifeCos = cos( lifeTurn );',
          'transformed.xz = mat2( lifeCos, - lifeSin, lifeSin, lifeCos ) * transformed.xz;',
        ].join('\n'),
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uEyes;\nvarying float vOwnLight;\nvarying float vHearth;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        [
          '#include <emissivemap_fragment>',
          'totalEmissiveRadiance += vColor.rgb * vOwnLight * ( vOwnLight > 0.5 ? 0.2 + 1.5 * uEyes : 1.0 );',
          `totalEmissiveRadiance += vColor.rgb * vHearth * ${HEARTH_LIGHT};`,
        ].join('\n'),
      );
  };
  return { material, eyes };
}
