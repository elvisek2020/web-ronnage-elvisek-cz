/**
 * M4.3 (docs/milestones/M4.3.md §12): every bot creates its character with a random, valid
 * appearance from the `/api/meta` catalog, so a load test exercises the server validation and the
 * `PlayerState.appearance` projection. M4.19: the function lives in @ronnage/shared.
 */
export { randomAppearance } from '@ronnage/shared';
