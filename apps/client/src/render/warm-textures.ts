/** Puts the pictures of something that comes soon on the graphics card, one a frame: unpacking a large one alone is most of a frame. */
import { Mesh, Texture, type Object3D } from 'three';

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** The textures of the materials of `thing`; those only a patch of its shader knows come with the first picture of it. */
export function texturesOf(thing: Object3D): Set<Texture> {
  const found = new Set<Texture>();
  thing.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const { material } = node as Mesh;
    for (const one of Array.isArray(material) ? material : [material]) {
      for (const value of Object.values(one) as unknown[])
        if (value instanceof Texture) found.add(value as Texture);
    }
  });
  return found;
}

export async function prepareTextures(
  thing: Object3D,
  upload: (texture: Texture) => void,
  frame: () => Promise<void> = nextFrame,
): Promise<void> {
  for (const texture of texturesOf(thing)) {
    await frame();
    upload(texture);
  }
}
