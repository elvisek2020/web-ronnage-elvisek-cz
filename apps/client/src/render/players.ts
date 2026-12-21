/**
 * Procedural low-poly player figures with CSS nameplates. One figure per `state.players` entry
 * (only players in the area of interest are in the state), tinted with the class colour from
 * `/api/meta`; the own character gets a ground ring. Other players are drawn from an
 * interpolation buffer (~120 ms in the past); the own character's pose comes from `SelfMotion`.
 * Walking figures bob (phase advances with the distance walked) and turn smoothly.
 * Placeholder art only (primitives, no assets).
 */
import {
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  RingGeometry,
  type Scene,
  type Vector3,
} from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Translate } from '../i18n/translator';
import type { PlayerSnapshot } from '../net';
import type { PickCandidate } from '../util/targeting';
import { EntityFx } from './entity-fx';
import { InterpolationBuffer, type Pose } from './interpolation';
import { lerpAngle, smoothingFactor } from './smoothing';
import { bobOffset, bobPhaseStep } from './walk-bob';

const BODY_HEIGHT = 1.25;
const HEAD_Y = BODY_HEIGHT + 0.3;
const NAMEPLATE_Y = HEAD_Y + 0.55;
const SKIN = 0xe2c29f;
/** Picking volume of a player figure (m). */
const PICK_RADIUS = 0.5;
const PICK_HEIGHT = HEAD_Y + 0.3;

/** Height of ground decals (selection ring) above the sampled terrain height. */
const GROUND_DECAL_Y = 0.12;
/** How quickly the bob fades in/out when starting/stopping (1/s). */
const BOB_FADE_RATE = 10;
/** How quickly a figure turns towards its heading (1/s). */
const TURN_RATE = 14;

// Shared by every figure (never disposed: a handful of tiny buffers for the page lifetime).
const geometries = {
  body: new CylinderGeometry(0.3, 0.48, BODY_HEIGHT, 7),
  shoulders: new CylinderGeometry(0.42, 0.34, 0.22, 7),
  head: new IcosahedronGeometry(0.27, 0),
  nose: new ConeGeometry(0.09, 0.32, 5),
  ring: new RingGeometry(0.72, 0.92, 28),
};
const ringMaterial = new MeshBasicMaterial({
  color: 0xf4dc8a,
  transparent: true,
  opacity: 0.85,
  depthWrite: false,
  // Stays visible on bumpy ground (cosmetic heights vary within the ring's radius).
  polygonOffset: true,
  polygonOffsetFactor: -4,
  polygonOffsetUnits: -4,
});

interface Figure {
  root: Group;
  /** Everything that bobs (the ring and the nameplate stay steady). */
  body: Group;
  label: CSS2DObject;
  nameplate: HTMLElement;
  nameText: HTMLElement;
  levelText: HTMLElement;
  ring: Mesh;
  fx: EntityFx;
  /** Own copies of the class materials (hit flash must not light up every figure of the class). */
  materials: MeshLambertMaterial[];
  buffer: InterpolationBuffer;
  last: PlayerSnapshot;
  /** Displayed ground position and heading (before height and bob). */
  x: number;
  z: number;
  heading: number;
  y: number;
  bobPhase: number;
  bobAmount: number;
}

