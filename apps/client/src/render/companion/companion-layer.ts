/**
 * D2 (docs/modules/client-companions.md): the companion in the 3D world, only for his friend. He is no entity of the state: his place comes ten times a second in a
 * message (`companion_body`) and is smoothed like that of everybody else. No pick volume: a click and a finger go through him to the ground, the creature or the
 * drop behind him.
 *
 * Whoever leaves with a word on his lips says it first: the figure stays while the words stand, turns round and goes a few steps, then it is gone.
 */
import type { NpcGuideEntry } from '@ronnage/content-schema';
import type { CompanionBodyMessage } from '@ronnage/protocol';
import type { CollisionGrid } from '@ronnage/shared';
import { Group } from 'three';
import { nameplateVisible } from '../../util/targeting';
import { sharedAssetRegistry, type AssetRegistry } from '../assets/asset-registry';
import { renderCatalog, type RenderCatalog } from '../assets/catalog';
import { FADE_IN_S, FADE_IN_SCALE, FadeIns } from '../fade-in';
import { PersonFigure } from '../figures/npc-figure';
import { resolvePersonLook, variationOf } from '../figures/npc-look';
import { throwThing, type Thrown } from '../fx/pebble';
import { raisedAt } from '../ground-marks/raised';
import { InterpolationBuffer, type Pose } from '../interpolation';
import type { NameplateRef } from '../nameplate-declutter';
import { blockedAt } from '../npc-kits';
import { angleDelta, lerpAngle, smoothingFactor } from '../smoothing';
import { worldCovered } from '../world-cover';
import type { LayerContext, LayerFrame, WorldLayer } from '../world-layer';
import { CompanionPlate } from './companion-plate';
import { Satchel, SATCHEL_BONE } from './satchel';

type Body = CompanionBodyMessage['body'];

/** `FadeIns` counts by number, there is one of him. */
const HIM = 0;
const PLATE_GAP_M = 0.3;
const TURN_RATE = 10;
/** He turns his head to his friend this near (m), standing. */
const LOOK_AT_M = 8;
/** Beyond this he is animated at the reduced rate (m). */
const FULL_RATE_M = 25;
/** The last steps of whoever goes home (m/s), after so long of standing there (s), and how long he may take in all. */
const LEAVE_MPS = 2.2;
const LEAVE_AFTER_S = 1.6;
const LEAVE_LONGEST_S = 7;
/** So near to his home he comes from there (m). */
const HOME_M = 1;
/** How he holds his hand when he throws. */
const THROW_GESTURE = 'interact';

interface Leaving {
  readonly sinceMs: number;
  readonly untilMs: number;
}

export interface CompanionLayerOptions {
  readonly person: NpcGuideEntry;
  readonly registry?: AssetRegistry;
  readonly catalog?: RenderCatalog | null;
}

export class CompanionLayer implements WorldLayer {
  readonly id = 'companion';
  private readonly root = new Group();
  private readonly plate: CompanionPlate;
  private readonly registry: AssetRegistry;
  private readonly catalog: RenderCatalog | null;
  private readonly buffer = new InterpolationBuffer();
  private readonly fades = new FadeIns();
  private readonly satchel = new Satchel();
  private figure: PersonFigure | null = null;
  /** The server gives him a place. */
  private there = false;
  private leaving: Leaving | null = null;
  /** Where he is drawn, null = nowhere. */
  private at: Pose | null = null;
  private platesHidden = false;
  private blocked = blockedAt(null);
  /** Until when his words stand. */
  private wordsMs = 0;

  constructor(
    private readonly ctx: LayerContext,
    private readonly options: CompanionLayerOptions,
  ) {
    this.registry = options.registry ?? sharedAssetRegistry();
    this.catalog = options.catalog === undefined ? renderCatalog() : options.catalog;
    this.root.name = 'companion';
    this.root.visible = false;
    this.plate = new CompanionPlate(ctx.t(options.person.nameKey));
    ctx.scene.add(this.root, this.plate.label);
  }

  /** He comes before long: his files are asked for now. */
  expect(): void {
    if (this.figure) return;
    const { person } = this.options;
    this.figure = new PersonFigure(resolvePersonLook(this.catalog, person), {
      ...{ registry: this.registry, catalog: this.catalog, models: this.ctx.quality().models },
      ...{ variation: variationOf(person.id), walks: true },
    });
    this.figure.carry(this.satchel.mesh, SATCHEL_BONE);
    this.figure.setCastShadow(this.ctx.quality().shadows);
    this.root.add(this.figure.root);
  }

  /** His toy looks out of his bag: somebody has saved it. */
  setKeepsake(on: boolean): void {
    this.satchel.setHorse(on);
  }

  /** `companion_body`; null = he is not to be seen any more. */
  place(body: Body, nowMs: number): void {
    if (!body) {
      if (!this.there) return;
      this.there = false;
      // Words that stand are read to the end; without any he is gone at once.
      const untilMs = Math.min(this.wordsMs, nowMs + LEAVE_LONGEST_S * 1000);
      if (untilMs > nowMs) this.leaving = { sinceMs: nowMs, untilMs };
      else this.gone();
      return;
    }
    this.expect();
    if (!this.there) {
      this.leaving = null;
      this.at = null;
      this.buffer.clear();
      // Whoever gets up from his bench was there a moment ago: he does not grow out of the ground.
      const { x, z } = this.options.person;
      const getsUp = Math.hypot(body.x - x, body.z - z) <= HOME_M;
      if (!getsUp && !worldCovered()) this.fades.begin(HIM, nowMs);
    }
    this.there = true;
    this.buffer.push({ ...body, tMs: nowMs });
  }

