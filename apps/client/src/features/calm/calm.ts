/**
 * When nothing goes on (docs/modules/client-shell.md „Klid“). Pure: the feature tells what happens, `quiet` says whether so long has passed since
 * the last of it. Whatever may be a fight counts for as long as it lasts, everything else for the moment it happened.
 */
import type { MobSnapshot, PlayerSnapshot } from '../../net';

/** Where the camera was, and which way it looked. */
export type CameraPlace = readonly number[];
/** Less than this (m, or a share of a turn) is no movement: the camera comes to rest without ever quite arriving. */
const CAMERA_STILL = 0.002;

export class Calm {
  private stirredAtMs = Number.NEGATIVE_INFINITY;
  private foughtAtMs = Number.NEGATIVE_INFINITY;
  /** Creatures with somebody to attack, and whoever casts. */
  private readonly fighting = new Set<number>();
  /** Fingers and buttons that are down, keys that are held. */
  private readonly held = new Set<string>();
  private walking = false;
  private camera: CameraPlace = [];

  /** Something happened. */
  stir(nowMs: number): void {
    this.stirredAtMs = nowMs;
  }

  /** A blow, a mark, a cast: something of a fight. */
  strike(nowMs: number): void {
    this.foughtAtMs = nowMs;
    this.stir(nowMs);
  }

  press(what: string, nowMs: number): void {
    this.held.add(what);
    this.stir(nowMs);
  }

  release(what: string, nowMs: number): void {
    this.held.delete(what);
    this.stir(nowMs);
  }

  /** The page lost the keyboard: nobody hears of their release any more. */
  releaseAll(): void {
    this.held.clear();
  }

  /** True = this one fights. */
  body(body: PlayerSnapshot | MobSnapshot): boolean {
    // The target of a player is only what he selected.
    const attacks = 'templateId' in body && body.targetId !== 0;
    const fights = !body.dead && (attacks || body.casting !== '');
    if (fights) this.fighting.add(body.id);
    else this.fighting.delete(body.id);
    return fights;
  }

  bodyGone(id: number): void {
    this.fighting.delete(id);
  }

  self({ moving }: Pick<PlayerSnapshot, 'moving'>, nowMs: number): void {
    if (moving || this.walking) this.stir(nowMs);
    this.walking = moving;
  }

  cameraAt(place: CameraPlace, nowMs: number): void {
    const still = place.every(
      (value, i) => Math.abs(value - (this.camera[i] ?? Number.NaN)) < CAMERA_STILL,
    );
    // Compared with where it last moved to, so a slow drift adds up.
    if (still) return;
    this.camera = place;
    this.stir(nowMs);
  }

  /** Nobody in sight fights and the last blow is so long ago. */
  peaceful(nowMs: number, afterMs: number): boolean {
    if (this.fighting.size > 0) this.strike(nowMs);
    return nowMs - this.foughtAtMs >= afterMs;
  }

  quiet(nowMs: number, afterMs: number): boolean {
    if (this.walking || this.held.size > 0) this.stir(nowMs);
    return this.peaceful(nowMs, afterMs) && nowMs - this.stirredAtMs >= afterMs;
  }

  /** Another room: whoever is there is told again. */
  forget(nowMs: number): void {
    this.fighting.clear();
    this.walking = false;
    this.stir(nowMs);
  }
}
