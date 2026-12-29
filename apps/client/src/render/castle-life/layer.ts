/**
 * H1 (docs/modules/client-castle-life.md): what lives in the castle Strážov, as the own character has made it: the suits of armour and Nikdo, the lantern, the laid table,
 * hearth and fires, banners, the bell, nine embrasures, jackdaws round the tower. Everybody sees his own; never a wall and never a way depends on it. The masonry, the
 * furniture and the hooks are drawn by `town/castle-*.ts`. A layer of the 3D world, added by `features/castle`; at most five draw calls.
 */
import type { ZoneScene } from '@ronnage/content-schema';
import { CASTLE, CASTLE_BRIDGE } from '@ronnage/shared';
import { Group, InstancedMesh, Matrix4, Mesh, Quaternion, Scene, Vector3 } from 'three';
import type { PickCandidate } from '../../util/targeting';
import { atmosphereOf, registerNightLight } from '../atmosphere';
import { nightLightLevel } from '../atmosphere/night-lights';
import { ChatBubbles } from '../chat-bubbles';
import { fxGainOf } from '../fx/shared';
import { Halos, type Halo } from '../halos';
import type { NameplateRef } from '../nameplate-declutter';
import { PICK_IDS } from '../pick-ids';
import type { RenderQuality } from '../render-quality';
import { SpotPlate } from '../spot-plate';
import { CastleYield, roomAt } from '../town/castle-cut';
import { castleHook, type CastleHook } from '../town/castle-hooks';
import { createGulls, gullCount, type Gulls } from '../town/gulls';
import { townDetailOf } from '../town/types';
import { drawOnceCovered } from '../warm-draw';
import type { LayerContext, LayerFrame, LayerPicks, WorldLayer } from '../world-layer';
import {
  armourMaterial,
  lifeAttribute,
  NOBODY_SCALE,
  sittingSuit,
  standingSuit,
  SUIT_M,
} from './armour';
import { Fires, type Fire } from './fires';
import { Garrison, type GarrisonMoment, type Suit } from './garrison';
import { bastionPieces, GATE_PIECES, isGone, sightPieces } from './hiders';
import type { Sight } from './sights';
import { castleSpots, type CastleSpot } from './spots';
import { LANTERN_GLASS_M, THING, thingsGeometry, thingsMaterial } from './things';

/** The corners of the ring, as the hooks are named. */
export const BASTIONS = ['nw', 'ne', 'sw', 'se'] as const;
export type Bastion = (typeof BASTIONS)[number];

/** What the finished quests of the own character made of the castle. */
export interface CastleLook {
  readonly lantern: boolean;
  /** The table is laid and the hearth of the hall burns. */
  readonly table: boolean;
  /** `now` = lit a moment ago, by day too; `nightly` = Lampert lights it from now on; null = cold. */
  readonly fires: Readonly<Record<Bastion, 'now' | 'nightly' | null>>;
  readonly banner: boolean;
  /** Numbers of the finished chapters, 1 to 9. */
  readonly chapters: ReadonlySet<number>;
}
export const BARE_CASTLE: CastleLook = {
  ...{ lantern: false, table: false, banner: false, chapters: new Set() },
  fires: { nw: null, ne: null, sw: null, se: null },
};

const GARRISON = 8;
const NOBODY = GARRISON;
/** Farther than this from the middle of the court only the fires are there (m). */
const VIEW_M = 210;
/** The nearest thing says what to do within this distance (m). */
export const CASTLE_LABEL_M = 5;
/** Two floors are never within one reach: whoever is higher or lower than this is not there (m). */
const FLOOR_M = 1.8;
/** Swing of the bell after a pull (rad), beats per second and how long it takes to calm down (s). */
const SWING = { far: 0.55, hz: 0.85, calmS: 2.6 } as const;
/** Fires begin to burn when the lamps do. */
const DUSK = 0.12;
const KINDLE_RATE = 1.6;
const HALO_MIN_PX = 2.5;
const WARM = '#ffa648';

