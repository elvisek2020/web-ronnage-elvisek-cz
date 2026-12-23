/**
 * M4.17: sparks over the floor of the ash cauldron. One draw call of points that rise and die in the vertex
 * shader, drawn only from near by (from afar the halo of `landmarks.ts` speaks). Decoration, no light.
 */
import {
  AdditiveBlending,
  BufferGeometry,
  Float32BufferAttribute,
  Points,
  ShaderMaterial,
  type Vector3,
} from 'three';
import { hash01 } from './ground-palette';

const SPARKS = 130;
/** Height a spark climbs to (m) and the camera distance from which none are drawn. */
const RISE_M = 13;
const VIEW_M = 150;

const VERTEX = `
uniform float uTime;
attribute vec4 spark;
varying float vLife;
void main() {
  float life = fract(spark.w + uTime * spark.z);
  vec3 p = position;
  p.y += life * ${RISE_M.toFixed(1)} * (0.5 + 0.5 * spark.x);
  p.x += sin(uTime * 0.9 + spark.y * 6.2831) * 0.9 * life + life * 1.6;
  p.z += cos(uTime * 0.7 + spark.x * 6.2831) * 0.9 * life;
  vLife = smoothstep(0.0, 0.12, life) * (1.0 - smoothstep(0.55, 1.0, life)) * (0.65 + 0.35 * sin(uTime * 9.0 + spark.y * 40.0));
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp((70.0 + 60.0 * spark.y) / max(-mv.z, 1.0), 1.5, 9.0);
}`;
const FRAGMENT = `
varying float vLife;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float a = (1.0 - smoothstep(0.15, 1.0, r)) * vLife;
  gl_FragColor = vec4(vec3(1.0, 0.42, 0.1) * a * 1.5, a);
}`;

export interface CraterEmbers {
  readonly points: Points;
  update(timeS: number, camera: Vector3): void;
  dispose(): void;
}

/** Sparks on a disc of `radius` metres around (x, z). */
export function createCraterEmbers(
  x: number,
  z: number,
  radius: number,
  heightAt: (x: number, z: number) => number,
): CraterEmbers {
  const positions = new Float32Array(SPARKS * 3);
  const sparks = new Float32Array(SPARKS * 4);
  for (let i = 0; i < SPARKS; i++) {
    const angle = hash01(i, 0, 211) * Math.PI * 2;
    const r = radius * Math.sqrt(hash01(i, 1, 211));
    const [px, pz] = [x + Math.cos(angle) * r, z + Math.sin(angle) * r];
    positions.set([px, heightAt(px, pz) + 0.1, pz], i * 3);
    sparks.set(
      [hash01(i, 2, 211), hash01(i, 3, 211), 0.09 + 0.1 * hash01(i, 4, 211), hash01(i, 5, 211)],
      i * 4,
    );
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('spark', new Float32BufferAttribute(sparks, 4));
  geometry.computeBoundingSphere();
  if (geometry.boundingSphere) geometry.boundingSphere.radius += RISE_M;
  const time = { value: 0 };
  const material = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: { uTime: time },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });
  material.name = 'landmarks:sparks';
  const points = new Points(geometry, material);
  points.name = 'landmarks:sparks';
  points.renderOrder = 3;
  return {
    points,
    update(timeS, camera) {
      points.visible = Math.hypot(camera.x - x, camera.z - z) < VIEW_M;
      time.value = timeS;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
