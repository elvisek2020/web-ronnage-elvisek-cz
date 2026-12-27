/**
 * P5: the same for lamps that went out and are lit again (`EventStepGuide.lights`): dark while there is something to do, burning once it is done, no smoke.
 * R2.3 (docs/modules/client-events.md „Řetěz“): the fires of a step of an event. Decoration of the client from the guide of the content:
 * no collision and no entity of the server. Everybody in the zone sees them from the announcement on, also who is below the level;
 * a fire that was put out is a black heap until the step is over. It hands on the air of an aftermath, too (`atmosphere/air.ts`). A layer of the 3D world (`world-layer.ts`), added by `features/event-chains`.
 */
import {
  Group,
  MathUtils,
  Mesh,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type MeshLambertMaterial,
} from 'three';
import type { StepNow } from '../../events/step-now';
import type { PickCandidate } from '../../util/targeting';
import { atmosphereOf, registerNightLight, type Air, type Atmosphere } from '../atmosphere';
import { fadeInProgress } from '../fade-in';
import type { NameplateRef } from '../nameplate-declutter';
import { PICK_IDS } from '../pick-ids';
import { GLOW_OUT_S, QuestGlow, type GlowSource } from '../quest-glow';
import { QUEST_SHAPE_LOOKS, questModelGeometry, questObjectMaterial } from '../quest-models';
import type { RenderQuality } from '../render-quality';
import { SpotPlate } from '../spot-plate';
import type { LayerContext, LayerFrame, LayerPicks, WorldLayer } from '../world-layer';
import { DragTrack, trackOf } from './drag-track';
import { Plume, PUFF_LIFE_S } from './plume';

type FireShape = 'foreign_fire' | 'tide_lamp';
const lookOf = (one: { readonly shape: FireShape }) => QUEST_SHAPE_LOOKS[one.shape];
/** The heap itself is drawn up to here (m), its smoke much farther (`PLUME_VIEW_M`). */
const FIRE_VIEW_M = 130;
/** The nearest open fire within this distance says what to do (m), as an object of a quest. */
export const FIRE_LABEL_M = 12;
const PICK_RADIUS_M = 0.75;
const PICK_PARTS = 2;
const LIGHT = 11;
/** The clock of the layer begins here: what burnt before anybody looked was born earlier, and the glow knows no time below 0. */
const EPOCH_S = 100;
/** A new fire grows slower than somebody who comes into sight (`FADE_IN_S`). */
const GROW_SPEED = 0.4;
/** The heap follows the slope of the ground this far (rad), measured over this distance (m). */
const MAX_LEAN = MathUtils.degToRad(18);
const SLOPE_M = 1.2;
const UP = new Vector3(0, 1, 0);
/** The heap sinks away this fast once the step is over (s). */
const SINK_S = 0.9;

/** The trace of the client reads it. */
const nameOf = (index: number, burns: boolean, shape: FireShape) =>
  shape === 'tide_lamp'
    ? `event-lamp:${index}${burns ? '' : ' (lit)'}`
    : `event-fire:${index}${burns ? '' : ' (out)'}`;

interface Shown {
  readonly key: string;
  readonly shape: FireShape;
  readonly index: number;
  readonly x: number;
  readonly z: number;
  readonly mesh: Mesh<BufferGeometry, MeshLambertMaterial>;
  readonly normal: Vector3;
  y: number;
  /** Seconds of the layer; a fire that burnt before anybody looked was born long ago. */
  bornS: number;
  /** Put out at (a lamp: lit at). */
  outS: number | null;
  /** The step is over since. */
  overS: number | null;
  darken: (() => void) | null;
}

export interface EventFiresOptions {
  /** What to do there. */
  readonly label: string;
  /** The same for a lamp that went out. */
  readonly lampLabel: string;
  /** The fire the key would put out now. */
  atHand(): number | null;
  /** The character is putting one out: the bar says it, no plate. */
  busy(): boolean;
  /** `prefers-reduced-motion`. */
  readonly calm: boolean;
}