export interface CastleLifeOptions {
  /** What the plate of a thing says. */
  labelOf(spot: CastleSpot): string;
  /** Index of the one the key would take now. */
  atHand(): number | null;
  /** `prefers-reduced-motion`. */
  readonly calm: boolean;
  /** What the suits do, for the ear and the bubble. */
  readonly moment: (moment: GarrisonMoment, at: { readonly x: number; readonly z: number }) => void;
  /** No question now. */
  readonly quiet: () => boolean;
}

type Parts = ReturnType<CastleLife['build']>;

export class CastleLife implements WorldLayer {
  readonly id = 'castle-life';
  readonly picks: LayerPicks = {
    rank: 'last',
    candidates: () => this.candidates(),
    plateAt: (x, y) => {
      const { index } = this.plate;
      return index !== null && this.plate.contains(x, y) ? PICK_IDS.castle.id(index) : null;
    },
    nameOf: (pickId) => {
      const spot = this.spots[PICK_IDS.castle.indexOf(pickId) ?? -1];
      return spot ? this.options.labelOf(spot) : null;
    },
    setHovered: (pickId) => void (this.hovered = pickId),
  };
  private readonly group = new Group();
  private readonly plate = new SpotPlate({ id: PICK_IDS.castlePlate.id(0), text: '', bodyM: 1.5 });
  private readonly bubbles: ChatBubbles;
  private readonly suits: readonly Suit[] = [
    ...Array.from({ length: GARRISON }, (_, i) => castleHook(`armour_court_${i + 1}`)),
    { ...castleHook('head_of_table'), sits: true },
  ];
  private garrison = new Garrison(this.suits.slice(0, GARRISON));
  /** Nikdo, who sees nobody but whoever is in the hall with him. */
  private head = new Garrison(this.suits.slice(NOBODY));
  private sights: readonly Sight[] = [];
  private spots: readonly CastleSpot[] = [];
  private look: CastleLook = BARE_CASTLE;
  private parts: Parts | null = null;
  private quality: RenderQuality;
  /** The zone has the castle (its floors). */
  private isHere = false;
  private hovered: number | null = null;
  private platesHidden = false;
  private rungMs = Number.NEGATIVE_INFINITY;
  private timeS = 0;
  private readonly power: Record<Bastion | 'hearth', number> = {
    nw: 0,
    ne: 0,
    sw: 0,
    se: 0,
    hearth: 0,
  };
  private readonly lamps = new Map<string, () => void>();
  private readonly camera = new Vector3();
  private seen = false;
  private nowS = 0;
  private readonly yielding = new CastleYield();
  private readonly focus = new Vector3();

  constructor(
    private readonly ctx: LayerContext,
    private readonly options: CastleLifeOptions,
  ) {
    this.group.name = 'castle-life';
    this.quality = ctx.quality();
    this.bubbles = new ChatBubbles(ctx.scene, 3.2);
    this.group.add(this.plate.label);
    ctx.scene.add(this.group);
  }

  /** `sights` = the embrasures of this zone. Returns what one can use. */
  setSights(sights: readonly Sight[]): readonly CastleSpot[] {
    this.sights = sights;
    this.spots = castleSpots(sights);
    this.drop();
    return this.spots;
  }

  /** `fresh` = it happens before the eyes of the character; else it was so before. */
  setLook(look: CastleLook, fresh: boolean): void {
    this.look = look;
    if (!fresh)
      for (const key of [...BASTIONS, 'hearth'] as const) this.power[key] = this.wanted(key);
  }

  /** The hour of the day (0 to 24), null = nobody knows. */
  hour(): number | null {
    const { scene } = this.ctx;
    const state = scene instanceof Scene ? atmosphereOf(scene)?.state() : null;
    return state ? state.timeOfDay * 24 : null;
  }

