/**
 * P3 (docs/milestones/T2.md §7.4): lamps in the world anybody may light: a post with a storm lantern. The flame is as high as the time it has left. While all of a
 * group burn a faint line of light joins them: what it holds back does not turn its own. A layer of the 3D world, added by `features/lamps`.
 */
import {
  AdditiveBlending,
  Color,
  ConeGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  type BufferGeometry,
} from 'three';
import type { ZoneLamps } from '@ronnage/content-schema';
import type { PickCandidate } from '../../util/targeting';
import { nightLightLevel, registerNightLight } from '../atmosphere/night-lights';
import { Halos } from '../halos';
import type { NameplateRef } from '../nameplate-declutter';
import { PICK_IDS } from '../pick-ids';
import { questModelGeometry, questObjectMaterial, QUEST_SHAPE_LOOKS } from '../quest-models';
import { TIDE_LAMP_GLASS_M, TIDE_LAMP_GLASS_X } from '../quest-models-shoals';
import { SpotPlate } from '../spot-plate';
import { drawOnceCovered } from '../warm-draw';
import type { LayerContext, LayerFrame, LayerPicks, WorldLayer } from '../world-layer';

const LOOK = QUEST_SHAPE_LOOKS.tide_lamp;
/** The nearest one says what to do within this distance (m). */
export const LAMP_LABEL_M = 8;
const POST_VIEW_M = 140;
const PICK_RADIUS_M = 0.6;
const LIGHT = 9;
const HALO_MIN_PX = 2.5;
/** Of the glass: a flame that has just begun, and one that is about to go out. */
const FLAME = { r: 0.07, h: 0.24, least: 0.25 } as const;
/** The line between two that burn (m), and how bright (0–1). */
const LINE = { wide: 0.05, day: 0.08, night: 0.17 } as const;

export interface LampPoint {
  /** Index in `PICK_IDS.lamp`. */
  readonly index: number;
  readonly group: ZoneLamps;
  readonly point: number;
  readonly x: number;
  readonly z: number;
}

/** The points of all groups in the order of their pick ids. Pure. */
export const lampPointsOf = (groups: readonly ZoneLamps[]): LampPoint[] =>
  groups
    .flatMap((group) => group.points.map((at, point) => ({ group, point, ...at })))
    .slice(0, PICK_IDS.lamp.count)
    .map((one, index) => ({ index, ...one }));

/** Height of a flame that has so much of its time left (0–1); 0 = dark. Pure. */
export const flameOf = (leftMs: number, burnS: number): number =>
  leftMs <= 0 ? 0 : FLAME.least + (1 - FLAME.least) * Math.min(1, leftMs / (burnS * 1000));

export interface LampPostsOptions {
  /** „Rozsviť lampu“. */
  readonly label: string;
  nameOf(group: ZoneLamps): string;
  /** Time a lamp still burns (ms), 0 = dark. */
  leftMs(id: string, point: number, nowMs: number): number;
  /** Index of the one the key would light now. */
  atHand(): number | null;
  /** The character lights one: the bar says it, no plate. */
  busy(): boolean;
  /** `prefers-reduced-motion`. */
  readonly calm: boolean;
}

interface Post extends LampPoint {
  readonly root: Group;
  readonly body: Mesh;
  readonly flame: Mesh;
  y: number;
  lit: boolean;
  darken: (() => void) | null;
}

export class LampPosts implements WorldLayer {
  readonly id = 'lamps';
  readonly picks: LayerPicks = {
    rank: 'object',
    candidates: () => this.candidates(),
    plateAt: (x, y) => {
      const { index } = this.plate;
      return index !== null && this.plate.contains(x, y) ? PICK_IDS.lamp.id(index) : null;
    },
    nameOf: (pickId) => {
      const index = PICK_IDS.lamp.indexOf(pickId);
      const post = this.posts.find((one) => one.index === index);
      return post ? this.options.nameOf(post.group) : null;
    },
    setHovered: (pickId) => void (this.hovered = pickId),
  };
  private readonly group = new Group();
  private readonly look = questObjectMaterial();
  private readonly flames = new MeshBasicMaterial({ color: '#ffd98a' });
  private readonly line = new MeshBasicMaterial({
    color: '#ffcf8a',
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    fog: false,
  });
  private readonly lines: { readonly group: ZoneLamps; readonly mesh: Mesh }[] = [];
  private readonly halos = new Halos(PICK_IDS.lamp.count, HALO_MIN_PX);
  private readonly plate: SpotPlate;
  private geometries: Record<'dark' | 'lit' | 'flame' | 'strip', BufferGeometry> | null = null;
  private posts: Post[] = [];
  private placed = false;
  private hovered: number | null = null;
  private platesHidden = false;
  private timeS = 0;

