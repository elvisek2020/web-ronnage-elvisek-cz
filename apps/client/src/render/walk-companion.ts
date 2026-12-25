/**
 * M6.5 (ADR 0085): who walks behind somebody on the road: a second person or an animal. Only a picture that goes with the figure of
 * the walker: no plate, no click, and it is not counted among the people of the preset. Where it is says `WalkerSource`.
 */
import type { NpcGuideCompanion } from '@ronnage/content-schema';
import { Group } from 'three';
import type { GroundPoint } from '../npc/contracts';
import type { WalkerPlace } from '../npc/walkers';
import type { AssetRegistry } from './assets/asset-registry';
import type { RenderCatalog } from './assets/catalog';
import { CreatureFigure } from './figures/creature-figure';
import { PersonFigure } from './figures/npc-figure';
import { resolvePersonLook, variationOf } from './figures/npc-look';
import { PASSING_ROOM_M, roundTheWay, type InTheWay } from './npc-space';

/** Metres per second of the clip `walk` at its own tempo, measured on the feet of the model. */
const WALK_CLIP_MPS = { donkey: 1 } as const;
/** Coat of the procedural animal (`low`); the model has its own colours. */
const COAT = { donkey: '#8f8579' } as const;
/** Half of the body along the road and the room beside it (m). */
const BODY = { donkey: { halfM: 0.9, room: 0.75 } } as const;
const PERSON_ROOM_M = 0.7;
/** The heading of the drawn body follows at this rate (1/s). */
const TURN_RATE = 10;
/** Somebody who walks steps aside at no more than this (m/s): a bow round the player, no dash. */
export const ASIDE_MPS = 1.4;

export interface CompanionOptions {
  readonly registry: AssetRegistry;
  readonly catalog: RenderCatalog | null;
  readonly models: boolean;
  /** Id of the walker. */
  readonly npcId: string;
}

export interface CompanionFrame {
  readonly dtS: number;
  readonly nowMs: number;
  readonly heightAt: (x: number, z: number) => number;
  readonly full: boolean;
  /** A loaded person may be put together in this frame. */
  readonly mayBuild: boolean;
  /** The own character: whoever follows goes round it as the walker does. */
  readonly self: GroundPoint | null;
  readonly blocked: (x: number, z: number) => boolean;
}

export class WalkCompanion {
  readonly root = new Group();
  private readonly figure: PersonFigure | CreatureFigure;
  private at: { x: number; z: number } | null = null;
  /** Off the middle of the road, to go round the player. */
  private readonly aside = { x: 0, z: 0 };
  private heading = 0;

  constructor(
    private readonly companion: NpcGuideCompanion,
    { npcId, registry, catalog, models }: CompanionOptions,
  ) {
    this.root.name = `companion:${npcId}`;
    if (companion.kind === 'animal') {
      const { model } = companion;
      this.figure = new CreatureFigure(model, COAT[model], {
        ...{ registry, catalog, models },
        walkClipMps: WALK_CLIP_MPS[model],
      });
    } else {
      const id = `${npcId}.companion`;
      const look = resolvePersonLook(catalog, { id, look: companion.look, idle: 'stand' });
      this.figure = new PersonFigure(look, {
        ...{ registry, catalog, models },
        variation: variationOf(id),
        walks: true,
      });
    }
    this.root.add(this.figure.root);
  }

  get bodyShown(): boolean {
    return this.figure.bodyShown;
  }

  /** A person whose files are in waits for its turn. */
  get buildPending(): boolean {
    return this.figure instanceof PersonFigure && this.figure.buildPending;
  }

  get modelShown(): boolean {
    return this.figure.modelShown;
  }

  get drawCalls(): number {
    return this.figure instanceof PersonFigure ? this.figure.drawCalls : this.figure.meshCount;
  }

  /** Where the walker has to go round it, null = it is not there yet. */
  inTheWay(): InTheWay | null {
    const { at, companion } = this;
    if (!at) return null;
    const body =
      companion.kind === 'animal' ? BODY[companion.model] : { halfM: 0, room: PERSON_ROOM_M };
    // Behind the walker, where it belongs, it is in nobody's way.
    return { ...at, ...body, roundM: Math.max(0.1, companion.behindM - body.halfM) };
  }

  setModels(models: boolean): void {
    this.figure.setModels(models);
  }

  setCastShadow(cast: boolean): void {
    this.figure.setCastShadow(cast);
  }

  update(place: Omit<WalkerPlace, 'to'>, frame: CompanionFrame): void {
    const { dtS, nowMs, heightAt, full, mayBuild } = frame;
    const { moving } = place;
    const { at, figure, root, aside } = this;
    if (!at) this.heading = place.heading;
    if (moving) this.stepAside(place, frame);
    const x = place.x + aside.x;
    const z = place.z + aside.z;
    const walkedM = at ? Math.hypot(x - at.x, z - at.z) : 0;
    this.at = { x, z };
    const turn = Math.atan2(
      Math.sin(place.heading - this.heading),
      Math.cos(place.heading - this.heading),
    );
    this.heading += turn * (1 - Math.exp(-TURN_RATE * dtS));
    root.position.set(x, heightAt(x, z), z);
    root.rotation.y = this.heading;
    if (figure instanceof PersonFigure) {
      figure.update(dtS, nowMs, { full, lookYaw: null, mayBuild, walking: moving, walkedM });
      return;
    }
    figure.update(dtS, nowMs, walkedM, moving, 1, full);
  }

  /** The same bow as the walker's, as long as its body; when it stands it stays where it is. */
  private stepAside(place: Omit<WalkerPlace, 'to'>, { self, blocked, dtS }: CompanionFrame): void {
    const { aside, companion } = this;
    const halfM = companion.kind === 'animal' ? BODY[companion.model].halfM : 0;
    const around = self ? [{ x: self.x, z: self.z, room: PASSING_ROOM_M, halfM }] : [];
    const wanted = roundTheWay(place, place.heading, around, blocked);
    const metres = Math.hypot(wanted.x - aside.x, wanted.z - aside.z);
    const share = metres > 0 ? Math.min(1, (ASIDE_MPS * dtS) / metres) : 0;
    aside.x += (wanted.x - aside.x) * share;
    aside.z += (wanted.z - aside.z) * share;
  }

  dispose(): void {
    this.figure.dispose();
    this.root.removeFromParent();
  }
}
