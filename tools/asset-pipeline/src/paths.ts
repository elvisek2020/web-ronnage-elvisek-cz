/**
 * Fixed locations of the asset pipeline (docs/milestones/M4.3.md §4). All absolute, resolved from
 * the repo root.
 */
import { resolve } from 'node:path';
import { SHIPPED_ASSET_ROOT } from '@ronnage/content-schema';

export const REPO_ROOT = resolve(import.meta.dirname, '../../..');
/** Downloaded packs (gitignored, docker-ignored; never committed, never shipped). */
export const VENDOR_DIR = resolve(REPO_ROOT, 'assets/vendor');
/** Download evidence written at download time (gitignored source of content/licenses/). */
export const EVIDENCE_DIR = resolve(VENDOR_DIR, '_evidence');
/** Where shipped files go (`AssetFile.file` is relative to it). */
export const PUBLIC_DIR = resolve(REPO_ROOT, SHIPPED_ASSET_ROOT);
export const CONTENT_DIR = resolve(REPO_ROOT, 'content');
/** Generated licence manifest. */
export const MANIFEST_FILE = resolve(CONTENT_DIR, 'assets.yaml');
/** Committed copies of the evidence files. */
export const LICENSES_DIR = resolve(CONTENT_DIR, 'licenses');
/** Generated human-readable credits (served at /CREDITS.md). */
export const CREDITS_FILE = resolve(PUBLIC_DIR, 'CREDITS.md');
/** Recipes: which source files become which shipped files and how. */
export const RECIPES_DIR = resolve(REPO_ROOT, 'tools/asset-pipeline/recipes');
/**
 * Scratch space for extracted archives (untrusted data: extracted only here, never executed).
 * Override with RONNAGE_ASSET_SCRATCH; never inside the repo.
 */
export const DEFAULT_SCRATCH_DIR =
  process.env.RONNAGE_ASSET_SCRATCH ?? resolve(REPO_ROOT, '..', '.ronnage-asset-scratch');