  constructor(
    ctx: LayerContext,
    private readonly options: LampPostsOptions,
  ) {
    this.group.name = 'lamps';
    this.plate = new SpotPlate({
      ...{ id: PICK_IDS.lampPlate.id(0), text: options.label, bodyM: LOOK.height },
    });
    this.group.add(drawOnceCovered(this.halos.mesh), this.plate.label);
    ctx.scene.add(this.group);
  }

  setLamps(groups: readonly ZoneLamps[]): void {
    this.clear();
    if (groups.length === 0) return;
    this.geometries ??= {
      dark: questModelGeometry('tide_lamp'),
      lit: questModelGeometry('tide_lamp', 0, true),
      flame: new ConeGeometry(FLAME.r, 1, 6).translate(0, 0.5, 0),
      strip: new PlaneGeometry(1, 1),
    };
    const { dark, flame, strip } = this.geometries;
    for (const at of lampPointsOf(groups)) {
      const root = new Group();
      root.name = `lamp:${at.group.id}:${at.point}`;
      root.position.set(at.x, 0, at.z);
      const body = new Mesh(dark, this.look.material);
      body.castShadow = LOOK.shadow;
      body.receiveShadow = true;
      const fire = new Mesh(flame, this.flames);
      fire.position.set(TIDE_LAMP_GLASS_X, TIDE_LAMP_GLASS_M - FLAME.h * 0.55, 0);
      fire.visible = false;
      root.add(body, drawOnceCovered(fire));
      this.group.add(root);
      this.posts.push({ ...at, root, body, flame: fire, y: 0, lit: false, darken: null });
    }
    for (const group of groups) {
      if (group.points.length < 2) continue;
      const mesh = new Mesh(strip, this.line);
      mesh.name = `lamp-line:${group.id}`;
      mesh.visible = false;
      mesh.renderOrder = 12;
      this.group.add(drawOnceCovered(mesh));
      this.lines.push({ group, mesh });
    }
    this.placed = false;
  }

  setScene(): void {
    this.placed = false;
  }

  setPlatesHidden(hidden: boolean): void {
    this.platesHidden = hidden;
  }

  update({ dtS, focus, heightAt, keyText, nowMs, self }: LayerFrame): void {
    if (this.posts.length === 0) return;
    this.timeS += dtS;
    this.look.time.value = this.options.calm ? 0 : this.timeS;
    if (!this.placed) this.place(heightAt);
    const night = nightLightLevel();
    for (const post of this.posts) {
      const { group, point, root, x, z } = post;
      const high = flameOf(this.options.leftMs(group.id, point, nowMs), group.burn_s);
      this.light(post, high > 0);
      root.visible = Math.hypot(x - focus.x, z - focus.z) <= POST_VIEW_M;
      const flicker = this.options.calm ? 1 : 1 + 0.08 * Math.sin(nowMs / 80 + x);
      post.flame.visible = high > 0;
      post.flame.scale.set(1, Math.max(0.01, FLAME.h * high * flicker), 1);
    }
    this.halos.set(
      this.posts.map(({ flame, lit, x, y, z }) => ({
        ...{ x: x + TIDE_LAMP_GLASS_X, y: y + TIDE_LAMP_GLASS_M, z, color: LOOK.light },
        ...{
          sizeM: LOOK.haloM,
          strength: lit ? (0.3 + 0.7 * night) * (0.5 + flame.scale.y * 2) : 0,
        },
      })),
    );
    this.line.opacity = LINE.day + (LINE.night - LINE.day) * night;
    for (const { group, mesh } of this.lines)
      mesh.visible = this.posts.every((post) => post.group !== group || post.lit);
    this.showPlate(self, keyText);
  }

