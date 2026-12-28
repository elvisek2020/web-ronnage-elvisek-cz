/**
 * D2 (docs/modules/client-companions.md): the bag Toník carries, and what looks out of it once somebody has saved it from the fire: his wooden horse with one ear.
 * One mesh with its colours in the vertices, hung on a bone of the back (`PersonFigure.carry`).
 */
import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  MathUtils,
  Mesh,
  MeshLambertMaterial,
  type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { NIGHT_FILL, patchShadeFill } from '../figures/shade-fill';

const LEATHER = '#7a5733';
const LEATHER_DARK = '#4f3720';
const LINEN = '#cbb88f';
const WOOD = '#b98a52';
const WOOD_DARK = '#6b4526';

type Place = readonly [number, number, number];
const NONE: Place = [0, 0, 0];

function piece(geometry: BufferGeometry, color: string, at: Place, turnDeg: Place = NONE) {
  // Boxes and tubes have different attributes and indices.
  const flat = geometry.toNonIndexed();
  geometry.dispose();
  flat.deleteAttribute('uv');
  const [x, y, z] = turnDeg.map(MathUtils.degToRad) as [number, number, number];
  flat
    .rotateX(x)
    .rotateY(y)
    .rotateZ(z)
    .translate(...at);
  const { r, g, b } = new Color(color);
  const count = flat.getAttribute('position').count;
  const colors = Array.from({ length: count }, () => [r, g, b]).flat();
  flat.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return flat;
}

/** Seen from behind: a sack of leather with a flap, bread and two spoons in it. */
const bag = (): BufferGeometry[] => [
  piece(new BoxGeometry(0.3, 0.25, 0.13), LEATHER, [0, 0, 0]),
  piece(new BoxGeometry(0.31, 0.1, 0.02), LEATHER_DARK, [0, 0.075, -0.072]),
  piece(new BoxGeometry(0.03, 0.05, 0.02), LINEN, [0, 0.02, -0.08]),
  piece(new CylinderGeometry(0.045, 0.045, 0.34, 7), LINEN, [0, 0.15, 0], [0, 0, 90]),
  // Two spoons: one is for his friend.
  piece(new BoxGeometry(0.014, 0.17, 0.014), WOOD_DARK, [-0.1, 0.2, -0.02], [0, 0, 8]),
  piece(new BoxGeometry(0.014, 0.15, 0.014), WOOD_DARK, [-0.125, 0.19, 0.01], [0, 0, 14]),
];

/** Neck, head, muzzle and the one ear; it looks over his shoulder, back the way they came. */
const horse = (): BufferGeometry[] => [
  piece(new BoxGeometry(0.075, 0.2, 0.075), WOOD, [0.075, 0.22, -0.02], [-14, 0, 0]),
  piece(new BoxGeometry(0.07, 0.075, 0.15), WOOD, [0.075, 0.325, -0.085], [-12, 0, 0]),
  piece(new BoxGeometry(0.055, 0.05, 0.05), WOOD_DARK, [0.075, 0.305, -0.17], [-12, 0, 0]),
  piece(new BoxGeometry(0.022, 0.06, 0.02), WOOD_DARK, [0.055, 0.385, -0.03]),
  piece(new BoxGeometry(0.02, 0.17, 0.03), WOOD_DARK, [0.075, 0.25, 0.025], [-14, 0, 0]),
  piece(new BoxGeometry(0.078, 0.014, 0.014), WOOD_DARK, [0.075, 0.345, -0.1]),
];

export const SATCHEL_BONE = 'spine_03';

export class Satchel {
  readonly mesh: Mesh<BufferGeometry, MeshLambertMaterial>;
  private withHorse = false;

  constructor() {
    const material = new MeshLambertMaterial({
      ...{ name: 'companion_satchel', vertexColors: true, flatShading: true },
    });
    patchShadeFill(material, NIGHT_FILL);
    this.mesh = new Mesh(mergeGeometries(bag()), material);
    this.mesh.name = 'companion-satchel';
    // Bone space: +Y up the back, +Z out of the chest. Under the edge of the shawl, a little to the left.
    this.mesh.position.set(0.02, -0.34, -0.2);
    this.mesh.rotation.set(MathUtils.degToRad(-4), 0, MathUtils.degToRad(5));
  }

  /** The horse looks out of it from now on. */
  setHorse(on: boolean): void {
    if (on === this.withHorse) return;
    this.withHorse = on;
    this.mesh.geometry.dispose();
    this.mesh.geometry = mergeGeometries([...bag(), ...(on ? horse() : [])]);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