export class EventFires implements WorldLayer {
  readonly id = 'event-fires';
  readonly picks: LayerPicks = {
    rank: 'object',
    candidates: () => this.candidates(),
    plateAt: (x, y) => {
      const { index } = this.plate;
      return index !== null && this.plate.contains(x, y) ? PICK_IDS.eventFire.id(index) : null;
    },
    nameOf: (pickId) => {
      const one = this.openAt(pickId);
      return one ? this.labelOf(one) : null;
    },
    setHovered: (pickId) => void (this.hovered = pickId),
  };
  private readonly group = new Group();
  private readonly glow = new QuestGlow();
  private readonly plume: Plume;
  private readonly track = new DragTrack();
  private readonly atmosphere: Atmosphere | null;
  private readonly look = questObjectMaterial();
  private readonly geometries = new Map<
    FireShape,
    { readonly burning: BufferGeometry; readonly out: BufferGeometry }
  >();
  private readonly plate: SpotPlate;
  private shown: Shown[] = [];
  private step: StepNow | null = null;
  private timeS = EPOCH_S;
  private hovered: number | null = null;
  private platesHidden = false;
  private dirty = false;
  private placed = false;

  constructor(
    ctx: LayerContext,
    private readonly options: EventFiresOptions,
  ) {
    this.group.name = 'event-fires';
    this.atmosphere = atmosphereOf(ctx.scene);
    this.plume = new Plume(this.atmosphere?.uniforms ?? null);
    this.plate = new SpotPlate({
      id: PICK_IDS.eventPlate.id(0),
      text: options.label,
      bodyM: QUEST_SHAPE_LOOKS.foreign_fire.height,
    });
    this.group.add(this.glow.group, this.plume.mesh, this.plate.label, this.track.mesh);
    this.applyQuality(ctx.quality());
    ctx.scene.add(this.group);
  }

  /** What goes on now; `before` = it burnt already when the character came, so the smoke stands over it at once. */
  setStep(step: StepNow | null, before: boolean): void {
    this.step = step;
    this.track.set(trackOf(step), before);
    const shape: FireShape = step?.step.lights ? 'tide_lamp' : 'foreign_fire';
    const keyOf = (index: number) => `${step?.chain.id}:${step?.step.id}:${index}`;
    const fires = new Map((step?.fires ?? []).map((fire) => [keyOf(fire.index), fire]));
    for (const one of this.shown) {
      const fire = fires.get(one.key);
      if (!fire) {
        one.overS ??= this.timeS;
        if (one.shape === 'foreign_fire') this.putOut(one);
        else this.shine(one);
      } else if (!fire.burns) this.putOut(one);
    }
    // The same step began once more: the old heaps go at once.
    const again = [...fires].filter(([key, { burns }]) => {
      const one = this.shown.find((it) => it.key === key);
      return !one || one.overS !== null || (burns && one.outS !== null);
    });
    for (const [key, { burns, index, x, z }] of again) {
      this.drop((one) => one.key === key);
      const mesh = new Mesh(this.geometryOf(shape)[burns ? 'burning' : 'out'], this.look.material);
      mesh.name = nameOf(index, burns, shape);
      mesh.castShadow = lookOf({ shape }).shadow;
      mesh.receiveShadow = true;
      mesh.position.set(x, 0, z);
      this.group.add(mesh);
      const bornS = before ? this.timeS - PUFF_LIFE_S : this.timeS;
      const outS = burns ? null : this.timeS - PUFF_LIFE_S;
      const normal = UP.clone();
      this.shown.push({
        ...{ key, shape, index, x, z, mesh, normal, bornS, outS },
        ...{ y: 0, overS: null, darken: null },
      });
      this.placed = false;
    }
    this.dirty = true;
  }

  /** How the air lies while an aftermath lasts; `now` = it was so before the character came. */
  setAir(airs: readonly Air[], now: boolean): void {
    this.atmosphere?.setAir(airs, now);
  }

