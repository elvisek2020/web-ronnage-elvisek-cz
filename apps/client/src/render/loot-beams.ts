/**
 * M4.10 (docs/milestones/M4.10.md §8.2, ADR 0035): the markers that make ground drops stand out –
 * a rarity-coloured light beam (quality `medium`/`high`) and a glowing ring on the ground (every
 * quality). Cheap by construction: two shared geometries for the whole page and one material per
 * rarity × tone (`normal`, `dim` = another player's protected drop, `expiring` = the drop's last
 * seconds), so a drop adds at most two meshes and never a material or a texture. The `expiring`
 * materials blink together (one opacity per rarity, updated once a frame); the per-drop fade is a
 * scale of the beam and the ring (no per-drop material). The rules (tone, beam size, fade, blink)
 * are pure functions tested in node.
 */
import {
  AdditiveBlending,
  Color,
  CylinderGeometry,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  Vector3,
} from 'three';
import type { RenderQuality } from './render-quality';
import { softRing } from './soft-ring';

/** What the drop markers take from the graphics preset. */
export interface LootMarkerQuality {
  /** Light beam above every drop (false on `low`). */
  beams: boolean;
  /** Bob and slow turn of the drop figure (false on `low`: static). */
  motion: boolean;
}

export function lootMarkerQuality(
  quality: Pick<RenderQuality, 'lootBeams' | 'lootMotion'>,
): LootMarkerQuality {
  return { beams: quality.lootBeams, motion: quality.lootMotion };
}

/** How a drop's marker is drawn. `expiring` wins over `dim` (the drop vanishes for everybody). */
export type MarkerTone = 'normal' | 'dim' | 'expiring';

/** All tones (tests and warm-up). */
export const MARKER_TONES: readonly MarkerTone[] = ['normal', 'dim', 'expiring'];

export function markerTone(state: { mine: boolean; expiring: boolean }): MarkerTone {
  if (state.expiring) return 'expiring';
  return state.mine ? 'normal' : 'dim';
}

/** Beam height (m) and base opacity per rarity: common short and faint, epic tall and bright. */
export const BEAM_STYLES: Readonly<Record<string, { heightM: number; opacity: number }>> = {
  common: { heightM: 1.1, opacity: 0.16 },
  uncommon: { heightM: 1.7, opacity: 0.22 },
  rare: { heightM: 2.5, opacity: 0.3 },
  epic: { heightM: 3.4, opacity: 0.38 },
};

/** Ring opacity per rarity (a little stronger than the beam: it sits on bright ground). */
const RING_OPACITY: Readonly<Record<string, number>> = {
  common: 0.32,
  uncommon: 0.42,
  rare: 0.52,
  epic: 0.62,
};

/** Opacity multiplier of a dimmed marker (another player's protected drop). */
export const DIM_FACTOR = 0.35;
/** Blink frequency of an expiring drop (Hz) and the lowest point of the blink (share of full). */
export const BLINK_HZ = 2;
export const BLINK_LOW = 0.35;
/** An expiring drop fades down to this share by the end of the warning. */
export const EXPIRY_FADE_TO = 0.3;

export function beamStyleOf(rarity: string): { heightM: number; opacity: number } {
  return BEAM_STYLES[rarity] ?? BEAM_STYLES.common ?? { heightM: 1.1, opacity: 0.16 };
}

/** The smooth 0..1 blink of the expiring tone at a frame time (s); 1 at t = 0. */
export function blinkFactor(timeS: number): number {
  const wave = 0.5 + 0.5 * Math.cos(timeS * Math.PI * 2 * BLINK_HZ);
  return BLINK_LOW + (1 - BLINK_LOW) * wave;
}

/**
 * Fade of an expiring drop `elapsedS` seconds after its `expiring` flag arrived: 1 → `EXPIRY_FADE_TO`
 * linearly over the warning time (`ItemCatalog.loot.expiryWarningS`), then held. Not expiring = 1.
 */
export function expiryFade(elapsedS: number | null, warningS: number): number {
  if (elapsedS === null) return 1;
  if (!(warningS > 0)) return EXPIRY_FADE_TO;
  const share = Math.min(Math.max(elapsedS / warningS, 0), 1);
  return 1 - (1 - EXPIRY_FADE_TO) * share;
}

/** Opacity of an expiring drop's label: the fade times the blink. */
export function expiryLabelOpacity(elapsedS: number, warningS: number, timeS: number): number {
  return expiryFade(elapsedS, warningS) * blinkFactor(timeS);
}

// Shared geometries (page lifetime). The beam is a unit-tall open cone standing on y = 0 (scaled to
// the rarity height); the ring lies flat just above the ground.
const BEAM_GEOMETRY = new CylinderGeometry(0.1, 0.22, 1, 12, 1, true).translate(0, 0.5, 0);
const RING_OUTER_M = 0.5;
const RING = { inner: 0.2, outer: RING_OUTER_M, line: 0.4 } as const;
const RING_GEOMETRY = new RingGeometry(RING.inner, RING_OUTER_M, 40).rotateX(-Math.PI / 2);
/** Ring height above the terrain (m): avoids z-fighting with the ground. */
const RING_Y = 0.03;

