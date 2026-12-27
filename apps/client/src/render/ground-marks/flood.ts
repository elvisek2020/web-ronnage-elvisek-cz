/**
 * V1 (docs/milestones/V1.md §7): the glow that rises over a whole arena. While it is announced a **shore of light** creeps in from the edge and closes round
 * every crust: the ground that is still dark is where there is time, and it always leads to a crust. When it strikes the shore has reached them, and until
 * it falls everything glows but the crusts. A crust that goes takes its dark place with it.
 *
 * One mesh over the arena, one draw call; more than `AROUND_M` from the figure nothing is drawn, or half the picture of a tablet would be glow.
 */
import type { FxGround } from '@ronnage/content-schema';
import type { GroundMarkResult } from '@ronnage/protocol';
import type { Group } from 'three';
import {
  type BufferGeometry,
  Color,
  DoubleSide,
  type IUniform,
  Mesh,
  ShaderMaterial,
  Vector2,
  Vector3,
} from 'three';
import {
  crustPlaces,
  filledShare,
  type CrustPlace,
  type GroundMark,
} from '../../fights/ground-marks';
import { mustBeSeen } from '../patient-shaders';
import { drawOnceCovered } from '../warm-draw';
import type { LayerFrame } from '../world-layer';
import { markNet } from './net';

/** Under every attack that is announced: what falls into the glow is still read. */
const FLOOD_ORDER = 2.7;
/** Drawn so far from the figure (m). */
export const AROUND_M = 20;
/** Five crusts and two clods, and one that is just struck. */
export const MAX_CRUSTS = 8;
/** Points of its net are at most this far apart (m): it lies closer to the ground than a mark, or it would hide the rim of a crust. */
const NET_M = 0.5;
/** So much higher than a mark (m). */
const LIFT_M = 0.05;
/** The glow falls back to the edge in this time, one that was broken sooner (s). */
const FALLS_S = 0.7;
const BROKEN_S = 0.35;
/** The blow itself: everything flares (s). */
const FLASH_S = 0.45;

interface FloodUniforms {
  /** Radius of what is drawn (m). */
  readonly uReach: IUniform<number>;
  /** The shore is so far from the nearest crust (m); below 0 = it has closed. */
  readonly uShore: IUniform<number>;
  /** 1 = it burns, 0 = it is announced. */
  readonly uBurns: IUniform<number>;
  readonly uFlash: IUniform<number>;
  readonly uShown: IUniform<number>;
  readonly uTime: IUniform<number>;
  readonly uLight: IUniform<number>;
  /** 1 = without the fine lines (`low`). */
  readonly uPlain: IUniform<number>;
  /** The figure from the middle of the net (m), and how far it is drawn round it. */
  readonly uSelf: IUniform<Vector2>;
  readonly uAround: IUniform<number>;
  /** x, z from the middle of the net, radius (m); a radius of 0 or less = none. */
  readonly uCrusts: IUniform<Vector3[]>;
  readonly uFill: IUniform<Color>;
  readonly uEdge: IUniform<Color>;
  readonly uDark: IUniform<Color>;
  readonly uLift: IUniform<number>;
  [name: string]: IUniform;
}
type FloodMesh = Mesh<BufferGeometry, ShaderMaterial & { uniforms: FloodUniforms }>;

const VERTEX = /* glsl */ `
uniform float uLift;
attribute vec2 at;
varying vec2 vAt;
void main() {
  vAt = at;
  vec4 mv = modelViewMatrix * vec4( position.x, position.y + uLift, position.z, 1.0 );
  mv.xyz *= 1.0 - 0.2 / max( - mv.z, 2.0 );
  gl_Position = projectionMatrix * mv;
}
`;

