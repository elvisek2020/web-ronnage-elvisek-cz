/**
 * M6.2 sky (docs/milestones/M6.2.md §11.3): one inverted sphere around the camera, one draw call:
 * zenith → horizon gradient that melts into the fog colour at the horizon (same in-scattering
 * as the height fog, so fully fogged terrain meets the sky without a seam), sun disc with glow,
 * moon disc with a halo, twinkling stars (hash in the shader) and fbm clouds on the same cloud
 * layer whose shadows move over the ground (`CLOUD_SHADOW_GLSL`). `simple` (low quality) keeps the
 * gradient, glow and discs only.
 *
 * Colours come in linear and already in the space of the current pass (the atmosphere converts
 * them: literal YAML colours without post-processing, inverse tone mapped with the composer).
 */
import type { Vector2 } from 'three';
import {
  BackSide,
  Color,
  Mesh,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type IUniform,
} from 'three';
import { CLOUD_LAYER_HEIGHT_M, CLOUD_SHADOW_GLSL } from './height-fog';

const VERTEX = /* glsl */ `
varying vec3 vSkyDir;
void main() {
  vec4 world = modelMatrix * vec4( position, 1.0 );
  vSkyDir = world.xyz - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * world;
  // Draw at the far plane depth-wise (depth test off anyway; keeps the dome out of the depth range).
  gl_Position.z = gl_Position.w * 0.999999;
}
`;

const FRAGMENT = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uFog;
uniform vec3 uScatter;
uniform float uScatterStrength;
uniform vec3 uGlow;
uniform vec3 uSunDir;
uniform vec3 uSunDisc;
uniform vec3 uMoonDir;
uniform vec3 uMoonDisc;
uniform float uStars;
uniform float uTime;
uniform vec4 uClouds; // xy offset, z 1/scale, w coverage
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;
varying vec3 vSkyDir;
${CLOUD_SHADOW_GLSL}

float starField( vec3 dir ) {
  // Cells on a direction cube: one star candidate per cell.
  vec3 a = abs( dir );
  vec2 uv;
  float face;
  if ( a.x >= a.y && a.x >= a.z ) { uv = dir.yz / a.x; face = dir.x > 0.0 ? 0.0 : 1.0; }
  else if ( a.y >= a.z ) { uv = dir.xz / a.y; face = dir.y > 0.0 ? 2.0 : 3.0; }
  else { uv = dir.xy / a.z; face = dir.z > 0.0 ? 4.0 : 5.0; }
  vec2 grid = uv * 140.0;
  vec2 cell = floor( grid );
  float h = ronnageHash12( cell + face * 131.0 );
  if ( h < 0.935 ) return 0.0;
  vec2 pos = vec2( ronnageHash12( cell + 7.1 + face ), ronnageHash12( cell + 3.7 - face ) );
  float d = length( fract( grid ) - pos );
  float size = mix( 0.06, 0.16, ( h - 0.935 ) / 0.065 );
  float twinkle = 0.65 + 0.35 * sin( uTime * ( 1.3 + h * 3.0 ) + h * 40.0 );
  return smoothstep( size, 0.0, d ) * twinkle * ( 0.4 + 1.6 * ( h - 0.935 ) / 0.065 );
}