  collectPlates(out: NameplateRef[]): void {
    if (this.plate.label.visible) out.push(this.plate.ref);
  }

  leave(): void {
    this.clear();
    this.hovered = null;
    this.plate.hide();
  }

  dispose(): void {
    this.leave();
    this.plate.remove();
    this.halos.dispose();
    this.look.material.dispose();
    this.flames.dispose();
    this.line.dispose();
    for (const geometry of Object.values(this.geometries ?? {})) geometry.dispose();
    this.group.removeFromParent();
  }

  // --- parts -------------------------------------------------------------------------------------

  private clear(): void {
    for (const { darken, root } of this.posts) {
      darken?.();
      root.removeFromParent();
    }
    for (const { mesh } of this.lines) mesh.removeFromParent();
    this.posts = [];
    this.lines.length = 0;
    this.halos.set([]);
  }

  private light(post: Post, lit: boolean): void {
    if (lit === post.lit || !this.geometries) return;
    post.lit = lit;
    post.body.geometry = this.geometries[lit ? 'lit' : 'dark'];
    post.darken?.();
    const y = post.y + TIDE_LAMP_GLASS_M;
    post.darken = lit
      ? registerNightLight(post.x + TIDE_LAMP_GLASS_X, y, post.z, new Color(LOOK.light), LIGHT)
      : null;
  }

  private place(heightAt: LayerFrame['heightAt']): void {
    this.placed = true;
    for (const post of this.posts) {
      post.y = heightAt(post.x, post.z);
      post.root.position.y = post.y;
      // The light stands on the ground, so it is put up again.
      if (post.lit) {
        this.light(post, false);
        this.light(post, true);
      }
    }
    for (const { group, mesh } of this.lines) {
      const [a, b] = this.posts.filter((post) => post.group === group);
      if (!a || !b) continue;
      const [dx, dy, dz] = [b.x - a.x, b.y - a.y, b.z - a.z];
      const flat = Math.hypot(dx, dz);
      mesh.position.set(
        (a.x + b.x) / 2 + TIDE_LAMP_GLASS_X,
        (a.y + b.y) / 2 + TIDE_LAMP_GLASS_M,
        (a.z + b.z) / 2,
      );
      mesh.rotation.set(0, Math.atan2(-dz, dx), Math.atan2(dy, flat), 'YXZ');
      mesh.scale.set(Math.hypot(flat, dy), LINE.wide, 1);
    }
  }

  private *candidates(): Iterable<PickCandidate> {
    const height = LOOK.height / 2;
    for (const { index, x, y, z } of this.posts)
      for (const part of [0, 1])
        yield {
          ...{ id: PICK_IDS.lamp.id(index), x, y: y + part * height, z },
          ...{ radius: PICK_RADIUS_M, height },
        };
  }

  private showPlate(self: LayerFrame['self'], keyText: LayerFrame['keyText']): void {
    if (this.platesHidden || this.options.busy()) return this.plate.hide();
    const hand = this.options.atHand();
    const under = this.posts.find(({ index }) => PICK_IDS.lamp.id(index) === this.hovered);
    const metres = ({ x, z }: Post) => (self ? Math.hypot(x - self.x, z - self.z) : Infinity);
    const near = this.posts
      .filter((post) => post.index === hand || metres(post) <= LAMP_LABEL_M)
      .sort((a, b) => Number(b.index === hand) - Number(a.index === hand) || metres(a) - metres(b));
    const best = under ?? near[0];
    if (!best) return this.plate.hide();
    const { group, index, lit, x, y, z } = best;
    const at = { index, x, y: y + LOOK.height + 0.3, z };
    // One that burns needs nothing now: only its name.
    const text = lit && hand !== index ? this.options.nameOf(group) : this.options.label;
    this.plate.show(at, hand === index ? keyText() : null, best === under, text);
  }
}