  ring(nowMs: number): void {
    this.rungMs = nowMs;
  }

  /** Words over the helmet of a suit. */
  say(suit: number, text: string, nowMs: number): void {
    this.bubbles.show(suit, text, nowMs);
  }

  setScene(scene: ZoneScene | null): void {
    const { x, z } = CASTLE_BRIDGE;
    this.isHere = scene?.floors?.some((floor) => floor.x === x && floor.z === z) ?? false;
    if (!this.isHere) this.drop();
  }

  setPlatesHidden(hidden: boolean): void {
    this.platesHidden = hidden;
  }

  applyQuality(quality: RenderQuality): void {
    this.quality = quality;
    this.parts?.birds?.setCount(gullCount(townDetailOf(quality)));
  }

  collectPlates(out: NameplateRef[]): void {
    if (this.plate.label.visible) out.push(this.plate.ref);
  }

  update(frame: LayerFrame): void {
    const { dtS, focus, heightAt, nowMs, self } = frame;
    this.nowS = nowMs / 1000;
    const metres = Math.hypot(focus.x - CASTLE.x, focus.z - CASTLE.z);
    this.group.visible = this.isHere;
    if (!this.isHere) return;
    this.timeS += dtS;
    this.parts ??= this.build();
    const near = metres < VIEW_M;
    const { armour, birds, fires, halos, standing, sitting, things } = this.parts;
    const night = nightLightLevel();
    this.focus.set(focus.x, heightAt(focus.x, focus.z), focus.z);
    things.mesh.visible = standing.visible = sitting.visible = near;
    birds?.update(this.seen ? this.camera : this.focus);
    this.kindle(dtS);
    this.light();
    if (near) {
      this.show(nowMs, night, things.uniforms);
      armour.eyes.value = night;
      this.move(self, heightAt, dtS, nowMs);
    }
    const [flames, balls] = this.burning(night, nowMs);
    fires.update(flames, this.options.calm ? 0 : this.timeS, fxGainOf(this.quality));
    halos.set(balls);
    this.bubbles.update(nowMs, (id) => {
      const suit = this.suits[id];
      return suit ? { x: suit.x, y: heightAt(suit.x, suit.z), z: suit.z, top: SUIT_M } : null;
    });
    this.showPlate(frame);
  }

  leave(): void {
    this.bubbles.clear();
    this.plate.hide();
    this.hovered = null;
    this.garrison = new Garrison(this.suits.slice(0, GARRISON));
    this.head = new Garrison(this.suits.slice(NOBODY));
  }

  dispose(): void {
    this.leave();
    this.drop();
    this.plate.remove();
    this.bubbles.dispose();
    this.group.removeFromParent();
  }

  /** The thing is within reach of a hand, on the same floor. */
  isOnFloor(spot: CastleSpot, height: number): boolean {
    const floor = spot.kind === 'sight' ? CASTLE.court + CASTLE.walk : null;
    return floor === null || Math.abs(height - floor) <= FLOOR_M;
  }

  // --- parts -------------------------------------------------------------------------------------