  applyQuality(quality: RenderQuality): void {
    this.glow.setMotion(quality.models && !this.options.calm);
    this.plume.setQuality(quality.models, quality.viewDistance);
  }

  setScene(): void {
    this.placed = false;
    this.track.ground();
  }

  setPlatesHidden(hidden: boolean): void {
    this.platesHidden = hidden;
  }

  update({ dtS, focus, heightAt, keyText, self }: LayerFrame): void {
    this.timeS += dtS;
    this.look.time.value = this.options.calm ? 0 : this.timeS;
    this.track.update(dtS, heightAt);
    if (this.shown.length === 0) return;
    if (!this.placed) this.place(heightAt);
    this.drop(({ overS }) => overS !== null && this.timeS - overS >= SINK_S + GLOW_OUT_S);
    if (this.dirty) this.write();
    this.glow.update(this.timeS);
    this.plume.update(this.options.calm ? EPOCH_S : this.timeS);
    for (const one of this.shown) this.animate(one, focus);
    this.showPlate(self, keyText);
  }

  collectPlates(out: NameplateRef[]): void {
    if (this.plate.label.visible) out.push(this.plate.ref);
  }

  leave(): void {
    this.step = null;
    this.track.set(null, true);
    this.drop(() => true);
    this.write();
    this.hovered = null;
    this.plate.hide();
  }

  dispose(): void {
    this.leave();
    this.setAir([], true);
    this.plate.remove();
    this.glow.dispose();
    this.plume.dispose();
    this.track.dispose();
    for (const { burning, out } of this.geometries.values()) {
      burning.dispose();
      out.dispose();
    }
    this.look.material.dispose();
    this.group.removeFromParent();
  }

  // --- parts -------------------------------------------------------------------------------------

  private geometryOf(shape: FireShape) {
    let pair = this.geometries.get(shape);
    if (!pair) {
      pair = { burning: questModelGeometry(shape), out: questModelGeometry(shape, 0, true) };
      this.geometries.set(shape, pair);
    }
    return pair;
  }

  private labelOf({ shape }: Shown): string {
    return shape === 'tide_lamp' ? this.options.lampLabel : this.options.label;
  }

  /** Somebody of the level can put it out now. */
  private get open(): readonly Shown[] {
    if (!this.step?.running || !this.step.mine) return [];
    return this.shown.filter(({ outS, overS }) => outS === null && overS === null);
  }

  private openAt(pickId: number): Shown | undefined {
    const index = PICK_IDS.eventFire.indexOf(pickId);
    return this.open.find((one) => one.index === index);
  }

  private *candidates(): Iterable<PickCandidate> {
    for (const one of this.open) {
      const { index, x, y, z } = one;
      const height = lookOf(one).height / PICK_PARTS;
      for (let i = 0; i < PICK_PARTS; i += 1) {
        yield {
          id: PICK_IDS.eventFire.id(index),
          x,
          y: y + i * height,
          z,
          radius: PICK_RADIUS_M,
          height,
        };
      }
    }
  }

  private place(heightAt: LayerFrame['heightAt']): void {
    this.placed = true;
    this.dirty = true;
    for (const one of this.shown) {
      one.y = heightAt(one.x, one.z);
      const { mesh, normal, x, z } = one;
      normal
        .set(
          heightAt(x - SLOPE_M, z) - heightAt(x + SLOPE_M, z),
          2 * SLOPE_M,
          heightAt(x, z - SLOPE_M) - heightAt(x, z + SLOPE_M),
        )
        .normalize();
      // A post stands upright.
      if (one.shape === 'tide_lamp') normal.copy(UP);
      const lean = new Quaternion().setFromUnitVectors(UP, normal);
      mesh.quaternion
        .identity()
        .rotateTowards(lean, MAX_LEAN)
        // No two of them stand alike.
        .multiply(new Quaternion().setFromAxisAngle(UP, one.index * 2.1));
      // The light stands on the ground, so it waits for it, too.
      one.darken?.();
      this.shine(one);
    }
  }

