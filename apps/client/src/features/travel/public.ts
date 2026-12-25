import { serviceToken } from '@ronnage/shared';
import type { WorldTravel } from '../../ui/travel';

/** Waystones for the atlas (a click on a stone) and the lane of moments, which calls the discoveries in turn. */
export const TRAVEL =
  serviceToken<Pick<WorldTravel, 'travelTo' | 'jumpTo' | 'showDiscovery' | 'hideDiscovery'>>(
    'travel',
  );
