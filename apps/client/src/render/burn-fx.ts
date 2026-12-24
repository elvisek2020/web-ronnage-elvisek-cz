/**
 * M4.18 (docs/milestones/M4.18.md §2.6): a burn on ground that hurts: sparks that jump up at the feet and a
 * small puff of smoke, for every character in sight. All burns share two instanced meshes, so a crowd on
 * hot ground costs two draw calls; quality `low` draws none. `burnSpark` and `burnPuff` are pure.
 */
import {
  AdditiveBlending,
  Color,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  OctahedronGeometry,
  Quaternion,
  Vector3,
  type Scene,
} from 'three';
import type { FxPositionOf } from './skill-fx';

export const BURN_S = 0.55;
export const BURN_SPARKS = 10;
export const BURN_PUFFS = 3;
/** Most burns drawn at once; the oldest goes first. */
const MAX_BURNS = 12;
const SPARK_COLOR = new Color(0xffa63d);

export interface BurnPart {
  /** Metres from the feet. */
  x: number;
  y: number;
  z: number;
  /** Size, 0 = gone. */
  scale: number;
  /** 1 = full light, falls to 0. */
  light: number;
}

/** Repeatable numbers in [0, 1) per part: the same burn looks the same in a photo. */
const part = (index: number, salt: number): number => {
  const value = Math.sin((index + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return value - Math.floor(value);
};

/** Spark `index` of a burn `elapsedS` after it began: thrown up and outwards, pulled back down. */
export function burnSpark(index: number, elapsedS: number, radius: number): BurnPart {
  const life = BURN_S * (0.6 + 0.4 * part(index, 1));
  if (!(elapsedS >= 0) || elapsedS >= life) return { x: 0, y: 0, z: 0, scale: 0, light: 0 };
  const angle = ((index + 0.6 * part(index, 2)) / BURN_SPARKS) * Math.PI * 2;
  const out = radius * (0.5 + 0.4 * part(index, 3)) + elapsedS * (0.35 + 0.5 * part(index, 4));
  const speed = 2.7 + 1.5 * part(index, 5);
  const left = 1 - elapsedS / life;
  return {
    x: Math.cos(angle) * out,
    y: 0.1 + speed * elapsedS - 2.4 * elapsedS * elapsedS,
    z: Math.sin(angle) * out,
    scale: 0.35 + 0.65 * left,
    light: Math.min(1, left * 1.6),
  };
}

/** Puff `index`: grows while it rises, then is gone. */
export function burnPuff(index: number, elapsedS: number, radius: number): BurnPart {
  if (!(elapsedS >= 0) || elapsedS >= BURN_S) return { x: 0, y: 0, z: 0, scale: 0, light: 0 };
  const share = elapsedS / BURN_S;
  const angle = (index / BURN_PUFFS + 0.13) * Math.PI * 2;
  return {
    x: Math.cos(angle) * radius * 0.7,
    y: 0.2 + 1.1 * share * (0.8 + 0.4 * part(index, 6)),
    z: Math.sin(angle) * radius * 0.7,
    scale: Math.sin(Math.PI * Math.sqrt(share)) * (0.8 + 0.4 * part(index, 7)),
    light: 1 - share,
  };
}

interface Burn {
  entityId: number;
  bornMs: number;
}

export class BurnEffects {
  private readonly burns: Burn[] = [];
  private readonly sparks: InstancedMesh;
  private readonly puffs: InstancedMesh;
  private readonly matrix = new Matrix4();
  private readonly turn = new Quaternion();
  private readonly at = new Vector3();
  private readonly size = new Vector3();
  private readonly color = new Color();
  private minimal = false;

  constructor(scene: Scene) {
    this.sparks = new InstancedMesh(
      new OctahedronGeometry(0.1, 0).scale(0.7, 1.7, 0.7),
      new MeshBasicMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending }),
      MAX_BURNS * BURN_SPARKS,
    );
    this.puffs = new InstancedMesh(
      new IcosahedronGeometry(0.3, 1),
      new MeshBasicMaterial({
        color: 0x3a332e,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      }),
      MAX_BURNS * BURN_PUFFS,
    );
    this.puffs.renderOrder = 2;
    this.sparks.renderOrder = 3;
    for (const mesh of [this.puffs, this.sparks]) {
      mesh.name = 'burn-fx';
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
    }
  }

  /** Quality `low` draws nothing. */
  setMinimal(minimal: boolean): void {
    this.minimal = minimal;
    if (minimal) this.clear();
  }

  spawn(entityId: number, nowMs: number): void {
    if (this.minimal) return;
    this.burns.push({ entityId, bornMs: nowMs });
    if (this.burns.length > MAX_BURNS) this.burns.shift();
  }

  update(nowMs: number, positionOf: FxPositionOf): void {
    if (this.burns.length === 0 && !this.sparks.visible) return;
    let sparks = 0;
    let puffs = 0;
    for (let i = this.burns.length - 1; i >= 0; i -= 1) {
      const burn = this.burns[i] as Burn;
      const elapsedS = (nowMs - burn.bornMs) / 1000;
      if (elapsedS >= BURN_S) {
        this.burns.splice(i, 1);
        continue;
      }
      const feet = positionOf(burn.entityId);
      if (!feet) continue;
      const radius = Math.max(0.3, Math.min(0.6, feet.radius));
      for (let k = 0; k < BURN_SPARKS; k += 1) {
        const one = burnSpark(k, elapsedS, radius);
        if (one.scale === 0) continue;
        this.color.copy(SPARK_COLOR).multiplyScalar(one.light * 2.6);
        this.sparks.setColorAt(sparks, this.color);
        this.place(this.sparks, sparks++, feet, one);
      }
      for (let k = 0; k < BURN_PUFFS; k += 1) {
        const one = burnPuff(k, elapsedS, radius);
        if (one.scale > 0) this.place(this.puffs, puffs++, feet, one);
      }
    }
    this.show(this.sparks, sparks);
    this.show(this.puffs, puffs);
    if (this.sparks.instanceColor) this.sparks.instanceColor.needsUpdate = true;
  }

  /** Leaving the world, new room. */
  clear(): void {
    this.burns.length = 0;
    this.show(this.sparks, 0);
    this.show(this.puffs, 0);
  }

  get count(): number {
    return this.burns.length;
  }

  private place(
    mesh: InstancedMesh,
    index: number,
    feet: { x: number; y: number; z: number },
    { x, y, z, scale }: BurnPart,
  ): void {
    this.at.set(feet.x + x, feet.y + y, feet.z + z);
    this.size.setScalar(scale);
    mesh.setMatrixAt(index, this.matrix.compose(this.at, this.turn, this.size));
  }

  private show(mesh: InstancedMesh, count: number): void {
    mesh.count = count;
    mesh.visible = count > 0;
    if (count > 0) mesh.instanceMatrix.needsUpdate = true;
  }
}
