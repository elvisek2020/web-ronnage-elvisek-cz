/**
 * The 3D view: zone terrain and props (or the placeholder scenery), player figures, the move
 * marker and a camera that follows the own character. Fed by the app from server messages and
 * state callbacks; holds no game rules. The own character follows the server paths at once
 * (`SelfMotion`, no straight-line prediction, ADR 0012), everybody else ~120 ms in the past
 * (interpolation buffers).
 */
import type { ZoneScene } from '@ronnage/content-schema';
import { Raycaster, Vector2, Vector3, type Camera } from 'three';
import type { Translate } from '../i18n/translator';
import type { MobSnapshot, PlayerSnapshot } from '../net';
import { FALLBACK_CLASS_COLOR, safeColor } from '../util/color';
import { nextTabTarget, pickEntity } from '../util/targeting';
import { CameraRig } from './camera-rig';
import type { FloatingKind } from './combat-fx';
import { FloatingTexts } from './floating-text';
import { LevelUpEffects } from './level-up-fx';
import { MobFigures } from './mobs';
import { MoveMarker } from './move-marker';
import { PlayerFigures } from './players';
import { SelectionRing } from './selection';
import { DEFAULT_RENDER_QUALITY, type RenderQuality } from './render-quality';
import { sameRenderQuality, startRenderer, type RenderView } from './renderer';
import { SelfMotion } from './self-motion';
import { smoothingFactor } from './smoothing';
import { createWorldScene, type WorldScene, type ZoneLayout } from './world-scene';

/** How quickly the camera catches up with the own character (1/s). */
const CAMERA_FOLLOW_RATE = 6;

/** Source of the Q/E camera rotation direction (+1, -1 or 0), read every frame. */
export type YawInput = () => number;

export class WorldView {
  readonly rig = new CameraRig();
  private readonly world: WorldScene;
  private readonly players: PlayerFigures;
  private readonly mobs: MobFigures;
  private readonly floating: FloatingTexts;
  private readonly levelUps: LevelUpEffects;
  private readonly ring: SelectionRing;
  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private targetId: number | null = null;
  private readonly marker: MoveMarker;
  private readonly self = new SelfMotion();
  private readonly view: RenderView;
  private readonly selfPosition = new Vector3();
  /** Where the camera rests when there is no own figure (spawn point of the zone). */
  private readonly home = new Vector3();
  private readonly classColors = new Map<string, string>();
  private selfId: number | null = null;
  private yawInput: YawInput = () => 0;
  private pitchInput: YawInput = () => 0;

  /** Throws when WebGL is unavailable. `quality` (M4.4) is the initial graphics profile. */
  constructor(
    container: HTMLElement,
    t: Translate,
    private quality: RenderQuality = DEFAULT_RENDER_QUALITY,
  ) {
    this.world = createWorldScene((key) => t(key));
    this.world.setQuality(this.quality);
    this.players = new PlayerFigures(
      this.world.scene,
      (classId) => this.classColors.get(classId) ?? FALLBACK_CLASS_COLOR,
      t,
    );
    this.mobs = new MobFigures(this.world.scene, t);
    this.floating = new FloatingTexts(this.world.scene);
    this.levelUps = new LevelUpEffects(this.world.scene);
    this.ring = new SelectionRing(this.world.scene);
    this.marker = new MoveMarker(this.world.scene);
    this.view = startRenderer(
      container,
      this.world.scene,
      this.rig,
      (dtS) => this.frame(dtS),
      this.quality,
    );
  }

  get camera(): Camera {
    return this.view.camera;
  }

  /** Class tints from `GET /api/meta` (set before figures appear). */
  setClassColors(classes: ReadonlyArray<{ id: string; color: string }>): void {
    for (const { id, color } of classes) this.classColors.set(id, safeColor(color));
  }

  /** ↑/↓ tilt direction each frame (-1, +1 or 0), same shape as the yaw input. */
  setPitchInput(input: YawInput): void {
    this.pitchInput = input;
  }

