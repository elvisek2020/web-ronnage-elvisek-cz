/**
 * P3, P5 (docs/milestones/T2.md §7.4, docs/modules/client-tide.md): lights one sees over the sea at night: the string of the nine lamps as the own character has hung
 * it, the lamp of Pan domácí while he walks too far away for the server to tell of him, and what answers from the fog once all nine burn. One draw call for
 * all halos, one for the posts, one for the boat that hangs a new one. The same on `low`.
 */
import {
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
  type BufferGeometry,
} from 'three';
import { nightLightLevel } from '../atmosphere/night-lights';
import { plain, roofMaterial } from '../figures/roofs';
import { Halos, type Halo } from '../halos';
import { questModelGeometry, questObjectMaterial } from '../quest-models';
import { TIDE_LAMP_GLASS_M, TIDE_LAMP_GLASS_X } from '../quest-models-shoals';
import { PropSink } from '../town/prop-sink';
import type { LayerContext, LayerFrame, WorldLayer } from '../world-layer';
import { answerAt, rowAt, ROW_S } from './moments';

interface Ground {
  readonly x: number;
  readonly z: number;
}
export interface HungLight extends Ground {
  readonly id: string;
}

const MOST = 9;
/** A quay is eight hundred steps away: never smaller than this on the screen (px). */
const MIN_PX = 12;
/** The posts stand in the flood: so much taller than the lamps one lights by hand. */
const POST_SCALE = 1.7;
const GLASS_M = TIDE_LAMP_GLASS_M * POST_SCALE;
const COLOR = '#ffa648';
/** By day only the glass shines. */
const DAY = 0.16;
const HALO_M = 0.85;
const ROW_LAMP_M = 1.5;
/** So the lamp of Pan domácí hangs over the sand (m) and its colour, as `tenant-figure.ts` has it. */
const FAR = { highM: 3.6, sizeM: 1.36, color: '#ffb04a', sway: 5 } as const;
/** The light the quest looks for: nearer to the sand and larger, so that it is seen by day as well. */
const WANTED = { highM: 1.9, sizeM: 2.1, color: '#ff9430' } as const;
/** Something in the fog: in the south-west, farther away than anybody comes. */
const ANSWER = { x: 24, z: 2010, highM: 9, sizeM: 3.2, color: '#dfeee6' } as const;

function hull(): BufferGeometry {
  const sink = new PropSink();
  sink.place(0, 0, 0, 0, 0.4);
  const wide = (u: number) => 0.55 * Math.sin(Math.PI * (0.06 + u * 0.82)) ** 0.7;
  sink.patch(
    8,
    4,
    (u, v) => {
      const a = Math.PI * (1 + v);
      return [Math.cos(a) * wide(u), 0.42 + Math.sin(a) * 0.5, (0.5 - u) * 3];
    },
    (_u, v) => (v < 0.3 || v > 0.7 ? 0x2f5f88 : 0xe4dccb),
  );
  sink.box(0.95, 0.05, 0.25, [0, 0.3, 0.1], 0x7a5a3a);
  sink.blob([0.2, 0.34, 0.17], [0, 0.66, 0.1], 0x4a5560, { noAo: true });
  sink.blob([0.12, 0.13, 0.12], [0, 1.08, 0.1], 0xb98f6e, { noAo: true });
  sink.bar([0.2, 0.75, -1.2], [0.2, ROW_LAMP_M, -1.2], 0.02, 0x3a3733, { noAo: true });
  return plain(sink.build()!);
}

export class SeaLights implements WorldLayer {
  readonly id = 'sea-lights';
  private readonly group = new Group();
  private readonly halos = new Halos(MOST + 3, MIN_PX);
  private readonly look = questObjectMaterial();
  private posts: InstancedMesh | null = null;
  private lights: readonly HungLight[] = [];
  /** A new one is on its way: from where, and since when (`performance.now()`). */
  private row: { readonly to: HungLight; readonly from: Ground; readonly sinceMs: number } | null =
    null;
  private boat: Mesh | null = null;
  private landlord: Ground | null = null;
  private landlordLeast = 0;
  private answerMs: number | null = null;
  private placed = false;
  private readonly highs = new Map<string, number>();

  constructor({ scene }: LayerContext) {
    this.group.name = 'sea-lights';
    this.group.add(this.halos.mesh);
    scene.add(this.group);
  }

  /** The lamps that hang there. `rowsFrom` = the last of them is hung only now, by a boat from there. */
  setString(
    lights: readonly HungLight[],
    fresh?: { id: string; from: Ground; nowMs: number },
  ): void {
    this.lights = lights;
    const to = fresh && lights.find(({ id }) => id === fresh.id);
    if (to) this.row = { to, from: fresh.from, sinceMs: fresh.nowMs };
    this.placed = false;
  }

