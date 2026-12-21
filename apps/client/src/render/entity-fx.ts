/**
 * Applies the combat effects of one figure (players and mobs): attack lunge along the facing,
 * emissive hit flash, death fall (and fade for mob corpses). Timing comes from `combat-fx.ts`.
 */
import type { Group, MeshLambertMaterial } from 'three';
import { FLASH_S, LUNGE_S, deathPose, flashActive, lungeOffset } from './combat-fx';

const FLASH_LEVEL = 0.75;

export class EntityFx {
  private lungeAtMs = Number.NEGATIVE_INFINITY;
  private flashAtMs = Number.NEGATIVE_INFINITY;
  private deadAtMs: number | null = null;
  private flashing = false;
  private transparent = false;

  /**
   * `body` is the group that lunges and falls (its parent faces the heading); `fade` makes the
   * figure fade out after falling (mob corpses).
   */
  constructor(
    private readonly body: Group,
    private readonly materials: readonly MeshLambertMaterial[],
    private readonly fade: boolean,
  ) {}

  get dead(): boolean {
    return this.deadAtMs !== null;
  }

  lunge(nowMs: number): void {
    this.lungeAtMs = nowMs;
  }

  flash(nowMs: number): void {
    this.flashAtMs = nowMs;
  }

  /** Records the `dead` flag from the state (the fall starts when it turns true). */
  setDead(dead: boolean, nowMs: number): void {
    if (dead && this.deadAtMs === null) this.deadAtMs = nowMs;
    else if (!dead && this.deadAtMs !== null) {
      this.deadAtMs = null;
      this.setOpacity(1);
    }
  }

  /** Updates the body's lunge offset, roll and the materials for the frame. */
  apply(nowMs: number): void {
    const lungeS = (nowMs - this.lungeAtMs) / 1000;
    this.body.position.z = lungeS < LUNGE_S ? lungeOffset(lungeS) : 0;

    const flashS = (nowMs - this.flashAtMs) / 1000;
    const flashing = flashS < FLASH_S && flashActive(flashS);
    if (flashing !== this.flashing) {
      this.flashing = flashing;
      for (const material of this.materials) {
        material.emissive.setScalar(flashing ? FLASH_LEVEL : 0);
      }
    }

    if (this.deadAtMs === null) {
      this.body.rotation.z = 0;
      return;
    }
    const pose = deathPose((nowMs - this.deadAtMs) / 1000, this.fade);
    this.body.rotation.z = pose.roll;
    this.setOpacity(pose.opacity);
  }

  private setOpacity(opacity: number): void {
    const transparent = opacity < 1;
    for (const material of this.materials) {
      if (transparent !== this.transparent) {
        material.transparent = transparent;
        material.needsUpdate = true;
      }
      material.opacity = opacity;
    }
    this.transparent = transparent;
  }
}
