import type {
  LevelUpMessage,
  ProgressMessage,
  SelfMessage,
  StatsMessage,
  VitalsMessage,
  XpGainMessage,
} from '@ronnage/protocol';
import type { ContentBundle } from '@ronnage/content-schema';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_BALANCE, TEST_CLASS, testDeps, testMob, zoneContent } from './fixtures';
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

/**
 * Experience, levels and character stats through the room (M4.md §6). The progress zone has a
 * weak level-1 mob whose XP (130) exceeds the level-1 requirement of the test XP table (100),
 * and a weak level-1 mob with little XP for the level-difference modifier. Both passive, short
 * corpse and respawn times, each alone in its AOI cell; players leave combat after 0.5 s.
 */
const RICH_MOB: ContentBundle['mobs'][string] = {
  ...testMob('mob.test_hare', { stats: { hp: 20, patk: 1, pdef: 0, atk_speed: 0.5 }, respawnS: 2 }),
  xp: 130,
  sp: 5,
};
const SMALL_MOB: ContentBundle['mobs'][string] = {
  ...testMob('mob.test_mouse', {
    stats: { hp: 20, patk: 1, pdef: 0, atk_speed: 0.5 },
    respawnS: 2,
  }),
  xp: 40,
  sp: 4,
};
const RICH_MOB_AT = { x: 60, z: 60 } as const;
const SMALL_MOB_AT = { x: 240, z: 60 } as const;

const PROGRESS_ZONE: ContentBundle['zones'][string] = {
  id: 'zone.test_fields',
  name_key: 'zone.test_fields.name',
  size: { width: 300, depth: 300 },
  spawn_point: { x: 150, z: 150 },
  spawns: [
    { mob: RICH_MOB.id, count: 1, center: RICH_MOB_AT, radius: 0 },
    { mob: SMALL_MOB.id, count: 1, center: SMALL_MOB_AT, radius: 0 },
  ],
  npcs: [],
  areas: [],
};

function progressContent(): ContentBundle {
  const content = zoneContent(PROGRESS_ZONE, {
    balance: {
      ...TEST_BALANCE,
      spawn: { ...TEST_BALANCE.spawn, corpse_s: 1 },
      // Out of combat quickly: a leave right after a fight saves instead of lingering (ADR 0009).
      regen: { ...TEST_BALANCE.regen, out_of_combat_s: 0.5 },
    },
  });
  return { ...content, mobs: { [RICH_MOB.id]: RICH_MOB, [SMALL_MOB.id]: SMALL_MOB } };
}

const ZONE = PROGRESS_ZONE.id;
const XP_TABLE = TEST_BALANCE.progression.xp_to_next;
/** TEST_CLASS has neutral attributes and no growth: level L = base + per-level HP/MP only. */
const statsAt = (level: number): StatsMessage => ({
  level,
  attributes: { str: 10, dex: 10, con: 10, int: 10, wis: 10, will: 10 },
  maxHp: TEST_CLASS.base_hp + TEST_CLASS.hp_per_level * (level - 1),
  maxMp: TEST_CLASS.base_mp + TEST_CLASS.mp_per_level * (level - 1),
  patk: TEST_CLASS.combat.patk,
  pdef: TEST_CLASS.combat.pdef,
  matk: TEST_CLASS.combat.matk,
  mdef: TEST_CLASS.combat.mdef,
  atkSpeed: TEST_CLASS.combat.atk_speed,
  critChance: TEST_BALANCE.combat.crit_chance,
  attackRange: TEST_CLASS.combat.attack_range,
});
/** Fights and respawn timers run in real time (10 Hz). */
const TEST_TIMEOUT_MS = 20_000;

let harness: RoomHarness;

