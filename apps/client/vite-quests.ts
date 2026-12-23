import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';
// Same reason as in vite.config.ts: pure, type-only imports, so the builder is imported by path.
import { questCatalogOf } from '../../packages/content-schema/src/quest-catalog.ts';
import type { QuestCatalogSource } from '../../packages/content-schema/src/quest-catalog.ts';

const QUESTS_ID = 'virtual:ronnage-quests';
const RESOLVED_QUESTS_ID = `\0${QUESTS_ID}`;

/**
 * M6.1 (docs/milestones/M6.1.md §9): serves `virtual:ronnage-quests`, the quest catalog of the
 * content bundle with its map hints (`QuestCatalog`), null for a bundle without quests. Imported
 * dynamically, so it becomes its own hashed chunk. The Vitest project `client` uses the plugin too
 * (vitest.config.ts); there a missing bundle also gives null.
 */
export function ronnageQuests(bundlePath: string, { optional = false } = {}): Plugin {
  const catalogOf = () => {
    let text: string;
    try {
      text = readFileSync(bundlePath, 'utf8');
    } catch (error) {
      if (optional) return null;
      throw error;
    }
    // content-build validated the bundle.
    return questCatalogOf(JSON.parse(text) as QuestCatalogSource);
  };
  return {
    name: 'ronnage-quests',
    resolveId(id) {
      return id === QUESTS_ID ? RESOLVED_QUESTS_ID : null;
    },
    load(id) {
      if (id !== RESOLVED_QUESTS_ID) return null;
      if (!optional) this.addWatchFile(bundlePath);
      return `export default JSON.parse(${JSON.stringify(JSON.stringify(catalogOf()))});\n`;
    },
  };
}
