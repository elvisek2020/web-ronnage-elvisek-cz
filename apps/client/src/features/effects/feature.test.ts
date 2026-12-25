import type { EffectsMessage } from '@ronnage/protocol';
import { afterEach, expect, it, vi } from 'vitest';
import type { ShieldView } from '../../fights/shield';
import type { WorldContext } from '../../host/context';
import { effectsFeature } from './feature';

const say = ({ skillId, remainingMs }: EffectsMessage['list'][number]) =>
  `${skillId.slice(6)}:${remainingMs}`;
const ME = 1;
let shield: Partial<ShieldView> | null = null;

function setup() {
  const told: string[] = [];
  shield = null;
  const part = effectsFeature.create({
    find: () => shield && { shield: () => shield },
    me: { id: ME },
    world: {
      showStrikes: (events: readonly unknown[]) => told.push(`strikes ${events.length}`),
      showEffects: ({ entity, list }: EffectsMessage) =>
        told.push([`effects ${entity}`, ...list.map(say)].join(' ')),
      showOwnMoment: (moment: string) => told.push(moment),
    },
  } as unknown as WorldContext);
  return { part, told };
}

it('tells the world of blows and effects', () => {
  const { part, told } = setup();
  const blow = { src: 1, dst: 2, dmg: 3, crit: false, miss: false, killed: false };
  part.hears!.combat_events!({ tick: 1, events: [blow, blow] });
  part.hears!.effects!({ entity: 7, list: [] });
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
  const part = effectsFeature.create({ world: null, me: { id: ME } } as unknown as WorldContext);
  expect(() => part.hears!.combat_events!({ tick: 1, events: [] })).not.toThrow();
});

afterEach(() => vi.restoreAllMocks());

it('the own shield is one of the own effects, told when it comes, with every list and when it goes (R2.1)', () => {
  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const { part, told } = setup();
  const heard = () => told.splice(0);
  const haste = { skillId: 'skill.haste', kind: 'buff', remainingMs: 5000, totalMs: 5000 } as const;
  part.hears!.effects!({ entity: ME, list: [haste] });
  part.frame!(now);
  expect(heard()).toEqual(['effects 1 haste:5000']);
  now = 3000;
  shield = { points: 40, skillId: 'skill.shell', remainingMs: 8000, totalMs: 8000 };
  part.frame!(now);
  part.frame!(now);
  // The rest of the list is as old as it is.
  expect(heard()).toEqual(['effects 1 haste:3000 shell:8000']);
  part.hears!.effects!({ entity: ME, list: [] });
  part.hears!.effects!({ entity: 7, list: [] });
  expect(heard()).toEqual(['effects 1 shell:8000', 'effects 7']);
  shield = { points: 0, skillId: null, remainingMs: 0, totalMs: 0 };
  part.frame!(now);
  expect(heard()).toEqual(['effects 1']);
});

it('the shell of a shield that broke with the last blow goes with it, it does not stay round the dead', () => {
  const { part, told } = setup();
  shield = { points: 40, skillId: 'skill.shell', remainingMs: 8000, totalMs: 8000 };
  part.frame!(1000);
  told.length = 0;
  part.hears!.died!({ killerId: 9 });
  shield = { points: 0, skillId: null, remainingMs: 0, totalMs: 0 };
  // The list of the server never had it, so nobody else says that it is over.
  part.frame!(1016);
  expect(told).toEqual(['effects 1']);
});
