/**
 * `pnpm assets:check` (docs/milestones/M4.3.md §4.4): CI-safe consistency check of the shipped
 * files against content/assets.yaml – no vendor folder needed, only reads the repo.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import {
  type AssetManifest,
  AssetManifestSchema,
  SHIPPED_ASSET_DIRS,
  SHIPPED_ASSET_ROOT,
} from '@ronnage/content-schema';
import { parse } from 'yaml';
import { parseGlb } from './gltf-io';
import { renderCredits, sha256 } from './manifest';

export interface AssetCheckIssue {
  /** Repo-relative path the issue is about. */
  readonly file: string;
  readonly message: string;
}

export interface CheckOptions {
  /** Repo root (tests pass a temp copy). */
  readonly repoRoot: string;
}

const MANIFEST = 'content/assets.yaml';
const CREDITS = `${SHIPPED_ASSET_ROOT}/CREDITS.md`;

/** Documentation files inside the shipped folders that are not assets (e.g. audio/CREDITS.md). */
function isDocFile(path: string): boolean {
  return path.toLowerCase().endsWith('.md');
}

async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true, recursive: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    out.push(full);
  }
  return out.sort();
}

interface GltfJson {
  nodes?: { mesh?: number; skin?: number; name?: string; extras?: { role?: unknown } }[];
}

/** Mesh nodes of a skinned GLB without `extras.role` (JSON chunk only). */
export function glbNodesWithoutRole(bytes: Uint8Array): string[] {
  const { json } = parseGlb(bytes);
  const nodes = (json as GltfJson).nodes ?? [];
  if (!nodes.some((node) => node.skin !== undefined)) return [];
  return nodes
    .map((node, index) => ({ node, index }))
    .filter(({ node }) => node.mesh !== undefined && typeof node.extras?.role !== 'string')
    .map(({ node, index }) => node.name ?? `#${index}`);
}

export async function checkAssets(options: CheckOptions): Promise<AssetCheckIssue[]> {
  const root = options.repoRoot;
  const issues: AssetCheckIssue[] = [];
  const issue = (file: string, message: string): void => {
    issues.push({ file, message });
  };

  let manifest: AssetManifest;
  try {
    manifest = AssetManifestSchema.parse(parse(await readFile(join(root, MANIFEST), 'utf8')));
  } catch (error) {
    issue(MANIFEST, `cannot read the manifest: ${(error as Error).message.split('\n')[0]}`);
    return issues;
  }

  const publicDir = join(root, SHIPPED_ASSET_ROOT);
  const onDisk = new Set<string>();
  for (const dir of SHIPPED_ASSET_DIRS) {
    for (const full of await listFiles(join(publicDir, dir))) {
      const rel = relative(publicDir, full).split(sep).join('/');
      if (!isDocFile(rel)) onDisk.add(rel);
    }
  }

  const byFile = new Map(Object.entries(manifest.files).map(([id, file]) => [file.file, id]));
  for (const rel of onDisk) {
    if (!byFile.has(rel)) issue(`${SHIPPED_ASSET_ROOT}/${rel}`, 'file has no manifest entry');
  }

  let total = 0;
  let firstEntry = 0;
  for (const [id, entry] of Object.entries(manifest.files)) {
    const path = `${SHIPPED_ASSET_ROOT}/${entry.file}`;
    total += entry.bytes;
    if (entry.group === 'lobby' || entry.group === 'world') firstEntry += entry.bytes;
    if (!onDisk.has(entry.file)) {
      issue(path, `${id}: file is missing`);
      continue;
    }
    const bytes = new Uint8Array(await readFile(join(publicDir, entry.file)));
    if (bytes.byteLength !== entry.bytes) {
      issue(path, `${id}: size ${bytes.byteLength} B, manifest says ${entry.bytes} B`);
    }
    if (sha256(bytes) !== entry.sha256) issue(path, `${id}: sha256 differs from the manifest`);
    if (bytes.byteLength > entry.max_bytes) {
      issue(path, `${id}: ${bytes.byteLength} B exceeds max_bytes ${entry.max_bytes}`);
    }
    if (entry.file.endsWith('.glb')) {
      try {
        const missing = entry.kind === 'model' ? glbNodesWithoutRole(bytes) : [];
        if (missing.length > 0) {
          issue(path, `${id}: skinned mesh nodes without extras.role: ${missing.join(', ')}`);
        }
      } catch (error) {
        issue(path, `${id}: not a valid GLB (${(error as Error).message})`);
      }
    }
  }
  if (total > manifest.budget.total_bytes) {
    issue(MANIFEST, `shipped files total ${total} B, budget ${manifest.budget.total_bytes} B`);
  }
  if (firstEntry > manifest.budget.first_entry_bytes) {
    issue(
      MANIFEST,
      `first entry (lobby + world) ${firstEntry} B, budget ${manifest.budget.first_entry_bytes} B`,
    );
  }

  for (const [id, pack] of Object.entries(manifest.packs)) {
    const path = `content/${pack.evidence}`;
    let text: string;
    try {
      text = await readFile(join(root, path), 'utf8');
    } catch {
      issue(path, `${id}: evidence copy is missing`);
      continue;
    }
    for (const archive of pack.archives) {
      if (!text.includes(archive.sha256)) {
        issue(path, `${id}: evidence lacks the sha256 of ${archive.file}`);
      }
    }
  }

  let credits: string | undefined;
  try {
    credits = await readFile(join(root, CREDITS), 'utf8');
  } catch {
    issue(CREDITS, 'credits file is missing (run pnpm assets:credits)');
  }
  if (credits !== undefined && credits !== renderCredits(manifest)) {
    issue(CREDITS, 'credits file is out of date (run pnpm assets:credits)');
  }
  return issues;
}