  private build() {
    const { scene } = this.ctx;
    const things = thingsMaterial();
    const mesh = new Mesh(thingsGeometry({ sights: this.sights }), things.material);
    mesh.name = 'castle-life:things';
    mesh.position.set(CASTLE.x, CASTLE.court, CASTLE.z);
    mesh.receiveShadow = true;
    // Nobody tells a layer where the camera is; the picture before this one is near enough.
    mesh.onBeforeRender = (_renderer, _scene, camera) => {
      this.camera.setFromMatrixPosition(camera.matrixWorld);
      this.seen = true;
    };
    const armour = armourMaterial();
    const suitsOf = (
      geometry: ReturnType<typeof standingSuit>,
      own: readonly Suit[],
      scale: number,
    ) => {
      const life = lifeAttribute(own.length);
      geometry.setAttribute('iLife', life);
      const suits = new InstancedMesh(geometry, armour.material, own.length);
      own.forEach(({ yaw, x, z }, i) => {
        const { y } = castleHook(own.length > 1 ? `armour_court_${i + 1}` : 'head_of_table');
        const turn = new Quaternion().setFromAxisAngle(UP, yaw);
        suits.setMatrixAt(
          i,
          new Matrix4().compose(new Vector3(x, y, z), turn, new Vector3(scale, scale, scale)),
        );
      });
      suits.computeBoundingSphere();
      suits.castShadow = suits.receiveShadow = true;
      return { suits, life };
    };
    const court = suitsOf(standingSuit(), this.suits.slice(0, GARRISON), 1);
    const table = suitsOf(sittingSuit(), this.suits.slice(NOBODY), NOBODY_SCALE);
    table.life.setZ(0, 1);
    court.suits.name = 'castle-life:suits';
    table.suits.name = 'castle-life:nobody';
    const fires = new Fires(BASTIONS.length + 1);
    const halos = new Halos(BASTIONS.length + 1, HALO_MIN_PX);
    const atmosphere = scene instanceof Scene ? atmosphereOf(scene) : null;
    const birds = atmosphere ? jackdaws(atmosphere.uniforms) : null;
    birds?.setCount(gullCount(townDetailOf(this.quality)));
    this.group.add(
      ...[mesh, court.suits, table.suits],
      ...[drawOnceCovered(fires.mesh), drawOnceCovered(halos.mesh)],
      ...(birds ? [birds.mesh] : []),
    );
    return {
      ...{ armour, birds, fires, halos },
      things: { mesh, ...things },
      ...{ standing: court.suits, sitting: table.suits },
      lives: [court.life, table.life] as const,
      onWalls: [
        { things: [THING.lantern, THING.orders], pieces: GATE_PIECES },
        ...this.sights.map((sight, i) => ({
          things: [THING.sight + i],
          pieces: sightPieces(sight),
        })),
      ],
      bastions: Object.fromEntries(
        BASTIONS.map((id) => [id, bastionPieces(castleHook(`fire_${id}`))]),
      ) as Record<Bastion, ReturnType<typeof bastionPieces>>,
    };
  }

  private drop(): void {
    for (const darken of this.lamps.values()) darken();
    this.lamps.clear();
    const { parts } = this;
    this.parts = null;
    this.seen = false;
    this.yielding.clear();
    if (!parts) return;
    const { armour, birds, fires, halos, sitting, standing, things } = parts;
    for (const suits of [standing, sitting]) {
      suits.removeFromParent();
      suits.geometry.dispose();
      suits.dispose();
    }
    armour.material.dispose();
    things.mesh.removeFromParent();
    things.mesh.geometry.dispose();
    things.material.dispose();
    fires.dispose();
    halos.mesh.removeFromParent();
    halos.dispose();
    birds?.dispose();
  }

  private wanted(key: Bastion | 'hearth'): number {
    if (key === 'hearth') return this.look.table ? 1 : 0;
    const fire = this.look.fires[key];
    return fire === 'now' || (fire === 'nightly' && nightLightLevel() > DUSK) ? 1 : 0;
  }

  private kindle(dtS: number): void {
    for (const key of [...BASTIONS, 'hearth'] as const) {
      const [now, goal] = [this.power[key], this.wanted(key)];
      if (now === goal) continue;
      const step = dtS * KINDLE_RATE;
      this.power[key] = goal > now ? Math.min(goal, now + step) : Math.max(goal, now - step);
    }
  }

  /** Real lamps of the night for what burns outside; the rooms have their own (`features/indoors`). */
  private light(): void {
    const { x, y, z } = castleHook('gate_lantern');
    this.lamp('lantern', this.look.lantern, () =>
      registerNightLight(x, y - LANTERN_GLASS_M, z, WARM, 8, () => this.isHidden(GATE_PIECES)),
    );
    for (const id of BASTIONS) {
      const at = castleHook(`fire_${id}`);
      this.lamp(id, this.power[id] > 0.5, () =>
        registerNightLight(at.x, at.y + 0.7, at.z, WARM, 11, () =>
          this.isHidden(this.parts?.bastions[id] ?? []),
        ),
      );
    }
  }

