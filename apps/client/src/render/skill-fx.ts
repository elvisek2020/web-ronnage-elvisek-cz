/**
 * M7 (docs/milestones/M7.md §9.8): procedural skill effects per VFX family (content `vfx`:
 * physical, arcane, frost, nature, guard) – no downloaded assets:
 * - cast glow: a pulsing coloured ring around the figure while it casts (`casting` in the state);
 * - impact burst: an expanding ring and a few rising sparks at the hit entity (~0.6 s);
 * - root ring: a slowly turning ground ring under a rooted entity (own character, target).
 * Quality `low` (`minimal`) draws only the rings (no sparks). Primitive geometry; every effect owns
 * its materials and disposes them. The timing functions are pure and unit tested.
 */
import {
  AdditiveBlending,
  Group,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  RingGeometry,
  TorusGeometry,
  type Scene,
} from 'three';
import type { SkillVfx } from '@ronnage/content-schema';

/** Colour of each VFX family (RGB hex). */
export const VFX_COLORS: Readonly<Record<SkillVfx, number>> = {
  physical: 0xfff1d0,
  arcane: 0xb680ff,
  frost: 0x8fd8ff,
  nature: 0x7ee08a,
  guard: 0xffd257,
};

/** Colour of a family, the physical one for an unknown id. */
export function vfxColor(vfx: string): number {
  return Object.hasOwn(VFX_COLORS, vfx) ? VFX_COLORS[vfx as SkillVfx] : VFX_COLORS.physical;
}

/** Lifetime of an impact burst (s), ring growth and spark rise. */
export const IMPACT_S = 0.6;
export const IMPACT_RING_MAX_SCALE = 2.2;
export const IMPACT_RISE_M = 1.1;
export const IMPACT_SPARKS = 6;
/** Upper bounds of simultaneous effects (oldest bursts are dropped first). */
const MAX_IMPACTS = 16;
/** Cast glow pulse period (s) and opacity range. */
export const CAST_PULSE_S = 0.8;

export interface ImpactFxState {
  alive: boolean;
  ringScale: number;
  ringOpacity: number;
  /** Spark height above the burst centre (m). */
  rise: number;
  sparkOpacity: number;
}

/** State of an impact burst `elapsedS` after it started. */
export function impactFxState(elapsedS: number): ImpactFxState {
  if (!(elapsedS >= 0) || elapsedS >= IMPACT_S) {
    return { alive: false, ringScale: 0, ringOpacity: 0, rise: 0, sparkOpacity: 0 };
  }
  const t = elapsedS / IMPACT_S;
  const eased = 1 - (1 - t) * (1 - t);
  return {
    alive: true,
    ringScale: 0.6 + (IMPACT_RING_MAX_SCALE - 0.6) * eased,
    ringOpacity: 0.95 * (1 - t),
    rise: IMPACT_RISE_M * eased,
    sparkOpacity: t < 0.5 ? 1 : 1 - (t - 0.5) / 0.5,
  };
}

/** Opacity of a cast glow at `timeS` (0.35–0.85, sine pulse). */
export function castGlowOpacity(timeS: number): number {
  const phase = Number.isFinite(timeS) ? (timeS / CAST_PULSE_S) * Math.PI * 2 : 0;
  return 0.6 + 0.25 * Math.sin(phase);
}

/** Position of an entity (feet) and its figure height, or null when not visible. */
export type FxPositionOf = (
  entityId: number,
) => { x: number; y: number; z: number; top: number; radius: number } | null;

// Shared geometry (tiny, page lifetime).
const glowGeometry = new TorusGeometry(0.55, 0.05, 6, 32);
const burstGeometry = new RingGeometry(0.3, 0.42, 32);
const rootGeometry = new RingGeometry(0.55, 0.75, 6, 1);
const sparkGeometry = new OctahedronGeometry(0.07, 0);

function additive(color: number, opacity: number): MeshBasicMaterial {
  return new MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: AdditiveBlending,
  });
}

interface Attached {
  mesh: Mesh;
  material: MeshBasicMaterial;
  key: string;
}

interface Impact {
  root: Group;
  ring: Mesh;
  sparks: Mesh[];
  ringMaterial: MeshBasicMaterial;
  sparkMaterial: MeshBasicMaterial | null;
  entityId: number;
  bornMs: number;
}

export class SkillEffects {
  private readonly group = new Group();
  private readonly glows = new Map<number, Attached>();
  private readonly roots = new Map<number, Attached>();
  private readonly impacts: Impact[] = [];
  private minimal = false;

  constructor(scene: Scene) {
    this.group.name = 'skill-fx';
    scene.add(this.group);
  }

  /** Quality `low`: rings only, no sparks (applies to new bursts). */
  setMinimal(minimal: boolean): void {
    this.minimal = minimal;
  }

  /** Cast glow of an entity on (family) or off (null). */
  setCasting(entityId: number, vfx: string | null): void {
    const current = this.glows.get(entityId);
    if (vfx === null) {
      if (current) this.detach(this.glows, entityId);
      return;
    }
    if (current?.key === vfx) return;
    if (current) this.detach(this.glows, entityId);
    const material = additive(vfxColor(vfx), 0.6);
    const mesh = new Mesh(glowGeometry, material);
    mesh.rotation.x = Math.PI / 2;
    mesh.renderOrder = 3;
    this.group.add(mesh);
    this.glows.set(entityId, { mesh, material, key: vfx });
  }