  setYawInput(input: YawInput): void {
    this.yawInput = input;
  }

  /** Fallback walking speed of the own figure (`welcome.playerSpeedMps`). */
  setPlayerSpeed(mps: number): void {
    this.self.setSpeed(mps);
  }

  placeZone(zone: ZoneLayout): void {
    this.world.placeZone(zone);
    this.home.set(zone.spawnX, 0, zone.spawnZ);
    // Jump instead of gliding across the whole zone from the previous camera position.
    this.rig.target.copy(this.home);
  }

  /** The zone's map (terrain + props) or null for the flat placeholder. */
  setZoneScene(scene: ZoneScene | null): void {
    this.world.setZoneScene(scene);
  }

  upsertPlayer(player: PlayerSnapshot): void {
    this.players.upsert(player, performance.now());
    if (player.id === this.selfId) this.self.authoritative(player);
  }

  removePlayer(id: number): void {
    this.players.remove(id);
    if (id === this.selfId) this.forgetSelf();
  }

  upsertMob(mob: MobSnapshot): void {
    this.mobs.upsert(mob, performance.now());
  }

  removeMob(id: number): void {
    this.mobs.remove(id);
  }

  /** Latest snapshot of a visible mob. */
  mobSnapshot(id: number): MobSnapshot | null {
    return this.mobs.snapshot(id);
  }

  /** Latest snapshot of a visible player. */
  playerSnapshot(id: number): PlayerSnapshot | null {
    return this.players.snapshot(id);
  }

  /** The selected entity (ring under it, HP bar on a mob's nameplate). */
  setTarget(id: number | null): void {
    this.targetId = id;
    this.mobs.setSelected(id);
  }

  /**
   * Entity under a point in normalised device coordinates (-1..1), mobs and other players, or
   * null (then the click goes to the ground).
   */
  pick(ndcX: number, ndcY: number): number | null {
    this.raycaster.setFromCamera(this.ndc.set(ndcX, ndcY), this.view.camera);
    const { origin, direction } = this.raycaster.ray;
    return pickEntity(origin, direction, [
      ...this.mobs.pickCandidates(),
      ...this.players.pickCandidates(),
    ]);
  }

  /** Next Tab target among the alive visible mobs around the own character. */
  nextTabTarget(current: number | null): number | null {
    if (!this.players.selfPosition(this.selfPosition)) return null;
    return nextTabTarget(this.mobs.tabCandidates(), this.selfPosition, current);
  }

  /** One visible swing: lunge of the attacker, flash of the victim (unless it missed). */
  showSwing(src: number, dst: number, miss: boolean): void {
    const now = performance.now();
    if (!this.mobs.lunge(src, now)) this.players.lunge(src, now);
    if (miss) return;
    if (!this.mobs.flash(dst, now)) this.players.flash(dst, now);
  }

  /** Floats an already translated text above an entity (no-op when it is not visible). */
  showFloatingText(entityId: number, text: string, kind: FloatingKind): void {
    const at = this.mobs.position(entityId) ?? this.players.position(entityId);
    if (!at) return;
    this.floating.spawn(entityId, at.x, at.y + at.top + 0.3, at.z, text, kind, performance.now());
  }

  /** Level-up ring and particles at a visible player (no-op when it is not visible; M4). */
  showLevelUp(entityId: number): void {
    const at = this.players.position(entityId);
    if (at) this.levelUps.spawn(at.x, at.y, at.z, performance.now());
  }

  setSelf(id: number | null): void {
    // `self` is repeated after a reconnection: keep the motion state for the same entity.
    if (id === this.selfId) return;
    this.selfId = id;
    this.players.setSelf(id);
    this.forgetSelf();
    const snapshot = id === null ? null : this.players.snapshot(id);
    if (snapshot) this.self.authoritative(snapshot);
  }