  /** Where Pan domácí has his lamp now, null = nobody sees it from afar. `least` = so bright it is by day (0–1). */
  setFarLamp(at: Ground | null, least = 0): void {
    this.landlord = at;
    this.landlordLeast = least;
  }

  /** Something answers from the fog. */
  answer(nowMs: number): void {
    this.answerMs = nowMs;
  }

  setScene(): void {
    this.placed = false;
  }

  update({ heightAt, nowMs }: LayerFrame): void {
    if (this.row && nowMs - this.row.sinceMs >= ROW_S * 1000) {
      this.row = null;
      this.placed = false;
    }
    if (!this.placed) this.place(heightAt);
    const night = nightLightLevel();
    const strength = DAY + (1 - DAY) * night;
    const halos: Halo[] = this.hanging.map(({ id, x, z }, i) => ({
      ...{ x: x + TIDE_LAMP_GLASS_X * POST_SCALE, y: (this.highs.get(id) ?? 0) + GLASS_M, z },
      ...{ color: COLOR, sizeM: HALO_M },
      strength: strength * (1 + 0.05 * Math.sin(nowMs / 170 + i * 2.4)),
    }));
    this.moveBoat(heightAt, nowMs, strength, halos);
    const lamp = Math.max(night, this.landlordLeast);
    if (this.landlord && lamp > 0.02) {
      const { x, z } = this.landlord;
      // One that walks has its own way.
      const look = this.landlordLeast > 0 ? WANTED : FAR;
      const sway = look === FAR ? Math.sin(nowMs / 9_000) * FAR.sway : 0;
      const y = heightAt(x, z) + look.highM + 0.12 * Math.sin(nowMs / 420);
      halos.push({
        ...{ x: x + sway, y, z, color: look.color, sizeM: look.sizeM },
        strength: lamp,
      });
    }
    const flash = this.answerMs === null ? null : answerAt(nowMs - this.answerMs);
    if (flash === null) this.answerMs = null;
    else if (flash > 0) {
      const { color, highM, sizeM, x, z } = ANSWER;
      halos.push({ x, y: highM, z, color, sizeM, strength: flash });
    }
    this.halos.set(halos);
  }

  leave(): void {
    this.lights = [];
    this.row = null;
    this.landlord = null;
    this.answerMs = null;
    this.placed = false;
    this.halos.set([]);
    this.dropPosts();
    this.boat?.removeFromParent();
  }

  dispose(): void {
    this.leave();
    this.boat?.geometry.dispose();
    this.halos.dispose();
    this.look.material.dispose();
    this.group.removeFromParent();
  }

  // --- parts -------------------------------------------------------------------------------------

  private get hanging(): readonly HungLight[] {
    const { row } = this;
    return row ? this.lights.filter(({ id }) => id !== row.to.id) : this.lights;
  }

  private place(heightAt: LayerFrame['heightAt']): void {
    this.placed = true;
    this.dropPosts();
    const { hanging } = this;
    this.highs.clear();
    if (hanging.length === 0) return;
    const geometry = questModelGeometry('tide_lamp', 0, true);
    const posts = new InstancedMesh(geometry, this.look.material, hanging.length);
    posts.name = 'sea-lights:posts';
    const size = new Vector3().setScalar(POST_SCALE);
    hanging.forEach(({ id, x, z }, i) => {
      const y = heightAt(x, z);
      this.highs.set(id, y);
      posts.setMatrixAt(i, new Matrix4().compose(new Vector3(x, y, z), new Quaternion(), size));
    });
    posts.computeBoundingSphere();
    this.posts = posts;
    this.group.add(posts);
  }

  private dropPosts(): void {
    this.posts?.removeFromParent();
    this.posts?.geometry.dispose();
    this.posts?.dispose();
    this.posts = null;
  }

  private moveBoat(
    heightAt: LayerFrame['heightAt'],
    nowMs: number,
    strength: number,
    halos: Halo[],
  ): void {
    const { row } = this;
    if (!row) {
      this.boat?.removeFromParent();
      return;
    }
    if (!this.boat) {
      this.boat = new Mesh(hull(), roofMaterial());
      this.boat.name = 'sea-lights:boat';
    }
    const { x, z, heading } = rowAt(row.from, row.to, (nowMs - row.sinceMs) / 1000);
    const y = heightAt(x, z);
    this.boat.position.set(x, y - 0.12, z);
    this.boat.rotation.set(0, heading, 0.03 * Math.sin(nowMs / 600));
    if (!this.boat.parent) this.group.add(this.boat);
    halos.push({ x, y: y + ROW_LAMP_M, z, color: COLOR, sizeM: HALO_M * 0.7, strength });
  }
}
