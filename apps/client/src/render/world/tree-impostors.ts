/**
 * M6.2 round 4 tree impostors (docs/milestones/M6.2.md §18.6): the far vegetation band draws every
 * tree as ONE camera-facing quad (2 triangles instead of ~320) cut from an atlas baked at load from
 * the kind's GLB far variants, so the far band keeps the painted GLB look (no procedural blob
 * crowns next to GLB trees) and the triangle budget drops by ~40 %.
 *
 * Atlas: `IMPOSTOR_VIEWS` horizontal views (columns) per variant row, one albedo and one normal
 * atlas (view-space normals of the capture camera). Kinds get fixed row blocks
 * (`IMPOSTOR_KIND_ROWS`). Drawing: a cylindrical billboard per tree turned to the camera; the two
 * captured views nearest to the camera's direction in the tree's own frame are blended; the normal
 * atlas is rotated back into world space and lit by three's Lambert model (sun, hemisphere, cloud
 * shadows, fog and received shadows like every other material). No wind.
 *
 * Near the character the model of the near set takes its place point by point (`plant-forms.ts`), so both have to look alike there:
 * the picture throws no shadow on itself, `OWN_SHADE` says where the crown would lie in its own.
 */
import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  OrthographicCamera,
  Scene,
  Uint32BufferAttribute,
  Vector3,
  WebGLRenderTarget,
  type Material,
  type Matrix4,
  type Texture,
  type Vector2,
  type WebGLRenderer,
} from 'three';
import type { ScatterKind } from '@ronnage/shared';
import type { AtmosphereUniforms } from '../atmosphere';
import type { SharedUniform } from '../atmosphere/types';
import { partsBounds, type TemplatePart } from './model-instances';
import {
  BUSH_LIGHT,
  GREEN_BUSH_M,
  PLANT_NEAR_PARS,
  PLANT_PRESENT_PARS,
  dropFar,
  greenLeaves,
  type NearCircles,
} from './plant-forms';
import { softenFoliage } from './south-look';

/** Captured views around the tree (columns of the atlas). */
export const IMPOSTOR_VIEWS = 8;
/** Edge of one atlas cell (px). */
export const IMPOSTOR_CELL_PX = 160;
/** Variant rows reserved per tree kind (first row of the kind's block). */
export const IMPOSTOR_KIND_ROWS: Readonly<Partial<Record<ScatterKind, number>>> = {
  tree_oak: 0,
  tree_pine: 3,
  tree_birch: 6,
  tree_twisted: 9,
  tree_dead: 12,
  bush: 15,
  reeds: 17,
};
/** The bush has two variants and the reeds one: they share the last block. */
const REEDS_ROW = 17;
/** M6.3: rows from here on are low plants, which the near set draws only near the camera (`wind.ts`). */
const IMPOSTOR_LOW_ROW = 15;
/** Rows per kind block and the atlas height in rows. */
export const IMPOSTOR_ROWS_PER_KIND = 3;
export const IMPOSTOR_ROWS = 18;
/** Margin around the captured tree (share of its size): no clipping, little mip bleeding. */
const IMPOSTOR_MARGIN = 0.06;
/** Alpha test of the impostor (the baked alpha is soft at the crown rim in the lower mips). */
const IMPOSTOR_ALPHA_TEST = 0.42;

/** From here on the plants stand on the coarse ground of the distance, whole at the second place (m). */
const COARSE_GROUND_M: readonly [number, number] = [50, 110];

/**
 * A crown lies partly in its own shadow, the picture of it does not: seen as an egg with its middle at `CROWN_MIDDLE` of the height, the side
 * away from the sun gets this share of the direct light (oak, pine, birch, twisted, dead, low plants), the change lies between the two cosines.
 * Measured against the near models in the morning, at noon and in the evening, from both sides.
 */
const OWN_SHADE = [0.15, 0.85, 0.6, 0.15, 1, 1] as const;
const OWN_SHADE_EDGE: readonly [number, number] = [-0.1, 0.65];
const CROWN_MIDDLE = 0.62;