  /**
   * A `move_to` with `seq` was sent: show the marker at once; the figure starts the new route only
   * when its server `path` arrives (it never guesses a straight line through obstacles).
   */
  moveIntent(x: number, z: number, seq: number): void {
    this.marker.show(x, z, this.world.heightAt(x, z));
    this.self.intend(seq);
  }

  /**
   * The server's path for `seq`; false (ignored) unless it answers the newest intent. A partial
   * path (long detour, ADR 0012) ends short of the target: the marker stays at the clicked point.
   */
  followPath(points: readonly number[], speed: number, seq: number, partial = false): boolean {
    if (!this.self.follow(points, speed, seq)) return false;
    if (partial) return true;
    // Show where the character really goes (the server may have snapped the target).
    const x = points.at(-2);
    const z = points.at(-1);
    if (x !== undefined && z !== undefined && this.marker.visible) {
      this.marker.moveTo(x, z, this.world.heightAt(x, z));
    }
    return true;
  }

  /** The server refused intent `seq`; false (ignored) unless it is the newest one. */
  rejectMove(seq: number): boolean {
    if (!this.self.reject(seq)) return false;
    this.marker.hide();
    return true;
  }

  /** An `attack` with `seq` was sent: follow its approach path when it comes (no prediction). */
  expectPath(seq: number): void {
    this.self.expect(seq);
    this.marker.hide();
  }

  /** A `stop` with `seq` was sent. */
  stopMove(seq: number): void {
    this.self.stop(seq);
    this.marker.hide();
  }

  /** Removes every figure (leaving the world or losing the room). */
  clearPlayers(): void {
    this.players.clear();
    this.mobs.clear();
    this.floating.clear();
    this.levelUps.clear();
    this.setTarget(null);
    this.selfId = null;
    this.forgetSelf();
  }

  /**
   * Graphics quality (M4.4 §4.3): renderer + scene (fog, sun shadow map). Applies at once except
   * antialias (next page load).
   */
  applyQuality(quality: RenderQuality): void {
    if (sameRenderQuality(this.quality, quality)) return;
    this.quality = quality;
    this.view.setQuality(quality);
    this.world.setQuality(quality);
  }

  /** Draw frames only while the world is visible (M4.4 §3.6): false pauses the render loop. */
  setRendering(enabled: boolean): void {
    this.view.setPaused(!enabled);
  }

  dispose(): void {
    this.view.dispose();
    this.players.clear();
    this.mobs.clear();
  }

  private forgetSelf(): void {
    this.self.clear();
    this.marker.hide();
  }

  private frame(dtS: number): void {
    this.rig.rotateByKeys(this.yawInput(), dtS);
    this.rig.tiltByKeys(this.pitchInput(), dtS);
    const selfPose = this.self.known ? this.self.update(dtS) : null;
    const now = performance.now();
    const heightAt = (x: number, z: number) => this.world.heightAt(x, z);
    this.players.update(dtS, now, selfPose, heightAt);
    const hasSelf = this.players.selfPosition(this.selfPosition);
    this.mobs.update(dtS, now, heightAt, hasSelf ? this.selfPosition : null);
    this.floating.update(now);
    this.levelUps.update(now);
    const target = this.targetId;
    const mobAt = target === null ? null : this.mobs.position(target);
    const at = mobAt ?? (target === null ? null : this.players.position(target));
    this.ring.place(at, mobAt ? 'mob' : 'player', dtS);
    // Arrived, stopped or gave up (no answer): the target marker has done its job.
    if (this.marker.visible && this.self.mode === 'idle' && !this.self.pending) this.marker.hide();
    this.marker.update(dtS);

    const focus = this.players.selfPosition(this.selfPosition) ? this.selfPosition : this.home;
    this.rig.target.lerp(focus, smoothingFactor(dtS, CAMERA_FOLLOW_RATE));
    this.world.focus(this.rig.target.x, this.rig.target.z);
  }
}
