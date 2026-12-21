/**
 * Gradient sky dome (M4.3.1, docs/milestones/M4.3.1.md §4.2): a large inverted sphere around the
 * camera, drawn first without depth, with a zenith → horizon gradient, a `ground` colour below the
 * horizon and a glow around the sun. One draw call.
 *
 * The dome is **not tone mapped**: its colours are the literal `environment.sky` colours, exactly
 * like the fog colour (three applies fog after tone mapping, in output space). So the horizon of
 * the dome and fully fogged terrain meet without a visible seam, whatever the exposure.
 *
 * `skyColor` is the CPU twin of the fragment shader (tested); the shader glue runs in the browser.
 */
import type { Lighting, Sky } from '@ronnage/content-schema';
import { BackSide, Color, Mesh, ShaderMaterial, SphereGeometry, Vector3 } from 'three';
import { sunDirection } from './lighting';

/** Below the horizon the dome keeps the horizon colour down to this `-dir.y`, then fades to `ground`. */
export const SKY_GROUND_FADE: readonly [start: number, end: number] = [0.05, 0.35];
/** Angular size of the bright sun core (as `1 - cos(angle)` scale, tiny = a small disc). */
const SUN_CORE_SIZE = 0.0006;
/** Share of the glow colour added at the sun direction (the core adds one more). */
const SUN_GLOW_STRENGTH = 0.65;

const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Glow factor at `sunDot` = cos(angle to the sun) for a glow of angular `size` (0–1). Pure. */
export function sunGlow(sunDot: number, size: number): number {
  const t = Math.max(1 - sunDot, 0);
  const glow = size > 0 ? Math.exp((-2 * t) / (size * size)) * SUN_GLOW_STRENGTH : 0;
  return glow + Math.exp((-2 * t) / SUN_CORE_SIZE);
}

/**
 * Linear sky colour in a view direction with height `dirY` (−1…1) and `sunDot` = cos(angle to the
 * sun): the shader's maths on the CPU (tests, and the flat background colour). Pure.
 */
export function skyColor(sky: Sky, dirY: number, sunDot: number, out = new Color()): Color {
  const horizon = new Color(sky.horizon);
  if (dirY >= 0) {
    out.copy(horizon).lerp(new Color(sky.zenith), Math.pow(Math.min(dirY, 1), sky.exponent));
  } else {
    out
      .copy(horizon)
      .lerp(new Color(sky.ground), smoothstep(SKY_GROUND_FADE[0], SKY_GROUND_FADE[1], -dirY));
  }
  // The glow fades out just below the horizon (the sun never shines through the ground).
  const glow = sunGlow(sunDot, sky.sun_glow_size) * smoothstep(-0.08, 0.02, dirY);
  out.r = Math.min(out.r + new Color(sky.sun_glow).r * glow, 1);
  out.g = Math.min(out.g + new Color(sky.sun_glow).g * glow, 1);
  out.b = Math.min(out.b + new Color(sky.sun_glow).b * glow, 1);
  return out;
}

const VERTEX = /* glsl */ `
varying vec3 vSkyDir;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vSkyDir = world.xyz - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const FRAGMENT = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uGlow;
uniform vec3 uSunDir;
uniform float uExponent;
uniform float uGlowSize;
varying vec3 vSkyDir;
void main() {
  vec3 dir = normalize(vSkyDir);
  vec3 color = dir.y >= 0.0
    ? mix(uHorizon, uZenith, pow(min(dir.y, 1.0), uExponent))
    : mix(uHorizon, uGround, smoothstep(${SKY_GROUND_FADE[0].toFixed(2)}, ${SKY_GROUND_FADE[1].toFixed(2)}, -dir.y));
  float t = max(1.0 - dot(dir, uSunDir), 0.0);
  float glow = (uGlowSize > 0.0 ? exp(-2.0 * t / (uGlowSize * uGlowSize)) * ${SUN_GLOW_STRENGTH.toFixed(2)} : 0.0)
    + exp(-2.0 * t / ${SUN_CORE_SIZE.toFixed(4)});
  color = min(color + uGlow * glow * smoothstep(-0.08, 0.02, dir.y), vec3(1.0));
  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface SkyDome {
  readonly mesh: Mesh;
  /** Dome radius (m): keep it below the camera's far plane (e.g. 0.9 × view distance). */
  setRadius(radius: number): void;
  /** Centres the dome on the camera (call every frame; no allocation). */
  follow(camera: Vector3): void;
  dispose(): void;
}

/** The sky dome of an environment; add `mesh` to the scene (it is drawn before everything else). */
export function createSkyDome(sky: Sky, lighting: Lighting): SkyDome {
  const geometry = new SphereGeometry(1, 32, 16);
  const material = new ShaderMaterial({
    name: 'sky:dome',
    uniforms: {
      uZenith: { value: new Color(sky.zenith) },
      uHorizon: { value: new Color(sky.horizon) },
      uGround: { value: new Color(sky.ground) },
      uGlow: { value: new Color(sky.sun_glow) },
      uSunDir: { value: sunDirection(lighting, new Vector3()) },
      uExponent: { value: sky.exponent },
      uGlowSize: { value: sky.sun_glow_size },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    side: BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    // Literal YAML colours, like the fog colour (see the file comment).
    toneMapped: false,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'sky:dome';
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  let radius = 1;
  const place = (x: number, y: number, z: number) => {
    mesh.matrix.makeScale(radius, radius, radius).setPosition(x, y, z);
    mesh.matrixWorldNeedsUpdate = true;
  };
  return {
    mesh,
    setRadius(next) {
      radius = Math.max(next, 1);
      place(mesh.matrix.elements[12], mesh.matrix.elements[13], mesh.matrix.elements[14]);
    },
    follow(camera) {
      place(camera.x, camera.y, camera.z);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.removeFromParent();
    },
  };
}
