import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { MobStateView } from '@ronnage/protocol';
import { NAV_CONTENT } from './nav';
import { PLAY_LIMITS } from './play';
import {
  FAR_MOB_MARGIN_M,
  REST_CONTENT,
  REST_LIMITS,
  REST_PREFERRED_MOBS,
  freshRestPlayer,
  isStandFirstAttack,
  isStandFirstMove,
  pickFarMob,
  hpSamplesOf,
  regenRate,
  regenRatioProblem,
  measurementWindows,
  requiredDeficit,
  sitStateIs,
} from './rest';

/** `<key>: <number>` inside a top-level block of content/balance.yaml (no YAML dependency here). */
function blockNumber(yaml: string, section: string, key: string): number {
  const block = new RegExp(`^${section}:\\n((?:[ \\t]+.*\\n|\\s*\\n)+)`, 'm').exec(yaml)?.[1] ?? '';
  const match = new RegExp(`^\\s+${key}:\\s*([0-9.]+)`, 'm').exec(block);
  if (!match) throw new Error(`${section}.${key} not found`);
  return Number(match[1]);
}

/** `<key>: <number>` inside the `regen:` block of content/balance.yaml. */
function regenNumber(yaml: string, key: string): number {
  return blockNumber(yaml, 'regen', key);
}

describe('rest scenario constants', () => {
  it('match content/balance.yaml regen', () => {
    const file = fileURLToPath(new URL('../../../content/balance.yaml', import.meta.url));
    const yaml = readFileSync(file, 'utf8');
    expect(regenNumber(yaml, 'sit_factor')).toBe(REST_CONTENT.sitFactor);
    expect(regenNumber(yaml, 'out_of_combat_s')).toBe(REST_CONTENT.outOfCombatS);
    expect(regenNumber(yaml, 'player_hp_pct_per_s')).toBe(REST_CONTENT.hpPctPerS);
    expect(regenNumber(yaml, 'fight_over_s')).toBe(NAV_CONTENT.fightOverS);
    expect(regenNumber(yaml, 'fight_over_s') * 1000).toBe(PLAY_LIMITS.outOfCombat);
  });

  it('M4.9: match the rune mage reach and the combat target limit', () => {
    const balance = readFileSync(
      fileURLToPath(new URL('../../../content/balance.yaml', import.meta.url)),
      'utf8',
    );
    expect(blockNumber(balance, 'combat', 'range_tolerance_m')).toBe(REST_CONTENT.rangeToleranceM);
    expect(blockNumber(balance, 'combat', 'max_target_distance_m')).toBe(
      REST_CONTENT.maxTargetDistanceM,
    );
    const mage = readFileSync(
      fileURLToPath(new URL('../../../content/classes/rune_mage.yaml', import.meta.url)),
      'utf8',
    );
    expect(/attack_range:\s*([0-9.]+)/.exec(mage)?.[1]).toBe(String(REST_CONTENT.mageAttackRangeM));
    expect(REST_CONTENT.standFirstKey).toBe('error.sit_stand_first');
  });

  it('prefers beginner mobs that never flee (M7 ai.flee)', () => {
    for (const id of REST_PREFERRED_MOBS) {
      const name = id.replace(/^mob\./, '');
      const file = fileURLToPath(new URL(`../../../content/mobs/${name}.yaml`, import.meta.url));
      const yaml = readFileSync(file, 'utf8');
      expect(yaml).toContain(`id: ${id}`);
      expect(yaml).not.toMatch(/\bflee:/);
    }
  });

  it('accepts 3x with the measurement tolerance (minRatio below the factor)', () => {
    expect(REST_CONTENT.minRatio).toBeLessThan(REST_CONTENT.sitFactor);
  });
});

