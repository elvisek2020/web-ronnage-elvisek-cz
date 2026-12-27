/**
 * R2.4 (ADR 0090, docs/modules/encounters.md): `encounters` scenarios on the quest fixture with the invented guardian of
 * `testing/encounter-fixture.ts` (seed 42, ticks of 100 ms). Whether the real fight is a good one, sim-runner guardian.test.ts says; that
 * nothing of it reaches another client, server private.test.ts.
 */
import type { ContentBundle, Encounter } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EmittedEvent, EntityId } from '../../core';
import {
  contextOf,
  TEST_ARENA_M,
  TEST_ENCOUNTER_ID,
  TEST_ENCOUNTER_QUEST_ID,
  TEST_ENCOUNTER_SKILLS,
  TEST_GUARDIAN_HP,
  TEST_HAZARD_RULES,
  TEST_MARK_RULES,
  TEST_PORTAL_DOWN,
  TEST_PORTAL_UP,
  testFormOf,
  withTestBranches,
  withTestEncounter,
  withTestPortals,
  WORLD_TEST_ZONE_ID,
} from '../../testing';
import { questWorld, type QuestWorldOptions } from '../../testing/quest-world';
import { Branch, BRANCHES_COMMANDS, branchStateOf, skillFormOf } from '../branches';
import { autoAttackTargetOf, COMBAT_COMMANDS } from '../combat';
import { applyEffect, isStaggered } from '../effects';
import { GM_COMMANDS } from '../gm';
import { HazardPatch, HazardShelter } from '../hazards';
import { GroundMark } from '../marks';
import { Player, PRESENCE_COMMANDS, Private } from '../presence';
import { questLogOf } from '../quests';
import { REST_COMMANDS } from '../rest';
import { castingOf, cooldownsOf, SKILLS_COMMANDS } from '../skills';
import { Position } from '../spatial';
import { Mob } from '../spawn';
import { TRAVEL_COMMANDS } from '../travel';
import { applyDamage, applyHeal, Dead, Health, markInCombat, VITALS_COMMANDS } from '../vitals';
import { EncounterRun, encounterFighters, ENCOUNTERS_COMMANDS, encounterStateOf } from './index';

const FIRE = { x: 100, z: 60 };
const { spark, cinder, stoke, breath } = TEST_ENCOUNTER_SKILLS;
const PRELUDE_TICKS = 10;
/** The new quest is running and waits for the fight. */
const WAITING = {
  active: [{ questId: TEST_ENCOUNTER_QUEST_ID, period: '', stage: 0, counts: {}, points: {} }],
};

type Change = (content: ContentBundle) => ContentBundle;

function arenaWorld(change: Change = (content) => content, options: QuestWorldOptions = {}) {
  const world = questWorld({
    ...options,
    change: (base) => {
      const { balance } = base;
      const calm: ContentBundle = {
        ...base,
        balance: {
          ...balance,
          marks: TEST_MARK_RULES,
          hazards: { ...TEST_HAZARD_RULES },
          combat: { ...balance.combat, miss_chance: 0, crit_chance: 0, damage_variance: 0 },
          skills: { ...balance.skills, heal_variance: 0, stagger_immune_s: 8 },
        },
      };
      const fight = withTestEncounter(calm, WORLD_TEST_ZONE_ID, FIRE);
      return change(
        withTestPortals(fight, WORLD_TEST_ZONE_ID, { x: 130, z: 60 }, { x: 100, z: 72 }),
      );
    },
  });
  const { sim } = world;
  const ecs = sim.world;
  const events: EmittedEvent[] = [];
  sim.bus.onAny((event) => events.push(event));
  const of = <K extends EmittedEvent['type']>(type: K) =>
    events.filter((e): e is Extract<EmittedEvent, { type: K }> => e.type === type);
  const steps = (ticks: number) => {
    for (let i = 0; i < ticks; i++) sim.step();
  };
  /** Steps until it holds; the test fails when it never does. */
  const until = (holds: () => boolean, ticks = 600): void => {
    for (let i = 0; !holds(); i++) {
      if (i === ticks) throw new Error(`still not so after ${ticks} ticks: ${holds.toString()}`);
      sim.step();
    }
  };
  /** The same with a character nothing can beat. */
  const untilWith = (hero: EntityId, holds: () => boolean, ticks = 600): void =>
    until(() => {
      if (!ecs.has(hero, Dead)) {
        ecs.add(hero, Health, {
          ...ecs.require(hero, Health),
          hp: ecs.require(hero, Health).maxHp,
        });
      }
      return holds();
    }, ticks);
  const start = (actor: EntityId | null, id: unknown = TEST_ENCOUNTER_ID) => {
    const result = world.run(ENCOUNTERS_COMMANDS.start, actor, { id });
    return result.ok ? 'ok' : result.reason;
  };
  const enter = (name: string, at = { x: FIRE.x + 1, z: FIRE.z }, rows: object = WAITING) => {
    const entity = world.join(name, { at, rows });
    ecs.remove(entity, HazardShelter);
    return entity;
  };
  return {
    ...world,
    ecs,
    events,
    of,
    steps,
    until,
    untilWith,
    start,
    enter,
    ctx: contextOf(sim),
    hpOf: (entity: EntityId) => ecs.require(entity, Health).hp,
    setHp: (entity: EntityId, hp: number) => {
      ecs.add(entity, Health, { ...ecs.require(entity, Health), hp });
    },
    /** A character in the middle of its fight, the prelude is over. */
    fight(name = 'hero') {
      const hero = enter(name);
      expect(start(hero)).toBe('ok');
      const { mob } = encounterStateOf(sim, hero)!;
      steps(PRELUDE_TICKS);
      return { hero, mob };
    },
    /** Skills he has begun to cast, in order. */
    casts: (mob: EntityId) =>
      of('skills.cast_started')
        .filter(({ payload }) => payload.entity === mob)
        .map(({ payload }) => payload.skillId),
    ends: () => of('encounters.ended').map(({ payload }) => payload.result),
  };
}

