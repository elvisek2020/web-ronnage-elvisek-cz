/**
 * P1 (docs/milestones/T1.md §7.4, 7): little crabs on the bare shoals that run from one's feet. A picture only: no entities, nobody can click them. They
 * live around the figure, one that is left behind comes up again ahead of it, and the water takes them all.
 */
import { tideKindAt, type TideGround } from '@ronnage/shared';
import { InstancedMesh, MeshLambertMaterial, Object3D, type BufferGeometry } from 'three';
import { PropSink } from '../town/prop-sink';
import { hash01 } from '../world/ground-palette';

export const MOST_CRABS = 24;
/** They live between these distances from the figure, run when it comes nearer than `scareM` and until it is `calmM` away. */
const LIFE = { fromM: 5, toM: 15, gone: 18, scareM: 3.2, calmM: 6 } as const;
const RUN_MPS = 2.6;
/** Digging itself in or out (s). */
const DIG_S = 0.35;
/** So much bare sand over the water they want (m). */
const DRY_M = 0.03;

interface Spot {
  readonly x: number;
  readonly z: number;
}
interface Crab {
  x: number;
  z: number;
  heading: number;
  runs: boolean;
  /** 0 = in the sand, 1 = out. */
  out: number;
  /** Seconds until it tries again to come out. */
  waits: number;
}

export type BareAt = (x: number, z: number) => boolean;

/** Where bare shoals lie now. */
export const bareSand =
  (ground: TideGround, levelAt: (x: number, z: number) => number): BareAt =>
  (x, z) =>
    tideKindAt(ground, x, z) !== 'none' && ground.heightAt(x, z) > levelAt(x, z) + DRY_M;

/** Their little lives, without a picture (tested). */
export class CrabLife {
  readonly crabs: Crab[] = Array.from({ length: MOST_CRABS }, (_, i) => ({
    ...{ x: 0, z: 0, heading: 0, runs: false, out: 0 },
    waits: (i % 6) * 0.12,
  }));
  private drawn = 0;

  update(dtS: number, self: Spot, bareAt: BareAt): void {
    for (const crab of this.crabs) {
      const [dx, dz] = [crab.x - self.x, crab.z - self.z];
      const away = Math.hypot(dx, dz);
      const stays = crab.waits <= 0 && away < LIFE.gone && bareAt(crab.x, crab.z);
      if (!stays) {
        crab.out = Math.max(0, crab.out - dtS / DIG_S);
        if (crab.out > 0) continue;
        crab.waits = crab.waits > 0 ? crab.waits - dtS : 0;
        if (crab.waits <= 0) this.comeUp(crab, self, bareAt);
        continue;
      }
      crab.out = Math.min(1, crab.out + dtS / DIG_S);
      if (away < LIFE.scareM) {
        if (!crab.runs) crab.heading = Math.atan2(dx, dz) + (this.random() - 0.5) * 1.1;
        crab.runs = true;
      } else if (away > LIFE.calmM) crab.runs = false;
      if (!crab.runs) continue;
      crab.x += Math.sin(crab.heading) * RUN_MPS * dtS;
      crab.z += Math.cos(crab.heading) * RUN_MPS * dtS;
    }
  }

  private comeUp(crab: Crab, self: Spot, bareAt: BareAt): void {
    const angle = this.random() * Math.PI * 2;
    const metres = LIFE.fromM + Math.sqrt(this.random()) * (LIFE.toM - LIFE.fromM);
    crab.x = self.x + Math.sin(angle) * metres;
    crab.z = self.z + Math.cos(angle) * metres;
    crab.heading = this.random() * Math.PI * 2;
    crab.runs = false;
    crab.waits = bareAt(crab.x, crab.z) ? 0 : 0.6 + this.random();
  }

  private random(): number {
    return hash01(this.drawn++, 41, 9);
  }
}

/** Runs sideways, as crabs do: its way is +x. About 20 cm from claw to claw. */
function crabGeometry(): BufferGeometry {
  const s = new PropSink();
  const quiet = { noAo: true } as const;
  s.blob([0.075, 0.035, 0.055], [0, 0.055, 0], 0xb5623c, { ...quiet, detail: 0 });
  for (const side of [-1, 1]) {
    for (const leg of [-0.03, 0, 0.03])
      s.bar([side * 0.05, 0.06, leg], [side * 0.13, 0, leg * 1.9], 0.007, 0x8c4a30, quiet, 3);
    s.bar([side * 0.05, 0.055, 0.04], [side * 0.075, 0.06, 0.1], 0.013, 0xc9774b, quiet, 3);
    s.blob([0.022, 0.017, 0.03], [side * 0.07, 0.062, 0.12], 0xd48a5a, { ...quiet, detail: -1 });
  }
  return s.build()!;
}

export class Crabs {
  readonly mesh: InstancedMesh<BufferGeometry, MeshLambertMaterial>;
  private readonly life = new CrabLife();
  private readonly body = new Object3D();

  constructor() {
    const material = new MeshLambertMaterial({ vertexColors: true });
    material.name = 'tide:crabs';
    this.mesh = new InstancedMesh(crabGeometry(), material, MOST_CRABS);
    this.mesh.name = 'tide:crabs';
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.body.rotation.order = 'YXZ';
  }

  update(
    dtS: number,
    timeS: number,
    self: Spot,
    bareAt: BareAt,
    heightAt: (x: number, z: number) => number,
  ): void {
    this.life.update(Math.min(dtS, 0.1), self, bareAt);
    const { body, mesh } = this;
    let count = 0;
    this.life.crabs.forEach((crab, i) => {
      if (crab.out <= 0) return;
      const step = crab.runs ? Math.sin(timeS * 38 + i) : 0;
      body.position.set(
        crab.x,
        heightAt(crab.x, crab.z) + 0.012 * Math.abs(step) - 0.06 * (1 - crab.out),
        crab.z,
      );
      body.rotation.set(0, crab.heading - Math.PI / 2, 0.09 * step);
      body.scale.setScalar((0.85 + 0.35 * hash01(i, 3, 5)) * (0.4 + 0.6 * crab.out));
      body.updateMatrix();
      mesh.setMatrixAt(count++, body.matrix);
    });
    mesh.count = count;
    mesh.visible = count > 0;
    mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}