  private lamp(key: string, on: boolean, register: () => () => void): void {
    const darken = this.lamps.get(key);
    if (on === (darken !== undefined)) return;
    darken?.();
    if (on) this.lamps.set(key, register());
    else this.lamps.delete(key);
  }

  private isHidden(pieces: Parameters<typeof isGone>[1]): boolean {
    if (!this.seen) return false;
    const { camera, focus, nowS, yielding } = this;
    return isGone(yielding, pieces, roomAt(focus), camera, focus, nowS);
  }

  /** The camera is on the other side of the wall the thing hangs on. */
  private isBehind({ yaw, x, z }: CastleHook): boolean {
    return (this.camera.x - x) * Math.sin(yaw) + (this.camera.z - z) * Math.cos(yaw) <= 0;
  }

  private show(nowMs: number, night: number, uniforms: Parts['things']['uniforms']): void {
    const { banner, chapters, lantern, table } = this.look;
    const there = uniforms.uThere.value;
    there[THING.lantern] = Number(lantern);
    there[THING.bare_table] = Number(!table);
    there[THING.laid_table] = Number(table);
    there[THING.banner_hearth] = Number(banner);
    there[THING.bell] = there[THING.orders] = there[THING.plinths] = 1;
    for (let i = 0; i < 9; i += 1) there[THING.chapter + i] = Number(chapters.has(i + 1));
    // A banner has a front only, but its pole and its sign are of wood and thread: from behind the wall nothing of it is there.
    if (this.seen) for (const { hook, thing } of BANNERS) if (this.isBehind(hook)) there[thing] = 0;
    this.sights.forEach((_, i) => (there[THING.sight + i] = 1));
    for (const { pieces, things } of this.parts?.onWalls ?? [])
      if (this.isHidden(pieces)) for (const thing of things) there[thing] = 0;
    uniforms.uNight.value = night;
    const s = (nowMs - this.rungMs) / 1000;
    uniforms.uSwing.value =
      s < SWING.calmS * 4 && !this.options.calm
        ? SWING.far * Math.exp(-s / SWING.calmS) * Math.sin(s * SWING.hz * Math.PI * 2)
        : 0;
  }

  /** The suits look after whoever walks in the court, not on the walls over it nor in the rooms behind them; Nikdo after whoever is in the hall. */
  private move(
    self: LayerFrame['self'],
    heightAt: LayerFrame['heightAt'],
    dtS: number,
    nowMs: number,
  ): void {
    const { calm, moment, quiet } = this.options;
    const room = roomAt(this.focus)?.id ?? null;
    const isBelow = self !== null && heightAt(self.x, self.z) < CASTLE.court + FLOOR_M;
    const inCourt = isBelow && room === null ? self : null;
    const moments = this.garrison.step(inCourt, dtS, nowMs, quiet(), calm);
    this.head.step(room === 'hall' ? self : null, dtS, nowMs, true, calm);
    const [court, table] = this.parts!.lives;
    this.garrison.now.forEach(({ look, salute }, i) => court.setXY(i, salute, look));
    table.setXY(0, 0, this.head.now[0]!.look);
    court.needsUpdate = table.needsUpdate = true;
    for (const one of moments) moment(one, this.suits[one.suit]!);
  }

