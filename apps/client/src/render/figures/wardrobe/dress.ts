/**
 * M6.5: one geometry for a whole dressed person. Clothes, head, hair and beard are brought into the rest pose of the
 * body and written one after another in 28 bytes a vertex; the picture they sample and the colour they take hang
 * on one byte, the **tone** (`person-material.ts` reads it). The result has no colours of a person in it, so
 * everybody in the same clothes shares it.
 */
import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from 'three';
import { OUTFIT_TINT_ATTRIBUTE } from '../outfit-tint';
import { restMatrix, type BodyRig, type BoundPart } from './body-rig';
import { srgbToLinear } from './both-bodies';
import { WHITE_PLACE as BARE_PLACE, type AtlasPlace } from './head-atlas';

/** Clothes in their painted colours. */
export const TONE_CLOTH = 0;
/** Cloth in the colour chosen by the player. */
export const TONE_DYED = 1;
/** From here on: parts of the head, one tone per entry of `Dress.tones`. */
export const TONE_HEAD = 2;
/** Length of the colour table in the shader. */
export const MAX_TONES = 8;

/** Steps of the way from hair to skin; they share the byte of the tone: `tone + MAX_TONES * step`. */
export const FADE_STEPS = 31;

/** Vertex attribute: sRGB colour painted on the vertex, and one byte of tone and fade. */
export const DRESS_ATTRIBUTE = 'aDress';

/** How far a vertex of the hair is on its way into the skin (`head-fade.ts`), 0 hair … 1 skin. */
export const FADE_ATTRIBUTE = 'aFade';
/** Marks skin that looks out of a piece of clothing (fingers of a cut glove): it takes the colour of the player's skin. */
export const BARE_ATTRIBUTE = '_bare';
const BARE_SKIN: HeadTone = { role: 'skin', base: '#ffffff' };

/** Positions are stored as 16-bit steps in a cube of this half size around this height (m): 0.04 mm a step. */
const CUBE_HALF_M = 1.3;
const CUBE_CENTER_Y_M = 0.95;
const STEPS = 32767;

/** Stored position -> metres of the rest pose; the bind matrix of every mesh drawn with a dress. */
export const DRESS_BIND = new Matrix4()
  .makeScale(CUBE_HALF_M, CUBE_HALF_M, CUBE_HALF_M)
  .setPosition(0, CUBE_CENTER_Y_M, 0);

/** Colour of a part of the head: tinted by its role over the colour of its own material. */
export interface HeadTone {
  readonly role: string;
  /** `#rrggbb` */
  readonly base: string;
}

/** A finished piece of clothing, or a part of the head with its place in the head atlas. */
export interface DressPart extends BoundPart {
  readonly head?: { readonly tone: HeadTone; readonly place: AtlasPlace };
  /** P2: colour over the painted one (`item.dye`); the surface of metal is in the texture and stays. */
  readonly dye?: string;
}

export interface Dress {
  /** Shared by everybody who wears it: never change it, `DressCache` disposes it. */
  readonly geometry: BufferGeometry;
  /** Colours to put into the table of the shader, from `TONE_HEAD` on. */
  readonly tones: readonly HeadTone[];
}

/** Vertices a part draws, in the order of its triangles (what only the other body shows stays behind). */
function drawnVertices(geometry: BufferGeometry): {
  vertices: number[];
  corners: number[];
} {
  const { index } = geometry;
  const places = new Int32Array(geometry.getAttribute('position').count).fill(-1);
  const vertices: number[] = [];
  const corners: number[] = [];
  const count = index?.count ?? places.length;
  for (let i = 0; i < count; i += 1) {
    const vertex = index?.getX(i) ?? i;
    if (places[vertex] === -1) places[vertex] = vertices.push(vertex) - 1;
    corners.push(places[vertex]!);
  }
  return { vertices, corners };
}

/** A painted channel under a dye, both sRGB: the renderer would multiply them as light. */
export function dyedChannel(paint: number, dye: number): number {
  const light = srgbToLinear(paint) * srgbToLinear(dye);
  return light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055;
}

