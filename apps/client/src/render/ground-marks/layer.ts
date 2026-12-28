/**
 * R2.1 (docs/milestones/R2.md §6): the marks on the ground in the 3D world. One mesh per mark that lies there now, on every
 * quality; none = no draw call. Which marks there are and how far they are filled is said by `fights/ground-marks.ts`, how they
 * look by `material.ts`. A mark that has struck or was broken stays for its last glow as the same mesh, without an edge. No pick
 * ids: a tap on a mark is a tap on the ground.
 *
 * R2.4: marks of the own private fight end at the edge of its arena, and over the one safe place of a ring stands a column (`column.ts`).
 * V1: a crust is a body of its own (`crusts.ts`), a flood one shore over the whole arena (`flood.ts`).
 */
import type { FxGround } from '@ronnage/content-schema';
import type { GroundMarkResult } from '@ronnage/protocol';
import { insideMark } from '@ronnage/shared';
import { Color, Group, Mesh, type BufferGeometry, type Scene } from 'three';
import {
  filledShare,
  isArmed,
  pulseShare,
  type GroundMark,
  type GroundMarksView,
} from '../../fights/ground-marks';
import { nightLightLevel } from '../atmosphere/night-lights';
import { createRuneTexture } from '../fx/runes';
import type { RenderQuality } from '../render-quality';
import type { LayerContext, LayerFrame, WorldLayer } from '../world-layer';
import { createSafeColumn, showColumn, type SafeColumn } from './column';
import { CrustFigures } from './crusts';
import { FloodFigures } from './flood';
import { createMarkMaterial, shapeVector } from './material';
import { markNet } from './net';
import { setRaised } from './raised';
import { drawOnceCovered } from '../warm-draw';

/** Over the terrain and its roads, under the effects of the actions (`render/fx`). */
const RENDER_ORDER = 3;
/** R3: a light of friends lies under every other mark: whatever hurts is read first. */
const LIGHT_ORDER = 2.5;
/** The breath of an armed trap takes away at most this share. */
const BREATH = 0.35;
/** The edge under the own feet never goes out between two beats. */
const BEAT_LEAST = 0.45;
/** V1: so much higher over the ground lies a mark while there are crusts (m): one that falls on a crust is seen whole. */
const OVER_CRUSTS_M = 0.16;
/** The last glow of a mark that left a crust (ms). */
const CRUSTED_MS = 160;
/** Stepping in and out of a mark shows within this time (ms). */
const DANGER_MS = 90;
/** Last glows at once. */
const MAX_PAST = 8;
/** No frame for this long (ms): the tab was hidden, what ended meanwhile is old news. */
const AWAY_MS = 1000;

type MarkMesh = Mesh<BufferGeometry, ReturnType<typeof createMarkMaterial>>;
interface Drawn {
  readonly mark: GroundMark;
  readonly mesh: MarkMesh;
  readonly bornMs: number;
  /** R2.4: cut to the arena of the own private fight. */
  readonly inArena: boolean;
  /** R2.4: over its safe place. */
  readonly column: SafeColumn | null;
  /** 0-1: the own character stands in it. */
  danger: number;
}
/** One that is over. */
interface Past {
  readonly mesh: MarkMesh;
  readonly bornMs: number;
  readonly fromMs: number;
  readonly lastsMs: number;
  /** 1 = it has struck, -1 = it was broken, 0 = its time was over: it only goes out. */
  readonly sign: 1 | -1 | 0;
  readonly column: SafeColumn | null;
  /** `uShown` when it ended. */
  readonly shown: number;
}

/** Degrees between two hues, 180 for a grey. */
function hueApart(a: Color, b: Color): number {
  const [one, two] = [a.getHSL({ h: 0, s: 0, l: 0 }), b.getHSL({ h: 0, s: 0, l: 0 })];
  if (one.s < 0.05 || two.s < 0.05) return 180;
  const turn = Math.abs(one.h - two.h);
  return Math.min(turn, 1 - turn) * 360;
}