/** One baked variant: its atlas row and its quad in the variant's fitted frame (m at scale 1). */
export interface ImpostorVariant {
  readonly row: number;
  /** Half width of the quad (largest horizontal radius from the pivot, with margin). */
  readonly halfWidth: number;
  readonly height: number;
  /** Bottom of the quad relative to the pivot. */
  readonly minY: number;
}

/** A loaded far look of one variant (parts and the fit matrix of the scatter's `KindLook`). */
export interface ImpostorSource {
  readonly parts: readonly TemplatePart[];
  readonly fit: Matrix4;
}

/** The quad of `parts` under `fit` (pivot-centred horizontally, with margin). Pure. */
export function impostorFrame(source: ImpostorSource): Omit<ImpostorVariant, 'row'> {
  const fitted = source.parts.map((part) => ({
    ...part,
    matrix: source.fit.clone().multiply(part.matrix),
  }));
  const box = partsBounds(fitted);
  if (box.isEmpty()) return { halfWidth: 1, height: 1, minY: 0 };
  const radius = Math.max(
    Math.abs(box.min.x),
    Math.abs(box.max.x),
    Math.abs(box.min.z),
    Math.abs(box.max.z),
    0.05,
  );
  const height = Math.max(box.max.y - box.min.y, 0.05);
  return {
    halfWidth: radius * (1 + IMPOSTOR_MARGIN),
    height: height * (1 + IMPOSTOR_MARGIN * 2),
    minY: box.min.y - height * IMPOSTOR_MARGIN,
  };
}

/** View angle of atlas column `k` (rad, around +Y; 0 = camera on +Z). */
export const impostorViewAngle = (k: number): number => (k / IMPOSTOR_VIEWS) * Math.PI * 2;

/** One far tree to draw as an impostor. */
export interface ImpostorInstance {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly scale: number;
  readonly shade: number;
  /** So much lower lies the coarse ground of the distance (m). */
  readonly drop: number;
  /** 0–1: the plants with the highest rank are left out first in the distance (`farShare`). */
  readonly rank: number;
  readonly variant: ImpostorVariant;
}

/**
 * Merged quads of `instances` (4 vertices each). `position` holds the base point of the tree (so
 * bounds and frustum culling see the real trees); the corner, quad size, row, yaw, drop and
 * rank travel in their own attributes. Null without instances. Pure.
 */
