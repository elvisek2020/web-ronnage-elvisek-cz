/**
 * M6.2 night lights (docs/milestones/M6.2.md §11.6): campfires, lanterns and windows register here
 * (W3's props call `registerNightLight`); the atmosphere moves a fixed pool of real point lights
 * (`RenderQuality.nightLightPool`, so the light count and the shader programs never change while
 * playing) to the sources nearest the camera focus every 250 ms. Every source also gets a soft glow
 * sprite (one Points draw call), so the ones without a real light still shine; both follow
 * `uNightLights` of the day cycle.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  type ColorRepresentation,
  Group,
  PointLight,
  Points,
  ShaderMaterial,
  type IUniform,
} from 'three';

export interface NightLightSource {
  x: number;
  y: number;
  z: number;
  /** Linear colour. */
  readonly color: Color;
  /** Point light intensity at full night (three physically based units, candela-like). */
  readonly intensity: number;
  /** Where the glow is seen when the light works from somewhere else (a lantern in a hand), same height. */
  glow: { readonly x: number; readonly z: number } | null;
  /** H1: a lamp of a room: it burns by day too, works only for whoever is in a room, and has no halo (its flame is drawn). */
  readonly inside?: boolean;
  /** H1: the wall it hangs on is not drawn now, so its glow would hang in the air. It still lights what is around it. */
  readonly isGone?: () => boolean;
}

/** The place of the glass of a carried lantern. */
type GlowPlace = NonNullable<NightLightSource['glow']>;

const sources = new Set<NightLightSource>();
const roomSources = new Set<NightLightSource>();
let version = 0;
/** Counts the moves of sources: only their places are written again. */
let moves = 0;

/**
 * Registers a night light source at (x, y, z) (y = height of the flame/window, world metres).
 * `intensity` is the point light intensity at full night (around 4–12 for a lantern or a fire).
 * Returns the function that removes it again (call it when the prop is disposed). `isGone` = asked in every frame: no glow now.
 */
export function registerNightLight(
  x: number,
  y: number,
  z: number,
  color: ColorRepresentation,
  intensity: number,
  isGone?: () => boolean,
): () => void {
  return registerCarriedLight(x, y, z, color, intensity, undefined, isGone).remove;
}

/**
 * H1: a lamp or a hearth under a roof (docs/modules/client-indoors.md). The nearest few get the real lights of the pool while the character is
 * in a room, by day as well; those outside rest then, their light would come through the walls.
 */
export function registerRoomLight(
  ...[x, y, z, color, intensity]: Parameters<typeof registerNightLight>
): () => void {
  const source: NightLightSource = {
    ...{ x, y, z, color: new Color(color), intensity: Math.max(0, intensity) },
    ...{ glow: null, inside: true },
  };
  roomSources.add(source);
  return () => void roomSources.delete(source);
}

export interface CarriedLight {
  readonly move: (x: number, y: number, z: number, glow?: GlowPlace) => void;
  readonly remove: () => void;
}

/**
 * M6: a night light in somebody's hand; the glow and the point light follow `move`. M6.5: the glow stays at `glow`, on the glass,
 * when the light works from a little before it.
 */
export function registerCarriedLight(
  x: number,
  y: number,
  z: number,
  color: ColorRepresentation,
  intensity: number,
  glow?: GlowPlace,
  isGone?: () => boolean,
): CarriedLight {
  const source: NightLightSource = {
    x,
    y,
    z,
    color: new Color(color),
    intensity: Math.max(0, intensity),
    glow: glow ? { x: glow.x, z: glow.z } : null,
    ...(isGone && { isGone }),
  };
  sources.add(source);
  version++;
  return {
    move(toX, toY, toZ, to) {
      const seen = source.glow ?? source;
      const seenM = to ? Math.hypot(to.x - seen.x, to.z - seen.z) : 0;
      const metres = Math.hypot(toX - source.x, toY - source.y, toZ - source.z);
      if (Math.max(metres, seenM) < MOVE_MIN_M) return;
      source.glow = to ? { x: to.x, z: to.z } : null;
      source.x = toX;
      source.y = toY;
      source.z = toZ;
      moves++;
    },
    remove() {
      if (sources.delete(source)) version++;
    },
  };
}

/** A light in a swaying hand stays where it is below this (m). */
const MOVE_MIN_M = 0.03;

/** R2.3: ground whose fires burn low while the aftermath of an event lasts, and how low (1 = as always). */
let quiet: { readonly places: readonly QuietPlace[]; readonly share: number } = {
  places: [],
  share: 1,
};
interface QuietPlace {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}
/** The glow is written again once it changed by this much. */
const QUIET_STEP = 0.05;

export function quietenLights(places: readonly QuietPlace[], share: number): void {
  const now = places.length === 0 ? 1 : share;
  if (now !== 1 && quiet.share !== 1 && Math.abs(now - quiet.share) < QUIET_STEP) return;
  if (now === quiet.share) return;
  quiet = { places, share: now };
  version++;
}

