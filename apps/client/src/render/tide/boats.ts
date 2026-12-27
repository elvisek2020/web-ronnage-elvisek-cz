/**
 * P1 (docs/milestones/T1.md §7.4, 5): the boats and buoys the tide lifts. They look like those of the harbour (`town/small-props.ts`), but the town bakes
 * its boats where they float; these lie on the sand at low water, a little on their side, and come up with the sea. One batch: one draw call, one more
 * in the shadow pass. An upturned boat is a thing of the ground and stays with the town.
 */
import {
  decodeGroundRuns,
  heightFieldAt,
  TIDE_RISE_SCALE,
  type MapProp,
  type ZoneScene,
} from '@ronnage/content-schema';
import type { TideGround } from '@ronnage/shared';
import {
  BatchedMesh,
  Matrix4,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Mesh,
  type MeshLambertMaterial,
} from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { createBoatMirrors, MIRROR_LIFT_M, planBoatMirrors } from '../town/boat-mirrors';
import { PropSink } from '../town/prop-sink';
import { addSmallProp } from '../town/small-props';
import { TOWN_MOTION_KINDS } from '../town/town-animation';
import { townHash } from '../town/town-models';
import { planTownSectors } from '../town/town-plan';

/** Lying boats lean so far to one side (radians); buoys only lie. */
const LEAN = 0.13;
/** The last rise of the water before it lifts a boat rights it (m). */
const LIFTS_M = 0.2;
/** A boat that swims rides so much higher than it was built (m): its floor lies 2 cm under the waterline and the sheet of water would cover it. */
const DRY_M = 0.1;
/** A keel digs itself in (m). */
const SUNK_M = 0.17;
/** Nearer than this to the figure they have every plank (m). */
const NEAR_M = 60;
const BOB = { m: 0.06, roll: 0.035 } as const;

const canFloat = (prop: MapProp): boolean =>
  prop.model === 'boat' && prop.style !== 'boat_upturned';

/** The boats of a map the tide lifts: the town must not draw them too. Pure. */
export function tidalBoats(
  props: readonly MapProp[],
  riseAt: (x: number, z: number) => number,
): MapProp[] {
  return props.filter((prop) => canFloat(prop) && riseAt(prop.x, prop.z) > 0);
}

/** `TideGround.riseAt` of a scene without opening the whole ground; null = a map without a tide. */
export function riseOf({ height, tide }: ZoneScene): ((x: number, z: number) => number) | null {
  if (!tide || !height) return null;
  const { cols, rows, runs } = tide.rise;
  const field = {
    ...{ spacing: height.spacing_m, cols, rows },
    heights: Float32Array.from(decodeGroundRuns(runs, cols * rows)),
  };
  return (x, z) => heightFieldAt(field, x, z) / TIDE_RISE_SCALE;
}

/** Height of the waterline of a boat, and how freely it floats (0 = it lies, 1 = it swims). Pure (tested). */
export function boatPose(
  level: number,
  groundM: number,
  keelM: number,
): { readonly y: number; readonly afloat: number } {
  const lying = groundM + keelM - SUNK_M;
  const t = Math.min(Math.max((level - lying) / LIFTS_M + 1, 0), 1);
  return { y: Math.max(level, lying), afloat: t * t * (3 - 2 * t) };
}

interface Boat {
  readonly prop: MapProp;
  readonly groundM: number;
  readonly rise: number;
  /** From the waterline down to the lowest plank. */
  readonly keelM: number;
  readonly lean: number;
  readonly phase: number;
  readonly near: number;
  readonly far: number;
  readonly cargo: number;
}

