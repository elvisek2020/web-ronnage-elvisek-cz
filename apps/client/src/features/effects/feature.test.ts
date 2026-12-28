import type { EffectsMessage } from '@ronnage/protocol';
import { Scene } from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { TEST_BRANCH_GUIDE, withDeeper } from '../../answers/answers-fixture';
import { BranchStore } from '../../answers/branch-store';
import type { ShieldView } from '../../fights/shield';
import type { WorldContext } from '../../host/context';
import { ActionEffects } from '../../render/fx/action-effects';
import { looksFixture, person } from '../../render/fx/fx-fixture';
import { TEST_SKILL_CATALOG } from '../../skills/catalog';
import { ANSWERS } from '../answers/public';
import { FIGHTS } from '../fights/public';
import { effectsFeature } from './feature';

const say = ({ skillId, remainingMs }: EffectsMessage['list'][number]) =>
  `${skillId.slice(6)}:${remainingMs}`;
const ME = 1;
const SLOW = {
  skillId: 'skill.frost_rune',
  kind: 'debuff',
  remainingMs: 6000,
  totalMs: 6000,
} as const;
let shield: Partial<ShieldView> | null = null;

function setup() {
  const told: string[] = [];
  shield = null;
  const part = effectsFeature.create({
    find: (token: unknown) => (token === FIGHTS && shield ? { shield: () => shield } : null),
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
  part.targetChanged!(7);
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

it('P6: what a rule did goes to the world with the blow and the effect, and a creature that is pulled leaves dust', () => {
  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const seen: unknown[] = [];
  const guide = withDeeper(TEST_BRANCH_GUIDE, 3, [
    { kind: 'swallows_first' },
    { kind: 'turned_pulled', stop_m: 1.5, speed_mps: 14 },
    { kind: 'returned_staggers', from: 40, stagger_s: 1.5 },
  ]);
  const answers = new BranchStore(guide, 'class.warden');
  answers.tell({ answer: null, rank: 0, lent: { answer: 'stay', rank: 6, by: 'staff' } });
  const like = TEST_SKILL_CATALOG.skills['skill.heavy_blow']!;
  const part = effectsFeature.create({
    around: { mob: () => null, player: () => null, targetId: null },
    find: (token: unknown) => (token === ANSWERS ? answers : null),
    me: { id: ME, pose: () => ({ x: 0, z: 0 }) },
    skillCatalog: { ...TEST_SKILL_CATALOG, skills: { 'skill.give_back': like } },
    world: {
      showStrikes: () => undefined,
      showEffects: ({ list }: EffectsMessage) => seen.push(...list),
      showMomentAt: (...what: unknown[]) => seen.push(what.slice(0, 3)),
    },
  } as unknown as WorldContext);
  const stagger = { skillId: 'skill.give_back', kind: 'debuff', stagger: true } as const;
  // The server tells of the chosen target only.
  part.targetChanged!(7);
  part.hears!.effects!({ entity: 7, list: [{ ...stagger, remainingMs: 1500, totalMs: 1500 }] });
  expect(seen.splice(0)).toMatchObject([{ dazed: true }]);
  const pressed = {
    skillId: 'skill.come_here',
    kind: 'buff',
    remainingMs: 8000,
    totalMs: 8000,
  } as const;
  part.hears!.effects!({ entity: ME, list: [pressed] });
  seen.length = 0;
  const wolf = (x: number) =>
    part.bodyChanged!({ id: 7, templateId: 'mob.wolf', x, z: 0 } as never);
  wolf(8);
  now += 100;
  wolf(6.6);
  expect(seen).toEqual([['skill.come_here', 8, 0]]);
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
  part.targetChanged!(7);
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

it('the server tells only of the target: the signs of the one before go with the choice', () => {
  const { part, told } = setup();
  const heard = () => told.splice(0);
  part.targetChanged!(7);
  part.hears!.effects!({ entity: 7, list: [SLOW] });
  part.targetChanged!(7);
  expect(heard()).toEqual(['effects 7 frost_rune:6000']);
  part.targetChanged!(8);
  expect(heard()).toEqual(['effects 7']);
  // Still on its way when the player chose somebody else, or nobody.
  part.hears!.effects!({ entity: 7, list: [SLOW] });
  part.hears!.effects!({ entity: 8, list: [SLOW] });
  part.targetChanged!(null);
  part.hears!.effects!({ entity: 8, list: [SLOW] });
  expect(heard()).toEqual(['effects 8 frost_rune:6000', 'effects 8']);
  // Whoever carried no sign needs none taken away, and the own ones stay.
  part.targetChanged!(9);
  part.hears!.effects!({ entity: 9, list: [] });
  part.hears!.effects!({ entity: ME, list: [SLOW] });
  heard();
  part.targetChanged!(null);
  expect(heard()).toEqual([]);
});

it('a sign of a target that was left does not stay on the picture', () => {
  let nowMs = 1000;
  const { looks } = looksFixture();
  const layer = {
    as: 'motes',
    draw: 'glint',
    count: 2,
    from: 'ground',
    spread_m: [0.3, 0.7],
    up_mps: [0.2, 0.6],
    size_m: [0.22, 0.12],
    life_s: [0.5, 0.8],
    every_s: 0.55,
    solid: 0.4,
    follow: true,
  };
  const visuals = looksFixture({
    looks: { ...looks, frost_aura: { palette: 'one', layers: [layer] } },
    skills: { 'skill.frost_rune': { aura: 'frost_aura' } },
  });
  const effects = new ActionEffects(
    new Scene(),
    visuals,
    {
      bodyOf: (id) => person(id),
      heightAt: () => 0,
      headingOf: () => 0,
      isCreature: (id) => id > ME,
      shoots: () => false,
      familyOf: () => 'arcane',
      castOf: () => null,
      playerNear: () => null,
    },
    { now: () => nowMs },
  );
  const part = effectsFeature.create({
    find: () => undefined,
    me: { id: ME },
    world: { showEffects: (message: EffectsMessage) => effects.effects(message) },
  } as unknown as WorldContext);
  part.targetChanged!(2);
  part.hears!.effects!({ entity: 2, list: [SLOW] });
  expect(effects.stage.has('aura:2:skill.frost_rune')).toBe(true);
  part.targetChanged!(3);
  for (let i = 0; i < 100; i++) effects.update((nowMs += 100), false);
  expect(effects.stage.has('aura:2:skill.frost_rune')).toBe(false);
  expect(effects.stage.counts.motes).toBe(0);
});
