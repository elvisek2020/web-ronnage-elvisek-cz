/**
 * glTF/GLB loading from pack sources (in memory, no extraction) and deterministic GLB writing.
 */
import { posix } from 'node:path';
import { type Document, type JSONDocument, Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { type AssetFile, WEAR_SLOTS } from '@ronnage/content-schema';
import type { PackSource } from './archive';
import { safeEntryPath } from './archive';

/** Fixed generator string (no version/timestamp, so outputs are byte-stable). */
export const GENERATOR = 'RonnAge asset-pipeline';

/** gltf-transform logs every transform step at INFO; the pipeline prints its own summary. */
const LOGGER = new Logger(Logger.Verbosity.WARN);

export function createIO(): NodeIO {
  return new NodeIO().setLogger(LOGGER).registerExtensions(ALL_EXTENSIONS);
}

const EMBEDDED_BIN_URI = '__embedded_glb.bin';

/** Split a GLB into its JSON chunk and optional BIN chunk (no validation beyond the header). */
export function parseGlb(bytes: Uint8Array): {
  json: unknown;
  bin: Uint8Array<ArrayBuffer> | undefined;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) {
    throw new Error('not a GLB file');
  }
  const length = Math.min(view.getUint32(8, true), bytes.byteLength);
  let offset = 12;
  let json: unknown;
  let bin: Uint8Array<ArrayBuffer> | undefined;
  while (offset + 8 <= length) {
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const end = start + chunkLength;
    if (end > length) throw new Error('truncated GLB chunk');
    if (chunkType === 0x4e4f534a) {
      json = JSON.parse(new TextDecoder().decode(bytes.subarray(start, end)));
    } else if (chunkType === 0x004e4942) {
      bin = bytes.slice(start, end);
    }
    offset = end;
  }
  if (json === undefined) throw new Error('GLB without JSON chunk');
  return { json, bin };
}

/**
 * M6.5: slots a set of clothes draws and the bodies it has them for (`extras.slot`, `extras.body` of its nodes);
 * undefined for every other file.
 */
export function wearPiecesOf(bytes: Uint8Array): AssetFile['pieces'] {
  const json = parseGlb(bytes).json as {
    nodes?: { extras?: { slot?: unknown; body?: unknown } }[];
  };
  const pieces: NonNullable<AssetFile['pieces']> = {};
  for (const slot of WEAR_SLOTS) {
    const bodies = (json.nodes ?? []).flatMap(({ extras }) =>
      extras?.slot === slot && typeof extras.body === 'string' ? [extras.body] : [],
    );
    if (bodies.length > 0) pieces[slot] = [...new Set(bodies)].sort();
  }
  return Object.keys(pieces).length > 0 ? pieces : undefined;
}

/** Read a `.gltf` (with external .bin/images from the same pack) or a `.glb` entry. */
export async function readGltf(source: PackSource, entry: string): Promise<Document> {
  const io = createIO();
  const bytes = await source.read(entry);
  const resources: Record<string, Uint8Array<ArrayBuffer>> = {};
  let json: JSONDocument['json'];
  if (entry.toLowerCase().endsWith('.glb')) {
    const glb = parseGlb(new Uint8Array(bytes));
    json = glb.json as JSONDocument['json'];
    const first = json.buffers?.[0];
    if (first && first.uri === undefined && glb.bin) {
      first.uri = EMBEDDED_BIN_URI;
      resources[EMBEDDED_BIN_URI] = glb.bin;
    }
  } else {
    json = JSON.parse(bytes.toString('utf8')) as JSONDocument['json'];
  }
  const dir = posix.dirname(entry);
  const uris = [
    ...(json.buffers ?? []).map((b) => b.uri),
    ...(json.images ?? []).map((i) => i.uri),
  ].filter(
    (uri): uri is string =>
      typeof uri === 'string' && !uri.startsWith('data:') && uri !== EMBEDDED_BIN_URI,
  );
  const available = new Set(await source.list());
  for (const uri of uris) {
    const decoded = decodeURIComponent(uri);
    const path = safeEntryPath(posix.join(dir, decoded));
    if (!path) throw new Error(`${entry}: unsafe resource uri ${uri}`);
    if (available.has(path)) {
      resources[uri] = new Uint8Array(await source.read(path));
    } else {
      // Missing images are tolerated (replaced or dropped by the recipe); buffers are not.
      const isBuffer = (json.buffers ?? []).some((b) => b.uri === uri);
      if (isBuffer) throw new Error(`${entry}: missing buffer ${uri}`);
      resources[uri] = new Uint8Array(0);
    }
  }
  return io.readJSON({ json, resources });
}

/** Write a document as GLB with the fixed generator string. */
export async function writeGlb(doc: Document): Promise<Uint8Array> {
  const root = doc.getRoot();
  root.getAsset().generator = GENERATOR;
  // GLB holds one buffer: move every accessor into the first one.
  const [first, ...rest] = root.listBuffers();
  if (first) {
    for (const accessor of root.listAccessors()) accessor.setBuffer(first);
    for (const buffer of rest) buffer.dispose();
  }
  return createIO().writeBinary(doc);
}
