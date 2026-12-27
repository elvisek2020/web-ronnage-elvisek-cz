/**
 * P2, P3 (docs/milestones/T2.md §7.4): a creature that lives in something the sea lost. Its body is the beetle like that of every crab (`CreatureFigure`), its house
 * (`roofs.ts`) sits on the shell and rocks a beat behind the steps. Beaten (`defeat: moves_out`) it leaves the house on the sand and hurries off, which only the picture
 * says: the server calls it dead as ever and keeps the body where it fell. A house as big as a hut comes out of the sand and goes into it again.
 */
import type { MobRoof, MobTenant } from '@ronnage/content-schema';
import { Bone, Group, Mesh, type Object3D } from 'three';
import { CreatureFigure, type CreatureFigureOptions } from './creature-figure';
import { type Beaten, flightPose, type FlightPlan, goneAtS, planFlight } from './flight';
import { freeGround } from './free-ground';
import type { Fled, MobBody } from './mob-body';
import { Housed, readyForHouse } from './housed';
import { lanternGeometry, ROOF_LOOKS, roofGeometry, roofMaterial } from './roofs';
import { Halos } from '../halos';
import { nightLightLevel } from '../atmosphere/night-lights';
import { lightPoolMesh } from '../world/light-pools';

/** The crab without its house: it slips out, turns and is in the sand. `smoke_s` = so long before its end it digs itself in. */
const MOVES_OUT = { tear_s: 0.35, run_s: 2.4, speed_mps: 4.6, smoke_s: 0.7 } as const;
/** The house lies there as long as the body of the server (`balance.spawn.corpse_s` 4 s), then the sand takes it. */
export const HOUSE_LIES_S = 2.6;
const HOUSE_SINKS_S = 1.3;
/** From this mob scale on a house is a landmark: it does not just appear. */
export const HUT_SCALE = 3;
export const RISES_S = 1.5;
/** So deep it lies before it rises, as a share of its height. */
const BURIED = 1.05;
/** Radians of a step per metre at scale 1, and how far behind the house is (radians). */
const STEP_RATE = 5.2;
const BEHIND = 0.9;

const LAMP_COLOR = '#ffb04a';
const LAMP_MIN_PX = 2.5;

/** Share of a house over the sand so long after it began to rise (0–1). Pure. */
export const risen = (seconds: number): number => {
  const t = Math.min(Math.max(seconds / RISES_S, 0), 1);
  return 1 - (1 - t) ** 2;
};

/** How deep the house that was left behind has sunk after so long (0 = it stands, 1 = gone). Pure. */
export const houseSunk = (seconds: number): number => {
  const t = Math.min(Math.max((seconds - HOUSE_LIES_S) / HOUSE_SINKS_S, 0), 1);
  return t * t;
};

/** The lean of the house: it follows the steps a beat late. Pure. */
export function rockOf(
  phase: number,
  amount: number,
  most: number,
): { readonly side: number; readonly ahead: number } {
  return {
    side: Math.sin(phase - BEHIND) * most * amount,
    ahead: Math.sin(2 * (phase - BEHIND)) * most * 0.45 * amount,
  };
}

export interface TenantOptions extends CreatureFigureOptions {
  readonly tenant: MobTenant;
  readonly roof: MobRoof | null;
  /** Mob scale. */
  readonly scale: number;
  /** It comes out of the sand only then (`performance.now()`), null = as soon as it is seen. */
  readonly risesAtMs?: () => number | null;
}

export class TenantFigure implements MobBody {
  readonly root = new Group();
  readonly ground = Object.assign(new Group(), { name: 'tenant-ground' });
  private readonly creature: CreatureFigure;
  /** Where the house is and how it leans. */
  private readonly house: Bone | null;
  /** The house as a mesh of its own: while the crab has no model and after it moved out. */
  private readonly walls: Mesh | null;
  /** The crab and its house in one mesh. */
  private housed: Housed | null = null;
  /** The walls were drawn once, so their program is there when the crab moves out. */
  private wallsDrawn = false;
  private readonly lamp: Lamp | null;
  private readonly movesOut: boolean;
  private coarse: boolean;
  private phase = 0;
  private amount = 0;
  private flight: {
    readonly plan: FlightPlan;
    readonly atMs: number;
    readonly old: boolean;
  } | null = null;
  private seen = false;
  private bornMs: number | null = null;
  private leavesMs: number | null = null;
  private jolt = 0;
  private castShadow = true;

