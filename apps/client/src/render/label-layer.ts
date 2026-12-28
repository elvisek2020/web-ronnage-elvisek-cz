/**
 * Names, plates and floating numbers over the 3D picture: what three's `CSS2DRenderer` draws, to the same pixel, without its price. That
 * one goes through the whole scene four times a frame (matrices, places, hiding, order) to find a hundred labels among three thousand objects,
 * which was a fifth of all the work of a quiet frame (docs/modules/client-render-world.md „Baterie“). Here the labels are known: every
 * label of the world is a `WorldLabel`, and a style is written only when it changes. The picture under it was drawn a moment ago, so the
 * matrices above a label are those of now.
 */
import { Matrix4, Vector3, type Camera, type Object3D, type Scene } from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { isNameSeen } from './atmosphere/indoors';

/** Labels that hang on something, in the order they came. */
const hanging = new Set<WorldLabel>();

export class WorldLabel extends CSS2DObject {
  /** What its element says now; null = nothing was written yet. */
  shown: boolean | null = null;
  transform = '';
  origin = '';
  zIndex = 0;
  distance = 0;

  constructor(element: HTMLElement) {
    super(element);
    this.addEventListener('added', () => void hanging.add(this));
    this.addEventListener('removed', () => void hanging.delete(this));
  }
}

/** Its own `visible` and that of everything it hangs on, and it hangs in this scene. */
function isIn(scene: Scene, label: Object3D): 'shown' | 'hidden' | 'elsewhere' {
  let shown = true;
  for (let node: Object3D | null = label; node; node = node.parent) {
    if (!node.visible) shown = false;
    if (node === scene) return shown ? 'shown' : 'hidden';
  }
  return 'elsewhere';
}

export class LabelLayer {
  readonly domElement = document.createElement('div');
  private width = 0;
  private height = 0;
  private readonly at = new Vector3();
  private readonly eye = new Vector3();
  private readonly viewProjection = new Matrix4();
  private readonly sorted: WorldLabel[] = [];

  constructor() {
    this.domElement.style.overflow = 'hidden';
  }

  setSize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.domElement.style.width = `${width}px`;
    this.domElement.style.height = `${height}px`;
  }

  /** Right after the picture of `scene` through `camera`. */
  render(scene: Scene, camera: Camera): void {
    const { at, eye, sorted, viewProjection } = this;
    if (camera.parent === null) camera.updateMatrixWorld();
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    eye.setFromMatrixPosition(camera.matrixWorld);
    sorted.length = 0;
    for (const label of hanging) {
      const place = isIn(scene, label);
      if (place === 'elsewhere') continue;
      if (place === 'hidden') {
        show(label, false);
        continue;
      }
      // The layout of the plates may have moved it since the picture.
      label.updateWorldMatrix(false, false);
      at.setFromMatrixPosition(label.matrixWorld);
      label.distance = at.distanceToSquared(eye);
      sorted.push(label);
      at.applyMatrix4(viewProjection);
      // H1: no name shows through the wall of a room.
      const [x, z] = [label.matrixWorld.elements[12], label.matrixWorld.elements[14]] as const;
      const visible =
        at.z >= -1 && at.z <= 1 && label.layers.test(camera.layers) && isNameSeen(x, z);
      show(label, visible);
      if (visible) this.place(label, at);
    }
    sorted.sort((a, b) => b.renderOrder - a.renderOrder || a.distance - b.distance);
    sorted.forEach((label, i) => {
      const zIndex = sorted.length - i;
      if (label.zIndex !== zIndex) label.element.style.zIndex = String((label.zIndex = zIndex));
    });
    sorted.length = 0;
  }

  private place(label: WorldLabel, at: Vector3): void {
    const { center, element, rotation2D } = label;
    const [cx, cy] = [100 * center.x, 100 * center.y];
    const x = at.x * (this.width / 2) + this.width / 2;
    const y = -at.y * (this.height / 2) + this.height / 2;
    const origin = `${cx}% ${cy}%`;
    if (label.origin !== origin) element.style.transformOrigin = label.origin = origin;
    const transform = `translate(${-cx}%, ${-cy}%) translate(${x}px, ${y}px) rotate(${-rotation2D}rad)`;
    if (label.transform !== transform) element.style.transform = label.transform = transform;
    if (element.parentNode !== this.domElement) this.domElement.append(element);
  }
}

function show(label: WorldLabel, shown: boolean): void {
  if (label.shown === shown) return;
  label.shown = shown;
  label.element.style.display = shown ? '' : 'none';
}
