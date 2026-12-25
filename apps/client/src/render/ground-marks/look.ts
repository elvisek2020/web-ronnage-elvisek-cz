import type { FxGround } from '@ronnage/content-schema';
import { renderCatalog } from '../assets/catalog';

/** `ground` of content/visuals/effects.yaml, null = this build has none and draws no marks. */
export const markLook = (): FxGround | null => renderCatalog()?.visuals.effects?.ground ?? null;
