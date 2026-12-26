import { resolveFeatures } from '@ronnage/shared';
import { expect, it } from 'vitest';
import { CLIENT_FEATURES } from '.';

it('in this order the features hear everything (M4.20): a changed line is a changed game and needs a reason', () => {
  // Parts of the HUD that `App.enterWorld` still wires itself.
  const wired = [{ id: 'quests', after: ['npc'] }, { id: 'character' }, { id: 'map' }];
  expect(resolveFeatures([...CLIENT_FEATURES, ...wired]).map(({ id }) => id)).toEqual([
    'answers', // R3: asks nobody, before `skills`, which will ask it
    'calm', // only sets the pace of the pictures
    'character',
    'combat',
    'events',
    'npc',
    'chest',
    'skills', // R2.1: a feature of its own, before whoever asks for its catalog
    'effects',
    'quests',
    'encounters', // R2.4: before everybody who asks it (`fights`, `people`, `strikes`)
    'event-chains', // R2.3: an object of a quest at hand has the key before a fire
    'fame',
    'fights', // R2.1
    'hazards',
    'lamp', // R3: behind `encounters`, whose fights it begins
    'look',
    'map',
    'passing', // people say something to whoever walks past, once `encounters` and `events` can be asked
    'people',
    'portals', // R2.4: before `travel`, which owns the messages and asks it
    'strikes', // R2.1: draws the blows once everybody has heard of them, as the app did
    'touch',
    'travel',
    'voices',
    'walkers',
  ]);
});