describe('encounters.start: checks in order', () => {
  it('asks for a character, a known fight, life, feet, peace, the place and a quest', () => {
    const w = arenaWorld();
    const hero = w.enter('hero');
    expect(w.start(null)).toBe('invalid');
    expect(w.start(hero, 7)).toBe('invalid');
    expect(w.start(hero, 'encounter.nobody')).toBe('unknown');
    w.run(REST_COMMANDS.sit, hero, { sit: true });
    expect(w.start(hero)).toBe('sitting');
    markInCombat(w.ctx, hero);
    w.run(REST_COMMANDS.sit, hero, { sit: false });
    expect(w.start(hero)).toBe('in_combat');
    w.steps(100);
    w.place(hero, { x: FIRE.x + 3.1, z: FIRE.z });
    expect(w.start(hero)).toBe('too_far');
    w.place(hero, FIRE);
    w.restore(hero);
    expect(w.start(hero)).toBe('not_needed');
    w.restore(hero, WAITING);
    expect(w.start(hero)).toBe('ok');
    expect(w.start(hero)).toBe('running');
    applyDamage(w.ctx, hero, 100_000, null);
    expect(w.start(hero)).toBe('dead');
  });

  it('is never for a bot, and at most `max_running` fight at once', () => {
    const w = arenaWorld();
    const bot = w.enter('bot');
    w.ecs.add(bot, Player, { ...w.ecs.require(bot, Player), bot: true });
    expect(w.start(bot)).toBe('not_needed');
    const [a, b, c] = ['a', 'b', 'c'].map((name) => w.enter(name));
    expect([w.start(a!), w.start(b!), w.start(c!)]).toEqual(['ok', 'ok', 'busy']);
    expect(encounterFighters(w.ecs).map(({ fighter }) => fighter)).toEqual([a, b]);
    // A place is free again as soon as one of them has given up.
    w.place(a!, { x: FIRE.x + 30, z: FIRE.z });
    w.steps(1);
    expect(w.start(c!)).toBe('ok');
  });

  it('refuses the third character of an account, whatever else is free', () => {
    const w = arenaWorld();
    const hero = w.enter('hero');
    const start = (siblings: number) =>
      w.run(ENCOUNTERS_COMMANDS.start, hero, { id: TEST_ENCOUNTER_ID, siblings });
    expect(start(2)).toEqual({ ok: false, reason: 'account_busy' });
    expect(start(1)).toEqual({ ok: true });
  });
});

/** The heroes know an enemy skill too (any will do). */
const withHeroSkill: Change = (content) => ({
  ...content,
  classes: Object.fromEntries(
    Object.entries(content.classes).map(([id, cls]) => [id, { ...cls, skills: [spark] }]),
  ),
});

/** What the attack and the skill of the hero are told, null = nothing was refused. */
function refusals(w: ReturnType<typeof arenaWorld>, hero: EntityId, mob: EntityId) {
  return [
    w.run(COMBAT_COMMANDS.attack, hero, { entityId: mob }),
    w.run(SKILLS_COMMANDS.use, hero, { skillId: spark, targetId: mob }),
  ].map((result) => (result.ok ? null : result.reason));
}

