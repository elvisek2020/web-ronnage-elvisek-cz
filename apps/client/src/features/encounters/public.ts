import { serviceToken } from '@ronnage/shared';
import type { EncountersView } from '../../encounters/encounter-store';

/** Private fights (R2.4): the own one, and who else fights something nobody here sees. */
export const ENCOUNTERS = serviceToken<EncountersView>('encounters.now');
