/**
 * Hair does not end in a cut: where a beard, short hair or a brow meets the skin, it becomes skin. Every vertex says how far it is
 * on that way (`FADE_ATTRIBUTE`, 0 hair … 1 skin) and the shader mixes the two colours, strand by strand (`person-material.ts`).
 * The files bring the value along as the alpha of their colour (tools/asset-pipeline `face.ts`, `hairline.ts`).
 */
import { BufferAttribute } from 'three';
import { FADE_ATTRIBUTE, type DressPart } from './dress';

/** A part of the head with its way into the skin; the others as they are. */
export function faded(part: DressPart): DressPart {
  const color = part.geometry.getAttribute('color');
  if (part.head?.tone.role !== 'hair' || color?.itemSize !== 4) return part;
  const geometry = part.geometry.clone();
  const fade = Float32Array.from({ length: color.count }, (_, i) => 1 - color.getW(i));
  geometry.setAttribute(FADE_ATTRIBUTE, new BufferAttribute(fade, 1));
  return { ...part, geometry };
}