describe('a private fight', () => {
  it('begins with a moment in which nobody strikes', () => {
    const w = arenaWorld(withHeroSkill);
    const hero = w.enter('hero');
    w.start(hero);
    const { mob, preludeMs, phase, phases, remainingMs } = encounterStateOf(w.sim, hero)!;
    expect({ preludeMs, phase, phases, remainingMs }).toEqual({
      preludeMs: 1000,
      phase: 1,
      phases: 3,
      remainingMs: 90_000,
    });
    // He may be selected, and the refusal says that he gets up, not that he is no enemy.
    expect(w.run(COMBAT_COMMANDS.target, hero, { entityId: mob }).ok).toBe(true);
    const tries = () => refusals(w, hero, mob);
    expect(tries()).toEqual(['not_risen', 'not_risen']);
    // Every try is a tick, and so were the beginning and the selection.
    w.steps(PRELUDE_TICKS - 6);
    expect(tries()).toEqual(['not_risen', 'not_risen']);
    expect([castingOf(w.ecs, mob), autoAttackTargetOf(w.ecs, mob)]).toEqual([null, null]);
    // Also in the very tick in which he begins: commands come before he does.
    expect(w.run(COMBAT_COMMANDS.attack, hero, { entityId: mob })).toEqual({
      ok: false,
      reason: 'not_risen',
    });
    expect(castingOf(w.ecs, mob)?.skillId).toBe(spark);
    expect(encounterStateOf(w.sim, hero)).not.toHaveProperty('preludeMs');
    expect(w.run(COMBAT_COMMANDS.attack, hero, { entityId: mob }).ok).toBe(true);
  });

  it('says that he gets up only while he does: never to others, while he waits or when it is over', () => {
    const w = arenaWorld(withHeroSkill);
    const [hero, other] = [w.enter('hero'), w.enter('other')];
    w.start(hero);
    const { mob } = encounterStateOf(w.sim, hero)!;
    expect(refusals(w, other, mob)).toEqual(['not_found', 'not_found']);
    // The connection is lost in the prelude and comes back: the rest of it is still to come.
    const away = (isAway: boolean) =>
      w.run(ENCOUNTERS_COMMANDS.away, null, { entity: hero, away: isAway });
    w.steps(2);
    away(true);
    expect(refusals(w, hero, mob)).toEqual(['not_attackable', 'invalid_target']);
    w.steps(PRELUDE_TICKS);
    away(false);
    expect(refusals(w, hero, mob)).toEqual(['not_risen', 'not_risen']);
    w.steps(PRELUDE_TICKS);
    // Later on he only waits, and when it is over he is there for one more tick.
    away(true);
    expect(refusals(w, hero, mob)).toEqual(['not_attackable', 'invalid_target']);
    away(false);
    w.run(ENCOUNTERS_COMMANDS.cancel, null, { entity: hero });
    expect(refusals(w, hero, mob)).toEqual(['not_attackable', 'not_found']);

    // Given up while he still got up, and beaten.
    const early = arenaWorld(withHeroSkill);
    const quitter = early.enter('hero');
    early.start(quitter);
    const his = encounterStateOf(early.sim, quitter)!.mob;
    early.run(ENCOUNTERS_COMMANDS.cancel, null, { entity: quitter });
    expect(refusals(early, quitter, his)).toEqual(['not_attackable', 'not_found']);
    const beaten = arenaWorld(withHeroSkill);
    const fight = beaten.fight();
    applyDamage(beaten.ctx, fight.mob, 100_000, fight.hero);
    expect(refusals(beaten, fight.hero, fight.mob)).toEqual(['target_dead', 'target_dead']);
  });

  it('is seen, struck and helped by nobody else, and strikes nobody else', () => {
    const w = arenaWorld();
    const { hero, mob } = w.fight();
    // Close enough to stand in every mark under the hero.
    const other = w.enter('other', { x: FIRE.x + 1.5, z: FIRE.z });
    w.until(() => w.ecs.query(GroundMark).length > 0);
    const [mark] = w.ecs.query(GroundMark);
    expect([mob, mark!].map((entity) => w.ecs.get(entity, Private)?.characterIds)).toEqual([
      ['hero'],
      ['hero'],
    ]);
    for (const type of [COMBAT_COMMANDS.target, COMBAT_COMMANDS.attack]) {
      expect(w.run(type, other, { entityId: mob })).toEqual({ ok: false, reason: 'not_found' });
    }
    w.setHp(hero, w.hpOf(hero) - 40);
    // A friend may help the fighter.
    expect(applyHeal(w.ctx, hero, 10, other)).toBe(10);
    w.until(() => w.of('marks.ended').length > 0);
    expect(w.of('marks.ended')[0]!.payload.hit).toEqual([hero]);
    w.setHp(mob, 600);
    w.until(() => w.ecs.query(HazardPatch).length > 0, 200);
    w.setHp(hero, w.ecs.require(hero, Health).maxHp);
    w.steps(10);
    expect(w.of('hazards.burned').map(({ payload }) => payload)).toEqual(
      expect.arrayContaining([expect.objectContaining({ entity: hero, private: true })]),
    );
    expect(w.of('vitals.damaged').some(({ payload }) => payload.entity === other)).toBe(false);
  });

  it('goes by its phases: a blow may end two of them, nothing brings one back', () => {
    const w = arenaWorld();
    const { hero, mob } = w.fight();
    const phaseOf = () => encounterStateOf(w.sim, hero)?.phase;
    w.setHp(mob, 700);
    w.steps(1);
    expect(phaseOf()).toBe(2);
    w.setHp(mob, 1000);
    w.steps(5);
    expect(phaseOf()).toBe(2);
    expect(w.of('encounters.changed').map(({ payload }) => payload.phase)).toEqual([2]);

    const again = arenaWorld();
    const { hero: other, mob: his } = again.fight();
    again.setHp(his, 100);
    again.steps(1);
    expect(encounterStateOf(again.sim, other)?.phase).toBe(3);
    expect(again.of('encounters.changed').map(({ payload }) => payload.phase)).toEqual([3]);
  });

  it('strikes plainly between his moves, takes them in turn, the special first', () => {
    const w = arenaWorld();
    const { hero, mob } = w.fight();
    // 0 s and 6 s after the prelude.
    w.steps(65);
    expect(w.casts(mob)).toEqual([spark, spark]);
    expect(w.of('combat.attack_resolved').some(({ payload }) => payload.src === mob)).toBe(true);
    w.setHp(hero, w.ecs.require(hero, Health).maxHp);
    w.setHp(mob, 700);
    w.steps(80);
    // Stoke 1 s after the phase began, then the pair, the second when the first has landed.
    expect(w.casts(mob).slice(2, 5)).toEqual([stoke, cinder, cinder]);
  });

  it('a share of the health is the same mistake for everybody, and a shield takes it first', () => {
    const w = arenaWorld();
    const { hero, mob } = w.fight();
    const { maxHp } = w.ecs.require(hero, Health);
    w.until(() => w.of('skills.hit').some(({ payload }) => payload.src === mob));
    const hit = w.of('skills.hit').find(({ payload }) => payload.src === mob)!.payload;
    expect(hit).toMatchObject({
      dmg: Math.round(maxHp * 0.2),
      crit: false,
      miss: false,
      mark: true,
    });
  });

  it('unbroken he heals, broken he kneels and takes a quarter more', () => {
    const w = arenaWorld();
    const { mob, hero } = w.fight();
    w.setHp(mob, 600);
    w.untilWith(hero, () => castingOf(w.ecs, mob)?.skillId === stoke);
    const before = w.hpOf(mob);
    w.until(() => castingOf(w.ecs, mob) === null);
    expect(w.hpOf(mob)).toBe(before + 60);

    w.untilWith(hero, () => castingOf(w.ecs, mob)?.skillId === stoke, 300);
    w.setHp(hero, w.ecs.require(hero, Health).maxHp);
    w.sim.bus.emit('skills.cast_ended', {
      entity: mob,
      skillId: stoke,
      result: 'interrupted',
      reason: 'interrupted',
    });
    expect(isStaggered(w.ecs, mob)).toBe(true);
    const swing = w.of('combat.attack_resolved').filter(({ payload }) => payload.src === hero);
    expect(swing).toEqual([]);
    w.run(COMBAT_COMMANDS.attack, hero, { entityId: mob });
    w.until(() => w.of('combat.attack_resolved').some(({ payload }) => payload.src === hero));
    const [first] = w.of('combat.attack_resolved').filter(({ payload }) => payload.src === hero);
    w.steps(40);
    expect(isStaggered(w.ecs, mob)).toBe(false);
    const last = w.of('combat.attack_resolved').findLast(({ payload }) => payload.src === hero)!;
    expect(first!.payload.dmg).toBe(Math.round(last.payload.dmg * 1.25));
  });

  it('R3: he kneels for his broken cast also when a mark somebody held has just staggered him', () => {
    const w = arenaWorld();
    const { mob, hero } = w.fight();
    w.setHp(mob, 600);
    const stagger = (skillId: string) =>
      applyEffect(contextOf(w.sim), mob, {
        ...{ skillId, index: 0, kind: 'debuff' as const, source: hero, durationMs: 1500 },
        ...{ modifiers: [], root: false, stagger: true, perTick: 0, ticks: 0, intervalMs: 0 },
      });
    expect(stagger('skill.held')).toBe(true);
    expect(stagger('skill.other')).toBe(false);
    w.sim.bus.emit('skills.cast_ended', {
      entity: mob,
      skillId: stoke,
      result: 'interrupted',
      reason: 'interrupted',
    });
    w.steps(20);
    expect(isStaggered(w.ecs, mob)).toBe(true);
    w.steps(12);
    expect(isStaggered(w.ecs, mob)).toBe(false);
  });

  it('the last breath leaves one place in the arena, and whoever stands there is safe', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const w = arenaWorld(undefined, { seed });
      const { hero, mob } = w.fight();
      w.place(hero, { x: FIRE.x + 12, z: FIRE.z });
      w.setHp(mob, 300);
      w.until(() => castingOf(w.ecs, mob)?.skillId === breath);
      const mark = w.ecs.query(GroundMark).at(-1)!;
      const middle = w.ecs.require(mark, Position);
      const own = w.ecs.require(hero, Position);
      const away = Math.hypot(middle.x - own.x, middle.z - own.z);
      expect(away).toBeGreaterThanOrEqual(4 - 1e-9);
      expect(away).toBeLessThanOrEqual(9 + 1e-9);
      expect(Math.hypot(middle.x - FIRE.x, middle.z - FIRE.z)).toBeLessThanOrEqual(
        TEST_ARENA_M - 4,
      );
      if (seed % 2 === 0) w.place(hero, middle);
      w.until(() => !w.ecs.exists(mark));
      const { hit } = w.of('marks.ended').at(-1)!.payload;
      expect(hit).toEqual(seed % 2 === 0 ? [] : [hero]);
    }
  });

  it('in the end he hurries: shorter pauses, the same warnings', () => {
    const w = arenaWorld(({ encounters, ...content }) => {
      const flame = encounters![TEST_ENCOUNTER_ID]!;
      const hurry = { after_s: 20, factor: 0.5 };
      return { ...content, encounters: { [TEST_ENCOUNTER_ID]: { ...flame, hurry } } };
    });
    const { hero, mob } = w.fight();
    const begins: number[] = [];
    w.sim.bus.on('skills.cast_started', ({ entity, castMs }) => {
      if (entity !== mob) return;
      expect(castMs).toBe(1800);
      begins.push(w.sim.clock.nowMs);
    });
    for (let i = 0; i < 40; i++) {
      w.setHp(hero, w.ecs.require(hero, Health).maxHp);
      w.steps(10);
    }
    expect(encounterStateOf(w.sim, hero)?.hurried).toBe(true);
    const pauses = begins.slice(1).map((at, i) => at - begins[i]!);
    // 6 s, of which the warning takes 1.8 s; half of the other 4.2 s is left.
    expect(new Set(pauses)).toEqual(new Set([6000, 3900]));
    expect(pauses.indexOf(3900)).toBeGreaterThan(pauses.lastIndexOf(6000));
  });

  it('neither of them gets any health back by walking round the other', () => {
    const w = arenaWorld();
    const { hero, mob } = w.fight();
    w.setHp(mob, 900);
    let last = w.hpOf(hero);
    for (let i = 0; i < 150; i++) {
      // Always on the other side of the arena: marks may hit, plain blows never do.
      const own = w.ecs.require(mob, Position);
      w.place(hero, { x: FIRE.x, z: own.z > FIRE.z ? FIRE.z - 12 : FIRE.z + 12 });
      w.steps(1);
      expect(w.hpOf(hero)).toBeLessThanOrEqual(last);
      last = w.hpOf(hero);
    }
    expect(w.hpOf(mob)).toBe(900);
  });
});

