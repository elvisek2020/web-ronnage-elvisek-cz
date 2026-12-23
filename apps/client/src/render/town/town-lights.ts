/**
 * M6.3 night lights of Kotvín (docs/milestones/M6.3.md §6.3): which town props shine, as pure lists,
 * plus the two cheap looks that make a night harbour: warm pools on the paving (one additive mesh,
 * `world/light-pools.ts`) and streaks of light on the water.
 *
 * - `townLightSources`: lamp posts, sign lamps, stern lanterns, the forge, the inn, the lantern
 *   garden of the temple. `town-life.ts` registers them with the atmosphere (`registerNightLight`):
 *   the nearest few get real point lights, every one a glow sprite.
 * - `townLightPools`: ground light below them and in front of lit house doors.
 * - `planReflections` + `createReflections`: a lamp near the water throws a broken streak towards the
 *   camera. The mirror point lies on the plane of the water between lamp and camera, so the streaks
 *   move with the view like real ones; one instanced draw call.
 */
import type { MapProp } from '@ronnage/content-schema';
import {
  AdditiveBlending,
  BufferAttribute,
  Color,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Sphere,
  Vector3,
} from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { propSize } from '../props';
import type { LightPool } from '../world/light-pools';
import {
  ANCHOR_LAMP,
  SIGN_LAMP,
  SIGN_LAMP_COLOR,
  STERN_LANTERN,
  lampFlameHeight,
  smallPropBaseY,
  type SmallPropGround,
} from './small-props';
import { bridgeLanternSpots } from './fortification';
import { forgeHearth } from './town-emitters';
import { townHash } from './town-models';
import type { TownSector } from './types';

export interface TownLight {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** sRGB colour. */
  readonly color: number;
  /** Point light intensity at full night (`registerNightLight`); 0 = only a pool on the ground. */
  readonly intensity: number;
  /** Ground pool: radius (m) and strength (0 = none). */
  readonly pool: number;
  readonly poolStrength: number;
}

export const LAMP_LIGHT = 0xffa64d;
const FORGE_LIGHT = 0xff6a24;
const WINDOW_LIGHT = 0xffb45e;
const TEMPLE_LIGHT = 0xffc27a;
/** Half distance and height (m) of the two lanterns beside the temple portal. */
export const TEMPLE_DOOR_LANTERN = { x: 2.05, y: 2.75 } as const;

/** World point of a prop-local offset (+z = front). */
export function worldOf(prop: Pick<MapProp, 'x' | 'z' | 'rot'>, x: number, z: number) {
  const cos = Math.cos(prop.rot);
  const sin = Math.sin(prop.rot);
  return { x: prop.x + x * cos + z * sin, z: prop.z - x * sin + z * cos };
}