  private burning(night: number, nowMs: number): [Fire[], Halo[]] {
    const { lantern } = this.look;
    const flames: Fire[] = [];
    const halos: Halo[] = [];
    const flicker = (own: number) =>
      this.options.calm
        ? 1
        : 1 + 0.06 * Math.sin(nowMs / 90 + own * 2.4) * Math.sin(nowMs / 37 + own);
    const day = 0.25;
    BASTIONS.forEach((id, i) => {
      const power = this.power[id];
      if (power <= 0.02 || this.isHidden(this.parts!.bastions[id])) return;
      const { x, y, z } = castleHook(`fire_${id}`);
      flames.push({ x, y, z, wide: 1.35, high: 1.7, power });
      const strength = power * (day + (1 - day) * night) * flicker(i);
      halos.push({ x, y: y + 0.7, z, color: WARM, sizeM: 2.1, strength });
    });
    const hearth = castleHook('hearth');
    const power = this.power.hearth;
    if (power > 0.02) flames.push({ ...hearth, z: hearth.z + 0.1, wide: 1.9, high: 1.35, power });
    if (lantern && !this.isHidden(GATE_PIECES)) {
      const { x, y, z } = castleHook('gate_lantern');
      const strength = (0.12 + 0.88 * night) * flicker(7);
      halos.push({ x, y: y - LANTERN_GLASS_M, z: z + 0.25, color: WARM, sizeM: 1.1, strength });
    }
    return [flames, halos];
  }

  private *candidates(): Iterable<PickCandidate> {
    if (!this.isHere || !this.parts?.things.mesh.visible) return;
    for (const { index, kind, thing } of this.spots) {
      const id = PICK_IDS.castle.id(index);
      // Nikdo is broad and sits: two volumes one over the other, like whoever stands.
      const parts = kind === 'nobody' ? 2 : 1;
      const height = thing.high / parts;
      for (let i = 0; i < parts; i += 1)
        yield {
          ...{ id, x: thing.x, y: thing.y + i * height, z: thing.z },
          ...{ radius: 0.55, height },
        };
    }
  }

  private showPlate({ heightAt, keyText, self }: LayerFrame): void {
    if (this.platesHidden || !self) return this.plate.hide();
    const hand = this.options.atHand();
    const under = this.spots.find(({ index }) => PICK_IDS.castle.id(index) === this.hovered);
    const height = heightAt(self.x, self.z);
    const metres = ({ x, z }: CastleSpot) => Math.hypot(x - self.x, z - self.z);
    const [near] = this.spots
      .filter((spot) => metres(spot) <= CASTLE_LABEL_M && this.isOnFloor(spot, height))
      .sort((a, b) => metres(a) - metres(b));
    const best = under ?? this.spots.find(({ index }) => index === hand) ?? near;
    if (!best) return this.plate.hide();
    const { index, thing } = best;
    const at = { index, x: thing.x, y: thing.y + thing.high + 0.3, z: thing.z };
    this.plate.show(
      at,
      hand === index ? keyText() : null,
      best === under,
      this.options.labelOf(best),
    );
  }
}

const UP = new Vector3(0, 1, 0);
const BANNERS: readonly { readonly hook: CastleHook; readonly thing: number }[] = [
  { hook: castleHook('banner_hearth'), thing: THING.banner_hearth },
  ...Array.from({ length: 9 }, (_, i) => ({
    hook: castleHook(`banner_${i + 1}`),
    thing: THING.chapter + i,
  })),
];

/** Small black birds round the tower and over the roof of the palace; they sleep at night. */
function jackdaws(uniforms: Parameters<typeof createGulls>[1]): Gulls | null {
  const birds = createGulls(
    [
      { x: CASTLE.x + 25, y: CASTLE.court + CASTLE.tower - 8, z: CASTLE.z + 4 },
      { x: CASTLE.x - 6, y: CASTLE.court + 9, z: CASTLE.z - 18 },
    ],
    uniforms,
    true,
  );
  if (!birds) return null;
  birds.mesh.name = 'castle-life:jackdaws';
  const flight = birds.mesh.geometry.getAttribute('iFlight');
  for (let i = 0; i < flight.count; i += 1) flight.setW(i, flight.getW(i) * 0.6);
  return birds;
}