describe('the end of a private fight', () => {
  /** A tick after the end there is nothing left of it but the corpse of a beaten one. */
  const expectNothingLeft = (w: ReturnType<typeof arenaWorld>) => {
    w.until(() => w.ends().length > 0, 1);
    w.steps(1);
    expect(w.ecs.query(Private).filter((entity) => !w.ecs.has(entity, Dead))).toEqual([]);
    expect(w.ecs.query(GroundMark)).toEqual([]);
    expect(w.ecs.query(HazardPatch)).toEqual([]);
  };

  it('won: the quest counts it once, no experience, no drop, and he can be called no more', () => {
    const w = arenaWorld();
    const { hero, mob } = w.fight();
    w.setHp(mob, 600);
    w.until(() => w.ecs.query(HazardPatch).length > 0, 200);
    w.setHp(hero, w.ecs.require(hero, Health).maxHp);
    applyDamage(w.ctx, mob, 100_000, hero);
    expect(w.ends()).toEqual(['won']);
    expect(encounterStateOf(w.sim, hero)).toBeNull();
    expect(questLogOf(w.ecs, hero)!.active.get(TEST_ENCOUNTER_QUEST_ID)?.counts).toEqual({ a: 1 });
    expectNothingLeft(w);
    expect(w.of('progression.xp_gained')).toEqual([]);
    expect(w.of('loot.dropped')).toEqual([]);
    // The corpse lies for as long as every other, seen by nobody else.
    expect(w.ecs.has(mob, Dead)).toBe(true);
    w.steps(120);
    expect(w.ecs.exists(mob)).toBe(false);
    expect(w.start(hero)).toBe('not_needed');
  });

  it('died: a defeat costs nothing, he can be called again', () => {
    const w = arenaWorld();
    const { hero, mob } = w.fight();
    applyDamage(w.ctx, hero, 100_000, mob);
    expect(w.ends()).toEqual(['died']);
    expectNothingLeft(w);
    expect(w.ecs.exists(mob)).toBe(false);
    w.run(VITALS_COMMANDS.respawn, hero, {});
    w.place(hero, FIRE);
    w.steps(100);
    expect(w.start(hero)).toBe('ok');
  });

  it('left: out of the arena, by the staff or through the portal', () => {
    const walk = arenaWorld();
    const { hero } = walk.fight();
    walk.place(hero, { x: FIRE.x + TEST_ARENA_M + 0.1, z: FIRE.z });
    expectNothingLeft(walk);
    expect(walk.ends()).toEqual(['left']);

    const staff = arenaWorld();
    const moved = staff.fight().hero;
    staff.run(GM_COMMANDS.teleport, null, { entity: moved, x: FIRE.x + 2, z: FIRE.z + 2 });
    expect(staff.ends()).toEqual(['left']);
    expectNothingLeft(staff);

    const portal = arenaWorld();
    const gone = portal.enter('gone', { x: FIRE.x, z: FIRE.z + 3 });
    portal.start(gone);
    portal.place(gone, { x: FIRE.x, z: FIRE.z + 11 });
    // In the prelude there is no fight yet.
    expect(portal.run(TRAVEL_COMMANDS.portal, gone, { portalId: TEST_PORTAL_DOWN }).ok).toBe(true);
    portal.until(() => portal.ends().length > 0, 12);
    expect(portal.ends()).toEqual(['left']);
    expectNothingLeft(portal);
  });

  it('time: after `limit_s` he sits down again', () => {
    const w = arenaWorld();
    const { hero } = w.fight();
    for (let i = 0; i < 90; i++) {
      if (w.ends().length > 0) break;
      w.setHp(hero, w.ecs.require(hero, Health).maxHp);
      w.steps(10);
    }
    expect(w.ends()).toEqual(['time']);
    expect(w.of('encounters.ended')[0]!.payload.ms).toBe(90_000);
    expectNothingLeft(w);
  });

  it('cancelled: at once for whoever leaves the zone or is told so by the room', () => {
    const w = arenaWorld();
    w.fight();
    w.run(PRESENCE_COMMANDS.despawn, null, { characterId: 'hero', reason: 'leave' });
    expect(w.ends()).toEqual(['cancelled']);
    expectNothingLeft(w);
    const { hero } = w.fight('second');
    expect(w.run(ENCOUNTERS_COMMANDS.cancel, hero, { entity: hero }).ok).toBe(false);
    expect(w.run(ENCOUNTERS_COMMANDS.cancel, null, { entity: hero }).ok).toBe(true);
    expect(w.ends()).toEqual(['cancelled', 'cancelled']);
    expectNothingLeft(w);
    // Without a fight there is nothing to end.
    expect(w.run(ENCOUNTERS_COMMANDS.cancel, null, { entity: hero }).ok).toBe(true);
  });

  it('a lost connection: he waits `absent_s`, goes on where he was, and does not wait for ever', () => {
    const w = arenaWorld();
    const { hero, mob } = w.fight();
    w.steps(5);
    expect(castingOf(w.ecs, mob)?.skillId).toBe(spark);
    const away = (is: boolean) =>
      expect(w.run(ENCOUNTERS_COMMANDS.away, null, { entity: hero, away: is }).ok).toBe(true);
    away(true);
    expect(w.ecs.query(GroundMark)).toEqual([]);
    const hp = w.hpOf(hero);
    w.steps(48);
    expect([castingOf(w.ecs, mob), autoAttackTargetOf(w.ecs, mob)]).toEqual([null, null]);
    expect(w.hpOf(hero)).toBe(hp);
    away(false);
    w.steps(3);
    expect(autoAttackTargetOf(w.ecs, mob)).toBe(hero);
    // What the lost connection broke off is gone for good: nobody comes back into a mark that is about to strike.
    expect([castingOf(w.ecs, mob), w.casts(mob).length]).toEqual([null, 1]);
    expect(w.ecs.query(GroundMark)).toEqual([]);
    // The next move comes 6 s after the last one, the time of waiting not counted.
    const { nowMs } = w.sim.clock;
    w.until(() => w.casts(mob).length === 2, 80);
    expect(w.sim.clock.nowMs - nowMs).toBeGreaterThan(4000);
    away(true);
    w.steps(48);
    expect(w.ends()).toEqual([]);
    w.steps(3);
    expect(w.ends()).toEqual(['cancelled']);
    expectNothingLeft(w);
  });

  it('nobody wins by pulling the plug: while he waits nobody strikes him, and no blow goes on by itself', () => {
    const w = arenaWorld();
    const { hero, mob } = w.fight();
    w.run(COMBAT_COMMANDS.attack, hero, { entityId: mob });
    w.until(() => w.hpOf(mob) < TEST_GUARDIAN_HP);
    w.run(ENCOUNTERS_COMMANDS.away, null, { entity: hero, away: true });
    const hp = w.hpOf(mob);
    expect(autoAttackTargetOf(w.ecs, hero)).toBeNull();
    w.steps(40);
    expect(w.hpOf(mob)).toBe(hp);
    expect(w.run(COMBAT_COMMANDS.attack, hero, { entityId: mob })).toEqual({
      ok: false,
      reason: 'not_attackable',
    });
    w.run(ENCOUNTERS_COMMANDS.away, null, { entity: hero, away: false });
    w.steps(1);
    expect(w.run(COMBAT_COMMANDS.attack, hero, { entityId: mob }).ok).toBe(true);
    w.until(() => w.hpOf(mob) < hp);
  });

  it('he is still there after the step that ended it, whoever ended it: its events ask whose he was', () => {
    const ways: [string, (w: ReturnType<typeof arenaWorld>, hero: EntityId) => unknown][] = [
      ['left', (w, hero) => w.run(GM_COMMANDS.teleport, null, { entity: hero, ...FIRE })],
      ['cancelled', (w, hero) => w.run(ENCOUNTERS_COMMANDS.cancel, null, { entity: hero })],
      ['cancelled', (w) => w.leave('hero')],
    ];
    for (const [result, end] of ways) {
      const w = arenaWorld();
      const { hero, mob } = w.fight();
      end(w, hero);
      expect(w.ends()).toEqual([result]);
      expect(w.ecs.get(mob, Private)?.characterIds).toEqual(['hero']);
      w.steps(1);
      expect(w.ecs.exists(mob)).toBe(false);
    }
  });

  it('one blow of the staff ends him in any phase', () => {
    const w = arenaWorld();
    const { hero, mob } = w.fight();
    w.run(GM_COMMANDS.super, null, { entity: hero, speedFactor: 1, health: true, oneHit: true });
    w.run(COMBAT_COMMANDS.attack, hero, { entityId: mob });
    w.until(() => w.ends().length > 0, 60);
    expect(w.ends()).toEqual(['won']);
  });
});