function lightOf(prop: MapProp, ground: SmallPropGround): TownLight[] {
  const at = (
    local: { x: number; y: number; z: number },
    color: number,
    intensity: number,
    pool: number,
    poolStrength: number,
  ): TownLight => {
    const p = worldOf(prop, local.x, local.z);
    return {
      ...p,
      y: smallPropBaseY(prop, ground) + local.y,
      color,
      intensity,
      pool,
      poolStrength,
    };
  };
  switch (prop.model) {
    case 'lamp_post':
      return [at({ x: 0, y: lampFlameHeight(prop), z: 0 }, LAMP_LIGHT, 9, 6.2, 1.35)];
    case 'fountain': {
      const [x, y, z] = ANCHOR_LAMP;
      return [at({ x, y, z }, LAMP_LIGHT, 5, 0, 0)];
    }
    case 'shop_sign': {
      const [x, y, z] = SIGN_LAMP;
      const color = (prop.style && SIGN_LAMP_COLOR[prop.style]) ?? LAMP_LIGHT;
      return [at({ x, y: y - 0.06, z }, color, 4, 0, 0)];
    }
    case 'boat': {
      if (prop.style !== 'boat_sail') return [];
      const [x, y, z] = STERN_LANTERN;
      return [at({ x, y, z }, LAMP_LIGHT, 6, 0, 0)];
    }
    // Kit buildings: lights in front of their faces (the walls themselves belong to the kit).
    case 'smithy': {
      // In front of the hearth, under the porch; the glow spills over the paving outside.
      const { depth } = propSize(prop);
      const { x, y, z } = forgeHearth(prop);
      return [
        at({ x, y: y + 0.35, z: z + 0.7 }, FORGE_LIGHT, 16, 0, 0),
        at({ x: x * 0.5, y: 1.4, z: depth / 2 + 0.6 }, FORGE_LIGHT, 0, 6, 1.4),
      ];
    }
    case 'inn': {
      const { width, depth } = propSize(prop);
      return [-0.32, 0.32].map((u) =>
        at({ x: u * width, y: 2.7, z: depth / 2 + 0.6 }, WINDOW_LIGHT, 4, 5, 0.7),
      );
    }
    case 'temple':
      return [
        ...templeLanterns(prop).map((spot) =>
          // A dozen of them stand close together: each one glows, none burns the paving out.
          at({ x: spot.x, y: 0.62, z: spot.z }, TEMPLE_LIGHT, 1.2, 1.9, 0.6),
        ),
        // The two lanterns beside the portal, under the porch.
        ...[-1, 1].map((side) =>
          at(
            {
              x: side * TEMPLE_DOOR_LANTERN.x,
              y: TEMPLE_DOOR_LANTERN.y,
              z: propSize(prop).depth / 2 - 1.7,
            },
            TEMPLE_LIGHT,
            3,
            2.4,
            0.35,
          ),
        ),
      ];
    case 'bridge': {
      const { width, depth, height } = propSize(prop);
      return bridgeLanternSpots(width, depth, height).map((spot) =>
        at(spot, LAMP_LIGHT, 7, 4.4, 0.8),
      );
    }
    default:
      return [];
  }
}

/** All shining props of the town, sorted like the sectors (deterministic). */
export function townLightSources(
  sectors: readonly TownSector[],
  ground: SmallPropGround,
): TownLight[] {
  return sectors.flatMap((sector) =>
    [...sector.small, ...sector.kit].flatMap((prop) => lightOf(prop, ground)),
  );
}

/**
 * The lantern garden of Svatyně Světlé kotvy: little stone lanterns, one for everybody who did not
 * return from the sea, in two rows along both sides of the nave and flanking the steps. Local
 * coordinates of the `temple` prop (+z = entrance).
 */
export function templeLanterns(prop: MapProp): Array<{ x: number; z: number }> {
  const { width, depth } = propSize(prop);
  const spots: Array<{ x: number; z: number }> = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const jitter = townHash({ x: prop.x + i * side, z: prop.z }, 61) - 0.5;
      spots.push({
        x: side * (width / 2 + 1.7 + (i % 2) * 1.3),
        z: -depth * 0.38 + (i * depth * 0.8) / 5 + jitter * 0.8,
      });
    }
    spots.push({ x: side * 2.6, z: depth / 2 + 1.5 }, { x: side * 2.6, z: depth / 2 + 3.6 });
  }
  return spots;
}

/** Houses that light the street in front of their door. */
const LIT_DOORS: ReadonlySet<string> = new Set(['town_house', 'town_hall', 'warehouse']);
const LIT_DOOR_SHARE = 0.6;

/** Ground pools of `lights` and of the lit house doors. */
export function townLightPools(
  sectors: readonly TownSector[],
  lights: readonly TownLight[],
  heightAt: (x: number, z: number) => number,
): LightPool[] {
  const pools: LightPool[] = lights
    .filter((light) => light.pool > 0)
    .map(({ x, z, pool, poolStrength }) => ({
      x,
      y: heightAt(x, z),
      z,
      radius: pool,
      strength: poolStrength,
    }));
  for (const prop of sectors.flatMap((sector) => sector.kit)) {
    if (!LIT_DOORS.has(prop.model) || townHash(prop, 71) > LIT_DOOR_SHARE) continue;
    const { width, depth } = propSize(prop);
    const p = worldOf(prop, (townHash(prop, 72) - 0.5) * width * 0.5, depth / 2 + 1.1);
    pools.push({ ...p, y: heightAt(p.x, p.z), radius: 3.1, strength: 0.5 });
  }
  return pools;
}

