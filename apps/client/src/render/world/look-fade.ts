/**
 * M4.15 (docs/milestones/M4.15.md §5.3): a prop look whose files arrive while the player already
 * looks at its place fades in instead of popping up. The look keeps its own materials (their shader
 * patches: wind, night glow), only `opacity` and `transparent` change for the fade. A material that
 * another drawn look shares is left alone, so nothing that stands there already blinks.
 */
import { Mesh, type Material, type Object3D } from 'three';
import { MODEL_FADE_IN_S } from '../entity-fx';

interface FadingMaterial {
  readonly material: Material;
  readonly opacity: number;
}

interface Fade {
  readonly materials: readonly FadingMaterial[];
  startMs: number | null;
}

function materialsOf(root: Object3D): Set<Material> {
  const out = new Set<Material>();
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const own = (node as Mesh).material;
    for (const material of Array.isArray(own) ? own : [own]) out.add(material);
  });
  return out;
}

export class LookFade {
  private fades: Fade[] = [];

  get active(): boolean {
    return this.fades.length > 0;
  }

  /** Fades `root` in from the next `update` on; materials also used under `others` stay as they are. */
  start(root: Object3D, others: readonly Object3D[]): void {
    const shared = new Set(others.flatMap((other) => [...materialsOf(other)]));
    const materials: FadingMaterial[] = [];
    for (const material of materialsOf(root)) {
      if (shared.has(material) || material.transparent) continue;
      materials.push({ material, opacity: material.opacity });
      material.transparent = true;
      material.opacity = 0;
      material.needsUpdate = true;
    }
    if (materials.length > 0) this.fades.push({ materials, startMs: null });
  }

  update(nowMs: number): void {
    if (this.fades.length === 0) return;
    this.fades = this.fades.filter((fade) => {
      fade.startMs ??= nowMs;
      const share = Math.max(0, (nowMs - fade.startMs) / 1000 / MODEL_FADE_IN_S);
      for (const { material, opacity } of fade.materials) {
        material.opacity = share >= 1 ? opacity : opacity * share;
        if (share < 1) continue;
        material.transparent = false;
        material.needsUpdate = true;
      }
      return share < 1;
    });
  }
}
