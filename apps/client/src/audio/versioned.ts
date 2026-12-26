/**
 * Paths of sounds with the version of their file (`voices/x.m4a` → `voices/x.m4a?v=<sha8>`), written into the build by
 * vite.config.ts. nginx lets the browser keep such an address for good, like the models (`render/assets/catalog.ts`); one without
 * a version is asked about at every start. Pure, no I/O.
 */
interface ShippedFile {
  file: string;
  sha256?: string | undefined;
}

const FOLDER = 'audio/';

/** `value` with every string that is the path of a shipped sound, however deep, given its version; all else as it was. */
export function withAudioVersions<T>(value: T, files: Iterable<ShippedFile>): T {
  const versions = new Map<string, string>();
  for (const { file, sha256 } of files) {
    if (file.startsWith(FOLDER) && sha256)
      versions.set(file.slice(FOLDER.length), sha256.slice(0, 8));
  }
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') {
      const version = versions.get(node);
      return version ? `${node}?v=${version}` : node;
    }
    if (Array.isArray(node)) return node.map(walk);
    if (node !== null && typeof node === 'object') {
      return Object.fromEntries(Object.entries(node).map(([key, child]) => [key, walk(child)]));
    }
    return node;
  };
  return walk(value) as T;
}
