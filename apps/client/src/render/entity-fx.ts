/**
 * Applies the combat effects of one figure (players and mobs): attack lunge along the facing,
 * emissive hit flash, death fall (and fade for mob corpses). Timing comes from `combat-fx.ts`.
 *
 * M4.3: works with any material that has `emissive` (Lambert, Standard, Phong; others only fade)
 * and restores each material's own emissive colour, transparency and opacity. GLB figures pass
 * `motion: false`: their clips play the attack and the death, so only the flash and the corpse
 * fade remain here.
 */
import { Color, type Material, type Object3D } from 'three';
import { LUNGE_S, deathPose, flashLevel, lungeOffset } from './combat-fx';

/** M4.15: a model that arrives after its figure is on screen fades in over this time (s). */
export const MODEL_FADE_IN_S = 0.25;

/** Added to the body's own light at the moment of the blow. */
const FLASH_COLOR = new Color(0.26, 0.14, 0.06);

export interface EntityFxOptions {
  /** Fade out after falling (mob corpses). */
  readonly fade: boolean;
  /** Lunge forward on attack and roll over on death (procedural figures). Default true. */
  readonly motion?: boolean;
}

interface Original {
  emissive: Color | null;
  transparent: boolean;
  opacity: number;
  depthWrite: boolean;
}

function emissiveOf(material: Material): Color | null {
  const emissive = (material as { emissive?: unknown }).emissive;
  return emissive instanceof Color ? emissive : null;
}

export class EntityFx {
  private lungeAtMs = Number.NEGATIVE_INFINITY;
  private flashAtMs = Number.NEGATIVE_INFINITY;
  private deadAtMs: number | null = null;
  private flashing = false;
  private faded = false;
  /** M4.15: fading in; `fadeInAtMs` is the time of the first frame of the fade. */
  private fadingIn = false;
  private fadeInAtMs: number | null = null;
  /** R2.2: goes out from then on, for `outS`. */
  private out: { readonly atMs: number; readonly lastsMs: number } | null = null;
  private readonly originals = new Map<Material, Original>();
  private readonly fade: boolean;
  private readonly motion: boolean;

  /**
   * `body` is the object that lunges and falls (its parent faces the heading). The second
   * argument is the fade flag (M3 signature) or the options.
   */
  constructor(
    private readonly body: Object3D,
    private readonly materials: readonly Material[],
    options: boolean | EntityFxOptions,
  ) {
    const resolved = typeof options === 'boolean' ? { fade: options } : options;
    this.fade = resolved.fade;
    this.motion = resolved.motion ?? true;
    for (const material of materials) {
      this.originals.set(material, {
        emissive: emissiveOf(material)?.clone() ?? null,
        transparent: material.transparent,
        opacity: material.opacity,
        depthWrite: material.depthWrite,
      });
    }
  }

  get dead(): boolean {
    return this.deadAtMs !== null;
  }

  /** When `dead` turned true (null while alive): carried over when a figure swaps its model. */
  get deadSinceMs(): number | null {
    return this.deadAtMs;
  }

  /** M4.15: true while a late model fades in. */
  get appearing(): boolean {
    return this.fadingIn;
  }

  /**
   * M4.15: the materials fade in from nothing over `MODEL_FADE_IN_S`, counted from the next
   * `apply` (they keep writing depth, so the inside of a body never shows through).
   */
  fadeIn(): void {
    this.fadingIn = true;
    this.fadeInAtMs = null;
    this.setOpacity(0, true);
  }

  /** R2.2: whoever runs off instead of falling goes out from `atMs` on, null = is there again. */
  vanish(atMs: number | null, lastsS = 0): void {
    this.out = atMs === null ? null : { atMs, lastsMs: Math.max(lastsS, 0.001) * 1000 };
    if (atMs === null) this.restoreOpacity();
  }

  lunge(nowMs: number): void {
    this.lungeAtMs = nowMs;
  }

  flash(nowMs: number): void {
    this.flashAtMs = nowMs;
  }

  /** Records the `dead` flag from the state (the fall starts when it turns true, or at `sinceMs`). */
  setDead(dead: boolean, nowMs: number, sinceMs?: number | null): void {
    if (dead && this.deadAtMs === null) this.deadAtMs = sinceMs ?? nowMs;
    else if (!dead && this.deadAtMs !== null) {
      this.deadAtMs = null;
      this.restoreOpacity();
    }
  }

  /** Updates the body's lunge offset, roll and the materials for the frame. */
  apply(nowMs: number): void {
    if (this.motion) {
      const lungeS = (nowMs - this.lungeAtMs) / 1000;
      this.body.position.z = lungeS < LUNGE_S ? lungeOffset(lungeS) : 0;
    }

    const flash = flashLevel((nowMs - this.flashAtMs) / 1000);
    if (flash > 0 || this.flashing) {
      this.flashing = flash > 0;
      for (const [material, original] of this.originals) {
        const emissive = emissiveOf(material);
        if (!emissive || !original.emissive) continue;
        emissive.copy(original.emissive);
        emissive.r += FLASH_COLOR.r * flash;
        emissive.g += FLASH_COLOR.g * flash;
        emissive.b += FLASH_COLOR.b * flash;
      }
    }

    if (this.fadingIn) {
      this.fadeInAtMs ??= nowMs;
      const share = (nowMs - this.fadeInAtMs) / 1000 / MODEL_FADE_IN_S;
      if (share >= 1) {
        this.fadingIn = false;
        this.restoreOpacity();
      } else this.setOpacity(Math.max(share, 0), true);
    }

    if (this.out && nowMs > this.out.atMs && !this.fadingIn)
      this.setOpacity(Math.max(1 - (nowMs - this.out.atMs) / this.out.lastsMs, 0), true);

    if (this.deadAtMs === null) {
      if (this.motion) this.body.rotation.z = 0;
      return;
    }
    const pose = deathPose((nowMs - this.deadAtMs) / 1000, this.fade);
    if (this.motion) this.body.rotation.z = pose.roll;
    if (pose.opacity < 1 && !this.fadingIn) this.setOpacity(pose.opacity);
  }

  private setOpacity(opacity: number, keepDepth = false): void {
    for (const [material, original] of this.originals) {
      if (!this.faded && !original.transparent) {
        material.transparent = true;
        if (!keepDepth) material.depthWrite = false;
        material.needsUpdate = true;
      }
      material.opacity = original.opacity * opacity;
    }
    this.faded = true;
  }

  private restoreOpacity(): void {
    if (!this.faded) return;
    for (const [material, original] of this.originals) {
      if (material.transparent !== original.transparent) {
        material.transparent = original.transparent;
        material.depthWrite = original.depthWrite;
        material.needsUpdate = true;
      }
      material.opacity = original.opacity;
    }
    this.faded = false;
  }
}