/** The boat in its own space, the waterline at 0; what the shader would move with the waves the matrix does here. */
function boatGeometry(prop: MapProp, detail: 'near' | 'far'): BufferGeometry | null {
  const sink = new PropSink();
  addSmallProp(sink, prop, detail, { heightAt: () => 0, waterLevelAt: () => 0 });
  const geometry = sink.build();
  if (!geometry) return null;
  geometry.translate(-prop.x, 0, -prop.z);
  const pivot = geometry.getAttribute('townPivot');
  const motion = geometry.getAttribute('townMotion');
  for (let i = 0; i < pivot.count; i++) {
    pivot.setXYZ(i, pivot.getX(i) - prop.x, pivot.getY(i), pivot.getZ(i) - prop.z);
    if (motion.getX(i) === TOWN_MOTION_KINDS.bob) motion.setX(i, TOWN_MOTION_KINDS.none);
  }
  return geometry;
}

/** The floor of a small boat over the water at the lowest point of its wave (m): under 0 the sheet covers it. */
export const driestM = (): number => DRY_M - BOB.m + HOLD.floorM;

/** Floor of a small boat over its waterline, and how far from its middle the goods stand (m). */
const HOLD = { floorM: -0.02, aftM: 0.75 } as const;

/** Sacks fore and barrels aft, in the space of the boat. */
function cargoGeometry(prop: MapProp): BufferGeometry | null {
  const sink = new PropSink();
  const at = { heightAt: () => HOLD.floorM, waterLevelAt: () => 0 };
  for (const [style, way] of [
    ['sacks', 1],
    ['barrels', -1],
  ] as const) {
    const [x, z] = [Math.sin(prop.rot) * HOLD.aftM * way, Math.cos(prop.rot) * HOLD.aftM * way];
    addSmallProp(
      sink,
      { ...prop, model: 'clutter', style, x: prop.x + x, z: prop.z + z },
      'near',
      at,
    );
  }
  return sink.build()?.translate(-prop.x, 0, -prop.z) ?? null;
}

const canCarry = ({ style }: MapProp): boolean => style === 'boat_small';

export class TidalBoats {
  private loaded: Boat | null = null;
  readonly mesh: BatchedMesh;
  /** What they leave on the water; its height is that of the sea. */
  readonly mirrors: Mesh | null;
  private readonly boats: readonly Boat[];
  private readonly stopMirrors: () => void;
  private readonly at = new Vector3();
  private readonly turn = new Quaternion();
  private readonly keel = new Vector3();
  private readonly one = new Vector3(1, 1, 1);
  private readonly matrix = new Matrix4();

  constructor(
    props: readonly MapProp[],
    ground: Pick<TideGround, 'heightAt' | 'riseAt'>,
    material: MeshLambertMaterial,
    air: AtmosphereUniforms,
  ) {
    const built = props.map((prop) => ({
      prop,
      shapes: [
        ...(['near', 'far'] as const).map((detail) => boatGeometry(prop, detail)),
        canCarry(prop) ? cargoGeometry(prop) : null,
      ],
    }));
    const all = built.flatMap(({ shapes }) => shapes).filter((shape) => shape !== null);
    const sum = (count: (shape: BufferGeometry) => number) =>
      all.reduce((total, shape) => total + count(shape), 0);
    this.mesh = new BatchedMesh(
      Math.max(all.length, 1),
      sum((shape) => shape.getAttribute('position').count),
      sum((shape) => shape.getIndex()?.count ?? 0),
      material,
    );
    this.mesh.name = 'tide:boats';
    this.mesh.sortObjects = false;
    this.mesh.frustumCulled = false;
    const add = (shape: BufferGeometry | null) => {
      if (!shape) return -1;
      const id = this.mesh.addInstance(this.mesh.addGeometry(shape));
      this.mesh.setVisibleAt(id, false);
      return id;
    };
    this.boats = built.map(({ prop, shapes: [near = null, far = null, cargo = null] }) => {
      const shape = near ?? far;
      shape?.computeBoundingBox();
      return {
        prop,
        groundM: ground.heightAt(prop.x, prop.z),
        rise: ground.riseAt(prop.x, prop.z),
        keelM: -(shape?.boundingBox?.min.y ?? 0),
        lean: prop.style === 'boat_buoys' ? 0 : townHash(prop, 8) < 0.5 ? -LEAN : LEAN,
        phase: townHash(prop, 7) * 6.28,
        near: add(near),
        far: add(far),
        cargo: add(cargo),
      };
    });
    for (const shape of all) shape.dispose();
    const mirrors = createBoatMirrors(
      planBoatMirrors(
        planTownSectors(props),
        () => 0,
        (x, z) => ground.heightAt(x, z),
      ),
      air,
    );
    this.mirrors = mirrors?.mesh ?? null;
    if (this.mirrors) {
      this.mirrors.name = 'tide:boat_mirrors';
      // Over the sheet, which is drawn at 2.
      this.mirrors.renderOrder = 2.2;
    }
    this.stopMirrors = () => mirrors?.dispose();
  }

