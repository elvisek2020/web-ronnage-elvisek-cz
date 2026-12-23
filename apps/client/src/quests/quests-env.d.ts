/**
 * M6.1 (docs/milestones/M6.1.md §4): quests, chapters, boards, objects, rules and map hints from the
 * content bundle (`questCatalogOf` of @ronnage/content-schema), null for a bundle without quests. Served
 * by a Vite plugin like `virtual:ronnage-zone-collision` (W4, vite.config.ts); import it dynamically
 * (own chunk, loaded with the world).
 */
declare module 'virtual:ronnage-quests' {
  import type { QuestCatalog } from '@ronnage/content-schema';

  const catalog: QuestCatalog | null;
  export default catalog;
}