  /** Root ring of an entity on or off. */
  setRooted(entityId: number, rooted: boolean): void {
    const current = this.roots.get(entityId);
    if (!rooted) {
      if (current) this.detach(this.roots, entityId);
      return;
    }
    if (current) return;
    const material = additive(VFX_COLORS.nature, 0.75);
    material.polygonOffset = true;
    material.polygonOffsetFactor = -4;
    material.polygonOffsetUnits = -4;
    const mesh = new Mesh(rootGeometry, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.renderOrder = 2;
    this.group.add(mesh);
    this.roots.set(entityId, { mesh, material, key: 'root' });
  }

  /** An impact burst at an entity (skill hit or heal). */
  impact(entityId: number, vfx: string, nowMs: number): void {
    const color = vfxColor(vfx);
    const root = new Group();
    const ringMaterial = additive(color, 0.95);
    const ring = new Mesh(burstGeometry, ringMaterial);
    root.add(ring);
    const sparks: Mesh[] = [];
    let sparkMaterial: MeshBasicMaterial | null = null;
    if (!this.minimal) {
      sparkMaterial = additive(color, 1);
      for (let i = 0; i < IMPACT_SPARKS; i += 1) {
        const spark = new Mesh(sparkGeometry, sparkMaterial);
        const angle = (i / IMPACT_SPARKS) * Math.PI * 2;
        spark.position.set(Math.cos(angle) * 0.4, 0, Math.sin(angle) * 0.4);
        spark.userData.phase = (i % 3) * 0.15;
        sparks.push(spark);
        root.add(spark);
      }
    }
    root.visible = false;
    this.group.add(root);
    this.impacts.push({ root, ring, sparks, ringMaterial, sparkMaterial, entityId, bornMs: nowMs });
    while (this.impacts.length > MAX_IMPACTS) this.dropImpact(0);
  }

  update(nowMs: number, positionOf: FxPositionOf): void {
    const timeS = nowMs / 1000;
    for (const [id, glow] of this.glows) {
      const at = positionOf(id);
      glow.mesh.visible = at !== null;
      if (!at) continue;
      glow.mesh.position.set(at.x, at.y + at.top * 0.55, at.z);
      glow.mesh.scale.setScalar(Math.max(at.radius * 2.2, 0.8));
      glow.mesh.rotation.z = timeS * 2;
      glow.material.opacity = castGlowOpacity(timeS);
    }
    for (const [id, ring] of this.roots) {
      const at = positionOf(id);
      ring.mesh.visible = at !== null;
      if (!at) continue;
      ring.mesh.position.set(at.x, at.y + 0.08, at.z);
      ring.mesh.rotation.z = timeS * 0.6;
    }
    for (let i = this.impacts.length - 1; i >= 0; i -= 1) {
      const impact = this.impacts[i] as Impact;
      const elapsedS = (nowMs - impact.bornMs) / 1000;
      const state = impactFxState(elapsedS);
      const at = positionOf(impact.entityId);
      if (!state.alive) {
        this.dropImpact(i);
        continue;
      }
      if (!at) {
        impact.root.visible = false;
        continue;
      }
      impact.root.visible = true;
      impact.root.position.set(at.x, at.y + at.top * 0.5, at.z);
      impact.ring.scale.setScalar(state.ringScale);
      // The ring faces the camera roughly: stand it up and turn it with time.
      impact.ring.rotation.set(Math.PI / 2.4, 0, elapsedS * 3);
      impact.ringMaterial.opacity = state.ringOpacity;
      if (impact.sparkMaterial) impact.sparkMaterial.opacity = state.sparkOpacity;
      for (const spark of impact.sparks) {
        const phase = (spark.userData.phase as number | undefined) ?? 0;
        spark.position.y = Math.max(0, state.rise - phase);
        spark.rotation.y = elapsedS * 6;
      }
    }
  }

  /** Removes every effect (leaving the world, new room). */
  clear(): void {
    for (const id of [...this.glows.keys()]) this.detach(this.glows, id);
    for (const id of [...this.roots.keys()]) this.detach(this.roots, id);
    while (this.impacts.length > 0) this.dropImpact(this.impacts.length - 1);
  }

  /** Drops the attached effects of an entity that left the view. */
  forget(entityId: number): void {
    this.detach(this.glows, entityId);
    this.detach(this.roots, entityId);
  }

  get count(): number {
    return this.glows.size + this.roots.size + this.impacts.length;
  }

  private detach(map: Map<number, Attached>, id: number): void {
    const entry = map.get(id);
    if (!entry) return;
    map.delete(id);
    entry.mesh.removeFromParent();
    entry.material.dispose();
  }

  private dropImpact(index: number): void {
    const [impact] = this.impacts.splice(index, 1);
    if (!impact) return;
    impact.root.removeFromParent();
    impact.ringMaterial.dispose();
    impact.sparkMaterial?.dispose();
  }
}