// --- streaks on the water -----------------------------------------------------------------------

export interface Reflection {
  /** The light (world). */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Water level (m), unit direction to the nearest water and how far it begins (m). */
  readonly level: number;
  readonly dirX: number;
  readonly dirZ: number;
  readonly shore: number;
  readonly color: number;
  readonly strength: number;
  /** A lit window: its streak starts at the edge of the quay, however far behind it the house stands. */
  readonly window?: boolean;
}

/** Lights farther from the water than this throw no streak (m). */
const SHORE_MAX_M = 24;
const SHORE_STEP_M = 1;

/** First water in one of eight directions (null = none within `SHORE_MAX_M`). */
export function nearestWater(
  x: number,
  z: number,
  waterLevelAt: (x: number, z: number) => number,
): { dirX: number; dirZ: number; shore: number; level: number } | null {
  for (let shore = 0; shore <= SHORE_MAX_M; shore += SHORE_STEP_M) {
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const dirX = Math.sin(a);
      const dirZ = Math.cos(a);
      const level = waterLevelAt(x + dirX * shore, z + dirZ * shore);
      if (Number.isFinite(level)) return { dirX, dirZ, shore, level };
    }
  }
  return null;
}

/** Streaks of the town lights near water and of the lit windows of the first row at the quay. */
export function planReflections(
  sectors: readonly TownSector[],
  lights: readonly TownLight[],
  ground: SmallPropGround,
): Reflection[] {
  const out: Reflection[] = [];
  const waterLevelAt = (x: number, z: number) => ground.waterLevelAt(x, z);
  const add = (
    x: number,
    y: number,
    z: number,
    color: number,
    strength: number,
    window = false,
  ) => {
    const water = nearestWater(x, z, waterLevelAt);
    if (water && y > water.level + 0.5)
      out.push({ x, y, z, color, strength, ...water, ...(window ? { window } : {}) });
  };
  for (const light of lights.filter((l) => l.intensity > 0))
    add(light.x, light.y, light.z, light.color, light.intensity / 9);
  for (const prop of sectors.flatMap((sector) => sector.kit)) {
    if (!LIT_DOORS.has(prop.model)) continue;
    const { width, depth, height } = propSize(prop);
    const base = ground.heightAt(prop.x, prop.z);
    for (const [i, u] of [-0.28, 0.28].entries()) {
      if (townHash(prop, 73 + i) > 0.85) continue;
      const p = worldOf(prop, u * width, depth / 2 + 0.2);
      add(p.x, base + height * (0.2 + 0.26 * i), p.z, WINDOW_LIGHT, 0.55, true);
    }
  }
  return out;
}

const STREAK_TINT = new Color(1, 0.62, 0.3);

const REFLECTION_VERTEX = /* glsl */ `
attribute vec4 iLight;
attribute vec4 iWater;
attribute vec4 iColor;
varying vec2 vUv;
varying vec3 vColor;
varying vec2 vWorld;
varying float vRun;
varying float vSeed;
uniform float uLights;
void main() {
  vec2 toCam = cameraPosition.xz - iLight.xz;
  float dist = max( length( toCam ), 0.01 );
  vec2 dir = toCam / dist;
  float level = iWater.x;
  float hl = max( iLight.y - level, 0.1 );
  float hc = max( cameraPosition.y - level, 0.3 );
  // Mirror point on the water between the light and the eye; ripples stretch it along the view.
  float mirror = dist * hl / ( hl + hc );
  float reach = clamp( mirror * 0.75, 1.5, 26.0 );
  // Where the water begins on the way to the camera (the quay hides the rest).
  float facing = dot( dir, iWater.yz );
  float shore = iWater.w / max( facing, 0.05 );
  // Windows of the front row: rough water by the quay picks up what the paving would hide.
  mirror = mix( mirror, max( mirror, shore + reach * 0.55 ), iColor.w );
  float along = mirror + position.y * reach;
  float width = ( 0.28 + 0.011 * dist ) * ( 1.0 + 0.5 * iColor.w );
  vec2 side = vec2( -dir.y, dir.x );
  vec2 p = iLight.xz + dir * along + side * position.x * width;
  vUv = position.xy;
  vWorld = vec2( along, position.x * width );
  vRun = along - shore;
  vSeed = fract( iLight.x * 0.37 + iLight.z * 0.61 );
  float fade = smoothstep( 0.05, 0.3, facing ) * ( 1.0 - smoothstep( 160.0, 300.0, dist ) );
  // Grazing light mirrors best.
  float graze = 1.0 - 0.75 * smoothstep( 0.1, 0.8, hc / dist );
  vColor = iColor.rgb * iLight.w * uLights * fade * graze;
  gl_Position = projectionMatrix * viewMatrix * vec4( p.x, level + 0.04, p.y, 1.0 );
  if ( uLights * fade < 0.01 || along > dist ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
}
`;