const FRAGMENT = /* glsl */ `
uniform float uReach;
uniform float uShore;
uniform float uBurns;
uniform float uFlash;
uniform float uShown;
uniform float uTime;
uniform float uLight;
uniform float uPlain;
uniform vec2 uSelf;
uniform float uAround;
uniform vec3 uCrusts[ ${MAX_CRUSTS} ];
uniform vec3 uFill;
uniform vec3 uEdge;
uniform vec3 uDark;
varying vec2 vAt;
float hash( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
float noise( vec2 p ) {
  vec2 cell = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( hash( cell ), hash( cell + vec2( 1.0, 0.0 ) ), f.x ), mix( hash( cell + vec2( 0.0, 1.0 ) ), hash( cell + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
void main() {
  float away = length( vAt );
  float around = 1.0 - smoothstep( uAround - 4.0, uAround, distance( vAt, uSelf ) );
  if ( away > uReach || around <= 0.0 ) discard;
  // Metres to the nearest crust; without one it closes on the middle.
  float d = 1000.0;
  for ( int i = 0; i < ${MAX_CRUSTS}; i ++ ) if ( uCrusts[ i ].z > 0.0 ) d = min( d, distance( vAt, uCrusts[ i ].xy ) - uCrusts[ i ].z );
  if ( d > 999.0 ) d = away;
  // Right under the edge of a crust it is dark: its outline is broken, and no pale ground may show between it and the glow.
  float under = smoothstep( -0.08, -0.03, d );
  if ( under <= 0.0 ) discard;
  float px = max( fwidth( d ), 0.01 );
  // The shore is no circle, but it closes exactly.
  float ragged = min( max( uShore, 0.0 ) * 0.5, 1.0 );
  float lap = ( noise( vAt * 0.85 + uTime * 0.25 ) - 0.5 ) * 1.5 * ragged;
  float behind = d + lap - uShore;
  float lit = smoothstep( - px, px, behind );
  float rim = smoothstep( uReach, uReach - 0.6, away );
  float drift = uPlain > 0.5 ? 0.5 : noise( vAt * 0.7 - vec2( uTime * 0.16, uTime * 0.1 ) );
  vec3 color;
  float cover;
  if ( uBurns > 0.5 ) {
    // It glows: broad bright cells between dark skin, boiling slowly, hottest where it laps at a crust.
    float cells = uPlain > 0.5 ? 0.7 : 1.0 - abs( noise( vAt * 1.25 + vec2( uTime * 0.34, drift * 1.6 ) ) * 2.0 - 1.0 );
    float glow = smoothstep( 0.72, 1.12, cells + drift * 0.3 );
    float lapping = exp( - d * 2.6 ) * ( 0.8 + 0.2 * sin( uTime * 4.0 + vAt.x * 1.7 + vAt.y * 1.3 ) );
    color = mix( uDark, uFill, 0.4 + 0.12 * drift + 0.5 * glow );
    color = mix( color, uEdge, max( glow * glow * 0.5, lapping * 0.85 ) );
    cover = mix( 0.78, 0.92, max( glow, lapping ) );
    color = mix( color, uEdge, uFlash * 0.75 );
    cover = max( cover, uFlash * 0.95 );
  } else {
    // It comes: a line of light, foam behind it, thin waves that run with it, and warm ground.
    float line = exp( - pow( ( behind - 0.1 ) / 0.09, 2.0 ) );
    float foam = exp( - pow( ( behind - 0.62 - drift * 0.3 ) / 0.13, 2.0 ) ) * 0.6;
    float heat = exp( - max( behind, 0.0 ) * 0.55 );
    float waves = uPlain > 0.5 ? 0.0 : smoothstep( 0.72, 0.97, sin( ( behind + drift * 1.1 ) * 3.4 + uTime * 3.2 ) * 0.5 + 0.5 );
    color = mix( uFill * 0.8, uFill * 1.15, heat );
    color = mix( color, uEdge, max( max( line, foam ), waves * 0.4 ) );
    cover = 0.36 + 0.24 * heat + 0.16 * waves;
    cover = max( cover, max( line, foam ) * 0.96 );
  }
  if ( d < 0.0 ) {
    color = uDark * 0.6;
    cover = 0.9 * under;
  }
  gl_FragColor = vec4( color * uLight, min( cover, 1.0 ) * lit * rim * around * uShown );
  #include <colorspace_fragment>
}
`;