describe('freshRestPlayer', () => {
  it('makes a letters-only name of at most 16 characters on the .test domain', () => {
    const player = freshRestPlayer(() => 0);
    expect(player.characterName).toBe('Sediaaaaaaaa');
    expect(player.characterName.length).toBeLessThanOrEqual(16);
    expect(player.email).toMatch(/^e2e-rest-[0-9a-f]{12}@ronnage\.test$/);
    expect(player.classId).toBe('class.rune_mage');
    expect(freshRestPlayer().email).not.toBe(freshRestPlayer().email);
  });
});

describe('sitStateIs', () => {
  it('compares sitting, the factor and the reason (null = no reason)', () => {
    expect(sitStateIs({ sitting: false, regenFactor: 3 }, false, null)).toBe(true);
    expect(sitStateIs({ sitting: false, regenFactor: 3, reason: 'command' }, false, null)).toBe(
      false,
    );
    expect(sitStateIs({ sitting: true, regenFactor: 3, reason: 'command' }, true, 'command')).toBe(
      true,
    );
    expect(sitStateIs({ sitting: false, regenFactor: 3, reason: 'action' }, false, 'command')).toBe(
      false,
    );
    expect(sitStateIs({ sitting: true, regenFactor: 2, reason: 'command' }, true, 'command')).toBe(
      false,
    );
    expect(sitStateIs(undefined, false, null)).toBe(false);
  });
});

describe('regeneration rate', () => {
  /** HP +1 every `everyMs` from `hp0` at `t0`. */
  function steady(t0: number, hp0: number, everyMs: number, count: number) {
    return Array.from({ length: count }, (_, i) => ({ atMs: t0 + i * everyMs, hp: hp0 + i }));
  }

  it('pairs vitals with their arrival times', () => {
    expect(hpSamplesOf([{ hp: 5 }, { hp: 6 }, { hp: 7 }], [10, 20])).toEqual([
      { atMs: 10, hp: 5 },
      { atMs: 20, hp: 6 },
    ]);
  });

  it('measures HP per second between the first and the last change in the window', () => {
    const samples = steady(1000, 40, 625, 8); // 1.6 HP/s
    expect(regenRate(samples, 1000, 6000)).toBeCloseTo(1.6, 6);
    expect(regenRate(samples, 2000, 4000)).toBeCloseTo(1.6, 6);
  });

  it('needs enough samples, a time span and no HP loss', () => {
    const samples = steady(0, 10, 500, 5);
    expect(regenRate(samples, 0, 600)).toBeNull();
    expect(regenRate(samples, 0, 2000, 6)).toBeNull();
    expect(
      regenRate(
        [
          { atMs: 0, hp: 1 },
          { atMs: 0, hp: 2 },
          { atMs: 0, hp: 3 },
        ],
        0,
        1,
      ),
    ).toBeNull();
    expect(
      regenRate(
        [
          { atMs: 0, hp: 50 },
          { atMs: 100, hp: 44 },
          { atMs: 200, hp: 45 },
        ],
        0,
        300,
      ),
    ).toBeNull();
  });

  it('accepts a seated rate of about 3x and refuses one below 2.5x', () => {
    expect(regenRatioProblem(1.6, 4.8)).toBeNull();
    expect(regenRatioProblem(1.6, 4.0)).toBeNull();
    expect(regenRatioProblem(1.6, 3.9)).toMatch(/only 2\.44×/);
    expect(regenRatioProblem(null, 4.8)).toMatch(/standing/);
    expect(regenRatioProblem(1.6, null)).toMatch(/seated/);
    expect(regenRatioProblem(0, 4.8)).toMatch(/not positive/);
  });

  it('asks for a deficit that both windows cannot regenerate', () => {
    // rune mage 80 HP: 1.6 HP/s standing × 3 s + 4.8 HP/s seated × 2 s + 4 % margin = 17.6 -> 18.
    expect(requiredDeficit(80)).toBe(18);
    const maxHp = 120;
    const perS = maxHp * REST_CONTENT.hpPctPerS;
    expect(requiredDeficit(maxHp)).toBeGreaterThanOrEqual(
      (perS * REST_LIMITS.standingWindow) / 1000 +
        (perS * REST_CONTENT.sitFactor * REST_LIMITS.seatedWindow) / 1000,
    );
  });
});

