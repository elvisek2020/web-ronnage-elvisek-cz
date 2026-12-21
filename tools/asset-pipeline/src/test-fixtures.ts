/** Synthetic glTF fixtures for the pipeline tests (no vendor files needed). */
import { Document, type Node } from '@gltf-transform/core';
import type { PackSource } from './archive';
import { createIO } from './gltf-io';
import { setRole } from './gltf-ops';

/** In-memory pack source. */
export function memorySource(files: Record<string, Uint8Array>): PackSource {
  const names = Object.keys(files).sort();
  return {
    list: () => Promise.resolve(names),
    read: (entry) => {
      const data = files[entry];
      return data ? Promise.resolve(Buffer.from(data)) : Promise.reject(new Error(entry));
    },
    close: () => undefined,
  };
}

/**
 * Two-joint skinned strip: three quads along +Y, the lower two dominated by `lower`, the top one
 * by `upper`. Returns the document (optionally with a role on the mesh node).
 */
export function skinnedStrip(role?: Parameters<typeof setRole>[1]): Document {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const positions: number[] = [];
  const joints: number[] = [];
  const weights: number[] = [];
  for (let row = 0; row <= 3; row++) {
    for (const x of [0, 1]) {
      positions.push(x, row, 0);
      const top = row >= 3;
      joints.push(top ? 1 : 0, top ? 0 : 1, 0, 0);
      weights.push(0.8, 0.2, 0, 0);
    }
  }
  const indices: number[] = [];
  for (let row = 0; row < 3; row++) {
    const a = row * 2;
    indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
  }
  const prim = doc
    .createPrimitive()
    .setAttribute(
      'POSITION',
      doc.createAccessor().setType('VEC3').setArray(new Float32Array(positions)).setBuffer(buffer),
    )
    .setAttribute(
      'JOINTS_0',
      doc.createAccessor().setType('VEC4').setArray(new Uint16Array(joints)).setBuffer(buffer),
    )
    .setAttribute(
      'WEIGHTS_0',
      doc.createAccessor().setType('VEC4').setArray(new Float32Array(weights)).setBuffer(buffer),
    )
    .setIndices(doc.createAccessor().setArray(new Uint16Array(indices)).setBuffer(buffer))
    .setMaterial(doc.createMaterial('cloth'));
  const lower = doc.createNode('lower');
  const upper = doc.createNode('upper').setTranslation([0, 2, 0]);
  lower.addChild(upper);
  const ibm = doc
    .createAccessor()
    .setType('MAT4')
    .setArray(
      new Float32Array([
        ...[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
        ...[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -2, 0, 1],
      ]),
    )
    .setBuffer(buffer);
  const skin = doc.createSkin('skin').addJoint(lower).addJoint(upper).setInverseBindMatrices(ibm);
  const meshNode: Node = doc
    .createNode('strip')
    .setMesh(doc.createMesh('strip').addPrimitive(prim))
    .setSkin(skin);
  if (role) setRole(meshNode, role);
  doc.createScene('scene').addChild(lower).addChild(meshNode);
  return doc;
}

/** A static coloured box as a self-contained `.gltf` JSON (embedded base64 buffer). */
export async function boxGltf(): Promise<Uint8Array> {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const p = [
    [-0.5, 0, -0.5],
    [0.5, 0, -0.5],
    [0.5, 1, -0.5],
    [-0.5, 1, -0.5],
    [-0.5, 0, 0.5],
    [0.5, 0, 0.5],
    [0.5, 1, 0.5],
    [-0.5, 1, 0.5],
  ].flat();
  const idx = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2];
  const prim = doc
    .createPrimitive()
    .setAttribute(
      'POSITION',
      doc.createAccessor().setType('VEC3').setArray(new Float32Array(p)).setBuffer(buffer),
    )
    .setIndices(doc.createAccessor().setArray(new Uint16Array(idx)).setBuffer(buffer))
    .setMaterial(doc.createMaterial('wood').setBaseColorFactor([0.5, 0.3, 0.1, 1]));
  doc
    .createScene('scene')
    .addChild(
      doc.createNode('box').setMesh(doc.createMesh('box').addPrimitive(prim)).setScale([2, 2, 2]),
    );
  const glb = await createIO().writeBinary(doc);
  // Re-read and emit a .gltf with an embedded data URI buffer.
  const json = await createIO().binaryToJSON(glb);
  const bin = json.resources[Object.keys(json.resources)[0] ?? ''];
  const gltf = json.json;
  if (gltf.buffers?.[0] && bin) {
    gltf.buffers[0].uri = `data:application/octet-stream;base64,${Buffer.from(bin).toString('base64')}`;
  }
  return new TextEncoder().encode(JSON.stringify(gltf));
}