function channelsOf(dye: string): [number, number, number] {
  const value = Number.parseInt(dye.slice(1), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

const byte = (share: number): number => Math.round(Math.min(Math.max(share, 0), 1) * 255);

/** Joins the parts of one person. Throws for a part that cannot hang on the skeleton of the body. */
export function joinDress(parts: readonly DressPart[], rig: BodyRig): Dress {
  const drawn = parts.map(({ geometry }) => drawnVertices(geometry));
  const total = drawn.reduce((sum, { vertices }) => sum + vertices.length, 0);
  // Four values where three would do: the graphics card wants every attribute at a multiple of four bytes.
  const position = new Int16Array(total * 4);
  const normal = new Int8Array(total * 4);
  const uv = new Uint16Array(total * 2);
  const dress = new Uint8Array(total * 4);
  const joints = new Uint8Array(total * 4);
  const weights = new Uint8Array(total * 4);
  const index =
    total > 65535 ? new Uint32Array(cornersOf(drawn)) : new Uint16Array(cornersOf(drawn));

  const tones: HeadTone[] = [];
  const toStored = DRESS_BIND.clone().invert();
  const point = new Vector3();
  let vertex = 0;
  let corner = 0;
  parts.forEach((part, p) => {
    const { vertices, corners } = drawn[p]!;
    const { attributes } = part.geometry;
    const matrix = restMatrix(part, rig);
    const turn = matrix.clone();
    matrix.premultiply(toStored);
    const jointOf = part.joints.map((name) => Math.max(rig.joints.indexOf(name), 0));
    const tone = part.head ? toneOf(tones, part.head.tone) : TONE_CLOTH;
    const [scaleU, scaleV] = part.head?.place.scale ?? [1, 1];
    const [offsetU, offsetV] = part.head?.place.offset ?? [0, 0];
    const { position: at, normal: up, uv: st, color, skinIndex, skinWeight } = attributes;
    const dyed = part.head ? undefined : attributes[OUTFIT_TINT_ATTRIBUTE];
    const fade = attributes[FADE_ATTRIBUTE];
    const bare = part.head ? undefined : attributes[BARE_ATTRIBUTE];
    const over = part.dye === undefined ? null : channelsOf(part.dye);
    for (const corn of corners) index[corner++] = vertex + corn;
    for (const from of vertices) {
      point.fromBufferAttribute(at!, from).applyMatrix4(matrix);
      const o = vertex * 4;
      if (Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)) > 1) {
        throw new Error('a part of the clothes reaches too far');
      }
      position[o] = Math.round(point.x * STEPS);
      position[o + 1] = Math.round(point.y * STEPS);
      position[o + 2] = Math.round(point.z * STEPS);
      if (up) point.fromBufferAttribute(up, from).transformDirection(turn);
      else point.set(0, 1, 0);
      normal[o] = Math.round(point.x * 127);
      normal[o + 1] = Math.round(point.y * 127);
      normal[o + 2] = Math.round(point.z * 127);
      uv[vertex * 2] = Math.round(((st?.getX(from) ?? 0) * scaleU + offsetU) * 65535);
      uv[vertex * 2 + 1] = Math.round(((st?.getY(from) ?? 0) * scaleV + offsetV) * 65535);
      dress[o] = color ? byte(color.getX(from)) : 255;
      dress[o + 1] = color ? byte(color.getY(from)) : 255;
      dress[o + 2] = color ? byte(color.getZ(from)) : 255;
      if (over)
        for (let c = 0; c < 3; c += 1)
          dress[o + c] = byte(dyedChannel(dress[o + c]! / 255, over[c]!));
      if (bare && bare.getX(from) > 0) {
        // No picture of its own: the white spot of the page of the heads, the shade is on the vertex.
        uv[vertex * 2] = Math.round(BARE_PLACE.offset[0] * 65535);
        uv[vertex * 2 + 1] = Math.round(BARE_PLACE.offset[1] * 65535);
        dress[o + 3] = toneOf(tones, BARE_SKIN);
      } else
        dress[o + 3] =
          dyed && dyed.getX(from) > 0
            ? TONE_DYED
            : tone + (fade ? MAX_TONES * Math.round(fade.getX(from) * FADE_STEPS) : 0);
      for (let k = 0; k < 4; k += 1) {
        const weight = byte(skinWeight?.getComponent(from, k) ?? 0);
        weights[o + k] = weight;
        if (weight > 0) joints[o + k] = jointOf[skinIndex!.getComponent(from, k)]!;
      }
      vertex += 1;
    }
  });

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 4, true));
  geometry.setAttribute('normal', new BufferAttribute(normal, 4, true));
  geometry.setAttribute('uv', new BufferAttribute(uv, 2, true));
  geometry.setAttribute(DRESS_ATTRIBUTE, new BufferAttribute(dress, 4, true));
  geometry.setAttribute('skinIndex', new BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(weights, 4, true));
  geometry.setIndex(new BufferAttribute(index, 1));
  return { geometry, tones };
}

function cornersOf(drawn: readonly { readonly corners: readonly number[] }[]): number {
  return drawn.reduce((sum, { corners }) => sum + corners.length, 0);
}

/** The place of a head colour in the table; equal ones share it. */
function toneOf(tones: HeadTone[], tone: HeadTone): number {
  let at = tones.findIndex(({ role, base }) => role === tone.role && base === tone.base);
  if (at === -1) at = tones.push(tone) - 1;
  if (TONE_HEAD + at >= MAX_TONES) throw new Error('a head has too many colours');
  return TONE_HEAD + at;
}
