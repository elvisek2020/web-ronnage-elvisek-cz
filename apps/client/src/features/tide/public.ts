/** The sea that comes and goes (P1), for whoever floats, wades or draws it. Null (`find`) for a content without a tide. */
import { serviceToken } from '@ronnage/shared';
import type { TideSource } from '../../tide/tide-now';

export const TIDE = serviceToken<TideSource>('tide');
