import {
  type CastEndMessage,
  type CastMessage,
  type CombatEventMessage,
  type CombatEventsMessage,
  type CooldownsMessage,
  type EffectsMessage,
  ERROR_CODES,
  type SelfMessage,
  type SkillRejectedMessage,
  type SkillsMessage,
  type StatsMessage,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { testDeps } from './fixtures';
import {
  counterValue,
  eventually,
  joinAs,
  mobsOf,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';
import {
  DUMMY,
  DUMMY_AT,
  KNOWN_AT_1,
  SKILL,
  SKILL_NUMBERS,
  SKILL_ZONE,
  skillContent,
} from './support-skills';

/**
 * Skills through the room (M7.md §3, §8.2, ADR 0031): `skill_use` -> sim `skills.use` ->
 * `combat_events` entries with `skill`, `cooldowns`, `skill_rejected` reasons (+ `seq`), the rate
 * limit, `cast` / `cast_end`, `PlayerState.casting/castMs/targetId` for others, `effects` of the own
 * character and of the selected target, effective numbers in `stats`, and the state again after a
 * takeover. Needs the real `skills` / `effects` bodies (writer W1).
 */
const ZONE = SKILL_ZONE.id;
const TIMEOUT_MS = 20_000;

let harness: RoomHarness;

beforeAll(async () => {
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({ tokens, characters, zoneId: ZONE, content: skillContent() }),
  );
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Joined = Player & { self: number; characterId: string };

let names = 0;
let seq = 0;

/** Joins a fresh test-class character at (x, z) and waits until it sees itself. */
async function joinAt(x: number, z: number): Promise<Joined> {
  names += 1;
  const character = harness.characters.add({ name: `Sesilatel${names}`, zoneId: ZONE, x, z });
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, characterId: character.id };
}

/** Next to the dummy (inside the strike range). */
const joinNextToDummy = () => joinAt(DUMMY_AT.x - 2, DUMMY_AT.z);

/** Waits for the living dummy in the client's view and returns its entity id. */
async function dummyOf(player: Player): Promise<number> {
  let id = 0;
  await eventually(() => {
    id = mobsOf(player.room).find((m) => m.templateId === DUMMY.id && !m.dead)?.id ?? 0;
    expect(id).toBeGreaterThan(0);
  }, 6000);
  return id;
}

function useSkill(player: Player, skillId: string, targetId?: number): number {
  seq += 1;
  player.room.send(
    'skill_use',
    targetId === undefined ? { skillId, seq } : { skillId, targetId, seq },
  );
  return seq;
}

function combatEntries(player: Player): CombatEventMessage[] {
  return player.log.all<CombatEventsMessage>('combat_events').flatMap((m) => m.events);
}

async function entryOf(player: Player, match: (e: CombatEventMessage) => boolean) {
  let found: CombatEventMessage | undefined;
  await eventually(() => {
    found = combatEntries(player).find(match);
    expect(found).toBeDefined();
  }, 4000);
  return found!;
}

/** Waits for a message of `type` that satisfies `match` and returns it. */
async function messageWhere<T>(
  player: Player,
  type: string,
  match: (m: T) => boolean,
  timeout = 4000,
) {
  let found: T | undefined;
  await eventually(() => {
    found = player.log.all<T>(type).find(match);
    expect(found).toBeDefined();
  }, timeout);
  return found!;
}

describe('ZoneRoom skills (M7)', () => {
  it(
    'sends known skills, cooldowns and own effects after the spawn',
    async () => {
      const player = await joinNextToDummy();
      await expect(player.log.next<SkillsMessage>('skills')).resolves.toEqual({
        known: KNOWN_AT_1,
      });
      await expect(player.log.next<CooldownsMessage>('cooldowns')).resolves.toEqual({
        gcdMs: 0,
        gcdTotalMs: 0,
        entries: [],
      });
      await expect(player.log.next<EffectsMessage>('effects')).resolves.toEqual({
        entity: player.self,
        list: [],
        moveFactor: 1,
      });
      await sleep(300);
      // Diff-based: nothing changed, nothing more is sent.
      expect(player.log.all('skills')).toHaveLength(1);
      expect(player.log.all('cooldowns')).toHaveLength(1);
      expect(player.log.all('effects')).toHaveLength(1);
      await player.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    'uses an instant damage skill: combat_events with skill, cooldowns, then cooldown refusals',
    async () => {
      const okBefore = await counterValue(harness.deps.metrics.skillUses, {
        skill: SKILL.strike,
        result: 'ok',
      });
      const player = await joinNextToDummy();
      const dummy = await dummyOf(player);
      await player.log.next('cooldowns');

      useSkill(player, SKILL.strike, dummy);
      const hit = await entryOf(player, (e) => e.skill === SKILL.strike);
      expect(hit).toMatchObject({ src: player.self, dst: dummy, miss: false, killed: false });
      expect(hit.dmg).toBeGreaterThan(0);
      expect(hit.heal).toBeUndefined();
      const cooldowns = await player.log.next<CooldownsMessage>('cooldowns', 2);
      expect(cooldowns.gcdTotalMs).toBe(SKILL_NUMBERS.gcdMs);
      expect(cooldowns.gcdMs).toBeGreaterThan(0);
      expect(cooldowns.entries).toEqual([
        {
          skillId: SKILL.strike,
          remainingMs: expect.any(Number) as unknown,
          totalMs: SKILL_NUMBERS.strikeCooldownMs,
        },
      ]);

      const again = useSkill(player, SKILL.strike, dummy);
      await expect(player.log.next<SkillRejectedMessage>('skill_rejected')).resolves.toEqual({
        skillId: SKILL.strike,
        reason: 'cooldown',
        i18nKey: 'error.skill_cooldown',
        seq: again,
      });
      // Another skill inside the global cooldown is refused too.
      const gcd = useSkill(player, SKILL.guard);
      await expect(
        player.log.next<SkillRejectedMessage>('skill_rejected', 2),
      ).resolves.toMatchObject({
        skillId: SKILL.guard,
        reason: 'cooldown',
        seq: gcd,
      });
      expect(
        await counterValue(harness.deps.metrics.skillUses, { skill: SKILL.strike, result: 'ok' }),
      ).toBe(okBefore + 1);
      expect(
        await counterValue(harness.deps.metrics.skillUses, {
          skill: SKILL.strike,
          result: 'cooldown',
        }),
      ).toBeGreaterThanOrEqual(1);
      await player.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    'refuses unknown, locked, target-less, invalid, missing and distant uses with their reasons',
    async () => {
      // 15 m from the dummy: visible, but far outside the strike range.
      const player = await joinAt(DUMMY_AT.x, DUMMY_AT.z + 15);
      const dummy = await dummyOf(player);
      const cases: Array<[string, number | undefined, string, string]> = [
        [SKILL.spark, dummy, 'unknown_skill', 'error.skill_unknown'],
        [SKILL.late, undefined, 'level_too_low', 'error.skill_level'],
        [SKILL.strike, undefined, 'no_target', 'error.skill_no_target'],
        [SKILL.strike, player.self, 'invalid_target', 'error.skill_invalid_target'],
        [SKILL.strike, 999_999, 'not_found', 'error.target_not_found'],
        [SKILL.strike, dummy, 'out_of_range', 'error.skill_out_of_range'],
      ];
      let count = 0;
      for (const [skillId, targetId, reason, i18nKey] of cases) {
        const sent = useSkill(player, skillId, targetId);
        count += 1;
        await expect(
          player.log.next<SkillRejectedMessage>('skill_rejected', count),
        ).resolves.toEqual({
          skillId,
          reason,
          i18nKey,
          seq: sent,
        });
        await sleep(220); // stay below 5/s
      }
      // A client-made skill id is labelled `unknown` in the metric.
      expect(
        await counterValue(harness.deps.metrics.skillUses, {
          skill: SKILL.spark,
          result: 'unknown_skill',
        }),
      ).toBeGreaterThanOrEqual(1);
      player.room.send('skill_use', { skillId: 'skill.made_up', seq: 1 });
      await expect(
        player.log.next<SkillRejectedMessage>('skill_rejected', count + 1),
      ).resolves.toMatchObject({
        skillId: 'skill.made_up',
        reason: 'unknown_skill',
      });
      expect(
        await counterValue(harness.deps.metrics.skillUses, {
          skill: 'unknown',
          result: 'unknown_skill',
        }),
      ).toBeGreaterThanOrEqual(1);
      expect(player.log.all('combat_events')).toEqual([]);
      await player.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    'rate-limits skill_use at 5/s',
    async () => {
      const player = await joinAt(DUMMY_AT.x, DUMMY_AT.z + 15);
      await player.log.next('skills');
      for (let i = 0; i < 8; i++) useSkill(player, SKILL.late);
      await expect(player.log.next('error')).resolves.toEqual(ERROR_CODES.rate_limited);
      await sleep(300);
      expect(player.log.all('skill_rejected').length).toBeLessThanOrEqual(6);
      await player.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    'applies a self buff: own effects, effective stats, expiry',
    async () => {
      const appliedBefore = await counterValue(harness.deps.metrics.effectsApplied, {
        kind: 'buff',
      });
      const player = await joinNextToDummy();
      const before = await player.log.next<StatsMessage>('stats');
      await player.log.next<EffectsMessage>('effects');

      useSkill(player, SKILL.guard);
      const buffed = await player.log.next<EffectsMessage>('effects', 2);
      expect(buffed.entity).toBe(player.self);
      expect(buffed.moveFactor).toBe(1);
      expect(buffed.list).toEqual([
        {
          skillId: SKILL.guard,
          kind: 'buff',
          remainingMs: expect.any(Number) as unknown,
          totalMs: SKILL_NUMBERS.guardDurationMs,
        },
      ]);
      expect(buffed.list[0]!.remainingMs).toBeLessThanOrEqual(SKILL_NUMBERS.guardDurationMs);
      const stats = await player.log.next<StatsMessage>('stats', 2);
      expect(stats.patk).toBe(Math.round(before.patk * SKILL_NUMBERS.guardPatk));
      expect(stats.pdef).toBe(Math.round(before.pdef * SKILL_NUMBERS.guardPdef));
      expect(stats.maxHp).toBe(before.maxHp);

      // Expiry: an empty list and the plain numbers again.
      const expired = await player.log.next<EffectsMessage>(
        'effects',
        3,
        SKILL_NUMBERS.guardDurationMs + 2000,
      );
      expect(expired).toEqual({ entity: player.self, list: [], moveFactor: 1 });
      const plain = await player.log.next<StatsMessage>('stats', 3);
      expect(plain.patk).toBe(before.patk);
      expect(plain.pdef).toBe(before.pdef);
      expect(await counterValue(harness.deps.metrics.effectsApplied, { kind: 'buff' })).toBe(
        appliedBefore + 1,
      );
      await player.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    'casts: cast/cast_end to the owner, casting/castMs to others, a hit at completion',
    async () => {
      const completedBefore = await counterValue(harness.deps.metrics.skillCasts, {
        result: 'completed',
      });
      const caster = await joinNextToDummy();
      const watcher = await joinAt(DUMMY_AT.x + 2, DUMMY_AT.z + 4);
      const dummy = await dummyOf(caster);
      await eventually(() => expect(playerOf(watcher.room, caster.self)).toBeDefined());

      const sent = useSkill(caster, SKILL.bolt, dummy);
      await expect(caster.log.next<CastMessage>('cast')).resolves.toEqual({
        skillId: SKILL.bolt,
        targetId: dummy,
        castMs: SKILL_NUMBERS.boltCastMs,
        seq: sent,
      });
      await eventually(() =>
        expect(playerOf(watcher.room, caster.self)).toMatchObject({
          casting: SKILL.bolt,
          castMs: SKILL_NUMBERS.boltCastMs,
        }),
      );
      await expect(caster.log.next<CastEndMessage>('cast_end', 1, 3000)).resolves.toEqual({
        skillId: SKILL.bolt,
        result: 'completed',
      });
      const hit = await entryOf(caster, (e) => e.skill === SKILL.bolt);
      expect(hit).toMatchObject({ src: caster.self, dst: dummy });
      // The watcher sees the hit too (AOI) and the cast bar is gone.
      await entryOf(watcher, (e) => e.skill === SKILL.bolt && e.src === caster.self);
      await eventually(() =>
        expect(playerOf(watcher.room, caster.self)).toMatchObject({ casting: '', castMs: 0 }),
      );
      expect(await counterValue(harness.deps.metrics.skillCasts, { result: 'completed' })).toBe(
        completedBefore + 1,
      );
      await caster.room.leave();
      await watcher.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    'interrupts a cast when the caster walks (moved), without spending MP',
    async () => {
      const movedBefore = await counterValue(harness.deps.metrics.castInterrupts, {
        reason: 'moved',
      });
      const caster = await joinNextToDummy();
      const dummy = await dummyOf(caster);
      const mpBefore = (await caster.log.next<{ mp: number }>('vitals')).mp;

      useSkill(caster, SKILL.bolt, dummy);
      await caster.log.next<CastMessage>('cast');
      seq += 1;
      caster.room.send('move_to', { x: DUMMY_AT.x - 6, z: DUMMY_AT.z, seq });
      await expect(caster.log.next<CastEndMessage>('cast_end')).resolves.toEqual({
        skillId: SKILL.bolt,
        result: 'interrupted',
        reason: 'moved',
      });
      await sleep(300);
      expect(combatEntries(caster).filter((e) => e.skill === SKILL.bolt)).toEqual([]);
      const vitals = caster.log.all<{ mp: number }>('vitals');
      expect(vitals[vitals.length - 1]!.mp).toBeGreaterThanOrEqual(mpBefore);
      expect(await counterValue(harness.deps.metrics.castInterrupts, { reason: 'moved' })).toBe(
        movedBefore + 1,
      );
      await caster.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    "projects the selected target and sends the target's effects",
    async () => {
      const player = await joinNextToDummy();
      const watcher = await joinAt(DUMMY_AT.x + 2, DUMMY_AT.z + 4);
      const dummy = await dummyOf(player);
      await eventually(() => expect(playerOf(watcher.room, player.self)).toBeDefined());

      player.room.send('target', { entityId: dummy });
      await eventually(() => expect(playerOf(watcher.room, player.self)?.targetId).toBe(dummy));
      // Selecting the target sends its (empty) effects list once.
      const initial = await messageWhere<EffectsMessage>(
        player,
        'effects',
        (m) => m.entity === dummy,
      );
      expect(initial).toEqual({ entity: dummy, list: [] });

      useSkill(player, SKILL.slow, dummy);
      const slowed = await messageWhere<EffectsMessage>(
        player,
        'effects',
        (m) => m.entity === dummy && m.list.length > 0,
      );
      expect(slowed).toEqual({
        entity: dummy,
        list: [
          {
            skillId: SKILL.slow,
            kind: 'debuff',
            remainingMs: expect.any(Number) as unknown,
            totalMs: SKILL_NUMBERS.slowDurationMs,
          },
        ],
      });
      // Clearing the selection projects 0.
      player.room.send('target', { entityId: null });
      await eventually(() => expect(playerOf(watcher.room, player.self)?.targetId).toBe(0));
      await player.room.leave();
      await watcher.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    "never sends a selected target's effects while it is outside the AOI",
    async () => {
      // 38 m apart: inside the test max_target_distance_m (40 m), yet in 32 m cells 4 and 6, so
      // outside the 3 x 3 AOI.
      const observer = await joinAt(157, 150);
      const far = await joinAt(195, 150);
      await far.log.next<EffectsMessage>('effects');
      expect(playerOf(observer.room, far.self)).toBeUndefined();

      observer.room.send('target', { entityId: far.self });
      await eventually(() =>
        expect(playerOf(observer.room, observer.self)?.targetId).toBe(far.self),
      );
      useSkill(far, SKILL.guard);
      const buffed = await far.log.next<EffectsMessage>('effects', 2);
      expect(buffed.list).toHaveLength(1);
      await sleep(400);
      expect(
        observer.log.all<EffectsMessage>('effects').filter((m) => m.entity === far.self),
      ).toEqual([]);
      await observer.room.leave();
      await far.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    'sends skills, cooldowns, effects and hotbar again after a takeover',
    async () => {
      names += 1;
      const character = harness.characters.add({
        name: `Sesilatel${names}`,
        zoneId: ZONE,
        x: DUMMY_AT.x - 2,
        z: DUMMY_AT.z,
      });
      const first = await joinAs(harness, character);
      const { entityId } = await first.log.next<SelfMessage>('self');
      await first.log.next('cooldowns');
      first.room.send('skill_use', { skillId: SKILL.guard, seq: 1 });
      await first.log.next<EffectsMessage>('effects', 2);

      const second = await joinAs(harness, character);
      await expect(second.log.next<SkillsMessage>('skills')).resolves.toEqual({
        known: KNOWN_AT_1,
      });
      const cooldowns = await second.log.next<CooldownsMessage>('cooldowns');
      expect(cooldowns.entries.map((e) => e.skillId)).toEqual([SKILL.guard]);
      const effects = await second.log.next<EffectsMessage>('effects');
      expect(effects.entity).toBe(entityId);
      expect(effects.list.map((e) => e.skillId)).toEqual([SKILL.guard]);
      await second.log.next('hotbar');
      await second.room.leave();
    },
    TIMEOUT_MS,
  );
  it(
    'review fix: clearing the target during a cast drops the auto-attack resume',
    async () => {
      const caster = await joinNextToDummy();
      const dummy = await dummyOf(caster);
      caster.room.send('target', { entityId: dummy });
      seq += 1;
      caster.room.send('attack', { entityId: dummy, seq });
      await messageWhere<{ target: number | null }>(
        caster,
        'auto_attack',
        (m) => m.target === dummy,
      );
      useSkill(caster, SKILL.bolt, dummy);
      await caster.log.next<CastMessage>('cast');
      // Esc during the cast (the takeover and the combat-logout linger queue the same command).
      caster.room.send('target', { entityId: null });
      await expect(caster.log.next<CastEndMessage>('cast_end', 1, 3000)).resolves.toEqual({
        skillId: SKILL.bolt,
        result: 'completed',
      });
      await sleep(500);
      const attacks = caster.log.all<{ target: number | null }>('auto_attack');
      // The cast stopped the attack (`target: null`); nothing started it again.
      expect(attacks[attacks.length - 1]?.target ?? null).toBeNull();
      expect(attacks.filter((m) => m.target === dummy)).toHaveLength(1);
      await caster.room.leave();
    },
    TIMEOUT_MS,
  );

  it(
    'review fix: running cooldowns survive leaving and joining again',
    async () => {
      names += 1;
      const character = harness.characters.add({
        name: `Sesilatel${names}`,
        zoneId: ZONE,
        x: DUMMY_AT.x - 2,
        z: DUMMY_AT.z,
      });
      const first = await joinAs(harness, character);
      await first.log.next<SelfMessage>('self');
      await first.log.next('cooldowns');
      first.room.send('skill_use', { skillId: SKILL.guard, seq: 1 });
      await messageWhere<CooldownsMessage>(first, 'cooldowns', (m) => m.entries.length > 0);
      // Out of combat (a self buff): the character despawns at once.
      await first.room.leave();
      await sleep(300);

      const second = await joinAs(harness, character);
      await second.log.next<SelfMessage>('self');
      const carried = await messageWhere<CooldownsMessage>(
        second,
        'cooldowns',
        (m) => m.entries.length > 0,
      );
      expect(carried.entries).toEqual([
        { skillId: SKILL.guard, remainingMs: expect.any(Number) as unknown, totalMs: 5000 },
      ]);
      expect(carried.entries[0]!.remainingMs).toBeGreaterThan(0);
      expect(carried.entries[0]!.remainingMs).toBeLessThan(5000);
      second.room.send('skill_use', { skillId: SKILL.guard, seq: 2 });
      await expect(second.log.next<SkillRejectedMessage>('skill_rejected')).resolves.toMatchObject({
        skillId: SKILL.guard,
        reason: 'cooldown',
        seq: 2,
      });
      await second.room.leave();
    },
    TIMEOUT_MS,
  );
});