  /** Loads the boat nearest to the middle of that ground, null = none. */
  load(ground: { readonly x: number; readonly z: number; readonly radius: number } | null): void {
    let least = ground?.radius ?? 0;
    this.loaded = null;
    for (const boat of ground ? this.boats : []) {
      const metres = Math.hypot(boat.prop.x - ground!.x, boat.prop.z - ground!.z);
      if (boat.cargo < 0 || metres > least) continue;
      [this.loaded, least] = [boat, metres];
    }
    for (const boat of this.boats)
      if (boat.cargo >= 0) this.mesh.setVisibleAt(boat.cargo, boat === this.loaded);
  }

  /** `levelOf` = the level where the sea rises by this share. */
  update(
    focus: { readonly x: number; readonly z: number },
    levelOf: (rise: number) => number,
    timeS: number,
    plain: boolean,
  ): void {
    const { at, keel, matrix, mesh, one, turn } = this;
    for (const boat of this.boats) {
      const { far, groundM, keelM, lean, near, phase, prop, rise } = boat;
      const { afloat, y } = boatPose(levelOf(rise), groundM, keelM);
      const wave = Math.sin(timeS * 1.1 + phase);
      at.set(prop.x, y + (DRY_M + BOB.m * wave) * afloat, prop.z);
      keel.set(Math.sin(prop.rot), 0, Math.cos(prop.rot));
      turn.setFromAxisAngle(
        keel,
        lean * (1 - afloat) + BOB.roll * afloat * Math.sin(timeS * 0.8 + phase),
      );
      matrix.compose(at, turn, one);
      const isNear = near >= 0 && !plain && Math.hypot(prop.x - focus.x, prop.z - focus.z) < NEAR_M;
      if (near >= 0) mesh.setVisibleAt(near, isNear);
      if (far >= 0) mesh.setVisibleAt(far, !isNear);
      const drawn = isNear ? near : far;
      if (drawn >= 0) mesh.setMatrixAt(drawn, matrix);
      if (boat === this.loaded) mesh.setMatrixAt(boat.cargo, matrix);
    }
    if (this.mirrors) {
      // On the water and not over it: the floor of a boat that swims comes down to 2 cm above (`driestM`).
      this.mirrors.position.y = levelOf(1) - MIRROR_LIFT_M;
      this.mirrors.visible = !plain;
    }
  }

  /** The nearest boat that swims within `reachM`, null = none: they creak. */
  creaks(
    { x, z }: { readonly x: number; readonly z: number },
    levelOf: (rise: number) => number,
    reachM: number,
  ): { readonly x: number; readonly z: number } | null {
    let best: MapProp | null = null;
    let least = reachM;
    for (const { groundM, keelM, prop, rise } of this.boats) {
      const metres = Math.hypot(prop.x - x, prop.z - z);
      if (metres >= least || boatPose(levelOf(rise), groundM, keelM).afloat < 0.5) continue;
      [best, least] = [prop, metres];
    }
    return best;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.mirrors?.removeFromParent();
    this.stopMirrors();
  }
}
