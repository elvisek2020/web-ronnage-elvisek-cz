/**
 * Read-only access to the downloaded packs in assets/vendor (ADR 0014). Archive contents are
 * untrusted data: entries are only read into memory or written into the scratch dir under a
 * sanitised relative path, nothing is ever executed, and junk entries (desktop.ini, *.url,
 * .DS_Store, __MACOSX/) are skipped.
 */
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import yauzl from 'yauzl';

/** Entries that are never read (OS metadata, shortcuts). */
export function isJunkEntry(path: string): boolean {
  const parts = path.split('/');
  const base = parts[parts.length - 1] ?? '';
  return (
    parts.includes('__MACOSX') ||
    base === '.DS_Store' ||
    base.toLowerCase() === 'desktop.ini' ||
    base.toLowerCase().endsWith('.url') ||
    base.startsWith('._')
  );
}

/**
 * Normalise an archive entry path; returns null for anything that could escape the target
 * directory (absolute paths, `..`, drive letters, backslashes).
 */
export function safeEntryPath(path: string): string | null {
  if (path.includes('\\') || path.includes('\0')) return null;
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path)) return null;
  const normal = posix.normalize(path);
  if (normal.startsWith('..') || normal.split('/').includes('..')) return null;
  return normal;
}

/** A pack source: either one zip archive or a plain folder of loose files. */
export interface PackSource {
  /** Every readable entry path (sorted, junk removed). */
  list(): Promise<readonly string[]>;
  read(entry: string): Promise<Buffer>;
  close(): void;
}

export async function openZip(file: string): Promise<PackSource> {
  const zip = await new Promise<yauzl.ZipFile>((ok, fail) => {
    yauzl.open(file, { lazyEntries: true, autoClose: false, strictFileNames: false }, (err, z) => {
      if (err) fail(err);
      else ok(z);
    });
  });
  const entries = new Map<string, yauzl.Entry>();
  await new Promise<void>((ok, fail) => {
    zip.on('entry', (entry: yauzl.Entry) => {
      const path = safeEntryPath(entry.fileName);
      if (path && !entry.fileName.endsWith('/') && !isJunkEntry(path) && !entries.has(path)) {
        entries.set(path, entry);
      }
      zip.readEntry();
    });
    zip.on('end', () => ok());
    zip.on('error', fail);
    zip.readEntry();
  });
  const sorted = [...entries.keys()].sort();
  return {
    list: () => Promise.resolve(sorted),
    read: (name) => {
      const entry = entries.get(name);
      if (!entry) return Promise.reject(new Error(`${file}: no entry ${name}`));
      return new Promise<Buffer>((ok, fail) => {
        zip.openReadStream(entry, (err, stream) => {
          if (err) {
            fail(err);
            return;
          }
          const chunks: Buffer[] = [];
          stream.on('data', (c: Buffer) => chunks.push(c));
          stream.on('end', () => ok(Buffer.concat(chunks)));
          stream.on('error', fail);
        });
      });
    },
    close: () => zip.close(),
  };
}

export async function openFolder(dir: string): Promise<PackSource> {
  const out: string[] = [];
  async function walk(current: string): Promise<void> {
    const items = await readdir(current, { withFileTypes: true });
    for (const item of items) {
      const full = join(current, item.name);
      if (item.isDirectory()) await walk(full);
      else if (item.isFile()) {
        const rel = relative(dir, full).split(sep).join('/');
        if (!isJunkEntry(rel)) out.push(rel);
      }
    }
  }
  await walk(dir);
  out.sort();
  return {
    list: () => Promise.resolve(out),
    read: (name) => {
      const safe = safeEntryPath(name);
      if (!safe) return Promise.reject(new Error(`unsafe path ${name}`));
      return readFile(join(dir, safe));
    },
    close: () => undefined,
  };
}

/** Open a vendor location: a `.zip` file or a directory. */
export async function openSource(path: string): Promise<PackSource> {
  const info = await stat(path);
  return info.isDirectory() ? openFolder(path) : openZip(path);
}

/**
 * Write an entry into the scratch dir (never inside the repo) and return the absolute path.
 * The path is re-checked to stay inside `scratchDir`.
 */
export async function extractEntry(
  source: PackSource,
  entry: string,
  scratchDir: string,
): Promise<string> {
  const safe = safeEntryPath(entry);
  if (!safe) throw new Error(`unsafe archive path ${entry}`);
  const target = resolve(scratchDir, safe);
  if (!target.startsWith(resolve(scratchDir) + sep)) throw new Error(`path escapes ${entry}`);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, await source.read(entry));
  return target;
}
