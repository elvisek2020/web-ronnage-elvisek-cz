import {
  type AutoAttackMessage,
  type CombatEventsMessage,
  type CombatRejectedMessage,
  type DiedMessage,
  ERROR_CODES,
  type MobStateView,
  type MoveRejectedMessage,
  type SelfMessage,
  type VitalsMessage,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  combatContent,
  COMBAT_ZONE,
  STRONG_MOB,
  STRONG_MOB_AT,
  TEST_CLASS,
  testDeps,
  WEAK_MOB,
  WEAK_MOB_AT,
} from './fixtures';
import {
  counterValue,
  eventually,
  gaugeValue,
  histogramCount,
  joinAs,
  mobsOf,
  near,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';

/**
 * Mobs, combat, death and respawn through the room (M3.md §6). The combat zone has a weak
 * passive mob at (60, 60) (dies in ~2 hits, corpse 1 s, respawn 2 s) and a strong aggressive mob
 * at (240, 240) that kills a test character with one hit. The town spawn point (150, 150) sees
 * neither of them (AOI cells of 32 m).
 */
const ZONE = COMBAT_ZONE.id;
const TOWN = COMBAT_ZONE.spawn_point;
const FULL_HP = TEST_CLASS.base_hp;
const FULL_MP = TEST_CLASS.base_mp;
/** Fights and respawn timers run in real time (10 Hz). */
const COMBAT_TEST_TIMEOUT_MS = 20_000;

let harness: RoomHarness;

beforeAll(async () => {
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({ tokens, characters, zoneId: ZONE, content: combatContent() }),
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

/** Joins a fresh character placed at (x, z) and waits until it sees itself. */
async function joinAt(x: number, z: number): Promise<Joined> {
  names += 1;
  const character = harness.characters.add({ name: `Bojovnik${names}`, zoneId: ZONE, x, z });
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, characterId: character.id };
}

/** The living mob of a template in the client's view. */
async function visibleMob(player: Joined, templateId: string): Promise<MobStateView> {
  let found: MobStateView | undefined;
  await eventually(() => {
    found = mobsOf(player.room).find((m) => m.templateId === templateId && !m.dead);
    expect(found).toBeDefined();
  });
  return found!;
}

/** Every combat event the client received so far. */
function combatEvents(player: Player) {
  return player.log.all<CombatEventsMessage>('combat_events').flatMap((m) => m.events);
}

/** Joins next to the strong mob and waits until it killed the character. */
async function killedByStrongMob(): Promise<Joined> {
  const victim = await joinAt(STRONG_MOB_AT.x, STRONG_MOB_AT.z + 4);
  await victim.log.next<DiedMessage>('died', 1, 8000);
  await eventually(() => expect(playerOf(victim.room, victim.self)?.dead).toBe(true));
  return victim;
}

describe('ZoneRoom mobs', () => {
  it('projects mobs with their template fields, only inside the AOI', async () => {
    const near1 = await joinAt(WEAK_MOB_AT.x + 3, WEAK_MOB_AT.z);
    const far = await joinAt(TOWN.x, TOWN.z);
    const mob = await visibleMob(near1, WEAK_MOB.id);
    expect(mob).toMatchObject({
      templateId: WEAK_MOB.id,
      nameKey: WEAK_MOB.name_key,
      level: WEAK_MOB.level,
      model: WEAK_MOB.appearance.model,
      color: WEAK_MOB.appearance.color,
      scale: near(WEAK_MOB.appearance.scale, 1e-6),
      x: near(WEAK_MOB_AT.x),
      z: near(WEAK_MOB_AT.z),
      hpPct: 100,
      dead: false,
    });
    await sleep(300);
    expect(mobsOf(far.room)).toEqual([]);
    expect(await gaugeValue(harness.deps.metrics.mobsAlive, { zone: ZONE })).toBe(2);
    expect(
      await histogramCount(harness.deps.metrics.aiTickDuration, { zone: ZONE }),
    ).toBeGreaterThan(0);
    await Promise.all([near1.room.leave(), far.room.leave()]);
  });

  it('sends the own exact vitals after the spawn', async () => {
    const player = await joinAt(TOWN.x, TOWN.z);
    await expect(player.log.next<VitalsMessage>('vitals')).resolves.toEqual({
      hp: FULL_HP,
      maxHp: FULL_HP,
      mp: FULL_MP,
      maxMp: FULL_MP,
    });
    await sleep(300);
    // Unchanged vitals are not sent again.
    expect(player.log.all('vitals')).toHaveLength(1);
    expect(playerOf(player.room, player.self)).toMatchObject({ level: 1, hpPct: 100, dead: false });
    await player.room.leave();
  });

  it('projects the record level and sends vitals again to a connection that took over', async () => {
    const character = harness.characters.add({ name: 'Veteran', zoneId: ZONE, x: 150, z: 150 });
    harness.characters.records.set(character.id, { ...character, level: 7 });
    const first = await joinAs(harness, harness.characters.records.get(character.id)!);
    const { entityId } = await first.log.next<SelfMessage>('self');
    // M4: max HP/MP grow with the level (derivePlayerStats); the takeover gets the same numbers.
    const firstVitals = await first.log.next<VitalsMessage>('vitals');
    await eventually(() => expect(playerOf(first.room, entityId)?.level).toBe(7));

    const second = await joinAs(harness, harness.characters.records.get(character.id)!);
    const secondVitals = await second.log.next<VitalsMessage>('vitals');
    expect(secondVitals).toMatchObject({ maxHp: firstVitals.maxHp, maxMp: firstVitals.maxMp });
    // Real-time room: on a loaded machine out-of-combat regeneration may tick between the two
    // joins, so the current values may only have grown.
    expect(secondVitals.hp).toBeGreaterThanOrEqual(firstVitals.hp);
    expect(secondVitals.mp).toBeGreaterThanOrEqual(firstVitals.mp);
    await second.room.leave();
  });
});

describe('ZoneRoom targeting', () => {
  it('accepts a target silently and rejects unknown entities and other players', async () => {
    const metrics = harness.deps.metrics;
    const rejectedBefore = await counterValue(metrics.combatRejected, { reason: 'not_found' });
    const a = await joinAt(WEAK_MOB_AT.x + 3, WEAK_MOB_AT.z);
    const b = await joinAt(WEAK_MOB_AT.x + 4, WEAK_MOB_AT.z + 1);
    const mob = await visibleMob(a, WEAK_MOB.id);

    a.room.send('target', { entityId: mob.id });
    a.room.send('target', { entityId: 999_999 });
    const rejected = await a.log.next<CombatRejectedMessage>('combat_rejected');
    expect(rejected).toEqual({
      action: 'target',
      reason: 'not_found',
      i18nKey: 'error.target_not_found',
    });

    a.room.send('attack', { entityId: b.self, seq: 1 });
    await expect(a.log.next<CombatRejectedMessage>('combat_rejected', 2)).resolves.toEqual({
      action: 'attack',
      reason: 'not_attackable',
      i18nKey: 'error.target_not_attackable',
    });
    await sleep(200);
    // Only the two refusals: the valid target produced no message.
    expect(a.log.all('combat_rejected')).toHaveLength(2);
    expect(await counterValue(metrics.combatRejected, { reason: 'not_found' })).toBe(
      rejectedBefore + 1,
    );
    await Promise.all([a.room.leave(), b.room.leave()]);
  });

  it('rejects respawn while alive and rate-limits it', async () => {
    const player = await joinAt(TOWN.x, TOWN.z);
    const limitedBefore = await counterValue(harness.deps.metrics.msgsRateLimited);
    player.room.send('respawn', {});
    player.room.send('respawn', {});
    player.room.send('respawn', {});
    await expect(player.log.next<CombatRejectedMessage>('combat_rejected')).resolves.toEqual({
      action: 'respawn',
      reason: 'not_dead',
      i18nKey: 'error.not_dead',
    });
    await expect(player.log.next('error')).resolves.toEqual(ERROR_CODES.rate_limited);
    await sleep(200);
    // 1 respawn per second: the 2nd and 3rd never reached the sim.
    expect(player.log.all('combat_rejected')).toHaveLength(1);
    expect(await counterValue(harness.deps.metrics.msgsRateLimited)).toBe(limitedBefore + 2);
    await player.room.leave();
  });
});

describe('ZoneRoom combat', () => {
  it(
    'auto-attacks a mob until it dies, shows the swings in the AOI only, then respawns it',
    async () => {
      const metrics = harness.deps.metrics;
      const mobDeathsBefore = await counterValue(metrics.deaths, { kind: 'mob' });
      const swingsBefore = await counterValue(metrics.combatEvents);

      const attacker = await joinAt(WEAK_MOB_AT.x + 2, WEAK_MOB_AT.z);
      const observer = await joinAt(WEAK_MOB_AT.x + 10, WEAK_MOB_AT.z + 2);
      const far = await joinAt(TOWN.x, TOWN.z);
      const mob = await visibleMob(attacker, WEAK_MOB.id);

      attacker.room.send('attack', { entityId: mob.id, seq: 1 });
      await expect(attacker.log.next<AutoAttackMessage>('auto_attack')).resolves.toEqual({
        target: mob.id,
      });

      // The mob dies (killing blow by the attacker), seen by the attacker and the observer.
      await eventually(() => {
        expect(combatEvents(attacker)).toContainEqual(
          expect.objectContaining({ src: attacker.self, dst: mob.id, killed: true }),
        );
      }, 8000);
      await eventually(() =>
        expect(combatEvents(observer)).toContainEqual(
          expect.objectContaining({ src: attacker.self, dst: mob.id, killed: true }),
        ),
      );
      expect(combatEvents(far)).toEqual([]);
      for (const message of attacker.log.all<CombatEventsMessage>('combat_events')) {
        expect(message.events.length).toBeGreaterThan(0);
        expect(message.tick).toBeGreaterThan(0);
      }
      await expect(attacker.log.next<AutoAttackMessage>('auto_attack', 2)).resolves.toEqual({
        target: null,
        reason: 'target_died',
      });

      // Corpse (dead, hpPct 0) -> removed after corpse_s -> a new entity after respawn_s.
      await eventually(() =>
        expect(mobsOf(attacker.room).find((m) => m.id === mob.id)).toMatchObject({
          dead: true,
          hpPct: 0,
        }),
      );
      await eventually(
        () => expect(mobsOf(attacker.room).find((m) => m.id === mob.id)).toBeUndefined(),
        4000,
      );
      const respawned = await (async () => {
        let next: MobStateView | undefined;
        await eventually(() => {
          next = mobsOf(attacker.room).find((m) => m.templateId === WEAK_MOB.id && !m.dead);
          expect(next).toBeDefined();
        }, 5000);
        return next!;
      })();
      expect(respawned.id).toBeGreaterThan(mob.id);
      expect(respawned).toMatchObject({
        hpPct: 100,
        x: near(WEAK_MOB_AT.x),
        z: near(WEAK_MOB_AT.z),
      });

      expect(await counterValue(metrics.deaths, { kind: 'mob' })).toBe(mobDeathsBefore + 1);
      expect(await counterValue(metrics.combatEvents)).toBeGreaterThan(swingsBefore);
      await Promise.all([attacker.room.leave(), observer.room.leave(), far.room.leave()]);
    },
    COMBAT_TEST_TIMEOUT_MS,
  );

  it(
    'lets a strong mob kill a player, who cannot move until it respawns in town',
    async () => {
      const playerDeathsBefore = await counterValue(harness.deps.metrics.deaths, {
        kind: 'player',
      });
      const victim = await killedByStrongMob();
      const died = victim.log.all<DiedMessage>('died')[0]!;
      expect(died).toMatchObject({ killerNameKey: STRONG_MOB.name_key });
      expect(died.killerId).toEqual(expect.any(Number));
      expect(playerOf(victim.room, victim.self)).toMatchObject({ dead: true, hpPct: 0 });
      await eventually(() =>
        expect(victim.log.all<VitalsMessage>('vitals').at(-1)).toMatchObject({ hp: 0 }),
      );
      expect(await counterValue(harness.deps.metrics.deaths, { kind: 'player' })).toBe(
        playerDeathsBefore + 1,
      );

      victim.room.send('move_to', { x: TOWN.x, z: TOWN.z, seq: 5 });
      await expect(victim.log.next<MoveRejectedMessage>('move_rejected')).resolves.toEqual({
        seq: 5,
        reason: 'immobile',
        i18nKey: 'error.move_immobile',
      });

      victim.room.send('respawn', {});
      await eventually(() =>
        expect(playerOf(victim.room, victim.self)).toMatchObject({
          dead: false,
          hpPct: 100,
          x: near(TOWN.x),
          z: near(TOWN.z),
        }),
      );
      await eventually(() =>
        expect(victim.log.all<VitalsMessage>('vitals').at(-1)).toEqual({
          hp: FULL_HP,
          maxHp: FULL_HP,
          mp: FULL_MP,
          maxMp: FULL_MP,
        }),
      );
      await victim.room.leave();
    },
    COMBAT_TEST_TIMEOUT_MS,
  );

  it(
    'saves a dead character with hp 0 and rejoins it alive in town with full HP',
    async () => {
      const victim = await killedByStrongMob();
      await victim.room.leave();
      await eventually(() =>
        expect(harness.characters.savesOf(victim.characterId).at(-1)).toMatchObject({ hp: 0 }),
      );

      const record = harness.characters.records.get(victim.characterId)!;
      expect(record.hp).toBe(0);
      const again = await joinAs(harness, record);
      const { entityId } = await again.log.next<SelfMessage>('self');
      await eventually(() =>
        expect(playerOf(again.room, entityId)).toMatchObject({
          dead: false,
          hpPct: 100,
          x: near(TOWN.x),
          z: near(TOWN.z),
        }),
      );
      await expect(again.log.next<VitalsMessage>('vitals')).resolves.toEqual({
        hp: FULL_HP,
        maxHp: FULL_HP,
        mp: FULL_MP,
        maxMp: FULL_MP,
      });
      await again.room.leave();
    },
    COMBAT_TEST_TIMEOUT_MS,
  );
});

describe('ZoneRoom stop while swinging (M3 fix)', () => {
  it(
    'ends the auto-attack on stop although the attacker stands in reach (no path)',
    async () => {
      const attacker = await joinAt(WEAK_MOB_AT.x + 2, WEAK_MOB_AT.z);
      const mob = await visibleMob(attacker, WEAK_MOB.id);
      attacker.room.send('attack', { entityId: mob.id, seq: 1 });
      await expect(attacker.log.next<AutoAttackMessage>('auto_attack')).resolves.toEqual({
        target: mob.id,
      });
      attacker.room.send('stop', {});
      await expect(attacker.log.next<AutoAttackMessage>('auto_attack', 2)).resolves.toEqual({
        target: null,
        reason: 'command',
      });
      const swingsAtStop = combatEvents(attacker).filter((e) => e.src === attacker.self).length;
      await sleep(2500);
      expect(combatEvents(attacker).filter((e) => e.src === attacker.self)).toHaveLength(
        swingsAtStop,
      );
      await attacker.room.leave();
    },
    COMBAT_TEST_TIMEOUT_MS,
  );
});

describe('ZoneRoom combat state on takeover (M3 fix)', () => {
  it(
    'ends a running auto-attack when another connection takes the character over',
    async () => {
      // 20 m away: the approach alone takes several seconds, so the attack is still running.
      const attacker = await joinAt(WEAK_MOB_AT.x + 20, WEAK_MOB_AT.z);
      const mob = await visibleMob(attacker, WEAK_MOB.id);
      attacker.room.send('attack', { entityId: mob.id, seq: 1 });
      await expect(attacker.log.next<AutoAttackMessage>('auto_attack')).resolves.toEqual({
        target: mob.id,
      });

      const record = harness.characters.records.get(attacker.characterId)!;
      const second = await joinAs(harness, record);
      await expect(second.log.next<SelfMessage>('self')).resolves.toEqual({
        entityId: attacker.self,
      });
      await expect(second.log.next<AutoAttackMessage>('auto_attack')).resolves.toEqual({
        target: null,
        reason: 'command',
      });
      await sleep(1500);
      expect(combatEvents(second).filter((e) => e.src === attacker.self)).toEqual([]);
      await second.room.leave();
    },
    COMBAT_TEST_TIMEOUT_MS,
  );

  it(
    'replays died (with the killer) to a connection that takes over a dead character',
    async () => {
      const victim = await killedByStrongMob();
      const record = harness.characters.records.get(victim.characterId)!;
      const second = await joinAs(harness, record);
      await second.log.next<SelfMessage>('self');
      await expect(second.log.next<DiedMessage>('died')).resolves.toMatchObject({
        killerNameKey: STRONG_MOB.name_key,
      });
      await second.room.leave();
    },
    COMBAT_TEST_TIMEOUT_MS,
  );
});

describe('ZoneRoom combat logout (M3 fix, ADR 0009)', () => {
  /** Joins next to the weak mob, attacks it and waits for the first own swing (or the kill). */
  async function fighting(untilKilled = false): Promise<Joined> {
    const fighter = await joinAt(WEAK_MOB_AT.x + 2, WEAK_MOB_AT.z);
    const mob = await visibleMob(fighter, WEAK_MOB.id);
    fighter.room.send('attack', { entityId: mob.id, seq: 1 });
    await eventually(
      () =>
        expect(combatEvents(fighter)).toContainEqual(
          expect.objectContaining({
            src: fighter.self,
            dst: mob.id,
            ...(untilKilled ? { killed: true } : {}),
          }),
        ),
      8000,
    );
    return fighter;
  }

  it('keeps a character that left in combat in the world until it is out of combat', async () => {
    // The mob fights back while alive: kill it so the fight ends after `fight_over_s` (3 s here).
    const fighter = await fighting(true);
    const observer = await joinAt(WEAK_MOB_AT.x + 8, WEAK_MOB_AT.z + 2);
    await eventually(() => expect(playerOf(observer.room, fighter.self)).toBeDefined());
    const savesBefore = harness.characters.savesOf(fighter.characterId).length;

    const leftAt = Date.now();
    await fighter.room.leave();
    await sleep(1500);
    expect(playerOf(observer.room, fighter.self)).toBeDefined();
    // The normal leave (and its save), long before out_of_combat_s = 8.
    await eventually(() => expect(playerOf(observer.room, fighter.self)).toBeUndefined(), 12_000);
    expect(Date.now() - leftAt).toBeLessThan(6_000);
    await eventually(() =>
      expect(harness.characters.savesOf(fighter.characterId).length).toBeGreaterThan(savesBefore),
    );
    await observer.room.leave();
  }, 25_000);

  it(
    'lets the player rejoin the lingering character (same entity)',
    async () => {
      const fighter = await fighting();
      await fighter.room.leave();
      await sleep(300);
      const record = harness.characters.records.get(fighter.characterId)!;
      const again = await joinAs(harness, record);
      await expect(again.log.next<SelfMessage>('self')).resolves.toEqual({
        entityId: fighter.self,
      });
      await again.room.leave();
    },
    COMBAT_TEST_TIMEOUT_MS,
  );
});
