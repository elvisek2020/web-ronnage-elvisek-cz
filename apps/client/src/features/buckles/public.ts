import { serviceToken } from '@ronnage/shared';
import type { BucklesView } from '../../buckles/buckle-store';

/** The own buckles (V3). Who uses it has `buckles` in `after`. */
export const BUCKLES = serviceToken<BucklesView>('buckles.own');
