/**
 * The camera of the lobby: a long lens (faces keep their form) that shows the whole figure or glides to its face. The canvas is the
 * whole page, the picture is composed for the free place between the panels. It wanders a little by itself: a still camera makes a
 * photograph of somebody who breathes.
 */
import type { PerspectiveCamera } from 'three';
import { glide, SHOT_GLIDE_S, type PreviewShot } from './shots';

/** Vertical angle of the lens (degrees). */
export const STAGE_FOV_DEG = 20;

interface Shot {
  /** Height the camera aims at (m; of the face: over the head) and the height and width it keeps in view. */
  readonly aimY: number;
  readonly frameM: number;
  readonly widthM: number;
  /** How far it looks down (rad), how far it wanders round the figure (rad) and how long that takes (s). */
  readonly down: number;
  readonly wander: number;
  readonly periodS: number;
}

export const STAGE_SHOTS: Readonly<Record<PreviewShot, Shot>> = {
  whole: { aimY: 0.87, frameM: 2.5, widthM: 1.65, down: 0.1, wander: 0.06, periodS: 13 },
  face: { aimY: -0.055, frameM: 0.8, widthM: 0.64, down: 0.015, wander: 0.15, periodS: 15 },
};
/** Eyes over the joint of the head (m). */
const EYES_M = 0.09;

/** Place and size (px) in the canvas. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export class StageCamera {
  private canvas = { width: 1, height: 1 };
  private box: Box = { x: 0, y: 0, width: 1, height: 1 };
  /** 0 = the whole figure, 1 = the face, on the way linear in time. */
  private way = 0;
  private shot: PreviewShot = 'whole';
  private wanderS = 0;
  private around = 0;
  private headY = 1.6;

  constructor(private readonly camera: PerspectiveCamera) {
    camera.fov = STAGE_FOV_DEG;
  }

  /** How near it is: 0 the whole figure, 1 the face. */
  get share(): number {
    return glide(this.way);
  }

  get still(): boolean {
    return this.way === (this.shot === 'face' ? 1 : 0);
  }

  look(shot: PreviewShot, now: boolean): void {
    if (shot !== this.shot) this.wanderS = 0;
    this.shot = shot;
    if (now) this.way = shot === 'face' ? 1 : 0;
  }

  /** Height of the joint of the head (m): bodies differ. */
  setHead(y: number): void {
    this.headY = y + EYES_M;
  }

  resize(width: number, height: number, box: Box): void {
    this.canvas = { width, height };
    this.box = { ...box, width: Math.max(box.width, 1), height: Math.max(box.height, 1) };
  }

  /** `dtS` null = a picture outside of the loop: everything is where it belongs at once. */
  step(dtS: number | null): void {
    const goal = this.shot === 'face' ? 1 : 0;
    if (dtS === null) {
      this.way = goal;
      this.around = 0;
    } else {
      const step = dtS / SHOT_GLIDE_S;
      this.way = Math.min(Math.max(this.way + (goal ? step : -step), 0), 1);
      this.wanderS += dtS;
      const { wander, periodS } = STAGE_SHOTS[this.shot];
      const wanted = wander * Math.sin((this.wanderS / periodS) * 2 * Math.PI);
      this.around += (wanted - this.around) * (1 - Math.exp(-2.5 * dtS));
    }
    this.place();
  }

  private place(): void {
    const { camera, box, share, around } = this;
    const { face, whole } = STAGE_SHOTS;
    const mix = (from: number, to: number) => from + (to - from) * share;
    const aspect = box.width / box.height;
    const half = Math.tan((STAGE_FOV_DEG * Math.PI) / 360);
    const away = ({ frameM, widthM }: Shot) => Math.max(frameM, widthM / aspect) / 2 / half;
    // Even steps of size, not of metres: otherwise the last metre rushes.
    const distance = Math.exp(mix(Math.log(away(whole)), Math.log(away(face))));
    const down = mix(whole.down, face.down);
    // On a tall narrow stage the width decides and the figure gets smaller: its feet stay at the same height, on the painted stone.
    const more = Math.max(1, whole.widthM / aspect / whole.frameM);
    const aimY = mix(whole.aimY * more, this.headY + face.aimY);
    camera.aspect = aspect;
    camera.setViewOffset(
      box.width,
      box.height,
      -box.x,
      -box.y,
      this.canvas.width,
      this.canvas.height,
    );
    camera.position.set(
      distance * Math.cos(down) * Math.sin(around),
      aimY + distance * Math.sin(down),
      distance * Math.cos(down) * Math.cos(around),
    );
    camera.lookAt(0, aimY, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
}
