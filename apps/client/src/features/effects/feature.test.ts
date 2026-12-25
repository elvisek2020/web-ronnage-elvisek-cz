import { expect, it } from 'vitest';
import type { WorldContext } from '../../host/context';
import { effectsFeature } from './feature';

function setup() {
  const told: string[] = [];
  const part = effectsFeature.create({
    world: {
      showStrikes: (events: readonly unknown[]) => told.push(`strikes ${events.length}`),
      showEffects: ({ entity }: { entity: number }) => told.push(`effects ${entity}`),
      showOwnMoment: (moment: string) => told.push(moment),
    },
  } as unknown as WorldContext);
  return { part, told };
}

it('tells the world of blows and effects', () => {
  const { part, told } = setup();
  const blow = { src: 1, dst: 2, dmg: 3, crit: false, miss: false, killed: false };
  part.hears!.combat_events!({ tick: 1, events: [blow, blow] });
  part.messages!.effects!.handle({ entity: 7, list: [] });
  expect(told).toEqual(['strikes 2', 'effects 7']);
});

it('a quest that goes on is seen, one that is given up is not', () => {
  const { part, told } = setup();
  for (const change of ['accepted', 'progress', 'stage', 'abandoned'] as const) {
    part.messages!.quest_update!.handle({ change, questId: 'quest.a', entry: null });
  }
  expect(told).toEqual(['quest_accepted', 'quest_count', 'quest_step']);
});

it('a page without WebGL plays on', () => {
  const part = effectsFeature.create({ world: null } as unknown as WorldContext);
  expect(() => part.hears!.combat_events!({ tick: 1, events: [] })).not.toThrow();
});
