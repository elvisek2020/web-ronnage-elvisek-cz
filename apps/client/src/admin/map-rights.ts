/**
 * M4.17 (docs/milestones/M4.17.md §M5, §M24; ADR 0061, 0062): what a left click on the maps may do. For a
 * player a map is for looking: walking happens in the world. Walking by the atlas is a tool of the staff
 * test mode („Super režim“, any of its switches), the jump to any waystone one of `gm` and `admin`. Pure;
 * the server checks the jump again, a walk it cannot tell from a click on the ground.
 */
import type { ChatStatusMessage, SuperStateMessage } from '@ronnage/protocol';
import { NO_MAP_RIGHTS, type MapRights } from '../ui/atlas/types';
import { isStaffRole } from './admin-model';
import { activeSuperSwitches } from './super-mode';

export function mapRights(
  role: ChatStatusMessage['role'] | undefined,
  superState: Pick<SuperStateMessage, 'speed' | 'health' | 'oneHit'>,
  /** M4.18: `interface.showLocation`. */
  showLocation = false,
): MapRights {
  if (role === undefined || !isStaffRole(role)) return NO_MAP_RIGHTS;
  return {
    walk: activeSuperSwitches(superState).length > 0,
    jump: true,
    coordinates: showLocation,
    characters: true,
  };
}