const UP = new Vector3(0, 1, 0);
const groundNormal = new Vector3();

/**
 * M6.2: lays a drop's ring onto the terrain at (x, z). A level ring would sink its uphill part into
 * a slope. The slope is measured across the ring itself. The beam stays upright.
 */
export function layRingOnGround(
  ring: Mesh,
  x: number,
  z: number,
  heightAt: (x: number, z: number) => number,
): void {
  const r = RING_OUTER_M;
  groundNormal
    .set(heightAt(x - r, z) - heightAt(x + r, z), 2 * r, heightAt(x, z - r) - heightAt(x, z + r))
    .normalize();
  ring.quaternion.setFromUnitVectors(UP, groundNormal);
}

/** Light instead of a coloured cone: bright in the middle, soft at its sides, gone at the top. */
function softBeam(material: MeshBasicMaterial): void {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vBeamAt;\nvarying vec3 vBeamSide;',
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vBeamAt = vec3( mvPosition.xyz );
        vBeamSide = vec3( normalMatrix * normalize( vec3( position.x, 0.0, position.z ) ) );
        vBeamHigh = position.y;`,
      )
      .replace('varying vec3 vBeamSide;', 'varying vec3 vBeamSide;\nvarying float vBeamHigh;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vBeamAt;\nvarying vec3 vBeamSide;\nvarying float vBeamHigh;',
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float beamFacing = abs( dot( normalize( vBeamSide ), normalize( vBeamAt ) ) );
        diffuseColor.a *= pow( beamFacing, 2.6 ) * pow( 1.0 - vBeamHigh, 1.5 ) * ( 1.0 + 2.2 * exp( - vBeamHigh * 9.0 ) ) * 1.5;`,
      );
  };
  material.customProgramCacheKey = () => 'loot-beam';
}

type MarkerKind = 'beam' | 'ring';

/** The per-rarity material cache and the mesh factory of the drop markers. */
export class LootMarkers {
  private readonly materials = new Map<string, MeshBasicMaterial>();
  private readonly colorOf: (rarity: string) => string;

  constructor(colorOf: (rarity: string) => string) {
    this.colorOf = colorOf;
  }

  /** Number of cached materials (tests: never grows per drop). */
  get materialCount(): number {
    return this.materials.size;
  }

  /** A new beam mesh for a drop (shared geometry and material). */
  beam(rarity: string, tone: MarkerTone): Mesh {
    const mesh = new Mesh(BEAM_GEOMETRY, this.material('beam', rarity, tone));
    mesh.scale.y = beamStyleOf(rarity).heightM;
    mesh.renderOrder = 2;
    mesh.name = 'loot-beam';
    return mesh;
  }

  /** A new ground ring mesh for a drop. */
  ring(rarity: string, tone: MarkerTone): Mesh {
    const mesh = new Mesh(RING_GEOMETRY, this.material('ring', rarity, tone));
    mesh.position.y = RING_Y;
    mesh.renderOrder = 1;
    mesh.name = 'loot-ring';
    return mesh;
  }

  /** Switches a marker mesh to another tone (material swap, nothing allocated after warm-up). */
  retone(mesh: Mesh, kind: MarkerKind, rarity: string, tone: MarkerTone): void {
    const material = this.material(kind, rarity, tone);
    if (mesh.material !== material) mesh.material = material;
  }

  /** Once a frame: the shared blink of every expiring material. */
  update(timeS: number): void {
    const blink = blinkFactor(timeS);
    for (const [key, material] of this.materials) {
      if (!key.endsWith(':expiring')) continue;
      const base = material.userData.baseOpacity as number;
      material.opacity = base * blink;
    }
  }

  dispose(): void {
    for (const material of this.materials.values()) material.dispose();
    this.materials.clear();
  }

  private material(kind: MarkerKind, rarity: string, tone: MarkerTone): MeshBasicMaterial {
    const key = `${kind}:${rarity}:${tone}`;
    let material = this.materials.get(key);
    if (!material) {
      const full = kind === 'beam' ? beamStyleOf(rarity).opacity : (RING_OPACITY[rarity] ?? 0.32);
      const base = tone === 'dim' ? full * DIM_FACTOR : full;
      material = new MeshBasicMaterial({
        color: new Color(this.colorOf(rarity)),
        transparent: true,
        opacity: base,
        blending: AdditiveBlending,
        depthWrite: false,
        side: DoubleSide,
        // M6.2: small bumps of the terrain must not cut the ring (like the selection ring).
        ...(kind === 'ring'
          ? { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }
          : {}),
      });
      if (kind === 'ring') softRing(material, RING);
      else softBeam(material);
      material.userData.baseOpacity = base;
      this.materials.set(key, material);
    }
    return material;
  }
}
