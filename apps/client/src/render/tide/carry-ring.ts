/**
 * P1 (docs/milestones/T1.md §7.4, 8): the four seconds before the current takes the character along: a ring round its feet, 3 m wide so that a finger does
 * not cover it, that fills, and an arrow to where it will go. The same on every quality.
 */
import type { TideCarry } from '@ronnage/protocol';
import { Color, DoubleSide, Mesh, PlaneGeometry, ShaderMaterial } from 'three';
import { WorldLabel } from '../label-layer';
import { mustBeSeen } from '../patient-shaders';
import { drawOnceCovered } from '../warm-draw';
import '../../ui/tide/tide.css';

const RADIUS_M = 1.5;
/** Half of the square it is drawn on: the arrow stands outside the ring. */
const HALF_M = 2.4;
/** The whole wait when the server does not say more (ms): `balance.tide` gives four seconds. */
const LEAST_MS = 1;
/** The words stand over the head and its name, never on the ring (m). */
const WORDS_M = 3.1;

const VERTEX = `
varying vec2 vAt;
void main() {
  vAt = position.xz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
// The arrow points along +z of the mesh, which is turned by the heading.
const FRAGMENT = `
uniform float uFill;
uniform vec3 uColor;
varying vec2 vAt;
void main() {
  float r = length(vAt);
  float soft = max(fwidth(r), 0.012);
  float line = 1.0 - smoothstep(0.055, 0.055 + soft, abs(r - ${RADIUS_M.toFixed(2)}));
  float band = smoothstep(1.17, 1.17 + soft, r) * (1.0 - smoothstep(1.43, 1.43 + soft, r));
  // Both arms close towards the arrow.
  float turn = 1.0 - abs(atan(vAt.x, vAt.y)) / 3.14159265;
  float full = step(turn, uFill);
  float tip = 2.3 - vAt.y;
  float arrow = step(1.68, vAt.y) * (1.0 - smoothstep(tip * 0.75, tip * 0.75 + soft, abs(vAt.x)));
  float lit = max(max(line * 0.95, band * mix(0.16, 0.85, full)), arrow * 0.95);
  // A dark edge keeps it readable on bright sand and bright water.
  float rim = 0.5 * (1.0 - smoothstep(0.05, 0.2, abs(r - ${RADIUS_M.toFixed(2)})));
  float alpha = max(lit, rim);
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(mix(vec3(0.0, 0.05, 0.06), uColor, lit / alpha), alpha);
  #include <colorspace_fragment>
}`;

/** Asked once for every wait, not for every message; null = the ring alone. */
export type CarryWords = () => string | null;

export class CarryRing {
  readonly mesh: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly fill = { value: 0 };
  private label: WorldLabel | null = null;
  private wait: { readonly untilMs: number; readonly wholeMs: number } | null = null;

  constructor() {
    const geometry = new PlaneGeometry(2 * HALF_M, 2 * HALF_M);
    geometry.rotateX(-Math.PI / 2);
    this.mesh = drawOnceCovered(
      new Mesh(
        geometry,
        new ShaderMaterial({
          name: 'tide:carry',
          uniforms: { uFill: this.fill, uColor: { value: new Color(0x62f0dc) } },
          vertexShader: VERTEX,
          fragmentShader: FRAGMENT,
          ...{ transparent: true, depthWrite: false, side: DoubleSide },
          ...{ polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 },
        }),
      ),
    );
    this.mesh.name = 'tide:carry';
    mustBeSeen(this.mesh.material);
    // Over the water and the marks of a fight.
    this.mesh.renderOrder = 3.5;
    this.mesh.visible = false;
  }

  /** A wait, or null = nothing takes the character. In a bend the server tells the same wait again with less time left: only the arrow turns. */
  show(carry: TideCarry | null, say?: CarryWords, nowMs = 0): void {
    if (carry) this.mesh.rotation.y = carry.dir;
    // One that begins anew has the whole time again.
    if (carry && this.wait && carry.remainingMs < this.wait.wholeMs) return;
    this.dropLabel();
    this.wait = carry && {
      untilMs: nowMs + carry.remainingMs,
      wholeMs: Math.max(carry.remainingMs, LEAST_MS),
    };
    if (!carry) {
      this.mesh.visible = false;
      return;
    }
    const text = say?.() ?? null;
    if (text === null) return;
    const element = document.createElement('div');
    element.className = 'tide-carry';
    element.setAttribute('role', 'status');
    element.textContent = text;
    this.label = new WorldLabel(element);
    this.label.center.set(0.5, 1);
    this.label.position.y = WORDS_M;
    this.mesh.add(this.label);
  }

  /** `at` = under the own feet, on the water; null = there is no figure. */
  update(
    at: { readonly x: number; readonly y: number; readonly z: number } | null,
    nowMs: number,
  ): void {
    this.mesh.visible = this.wait !== null && at !== null;
    if (!this.wait || !at) return;
    this.mesh.position.set(at.x, at.y + 0.04, at.z);
    this.fill.value = Math.min(1, Math.max(0, 1 - (this.wait.untilMs - nowMs) / this.wait.wholeMs));
  }

  dispose(): void {
    this.dropLabel();
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }

  private dropLabel(): void {
    // Its element leaves the page only when the label itself is taken off.
    this.label?.removeFromParent();
    this.label = null;
  }
}
