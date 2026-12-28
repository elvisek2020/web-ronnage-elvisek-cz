/**
 * Eyes that turn and lids that close. The heads of the pack have neither joints nor shapes for that, but their eyes are
 * exact balls, so two joints in the middle of each are enough: one turns the ball, the other a lid, a piece of a shell a
 * hair wider than the ball that waits inside the head above the eye. Both belong to the one mesh of a dressed person
 * (`dress.ts`); whoever never moves them (everybody in the world) looks as before.
 */
import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from 'three';
import { ballsOf, EYE_JOINTS, LID_JOINTS, type Ball } from './eye-joints';
import type { BodyRig } from './body-rig';
import type { DressPart } from './dress';

/** The lid is so much wider than the ball. */
const LID_SCALE = 1.035;
/** The lid covers this many degrees from its lower edge upwards and this many to each side. */
const LID_HEIGHT_DEG = 100;
const LID_SIDE_DEG = 78;
/** Its lower edge at rest, degrees above the middle of the eye: behind the painted lid. */
export const LID_OPEN_DEG = 58;
/** How far down it goes to close the eye (deg below the middle). */
export const LID_CLOSED_DEG = -24;
const [ROWS, COLUMNS] = [6, 10];
/** Shade of the upper lid on the ball: this dark at the top, gone at this height (share of the radius). */
const SHADE = { least: 0.55, from: 0.62, to: 0.02 } as const;

/** Puts the eyes on their joints, shades them and adds the lids in the colour of the skin. */
export function eyesAndLids(
  parts: DressPart[],
  rig: BodyRig,
  rest: (part: DressPart, rig: BodyRig) => Matrix4,
): DressPart[] {
  const eyes = parts.find(({ head }) => head?.tone.role === 'eyes');
  const skin = parts.find(({ head }) => head?.tone.role === 'skin');
  if (!eyes || !skin || !EYE_JOINTS.every((name) => rig.rest.has(name))) return parts;
  const { position } = eyes.geometry.attributes;
  const toRest = rest(eyes, rig);
  const point = (i: number, to: Vector3) =>
    to.fromBufferAttribute(position!, i).applyMatrix4(toRest);
  const balls = ballsOf(position!, point);
  const inversesOf = (names: readonly string[]) =>
    names.map((name) => rig.rest.get(name)!.clone().invert());
  return [
    ...parts.filter((part) => part !== eyes),
    {
      ...eyes,
      geometry: turning(eyes.geometry, point, toRest, balls),
      joints: EYE_JOINTS,
      inverses: inversesOf(EYE_JOINTS),
      bindMatrix: new Matrix4(),
    },
    {
      geometry: lids(balls, skin, rest(skin, rig)),
      joints: LID_JOINTS,
      inverses: inversesOf(LID_JOINTS),
      head: skin.head!,
    },
  ];
}

const hang = (count: number, sideOf: (i: number) => number) => {
  const [joints, weights] = [new Uint8Array(count * 4), new Float32Array(count * 4)];
  for (let i = 0; i < count; i += 1) {
    joints[i * 4] = sideOf(i);
    weights[i * 4] = 1;
  }
  return { skinIndex: new BufferAttribute(joints, 4), skinWeight: new BufferAttribute(weights, 4) };
};

function turning(
  source: BufferGeometry,
  point: (i: number, to: Vector3) => Vector3,
  toRest: Matrix4,
  balls: readonly Ball[],
): BufferGeometry {
  const { count } = source.getAttribute('position');
  const [position, normal, color] = [0, 0, 0].map(() => new Float32Array(count * 3)) as [
    Float32Array,
    Float32Array,
    Float32Array,
  ];
  const [at, up] = [new Vector3(), new Vector3()];
  const sides: number[] = [];
  for (let i = 0; i < count; i += 1) {
    point(i, at).toArray(position, i * 3);
    sides.push(at.x > 0 ? 0 : 1);
    const ball = balls[sides[i]!]!;
    up.fromBufferAttribute(source.getAttribute('normal'), i)
      .transformDirection(toRest)
      .toArray(normal, i * 3);
    const height = (at.y - ball.at.y) / ball.radius;
    const share = Math.min(Math.max((height - SHADE.to) / (SHADE.from - SHADE.to), 0), 1);
    color.fill(1 - (1 - SHADE.least) * share * share * (3 - 2 * share), i * 3, i * 3 + 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('normal', new BufferAttribute(normal, 3));
  geometry.setAttribute('uv', source.getAttribute('uv'));
  geometry.setAttribute('color', new BufferAttribute(color, 3));
  const { skinIndex, skinWeight } = hang(count, (i) => sides[i]!);
  geometry.setAttribute('skinIndex', skinIndex);
  geometry.setAttribute('skinWeight', skinWeight);
  geometry.setIndex(source.index);
  return geometry;
}

/** The UV of the skin nearest to a point ahead of the face: the lid is painted like the forehead above it. */
function skinUv(skin: DressPart, toRest: Matrix4, x: number, y: number): [number, number] {
  const { position, uv } = skin.geometry.attributes;
  const at = new Vector3();
  let [best, found] = [Infinity, 0];
  for (let i = 0; i < position!.count; i += 1) {
    at.fromBufferAttribute(position!, i).applyMatrix4(toRest);
    const far = (at.x - x) ** 2 + (at.y - y) ** 2 + (at.z < 0.03 ? 1 : 0);
    if (far < best) [best, found] = [far, i];
  }
  return [uv!.getX(found), uv!.getY(found)];
}

function lids(balls: readonly Ball[], skin: DressPart, toRest: Matrix4): BufferGeometry {
  const at: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const color: number[] = [];
  const sides: number[] = [];
  const index: number[] = [];
  const rad = Math.PI / 180;
  balls.forEach((ball, side) => {
    const [u, v] = skinUv(skin, toRest, ball.at.x, ball.at.y + ball.radius * 1.35);
    const first = at.length / 3;
    for (let row = 0; row <= ROWS; row += 1) {
      const up = (LID_OPEN_DEG + (LID_HEIGHT_DEG * row) / ROWS) * rad;
      for (let column = 0; column <= COLUMNS; column += 1) {
        const out = (-LID_SIDE_DEG + (2 * LID_SIDE_DEG * column) / COLUMNS) * rad;
        // Turned about the axis from ear to ear, so that closing is one turn of the joint.
        const [x, away] = [Math.sin(out), Math.cos(out)];
        const [y, z] = [away * Math.sin(up), away * Math.cos(up)];
        normal.push(x, y, z);
        at.push(
          ball.at.x + x * ball.radius * LID_SCALE,
          ball.at.y + y * ball.radius * LID_SCALE,
          ball.at.z + z * ball.radius * LID_SCALE,
        );
        uv.push(u, v);
        // Lashes: the edge is dark.
        const paint = row === 0 ? 0.16 : row === 1 ? 0.78 : 0.86;
        color.push(paint, paint * (row === 0 ? 1 : 0.96), paint * (row === 0 ? 1 : 0.94));
        sides.push(side);
      }
    }
    const wide = COLUMNS + 1;
    for (let row = 0; row < ROWS; row += 1) {
      for (let column = 0; column < COLUMNS; column += 1) {
        const a = first + row * wide + column;
        index.push(a, a + 1, a + wide, a + 1, a + wide + 1, a + wide);
      }
    }
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(at), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(color), 3));
  const { skinIndex, skinWeight } = hang(sides.length, (i) => sides[i]!);
  geometry.setAttribute('skinIndex', skinIndex);
  geometry.setAttribute('skinWeight', skinWeight);
  geometry.setIndex(index);
  return geometry;
}