describe('the gate of a portal', () => {
  it('opens with its quest, stays open after it and lets everybody down', () => {
    const w = arenaWorld();
    const through = (entity: EntityId, portalId: string) => {
      const result = w.run(TRAVEL_COMMANDS.portal, entity, { portalId });
      return result.ok ? 'ok' : result.reason;
    };
    const low = { x: 130, z: 60 };
    const hero = w.enter('hero', low, {});
    expect(through(hero, TEST_PORTAL_UP)).toBe('locked');
    w.restore(hero, WAITING);
    expect(through(hero, TEST_PORTAL_UP)).toBe('ok');
    w.steps(12);
    expect(w.ecs.require(hero, Position)).toMatchObject({ x: 102, z: 72 });
    w.restore(hero, {});
    expect(through(hero, TEST_PORTAL_DOWN)).toBe('ok');
    w.steps(12);
    w.restore(hero, { done: [TEST_ENCOUNTER_QUEST_ID] });
    expect(through(hero, TEST_PORTAL_UP)).toBe('ok');
  });
});

it('the same seed gives the same fight, and the creatures of the zone do not notice it', () => {
  const run = () => {
    const w = arenaWorld();
    const { hero, mob } = w.fight();
    w.run(COMBAT_COMMANDS.attack, hero, { entityId: mob });
    for (const hp of [690, 340]) {
      w.setHp(hero, w.ecs.require(hero, Health).maxHp);
      w.setHp(mob, hp);
      w.steps(60);
    }
    expect(w.ecs.query(Mob).length).toBeGreaterThan(1);
    expect(w.ecs.query(EncounterRun)).toHaveLength(w.ends().length === 0 ? 1 : 0);
    return JSON.stringify(w.events);
  };
  expect(run()).toBe(run());
});

