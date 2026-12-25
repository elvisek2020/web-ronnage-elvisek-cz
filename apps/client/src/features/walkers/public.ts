/** People who walk, for the maps, the quests and whoever asks where somebody is (M6.5). */
import { serviceToken } from '@ronnage/shared';
import type { WalkerSource } from '../../npc/walkers';

/** `placeOf`: where somebody who walks is drawn now; null = who stands where the guide says. */
export type Walkers = Pick<WalkerSource, 'placeOf'>;
export const WALKERS = serviceToken<Walkers>('walkers');