export interface MarkArena {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

export interface GroundMarksOptions {
  /** Colour of the class of who laid it, undefined = unknown. */
  readonly classColor: (source: number) => string | undefined;
  /** The own character is dead: nothing calls it out of a mark. */
  readonly dead?: () => boolean;
  /** R2.4: the arena of the own private fight when `source` is its creature. */
  readonly arenaOf?: (source: number) => MarkArena | null;
  /** R3: colours of a skill that is a light for its own people (`ground.friends`), null = an ordinary mark. */
  readonly lightOf?: (skillId: string) => { readonly fill: string; readonly edge: string } | null;
  /** HN: this line comes out of a wall in its middle (`skill.nobody_halberds`), nobody sends it along. */
  readonly fromWall?: (skillId: string) => boolean;
  /** `prefers-reduced-motion`: the edge under the own feet does not beat. */
  readonly calm?: boolean;
}

export class GroundMarksLayer implements WorldLayer {
  readonly id = 'ground_marks';
  private readonly group = new Group();
  private readonly drawn = new Map<number, Drawn>();
  private past: Past[] = [];
  private ended: { readonly mark: GroundMark; readonly result: GroundMarkResult }[] = [];
  private readonly runes = createRuneTexture();
  /** Never seen: its program is made behind the loading screen, not in the first fight. */
  private readonly warm: MarkMesh;
  private readonly warmColumn: SafeColumn | null;
  private readonly crusts: CrustFigures;
  private readonly floods: FloodFigures;
  private readonly stop: () => void;
  private lastMs = 0;

  private readonly scene: Scene;
  private readonly raisedAt = (x: number, z: number) => this.crusts.raisedAt(x, z);

  constructor(
    { quality, scene }: Pick<LayerContext, 'scene'> & Partial<Pick<LayerContext, 'quality'>>,
    private readonly look: FxGround,
    private readonly marks: Pick<GroundMarksView, 'all' | 'ended'>,
    private readonly options: GroundMarksOptions,
  ) {
    this.scene = scene;
    const circle = { shape: { kind: 'circle', r: 1 } as const, x: 0, z: 0, heading: 0 };
    this.warm = new Mesh(
      markNet(circle, () => 0, 1).geometry,
      createMarkMaterial(look, this.runes),
    );
    this.warm.visible = false;
    this.warmColumn = createSafeColumn(look, 1);
    if (this.warmColumn) {
      Object.assign(this.warmColumn, { name: 'ground-marks-warm-up', visible: false });
      this.group.add(drawOnceCovered(this.warmColumn));
    }
    this.group.name = 'ground-marks';
    this.group.add(drawOnceCovered(this.warm));
    this.crusts = new CrustFigures(this.group, look, options.calm);
    this.floods = new FloodFigures(this.group, look, (id) => options.arenaOf?.(id) ?? null);
    scene.add(this.group);
    if (quality) this.applyQuality(quality());
    this.stop = marks.ended((mark, result) => {
      this.ended.push({ mark, result });
      if (this.ended.length > MAX_PAST) this.ended.shift();
    });
  }

  applyQuality({ models }: Pick<RenderQuality, 'models'>): void {
    this.floods.setPlain(!models);
  }

  update({ nowMs, heightAt, self }: Pick<LayerFrame, 'nowMs' | 'heightAt' | 'self'>): void {
    const everything = this.marks.all(nowMs);
    const dtMs = nowMs - this.lastMs;
    this.lastMs = nowMs;
    if (dtMs < AWAY_MS)
      for (const { mark, result } of this.ended) this.leaveBehind(mark, result, nowMs, everything);
    this.ended.length = 0;
    if (
      everything.length === 0 &&
      this.drawn.size === 0 &&
      this.past.length === 0 &&
      this.crusts.idle &&
      this.floods.idle
    )
      return;
    const light = 1 - (1 - this.look.night) * Math.min(1, nightLightLevel());
    const all = everything.filter((mark) => !isOwnFigure(mark));
    const crusts = everything.filter(({ kind }) => kind === 'crust');
    this.crusts.update(crusts, nowMs, Math.min(dtMs, AWAY_MS) / 1000, heightAt, light);
    setRaised(this.scene, crusts.length > 0 ? this.raisedAt : null);
    const floods = everything.filter(({ shape }) => shape.kind === 'flood');
    this.floods.update(floods, crusts, { nowMs, heightAt, self, light });
    for (const [id, one] of this.drawn) if (!all.includes(one.mark)) this.remove(id);
    for (const mark of all) {
      const one = this.placed(mark, nowMs, heightAt);
      const { uniforms } = one.mesh.material;
      uniforms.uFilled.value =
        mark.kind === 'warning'
          ? filledShare(mark, nowMs)
          : mark.kind === 'pulse'
            ? pulseShare(mark, nowMs)
            : 0;
      uniforms.uShown.value = this.shown(one, nowMs);
      uniforms.uLight.value = light;
      uniforms.uLift.value = this.look.lift_m + (crusts.length > 0 ? OVER_CRUSTS_M : 0);
      uniforms.uTime.value = (nowMs - one.bornMs) / 1000;
      if (one.column) showColumn(one.column, uniforms.uTime.value, uniforms.uShown.value, light);
      if (mark.kind === 'trap') uniforms.uTrap.value = this.trap(mark, nowMs);
      const stands =
        self !== null &&
        this.options.dead?.() !== true &&
        mark.kind === 'warning' &&
        mark.side === 'mob' &&
        insideMark(mark, self.x, self.z, 0);
      const step = dtMs / DANGER_MS;
      one.danger = stands ? Math.min(one.danger + step, 1) : Math.max(one.danger - step, 0);
      uniforms.uDanger.value = one.danger * this.beat(nowMs);
    }
    this.past = this.past.filter((one) => this.fades(one, nowMs, light));
  }

