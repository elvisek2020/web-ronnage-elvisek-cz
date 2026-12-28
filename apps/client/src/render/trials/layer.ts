/**
 * HN (docs/modules/client-encounters.md „Zkoušky“): what hangs over the arena of the own fight and what comes out of its walls: masts with chandeliers, their ropes and rings on the
 * ground, and the halberds. All of it is there only while the fight runs, everybody has his own. A layer of the 3D world, added by `features/trials`. While nobody
 * fights: nothing is drawn. In the fight: the masts one call, each lamp five (wheel, its rope, the rope to pull, its handle, the ring), the halberds one while they are up.
 */
import type { EncounterGuide } from '@ronnage/content-schema';
import {
  type BufferGeometry,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
} from 'three';
import type { TrialNow } from '../../encounters/encounter-store';
import type { PickCandidate } from '../../util/targeting';
import { nightLightLevel, registerCarriedLight } from '../atmosphere/night-lights';
import type { CarriedLight } from '../atmosphere/night-lights';
import { roofMaterial } from '../figures/roofs';
import type { NameplateRef } from '../nameplate-declutter';
import { PICK_IDS } from '../pick-ids';
import { SpotPlate } from '../spot-plate';
import { drawOnceCovered } from '../warm-draw';
import type { LayerContext, LayerFrame, LayerPicks, WorldLayer } from '../world-layer';
import { dropPose, halberdPose } from './motion';
import { createRing, type RingMesh } from './ring';
import {
  chandelierShape,
  halberdShape,
  handleShape,
  HAND_M,
  LAMP_HANGS_M,
  LAMP_LIES_M,
  lineShape,
  mastsShape,
  WHEEL_M,
} from './things';

type Drops = NonNullable<EncounterGuide['drops']>;

/** The nearest rope says what to do from here (m). */
export const ROPE_LABEL_M = 7;
/** A finger finds it (m). */
const PICK = { radius: 0.85, height: 2.6 } as const;
/** So far the rope jumps up when its lamp comes down, and when it slips from the hands (m). */
const ROPE_UP = { falls: 2.6, slips: 0.95 } as const;
/** While it is pulled (m). */
const ROPE_PULLED = 0.55;
/** The ring grows bright when the creature steps under it (1/s). */
const UNDER_RATE = 7;
/** One halberd so far from the next (m), and how many fit on a picture. */
const HALBERD_EVERY_M = 1.3;
const MAX_HALBERDS = 48;
/** They stand up out of the ground (m) and strike at this height. */
const HALBERD_ROOT_M = 0.85;
/** By day the ring is as bright as the ground, at night it must not blind. */
const NIGHT = 0.55;

/** A row of halberds: where it was announced, and when it struck. */
export interface HalberdRow {
  readonly id: number;
  readonly x: number;
  readonly z: number;
  /** Along the row, as on the wire. */
  readonly heading: number;
  readonly len: number;
  readonly bornAtMs: number;
  readonly struckAtMs: number | null;
}

export interface TrialStageOptions {
  /** „Zatáhni za provaz“. */
  readonly label: string;
  /** The own fight now, null = none runs. */
  rules(): TrialNow | null;
  /** The creature of it, as the state has it. */
  creature(): { readonly x: number; readonly z: number } | null;
  /** The rope the key would take now: not before he strikes, and not while it slips. */
  atHand(): number | null;
  /** The one the character pulls now. */
  pulled(): number | null;
  /** An attack that is announced lies over it: no word there now. */
  barred(index: number): boolean;
  halberds(): readonly HalberdRow[];
  /** `prefers-reduced-motion`. */
  readonly calm: boolean;
}

interface Drop {
  readonly x: number;
  readonly z: number;
  readonly rope: { readonly x: number; readonly z: number };
  readonly lamp: Group;
  /** From the wheel of the lamp up to the arm. */
  readonly chain: Mesh;
  /** From the arm down to the hand, and what the hand takes there. */
  readonly line: Mesh;
  readonly handle: Mesh;
  readonly ring: RingMesh;
  readonly y: number;
  readonly ropeY: number;
  under: number;
  /** So far from under its arm it comes down (m): on the head of whoever stands in the ring, not beside him. */
  readonly aside: { x: number; z: number };
  slips: number;
  pull: number;
  light: CarriedLight | null;
  /** From the ground until it can be pulled again (ms): as it was when it came down. */
  againMs: number;
  /** `readyAtMs` that belongs to. */
  againOf: number;
}

