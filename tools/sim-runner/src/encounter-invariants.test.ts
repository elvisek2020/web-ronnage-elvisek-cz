import {
  AoiObserver,
  Casting,
  EncounterRun,
  GAME_MODULES,
  GroundMark,
  HazardCrust,
  HazardPatch,
  Position,
  Private,
  type EntityId,
  type SimEvents,
  type TickReport,
} from '@ronnage/sim';
import {
  createTestSimulation,
  TEST_ENCOUNTER_ID,
  TEST_HARDENS,
  TEST_MARK_RULES,
  TEST_TRIAL_ID,
  withTestDream,
  withTestEncounter,
  withTestTrial,
} from '@ronnage/sim/testing';
import { expect, it } from 'vitest';
import { createEncounterInvariants } from './encounter-invariants';
import { OPEN_ZONE, testContent } from './testing';

const report = (...ended: EntityId[]): TickReport => ({
  ...{ tick: 1, nowMs: 100, commands: [] },
  events: ended.map((mob) => ({
    type: 'encounters.ended',
    payload: { mob } as SimEvents['encounters.ended'],
  })),
});

/** A simulation that is never stepped: the test sets components directly. */
it('R2.4: tell a fight that is left over, seen by others, doubled or fallen back', () => {
  const content = withTestEncounter(testContent(), OPEN_ZONE.id, { x: 20, z: 20 });
  const sim = createTestSimulation({ modules: GAME_MODULES, content });
  const { world } = sim;
  const [leftover, unseen, bounded] = createEncounterInvariants(content);
  const mob = (fighter: EntityId, changes: Partial<EncounterRun> = {}): EntityId => {
    const entity = world.createEntity();
    world.add(entity, Private, { characterIds: [`char-${fighter}`] });
    world.add(entity, EncounterRun, {
      ...{ encounterId: TEST_ENCOUNTER_ID, characterId: `char-${fighter}`, fighter },
      ...{ startedMs: 0, preludeEndsMs: 0, phase: 1, move: 0, moveAtMs: 0, movedMs: null },
      ...{ specialAtMs: 0, turn: null, hurried: false, awaySinceMs: null, result: null },
      endedMs: null,
      ...changes,
    });
    return entity;
  };
  const first = mob(900);
  for (const invariant of [leftover!, unseen!, bounded!]) {
    expect(invariant.check(sim, report())).toBeNull();
  }

  const watcher = world.createEntity();
  world.add(watcher, Position, { x: 1, z: 1, heading: 0 });
  world.add(watcher, AoiObserver, { visible: [first, watcher] });
  expect(unseen!.check(sim, report())).toBe(`#${watcher} sees #${first}`);

  const stray = world.createEntity();
  world.add(stray, Private, { characterIds: ['char-1'] });
  expect(leftover!.check(sim, report())).toBe(`#${stray} belongs to no fight`);
  world.destroyEntity(stray);
  world.add(first, EncounterRun, { ...world.require(first, EncounterRun), result: 'left' });
  expect(leftover!.check(sim, report())).toBeNull();
  expect(leftover!.check(sim, report())).toBe(`#${first} stays after left`);

  world.add(first, EncounterRun, { ...world.require(first, EncounterRun), phase: 0, result: null });
  mob(900);
  mob(901);
  expect(bounded!.check(sim, report(first))).toBe(
    [
      `#${first} fell back to phase 0`,
      '#900 has two fights',
      `3 fights of ${TEST_ENCOUNTER_ID} at once`,
    ].join('; '),
  );
  expect(bounded!.check(sim, report(first))).toContain(`the fight of #${first} ended twice`);
});