function shadowed(mesh: Mesh): Mesh {
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export class PlayerFigures {
  private readonly figures = new Map<number, Figure>();
  private readonly materials = new Map<
    string,
    { body: MeshLambertMaterial; trim: MeshLambertMaterial }
  >();
  private selfId: number | null = null;

  /** `colorOf` maps a class id to a `#rrggbb` colour; `t` formats the level on nameplates. */
  constructor(
    private readonly scene: Scene,
    private readonly colorOf: (classId: string) => string,
    private readonly t: Translate,
  ) {}

  get count(): number {
    return this.figures.size;
  }

  /** Latest server snapshot of a figure, if it is in view. */
  snapshot(id: number): PlayerSnapshot | null {
    return this.figures.get(id)?.last ?? null;
  }

  /** Adds a figure or records a new server state (stamped with the receipt time `nowMs`). */
  upsert(player: PlayerSnapshot, nowMs: number): void {
    let figure = this.figures.get(player.id);
    if (!figure) figure = this.add(player);
    const levelChanged = figure.last.level !== player.level;
    figure.last = { ...player };
    figure.buffer.push({
      tMs: nowMs,
      x: player.x,
      z: player.z,
      heading: player.heading,
      moving: player.moving,
    });
    if (figure.nameText.textContent !== player.name) figure.nameText.textContent = player.name;
    if (levelChanged) this.writeLevel(figure);
    figure.fx.setDead(player.dead, nowMs);
  }

  lunge(id: number, nowMs: number): boolean {
    const figure = this.figures.get(id);
    figure?.fx.lunge(nowMs);
    return figure !== undefined;
  }

  flash(id: number, nowMs: number): boolean {
    const figure = this.figures.get(id);
    figure?.fx.flash(nowMs);
    return figure !== undefined;
  }

  /** Drawn ground position of a figure (floating numbers, selection ring). */
  position(id: number): { x: number; y: number; z: number; top: number; radius: number } | null {
    const f = this.figures.get(id);
    if (!f) return null;
    return { x: f.x, y: f.y, z: f.z, top: PICK_HEIGHT, radius: 0.6 };
  }

  /** Every figure except the own one (it cannot be selected by clicking). */
  *pickCandidates(): Iterable<PickCandidate> {
    for (const [id, f] of this.figures) {
      if (id === this.selfId) continue;
      yield { id, x: f.x, y: f.y, z: f.z, radius: PICK_RADIUS, height: PICK_HEIGHT };
    }
  }

  remove(id: number): void {
    const figure = this.figures.get(id);
    if (!figure) return;
    // A CSS2DObject removes its element from the DOM only when it is removed itself (the event
    // does not propagate from the parent), so detach the label first.
    figure.label.removeFromParent();
    this.scene.remove(figure.root);
    for (const material of figure.materials) material.dispose();
    this.figures.delete(id);
  }

  setSelf(id: number | null): void {
    this.selfId = id;
    for (const [figureId, figure] of this.figures) this.markSelf(figure, figureId === id);
  }

  /** Writes the own figure's drawn position into `out`; false when it is not (yet) known. */
  selfPosition(out: Vector3): boolean {
    const figure = this.selfId === null ? undefined : this.figures.get(this.selfId);
    if (!figure) return false;
    out.set(figure.x, figure.root.position.y, figure.z);
    return true;
  }

  /**
   * Moves every figure for the frame: others from their interpolation buffers at `nowMs`, the own
   * one to `selfPose` (when known). `heightAt` gives the ground height under a figure.
   */
  update(
    dtS: number,
    nowMs: number,
    selfPose: Pose | null,
    heightAt: (x: number, z: number) => number,
  ): void {
    const fade = smoothingFactor(dtS, BOB_FADE_RATE);
    const turn = smoothingFactor(dtS, TURN_RATE);
    for (const [id, figure] of this.figures) {
      const pose = id === this.selfId && selfPose ? selfPose : figure.buffer.sample(nowMs);
      if (!pose) continue;
      const dx = pose.x - figure.x;
      const dz = pose.z - figure.z;
      const walked = Math.sqrt(dx * dx + dz * dz);
      figure.x = pose.x;
      figure.z = pose.z;
      // Large jumps (spawn, snap) do not count as walking.
      if (walked < 2) figure.bobPhase = (figure.bobPhase + bobPhaseStep(walked)) % (Math.PI * 2);
      figure.bobAmount += ((pose.moving ? 1 : 0) - figure.bobAmount) * fade;
      figure.heading = lerpAngle(figure.heading, pose.heading, turn);

      figure.y = heightAt(pose.x, pose.z);
      figure.root.position.set(pose.x, figure.y, pose.z);
      figure.root.rotation.y = figure.heading;
      figure.body.position.y = bobOffset(figure.bobPhase, figure.bobAmount);
      figure.fx.apply(nowMs);
    }
  }

  clear(): void {
    for (const id of [...this.figures.keys()]) this.remove(id);
    this.selfId = null;
  }

  private add(player: PlayerSnapshot): Figure {
    const shared = this.materialsFor(player.classId);
    const bodyMaterial = shared.body.clone();
    const trim = shared.trim.clone();
    const skinMaterial = new MeshLambertMaterial({ color: SKIN, flatShading: true });
    const materials = [bodyMaterial, trim, skinMaterial];
    const root = new Group();
    root.name = `player:${player.id}`;
    const body = new Group();

    const torso = shadowed(new Mesh(geometries.body, bodyMaterial));
    torso.position.y = BODY_HEIGHT / 2;
    const shoulders = shadowed(new Mesh(geometries.shoulders, trim));
    shoulders.position.y = BODY_HEIGHT - 0.05;
    const head = shadowed(new Mesh(geometries.head, skinMaterial));
    head.position.y = HEAD_Y;
    // Nose cone points along +Z: with rotation.y = heading it shows the facing (0 faces +Z).
    const nose = shadowed(new Mesh(geometries.nose, trim));
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, HEAD_Y, 0.3);
    body.add(torso, shoulders, head, nose);

    const ring = new Mesh(geometries.ring, ringMaterial);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = GROUND_DECAL_Y;
    ring.renderOrder = 1;

    const nameText = document.createElement('span');
    nameText.className = 'nameplate__name';
    nameText.textContent = player.name;
    const levelText = document.createElement('span');
    levelText.className = 'nameplate__level';
    const nameplate = document.createElement('div');
    nameplate.className = 'nameplate nameplate--player';
    nameplate.append(nameText, levelText);
    const label = new CSS2DObject(nameplate);
    label.position.y = NAMEPLATE_Y;
    label.center.set(0.5, 1);

    root.add(body, ring, label);
    root.position.set(player.x, 0, player.z);
    root.rotation.y = player.heading;
    this.scene.add(root);

    const figure: Figure = {
      root,
      body,
      label,
      nameplate,
      nameText,
      levelText,
      ring,
      fx: new EntityFx(body, materials, false),
      materials,
      buffer: new InterpolationBuffer(),
      last: { ...player },
      x: player.x,
      z: player.z,
      heading: player.heading,
      y: 0,
      bobPhase: 0,
      bobAmount: 0,
    };
    this.writeLevel(figure);
    this.markSelf(figure, player.id === this.selfId);
    this.figures.set(player.id, figure);
    return figure;
  }

  private writeLevel(figure: Figure): void {
    const level = figure.last.level;
    figure.levelText.hidden = !(level > 0);
    figure.levelText.textContent = level > 0 ? this.t('ui.combat.nameplate_level', { level }) : '';
  }

  private markSelf(figure: Figure, self: boolean): void {
    figure.ring.visible = self;
    figure.nameplate.classList.toggle('nameplate--self', self);
  }

  private materialsFor(classId: string) {
    let entry = this.materials.get(classId);
    if (!entry) {
      const color = new Color(this.colorOf(classId));
      entry = {
        body: new MeshLambertMaterial({ color, flatShading: true }),
        trim: new MeshLambertMaterial({
          color: color.clone().multiplyScalar(0.6),
          flatShading: true,
        }),
      };
      this.materials.set(classId, entry);
    }
    return entry;
  }
}