  constructor(
    model: string,
    color: string,
    private readonly options: TenantOptions,
  ) {
    const { roof, tenant } = options;
    this.creature = new CreatureFigure(model, color, {
      ...options,
      joinParts: true,
      ...(roof && { prepareSkin: readyForHouse }),
    });
    this.root.add(this.creature.root);
    this.movesOut = tenant.defeat === 'moves_out';
    this.coarse = !options.models;
    this.house = roof ? new Bone() : null;
    this.walls = roof ? new Mesh(roofGeometry(roof, this.coarse), roofMaterial()) : null;
    if (this.house && this.walls) {
      this.walls.name = `roof:${roof}`;
      this.walls.onAfterRender = () => {
        this.wallsDrawn = true;
      };
      this.house.add(this.walls);
      this.root.add(this.house);
    }
    const isHut = options.scale >= HUT_SCALE;
    const hung = roof && isHut ? lanternGeometry(roof) : null;
    // On the walls: when these are drawn as one with the crab, so is the lamp.
    if (hung) this.walls?.add(new Mesh(hung, roofMaterial()));
    const at = roof && (ROOF_LOOKS[roof].lamp ?? (isHut ? ROOF_LOOKS[roof].hung : null));
    this.lamp = at && this.house ? new Lamp(this.house, at, options.scale) : null;
    if (this.lamp) this.ground.add(this.lamp.pool);
    this.applyShadows();
    // The scale of the mob belongs to the body only; what stays at its feet gets it here.
    this.ground.scale.setScalar(options.scale);
  }

  /** With its house: the name stands over the roof and a click on the roof is a click on the crab. */
  get height(): number {
    const { roof } = this.options;
    return Math.max(this.creature.height, roof ? ROOF_LOOKS[roof].top : 0);
  }

  /** Of the crab alone. */
  get radius(): number {
    return this.creature.radius;
  }

  get modelShown(): boolean {
    return this.creature.modelShown;
  }

  get bodyShown(): boolean {
    return this.creature.bodyShown;
  }

  get animated(): boolean {
    return this.creature.animated;
  }

  setModels(enabled: boolean): void {
    this.creature.setModels(enabled);
    this.coarse = !enabled;
    const { roof } = this.options;
    if (this.walls && roof) this.walls.geometry = roofGeometry(roof, this.coarse);
    this.joinHouse();
  }

  setCastShadow(cast: boolean): void {
    this.castShadow = cast;
    this.applyShadows();
  }

  private get isSmall(): boolean {
    return this.options.scale < HUT_SCALE;
  }

  /** The shadow of a house covers that of the small crab under it: one caster is enough, until it moves out. */
  private applyShadows(): void {
    const covered = this.walls !== null && this.flight === null && this.isSmall && !this.housed;
    this.creature.setCastShadow(this.castShadow && !covered);
    if (this.walls) this.walls.castShadow = this.castShadow && !this.housed;
  }

  /** A crab at home is one mesh with its house as soon as its model is there; whoever is out, or has no model, is two. */
  private joinHouse(): void {
    const { house, housed, walls } = this;
    const { roof } = this.options;
    if (!house || !walls || !roof) return;
    const skin = this.flight === null && this.wallsDrawn ? this.creature.skin : null;
    if (skin === (housed?.skin ?? null)) return;
    housed?.moveOut();
    this.housed = skin && Housed.of(skin, roof, house, !this.isSmall);
    if (!this.housed && !housed) return;
    walls.visible = this.housed === null;
    this.applyShadows();
  }

  attack(nowMs: number): void {
    this.creature.attack(nowMs);
  }

  hit(nowMs: number, landsMs = nowMs): void {
    if (this.flight) return;
    this.creature.hit(nowMs, landsMs);
    this.jolt = 1;
  }

  setDead(dead: boolean, nowMs: number): void {
    if (!this.movesOut) this.creature.setDead(dead, nowMs);
    if (dead) return;
    this.seen = true;
    if (this.flight) this.moveIn();
  }

  flee(at: Beaten, side: 1 | -1, nowMs: number): void {
    if (!this.movesOut || this.flight) return;
    const plan = planFlight(at, MOVES_OUT, freeGround(), side);
    this.flight = { plan, atMs: nowMs, old: !this.seen };
    // The house stays where it was; the body runs on in `scaled`.
    if (this.house) this.ground.add(this.house);
    this.joinHouse();
    this.applyShadows();
  }

  fled(nowMs: number): Fled | null {
    const { flight } = this;
    if (!flight) return null;
    const seconds = (nowMs - flight.atMs) / 1000;
    return {
      pose: flightPose(flight.plan, MOVES_OUT, seconds),
      gone: flight.old || seconds >= goneAtS(MOVES_OUT),
    };
  }

  /** The ebb takes it: whoever is as big as a hut sinks into the sand first. False = it just goes. */
  leave(nowMs: number): boolean {
    if (this.options.scale < HUT_SCALE || this.flight || !this.seen) return false;
    this.leavesMs ??= nowMs;
    return true;
  }

  left(nowMs: number): boolean {
    return this.leavesMs === null || nowMs - this.leavesMs >= RISES_S * 1000;
  }

  update(
    dtS: number,
    nowMs: number,
    walkedM: number,
    moving: boolean,
    scale: number,
    full: boolean,
  ): void {
    const { flight } = this;
    this.bornMs ??= nowMs;
    const running = flight !== null;
    this.creature.update(dtS, nowMs, walkedM, moving || running, scale, full);
    this.joinHouse();
    this.root.position.y = -this.buried(nowMs) * this.height * BURIED;
    if (flight) this.goOut(flight, nowMs);
    else this.rock(dtS, walkedM / Math.max(scale, 0.2), moving);
    this.lamp?.update(nowMs, flight === null ? 1 : 1 - houseSunk((nowMs - flight.atMs) / 1000));
  }