  leave(): void {
    for (const id of [...this.drawn.keys()]) this.remove(id);
    for (const { mesh, column } of this.past) dropMesh(mesh, column);
    this.past = [];
    this.ended.length = 0;
    this.crusts.leave();
    setRaised(this.scene, null);
    this.floods.leave();
  }

  dispose(): void {
    this.stop();
    this.leave();
    this.crusts.dispose();
    this.floods.dispose();
    dropMesh(this.warm, this.warmColumn);
    this.runes.dispose();
    this.group.removeFromParent();
  }

  /** Fading in and out, a trap that waits. */
  private shown({ mark, bornMs }: Drawn, nowMs: number): number {
    const { fade_s: fadeS, unarmed, pulse_s: pulseS } = this.look;
    const fadeMs = Math.max(fadeS * 1000, 1);
    const comes = Math.min((nowMs - bornMs) / fadeMs, 1);
    const goes = Math.min((mark.goneAtMs - nowMs) / fadeMs, 1);
    const share = Math.max(Math.min(comes, goes), 0);
    if (mark.armedAtMs === null) return share;
    if (!isArmed(mark, nowMs)) return share * unarmed;
    const turn = (((nowMs - mark.armedAtMs) / 1000) * Math.PI * 2) / pulseS;
    return share * (1 - BREATH * (0.5 - 0.5 * Math.cos(turn)));
  }

  /** How far a trap has been written, 2 = armed. */
  private trap({ heardAtMs, armedAtMs }: GroundMark, nowMs: number): number {
    if (armedAtMs === null || nowMs >= armedAtMs) return 2;
    return Math.max((nowMs - heardAtMs) / (armedAtMs - heardAtMs), 0.02);
  }

  private beat(nowMs: number): number {
    if (this.options.calm === true) return 1;
    const turn = (nowMs / 1000 / this.look.danger_s) * Math.PI * 2;
    return BEAT_LEAST + (1 - BEAT_LEAST) * (0.5 + 0.5 * Math.cos(turn));
  }

  /**
   * After a lost connection the marks are told before the fight they belong to, and a picture may come between the two: then it is laid once
   * more, or the last breath would have no light over its safe place.
   */
  private placed(mark: GroundMark, nowMs: number, heightAt: LayerFrame['heightAt']): Drawn {
    const one = this.drawn.get(mark.id);
    if (!one) return this.add(mark, nowMs, heightAt);
    if (one.inArena || !this.options.arenaOf?.(mark.source)) return one;
    this.remove(mark.id);
    return this.add(mark, one.bornMs, heightAt);
  }

  private add(mark: GroundMark, bornMs: number, heightAt: LayerFrame['heightAt']): Drawn {
    const { look } = this;
    const burns = mark.kind === 'patch';
    const arena = this.options.arenaOf?.(mark.source) ?? null;
    const shape = arena ? shapeInside(mark, arena) : mark.shape;
    // Where a warning leaves a place to stand, that place is shown; the only one of an arena as a whole.
    const inner =
      mark.kind === 'warning' && mark.side === 'mob' && shape.kind === 'ring' ? shape.inner : 0;
    const safe = arena ? inner : Math.min(look.safe_m, inner);
    const { geometry, y } = markNet({ ...mark, shape }, heightAt, look.net_m, safe);
    const material = createMarkMaterial(look, this.runes);
    const { uArena, uBurns, uEdge, uFill, uInward, uIsLight, uSafeM, uShape } = material.uniforms;
    const friendly = mark.side === 'player' ? (this.options.lightOf?.(mark.skillId) ?? null) : null;
    shapeVector(shape, uShape.value).w = Number(this.options.fromWall?.(mark.skillId) === true);
    if (arena) {
      const [dx, dz] = [arena.x - mark.x, arena.z - mark.z];
      const [sin, cos] = [Math.sin(mark.heading), Math.cos(mark.heading)];
      uArena.value.set(dx * cos - dz * sin, dx * sin + dz * cos, arena.radius);
    }
    uInward.value = Number(arena !== null && inner > 0);
    uSafeM.value = safe;
    uBurns.value = Number(burns);
    uIsLight.value = Number(friendly !== null);
    const colors =
      friendly ?? (burns ? look.patch : mark.side === 'mob' ? look.enemy : look.player);
    uFill.value.set(colors.fill);
    uEdge.value.set(colors.edge);
    const isColored = mark.side === 'player' && friendly === null;
    const own = isColored ? this.options.classColor(mark.source) : undefined;
    if (own !== undefined) {
      const color = new Color(own);
      // A warden is brick red: his marks would look like those of the enemies.
      if (hueApart(color, new Color(look.enemy.fill)) > look.apart_deg) {
        uFill.value.copy(color);
        uEdge.value.lerpColors(color, new Color(look.player.edge), 0.75);
      }
    }
    const mesh: MarkMesh = new Mesh(geometry, material);
    mesh.name = `ground-mark:${mark.id}`;
    mesh.position.set(mark.x, y, mark.z);
    mesh.renderOrder = friendly ? LIGHT_ORDER : RENDER_ORDER;
    this.group.add(mesh);
    const column = arena && inner > 0 ? createSafeColumn(look, inner) : null;
    if (column) mesh.add(column);
    const one = { mark, mesh, bornMs, inArena: arena !== null, column, danger: 0 };
    this.drawn.set(mark.id, one);
    return one;
  }