  private putOut(one: Shown): void {
    if (one.outS !== null) return;
    one.outS = this.timeS;
    this.shine(one);
    one.mesh.geometry = this.geometryOf(one.shape).out;
    one.mesh.name = nameOf(one.index, false, one.shape);
  }

  /** A fire shines until it is out, a lamp from then on. */
  private shine(one: Shown): void {
    one.darken?.();
    const { haloY, light } = lookOf(one);
    const shines = (one.outS === null) !== (one.shape === 'tide_lamp') && one.overS === null;
    one.darken = shines ? registerNightLight(one.x, one.y + haloY, one.z, light, LIGHT) : null;
  }

  private animate({ bornS, mesh, overS, x, z, y }: Shown, focus: LayerFrame['focus']): void {
    mesh.visible = Math.hypot(x - focus.x, z - focus.z) <= FIRE_VIEW_M;
    if (!mesh.visible) return;
    const born = this.options.calm ? 1 : fadeInProgress((this.timeS - bornS) * GROW_SPEED);
    const left = overS === null ? 1 : Math.max(0, 1 - (this.timeS - overS) / SINK_S);
    mesh.scale.setScalar(Math.max(0.001, (0.4 + 0.6 * born) * left));
    mesh.position.y = y;
    if (left === 0) mesh.visible = false;
  }

  private write(): void {
    this.dirty = false;
    // The ring says „something to do here“: only for whoever can do it, and only while it burns.
    const mine = this.step?.mine === true;
    this.glow.setSources(
      this.shown.map((one): GlowSource => {
        const { bornS, normal, outS, overS, shape, x, y, z } = one;
        const { halo, haloM, haloY, light, ring, ringM } = lookOf(one);
        const lamp = shape === 'tide_lamp';
        // A lamp that burns stays bright until its post goes; a dark one has only the ring.
        const lit = lamp && outS !== null;
        return {
          ...{ x, y, z, color: light, haloM, haloY, ring, normal },
          halo: lamp ? (lit ? 1 : 0.12) : halo,
          ringM: mine && !lit ? ringM : 0,
          bornS: lit ? outS : bornS,
          goneS: lamp ? overS : outS,
          sparks: !lamp && outS !== null,
          active: false,
        };
      }),
    );
    // Without motion the smoke stands still and goes with its fire.
    const smoking = this.shown.filter(
      ({ outS, shape }) => shape === 'foreign_fire' && (!this.options.calm || outS === null),
    );
    this.plume.setSources(
      smoking.map(({ bornS, outS, x, y, z }) => ({
        x,
        y,
        z,
        bornS: this.options.calm ? 0 : bornS,
        goneS: outS,
      })),
    );
  }

  private showPlate(self: LayerFrame['self'], keyText: () => string | null): void {
    const open = this.platesHidden || this.options.busy() ? [] : this.open;
    const under = this.hovered === null ? undefined : this.openAt(this.hovered);
    let best = open.length > 0 ? under : undefined;
    let bestM = FIRE_LABEL_M;
    for (const one of open) {
      if (under || !self) break;
      const metres = Math.hypot(one.x - self.x, one.z - self.z);
      if (metres > bestM) continue;
      best = one;
      bestM = metres;
    }
    if (!best) return this.plate.hide();
    const { index, x, y, z } = best;
    const key = this.options.atHand() === index ? keyText() : null;
    this.plate.show(
      { index, x, y: y + lookOf(best).height + 0.35, z },
      key,
      best === under,
      this.labelOf(best),
    );
  }

  private drop(which: (one: Shown) => boolean): void {
    const gone = this.shown.filter(which);
    if (gone.length === 0) return;
    this.shown = this.shown.filter((one) => !gone.includes(one));
    for (const { darken, mesh } of gone) {
      darken?.();
      mesh.removeFromParent();
    }
    this.dirty = true;
  }
}
