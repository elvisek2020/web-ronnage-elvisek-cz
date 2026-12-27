/** Selection ring under the current target (M3 §7): a thin line with four notches, red for mobs, gold for players. */
import { Mesh, MeshBasicMaterial, RingGeometry, type Scene } from 'three';
import { softRing } from './soft-ring';
import { markOrderAt } from './tide/surface';

const RING_Y = 0.1;
const RING_ORDER = 1;
const MOB_COLOR = 0xe0483e;
const PLAYER_COLOR = 0xf4dc8a;
/** The line lies at 1, so the scale is the radius. */
const RING = { inner: 0.76, outer: 1.12, line: 1, notches: 4 } as const;
/** One turn of the notches (s). */
const TURN_S = 14;

export class SelectionRing {
  private readonly material = softRing(
    new MeshBasicMaterial({
      color: MOB_COLOR,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    }),
    RING,
  );
  private readonly mesh = new Mesh(new RingGeometry(RING.inner, RING.outer, 48), this.material);
  private pulse = 0;

  constructor(private readonly scene: Scene) {
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.renderOrder = RING_ORDER;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** Places the ring under an entity (`radius` in metres) or hides it (`null`, or the one there ran off). `groundM` = the ground there, if it does not stand on it. */
  place(
    at: { x: number; y: number; z: number; radius: number; fled?: true } | null,
    kind: 'mob' | 'player',
    dtS: number,
    groundM = at?.y ?? 0,
  ): void {
    if (!at || at.fled) {
      this.mesh.visible = false;
      return;
    }
    this.pulse = (this.pulse + dtS * 4) % (Math.PI * 2);
    const radius = Math.max(at.radius, 0.5) * (1.1 + Math.sin(this.pulse) * 0.04);
    this.material.color.setHex(kind === 'mob' ? MOB_COLOR : PLAYER_COLOR);
    this.mesh.position.set(at.x, at.y + RING_Y, at.z);
    this.mesh.renderOrder = markOrderAt(this.scene, at, groundM, RING_ORDER);
    this.mesh.scale.setScalar(radius);
    this.mesh.rotation.z = (this.mesh.rotation.z + (dtS / TURN_S) * Math.PI * 2) % (Math.PI * 2);
    this.mesh.visible = true;
  }
}