  /** It is over and how: its mesh stays for the last glow. One that nobody drew leaves nothing. */
  private leaveBehind(
    mark: GroundMark,
    result: GroundMarkResult,
    nowMs: number,
    all: readonly GroundMark[],
  ): void {
    if (mark.kind === 'crust') return this.crusts.end(mark, nowMs);
    if (mark.shape.kind === 'flood') return this.floods.end(mark, result, nowMs);
    const one = this.drawn.get(mark.id);
    if (one?.mark !== mark) return;
    this.drawn.delete(mark.id);
    const struck = result === 'landed';
    // V1: where a crust lies now nothing may look scorched: one flash, and it is there.
    const isCrusted =
      struck && all.some(({ kind, x, z }) => kind === 'crust' && x === mark.x && z === mark.z);
    const lastsMs = isCrusted
      ? CRUSTED_MS
      : (struck ? this.look.after_s : this.look.broken_s) * 1000;
    const { bornMs, column, mesh } = one;
    const { uShown } = mesh.material.uniforms;
    mesh.name = 'ground-mark-past';
    const sign = struck ? 1 : result === 'over' ? 0 : -1;
    this.past.push({ mesh, bornMs, column, fromMs: nowMs, lastsMs, sign, shown: uShown.value });
    if (sign !== 0) uShown.value = 1;
    if (this.past.length > MAX_PAST) {
      const [oldest] = this.past.splice(0, 1);
      dropMesh(oldest!.mesh, oldest!.column);
    }
  }

  /** False = nothing is left of it. */
  private fades(
    { mesh, bornMs, column, fromMs, lastsMs, sign, shown }: Past,
    nowMs: number,
    light: number,
  ): boolean {
    const share = (nowMs - fromMs) / Math.max(lastsMs, 1);
    if (share >= 1) {
      dropMesh(mesh, column);
      return false;
    }
    const { uPast, uLight, uShown } = mesh.material.uniforms;
    if (sign === 0) uShown.value = shown * (1 - share);
    // Never zero: that is one that still lies there.
    else uPast.value = sign * Math.max(share, 0.001);
    uLight.value = light;
    if (column) showColumn(column, (nowMs - bornMs) / 1000, shown * (1 - share), light);
    return true;
  }

  private remove(id: number): void {
    const one = this.drawn.get(id);
    if (!one) return;
    this.drawn.delete(id);
    dropMesh(one.mesh, one.column);
  }
}

/** V1: crusts and floods are drawn by figures of their own. */
const isOwnFigure = ({ kind, shape }: GroundMark): boolean =>
  kind === 'crust' || shape.kind === 'flood';

/** A ring over a whole arena reaches as far as the arena does: its front takes all of the warning. */
function shapeInside({ shape, x, z }: GroundMark, arena: MarkArena): GroundMark['shape'] {
  if (shape.kind !== 'ring') return shape;
  const reach = Math.hypot(arena.x - x, arena.z - z) + arena.radius;
  return { ...shape, r: Math.max(Math.min(shape.r, reach), shape.inner + 1) };
}

function dropMesh(mesh: MarkMesh, column: SafeColumn | null = null): void {
  column?.geometry.dispose();
  column?.material.dispose();
  mesh.removeFromParent();
  mesh.geometry.dispose();
  mesh.material.dispose();
}