function createMaterial(look: FxGround): FloodMesh['material'] {
  const uniforms: FloodUniforms = {
    uReach: { value: 1 },
    uShore: { value: 1 },
    uBurns: { value: 0 },
    uFlash: { value: 0 },
    uShown: { value: 0 },
    uTime: { value: 0 },
    uLight: { value: 1 },
    uPlain: { value: 0 },
    uSelf: { value: new Vector2() },
    uAround: { value: 1000 },
    uCrusts: { value: Array.from({ length: MAX_CRUSTS }, () => new Vector3()) },
    uFill: { value: new Color(look.patch.fill) },
    uEdge: { value: new Color(look.patch.edge) },
    uDark: { value: new Color(look.patch.crust) },
    uLift: { value: look.lift_m + LIFT_M },
  };
  const material = new ShaderMaterial({
    name: 'ground-flood',
    uniforms,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    fog: false,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  mustBeSeen(material);
  return material as FloodMesh['material'];
}

interface Area {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

/** The farthest any point of the area is from the nearest crust (m): there the shore begins. Pure. */
export function farthestM({ x, z, radius }: Area, crusts: readonly CrustPlace[]): number {
  if (crusts.length === 0) return radius;
  let most = 0;
  for (let ring = 0; ring <= 4; ring += 1) {
    for (let i = 0; i < 32; i += 1) {
      const angle = (i / 32) * Math.PI * 2;
      const [px, pz] = [
        x + (Math.sin(angle) * radius * ring) / 4,
        z + (Math.cos(angle) * radius * ring) / 4,
      ];
      const m = Math.min(...crusts.map((one) => Math.hypot(px - one.x, pz - one.z) - one.r));
      most = Math.max(most, m);
    }
  }
  return most;
}

interface Drawn {
  readonly mesh: FloodMesh;
  readonly area: Area;
  readonly inArena: boolean;
  mark: GroundMark;
  readonly bornMs: number;
}
interface Past {
  readonly mesh: FloodMesh;
  readonly area: Area;
  readonly bornMs: number;
  readonly fromMs: number;
  readonly lastsMs: number;
  /** Where the shore was. */
  readonly shoreM: number;
}

export interface FloodFrame {
  readonly nowMs: number;
  readonly heightAt: LayerFrame['heightAt'];
  readonly self: LayerFrame['self'];
  /** How bright what glows is, 1 = by day. */
  readonly light: number;
}

export class FloodFigures {
  private readonly drawn = new Map<number, Drawn>();
  private past: Past[] = [];
  private readonly warm: FloodMesh;
  private plain = false;

  constructor(
    private readonly group: Group,
    private readonly look: FxGround,
    /** The arena of the own private fight when `source` is its creature. */
    private readonly arenaOf: (source: number) => Area | null,
  ) {
    const { geometry } = markNet(
      { shape: { kind: 'circle', r: 1 }, x: 0, z: 0, heading: 0 },
      () => 0,
      1,
    );
    this.warm = new Mesh(geometry, createMaterial(look));
    this.warm.name = 'ground-flood-warm-up';
    this.warm.visible = false;
    group.add(drawOnceCovered(this.warm));
  }

  get idle(): boolean {
    return this.drawn.size === 0 && this.past.length === 0;
  }

  /** `low` has the shore and the glow without their fine lines. */
  setPlain(plain: boolean): void {
    this.plain = plain;
  }

  update(floods: readonly GroundMark[], all: readonly GroundMark[], frame: FloodFrame): void {
    const { nowMs } = frame;
    for (const [id, one] of this.drawn)
      if (!floods.some((mark) => mark.id === id)) this.drop(id, one.mesh);
    if (this.idle && floods.length === 0) return;
    const crusts = crustPlaces(all);
    for (const mark of floods) {
      const one = this.placed(mark, frame);
      const { area, bornMs, mesh } = one;
      const { uniforms } = mesh.material;
      const burns = mark.kind === 'patch';
      this.light(mesh, area, crusts, bornMs, frame);
      uniforms.uBurns.value = Number(burns);
      uniforms.uFlash.value = burns ? Math.max(1 - (nowMs - bornMs) / (FLASH_S * 1000), 0) ** 2 : 0;
      uniforms.uShore.value = burns
        ? -1
        : farthestM(area, crusts) * (1 - filledShare(mark, nowMs)) - 0.05;
      uniforms.uShown.value = 1;
    }
    this.past = this.past.filter(({ area, bornMs, fromMs, lastsMs, mesh, shoreM }) => {
      const share = (nowMs - fromMs) / lastsMs;
      if (share >= 1) {
        dispose(mesh);
        return false;
      }
      const { uniforms } = mesh.material;
      this.light(mesh, area, crusts, bornMs, frame);
      // It falls back the way it came.
      const from = Math.max(shoreM, 0);
      uniforms.uShore.value = from + (area.radius * 1.3 - from) * share * share;
      uniforms.uFlash.value = 0;
      uniforms.uShown.value = 1 - share * share;
      return true;
    });
  }

  /** `landed`: the glow lies there already and is a mark of its own. */
  end(mark: GroundMark, result: GroundMarkResult, nowMs: number): void {
    const one = this.drawn.get(mark.id);
    if (!one) return;
    this.drawn.delete(mark.id);
    if (result === 'landed') return dispose(one.mesh);
    const { area, bornMs, mesh } = one;
    const lastsMs = (result === 'over' ? FALLS_S : BROKEN_S) * 1000;
    const shoreM = mesh.material.uniforms.uShore.value;
    mesh.name = 'ground-flood-past';
    this.past.push({ mesh, area, bornMs, fromMs: nowMs, lastsMs, shoreM });
  }

  leave(): void {
    for (const [id, { mesh }] of this.drawn) this.drop(id, mesh);
    for (const { mesh } of this.past) dispose(mesh);
    this.past = [];
  }

  dispose(): void {
    this.leave();
    dispose(this.warm);
  }

  private light(
    { material: { uniforms } }: FloodMesh,
    area: Area,
    crusts: readonly CrustPlace[],
    bornMs: number,
    { light, nowMs, self }: FloodFrame,
  ): void {
    uniforms.uLight.value = light;
    uniforms.uTime.value = (nowMs - bornMs) / 1000;
    uniforms.uPlain.value = Number(this.plain);
    uniforms.uAround.value = self ? AROUND_M : 1000;
    if (self) uniforms.uSelf.value.set(self.x - area.x, self.z - area.z);
    uniforms.uCrusts.value.forEach((place, i) => {
      const crust = crusts[i];
      if (crust) place.set(crust.x - area.x, crust.z - area.z, crust.r);
      else place.set(0, 0, 0);
    });
  }

  private placed(mark: GroundMark, { heightAt, nowMs }: FloodFrame): Drawn {
    const before = this.drawn.get(mark.id);
    // After a lost connection the marks are told before the fight they belong to.
    const arena = before?.inArena ? null : this.arenaOf(mark.source);
    if (before && !arena) {
      before.mark = mark;
      return before;
    }
    if (before) this.drop(mark.id, before.mesh);
    const r = mark.shape.kind === 'flood' ? mark.shape.r : 1;
    const area = arena
      ? { x: arena.x, z: arena.z, radius: Math.min(arena.radius, r) }
      : { x: mark.x, z: mark.z, radius: r };
    const { x, z, radius } = area;
    const net = { shape: { kind: 'circle' as const, r: radius }, x, z, heading: 0 };
    const { geometry, y } = markNet(net, heightAt, Math.min(this.look.net_m, NET_M));
    const mesh: FloodMesh = new Mesh(geometry, createMaterial(this.look));
    mesh.name = `ground-flood:${mark.id}`;
    mesh.position.set(x, y, z);
    mesh.renderOrder = FLOOD_ORDER;
    mesh.material.uniforms.uReach.value = radius;
    this.group.add(mesh);
    const one = { mesh, area, mark, inArena: arena !== null, bornMs: before?.bornMs ?? nowMs };
    this.drawn.set(mark.id, one);
    return one;
  }

  private drop(id: number, mesh: FloodMesh): void {
    this.drawn.delete(id);
    dispose(mesh);
  }
}

function dispose(mesh: FloodMesh): void {
  mesh.removeFromParent();
  mesh.geometry.dispose();
  mesh.material.dispose();
}