const quietOf = ({ x, z }: NightLightSource): number =>
  quiet.share !== 1 && quiet.places.some((at) => Math.hypot(at.x - x, at.z - z) <= at.radius)
    ? quiet.share
    : 1;

let level = 0;
/** Brightness of the night lights as they were drawn last, 0 = day, 1 = full night (M6.5: who takes a lantern along). */
export const nightLightLevel = (): number => level;

/**
 * Lamps lent for a moment to the effects of a fight (`render/fx`): while one shines (`intensity` above 0, by day too) it takes the
 * place of the pool's farthest light, so the number of lights and with it the shaders never change.
 */
export const FLASH_LIGHTS: readonly {
  x: number;
  y: number;
  z: number;
  readonly color: Color;
  intensity: number;
}[] = [0, 1].map(() => ({ x: 0, y: 0, z: 0, color: new Color(), intensity: 0 }));

/** Currently registered sources (tests, debug). */
export function nightLightSources(): ReadonlySet<NightLightSource> {
  return sources;
}

/** Removes every source (tests). */
export function clearNightLightsForTests(): void {
  sources.clear();
  roomSources.clear();
  version++;
  level = 0;
}

/** How often the pool is reassigned (s). */
export const NIGHT_LIGHT_REASSIGN_S = 0.25;
/** Point light range (m) and decay. */
const LIGHT_DISTANCE_M = 22;
const LIGHT_DECAY = 1.6;
/** Sprites farther than this from the camera are not drawn (m). */
const GLOW_MAX_DISTANCE_M = 420;
/** At most this many glow sprites. */
const GLOW_MAX = 4096;
/**
 * M6.3: brightness of the night lights below which no halo is drawn. The day cycle fades its lights
 * out over the whole morning and afternoon; without the composer (`low`) even 4 % is a clear halo.
 */
const GLOW_FROM = 0.1;

/** Strength of the glow sprites for the brightness of the night lights (0–1). */
export const glowStrength = (lights: number): number =>
  Math.max(0, Math.min(1, (lights - GLOW_FROM) / (1 - GLOW_FROM)));

/**
 * The `count` sources nearest to (x, z) (squared distance), written into `out` (which is cleared).
 * Pure (tested).
 */
export function nearestSources(
  all: Iterable<NightLightSource>,
  x: number,
  z: number,
  count: number,
  out: NightLightSource[],
): NightLightSource[] {
  out.length = 0;
  if (count <= 0) return out;
  const dist: number[] = [];
  for (const source of all) {
    const d = (source.x - x) ** 2 + (source.z - z) ** 2;
    // Insertion into a short sorted list.
    let i = out.length;
    if (i >= count && d >= (dist[count - 1] ?? Infinity)) continue;
    while (i > 0 && (dist[i - 1] ?? 0) > d) i--;
    out.splice(i, 0, source);
    dist.splice(i, 0, d);
    if (out.length > count) {
      out.length = count;
      dist.length = count;
    }
  }
  return out;
}

const GLOW_VERTEX = /* glsl */ `
attribute vec3 color;
attribute float aSeed;
uniform float uLights;
uniform float uTime;
uniform float uPixelScale;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  float dist = -mv.z;
  float flicker = 0.85 + 0.15 * sin( uTime * ( 7.0 + aSeed * 5.0 ) + aSeed * 31.0 ) * sin( uTime * 2.3 + aSeed * 11.0 );
  vColor = color * flicker;
  vAlpha = uLights * smoothstep( ${GLOW_MAX_DISTANCE_M.toFixed(1)}, ${(GLOW_MAX_DISTANCE_M * 0.6).toFixed(1)}, dist );
  gl_PointSize = clamp( 1.6 * uPixelScale / max( dist, 1.0 ), 2.0, 160.0 ) * ( vAlpha > 0.0 ? 1.0 : 0.0 );
  gl_Position = projectionMatrix * mv;
}
`;

