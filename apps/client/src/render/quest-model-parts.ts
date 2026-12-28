/** The pieces the quest models are made of (`quest-models.ts`, `quest-models-shoals.ts`): what a part is, how it is placed, the shared colours. */
import {
  CylinderGeometry,
  DodecahedronGeometry,
  Euler,
  MathUtils,
  Matrix4,
  type BufferGeometry,
} from 'three';

export const TURQUOISE = '#5ff0dc';
export const deg = MathUtils.degToRad;

/** One piece of a model. */
export interface Part {
  readonly geometry: BufferGeometry;
  readonly color: string;
  readonly at?: readonly [number, number, number];
  /** Degrees around x, y, z. */
  readonly turn?: readonly [number, number, number];
  readonly scale?: number | readonly [number, number, number];
  /** Own light, 1 = as bright as its colour in full daylight. */
  readonly glow?: number;
  /** Turns per minute around the middle of the object, and how far it floats up and down (m). */
  readonly spin?: number;
  readonly float?: number;
  /** Uneven brightness of the faces (hand-made, weathered). */
  readonly grain?: number;
}

export const placeOf = ({ at = [0, 0, 0], turn = [0, 0, 0] }: Pick<Part, 'at' | 'turn'>): Matrix4 =>
  new Matrix4()
    .makeRotationFromEuler(new Euler(deg(turn[0]), deg(turn[1]), deg(turn[2])))
    .setPosition(...at);

/** The piece moved as a part of something bigger that leans or lies. */
export function placed(part: Part, matrix: Matrix4): Part {
  part.geometry.applyMatrix4(placeOf(part).premultiply(matrix));
  return { ...part, at: [0, 0, 0], turn: [0, 0, 0] };
}

export const STONE = '#77746c';
export const STONE_DARK = '#54524d';
export const WOOD = '#6d4a2c';
export const WOOD_DARK = '#4a321f';
export const IRON = '#3a3733';

export const rock = (r: number): BufferGeometry => new DodecahedronGeometry(r, 0);
export const tube = (top: number, bottom: number, height: number, sides = 8): BufferGeometry =>
  new CylinderGeometry(top, bottom, height, sides, 1);

/** How an object shines: colours of the halo, height of its middle (m), and what it is for the hand. */
export interface QuestModelLook {
  /** Colour of the halo and the rising motes. */
  readonly light: string;
  /** Radius of the halo (m) and height of its middle above the ground (m). */
  readonly haloM: number;
  readonly haloY: number;
  /** Strength of the halo: 1 for what is light itself, less for things one wants to see. */
  readonly halo: number;
  /** Pick volume and place of the label (m). */
  readonly height: number;
  /** Ring on the ground: plain, or the ripples of water. */
  readonly ring: 'ring' | 'ripple';
  readonly ringM: number;
  /** Follows the slope of the ground (flat things), else it stands upright. */
  readonly lies: boolean;
  /** Stays after the use with its other look: a lantern burns, a banner stands again. */
  readonly stays: boolean;
  readonly shadow: boolean;
  /** Size of the procedural model (small things are drawn larger than life to be found). */
  readonly scale: number;
  /** Shipped model with its scale, null = always procedural. */
  readonly asset: { readonly id: string; readonly scale: number } | null;
}

/** Where an object is drawn when that is not the point the character stands on. */
export interface QuestAnchor {
  /** From the point of the content (m). */
  readonly dx: number;
  readonly dz: number;
  /** Above the ground there (m), or above the ground of the point (`level`): a thing on a wall one stands on. */
  readonly up: number;
  readonly level?: true;
}
