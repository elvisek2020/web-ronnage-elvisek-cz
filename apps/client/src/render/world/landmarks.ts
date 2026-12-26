/**
 * M6.2 landmarks readable from afar (docs/milestones/M6.2.md §10.4, bible §11.2): waystone light
 * beams (turquoise once discovered), the ember beacon of the Black Watch, the glow of the Ash
 * Cauldron, and far silhouettes of the giant fir, the fortress towers, the stag statue and
 * the great arch, all up to `quality.landmarkViewM`. Few draw calls: one instanced mesh for every
 * beam, one silhouette mesh per landmark (only drawn beyond `SILHOUETTE_NEAR_M`), sprites for the
 * glows. The night light of the beacon registers with W4's pool.
 */
import type { MapProp, WorldGuideArea, ZoneScene } from '@ronnage/content-schema';
import {
  AdditiveBlending,
  Color,
  CylinderGeometry,
  DataTexture,
  DoubleSide,
  Euler,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearFilter,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Quaternion,
  RGBAFormat,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  UnsignedByteType,
  Vector3,
  type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AtmosphereUniforms } from '../atmosphere';
import { propPrimitives, propSize, type HeightAt } from '../props';
import { createCraterEmbers, type CraterEmbers } from './crater-embers';
import { TERRAIN_CRATER, TERRAIN_CRATER_NET, bakeCraterNet } from './crater-net';

/** Silhouettes are drawn only beyond this camera distance (the real prop is crisp nearer). */
export const SILHOUETTE_NEAR_M = 220;
/** Height of a waystone beam (m). Round 2: 35 (was 70: five 70 m beams cluttered every vista). */
export const BEAM_HEIGHT_M = 35;
/** Round 2: beams fade out between these camera distances (m); undiscovered ones show only
 * within `UNDISCOVERED_BEAM_M` (or at night). */
// Round 3: [120, 300] (was [250, 450]): beams no longer cut through every vista composition.
export const BEAM_FADE_M: readonly [number, number] = [120, 300];
export const UNDISCOVERED_BEAM_M = 150;
/** Round 3: 0.3 (was 0.55): a slim pillar of light, not a column. */
const BEAM_RADIUS_M = 0.3;
const DISCOVERED = new Color(0x56e6d2);
/** Round 3: daylight colour of discovered beams (linear). */
const DAY_BEAM = new Color(0xffe2a8);
const glslVec3Of = (c: Color): string =>
  `vec3( ${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)} )`;
/** Duration of a waystone awakening flare (s). */
export const AWAKENING_S = 4;
const UNDISCOVERED = new Color(0x8c9aa6);
/** M6.1: all stones answer for this long (s): beams this much taller and wider, seen across the zone. */
export const STONE_CALL_S = 7;
const CALL_TALLER = 3;
/** Deeper than the beam of a single stone: it must stay turquoise against a bright sky. */
const CALL_COLOR = new Color(0x18d2bd);
const CALL_WIDER = 9;
/** M6.1: how long the beacon of the watch flares when it changes its colour (s). */
const BEACON_FLARE_S = 5;
/** R2.4: on the top of the rock the camera flies beside the tower: from here on the glow thins out, nearer it would lie over all of the picture (m). */
const BEACON_GLOW_FROM_M = [9, 30] as const;
/** M6.1: halo, core and night light of the beacon: ember, and turquoise once it is lit. */
const BEACON_EMBER = { halo: 0xff7a24, core: 0xffd27a, light: 0xff8a3a } as const;
const BEACON_LIT = { halo: 0x2fe0cc, core: 0xd6fff4, light: 0x56e6d2 } as const;

/** Strength 0–1–0 of the call of the stones `elapsedS` after it began. Pure. */
export function stoneCallLevel(elapsedS: number): number {
  if (!(elapsedS > 0) || elapsedS >= STONE_CALL_S) return 0;
  const smooth = (x: number) => x * x * (3 - 2 * x);
  return Math.min(
    smooth(Math.min(1, elapsedS / 1.6)),
    smooth(Math.min(1, (STONE_CALL_S - elapsedS) / 2.4)),
  );
}

