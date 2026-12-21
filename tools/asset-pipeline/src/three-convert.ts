/**
 * FBX/OBJ → glTF conversion in Node with three's loaders and GLTFExporter (ADR 0014: no native
 * converters). Textures are never decoded here (the browser image loaders do not exist in Node):
 * texture loading is stubbed and every material map is dropped before export; recipes attach
 * textures afterwards from the pack's PNG files when needed.
 */
import type { Document } from '@gltf-transform/core';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { createIO } from './gltf-io';

let installed = false;

/** Node shims: no image loading, FileReader for GLTFExporter's binary output. */
function installShims(): void {
  if (installed) return;
  installed = true;
  THREE.TextureLoader.prototype.load = function load(): THREE.Texture {
    return new THREE.Texture();
  };
  const g = globalThis as Record<string, unknown>;
  if (typeof g.FileReader === 'undefined') {
    class NodeFileReader {
      result: ArrayBuffer | string | null = null;
      onloadend: (() => void) | null = null;
      onload: (() => void) | null = null;
      readAsArrayBuffer(blob: Blob): void {
        void blob.arrayBuffer().then((buffer) => {
          this.result = buffer;
          this.onload?.();
          this.onloadend?.();
        });
      }
      readAsDataURL(blob: Blob): void {
        void blob.arrayBuffer().then((buffer) => {
          this.result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(buffer).toString('base64')}`;
          this.onload?.();
          this.onloadend?.();
        });
      }
    }
    g.FileReader = NodeFileReader;
  }
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function parseFbx(bytes: Uint8Array): THREE.Group {
  installShims();
  return new FBXLoader().parse(toArrayBuffer(bytes), '');
}

export function parseObj(objText: string, mtlText?: string): THREE.Group {
  installShims();
  const loader = new OBJLoader();
  if (mtlText) {
    const materials = new MTLLoader().parse(mtlText, '');
    materials.preload();
    loader.setMaterials(materials);
  }
  return loader.parse(objText);
}

/** Replace every material by a plain MeshStandardMaterial keeping colour and vertex colours. */
function plainMaterials(root: THREE.Object3D): void {
  const cache = new Map<THREE.Material, THREE.Material>();
  const convert = (m: THREE.Material): THREE.Material => {
    let out = cache.get(m);
    if (!out) {
      const source = m as THREE.Material & { color?: THREE.Color; vertexColors?: boolean };
      out = new THREE.MeshStandardMaterial({
        name: m.name,
        color: source.color ? source.color.clone() : new THREE.Color(1, 1, 1),
        vertexColors: source.vertexColors ?? false,
        metalness: 0,
        roughness: 1,
        side: m.side,
      });
      cache.set(m, out);
    }
    return out;
  };
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map(convert)
      : convert(mesh.material);
  });
}

/** Export a three scene graph (with optional clips) into a gltf-transform document. */
export async function threeToDocument(
  root: THREE.Object3D,
  animations: readonly THREE.AnimationClip[] = [],
): Promise<Document> {
  installShims();
  plainMaterials(root);
  root.updateMatrixWorld(true);
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(root, {
    binary: true,
    animations: [...animations],
    onlyVisible: false,
    includeCustomExtensions: false,
  });
  if (!(result instanceof ArrayBuffer)) throw new Error('GLTFExporter did not return a GLB');
  return createIO().readBinary(new Uint8Array(result));
}
