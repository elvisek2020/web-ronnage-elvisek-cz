/**
 * M6.3: what a boat leaves on the water it lies in (docs/modules/client-town-life.md). Without it the
 * hulls hover over bright water. One flat mesh for all boats: around the hull a soft dark rim, and the
 * mirror image of the hull and of the sails. The vertices know how high above the water they stand; the
 * shader moves each to the point of the water where the eye sees its image (straight towards the camera
 * by h / (H + h) of the way), so it is right from every side without a second picture of the scene.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Mesh,
  ShaderMaterial,
  type IUniform,
  type Vector3,
} from 'three';
import type { MapProp } from '@ronnage/content-schema';
import type { AtmosphereUniforms } from '../atmosphere';
import { propSize } from '../props';
import type { TownSector } from './types';

export interface BoatMirror {
  readonly x: number;
  readonly z: number;
  readonly rot: number;
  /** Level of the water it floats on. */
  readonly level: number;
  readonly width: number;
  readonly length: number;
  /** Height of the ground under it; absent = deep water, always. */
  readonly bed?: number;
  /** Height of the gunwale above the water. */
  readonly side: number;
  /** Height of the mast; 0 = no sails. */
  readonly mast: number;
}

/** Every boat that floats (not the ones ashore, not the buoys). Pure. */
export function planBoatMirrors(
  sectors: readonly TownSector[],
  waterLevelAt: (x: number, z: number) => number,
  bedAt?: (x: number, z: number) => number,
): BoatMirror[] {
  const boats: BoatMirror[] = [];
  for (const prop of sectors.flatMap((sector) => sector.small)) {
    if (!floats(prop)) continue;
    const level = waterLevelAt(prop.x, prop.z);
    if (!Number.isFinite(level)) continue;
    const { width, depth, height } = propSize(prop);
    const sails = prop.style === 'boat_sail';
    boats.push({
      x: prop.x,
      z: prop.z,
      rot: prop.rot,
      level,
      ...(bedAt ? { bed: bedAt(prop.x, prop.z) } : {}),
      width,
      length: depth,
      side: sails ? 1.25 : height * 0.42,
      mast: sails ? height : 0,
    });
  }
  return boats;
}

const floats = (prop: MapProp): boolean =>
  prop.model === 'boat' && prop.style !== 'boat_upturned' && prop.style !== 'boat_buoys';

/** The bed of a harbour (m): deep enough for every image. */
const DEEP_M = -1000;
/** Points around the hull. */
const RIM_POINTS = 18;
/** The dark rim reaches this far beyond the hull (m). */
const RIM_M = 0.7;
const HULL = new Color(0x1d2226);
const SAIL = new Color(0xe9e0c8);
/** Strongest cover of the water under the hull and under a sail. */
const HULL_ALPHA = 0.72;
const SAIL_ALPHA = 0.5;

/** Outline of a hull: a blunt stern (−z) and a pointed bow (+z); `t` 0–1 around it. */
function outline(boat: BoatMirror, t: number): { x: number; z: number } {
  const angle = t * Math.PI * 2;
  const along = Math.cos(angle);
  const full = along > 0 ? (1 - along) ** 0.12 : 1;
  return {
    x: ((Math.sin(angle) * boat.width) / 2) * full,
    z: (along * boat.length) / 2,
  };
}

/**
 * The flat geometry. `position` lies on the water, `mirror` = outward direction of a hull point (x, z; both
 * 0 for the others), height above the water, cover of the water. Pure.
 */
export function boatMirrorGeometry(boats: readonly BoatMirror[]): BufferGeometry | null {
  if (boats.length === 0) return null;
  const positions: number[] = [];
  const mirror: number[] = [];
  const colors: number[] = [];
  const beds: number[] = [];
  const index: number[] = [];
  for (const boat of boats) {
    const [c, s] = [Math.cos(boat.rot), Math.sin(boat.rot)];
    const turned = (x: number, z: number) => [x * c + z * s, z * c - x * s] as const;
    const add = (
      p: { x: number; z: number },
      out: { x: number; z: number } | null,
      lift: number,
      alpha: number,
      color: Color,
    ): number => {
      const [x, z] = turned(p.x, p.z);
      const [ox, oz] = out ? turned(out.x, out.z) : [0, 0];
      positions.push(boat.x + x, boat.level, boat.z + z);
      mirror.push(ox, oz, lift, alpha);
      colors.push(color.r, color.g, color.b);
      beds.push(boat.bed ?? DEEP_M);
      return positions.length / 3 - 1;
    };
    const centre = add({ x: 0, z: 0 }, null, boat.side / 2, HULL_ALPHA, HULL);
    const first = centre + 1;
    for (let k = 0; k < RIM_POINTS; k++) {
      const p = outline(boat, k / RIM_POINTS);
      const length = Math.hypot(p.x / boat.width, p.z / boat.length) || 1;
      const out = { x: p.x / boat.width / length, z: p.z / boat.length / length };
      add(p, out, boat.side, HULL_ALPHA, HULL);
      add({ x: p.x + out.x * RIM_M, z: p.z + out.z * RIM_M }, out, boat.side, 0, HULL);
      const a = first + k * 2;
      const b = first + ((k + 1) % RIM_POINTS) * 2;
      index.push(centre, a, b, a, a + 1, b, b, a + 1, b + 1);
    }
    if (boat.mast > 0) {
      // Both sails of `small-props.ts` as one sheet, strongest in the middle and gone at its edges.
      const { mast, length } = boat;
      const at = (z: number, lift: number, alpha: number) =>
        add({ x: 0.3, z: z * length }, null, lift, alpha, SAIL);
      const middle = at(-0.04, mast * 0.38, SAIL_ALPHA);
      const edge = [
        at(0.62, 1.6, 0),
        at(0.1, 1.2, SAIL_ALPHA * 0.5),
        at(-0.44, 1.8, 0),
        at(-0.2, mast * 0.95, 0),
        at(0.16, mast * 0.85, 0),
      ];
      edge.forEach((k, i) => index.push(middle, k, edge[(i + 1) % edge.length] as number));
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3));
  geometry.setAttribute('mirror', new BufferAttribute(Float32Array.from(mirror), 4));
  geometry.setAttribute('color', new BufferAttribute(Float32Array.from(colors), 3));
  geometry.setAttribute('bed', new BufferAttribute(Float32Array.from(beds), 1));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  // The images wander towards the camera.
  if (geometry.boundingSphere) geometry.boundingSphere.radius += 30;
  return geometry;
}