/** Landmark props that get a far silhouette (`tree_giant` always, the rest when large). */
export function isLandmarkProp(prop: MapProp): boolean {
  const size = propSize(prop);
  switch (prop.model) {
    case 'tree_giant':
    case 'statue_stag':
      return true;
    case 'fortress_tower':
      return size.height >= 14;
    case 'ruin_arch':
      return size.height >= 12;
    default:
      return false;
  }
}

/** Radial glow texture (white, alpha falls off smoothly), built without a canvas. */
export function glowTexture(size = 64): DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const dx = (i + 0.5) / size - 0.5;
      const dz = (j + 0.5) / size - 0.5;
      const r = Math.min(Math.hypot(dx, dz) * 2, 1);
      const a = Math.pow(1 - r, 2.2);
      const k = (j * size + i) * 4;
      data[k] = 255;
      data[k + 1] = 255;
      data[k + 2] = 255;
      data[k + 3] = Math.round(a * 255);
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const BEAM_VERTEX = /* glsl */ `
varying float vBeamV;
varying vec3 vBeamWorld;
varying vec3 vBeamNormal;
varying vec3 vBeamColor;
varying float vBeamSeed;
attribute float beamDiscovered;
varying float vBeamDiscovered;
uniform float uBeamCall;
void main() {
  vBeamDiscovered = beamDiscovered;
  vec3 grown = position * vec3( 1.0 + uBeamCall * ${CALL_WIDER.toFixed(1)}, 1.0 + uBeamCall * ${CALL_TALLER.toFixed(1)}, 1.0 + uBeamCall * ${CALL_WIDER.toFixed(1)} );
  vec4 world = modelMatrix * instanceMatrix * vec4( grown, 1.0 );
  vBeamWorld = world.xyz;
  vBeamV = position.y;
  vBeamNormal = normalize( mat3( modelMatrix * instanceMatrix ) * vec3( position.x, 0.0, position.z ) );
  #ifdef USE_INSTANCING_COLOR
    vBeamColor = instanceColor;
  #else
    vBeamColor = vec3( 1.0 );
  #endif
  vBeamSeed = fract( instanceMatrix[ 3 ].x * 0.137 + instanceMatrix[ 3 ].z * 0.071 );
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const BEAM_FRAGMENT = /* glsl */ `
uniform float uBeamTime;
uniform float uBeamNight;
uniform float uBeamFar;
uniform float uBeamCall;
varying float vBeamV;
varying vec3 vBeamWorld;
varying vec3 vBeamNormal;
varying vec3 vBeamColor;
varying float vBeamSeed;
varying float vBeamDiscovered;
void main() {
  vec3 toCamera = cameraPosition - vBeamWorld;
  float dist = length( toCamera );
  float facing = abs( dot( normalize( vBeamNormal ), toCamera / max( dist, 1e-3 ) ) );
  float core = pow( facing, 2.2 );
  // Round 3: a stronger fade with height ((1 − v)^2.4, was ^1.7).
  float fade = pow( 1.0 - vBeamV, 2.4 ) * smoothstep( 0.0, 0.025, vBeamV );
  float pulse = 0.78 + 0.22 * sin( uBeamTime * 1.7 + vBeamSeed * 6.2831 - vBeamV * 9.0 );
  // Round 2: no far boost; beams fade out with distance (a waypoint nearby, not debug lines in
  // every vista), undiscovered stones only show close by or at night.
  float far = ( 1.0 - smoothstep( ${BEAM_FADE_M[0].toFixed(1)}, ${BEAM_FADE_M[1].toFixed(1)}, dist ) ) * ( 1.0 - smoothstep( uBeamFar * 0.85, uBeamFar, dist ) );
  float undiscovered = max( 1.0 - smoothstep( ${(UNDISCOVERED_BEAM_M * 0.8).toFixed(1)}, ${UNDISCOVERED_BEAM_M.toFixed(1)}, dist ), uBeamNight );
  far *= mix( undiscovered, 1.0, vBeamDiscovered );
  // Up close the beam steps back (a soft shimmer around the stone, never a wall of light).
  float near = 0.1 + 0.9 * smoothstep( 15.0, 90.0, dist );
  // Round 3: quieter by day (0.24, was 0.36) and dimmed with distance like the haze (the additive
  // beam is not fogged), so beams mark the stones without cutting through every composition.
  float alpha = core * fade * pulse * ( 0.24 + 0.52 * uBeamNight ) * far * near * exp( - dist / 220.0 );
  // M6.1: the stones answer: seen across the zone, turquoise also by day.
  alpha = max( alpha, core * fade * pulse * uBeamCall * ( 1.5 - 0.8 * uBeamNight ) * exp( - dist / 1600.0 ) );
  // Round 3: discovered beams are pale gold in daylight (warm palettes), turquoise at night.
  vec3 beamColor = mix( mix( ${glslVec3Of(DAY_BEAM)}, vBeamColor, uBeamNight ), vBeamColor, 1.0 - vBeamDiscovered );
  beamColor = mix( beamColor, ${glslVec3Of(CALL_COLOR)}, min( 1.0, uBeamCall * 2.0 ) );
  gl_FragColor = vec4( beamColor * alpha, 1.0 );
}
`;

export interface LandmarkQuality {
  readonly landmarkViewM: number;
}

export interface Landmarks {
  readonly group: Group;
  setQuality(quality: LandmarkQuality): void;
  /**
   * Waystones the own character has discovered, by position (the beam of a `waystone` prop within
   * 2 m turns turquoise); null = all of them (photo mode, before `discoveries` arrives).
   */
  setDiscovered(points: ReadonlyArray<{ x: number; z: number }> | null): void;
  /**
   * The waystone at (x, z) awakens (just discovered): its beam turns turquoise, flares up wide and
   * bright and settles over `AWAKENING_S` seconds. No-op without a stone there.
   */
  awaken(x: number, z: number): void;
  /** M6.1: the beacon burns turquoise (the own character lit it) or ember; a change while playing flares. */
  setBeacon(lit: boolean): void;
  /** M6.1: the beams of all stones answer for `STONE_CALL_S`. */
  callStones(): void;
  /** Once per frame with the camera position. */
  update(camera: Vector3): void;
  dispose(): void;
}

export interface LandmarkOptions {
  readonly uniforms: AtmosphereUniforms;
  /** Zone areas (world guide): `black_watch` places the beacon, `ash_cauldron` the glow. */
  readonly areas: readonly WorldGuideArea[];
  /** W4's night light registration (no-op without). */
  readonly registerNightLight?: (
    x: number,
    y: number,
    z: number,
    color: number,
    intensity: number,
  ) => () => void;
}

function inside(area: WorldGuideArea, x: number, z: number): boolean {
  const r = area.rect;
  return x >= r.x && z >= r.z && x <= r.x + r.width && z <= r.z + r.depth;
}

/** Merged silhouette geometry of one landmark prop (its procedural model, world placed). */
function silhouetteGeometry(prop: MapProp, index: number, y: number): BufferGeometry | null {
  const parts = propPrimitives(prop, index);
  if (parts.length === 0) return null;
  const world = new Matrix4().compose(
    new Vector3(prop.x, y, prop.z),
    new Quaternion().setFromEuler(new Euler(0, prop.rot, 0)),
    new Vector3(1.015, 1.015, 1.015),
  );
  const pieces: BufferGeometry[] = [];
  for (const part of parts) {
    const source = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry;
    const geometry = source.clone();
    for (const name of Object.keys(geometry.attributes)) {
      if (name !== 'position') geometry.deleteAttribute(name);
    }
    geometry.applyMatrix4(world);
    geometry.computeVertexNormals();
    const count = geometry.getAttribute('position').count;
    const color = new Color(part.color);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    pieces.push(geometry);
    if (source !== part.geometry) source.dispose();
    part.geometry.dispose();
  }
  const merged = mergeGeometries(pieces, false);
  for (const piece of pieces) piece.dispose();
  merged?.computeBoundingSphere();
  return merged;
}

/** The floor of the ash cauldron (m), its halo over the rim and the camera distances where that begins. */
const CRATER_FLOOR_M = 36;
const CRATER_HALO_Y_M = 46;
const CRATER_HALO_FROM_M: readonly [number, number] = [130, 260];

export function createLandmarks(
  scene: ZoneScene,
  heightAt: HeightAt,
  options: LandmarkOptions,
): Landmarks {
  const group = new Group();
  group.name = 'landmarks';
  const texture = glowTexture();
  const disposers: Array<() => void> = [];
  let landmarkViewM = 1200;

  // --- waystone beams -------------------------------------------------------------------------
  const stones = scene.props.filter((prop) => prop.model === 'waystone');
  const beamGeometry = new CylinderGeometry(
    BEAM_RADIUS_M,
    BEAM_RADIUS_M * 0.55,
    1,
    12,
    1,
    true,
  ).translate(0, 0.5, 0);
  const beamUniforms = {
    uBeamTime: { value: 0 },
    uBeamNight: { value: 0 },
    uBeamFar: { value: 1200 },
    uBeamCall: { value: 0 },
  };
  const beamMaterial = new ShaderMaterial({
    vertexShader: BEAM_VERTEX,
    fragmentShader: BEAM_FRAGMENT,
    uniforms: beamUniforms,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  });
  beamMaterial.name = 'landmarks:beam';
  let beams: InstancedMesh | null = null;
  const beamDiscovered = new InstancedBufferAttribute(
    new Float32Array(Math.max(stones.length, 1)).fill(1),
    1,
  );
  if (stones.length > 0) {
    beams = new InstancedMesh(beamGeometry, beamMaterial, stones.length);
    beams.name = 'landmarks:beams';
    beamGeometry.setAttribute('beamDiscovered', beamDiscovered);
    const matrix = new Matrix4();
    stones.forEach((stone, i) => {
      const y = heightAt(stone.x, stone.z) + propSize(stone).height * 0.9;
      matrix.compose(
        new Vector3(stone.x, y, stone.z),
        new Quaternion(),
        new Vector3(1, BEAM_HEIGHT_M, 1),
      );
      beams?.setMatrixAt(i, matrix);
      beams?.setColorAt(i, DISCOVERED);
    });
    beams.instanceMatrix.needsUpdate = true;
    if (beams.instanceColor) beams.instanceColor.needsUpdate = true;
    beams.computeBoundingSphere();
    beams.frustumCulled = false;
    beams.renderOrder = 3;
    group.add(beams);
  }
  // Round 1: every waystone's runes light the ground around it at night (a cool pool of light on
  // the town square instead of an unlit post; the atmosphere's pool picks the nearest sources).
  for (const stone of stones) {
    const y = heightAt(stone.x, stone.z) + propSize(stone).height * 0.6;
    const remove = options.registerNightLight?.(stone.x, y, stone.z, 0x6fe8dc, 7);
    if (remove) disposers.push(remove);
  }

  // --- glows: the Black Watch beacon and the Ash Cauldron ----------------------------------------
  const glows: Array<{
    sprite: Sprite;
    base: number;
    opacity: number;
    flicker: number;
    seed: number;
  }> = [];
  const addGlow = (
    x: number,
    y: number,
    z: number,
    color: number,
    size: number,
    opacity: number,
    flicker: number,
  ) => {
    const material = new SpriteMaterial({
      map: texture,
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      blending: AdditiveBlending,
      fog: false,
    });
    const sprite = new Sprite(material);
    sprite.position.set(x, y, z);
    sprite.scale.setScalar(size);
    sprite.renderOrder = 3;
    group.add(sprite);
    glows.push({ sprite, base: size, opacity, flicker, seed: x * 0.13 + z * 0.07 });
  };
  let beacon: {
    x: number;
    y: number;
    z: number;
    glows: typeof glows;
    darken: (() => void) | null;
  } | null = null;
  let beaconLit = false;
  /** Null until the first `update`: what is known before the first picture is no event. */
  let beaconFlareS: number | null = null;
  let drawn = false;
  let callS: number | null = null;
  const watch = options.areas.find((area) => area.id === 'black_watch');
  if (watch) {
    // The tallest fortress tower inside the Black Watch carries the beacon.
    let top: MapProp | null = null;
    for (const prop of scene.props) {
      if (prop.model !== 'fortress_tower' || !inside(watch, prop.x, prop.z)) continue;
      if (!top || propSize(prop).height > propSize(top).height) top = prop;
    }
    const x = top ? top.x : watch.rect.x + watch.rect.width / 2;
    const z = top ? top.z : watch.rect.z + watch.rect.depth / 2;
    const y = heightAt(x, z) + (top ? propSize(top).height + 2.5 : 30);
    addGlow(x, y, z, BEACON_EMBER.halo, 14, 0.95, 0.18);
    addGlow(x, y, z, BEACON_EMBER.core, 4.5, 1, 0.3);
    beacon = { x, y, z, glows: glows.slice(-2), darken: null };
    beacon.darken = options.registerNightLight?.(x, y, z, BEACON_EMBER.light, 14) ?? null;
    disposers.push(() => beacon?.darken?.());
  }
  let sparks: CraterEmbers | null = null;
  let craterHalo: (typeof glows)[number] | null = null;
  const cauldron = options.areas.find((area) => area.id === 'ash_cauldron');
  if (cauldron) {
    const x = cauldron.rect.x + cauldron.rect.width / 2;
    const z = cauldron.rect.z + cauldron.rect.depth / 2;
    const y = heightAt(x, z);
    // M4.17: light on the floor; the halo hangs over the rim and is for those who look from afar only.
    TERRAIN_CRATER.value.set(x, z, CRATER_FLOOR_M);
    const net = bakeCraterNet();
    TERRAIN_CRATER_NET.value = net;
    disposers.push(() => {
      TERRAIN_CRATER.value.set(0, 0, 0);
      if (TERRAIN_CRATER_NET.value === net) TERRAIN_CRATER_NET.value = null;
      net.dispose();
    });
    addGlow(x, y + CRATER_HALO_Y_M, z, 0xff7a2a, 44, 0.4, 0.08);
    craterHalo = glows[glows.length - 1] ?? null;
    sparks = createCraterEmbers(x, z, CRATER_FLOOR_M - 2, heightAt);
    group.add(sparks.points);
  }

  // --- far silhouettes ------------------------------------------------------------------------
  const silhouettes: Array<{ mesh: Mesh; x: number; z: number }> = [];
  const silhouetteMaterial = new MeshLambertMaterial({
    vertexColors: true,
    flatShading: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  silhouetteMaterial.name = 'landmarks:silhouette';
  // Round 1: silhouettes take the ordinary distance/height-ordered fog (no fog cap).
  scene.props.forEach((prop, index) => {
    if (!isLandmarkProp(prop)) return;
    const geometry = silhouetteGeometry(prop, index, heightAt(prop.x, prop.z) - 0.05);
    if (!geometry) return;
    const mesh = new Mesh(geometry, silhouetteMaterial);
    mesh.name = `landmarks:silhouette:${prop.model}`;
    mesh.visible = false;
    group.add(mesh);
    silhouettes.push({ mesh, x: prop.x, z: prop.z });
  });

  const discoveredColor = (discovered: boolean) => (discovered ? DISCOVERED : UNDISCOVERED);
  let awakening: { index: number; startS: number } | null = null;
  const flareMatrix = new Matrix4();
  const flarePosition = new Vector3();
  const flareRotation = new Quaternion();
  const flareScale = new Vector3();
  const flareColor = new Color();

  return {
    group,
    setQuality(quality) {
      landmarkViewM = quality.landmarkViewM;
      beamUniforms.uBeamFar.value = landmarkViewM;
    },
    setDiscovered(points) {
      if (!beams) return;
      stones.forEach((stone, i) => {
        const discovered =
          points === null ||
          points.some((point) => Math.hypot(point.x - stone.x, point.z - stone.z) <= 2);
        beams?.setColorAt(i, discoveredColor(discovered));
        beamDiscovered.setX(i, discovered ? 1 : 0);
      });
      beamDiscovered.needsUpdate = true;
      if (beams.instanceColor) beams.instanceColor.needsUpdate = true;
    },
    awaken(x, z) {
      const index = stones.findIndex((stone) => Math.hypot(stone.x - x, stone.z - z) <= 2);
      if (index < 0 || !beams) return;
      awakening = { index, startS: performance.now() / 1000 };
      beams.setColorAt(index, DISCOVERED);
      beamDiscovered.setX(index, 1);
      beamDiscovered.needsUpdate = true;
    },
    setBeacon(lit) {
      if (!beacon || lit === beaconLit) return;
      beaconLit = lit;
      const look = lit ? BEACON_LIT : BEACON_EMBER;
      const [halo, core] = beacon.glows;
      halo?.sprite.material.color.set(look.halo);
      core?.sprite.material.color.set(look.core);
      beacon.darken?.();
      const { x, y, z } = beacon;
      beacon.darken = options.registerNightLight?.(x, y, z, look.light, 14) ?? null;
      if (drawn && lit) beaconFlareS = performance.now() / 1000;
    },
    callStones() {
      callS = performance.now() / 1000;
    },
    update(camera) {
      drawn = true;
      const time = options.uniforms.uTime.value;
      const night = options.uniforms.uNightLights.value;
      if (callS !== null) {
        const elapsed = performance.now() / 1000 - callS;
        beamUniforms.uBeamCall.value = stoneCallLevel(elapsed);
        if (elapsed >= STONE_CALL_S) callS = null;
      }
      let flare = 0;
      if (beaconFlareS !== null) {
        const t = (performance.now() / 1000 - beaconFlareS) / BEACON_FLARE_S;
        if (t >= 1) beaconFlareS = null;
        else flare = (1 - t) * (1 - t) * 1.8;
      }
      if (awakening && beams) {
        // Flare: wider and brighter, easing back to the resting beam.
        const t = performance.now() / 1000 - awakening.startS;
        const k = t >= AWAKENING_S ? 0 : Math.pow(1 - t / AWAKENING_S, 2);
        const stone = stones[awakening.index] as MapProp;
        const y = heightAt(stone.x, stone.z) + propSize(stone).height * 0.9;
        beams.setMatrixAt(
          awakening.index,
          flareMatrix.compose(
            flarePosition.set(stone.x, y, stone.z),
            flareRotation,
            flareScale.set(1 + 3 * k, BEAM_HEIGHT_M * (1 + 0.5 * k), 1 + 3 * k),
          ),
        );
        beams.setColorAt(awakening.index, flareColor.copy(DISCOVERED).multiplyScalar(1 + 4 * k));
        beams.instanceMatrix.needsUpdate = true;
        if (beams.instanceColor) beams.instanceColor.needsUpdate = true;
        if (k === 0) awakening = null;
      }
      beamUniforms.uBeamTime.value = time;
      beamUniforms.uBeamNight.value = night;
      sparks?.update(time, camera);
      for (const glow of glows) {
        const k =
          1 +
          Math.sin(time * 7.1 + glow.seed) * glow.flicker * 0.6 +
          Math.sin(time * 12.7 + glow.seed * 2) * glow.flicker * 0.4;
        const isBeacon = beacon?.glows.includes(glow) === true;
        const own = isBeacon ? 1 + flare : 1;
        glow.sprite.scale.setScalar(glow.base * k * own * (0.85 + 0.3 * night));
        const distance = camera.distanceTo(glow.sprite.position);
        if (isBeacon) {
          const [near, far] = BEACON_GLOW_FROM_M;
          glow.sprite.material.opacity =
            glow.opacity * Math.min(Math.max((distance - near) / (far - near), 0), 1) ** 2;
        }
        glow.sprite.visible = distance <= landmarkViewM * 1.1;
        if (glow === craterHalo) {
          const [near, far] = CRATER_HALO_FROM_M;
          const seen = Math.min(Math.max((distance - near) / (far - near), 0), 1);
          glow.sprite.material.opacity = (0.22 + 0.2 * night) * seen;
          if (seen === 0) glow.sprite.visible = false;
        }
      }
      for (const entry of silhouettes) {
        const d = Math.hypot(camera.x - entry.x, camera.z - entry.z);
        entry.mesh.visible = d > SILHOUETTE_NEAR_M && d <= landmarkViewM;
      }
    },
    dispose() {
      for (const remove of disposers) remove();
      sparks?.dispose();
      beams?.dispose();
      beamGeometry.dispose();
      beamMaterial.dispose();
      for (const glow of glows) glow.sprite.material.dispose();
      for (const entry of silhouettes) entry.mesh.geometry.dispose();
      silhouetteMaterial.dispose();
      texture.dispose();
      group.removeFromParent();
    },
  };
}