beforeAll(async () => {
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({ tokens, characters, zoneId: ZONE, content: progressContent() }),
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

/** Joins a character (fresh one at (x, z), or the stored record) and waits until it sees itself. */
async function join(
  x: number,
  z: number,
  overrides: { level?: number; xp?: number; sp?: number; id?: string } = {},
): Promise<Joined> {
  let record = overrides.id ? harness.characters.records.get(overrides.id) : undefined;
  if (!record) {
    names += 1;
    record = harness.characters.add({ name: `Lovec${names}`, zoneId: ZONE, x, z, ...overrides });
  }
  const player = await joinAs(harness, record);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, characterId: record.id };
}

/** Attacks the living mob of a template in the client's view; resolves with its entity id. */
async function attackMob(player: Joined, templateId: string): Promise<number> {
  let mobId = 0;
  await eventually(() => {
    const mob = mobsOf(player.room).find((m) => m.templateId === templateId && !m.dead);
    expect(mob).toBeDefined();
    mobId = mob!.id;
  });
  player.room.send('attack', { entityId: mobId, seq: 1 });
  return mobId;
}

describe('ZoneRoom progression', () => {
  it('sends progress and stats once after the spawn and again to a takeover', async () => {
    const player = await join(150, 150);
    await expect(player.log.next<ProgressMessage>('progress')).resolves.toEqual({
      level: 1,
      xp: 0,
      xpToNext: XP_TABLE[0],
      sp: 0,
    });
    await expect(player.log.next<StatsMessage>('stats')).resolves.toEqual(statsAt(1));
    await sleep(300);
    // Unchanged progress/stats are not sent again.
    expect(player.log.all('progress')).toHaveLength(1);
    expect(player.log.all('stats')).toHaveLength(1);

    const second = await join(0, 0, { id: player.characterId });
    await expect(second.log.next<ProgressMessage>('progress')).resolves.toEqual(
      player.log.all<ProgressMessage>('progress')[0],
    );
    await expect(second.log.next<StatsMessage>('stats')).resolves.toEqual(statsAt(1));
    await second.room.leave();
  });

  it('starts from the saved level, XP and SP', async () => {
    const player = await join(150, 150, { level: 3, xp: 250, sp: 12 });
    await expect(player.log.next<ProgressMessage>('progress')).resolves.toEqual({
      level: 3,
      xp: 250,
      xpToNext: XP_TABLE[2],
      sp: 12,
    });
    await expect(player.log.next<StatsMessage>('stats')).resolves.toEqual(statsAt(3));
    await eventually(() => expect(playerOf(player.room, player.self)?.level).toBe(3));
    await player.room.leave();
  });

  it(
    'a kill gives XP and SP, levels up (refill, stats, visible level) and persists across a rejoin',
    async () => {
      const { metrics } = harness.deps;
      const xpBefore = await counterValue(metrics.xpAwarded);
      const levelUpsBefore = await counterValue(metrics.levelUps);

      const hunter = await join(RICH_MOB_AT.x + 2, RICH_MOB_AT.z);
      const observer = await join(RICH_MOB_AT.x + 8, RICH_MOB_AT.z + 2);
      await hunter.log.next<ProgressMessage>('progress');
      await hunter.log.next<StatsMessage>('stats');
      await eventually(() => expect(playerOf(observer.room, hunter.self)?.level).toBe(1));

      const mobId = await attackMob(hunter, RICH_MOB.id);
      // Level 1 vs level-1 mob: the full reward; 130 XP crosses the 100 XP requirement.
      await expect(hunter.log.next<XpGainMessage>('xp_gain', 1, 8000)).resolves.toEqual({
        xp: RICH_MOB.xp,
        sp: RICH_MOB.sp,
        source: mobId,
      });
      await expect(hunter.log.next<LevelUpMessage>('level_up')).resolves.toEqual({ level: 2 });
      const after: ProgressMessage = {
        level: 2,
        xp: RICH_MOB.xp - XP_TABLE[0]!,
        xpToNext: XP_TABLE[1]!,
        sp: RICH_MOB.sp,
      };
      await expect(hunter.log.next<ProgressMessage>('progress', 2)).resolves.toEqual(after);
      await expect(hunter.log.next<StatsMessage>('stats', 2)).resolves.toEqual(statsAt(2));
      // The level-up refilled HP/MP to the new maxima.
      await eventually(() =>
        expect(hunter.log.all<VitalsMessage>('vitals').at(-1)).toEqual({
          hp: statsAt(2).maxHp,
          maxHp: statsAt(2).maxHp,
          mp: statsAt(2).maxMp,
          maxMp: statsAt(2).maxMp,
        }),
      );
      // Others see the new level in the state; they get no owner messages.
      await eventually(() => expect(playerOf(observer.room, hunter.self)?.level).toBe(2));
      expect(observer.log.all('xp_gain')).toEqual([]);
      expect(observer.log.all('level_up')).toEqual([]);
      expect(await counterValue(metrics.xpAwarded)).toBe(xpBefore + RICH_MOB.xp);
      expect(await counterValue(metrics.levelUps)).toBe(levelUpsBefore + 1);

      // Leave (out of combat) -> saved level/XP/SP -> rejoin with the same progress.
      await sleep(1000);
      await hunter.room.leave();
      await eventually(() =>
        expect(harness.characters.records.get(hunter.characterId)).toMatchObject({
          level: after.level,
          xp: after.xp,
          sp: after.sp,
        }),
      );
      const back = await join(0, 0, { id: hunter.characterId });
      await expect(back.log.next<ProgressMessage>('progress')).resolves.toEqual(after);
      await expect(back.log.next<StatsMessage>('stats')).resolves.toEqual(statsAt(2));
      await eventually(() => expect(playerOf(observer.room, back.self)?.level).toBe(2));
      await Promise.all([back.room.leave(), observer.room.leave()]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a mob far below the own level gives reduced XP and SP',
    async () => {
      const level = 5;
      const veteran = await join(SMALL_MOB_AT.x + 2, SMALL_MOB_AT.z, { level });
      await veteran.log.next<ProgressMessage>('progress');
      const mobId = await attackMob(veteran, SMALL_MOB.id);
      // 5 - 1 - free_levels 2 = 2 levels over: factor 1 - 2 * 0.25 = 0.5 (floored).
      const { free_levels, penalty_per_level } = TEST_BALANCE.progression.level_diff_xp;
      const factor = 1 - (level - SMALL_MOB.level - free_levels) * penalty_per_level;
      const xp = Math.floor(SMALL_MOB.xp * factor);
      const sp = Math.floor(SMALL_MOB.sp * factor);
      await expect(veteran.log.next<XpGainMessage>('xp_gain', 1, 8000)).resolves.toEqual({
        xp,
        sp,
        source: mobId,
      });
      await expect(veteran.log.next<ProgressMessage>('progress', 2)).resolves.toEqual({
        level,
        xp,
        xpToNext: XP_TABLE[level - 1],
        sp,
      });
      expect(veteran.log.all('level_up')).toEqual([]);
      await veteran.room.leave();
    },
    TEST_TIMEOUT_MS,
  );
});