const SHAPES: Partial<Record<'lamp' | 'line' | 'handle' | 'halberd', BufferGeometry>> = {};
const shape = (name: keyof typeof SHAPES, make: () => BufferGeometry): BufferGeometry =>
  (SHAPES[name] ??= make());

const matrix = new Matrix4();
const turn = new Quaternion();
const lean = new Quaternion();
const place = new Vector3();
const size = new Vector3();
const up = new Vector3();
const UP = new Vector3(0, 1, 0);
const SIDE = new Vector3(1, 0, 0);

export class TrialStage implements WorldLayer {
  readonly id = 'trials';
  readonly picks: LayerPicks = {
    rank: 'object',
    candidates: () => this.candidates(),
    plateAt: (x, y) => {
      const { index } = this.plate;
      return index !== null && this.plate.contains(x, y) ? PICK_IDS.rope.id(index) : null;
    },
    nameOf: (pickId) => (this.dropOf(pickId) ? this.options.label : null),
    setHovered: (pickId) => void (this.hovered = pickId),
  };
  private readonly group = new Group();
  private readonly plate: SpotPlate;
  private readonly halberds: InstancedMesh;
  private readonly warm: Mesh[];
  private guide: Pick<EncounterGuide, 'arena' | 'drops'> | null = null;
  private drops: Drop[] = [];
  private masts: Mesh | null = null;
  private placed = false;
  private hovered: number | null = null;
  private platesHidden = false;
  private timeS = 0;

  constructor(
    ctx: LayerContext,
    private readonly options: TrialStageOptions,
  ) {
    this.group.name = 'trials';
    this.halberds = new InstancedMesh(shape('halberd', halberdShape), roofMaterial(), MAX_HALBERDS);
    this.halberds.instanceMatrix.setUsage(DynamicDrawUsage);
    this.halberds.name = 'trials:halberds';
    this.halberds.castShadow = true;
    this.halberds.frustumCulled = false;
    this.halberds.count = 1;
    this.halberds.visible = false;
    // Never seen: what the first fight needs is made behind the loading screen.
    const ring = createRing({ r: 1, x: 0, z: 0 }, () => 0);
    this.warm = [ring];
    for (const mesh of this.warm) mesh.visible = false;
    this.plate = new SpotPlate({
      ...{ id: PICK_IDS.ropePlate.id(0), text: options.label, bodyM: 2 },
    });
    this.group.add(
      drawOnceCovered(this.halberds),
      ...this.warm.map(drawOnceCovered),
      this.plate.label,
    );
    ctx.scene.add(this.group);
  }

  /** The own fight that begins or goes on; null = it is over. */
  setFight(guide: Pick<EncounterGuide, 'arena' | 'drops'> | null): void {
    if (guide === this.guide) return;
    this.guide = guide;
    this.clear();
  }

  setScene(): void {
    this.clear();
  }

  setPlatesHidden(hidden: boolean): void {
    this.platesHidden = hidden;
  }

  update({ dtS, heightAt, keyText, nowMs, self }: LayerFrame): void {
    this.timeS += this.options.calm ? 0 : dtS;
    const { drops } = this.guide ?? {};
    const rules = this.options.rules();
    this.showHalberds(nowMs, heightAt);
    if (!drops || !rules) return this.plate.hide();
    if (!this.placed) this.build(drops, heightAt);
    const light = 1 - (1 - NIGHT) * Math.min(1, nightLightLevel());
    for (const [i, drop] of this.drops.entries())
      this.move(drop, i, rules, drops.r, { dtS, light, nowMs });
    this.showPlate(self, rules, nowMs, keyText);
  }

  collectPlates(out: NameplateRef[]): void {
    if (this.plate.label.visible) out.push(this.plate.ref);
  }

  leave(): void {
    this.hovered = null;
    this.guide = null;
    this.clear();
    this.plate.hide();
  }

  dispose(): void {
    this.leave();
    this.plate.remove();
    this.halberds.dispose();
    for (const mesh of this.warm) {
      mesh.geometry.dispose();
      (mesh.material as RingMesh['material']).dispose();
    }
    this.group.removeFromParent();
  }

  // --- parts -------------------------------------------------------------------------------------------

  private clear(): void {
    for (const { chain, handle, lamp, light, line, ring } of this.drops) {
      light?.remove();
      for (const thing of [lamp, chain, line, handle, ring]) thing.removeFromParent();
      ring.geometry.dispose();
      ring.material.dispose();
    }
    this.drops = [];
    this.masts?.removeFromParent();
    this.masts?.geometry.dispose();
    this.masts = null;
    this.placed = false;
    this.halberds.visible = false;
  }

