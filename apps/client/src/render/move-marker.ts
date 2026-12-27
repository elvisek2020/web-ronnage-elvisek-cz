/**
 * Click-to-move target marker: a ground ring plus a pulse that expands and fades. Shown at the
 * clicked point (moved to the server's snapped target when the path arrives), hidden on arrival
 * or rejection.
 */
import { Group, Mesh, MeshBasicMaterial, RingGeometry, type Scene } from 'three';
import { softRing } from './soft-ring';
import { markOrderAt } from './tide/surface';

/** Height of the marker above the sampled terrain height. */
const MARKER_LIFT_M = 0.12;
const MARKER_ORDER = 2;
/** Seconds per pulse cycle. */
const PULSE_PERIOD_S = 0.9;
const PULSE_MIN_SCALE = 0.35;
const PULSE_MAX_SCALE = 1.25;
const RING = { inner: 0.3, outer: 0.6, line: 0.5, notches: 3 } as const;
const PULSE = { inner: 0.7, outer: 1, line: 0.92 } as const;

/** Pulse scale and opacity at `phase` in [0, 1) (pure; the ring grows and fades out). */
export function pulseAt(phase: number): { scale: number; opacity: number } {
  const p = phase - Math.floor(phase);
  return {
    scale: PULSE_MIN_SCALE + (PULSE_MAX_SCALE - PULSE_MIN_SCALE) * p,
    opacity: 0.85 * (1 - p),
  };
}

export class MoveMarker {
  private readonly root = new Group();
  private readonly pulseMaterial: MeshBasicMaterial;
  private readonly pulse: Mesh;
  private phase = 0;

  constructor(private readonly scene: Scene) {
    const line = new MeshBasicMaterial({
      color: 0xf4dc8a,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      // Stays visible on bumpy ground (cosmetic heights vary within the ring's radius).
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.pulseMaterial = softRing(line.clone(), PULSE);
    const ring = new Mesh(new RingGeometry(RING.inner, RING.outer, 40), softRing(line, RING));
    this.pulse = new Mesh(new RingGeometry(PULSE.inner, PULSE.outer, 40), this.pulseMaterial);
    for (const mesh of [ring, this.pulse]) {
      mesh.rotation.x = -Math.PI / 2;
      mesh.renderOrder = MARKER_ORDER;
    }
    this.root.name = 'move-marker';
    this.root.add(ring, this.pulse);
    this.root.visible = false;
    scene.add(this.root);
  }

  get visible(): boolean {
    return this.root.visible;
  }

  get x(): number {
    return this.root.position.x;
  }

  get z(): number {
    return this.root.position.z;
  }

  /** Shows the marker at a ground point (`y` = surface height there); restarts the pulse. */
  show(x: number, z: number, y = 0): void {
    this.root.position.set(x, y + MARKER_LIFT_M, z);
    this.root.visible = true;
    this.phase = 0;
  }

  /** Moves a visible marker without restarting the pulse (snapped target from the server). */
  moveTo(x: number, z: number, y = 0): void {
    this.root.position.set(x, y + MARKER_LIFT_M, z);
  }

  hide(): void {
    this.root.visible = false;
  }

  update(dtS: number): void {
    if (!this.root.visible) return;
    this.phase = (this.phase + dtS / PULSE_PERIOD_S) % 1;
    const { position } = this.root;
    const order = markOrderAt(this.scene, position, position.y - MARKER_LIFT_M, MARKER_ORDER);
    for (const mesh of this.root.children) mesh.renderOrder = order;
    const { scale, opacity } = pulseAt(this.phase);
    this.pulse.scale.setScalar(scale);
    this.pulseMaterial.opacity = opacity;
  }
}
