/**
 * P1 (docs/milestones/T1.md §7.4, 6): the mast with the bell of Brodec and the leaning stone in the south. They are no props: the map only closes the
 * ground under them, with the sizes of `TIDE_STANDS` (tools/map-gen/src/tide.ts), so whoever moves one moves both. The bell swings when the warning
 * begins; the stone does nothing and nobody explains it.
 */
import type { TideGround } from '@ronnage/shared';
import {
  type BufferAttribute,
  type BufferGeometry,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Vector3,
  type MeshLambertMaterial,
} from 'three';
import { registerNightLight, type AtmosphereUniforms } from '../atmosphere';
import { PropSink, type Point } from '../town/prop-sink';
import { smallPropMaterial } from '../town/town-life';
import { createTownFade } from '../town/town-material';
import { plain } from '../figures/roofs';
import { ROOF_FADE_FOCUS_LIFT_M, ROOF_FADE_S } from '../world/roof-fade';
import { wordRings } from './word-rings';

/** The map they stand on. */
export const LANDMARKS_MAP = 'map.greenhollow';
/** `BRODEC.mast` of the generator: two posts `spread` to both sides, closed `radius` around each. */
export const MAST = { x: 447, z: 1676, spread: 2.1, radius: 0.5, highM: 15 } as const;
/** `TIDE_STONE`. */
export const STONE = { x: 346, z: 1938, radius: 1.3, highM: 4.6 } as const;
/** The bell hangs from here (m over the ground). */
const BELL_Y = 12.9;
const WOOD = 0x5f4a35;
const WOOD_DARK = 0x46372a;
const BRONZE = 0x94692b;
const SLAB = 0x8b9196;
const RUNE = 0xc4efe3;
/** Corners of the slab, and how flat it is. */
const CORNERS = 7;
const FLAT = 0.72;
/** Metres it leans out per metre of height. */
const SLANT = 0.1;

/** How far the bell hangs aside (radians), `sinceMs` after the warning began: it swings itself out. Pure (tested). */
export function bellAngle(sinceMs: number | null): number {
  if (sinceMs === null || sinceMs < 0) return 0;
  const s = sinceMs / 1000;
  return 0.62 * Math.min(s / 1.5, 1) * Math.exp(-s / 14) * Math.sin(s * 2.4);
}

