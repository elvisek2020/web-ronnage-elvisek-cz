/**
 * One primitive of a procedural prop (shared by `props.ts` and the M6.2 stand-ins in
 * `region-props.ts`; own module so the two never import each other).
 */
import type { BufferGeometry } from 'three';

/** How a part glows (M6.2): always, at night (× night lights) or flickering (fire). */
export type GlowMode = 'always' | 'night' | 'flicker';

/** One primitive of a single prop in the prop's local space (scaled to its real size). */
export interface PropPart {
  geometry: BufferGeometry;
  color: number;
  /**
   * M6.2: the part glows (`emissive` colour): `always`, `night` (× the atmosphere's night lights:
   * windows) or `flicker` (fire). `syncPropAtmosphere` feeds the shared uniforms.
   */
  glow?: { color: number; mode: GlowMode };
}
