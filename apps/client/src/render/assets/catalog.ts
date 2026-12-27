/**
 * The render catalog baked into the build (M4.3, docs/milestones/M4.3.md §7.1): shipped asset
 * files with their cache-busting version, the customisation catalog, class visuals, the render
 * mapping (`visuals`); M4.8.1 dropped the pack credits (the "O hře" panel no longer lists packs,
 * the full list stays in the shipped `/CREDITS.md`). Built by `renderCatalogOf` in vite.config.ts from the
 * content bundle; read only through this module (tests inject one with `setRenderCatalogForTests`).
 * FINAL (designer): shape changes go through the integrator.
 */
import type {
  AppearanceCatalog,
  AssetKind,
  AssetLoadGroup,
  ClassAppearance,
  MobPerson,
  MobTenant,
  Visuals,
} from '@ronnage/content-schema';

/** One shipped file (`content/assets.yaml` entry reduced to what the client needs). */
export interface RenderAsset {
  /** Path under the site root / `BASE_URL`, e.g. `game/characters/body_sturdy.glb`. */
  readonly file: string;
  /** First 8 hex digits of the file's sha256 (cache-busting query). */
  readonly v: string;
  readonly kind: AssetKind;
  readonly bytes: number;
  readonly group: AssetLoadGroup;
  /** Animation clip names inside the file (models and animation sets). */
  readonly clips?: readonly string[];
}

export interface RenderCatalog {
  /** Asset id (`asset.*`) -> file. */
  readonly assets: Readonly<Record<string, RenderAsset>>;
  readonly appearance: AppearanceCatalog;
  /** Class id -> class visuals (colour, outfit, gear, attack clip, default appearance). */
  readonly classes: Readonly<Record<string, ClassAppearance>>;
  readonly visuals: Visuals;
  /** R2.2: creatures that are people (`mobPeopleOf`): mob id → what it wears and shouts. Absent = there are none. */
  readonly people?: Readonly<Record<string, MobPerson>>;
  /** P2: creatures with a roof, words or a way out of their own (`mobTenantsOf`): by mob id. Absent = there are none. */
  readonly tenants?: Readonly<Record<string, MobTenant>>;
}

let override: RenderCatalog | null | undefined;

/** The baked catalog, or null (bundle without M4.3 parts, or no Vite define as under Vitest). */
export function renderCatalog(): RenderCatalog | null {
  if (override !== undefined) return override;
  return typeof __RENDER_CATALOG__ === 'undefined' ? null : __RENDER_CATALOG__;
}

/** Tests only: replaces the baked catalog (`undefined` restores it). */
export function setRenderCatalogForTests(catalog: RenderCatalog | null | undefined): void {
  override = catalog;
}

/** Base URL of the site (`import.meta.env.BASE_URL`, `/` under Vitest). */
function baseUrl(): string {
  const base = (import.meta.env as { BASE_URL?: string } | undefined)?.BASE_URL;
  return typeof base === 'string' && base.length > 0 ? base : '/';
}

/** Absolute URL of an asset (`<BASE_URL><file>?v=<sha8>`), or null for an unknown id. */
export function assetUrl(catalog: RenderCatalog, assetId: string): string | null {
  const asset = Object.hasOwn(catalog.assets, assetId) ? catalog.assets[assetId] : undefined;
  if (!asset) return null;
  const base = baseUrl();
  return `${base.endsWith('/') ? base : `${base}/`}${asset.file}?v=${asset.v}`;
}

/** Asset ids of a load group (stable order), e.g. everything to prefetch when the lobby opens. */
export function assetIdsOfGroup(catalog: RenderCatalog, group: AssetLoadGroup): string[] {
  return Object.keys(catalog.assets)
    .filter((id) => catalog.assets[id]?.group === group)
    .sort();
}
