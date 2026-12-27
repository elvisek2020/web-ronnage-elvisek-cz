/** P2 (docs/milestones/T2.md §7.4): what the content says about a creature that lives in something: its house, its words, how it goes. Pure. */
import type { MobTenant } from '@ronnage/content-schema';
import type { RenderCatalog } from '../assets/catalog';

/** Null = it lives in nothing and says nothing. */
export function mobTenantOf(catalog: RenderCatalog | null, templateId: string): MobTenant | null {
  const { tenants } = catalog ?? {};
  return tenants && Object.hasOwn(tenants, templateId) ? (tenants[templateId] ?? null) : null;
}

/** Beaten, it leaves its house and hurries off. */
export const movesOutWhenBeaten = (catalog: RenderCatalog | null, templateId: string): boolean =>
  mobTenantOf(catalog, templateId)?.defeat === 'moves_out';