const REFLECTION_FRAGMENT = /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;
varying vec2 vWorld;
varying float vRun;
varying float vSeed;
uniform float uTime;
void main() {
  if ( vRun < 0.0 ) discard;
  float across = exp( -vUv.x * vUv.x * 5.0 );
  float along = 1.0 - vUv.y * vUv.y;
  // Ripples cut the streak into dashes that wander.
  float k = vWorld.x * 5.2 + vSeed * 40.0;
  float dash = sin( k - uTime * 2.1 + sin( vWorld.y * 3.0 + uTime + vSeed * 9.0 ) * 1.5 )
    + 0.8 * sin( k * 0.37 + uTime * 1.1 + vWorld.y * 2.0 )
    + 0.6 * sin( k * 1.73 - uTime * 3.1 );
  float broken = smoothstep( -0.3, 1.7, dash );
  gl_FragColor = vec4( vColor * across * along * along * ( 0.1 + 0.8 * broken ), 1.0 );
  #include <colorspace_fragment>
}
`;

/** The streak mesh (null = no light near water). One instanced draw call; the caller disposes. */
export function createReflections(
  reflections: readonly Reflection[],
  uniforms: Pick<AtmosphereUniforms, 'uTime' | 'uNightLights'>,
): { mesh: Mesh; dispose(): void } | null {
  if (reflections.length === 0) return null;
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const light = new Float32Array(reflections.length * 4);
  const water = new Float32Array(reflections.length * 4);
  const color = new Float32Array(reflections.length * 4);
  const c = new Color();
  const centre = new Vector3();
  reflections.forEach((r, i) => {
    light.set([r.x, r.y, r.z, r.strength], i * 4);
    water.set([r.level, r.dirX, r.dirZ, r.shore], i * 4);
    // Deeper than the lamp itself: the blue water takes the warmth out of an added light.
    c.set(r.color)
      .multiply(STREAK_TINT)
      .toArray(color, i * 4);
    color[i * 4 + 3] = r.window ? 1 : 0;
    centre.add(new Vector3(r.x, r.level, r.z));
  });
  geometry.setAttribute('iLight', new InstancedBufferAttribute(light, 4));
  geometry.setAttribute('iWater', new InstancedBufferAttribute(water, 4));
  geometry.setAttribute('iColor', new InstancedBufferAttribute(color, 4));
  geometry.instanceCount = reflections.length;
  centre.divideScalar(reflections.length);
  const radius = Math.max(...reflections.map((r) => Math.hypot(r.x - centre.x, r.z - centre.z)));
  // The streaks reach at most as far as the mirror point can wander.
  geometry.boundingSphere = new Sphere(centre, radius + 60);
  const material = new ShaderMaterial({
    name: 'town:reflections',
    uniforms: { uTime: uniforms.uTime, uLights: uniforms.uNightLights },
    vertexShader: REFLECTION_VERTEX,
    fragmentShader: REFLECTION_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: 2,
    blending: AdditiveBlending,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'town:reflections';
  mesh.renderOrder = 9;
  return {
    mesh,
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.removeFromParent();
    },
  };
}