  dispose(): void {
    this.lamp?.dispose();
    this.creature.dispose();
    this.root.removeFromParent();
    this.ground.removeFromParent();
  }

  /** 0 = it stands on the sand, 1 = all of it lies under it. */
  private buried(nowMs: number): number {
    if (this.options.scale < HUT_SCALE) return 0;
    const goes = this.leavesMs === null ? 0 : 1 - risen(RISES_S - (nowMs - this.leavesMs) / 1000);
    const comes =
      1 - risen((nowMs - Math.max(this.bornMs ?? nowMs, this.options.risesAtMs?.() ?? 0)) / 1000);
    return Math.max(goes, comes);
  }

  private rock(dtS: number, walkedM: number, moving: boolean): void {
    const { house } = this;
    const { roof } = this.options;
    if (!house || !roof) return;
    if (walkedM < 2) this.phase = (this.phase + walkedM * STEP_RATE) % (Math.PI * 2);
    this.amount += ((moving ? 1 : 0) - this.amount) * (1 - Math.exp(-7 * Math.max(dtS, 0)));
    this.jolt *= Math.exp(-6 * Math.max(dtS, 0));
    const { ahead, side } = rockOf(this.phase, this.amount, ROOF_LOOKS[roof].rock);
    house.rotation.set(ahead - this.jolt * 0.09, 0, side + this.jolt * 0.05);
    house.position.y = Math.abs(Math.sin(this.phase - BEHIND)) * 0.025 * this.amount;
  }

  private goOut({ atMs, old }: NonNullable<TenantFigure['flight']>, nowMs: number): void {
    const { house } = this;
    const seconds = (nowMs - atMs) / 1000;
    const end = goneAtS(MOVES_OUT);
    // At the end of its way it digs itself in.
    const digs = Math.min(Math.max((seconds - end + MOVES_OUT.smoke_s) / MOVES_OUT.smoke_s, 0), 1);
    this.creature.root.position.y = -digs * this.creature.height * 1.1;
    this.creature.root.visible = !old && digs < 1;
    if (!house) return;
    const sunk = old ? 1 : houseSunk(seconds);
    // It slides from the shell to the sand and leans there.
    const falls = Math.min(seconds / MOVES_OUT.tear_s, 1);
    house.rotation.set(-0.14 * falls, 0, 0.12 * falls);
    house.position.y = -0.36 * falls * falls - sunk * (this.height + 0.1);
    house.visible = sunk < 1;
  }

  private moveIn(): void {
    this.flight = null;
    this.applyShadows();
    this.creature.root.position.y = 0;
    this.creature.root.visible = true;
    if (!this.house) return;
    this.house.visible = true;
    this.root.add(this.house);
  }
}

/** The lamp in front of the cabin: a halo one sees across the water, and its light on the sand. */
class Lamp {
  readonly pool: Mesh;
  private readonly halos = new Halos(1, LAMP_MIN_PX);

  constructor(
    private readonly house: Object3D,
    private readonly at: readonly [number, number, number],
    private readonly scale: number,
  ) {
    this.pool = lightPoolMesh([{ x: 0, y: 0, z: 0, radius: 1.15, strength: 1 }], 'tenant-pool')!;
    this.pool.position.set(at[0] * 0.6, 0, at[2] + 0.55);
  }

  update(nowMs: number, share: number): void {
    const night = nightLightLevel();
    const { house } = this;
    const scene = sceneOf(house);
    if (scene && this.halos.mesh.parent !== scene) scene.add(this.halos.mesh);
    house.updateWorldMatrix(true, false);
    const [x, y, z] = this.at;
    const e = house.matrixWorld.elements;
    const flicker = 1 + 0.06 * Math.sin(nowMs / 90) * Math.sin(nowMs / 233);
    const strength = house.visible ? (0.25 + 0.75 * night) * share * flicker : 0;
    this.halos.set([
      {
        x: e[0] * x + e[4] * y + e[8] * z + e[12],
        y: e[1] * x + e[5] * y + e[9] * z + e[13],
        z: e[2] * x + e[6] * y + e[10] * z + e[14],
        color: LAMP_COLOR,
        sizeM: 0.34 * this.scale,
        strength,
      },
    ]);
    this.pool.visible = strength * night > 0.02;
    this.pool.scale.setScalar(0.6 + 0.4 * strength);
  }

  dispose(): void {
    this.halos.dispose();
    this.pool.geometry.dispose();
    this.pool.removeFromParent();
  }
}

function sceneOf(node: Object3D): Object3D | null {
  let up: Object3D | null = node;
  while (up?.parent) up = up.parent;
  return up === node ? null : up;
}