/** The mast hides whoever stands this near behind it, seen from the camera (m beside the line of sight), and fills the picture so near to the camera. */
const HIDES_M = 3;
const LENS_M = 6;
interface At {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Does the mast stand between the camera and the figure, or right before the camera? It gives way then like a house of Kotvín. Pure (tested). */
export function mastInTheWay(camera: At, figure: At, footY: number): boolean {
  const [dx, dz] = [figure.x - camera.x, figure.z - camera.z];
  const length = Math.hypot(dx, dz) || 1;
  const along = ((MAST.x - camera.x) * dx + (MAST.z - camera.z) * dz) / length;
  const beside = Math.abs((MAST.x - camera.x) * dz - (MAST.z - camera.z) * dx) / length;
  if (Math.hypot(MAST.x - camera.x, MAST.z - camera.z) < LENS_M)
    return camera.y < footY + MAST.highM + 2;
  if (along < 0 || along > length - 1 || beside > HIDES_M) return false;
  const sightY =
    camera.y + (figure.y + ROOF_FADE_FOCUS_LIFT_M - camera.y) * Math.min(1, along / length);
  return sightY < footY + MAST.highM;
}

/** Owner of everything of the mast in the slots of the fade (`town-life.ts`). */
const MAST_OWNER = 1;

function drawMast(s: PropSink): void {
  const { highM, spread } = MAST;
  const inwards = (y: number) => spread - (y / highM) * 0.75;
  for (const side of [-1, 1]) {
    const at = (y: number): Point => [side * inwards(y), y, 0];
    s.bar(at(-0.6), at(highM), 0.3, WOOD);
    // Straps of iron, and wedges at the foot within the closed ground.
    for (const y of [0.9, 7.1, 12.9])
      s.box(0.52, 0.1, 0.52, [side * inwards(y), y, 0], 0x3b3d40, { noAo: true });
  }
  s.box(2 * inwards(13.4) + 1.3, 0.42, 0.5, [0, 13.4, 0], WOOD, { noAo: true });
  s.box(2 * inwards(7.2) + 0.9, 0.36, 0.36, [0, 7.2, 0], WOOD, { noAo: true });
  for (const side of [-1, 1])
    s.bar([side * inwards(7.4), 7.4, 0], [side * -0.15 * inwards(12.9), 13.2, 0], 0.12, WOOD_DARK, {
      noAo: true,
    });
  // The lamp on the arm that looks to Kotvín.
  const lamp = -(inwards(13.4) + 0.5);
  s.bar([lamp, 13.3, 0], [lamp, 12.75, 0], 0.025, 0x3b3d40, { noAo: true }, 3);
  s.cyl(0.13, 0.17, 0.36, [lamp, 12.5, 0], 0xffd9a0, { segments: 6, glow: 3, noAo: true });
  s.cyl(0.03, 0.24, 0.14, [lamp, 12.76, 0], 0x3b3d40, { segments: 6, noAo: true });
}

/** Hangs from the origin. */
function drawBell(s: PropSink): void {
  const quiet = { noAo: true } as const;
  s.bar([0, 0.2, 0], [0, -0.3, 0], 0.08, 0x3b3d40, quiet);
  s.lathe(
    [
      [1.08, -1.95],
      [0.98, -1.78],
      [0.76, -1.35],
      [0.64, -0.85],
      [0.5, -0.5],
      [0.02, -0.28],
    ],
    [0, 0, 0],
    BRONZE,
    { ...quiet, segments: 14 },
  );
  s.bar([0, -0.4, 0], [0, -1.95, 0], 0.04, 0x3b3d40, quiet, 3);
  s.blob([0.15, 0.18, 0.15], [0, -2.0, 0], 0x3b3d40, quiet);
}

/** Corner `i` of the slab at height `y`. */
function corner(i: number, y: number): Point {
  const angle = ((i % CORNERS) / CORNERS) * Math.PI * 2;
  const r =
    (1.12 - (Math.max(y, 0) / STONE.highM) * 0.42) * (1 + 0.09 * Math.sin((i % CORNERS) * 7.1));
  return [Math.sin(angle) * r + SLANT * y, y, Math.cos(angle) * r * FLAT];
}

function drawStone(s: PropSink): void {
  const rows = [-0.8, 0.6, 2, 3.4, STONE.highM - 0.25];
  const quiet = { noAo: false } as const;
  s.patch(
    CORNERS,
    rows.length - 1,
    (u, v) => corner(Math.round(u * CORNERS), rows[Math.round(v * (rows.length - 1))]!),
    () => SLAB,
    quiet,
  );
  const top = Array.from({ length: CORNERS }, (_, i) => corner(i, rows.at(-1)!));
  const middle: Point = [SLANT * STONE.highM, STONE.highM, 0];
  s.patch(
    CORNERS,
    1,
    (u, v) => (v > 0.5 ? middle : top[Math.round(u * CORNERS) % CORNERS]!),
    () => 0x9aa0a4,
    quiet,
  );
}

/** Three rings of strokes, each a little different, as somebody cut them: every ring has the same number of corners, the lowest one first. */
function drawRunes(s: PropSink): void {
  [1.15, 2.05, 2.9].forEach((y, ring) => {
    for (let i = 0; i < CORNERS; i++) {
      const [a, b] = [new Vector3(...corner(i, y)), new Vector3(...corner(i + 1, y))];
      const out = new Vector3(b.z - a.z, 0, a.x - b.x).normalize();
      if (out.dot(new Vector3(a.x - SLANT * y, 0, a.z)) < 0) out.negate();
      for (let k = 0; k < 3; k++) {
        const seed = ring * 31 + i * 7 + k * 3;
        const p = a
          .clone()
          .lerp(b, 0.2 + k * 0.3)
          .addScaledVector(out, 0.012);
        const long = 0.42 + 0.13 * Math.sin(seed * 2.3);
        s.box(0.1, long, 0.06, [p.x, p.y, p.z], RUNE, {
          noAo: true,
          rot: [0, Math.atan2(out.x, out.z), 0.5 * Math.sin(seed * 1.7)],
        });
      }
    }
  });
}

export class Landmarks {
  readonly meshes: readonly Mesh[];
  private readonly bell: Mesh;
  private readonly unregister: () => void;
  private readonly fade = createTownFade();
  private readonly material: MeshLambertMaterial;
  private readonly mastM: number;
  private readonly runes: Mesh<BufferGeometry, MeshBasicMaterial>;
  private readonly cut: Float32Array;
  private readonly glows = [NaN, NaN, NaN];
  /** Where the picture was taken from last, null = the mast was not in it. */
  private eye: Vector3 | null = null;