/** The images lie so far over the water of their mesh (m), or a sea that writes depth would cover them. */
export const MIRROR_LIFT_M = 0.03;

/** So much water a boat stands in when its image begins to show, and when all of it is there (m). */
export const SHALLOW_M = { none: 0.15, whole: 0.3 } as const;

// The height is that of the world: the harbour bakes its water into the vertices, the tide lifts and lowers the whole mesh (`tide/boats.ts`).
const VERTEX = /* glsl */ `
attribute vec4 mirror;
attribute vec3 color;
attribute float bed;
varying vec3 vColor;
varying float vAlpha;
varying float vLift;
varying vec2 vWater;
void main() {
  float level = ( modelMatrix * vec4( position, 1.0 ) ).y;
  vec2 toEye = cameraPosition.xz - position.xz;
  float eye = max( cameraPosition.y - level, 0.4 );
  float dist = length( toEye );
  // The side of the hull that looks at the eye is mirrored, the far side only touches the water.
  float side = dot( mirror.xy, mirror.xy ) < 0.01
    ? 1.0
    : smoothstep( -0.25, 0.25, dot( mirror.xy, toEye / max( dist, 0.01 ) ) );
  float lift = mirror.z * side;
  vec2 p = position.xz + toEye * ( lift / ( eye + lift ) );
  vColor = color;
  vLift = lift;
  vWater = p;
  // Grazing light mirrors best; far boats need nothing any more.
  float graze = mix( 1.0, 0.55, smoothstep( 0.25, 0.9, eye / max( dist, 0.01 ) ) );
  vAlpha = mirror.w * graze * ( 1.0 - smoothstep( 140.0, 260.0, dist ) );
  // In a hand of water the grains of the sand would cut the image into pieces.
  vAlpha *= smoothstep( ${SHALLOW_M.none.toFixed(2)}, ${SHALLOW_M.whole.toFixed(2)}, level - bed );
  gl_Position = projectionMatrix * viewMatrix * vec4( p.x, level + ${MIRROR_LIFT_M.toFixed(2)}, p.y, 1.0 );
}
`;

const FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
varying float vLift;
varying vec2 vWater;
uniform float uTime;
uniform vec3 uSun;
uniform vec3 uSky;
void main() {
  // Ripples break the image up into flat dashes across the view, the more the higher its point stands
  // above the water.
  vec2 way = vWater - cameraPosition.xz;
  float along = length( way );
  float across = atan( way.y, way.x ) * along;
  float bend = sin( across * 0.9 + uTime * 0.8 ) + 0.7 * sin( across * 2.3 - uTime * 1.1 );
  float wave = sin( along * 4.1 + bend * 1.7 - uTime * 1.6 ) + 0.6 * sin( along * 7.3 - bend * 1.2 + uTime * 0.9 );
  float broken = mix( 1.0, smoothstep( -1.3, 1.2, wave ), clamp( 0.3 + vLift * 0.2, 0.0, 0.8 ) );
  float alpha = vAlpha * broken;
  if ( alpha < 0.004 ) discard;
  gl_FragColor = vec4( vColor * ( uSky * 0.55 + uSun * 0.16 ), alpha );
  #include <colorspace_fragment>
}
`;

/** The mesh of all images (null = no boat afloat); the caller disposes. */
export function createBoatMirrors(
  boats: readonly BoatMirror[],
  uniforms: Pick<AtmosphereUniforms, 'uTime' | 'uSunColor' | 'uSkyHorizon'>,
): { mesh: Mesh; dispose(): void } | null {
  const geometry = boatMirrorGeometry(boats);
  if (!geometry) return null;
  const shared: Record<string, IUniform<number | Color | Vector3>> = {
    uTime: uniforms.uTime,
    uSun: uniforms.uSunColor,
    uSky: uniforms.uSkyHorizon,
  };
  const material = new ShaderMaterial({
    name: 'town:boat-mirrors',
    uniforms: shared,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: 2,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'town:boat-mirrors';
  // After the water (1), before the streaks of the lamps (9).
  mesh.renderOrder = 8;
  return {
    mesh,
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.removeFromParent();
    },
  };
}
