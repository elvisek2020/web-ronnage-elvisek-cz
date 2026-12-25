/**
 * The rings on the ground (own character, target, drops, the goal of a walk) drawn as thin light instead of a flat hoop: the ring
 * geometry and its material stay, only what the hoop is filled with changes. No texture, no draw call more.
 */
import type { MeshBasicMaterial } from 'three';

export interface SoftRing {
  /** Radii of the geometry. */
  readonly inner: number;
  readonly outer: number;
  /** Radius of the thin line; the rest of the hoop is its glow. */
  readonly line: number;
  /** Notches that point to the middle (0 = none) and how long one turn of them takes (s, 0 = they stand). */
  readonly notches?: number;
}

const glsl = (value: number): string => value.toFixed(4);

/** Fills a ring geometry (flat in its own space) with a line, its glow and notches. */
export function softRing<T extends MeshBasicMaterial>(material: T, ring: SoftRing): T {
  const { inner, outer, line, notches = 0 } = ring;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRingAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRingAt = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRingAt;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        {
          float ringR = length( vRingAt );
          vec2 ringP = vec2( vRingAt.x, vRingAt.y + vRingAt.z );
          float ringD = abs( ringR - ${glsl(line)} );
          float ringEdge = smoothstep( ${glsl(inner)}, ${glsl(inner + (line - inner) * 0.6)}, ringR ) * ( 1.0 - smoothstep( ${glsl(outer - (outer - line) * 0.6)}, ${glsl(outer)}, ringR ) );
          float ringWide = max( fwidth( ringR ), ${glsl((outer - inner) * 0.07)} );
          float ringA = 1.0 - smoothstep( ringWide * 0.5, ringWide * 1.5, ringD ) + 0.22 * ringEdge;
          ${
            notches > 0
              ? /* glsl */ `
          float ringCell = 6.2831853 / ${glsl(notches)};
          float ringTurn = mod( atan( ringP.y, ringP.x ) + ringCell * 0.5, ringCell ) - ringCell * 0.5;
          float ringNotch = abs( ringTurn ) * ringR - ( ringR - ${glsl(inner)} ) * 0.62;
          ringA = max( ringA, ( 1.0 - smoothstep( - ringWide * 0.7, ringWide * 0.7, ringNotch ) ) * step( ringR, ${glsl(line)} ) );`
              : ''
          }
          diffuseColor.a *= min( ringA, 1.0 );
        }`,
      );
  };
  material.customProgramCacheKey = () => `soft-ring:${inner}:${outer}:${line}:${notches}`;
  return material;
}