describe('R3: a fight that lends an answer', () => {
  const lending = (more: Partial<Encounter> = {}): Change => {
    return ({ encounters, ...content }) => {
      const flame: Encounter = { ...encounters![TEST_ENCOUNTER_ID]!, lends: 'stay', ...more };
      return withTestBranches({ ...content, encounters: { [TEST_ENCOUNTER_ID]: flame } });
    };
  };
  const stateOf = (w: ReturnType<typeof arenaWorld>, entity: EntityId) =>
    branchStateOf(w.ecs, entity);
  const LENT = { answer: null, rank: 0, lent: { answer: 'stay', rank: 1, by: 'trial' } };

  it('the first button is there from the first word to the last, and the cooldown of its place runs on', () => {
    const w = arenaWorld(lending());
    const hero = w.enter('hero');
    const [place] = w.sim.content.classes[w.ecs.require(hero, Player).classId]!.skills;
    expect(stateOf(w, hero)).toBeNull();
    expect(w.start(hero)).toBe('ok');
    expect(stateOf(w, hero)).toEqual(LENT);
    expect(skillFormOf(w.ctx, hero, place!)).toBe(testFormOf(place!, 'stay'));
    w.steps(PRELUDE_TICKS);
    const { mob } = encounterStateOf(w.sim, hero)!;
    const payload = { entries: [{ skillId: place!, remainingMs: 9000, totalMs: 9000 }] };
    w.run(SKILLS_COMMANDS.restoreCooldowns, hero, { gcdMs: 0, gcdTotalMs: 0, ...payload });
    applyDamage(w.ctx, mob, 100_000, hero);
    expect(w.ends()).toEqual(['won']);
    expect(stateOf(w, hero)).toBeNull();
    expect(skillFormOf(w.ctx, hero, place!)).toBe(place);
    expect(cooldownsOf(w.ecs, hero, w.sim.clock.nowMs).entries).toMatchObject([
      { skillId: place, totalMs: 9000 },
    ]);
  });

  it('every other end takes it back too, and the own answer lies under it untouched', () => {
    const ends: Record<string, (w: ReturnType<typeof arenaWorld>, hero: EntityId) => void> = {
      died: (w, hero) => applyDamage(w.ctx, hero, 100_000, null),
      left: (w, hero) => w.place(hero, { x: FIRE.x + TEST_ARENA_M + 1, z: FIRE.z }),
      cancelled: (w, hero) => w.run(ENCOUNTERS_COMMANDS.cancel, null, { entity: hero }),
    };
    for (const [result, end] of Object.entries(ends)) {
      const w = arenaWorld(lending());
      const hero = w.enter('hero');
      const own = { answer: 'go', rank: 1 } as const;
      w.run(BRANCHES_COMMANDS.restore, null, { entity: hero, ...own });
      expect(w.start(hero)).toBe('ok');
      expect(stateOf(w, hero)).toEqual({ ...LENT, ...own });
      end(w, hero);
      w.until(() => w.ends().length > 0, 2);
      expect(w.ends()).toEqual([result]);
      expect(stateOf(w, hero)).toEqual(own);
    }
    // Whoever leaves the world takes nothing along that could stay.
    const w = arenaWorld(lending());
    w.fight();
    w.run(PRESENCE_COMMANDS.despawn, null, { characterId: 'hero', reason: 'leave' });
    expect(w.ends()).toEqual(['cancelled']);
    expect(w.ecs.query(Branch)).toEqual([]);
  });

  it('with `free_after` whoever has finished that quest calls it as often as it likes, nobody else', () => {
    const w = arenaWorld(lending({ free_after: TEST_ENCOUNTER_QUEST_ID }));
    const again = w.enter('again', undefined, { done: [TEST_ENCOUNTER_QUEST_ID] });
    for (let i = 0; i < 2; i++) {
      expect(w.start(again)).toBe('ok');
      w.run(ENCOUNTERS_COMMANDS.cancel, null, { entity: again });
      w.steps(2);
    }
    expect(w.start(w.enter('never', undefined, {}))).toBe('not_needed');
    // The quest itself asks as before.
    expect(w.start(w.enter('waiting'))).toBe('ok');
  });
});