  constructor(
    ground: Pick<TideGround, 'heightAt'>,
    air: Pick<AtmosphereUniforms, 'uTime' | 'uWind' | 'uNightLights'>,
  ) {
    const material = (this.material = smallPropMaterial(air, this.fade));
    const mastM = (this.mastM = ground.heightAt(MAST.x, MAST.z));
    const still = new PropSink();
    still.place(MAST.x, mastM, MAST.z, 0, 0.31, undefined, MAST_OWNER);
    drawMast(still);
    still.place(STONE.x, ground.heightAt(STONE.x, STONE.z), STONE.z, 0.5, 0.77);
    drawStone(still);
    const bell = new PropSink();
    bell.place(0, 0, 0, 0, 0, undefined, MAST_OWNER);
    drawBell(bell);
    this.bell = new Mesh(bell.build()!, material);
    this.bell.name = 'tide:bell';
    this.bell.position.set(MAST.x, mastM + BELL_Y, MAST.z);
    const stands = new Mesh(still.build()!, material);
    stands.name = 'tide:landmarks';
    // The layer never hears of the camera, but whoever is drawn does.
    stands.onBeforeRender = (_renderer, _scene, camera) =>
      void (this.eye ??= new Vector3()).setFromMatrixPosition(camera.matrixWorld);
    const runes = new PropSink();
    runes.place(STONE.x, ground.heightAt(STONE.x, STONE.z), STONE.z, 0.5, 0.77);
    drawRunes(runes);
    this.runes = new Mesh(plain(runes.build()!), new MeshBasicMaterial({ vertexColors: true }));
    this.runes.name = 'tide:runes';
    this.cut = Float32Array.from(this.runes.geometry.getAttribute('color').array);
    this.glow();
    this.meshes = [stands, this.bell, this.runes];
    this.unregister = registerNightLight(MAST.x - 1.9, mastM + 12.4, MAST.z, 0xffb566, 0.9);
  }

  /** `figure` = the own one with the height of its feet, null = it is not there. */
  update(sinceWarningMs: number | null, figure: At | null, dtS: number): void {
    this.bell.rotation.x = bellAngle(sinceWarningMs);
    const slot = this.fade.value[0]!;
    const gone = this.eye !== null && figure !== null && mastInTheWay(this.eye, figure, this.mastM);
    const step = Math.max(dtS, 0) / ROOF_FADE_S;
    slot.set(MAST_OWNER, Math.max(0, Math.min(1, slot.y + (gone ? step : -step))), 0);
    this.eye = null;
    this.glow();
  }

  /** P4: the rings are the voice of the stone (`word-rings.ts`). */
  private glow(): void {
    const color = this.runes.geometry.getAttribute('color') as BufferAttribute;
    const each = this.cut.length / 3;
    wordRings().forEach((level, ring) => {
      if (Math.abs(level - this.glows[ring]!) < 0.01) return;
      this.glows[ring] = level;
      for (let i = ring * each; i < (ring + 1) * each; i += 1)
        color.array[i] = this.cut[i]! * level;
      color.needsUpdate = true;
    });
  }

  dispose(): void {
    this.unregister();
    this.material.dispose();
    this.runes.material.dispose();
    for (const mesh of this.meshes) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
  }
}

/** For the test: everything of the stone and the mast below a head, as points of the world. */
export function standsLow(ground: Pick<TideGround, 'heightAt'>, underM: number): Vector3[] {
  const out: Vector3[] = [];
  for (const [draw, at] of [
    [drawMast, MAST],
    [drawStone, STONE],
  ] as const) {
    const sink = new PropSink();
    draw(sink);
    const position = sink.build()!.getAttribute('position');
    const move = new Matrix4().makeRotationY(at === STONE ? 0.5 : 0);
    for (let i = 0; i < position.count; i++) {
      const p = new Vector3().fromBufferAttribute(position, i).applyMatrix4(move);
      if (p.y > 0 && p.y < underM)
        out.push(p.add(new Vector3(at.x, ground.heightAt(at.x, at.z), at.z)));
    }
  }
  return out;
}
