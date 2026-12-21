/** Selection ring under the current target (M3 §7): a flat torus, red for mobs, gold for players. */
import { Mesh, MeshBasicMaterial, TorusGeometry, type Scene } from 'three';

const RING_Y = 0.1;
const MOB_COLOR = 0xe0483e;
const PLAYER_COLOR = 0xf4dc8a;

export class SelectionRing {
  private readonly material = new MeshBasicMaterial({
    color: MOB_COLOR,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  private readonly mesh = new Mesh(new TorusGeometry(1, 0.06, 4, 32), this.material);
  private pulse = 0;

  constructor(scene: Scene) {
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.renderOrder = 1;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** Places the ring under an entity (`radius` in metres) or hides it (`null`). */
  place(
    at: { x: number; y: number; z: number; radius: number } | null,
    kind: 'mob' | 'player',
    dtS: number,
  ): void {
    if (!at) {
      this.mesh.visible = false;
      return;
    }
    this.pulse = (this.pulse + dtS * 4) % (Math.PI * 2);
    const radius = Math.max(at.radius, 0.5) * (1.1 + Math.sin(this.pulse) * 0.04);
    this.material.color.setHex(kind === 'mob' ? MOB_COLOR : PLAYER_COLOR);
    this.mesh.position.set(at.x, at.y + RING_Y, at.z);
    this.mesh.scale.setScalar(radius);
    this.mesh.visible = true;
  }
}