it('V1: tells crusts that are too many, over or without their flood', () => {
  const base = testContent();
  const marked = { ...base, balance: { ...base.balance, marks: TEST_MARK_RULES } };
  const content = withTestDream(marked, OPEN_ZONE.id, { x: 20, z: 20 });
  const sim = createTestSimulation({ modules: GAME_MODULES, content });
  const { world } = sim;
  const crusts = createEncounterInvariants(content).find(({ id }) => id === 'crusts_bounded')!;
  const lay = (changes: Partial<HazardCrust> = {}): EntityId => {
    const entity = world.createEntity();
    world.add(entity, HazardCrust, {
      ...{ r: 3, source: 900, skillId: 'skill.t', fromMs: 0, crumblesMs: 9000, untilMs: 9000 },
      ...changes,
    });
    return entity;
  };
  const check = () => crusts.check(sim, report());
  const own = Array.from({ length: TEST_HARDENS.most }, () => lay());
  expect(check()).toBeNull();
  const more = lay();
  expect(check()).toBe(`${TEST_HARDENS.most + 1} crusts of #900`);
  world.destroyEntity(more);
  const clod = lay({ clod: true });
  expect(check()).toBe('clods of #900 without a flood');
  const patch = world.createEntity();
  world.add(patch, HazardPatch, {
    ...{ shape: { kind: 'flood', r: 30 }, heading: 0, hazard: 'ember', source: 900 },
    ...{ skillId: 'skill.t', fromMs: 0, untilMs: 5000, glow: { hpPctPerS: 0.04, carriesMs: 4000 } },
  });
  expect(check()).toBeNull();
  world.destroyEntity(clod);
  const change = (changes: Partial<HazardCrust>) =>
    world.add(own[0]!, HazardCrust, { ...world.require(own[0]!, HazardCrust), ...changes });
  change({ untilMs: 100 });
  expect(check()).toBe(`#${own[0]!} is over since 100; #${own[0]!} goes too soon`);
  change({ untilMs: 9000, carries: { sinceMs: 0, ms: 4000 } });
  expect(check()).toBe(`#${own[0]!} lasts`);
});

it('HN, PV1: tells blows in a silence, casts beside the walls and one draught too many', () => {
  const content = withTestTrial(testContent(), OPEN_ZONE.id, { x: 20, z: 20 });
  const sim = createTestSimulation({ modules: GAME_MODULES, content });
  const { world } = sim;
  const rules = createEncounterInvariants(content).find(({ id }) => id === 'encounter_rules')!;
  const check = () => rules.check(sim, report());
  const mob = world.createEntity();
  const run = (changes: Partial<EncounterRun>) =>
    world.add(mob, EncounterRun, {
      ...{ encounterId: TEST_TRIAL_ID, characterId: 'char-900', fighter: 900 },
      ...{ startedMs: 0, preludeEndsMs: 0, phase: 0, move: 0, moveAtMs: 0, movedMs: null },
      ...{ specialAtMs: 0, turn: null, hurried: false, awaySinceMs: null, result: null },
      ...{ endedMs: null, openUntilMs: 0, silence: null, drops: [], slipsUntilMs: 0, seq: 0 },
      drunk: 2,
      ...changes,
    });
  const mark = world.createEntity();
  const lay = (changes: Partial<GroundMark>) =>
    world.add(mark, GroundMark, {
      ...{ source: mob, skillId: 'skill.t', side: 'mob', shape: { kind: 'circle', r: 3 } },
      ...{ heading: 0, fromMs: 0, landsMs: 9000, spared: [] },
      ...changes,
    });
  run({});
  lay({ loose: true });
  expect(check()).toBeNull();
  world.add(mob, Casting, {
    ...{ skillId: 'skill.t', place: 'skill.t', target: 900, startedMs: 0, endsMs: 9000 },
    ...{ seq: 0, resumeAttack: null },
  });
  expect(check()).toBe(`#${mob} casts beside its walls`);
  world.remove(mob, Casting);
  lay({ source: 901 });
  run({ drunk: 3, silence: { phase: 0, listensMs: 0, endsMs: 9000, loud: null } });
  expect(check()).toBe(`3 draughts in the fight of #${mob}`);
  lay({});
  run({ silence: { phase: 0, listensMs: 0, endsMs: 9000, loud: null } });
  expect(check()).toBe(`#${mob} strikes in a silence`);
});
