import { resolveFeatures } from '@ronnage/shared';
import { expect, it } from 'vitest';
import { CLIENT_FEATURES } from '.';

it('in this order the features hear everything (M4.20): a changed line is a changed game and needs a reason', () => {
  // Parts of the HUD that `App.enterWorld` still wires itself.
  const wired = [{ id: 'quests', after: ['npc'] }, { id: 'character' }, { id: 'map' }];
  expect(resolveFeatures([...CLIENT_FEATURES, ...wired]).map(({ id }) => id)).toEqual([
    'answers', // R3: asks nobody, before `skills`, which will ask it
    'buckles', // V3: asks nobody, only keeps what the server says
    'calm', // only sets the pace of the pictures
    'castle', // H1: asks for the log of quests once there is a `self`; nobody asks it
    'character',
    'combat',
    'events',
    'npc',
    'chest',
    'creatures', // their voices: asks nobody, nobody asks it
    'skills', // R2.1: a feature of its own, before whoever asks for its catalog
    'effects',
    'quests',
    'encounters', // R2.4: before everybody who asks it (`fights`, `people`, `strikes`)
    'event-chains', // R2.3: an object of a quest at hand has the key before a fire
    'fame',
    'fights', // R2.1
    'finds', // P1: only for a content with finds of the ebb
    'hazards',
    'indoors', // H1: rooms of the map; asks nobody
    'lamp', // R3: behind `encounters`, whose fights it begins
    'lamps', // P3: nobody asks it but its own layer
    'lessons', // R3, addendum: only a tab of a talk and a sign over a head; nobody asks it
    'lights', // P5: behind the log of quests
    'look',
    'map',
    'party', // D1: behind the maps and the talks, nobody asks it
    'passing', // people say something to whoever walks past, once `encounters` and `events` can be asked
    'people',
    'portals', // R2.4: before `travel`, which owns the messages and asks it
    'quality-offer', // a slow computer: asks nobody, nobody asks it
    'seen', // P2: hears the log of quests, nobody asks it
    'sidekick', // D2: the companion, behind the quests and the people; nobody asks it
    'smith', // V3: the tab of the buckles in the talk; nobody asks it
    'strikes', // R2.1: draws the blows once everybody has heard of them, as the app did
    'tide', // P1: after `skills`, which knows the speed; only for a content with a tide
    'touch',
    'travel',
    'trials', // HN, PV1: follows the store of `encounters`; nobody but its banner asks it
    'voices',
    'walkers',
  ]);
});