const GLOW_FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = dot( p, p );
  if ( r > 1.0 ) discard;
  float core = exp( -r * 9.0 );
  // M6.3: fades to nothing at the rim (the halo of a near lamp used to end in a visible ring).
  float halo = exp( -r * 2.2 ) * ( 1.0 - r ) * 0.42;
  gl_FragColor = vec4( vColor * ( core * 2.2 + halo ) * vAlpha, 1.0 );
  #include <colorspace_fragment>
}
`;

export interface NightLightPool {
  readonly group: Group;
  /** Number of real point lights (changing it recompiles lit materials once). */
  setPoolSize(size: number): void;
  /**
   * Per frame: brightness 0–1, focus point, animation time, seconds since the last one, and how far the character is in a room (0–1).
   */
  update(
    lights: number,
    focusX: number,
    focusZ: number,
    timeS: number,
    dtS: number,
    indoors?: number,
  ): void;
  setPixelScale(scale: number): void;
  dispose(): void;
}

export function createNightLightPool(): NightLightPool {
  const group = new Group();
  group.name = 'night-lights';
  const pool: PointLight[] = [];
  const assigned: NightLightSource[] = [];
  let sinceAssignS = Infinity;
  /** The lamps of a room are in the pool, not those outside. */
  let inside = false;
  let builtVersion = -1;
  let builtMoves = 0;
  let drawn: readonly NightLightSource[] = [];
  /** Those of `drawn` whose wall may go, and what they answered last. */
  let onWalls: { readonly isGone: () => boolean; gone: boolean }[] = [];

  const geometry = new BufferGeometry();
  const glowUniforms: Record<string, IUniform> = {
    uLights: { value: 0 },
    uTime: { value: 0 },
    uPixelScale: { value: 800 },
  };
  const material = new ShaderMaterial({
    name: 'night-lights:glow',
    uniforms: glowUniforms,
    vertexShader: GLOW_VERTEX,
    fragmentShader: GLOW_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    fog: false,
  });
  const glow = new Points(geometry, material);
  glow.name = 'night-lights:glow';
  glow.frustumCulled = false;
  glow.renderOrder = 10;
  group.add(glow);

  const rebuildGlow = () => {
    builtVersion = version;
    builtMoves = moves;
    const list = [...sources].slice(0, GLOW_MAX);
    drawn = list;
    onWalls = [];
    const positions = new Float32Array(list.length * 3);
    const colors = new Float32Array(list.length * 3);
    const seeds = new Float32Array(list.length);
    list.forEach((source, i) => {
      const at = source.glow ?? source;
      positions[i * 3] = at.x;
      positions[i * 3 + 1] = source.y;
      positions[i * 3 + 2] = at.z;
      const { isGone } = source;
      const gone = isGone?.() ?? false;
      if (isGone) onWalls.push({ isGone, gone });
      const k = gone ? 0 : Math.min(source.intensity / 8, 1.5) * quietOf(source);
      colors[i * 3] = source.color.r * k;
      colors[i * 3 + 1] = source.color.g * k;
      colors[i * 3 + 2] = source.color.b * k;
      seeds[i] = ((i * 0.618034) % 1) + 0.001;
    });
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    geometry.setAttribute('color', new BufferAttribute(colors, 3));
    geometry.setAttribute('aSeed', new BufferAttribute(seeds, 1));
    geometry.setDrawRange(0, list.length);
    glow.visible = list.length > 0;
  };

  const moveGlow = () => {
    builtMoves = moves;
    const position = geometry.getAttribute('position');
    drawn.forEach(({ x, y, z, glow }, i) => position.setXYZ(i, glow?.x ?? x, y, glow?.z ?? z));
    position.needsUpdate = true;
  };

  return {
    group,
    setPoolSize(size) {
      const target = Math.max(0, Math.floor(size));
      while (pool.length > target) pool.pop()?.removeFromParent();
      while (pool.length < target) {
        const light = new PointLight(0xffb060, 0, LIGHT_DISTANCE_M, LIGHT_DECAY);
        light.name = 'night-lights:point';
        light.castShadow = false;
        light.position.set(0, -1000, 0);
        pool.push(light);
        group.add(light);
      }
      sinceAssignS = Infinity;
    },
    update(lights, focusX, focusZ, timeS, dtS, indoors = 0) {
      level = lights;
      if (inside !== indoors > 0.5) {
        inside = !inside;
        sinceAssignS = Infinity;
      }
      // At a door the old lamps go out and the new ones come up.
      const door = Math.abs(indoors - 0.5) * 2;
      const strength = inside ? door : lights * (indoors > 0 ? door : 1);
      const isChanged = onWalls.some(({ isGone, gone }) => isGone() !== gone);
      if (builtVersion !== version || isChanged) rebuildGlow();
      else if (builtMoves !== moves) moveGlow();
      // From a room one sees no lantern of the court through the wall that is not drawn.
      const halo = glowStrength(lights) * (1 - indoors);
      glowUniforms.uLights!.value = halo;
      glowUniforms.uTime!.value = timeS;
      glow.visible = halo > 0 && geometry.drawRange.count > 0;
      sinceAssignS += dtS;
      if (sinceAssignS >= NIGHT_LIGHT_REASSIGN_S) {
        sinceAssignS = 0;
        nearestSources(inside ? roomSources : sources, focusX, focusZ, pool.length, assigned);
      }
      pool.forEach((light, i) => {
        const source = assigned[i];
        if (!source || strength <= 0.01) {
          light.intensity = 0;
          return;
        }
        light.position.set(source.x, source.y, source.z);
        light.color.copy(source.color);
        const flicker = 0.9 + 0.1 * Math.sin(timeS * (6.3 + i) + i * 1.7);
        light.intensity = source.intensity * strength * flicker * quietOf(source);
      });
      let last = pool.length - 1;
      for (const flash of FLASH_LIGHTS) {
        const light = flash.intensity > 0 ? pool[last] : undefined;
        if (!light) continue;
        last -= 1;
        light.position.set(flash.x, flash.y, flash.z);
        light.color.copy(flash.color);
        light.intensity = flash.intensity;
      }
    },
    setPixelScale(scale) {
      glowUniforms.uPixelScale!.value = scale;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      group.removeFromParent();
    },
  };
}
