/**
 * Asset pipeline (M4.3, docs/milestones/M4.3.md §4, ADR 0014, docs/assets.md). Owner: W1.
 * - `buildAssets`: vendor archives + recipes → curated GLB/WebP under apps/client/public/game/,
 *   regenerated content/assets.yaml, content/licenses/*.txt and apps/client/public/CREDITS.md.
 *   Deterministic (same inputs → byte-identical outputs). Needs assets/vendor (local only).
 * - `checkAssets`: CI-safe consistency check without the vendor folder (files ↔ manifest sha256,
 *   bytes, budgets, orphans, evidence, credits up to date, roles on skinned meshes).
 * - `importIcons`: painted icons (PNG folder → WebP, recipes, manifest, evidence, credits; M4.15).
 * - `generateWardrobe`, `writeWardrobe`: visible armour, weapons and hair for hoods (tools/wardrobe → files,
 *   recipes, manifest, evidence, credits; M6.5).
 * - `makeVoices`, `writeVoices`: spoken greetings (recordings + recipes/voices.yaml → clips, manifest, evidence, credits;
 *   M6.5).
 * - `renderCredits`: the CREDITS.md text for a manifest (pure).
 */
export { buildAssets, type BuildOptions, type BuildReport, writeCredits } from './build';
export {
  type AssetCheckIssue,
  checkAssets,
  type CheckOptions,
  glbNodesWithoutRole,
  plannedAssetIds,
} from './check';
export {
  ICON_KINDS,
  ICON_PACK,
  type IconImportOptions,
  type IconImportReport,
  type IconKind,
  type IconPaths,
  iconTarget,
  importIcons,
} from './icons';
export { parseEvidence, renderCredits, sha256 } from './manifest';
export {
  generateWardrobe,
  staleWardrobe,
  type WardrobeOutput,
  type WardrobeReport,
  writeWardrobe,
} from './wardrobe';
export {
  checkVoices,
  makeVoices,
  misplacedWords,
  probeRecording,
  VOICES_DIR,
  type VoicesReport,
  writeVoices,
} from './voices';