export function impostorGeometry(instances: readonly ImpostorInstance[]): BufferGeometry | null {
  if (instances.length === 0) return null;
  const n = instances.length;
  const positions = new Float32Array(n * 12);
  const corners = new Float32Array(n * 8);
  const data = new Float32Array(n * 16);
  const plants = new Float32Array(n * 12);
  const colors = new Float32Array(n * 12);
  const index = new Uint32Array(n * 6);
  let tallest = 0;
  const quad = [
    [-1, 0],
    [1, 0],
    [1, 1],
    [-1, 1],
  ] as const;
  instances.forEach((inst, i) => {
    const v = inst.variant;
    tallest = Math.max(
      tallest,
      (v.height + Math.abs(v.minY)) * inst.scale,
      v.halfWidth * inst.scale,
    );
    quad.forEach(([cx, cy], c) => {
      const k = i * 4 + c;
      positions.set([inst.x, inst.y, inst.z], k * 3);
      corners.set([cx, cy], k * 2);
      data.set(
        [v.halfWidth * inst.scale, v.height * inst.scale, v.minY * inst.scale, v.row],
        k * 4,
      );
      plants.set([inst.yaw, inst.drop, inst.rank], k * 3);
      colors.set([inst.shade, inst.shade, inst.shade], k * 3);
    });
    index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('impCorner', new Float32BufferAttribute(corners, 2));
  geometry.setAttribute('impData', new Float32BufferAttribute(data, 4));
  geometry.setAttribute('impPlant', new Float32BufferAttribute(plants, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(new Uint32BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  if (geometry.boundingSphere) geometry.boundingSphere.radius += tallest;
  return geometry;
}

const TAU = (Math.PI * 2).toFixed(6);

/** Vertex declarations, billboard and view selection (Lambert `onBeforeCompile`). */
const VERTEX_PARS = /* glsl */ `
attribute vec2 impCorner;
attribute vec4 impData;
// Yaw, drop to the coarse ground, rank.
attribute vec3 impPlant;
varying vec2 vImpUv0;
varying vec2 vImpUv1;
varying float vImpBlend;
varying vec3 vImpRight;
varying vec3 vImpFwd;
flat varying float vImpGreen;
flat varying float vImpOwn;
varying vec2 vImpAt;
flat varying float vImpGone;
const float IMP_OWN[ ${OWN_SHADE.length} ] = float[ ${OWN_SHADE.length} ]( ${OWN_SHADE.map((v) => v.toFixed(2)).join(', ')} );
${PLANT_NEAR_PARS}${PLANT_PRESENT_PARS}`;
const VERTEX_NORMAL = /* glsl */ `
vec3 impToCam = cameraPosition - position;
impToCam.y = 0.0;
float impLen = length(impToCam);
vec3 impFwd = impLen > 1e-4 ? impToCam / impLen : vec3(0.0, 0.0, 1.0);
vec3 impRight = vec3(impFwd.z, 0.0, -impFwd.x);
vImpFwd = impFwd;
vImpRight = impRight;
// View of the atlas: the camera's direction in the tree's own (yawed) frame.
float impAngle = atan(impFwd.x, impFwd.z) - impPlant.x;
float impS = fract(impAngle / ${TAU}) * ${IMPOSTOR_VIEWS.toFixed(1)};
float impK0 = floor(impS);
vImpBlend = impS - impK0;
float impK1 = mod(impK0 + 1.0, ${IMPOSTOR_VIEWS.toFixed(1)});
vec2 impCell = vec2(impCorner.x * 0.5 + 0.5, impCorner.y);
float impRow = (impData.w + impCell.y) / ${IMPOSTOR_ROWS.toFixed(1)};
vImpUv0 = vec2((impK0 + impCell.x) / ${IMPOSTOR_VIEWS.toFixed(1)}, impRow);
vImpUv1 = vec2((impK1 + impCell.x) / ${IMPOSTOR_VIEWS.toFixed(1)}, impRow);
vec3 objectNormal = impFwd;
`;
const VERTEX_BEGIN = /* glsl */ `
float impLow = step( ${(IMPOSTOR_LOW_ROW - 0.5).toFixed(1)}, impData.w );
vec3 transformed;
if ( impLow > 0.5 ) {
  // A bush lies back towards a high camera, or it is a flat strip from above. It is as high then as an egg of its size looks, and it
  // stands before the middle, or its lower edge is in the ground.
  vec3 impLook = normalize( cameraPosition - position );
  float impDown = clamp( impLook.y, 0.0, 1.0 );
  float impHigh = length( vec2( impData.y * sqrt( 1.0 - impDown * impDown ), 2.0 * impData.x * impDown ) );
  vImpFwd = impLook;
  transformed = position + vec3( 0.0, impData.z + 0.5 * impData.y, 0.0 ) + impRight * ( impCorner.x * impData.x )
    + impLook * ( impData.x * impDown ) + cross( impLook, impRight ) * ( ( impCorner.y - 0.5 ) * impHigh );
} else transformed = position + impRight * ( impCorner.x * impData.x ) + vec3( 0.0, impData.z + impCorner.y * impData.y, 0.0 );
vImpAt = impCorner;
float impDist = min( distance( position.xz, wNearAt.xy ), distance( position.xz, wNearAt.zw ) );
transformed.y -= impPlant.y * smoothstep( ${COARSE_GROUND_M[0].toFixed(1)}, ${COARSE_GROUND_M[1].toFixed(1)}, impDist );
// M6.3: every plant has an impostor (M4.17: in the whole zone); it goes as its near model comes, and in the distance some are left out.
vImpGone = 1.0 - plantPresent( impPlant.z, impDist, impLow ) * ( 1.0 - plantNear( position.xz, impLow ) );
vImpGreen = impData.w > ${(REEDS_ROW - 0.5).toFixed(1)} ? 0.0 : impLow * smoothstep( ${GREEN_BUSH_M.map((m) => m.toFixed(1)).join(', ')}, distance( position.xz, wNearAt.zw ) );
vImpOwn = IMP_OWN[ int( impData.w ) / ${IMPOSTOR_ROWS_PER_KIND} ];
if ( vImpGone >= 1.0 ) transformed = position;
`;
const FRAGMENT_PARS = /* glsl */ `
uniform sampler2D uImpAlbedo;
uniform sampler2D uImpNormal;
uniform vec3 uImpSun;
varying vec2 vImpUv0;
varying vec2 vImpUv1;
varying float vImpBlend;
varying vec3 vImpRight;
varying vec3 vImpFwd;
flat varying float vImpGreen;
flat varying float vImpOwn;
varying vec2 vImpAt;
flat varying float vImpGone;
`;
const FRAGMENT_MAP = /* glsl */ `
${dropFar('vImpGone')}
vec4 impA0 = texture2D(uImpAlbedo, vImpUv0);
vec4 impA1 = texture2D(uImpAlbedo, vImpUv1);
vec4 impAlbedo = mix(impA0, impA1, vImpBlend);
// Colour from whichever view covers the pixel (no dark fringe where one view is empty).
impAlbedo.rgb = (impA0.rgb * impA0.a * (1.0 - vImpBlend) + impA1.rgb * impA1.a * vImpBlend) / max(impA0.a * (1.0 - vImpBlend) + impA1.a * vImpBlend, 1e-3);
${greenLeaves('impAlbedo', 'vImpGreen', 1 / BUSH_LIGHT)}
diffuseColor *= impAlbedo;
`;
const FRAGMENT_NORMAL = /* glsl */ `
vec4 impN0 = texture2D(uImpNormal, vImpUv0);
vec4 impN1 = texture2D(uImpNormal, vImpUv1);
vec3 impN = (impN0.a + impN1.a > 0.0)
  ? (impN0.rgb * impN0.a * (1.0 - vImpBlend) + impN1.rgb * impN1.a * vImpBlend) / max(impN0.a * (1.0 - vImpBlend) + impN1.a * vImpBlend, 1e-3)
  : vec3(0.5, 0.5, 1.0);
impN = impN * 2.0 - 1.0;
vec3 impWorldN = normalize(vImpRight * impN.x + cross(vImpFwd, vImpRight) * impN.y + vImpFwd * impN.z);
// A low shrub takes the light of the sky as the meadow around it.
impWorldN = normalize(impWorldN + vec3(0.0, 1.1 * vImpGreen, 0.0));
normal = normalize((viewMatrix * vec4(impWorldN, 0.0)).xyz);
`;

const FRAGMENT_OWN_SHADE = /* glsl */ `
if ( vImpOwn < 1.0 ) {
  vec3 impOut = vec3( vImpAt.x, ( vImpAt.y - ${CROWN_MIDDLE} ) / ${(1 - CROWN_MIDDLE).toFixed(2)}, 0.0 );
  impOut.z = sqrt( max( 0.0, 1.0 - dot( impOut.xy, impOut.xy ) ) );
  float impLit = dot( normalize( vImpRight * impOut.x + vec3( 0.0, impOut.y, 0.0 ) + vImpFwd * impOut.z ), uImpSun );
  // The stem stands below the crown, and the moon throws no shadows.
  float impOpen = max( uSouthNight, 1.0 - smoothstep( 0.2, 0.4, vImpAt.y ) );
  reflectedLight.directDiffuse *= mix( vImpOwn, 1.0, max( impOpen, smoothstep( ${OWN_SHADE_EDGE.map((v) => v.toFixed(2)).join(', ')}, impLit ) ) );
}
#include <aomap_fragment>
`;

/** The impostor atlas of a scatter layer (null without a renderer: tests, before the first frame). */
export interface ImpostorAtlas {
  readonly material: MeshLambertMaterial;
  /** Bakes the far variants of `kind` into its rows once; null when the kind has no row block. */
  bake(kind: ScatterKind, sources: readonly ImpostorSource[]): readonly ImpostorVariant[] | null;
  /** Baked variants of a kind (null = not baked). */
  variantsOf(kind: ScatterKind): readonly ImpostorVariant[] | null;
  dispose(): void;
}

function bakeTarget(width: number, height: number): WebGLRenderTarget {
  const target = new WebGLRenderTarget(width, height, {
    depthBuffer: true,
    generateMipmaps: true,
    minFilter: LinearMipmapLinearFilter,
    magFilter: LinearFilter,
  });
  target.texture.name = 'scatter:impostor';
  return target;
}

export function createImpostorAtlas(
  renderer: WebGLRenderer | null,
  look: {
    readonly uniforms: AtmosphereUniforms;
    /** Where the near models take over (`mergedVegetationMaterial`). */
    readonly circles: NearCircles;
    /** Density of the preset and the end of its view (m). */
    readonly thin: SharedUniform<Vector2>;
  },
): ImpostorAtlas | null {
  if (!renderer) return null;
  const width = IMPOSTOR_CELL_PX * IMPOSTOR_VIEWS;
  const height = IMPOSTOR_CELL_PX * IMPOSTOR_ROWS;
  const albedo = bakeTarget(width, height);
  const normals = bakeTarget(width, height);
  const baked = new Map<ScatterKind, readonly ImpostorVariant[]>();
  const material = new MeshLambertMaterial({
    vertexColors: true,
    alphaTest: IMPOSTOR_ALPHA_TEST,
  });
  material.name = 'scatter:impostor';
  material.customProgramCacheKey = () => 'scatter-impostor';
  const textures = {
    uImpAlbedo: { value: albedo.texture },
    uImpNormal: { value: normals.texture },
  };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uImpAlbedo = textures.uImpAlbedo;
    shader.uniforms.uImpNormal = textures.uImpNormal;
    shader.uniforms.wNearAt = look.circles.at;
    shader.uniforms.wNearReach = look.circles.reach;
    shader.uniforms.wThin = look.thin;
    shader.uniforms.uImpSun = look.uniforms.uSunDirection;
    softenFoliage(shader, look.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <beginnormal_vertex>', VERTEX_NORMAL)
      .replace('#include <begin_vertex>', VERTEX_BEGIN);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace('#include <map_fragment>', FRAGMENT_MAP)
      .replace('#include <normal_fragment_maps>', FRAGMENT_NORMAL)
      .replace('#include <aomap_fragment>', FRAGMENT_OWN_SHADE);
  };

  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, 0, 0.1, 100);
  const lookAt = new Vector3();
  const clear = new Color();
  /** Bake materials per source material: unlit albedo and packed view-space normals. */
  const bakeMaterials = new Map<Material, { albedo: Material; normal: Material }>();
  const bakeMaterialsOf = (source: Material) => {
    let pair = bakeMaterials.get(source);
    if (pair) return pair;
    const src = source as Material & {
      map?: Texture | null;
      color?: Color;
      vertexColors?: boolean;
    };
    const alphaTest = src.map ? Math.max(source.alphaTest, 0.45) : 0;
    const albedoMaterial = new MeshBasicMaterial({
      map: src.map ?? null,
      color: src.color ? src.color.clone() : new Color(1, 1, 1),
      vertexColors: src.vertexColors ?? false,
      alphaTest,
      side: DoubleSide,
      fog: false,
    });
    const normalMaterial = new MeshLambertMaterial({
      map: src.map ?? null,
      alphaTest,
      side: DoubleSide,
      fog: false,
    });
    normalMaterial.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        'gl_FragColor = vec4(normalize(normal) * 0.5 + 0.5, 1.0);',
      );
    };
    normalMaterial.customProgramCacheKey = () => 'impostor-bake-normal';
    pair = { albedo: albedoMaterial, normal: normalMaterial };
    bakeMaterials.set(source, pair);
    return pair;
  };

  const renderCells = (
    sources: readonly ImpostorSource[],
    frames: ReadonlyArray<Omit<ImpostorVariant, 'row'>>,
    firstRow: number,
  ) => {
    const previousTarget = renderer.getRenderTarget();
    const previousClear = renderer.getClearColor(clear).getHex();
    const previousAlpha = renderer.getClearAlpha();
    const previousAutoClear = renderer.autoClear;
    const previousShadows = renderer.shadowMap.autoUpdate;
    renderer.autoClear = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.setClearColor(0x000000, 0);
    sources.forEach((source, v) => {
      const frame = frames[v] as Omit<ImpostorVariant, 'row'>;
      const meshes = source.parts.map((part) => {
        const partMaterial = (
          Array.isArray(part.material) ? part.material[0] : part.material
        ) as Material;
        const mesh = new Mesh<BufferGeometry, Material>(
          part.geometry,
          bakeMaterialsOf(partMaterial).albedo,
        );
        mesh.userData.impostorSource = partMaterial;
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(source.fit).multiply(part.matrix);
        mesh.matrixWorld.copy(mesh.matrix);
        mesh.frustumCulled = false;
        return mesh;
      });
      for (const mesh of meshes) scene.add(mesh);
      const r = frame.halfWidth;
      camera.left = -r;
      camera.right = r;
      camera.bottom = 0;
      camera.top = frame.height;
      camera.near = 0.1;
      camera.far = r * 4 + 20;
      camera.updateProjectionMatrix();
      const row = firstRow + v;
      for (let k = 0; k < IMPOSTOR_VIEWS; k++) {
        const angle = impostorViewAngle(k);
        const distance = r * 2 + 10;
        camera.position.set(Math.sin(angle) * distance, frame.minY, Math.cos(angle) * distance);
        lookAt.set(0, frame.minY, 0);
        camera.lookAt(lookAt);
        camera.updateMatrixWorld(true);
        for (const [target, pass] of [
          [albedo, 'albedo'],
          [normals, 'normal'],
        ] as const) {
          for (const mesh of meshes)
            mesh.material = bakeMaterialsOf(mesh.userData.impostorSource as Material)[pass];
          target.viewport.set(
            k * IMPOSTOR_CELL_PX,
            row * IMPOSTOR_CELL_PX,
            IMPOSTOR_CELL_PX,
            IMPOSTOR_CELL_PX,
          );
          target.scissor.copy(target.viewport);
          target.scissorTest = true;
          renderer.setRenderTarget(target);
          renderer.clear(true, true, false);
          renderer.render(scene, camera);
        }
      }
      for (const mesh of meshes) scene.remove(mesh);
    });
    albedo.scissorTest = false;
    normals.scissorTest = false;
    renderer.setRenderTarget(previousTarget);
    renderer.setClearColor(previousClear, previousAlpha);
    renderer.autoClear = previousAutoClear;
    renderer.shadowMap.autoUpdate = previousShadows;
  };

  // M6.7: the atlas lives on the GPU only. When the browser takes the picture away, it is painted again after the return
  // (three's own listener comes first), else every far tree is gone.
  const painted: (() => void)[] = [];
  const onContextRestored = () => {
    for (const paint of painted) paint();
  };
  renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

  return {
    material,
    bake(kind, sources) {
      const done = baked.get(kind);
      if (done) return done;
      const firstRow = IMPOSTOR_KIND_ROWS[kind];
      if (firstRow === undefined || sources.length === 0) return null;
      const next = Math.min(
        firstRow + IMPOSTOR_ROWS_PER_KIND,
        IMPOSTOR_ROWS,
        ...Object.values(IMPOSTOR_KIND_ROWS).filter((row) => row > firstRow),
      );
      const usable = sources.slice(0, next - firstRow);
      const frames = usable.map(impostorFrame);
      try {
        renderCells(usable, frames, firstRow);
      } catch {
        return null;
      }
      painted.push(() => renderCells(usable, frames, firstRow));
      const variants = frames.map((frame, v) => ({ ...frame, row: firstRow + v }));
      baked.set(kind, variants);
      return variants;
    },
    variantsOf: (kind) => baked.get(kind) ?? null,
    dispose() {
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      albedo.dispose();
      normals.dispose();
      material.dispose();
      for (const pair of bakeMaterials.values()) {
        pair.albedo.dispose();
        pair.normal.dispose();
      }
    },
  };
}
