import { resolveFeatures } from '@ronnage/shared';
import { expect, it } from 'vitest';
import { CLIENT_FEATURES } from '.';

it('in this order the features hear everything (M4.20): a changed line is a changed game and needs a reason', () => {
  // Parts of the HUD that `App.enterWorld` still wires itself.
  const wired = [
    { id: 'quests', after: ['npc'] },
    { id: 'skills' },
    { id: 'character' },
    { id: 'map' },
  ];
  expect(resolveFeatures([...CLIENT_FEATURES, ...wired]).map(({ id }) => id)).toEqual([
    'character',
    'combat',
    'events',
    'npc',
    'chest',
    'effects',
    'quests',
    'fame',
    'hazards',
    'look',
    'map',
    'skills',
    'touch',
    'travel',
    'voices',
    'walkers',
  ]);
});