void main() {
  vec3 dir = normalize( vSkyDir );
  float y = dir.y;
  float up = max( y, 0.0 );
  vec3 sky = mix( uHorizon, uZenith, 1.0 - exp( -up * 5.5 ) );
  // In-scattering towards the sun, exactly like the height fog at the horizon.
  float mu = dot( dir, uSunDir );
  float scatterAmount = ronnageScatterLobe( mu ) * uScatterStrength;
  vec3 horizonFog = mix( uFog, uScatter, clamp( scatterAmount, 0.0, 1.0 ) );
  #ifdef SKY_SIMPLE
  // Linear fog (low) hides far geometry completely: a wide fog-coloured band keeps fully fogged
  // ridges from standing out as flat silhouettes.
  float band = smoothstep( -0.02, 0.32, y );
  #else
  float band = smoothstep( -0.012, 0.075, y );
  #endif
  // Broad glow around the sun (stronger near the horizon).
  float glow = pow( max( mu, 0.0 ), 5.0 ) * 0.5 + pow( max( mu, 0.0 ), 48.0 ) * 0.8;
  sky += uGlow * glow * ( 1.0 - 0.5 * up );
  #ifndef SKY_SIMPLE
  // Stars behind everything else, faded at the horizon.
  float stars = uStars > 0.0 ? starField( dir ) * uStars * smoothstep( 0.02, 0.25, y ) : 0.0;
  sky += vec3( 0.85, 0.9, 1.0 ) * stars;
  #endif
  // Moon: soft disc with a halo.
  float moonMu = dot( dir, uMoonDir );
  float moonDisc = smoothstep( 0.99965, 0.99975, moonMu );
  float moonHalo = pow( max( moonMu, 0.0 ), 600.0 ) * 0.35 + pow( max( moonMu, 0.0 ), 40.0 ) * 0.06;
  sky += uMoonDisc * ( moonDisc + moonHalo ) * smoothstep( -0.02, 0.04, y );
  // Sun disc (HDR on the composer path: it blooms).
  float sunDisc = smoothstep( 0.99985, 0.99993, mu );
  sky += uSunDisc * sunDisc * smoothstep( -0.03, 0.01, y );
  #ifndef SKY_SIMPLE
  // Clouds on the cloud layer plane above the camera (perspective towards the horizon).
  if ( y > 0.0 && uClouds.w > 0.0 ) {
    float t = ( ${CLOUD_LAYER_HEIGHT_M.toFixed(1)} ) / max( y, 0.03 );
    vec2 hit = cameraPosition.xz + dir.xz * t;
    float c = ronnageCloudDensity( hit, uClouds.xy, uClouds.z, uClouds.w, 4 );
    // Thinner towards the sun = lit side (cheap self-shadowing), thick cores darker.
    float toward = ronnageCloudDensity( hit + uSunDir.xz * 80.0, uClouds.xy, uClouds.z, uClouds.w, 2 );
    float lit = clamp( 0.62 + ( c - toward ) * 2.2, 0.0, 1.0 );
    vec3 cloud = mix( uCloudShade, uCloudLit, lit );
    cloud *= 1.0 - 0.22 * smoothstep( 0.6, 1.0, c );
    // Silver lining on thin edges near the sun.
    cloud += uGlow * pow( max( mu, 0.0 ), 10.0 ) * ( 1.0 - c ) * 1.4;
    float fade = smoothstep( 0.0, 0.12, y );
    sky = mix( sky, cloud, c * fade * 0.92 );
  }
  #endif
  sky = mix( horizonFog, sky, band );
  gl_FragColor = vec4( sky, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface SkyColors {
  zenith: Color;
  horizon: Color;
  fog: Color;
  scatter: Color;
  glow: Color;
  sunDisc: Color;
  moonDisc: Color;
  cloudLit: Color;
  cloudShade: Color;
}

export interface AtmosphereSky {
  readonly mesh: Mesh;
  /** Colours of this frame (linear, in the space of the current pass); edit in place. */
  readonly colors: SkyColors;
  setRadius(radius: number): void;
  follow(camera: Vector3): void;
  setSimple(simple: boolean): void;
  update(options: {
    sunDir: Vector3;
    moonDir: Vector3;
    scatterStrength: number;
    stars: number;
    timeS: number;
    cloudOffset: Vector2;
    cloudInvScale: number;
    cloudCoverage: number;
  }): void;
  dispose(): void;
}

export function createAtmosphereSky(): AtmosphereSky {
  const geometry = new SphereGeometry(1, 48, 24);
  const colors: SkyColors = {
    zenith: new Color(),
    horizon: new Color(),
    fog: new Color(),
    scatter: new Color(),
    glow: new Color(),
    sunDisc: new Color(),
    moonDisc: new Color(),
    cloudLit: new Color(),
    cloudShade: new Color(),
  };
  const cloudVec = new Float32Array(4);
  const uniforms: Record<string, IUniform> = {
    uClouds: { value: cloudVec },
    uZenith: { value: colors.zenith },
    uHorizon: { value: colors.horizon },
    uFog: { value: colors.fog },
    uScatter: { value: colors.scatter },
    uScatterStrength: { value: 0 },
    uGlow: { value: colors.glow },
    uSunDir: { value: new Vector3(0, 1, 0) },
    uSunDisc: { value: colors.sunDisc },
    uMoonDir: { value: new Vector3(0, -1, 0) },
    uMoonDisc: { value: colors.moonDisc },
    uStars: { value: 0 },
    uTime: { value: 0 },
    uCloudLit: { value: colors.cloudLit },
    uCloudShade: { value: colors.cloudShade },
  };
  const material = new ShaderMaterial({
    name: 'sky:atmosphere',
    uniforms,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    side: BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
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
    colors,
    setRadius(next) {
      radius = Math.max(next, 1);
      place(mesh.matrix.elements[12], mesh.matrix.elements[13], mesh.matrix.elements[14]);
    },
    follow(camera) {
      place(camera.x, camera.y, camera.z);
    },
    setSimple(simple) {
      const has = material.defines?.SKY_SIMPLE !== undefined;
      if (has === simple) return;
      material.defines = simple ? { SKY_SIMPLE: '' } : {};
      material.needsUpdate = true;
    },
    update(options) {
      (uniforms.uSunDir?.value as Vector3).copy(options.sunDir);
      (uniforms.uMoonDir?.value as Vector3).copy(options.moonDir);
      (uniforms.uScatterStrength as IUniform).value = options.scatterStrength;
      (uniforms.uStars as IUniform).value = options.stars;
      (uniforms.uTime as IUniform).value = options.timeS;
      cloudVec[0] = options.cloudOffset.x;
      cloudVec[1] = options.cloudOffset.y;
      cloudVec[2] = options.cloudInvScale;
      cloudVec[3] = options.cloudCoverage;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.removeFromParent();
    },
  };
}