describe('measurement windows', () => {
  it('keeps the full windows when the deficit is enough', () => {
    expect(measurementWindows(requiredDeficit(85), 85)).toEqual({
      standing: REST_LIMITS.standingWindow,
      seated: REST_LIMITS.seatedWindow,
    });
  });

  it('shrinks both windows for a smaller deficit and keeps the HP below the maximum', () => {
    const maxHp = 85;
    const windows = measurementWindows(16, maxHp);
    expect(windows).not.toBeNull();
    expect(windows!.standing).toBeLessThan(REST_LIMITS.standingWindow);
    expect(windows!.seated).toBeLessThan(REST_LIMITS.seatedWindow);
    expect(windows!.standing).toBeGreaterThanOrEqual(REST_LIMITS.minStandingWindow);
    expect(windows!.seated).toBeGreaterThanOrEqual(REST_LIMITS.minSeatedWindow);
    const perS = maxHp * REST_CONTENT.hpPctPerS;
    const regen =
      (perS * windows!.standing) / 1000 + (perS * REST_CONTENT.sitFactor * windows!.seated) / 1000;
    expect(regen + maxHp * REST_LIMITS.deficitMarginShare).toBeLessThanOrEqual(16);
  });

  it('gives up when even the minimum windows would refill the HP', () => {
    expect(measurementWindows(5, 85)).toBeNull();
    expect(measurementWindows(0, 85)).toBeNull();
  });
});

describe('M4.9 stand-first helpers', () => {
  it('recognises the stand-first move and attack refusals', () => {
    const key = REST_CONTENT.standFirstKey;
    expect(isStandFirstMove({ seq: 1, reason: 'immobile', i18nKey: key })).toBe(true);
    expect(isStandFirstMove({ seq: 1, reason: 'immobile', i18nKey: 'error.move_immobile' })).toBe(
      false,
    );
    expect(isStandFirstMove({ seq: 1, reason: 'blocked', i18nKey: key })).toBe(false);
    expect(isStandFirstMove(undefined)).toBe(false);
    expect(isStandFirstAttack({ action: 'attack', reason: 'out_of_range', i18nKey: key })).toBe(
      true,
    );
    expect(
      isStandFirstAttack({
        action: 'attack',
        reason: 'out_of_range',
        i18nKey: 'error.combat.out_of_range',
      }),
    ).toBe(false);
    expect(isStandFirstAttack({ action: 'target', reason: 'out_of_range', i18nKey: key })).toBe(
      false,
    );
    expect(isStandFirstAttack(undefined)).toBe(false);
  });

  it('picks the nearest living mob clearly out of reach and inside the target limit', () => {
    const mob = (id: number, x: number, dead = false) =>
      ({ id, x, z: 0, dead, templateId: 'mob.x' }) as unknown as MobStateView;
    const reach = REST_CONTENT.mageAttackRangeM + REST_CONTENT.rangeToleranceM;
    const own = { x: 0, z: 0 };
    const inReach = mob(1, reach);
    const justBeyond = mob(2, reach + FAR_MOB_MARGIN_M - 0.1);
    const far = mob(3, reach + FAR_MOB_MARGIN_M + 2);
    const farther = mob(4, reach + FAR_MOB_MARGIN_M + 6);
    const tooFar = mob(5, REST_CONTENT.maxTargetDistanceM - FAR_MOB_MARGIN_M + 0.5);
    const deadFar = mob(6, reach + FAR_MOB_MARGIN_M + 1, true);
    expect(pickFarMob([inReach, justBeyond, farther, far, tooFar, deadFar], own)?.id).toBe(3);
    expect(pickFarMob([inReach, justBeyond, tooFar, deadFar], own)).toBeUndefined();
    expect(pickFarMob([], own)).toBeUndefined();
  });
});
