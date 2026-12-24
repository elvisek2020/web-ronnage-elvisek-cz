/**
 * M6.2 world atlas (W5, docs/milestones/M6.2.md §12.1, docs/modules/client-world-map.md): the
 * painted map of the whole zone. `createWorldAtlas` is the contract entry point (`types.ts`); the
 * in-game map (`ui/nav`) and the photo mode (W4) both call it.
 */
import { createWorldAtlasView } from './atlas';
import type { CreateWorldAtlas } from './types';

export { NO_MAP_RIGHTS } from './types';
export type {
  AtlasCharacter,
  AtlasDot,
  AtlasQuests,
  CreateWorldAtlas,
  MapRights,
  WorldAtlas,
  WorldAtlasOptions,
} from './types';

export const createWorldAtlas: CreateWorldAtlas = (options) => createWorldAtlasView(options);
