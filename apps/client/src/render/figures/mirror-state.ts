/**
 * R3 (docs/modules/client-answers.md): whom a creature with `person.mirror` looks like: the character that fights it. One for the page, as the fire of
 * `ember-state.ts`: a private fight is seen by its own character alone, so that is always the own one. The feature `answers` says it.
 */
import type { PlayerSnapshot } from '../../net/zone-state';

/** What of a player is seen on his shadow. */
export type Mirrored = Pick<
  PlayerSnapshot,
  'appearance' | 'classId' | 'offhand' | 'weapon' | 'worn'
>;

let mirrored: Mirrored | null = null;
export const setMirrored = (player: Mirrored | null): void => void (mirrored = player);
export const mirroredNow = (): Mirrored | null => mirrored;