  private build({ places, r }: Drops, heightAt: LayerFrame['heightAt']): void {
    this.placed = true;
    const own = (geometry: BufferGeometry, name: string) => {
      const mesh = new Mesh(geometry, roofMaterial());
      mesh.name = `trials:${name}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    };
    this.masts = own(
      mastsShape(
        places.map(({ rope, x, z }) => ({ lamp: { x, z }, rope })),
        heightAt,
      ),
      'masts',
    );
    this.group.add(this.masts);
    this.drops = places.map(({ rope, x, z }): Drop => {
      const lamp = new Group();
      lamp.add(own(shape('lamp', chandelierShape), 'lamp'));
      const chain = own(shape('line', lineShape), 'chain');
      const line = own(shape('line', lineShape), 'rope');
      const handle = own(shape('handle', handleShape), 'handle');
      const ring = createRing({ r, x, z }, heightAt);
      handle.rotation.y = Math.atan2(x - rope.x, z - rope.z);
      this.group.add(lamp, chain, line, handle, ring);
      return {
        ...{ x, z, rope, lamp, chain, line, handle, ring },
        ...{ y: heightAt(x, z), ropeY: heightAt(rope.x, rope.z) },
        aside: { x: 0, z: 0 },
        ...{ under: 0, slips: 0, pull: 0, light: null, againMs: 20_000, againOf: 0 },
      };
    });
  }

  private move(
    drop: Drop,
    index: number,
    { drops, slippedUntilMs }: TrialNow,
    r: number,
    { dtS, light, nowMs }: { dtS: number; light: number; nowMs: number },
  ): void {
    const now = drops[index] ?? { readyAtMs: 0, downAtMs: null };
    const { chain, handle, lamp, line, ring, rope, ropeY, x, y, z } = drop;
    if (nowMs < now.readyAtMs && Math.abs(now.readyAtMs - drop.againOf) > 400) {
      drop.againOf = now.readyAtMs;
      drop.againMs = now.readyAtMs - (now.downAtMs ?? nowMs);
    }
    const pose = dropPose(now, drop.againMs, nowMs);
    const sways = this.options.calm ? 0 : Math.sin(this.timeS * 0.9 + index * 2);
    const high = y + LAMP_LIES_M + (LAMP_HANGS_M - LAMP_LIES_M) * pose.up;
    const at = this.options.creature();
    const isIn = at !== null && Math.hypot(at.x - x, at.z - z) <= r;
    const { aside } = drop;
    if (pose.falls > 0) [aside.x, aside.z] = isIn ? [at.x - x, at.z - z] : [0, 0];
    // The lower it is the more: it swings to him while it falls and back on its way up.
    const swung = 1 - pose.up;
    const [lx, lz] = [x + aside.x * swung, z + aside.z * swung];
    lamp.position.set(lx, high, lz);
    lamp.rotation.set(pose.up < 0.02 ? 0.12 : sways * 0.02 * pose.up, sways * 0.05, 0);
    // Over the wheel its own chain ends 1.1 m higher; the rest up to the arm.
    chain.position.set(lx, high + 1.1, lz);
    up.set(x - lx, Math.max(y + WHEEL_M - high - 1.1, 0.05), z - lz);
    chain.scale.y = up.length();
    chain.quaternion.setFromUnitVectors(UP, up.normalize());
    drop.light ??= registerCarriedLight(lx, high + 0.3, lz, '#ffc77a', 7);
    drop.light.move(lx, high + 0.3, lz);

    const slipping = nowMs < slippedUntilMs;
    const pulled = this.options.pulled() === index;
    const go = (value: number, goal: number, rate: number) =>
      value + Math.min(Math.max(goal - value, -dtS * rate), dtS * rate);
    drop.slips = go(drop.slips, slipping ? 1 : 0, 5);
    drop.pull = go(drop.pull, pulled ? 1 : 0, pulled ? 1.4 : 4);
    const down = pose.ready < 1 ? 1 - pose.up * 0.9 : 0;
    const lift = Math.max(down * ROPE_UP.falls, drop.slips * ROPE_UP.slips);
    const hand = HAND_M + lift - drop.pull * ROPE_PULLED;
    // A rope that slipped swings.
    const swing = this.options.calm ? 0 : drop.slips * Math.sin(nowMs / 170) * 0.1 + sways * 0.012;
    const reach = Math.max(WHEEL_M - hand, 0.1);
    handle.position.set(rope.x, ropeY + hand, rope.z - Math.sin(swing) * reach);
    handle.rotation.x = swing;
    line.position.copy(handle.position);
    line.scale.y = reach;
    line.rotation.x = swing;

    // While it falls the ring still says where: in this moment one looks whether he is in it.
    const counts = pose.ready === 1 || pose.falls > 0;
    drop.under = go(drop.under, counts && isIn ? 1 : 0, UNDER_RATE);
    const { uFalls, uLight, uReady, uShown, uTime, uUnder } = ring.material.uniforms;
    uUnder.value = drop.under;
    uReady.value = counts ? 1 : pose.ready;
    uFalls.value = pose.falls;
    uTime.value = this.timeS;
    uLight.value = light;
    // No rope can be held now: the ring steps back.
    uShown.value = 1 - 0.5 * drop.slips;
  }

  private showHalberds(nowMs: number, heightAt: LayerFrame['heightAt']): void {
    const { arena } = this.guide ?? {};
    const rows = arena ? this.options.halberds() : [];
    let count = 0;
    for (const { bornAtMs, heading, len, struckAtMs, x, z } of rows) {
      const struckS = struckAtMs === null ? null : (nowMs - struckAtMs) / 1000;
      const pose = halberdPose((nowMs - bornAtMs) / 1000, struckS);
      if (!pose || !arena) continue;
      const [ax, az] = [Math.sin(heading), Math.cos(heading)];
      // To the side of the arena's middle.
      const side = (arena.x - x) * az - (arena.z - z) * ax > 0 ? 1 : -1;
      for (let i = 0; i * HALBERD_EVERY_M < len && count < MAX_HALBERDS; i += 1) {
        const along = (i + 0.5) * HALBERD_EVERY_M;
        const [px, pz] = [x + ax * along, z + az * along];
        if (Math.hypot(px - arena.x, pz - arena.z) > arena.radius + 0.5) continue;
        // Every third one guards what lies behind the line: the blow strikes there as well.
        const out = i % 3 === 2 ? -side : side;
        const ground = heightAt(px, pz);
        const nudge = ((i * 37) % 11) / 11 - 0.5;
        turn.setFromAxisAngle(UP, heading + (Math.PI / 2) * out + nudge * 0.05);
        lean.setFromAxisAngle(SIDE, pose.lean + nudge * 0.04);
        place.set(px, ground + HALBERD_ROOT_M - (1 - pose.up) * 5.2 + nudge * 0.12, pz);
        size.setScalar(1);
        matrix.compose(place, turn.multiply(lean), size);
        this.halberds.setMatrixAt(count, matrix);
        count += 1;
      }
    }
    this.halberds.visible = count > 0;
    if (count === 0) return;
    this.halberds.count = count;
    this.halberds.instanceMatrix.needsUpdate = true;
  }

  private dropOf(pickId: number): Drop | undefined {
    return this.drops[PICK_IDS.rope.indexOf(pickId) ?? -1];
  }

  private *candidates(): Iterable<PickCandidate> {
    for (const [i, { rope, ropeY }] of this.drops.entries())
      yield {
        ...{ id: PICK_IDS.rope.id(i), x: rope.x, y: ropeY, z: rope.z },
        ...PICK,
      };
  }

  private showPlate(
    self: LayerFrame['self'],
    { drops, slippedUntilMs }: TrialNow,
    nowMs: number,
    keyText: LayerFrame['keyText'],
  ): void {
    if (this.platesHidden || !self || this.options.pulled() !== null || nowMs < slippedUntilMs)
      return this.plate.hide();
    const under = this.hovered === null ? null : PICK_IDS.rope.indexOf(this.hovered);
    let best = under;
    let bestM = ROPE_LABEL_M;
    if (best === null)
      for (const [i, { rope }] of this.drops.entries()) {
        const metres = Math.hypot(rope.x - self.x, rope.z - self.z);
        if (metres <= bestM) [best, bestM] = [i, metres];
      }
    const drop = best === null ? undefined : this.drops[best];
    if (!drop || best === null || nowMs < (drops[best]?.readyAtMs ?? 0)) return this.plate.hide();
    if (this.options.barred(best)) return this.plate.hide();
    const key = this.options.atHand() === best ? keyText() : null;
    const at = { index: best, x: drop.rope.x, y: drop.ropeY + 2.1, z: drop.rope.z };
    this.plate.show(at, key, under !== null);
  }
}
