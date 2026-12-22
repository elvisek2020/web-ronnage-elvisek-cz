import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  REST_CONTENT,
  REST_LIMITS,
  REST_PREFERRED_MOBS,
  freshRestPlayer,
  hpSamplesOf,
  regenRate,
  regenRatioProblem,
  requiredDeficit,
  sitStateIs,
} from './rest';

/** `<key>: <number>` inside the `regen:` block of content/balance.yaml (no YAML dependency here). */
function regenNumber(yaml: string, key: string): number {
  const block = /^regen:\n((?:[ \t]+.*\n|\s*\n)+)/m.exec(yaml)?.[1] ?? '';
  const match = new RegExp(`^\\s+${key}:\\s*([0-9.]+)`, 'm').exec(block);
  if (!match) throw new Error(`regen.${key} not found`);
  return Number(match[1]);
}

describe('rest scenario constants', () => {
  it('match content/balance.yaml regen', () => {
    const file = fileURLToPath(new URL('../../../content/balance.yaml', import.meta.url));
    const yaml = readFileSync(file, 'utf8');
    expect(regenNumber(yaml, 'sit_factor')).toBe(REST_CONTENT.sitFactor);
    expect(regenNumber(yaml, 'out_of_combat_s')).toBe(REST_CONTENT.outOfCombatS);
    expect(regenNumber(yaml, 'player_hp_pct_per_s')).toBe(REST_CONTENT.hpPctPerS);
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
