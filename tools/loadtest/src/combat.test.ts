import { describe, expect, it } from 'vitest';
import { COMBAT_TIMING, CombatController, nearestMob, type VisibleMob } from './combat';

/** Random that always returns `value` (0 = minimum delays). */
const fixed =
  (value = 0) =>
  () =>
    value;

const alive = { x: 0, z: 0, dead: false };
const dead = { x: 0, z: 0, dead: true };
const wolf = (id: number, x: number, isDead = false): VisibleMob => ({ id, x, z: 0, dead: isDead });

describe('nearestMob', () => {
  it('picks the nearest living mob within range, ties by lower id', () => {
    const mobs = [wolf(7, 5), wolf(3, -5), wolf(1, 1, true), wolf(9, 40)];
    expect(nearestMob({ x: 0, z: 0 }, mobs, 30)?.id).toBe(3);
    expect(nearestMob({ x: 40, z: 0 }, mobs, 1)?.id).toBe(9);
    expect(nearestMob({ x: 0, z: 0 }, [wolf(9, 40)], 30)).toBeUndefined();
  });
});

describe('CombatController', () => {
  it('sends respawn 1-3 s after died and pauses walking while dead', () => {
    const combat = new CombatController(fixed(0.5), { attack: false }, 0);
    combat.onDied(1_000);
    expect(combat.busy).toBe(true);
    expect(combat.counters.deaths).toBe(1);
    // 0.5 → 1000 + floor(0.5 * 2001) = 2000 ms delay.
    expect(combat.tick(2_999, dead, [])).toBeNull();
    expect(combat.tick(3_000, dead, [])).toEqual({ type: 'respawn' });
    expect(combat.counters.respawns).toBe(1);
    // Still dead: retry after respawnRetryMs, not before.
    expect(combat.tick(3_250, dead, [])).toBeNull();
    expect(combat.tick(3_000 + COMBAT_TIMING.respawnRetryMs, dead, [])).toEqual({
      type: 'respawn',
    });
    // Alive again in the state: walking resumes.
    expect(combat.tick(20_000, alive, [])).toBeNull();
    expect(combat.busy).toBe(false);
  });

  it('respawn delay stays within 1-3 s', () => {
    for (const r of [0, 0.999999]) {
      const combat = new CombatController(fixed(r), { attack: false }, 0);
      combat.onDied(0);
      let at = -1;
      for (let t = 0; t <= 4_000 && at < 0; t += 50) if (combat.tick(t, dead, [])) at = t;
      expect(at).toBeGreaterThanOrEqual(COMBAT_TIMING.respawnMinMs);
      expect(at).toBeLessThanOrEqual(COMBAT_TIMING.respawnMaxMs);
    }
  });

  it('a not_dead rejection of respawn ends the dead phase', () => {
    const combat = new CombatController(fixed(), { attack: false }, 0);
    combat.onDied(0);
    combat.onRejected(10, 'respawn', 'not_dead');
    expect(combat.dead).toBe(false);
    expect(combat.counters.rejected).toEqual({ not_dead: 1 });
  });

  it('joined dead without a died message: respawns after the delay', () => {
    const combat = new CombatController(fixed(), { attack: false }, 0);
    expect(combat.tick(0, dead, [])).toBeNull();
    expect(combat.counters.deaths).toBe(0);
    expect(combat.tick(COMBAT_TIMING.respawnMinMs, dead, [])).toEqual({ type: 'respawn' });
  });

  it('never attacks without --attack', () => {
    const combat = new CombatController(fixed(), { attack: false }, 0);
    expect(combat.tick(60_000, alive, [wolf(5, 3)])).toBeNull();
    expect(combat.counters.attacks).toBe(0);
  });

  it('with --attack attacks the nearest mob now and then and pauses walking meanwhile', () => {
    const combat = new CombatController(fixed(), { attack: true }, 0);
    expect(combat.tick(COMBAT_TIMING.attackMinMs - 1, alive, [wolf(5, 3)])).toBeNull();
    expect(combat.tick(COMBAT_TIMING.attackMinMs, alive, [wolf(5, 3), wolf(4, 10)])).toEqual({
      type: 'attack',
      entityId: 5,
    });
    expect(combat.busy).toBe(true);
    combat.onAutoAttack(8_100, 5);
    combat.onKill();
    combat.onAutoAttack(12_000, null);
    expect(combat.busy).toBe(false);
    expect(combat.counters).toMatchObject({ attacks: 1, started: 1, stopped: 1, kills: 1 });
    // Next decision only after another pause.
    expect(combat.tick(12_000 + COMBAT_TIMING.attackMinMs - 1, alive, [wolf(5, 3)])).toBeNull();
    expect(combat.tick(12_000 + COMBAT_TIMING.attackMinMs, alive, [wolf(6, 3)])).toEqual({
      type: 'attack',
      entityId: 6,
    });
    // A rejected attack frees the bot again.
    combat.onRejected(20_100, 'attack', 'target_dead');
    expect(combat.busy).toBe(false);
  });

  it('forgets a hanging auto-attack after the timeout and stops it on death', () => {
    const combat = new CombatController(fixed(), { attack: true }, 0);
    combat.tick(COMBAT_TIMING.attackMinMs, alive, [wolf(5, 3)]);
    expect(
      combat.tick(COMBAT_TIMING.attackMinMs + COMBAT_TIMING.attackTimeoutMs, alive, []),
    ).toBeNull();
    expect(combat.busy).toBe(false);
    combat.onAutoAttack(100_000, 5);
    combat.onDied(100_500);
    expect(combat.dead).toBe(true);
  });
});