  /** Words over his head; false = nobody could read them there. */
  say(text: string, showS: number, nowMs: number, loud = false): boolean {
    if (!this.plate.readable) return false;
    this.plate.say(text, showS, nowMs, loud);
    this.wordsMs = nowMs + showS * 1000;
    return true;
  }

  hush(): void {
    this.plate.hush();
    this.wordsMs = 0;
  }

  get readable(): boolean {
    return this.there && this.plate.readable;
  }

  /** His words stand and nobody can read them: with them his plate is larger, and there was no room for it. */
  isUnread(nowMs: number): boolean {
    return nowMs < this.wordsMs && !this.plate.readable;
  }

  /** Where he is drawn, null = nowhere. */
  position(): { readonly x: number; readonly z: number } | null {
    return this.there ? this.at : null;
  }

  /** He is drawn, also on his last steps: he cannot stand at home at the same time. */
  get isSeen(): boolean {
    return this.there || this.leaving !== null;
  }

  /** The stone flies from his hand, or something to eat; `target` = where the creature or his friend is, null = out of sight. Answers when it is there (s). */
  throwAt(
    entityId: number,
    target: { readonly x: number; readonly z: number } | null,
    what: Thrown = 'pebble',
  ): number {
    const { at, ctx, figure, root } = this;
    if (!at || !figure || !this.there) return 0;
    if (target) at.heading = Math.atan2(target.x - at.x, target.z - at.z);
    figure.gesture(THROW_GESTURE);
    const body = { x: at.x, y: root.position.y, z: at.z, top: figure.height, radius: 0.4 };
    return throwThing(ctx.scene, body, entityId, what);
  }

  update({ dtS, heightAt, nowMs, self }: LayerFrame): void {
    const { figure, plate, root } = this;
    const pose = this.leaving ? this.walkOff(this.leaving, dtS, nowMs) : this.poseAt(nowMs);
    if (!figure || !pose) {
      if (root.visible) this.gone();
      return;
    }
    const before = this.at;
    const heading = before
      ? lerpAngle(before.heading, pose.heading, smoothingFactor(dtS, TURN_RATE))
      : pose.heading;
    const walkedM = before ? Math.min(Math.hypot(pose.x - before.x, pose.z - before.z), 1) : 0;
    this.at = { ...pose, heading };
    const { x, z } = pose;
    const y = heightAt(x, z) + raisedAt(this.ctx.scene, x, z);
    root.visible = true;
    root.position.set(x, y, z);
    root.rotation.y = heading;
    const metres = self ? Math.hypot(self.x - x, self.z - z) : null;
    const looks = metres !== null && metres > 0.1 && metres <= LOOK_AT_M && !pose.moving && self;
    figure.setTalking(nowMs < this.wordsMs);
    figure.update(dtS, nowMs, {
      full: metres === null || metres <= FULL_RATE_M,
      lookYaw: looks ? angleDelta(heading, Math.atan2(self.x - x, self.z - z)) : null,
      mayBuild: true,
      walking: pose.moving,
      walkedM,
    });
    this.fades.apply(HIM, root, null, nowMs);
    if (this.leaving) {
      // Smaller at the end of his way, as he came.
      const left = Math.min((this.leaving.untilMs - nowMs) / (FADE_IN_S * 1000), 1);
      root.scale.setScalar(FADE_IN_SCALE + (1 - FADE_IN_SCALE) * Math.max(left, 0));
    }

    const named = !this.platesHidden && metres !== null && nameplateVisible(metres);
    plate.label.visible = named;
    if (named) plate.update(nowMs);
    else plate.hush();
    const above = figure.height + PLATE_GAP_M;
    plate.ref.slide.bodyM = above;
    plate.label.position.set(x, y + above, z);
  }

  collectPlates(out: NameplateRef[]): void {
    if (this.plate.label.visible) out.push(this.plate.ref);
  }

  setPlatesHidden(hidden: boolean): void {
    this.platesHidden = hidden;
  }

  setScene(_scene: unknown, collision: CollisionGrid | null): void {
    this.blocked = blockedAt(collision);
  }

  applyQuality(): void {
    const { models, shadows } = this.ctx.quality();
    this.figure?.setModels(models);
    this.figure?.setCastShadow(shadows);
  }

  leave(): void {
    this.gone();
    this.platesHidden = false;
  }

  dispose(): void {
    this.gone();
    this.plate.dispose();
    this.figure?.dispose();
    this.figure = null;
    this.satchel.dispose();
    this.root.removeFromParent();
  }

  private poseAt(nowMs: number): Pose | null {
    return this.there ? this.buffer.sample(nowMs) : null;
  }

  /** His last steps, towards home, as far as nothing stands in the way; null = he is gone. */
  private walkOff({ sinceMs, untilMs }: Leaving, dtS: number, nowMs: number): Pose | null {
    const { at } = this;
    if (!at || nowMs >= untilMs) return null;
    if (nowMs - sinceMs < LEAVE_AFTER_S * 1000) return { ...at, moving: false };
    const { person } = this.options;
    const heading = Math.atan2(person.x - at.x, person.z - at.z);
    const [x, z] = [
      at.x + Math.sin(heading) * LEAVE_MPS * dtS,
      at.z + Math.cos(heading) * LEAVE_MPS * dtS,
    ];
    const free = Math.hypot(person.x - at.x, person.z - at.z) > 1 && !this.blocked(x, z);
    return { x: free ? x : at.x, z: free ? z : at.z, heading, moving: free };
  }

  /** Nobody stands there any more; his figure waits for the next time. */
  private gone(): void {
    this.there = false;
    this.leaving = null;
    this.at = null;
    this.wordsMs = 0;
    this.buffer.clear();
    this.fades.forget(HIM);
    this.root.visible = false;
    this.root.scale.setScalar(1);
    this.plate.hide();
  }
}
