/**
 * M4.3.1 end-to-end scenario `manifest` (docs/milestones/M4.3.1.md §11): every file of
 * `content/assets.yaml` is served by the entrypoint byte-identical to the manifest (HTTP 200, size
 * and sha256 equal, not the SPA fallback), no entry is still `planned`, and the shipped totals stay
 * within the manifest budget (all files and the first entry = groups `lobby` + `world`).
 *
 * Works against any entrypoint that serves the client's public files: the nginx container, `vite
 * preview` or the Vite dev server. Reads only the local manifest and public HTTP; never logs
 * credentials (it uses none).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { E2eError, check, describeError } from './assert';
import { TIMEOUTS } from './config';
import type { E2eOptions } from './m1';

/** One `files` entry of the asset manifest, as far as delivery is concerned. */
export interface ManifestFile {
  id: string;
  file: string;
  sha256: string;
  bytes: number;
  group: string;
  planned: boolean;
}

export interface ManifestSummary {
  files: ManifestFile[];
  totalBudget: number | undefined;
  firstEntryBudget: number | undefined;
}

/** Groups loaded before the first frame of the world (ADR 0014 §7, ADR 0017 §4). */
export const FIRST_ENTRY_GROUPS: readonly string[] = ['lobby', 'world'];

const MANIFEST_FILE = fileURLToPath(new URL('../../../content/assets.yaml', import.meta.url));

/** Parallel downloads (the Vite dev server and nginx both cope; keeps a run under a few seconds). */
const CONCURRENCY = 8;

function scalar(value: string): string {
  return value
    .trim()
    .replace(/^'(.*)'$/, '$1')
    .replace(/^"(.*)"$/, '$1');
}

/**
 * Line scan of `content/assets.yaml` (generated, validated by `pnpm content:check`; the e2e tool
 * has no YAML dependency): the `budget` numbers and per `files` entry its id, file, sha256, bytes,
 * group and planned flag.
 */
export function parseManifest(yaml: string): ManifestSummary {
  const files: ManifestFile[] = [];
  let section = '';
  let current: Partial<ManifestFile> & { id?: string } = {};
  let totalBudget: number | undefined;
  let firstEntryBudget: number | undefined;
  const flush = () => {
    if (current.id && current.file) {
      files.push({
        id: current.id,
        file: current.file,
        sha256: current.sha256 ?? '',
        bytes: current.bytes ?? 0,
        group: current.group ?? '',
        planned: current.planned ?? false,
      });
    }
    current = {};
  };
  for (const line of yaml.split(/\r?\n/)) {
    if (/^\S/.test(line) && !line.startsWith('#')) {
      flush();
      section = line.replace(/:.*$/, '');
      continue;
    }
    if (section === 'budget') {
      const match = /^\s+(total_bytes|first_entry_bytes):\s*(\d+)\s*$/.exec(line);
      if (match?.[1] === 'total_bytes') totalBudget = Number(match[2]);
      if (match?.[1] === 'first_entry_bytes') firstEntryBudget = Number(match[2]);
      continue;
    }
    if (section !== 'files') continue;
    const entry = /^ {2}([\w.-]+):\s*$/.exec(line);
    if (entry) {
      flush();
      current.id = entry[1];
      continue;
    }
    const field = /^ {4}(file|sha256|bytes|group|planned):\s*(.+)$/.exec(line);
    if (!field) continue;
    const [, key, raw = ''] = field;
    const value = scalar(raw);
    if (key === 'file') current.file = value;
    else if (key === 'sha256') current.sha256 = value;
    else if (key === 'bytes') current.bytes = Number(value);
    else if (key === 'group') current.group = value;
    else if (key === 'planned') current.planned = value === 'true';
  }
  flush();
  return { files, totalBudget, firstEntryBudget };
}

/** Served URL of a manifest file (like the client's `assetUrl`: cache-busting `?v=` query). */
export function servedPath(file: ManifestFile): string {
  return `/${file.file}?v=${file.sha256.slice(0, 8)}`;
}

async function fetchBytes(
  baseUrl: string,
  path: string,
): Promise<{ status: number; type: string; body: Buffer }> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUTS.http),
    });
  } catch (error) {
    throw new E2eError(`GET ${path}: request failed: ${describeError(error)}`);
  }
  return {
    status: response.status,
    type: response.headers.get('content-type') ?? '',
    body: Buffer.from(await response.arrayBuffer()),
  };
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runManifest(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const manifest = parseManifest(readFileSync(MANIFEST_FILE, 'utf8'));
  log(`manifest delivery: ${baseUrl} (${manifest.files.length} files in content/assets.yaml)`);
  check(manifest.files.length > 0, 'content/assets.yaml lists no files');

  const planned = manifest.files.filter((file) => file.planned).map((file) => file.id);
  check(planned.length === 0, `planned (unbuilt) asset entries left: ${planned.join(', ')}`);

  const total = manifest.files.reduce((sum, file) => sum + file.bytes, 0);
  const firstEntry = manifest.files
    .filter((file) => FIRST_ENTRY_GROUPS.includes(file.group))
    .reduce((sum, file) => sum + file.bytes, 0);
  if (manifest.totalBudget !== undefined) {
    check(
      total <= manifest.totalBudget,
      `total ${total} B exceeds the budget ${manifest.totalBudget} B`,
    );
  }
  if (manifest.firstEntryBudget !== undefined) {
    check(
      firstEntry <= manifest.firstEntryBudget,
      `first entry (lobby + world) ${firstEntry} B exceeds the budget ${manifest.firstEntryBudget} B`,
    );
  }
  log(`  budgets: total ${total} B, first entry ${firstEntry} B, no planned entry`);

  const queue = [...manifest.files];
  let served = 0;
  const worker = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      const path = servedPath(file);
      const { status, type, body } = await fetchBytes(baseUrl, path);
      check(status === 200, `GET ${path}: expected 200, got ${status}`);
      check(
        !type.includes('text/html'),
        `GET ${path}: got the SPA (${type}) instead of ${file.id}`,
      );
      check(
        body.length === file.bytes,
        `GET ${path}: ${body.length} B, manifest says ${file.bytes} B (${file.id})`,
      );
      const sha = createHash('sha256').update(body).digest('hex');
      check(
        sha === file.sha256,
        `GET ${path}: sha256 ${sha} differs from the manifest (${file.id})`,
      );
      served += 1;
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  log(`  ${served}/${manifest.files.length} files served byte-identical (size + sha256)`);
}
