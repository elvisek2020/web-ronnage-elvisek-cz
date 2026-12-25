import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { MobStateView } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  SKILLS_CONTENT,
  defaultBarOf,
  effectOf,
  freshSkillsPlayer,
  hasCooldown,
  pickSkillTarget,
  sameBar,
  skillHitOf,
  withSlot,
} from './skills';

const content = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../content/${path}`, import.meta.url)), 'utf8');

/** `<key>: <number>` anywhere in a YAML text (no YAML dependency here). */
function numberOf(yaml: string, key: string): number {
  const match = new RegExp(`^\\s*(?:- )?${key}:\\s*([0-9.]+)`, 'm').exec(yaml);
  if (!match) throw new Error(`${key} not found`);
  return Number(match[1]);
}

/** A flow list `key: [a, b]` of a YAML text. */
function listOf(yaml: string, key: string): string[] {
  const match = new RegExp(`^${key}:\\s*\\[([^\\]]*)\\]`, 'm').exec(yaml);
  if (!match) throw new Error(`${key} not found`);
  return (match[1] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** `<key>: <number>` inside the `skills:` block of content/balance.yaml. */
function balanceSkills(key: string): number {
  const yaml = content('balance.yaml');
  const block = /^skills:\n((?:[ \t]+.*\n|\s*\n)+)/m.exec(yaml)?.[1] ?? '';
  return numberOf(block, key);
}

describe('skills scenario constants', () => {
  it('match the warden class and its skills', () => {
    const warden = content('classes/warden.yaml');
    expect(listOf(warden, 'skills').slice(0, 5)).toEqual(SKILLS_CONTENT.classSkills);
    const attackRange = /attack_range:\s*([0-9.]+)/.exec(warden)?.[1];
    expect(Number(attackRange)).toBe(SKILLS_CONTENT.wardenAttackRangeM);
    expect(SKILLS_CONTENT.wardenAttackRangeM).toBeLessThan(SKILLS_CONTENT.heavyBlow.rangeM);

    const heavy = content('skills/heavy_blow.yaml');
    expect(numberOf(heavy, 'range_m')).toBe(SKILLS_CONTENT.heavyBlow.rangeM);
    expect(numberOf(heavy, 'cooldown_s')).toBe(SKILLS_CONTENT.heavyBlow.cooldownS);
    expect(numberOf(heavy, 'level_required')).toBe(SKILLS_CONTENT.heavyBlow.levelRequired);
    expect(numberOf(heavy, 'cast_time_s')).toBe(0);
    expect(heavy).toMatch(/target:\s*enemy/);

    const iron = content('skills/iron_skin.yaml');
    expect(numberOf(iron, 'duration_s')).toBe(SKILLS_CONTENT.ironSkin.durationS);
    expect(numberOf(iron, 'cooldown_s')).toBe(SKILLS_CONTENT.ironSkin.cooldownS);
    expect(numberOf(iron, 'level_required')).toBe(SKILLS_CONTENT.ironSkin.levelRequired);
    expect(iron).toMatch(/target:\s*self/);
    expect(iron).toMatch(/kind:\s*buff/);
    // Step 3 waits for the expiry: the cooldown must outlast the buff + slack (no accidental reuse).
    expect(SKILLS_CONTENT.ironSkin.cooldownS).toBeGreaterThan(
      SKILLS_CONTENT.ironSkin.durationS + 1.5,
    );
  });

  it('match balance.skills and the foreign skill belongs to the rune mage', () => {
    expect(balanceSkills('hotbar_slots')).toBe(SKILLS_CONTENT.hotbarSlots);
    expect(balanceSkills('gcd_s')).toBe(SKILLS_CONTENT.gcdS);
    expect(listOf(content('classes/rune_mage.yaml'), 'skills')).toContain(
      SKILLS_CONTENT.foreignSkill,
    );
    expect(SKILLS_CONTENT.classSkills).not.toContain(SKILLS_CONTENT.foreignSkill);
  });
});

describe('freshSkillsPlayer', () => {
  it('makes a letters-only warden name of at most 16 characters on the .test domain', () => {
    const player = freshSkillsPlayer(() => 0);
    expect(player.characterName).toBe('Dovednaaaaaaaa');
    expect(player.characterName.length).toBeLessThanOrEqual(16);
    expect(player.email).toMatch(/^e2e-skills-[0-9a-f]{12}@ronnage\.test$/);
    expect(player.classId).toBe('class.warden');
    expect(freshSkillsPlayer().email).not.toBe(freshSkillsPlayer().email);
  });
});

describe('bars', () => {
  const attack = { type: 'action', id: 'attack' } as const;

  it('builds the default bar (class skills, then the best draughts, padded)', () => {
    expect(defaultBarOf(SKILLS_CONTENT.classSkills)).toEqual([
      { type: 'skill', id: 'skill.heavy_blow' },
      { type: 'skill', id: 'skill.iron_skin' },
      { type: 'skill', id: 'skill.battle_cry' },
      { type: 'skill', id: 'skill.hamstring' },
      { type: 'skill', id: 'skill.second_wind' },
      null,
      { type: 'draught', id: 'healing' },
      { type: 'draught', id: 'mana' },
      null,
      null,
      ...Array.from({ length: 10 }, () => null),
    ]);
    expect(defaultBarOf(['skill.a'], 4)).toEqual([
      { type: 'skill', id: 'skill.a' },
      null,
      null,
      null,
    ]);
    expect(content(`items/${SKILLS_CONTENT.usable.replace('item.', '')}.yaml`)).toMatch(/^use:/m);
  });

  it('compares bars slot by slot and replaces one slot', () => {
    const bar = defaultBarOf(SKILLS_CONTENT.classSkills);
    expect(sameBar(bar, defaultBarOf(SKILLS_CONTENT.classSkills))).toBe(true);
    expect(sameBar(undefined, bar)).toBe(false);
    expect(sameBar(bar.slice(0, 4), bar)).toBe(false);
    const edited = withSlot(withSlot(bar, 4, attack), 3, null);
    expect(edited).toEqual([bar[0], bar[1], bar[2], null, attack, ...bar.slice(5)]);
    expect(sameBar(edited, bar)).toBe(false);
    expect(sameBar([null], [null])).toBe(true);
    expect(sameBar([null], [attack])).toBe(false);
    expect(sameBar([attack], [null])).toBe(false);
    expect(bar[4]).toEqual({ type: 'skill', id: 'skill.second_wind' });
  });
});

describe('message helpers', () => {
  it('finds an effect, a running cooldown and a skill hit', () => {
    const effects = {
      entity: 1,
      list: [
        { skillId: 'skill.iron_skin', kind: 'buff' as const, remainingMs: 9000, totalMs: 10_000 },
      ],
    };
    expect(effectOf(effects, 'skill.iron_skin')?.kind).toBe('buff');
    expect(effectOf(effects, 'skill.other')).toBeUndefined();
    expect(effectOf(undefined, 'skill.iron_skin')).toBeUndefined();

    const cooldowns = {
      gcdMs: 0,
      gcdTotalMs: 0,
      entries: [{ skillId: 'skill.iron_skin', remainingMs: 19_000, totalMs: 20_000 }],
    };
    expect(hasCooldown(cooldowns, 'skill.iron_skin')).toBe(true);
    expect(hasCooldown(cooldowns, 'skill.heavy_blow')).toBe(false);
    expect(hasCooldown(undefined, 'skill.iron_skin')).toBe(false);

    const swing = { src: 1, dst: 9, dmg: 5, crit: false, miss: false, killed: false };
    const events = [
      swing,
      { ...swing, skill: 'skill.second_wind', heal: true, dst: 1 },
      { ...swing, src: 2, skill: 'skill.heavy_blow' },
      { ...swing, skill: 'skill.heavy_blow', dmg: 33 },
    ];
    expect(skillHitOf(events, 1, 'skill.heavy_blow')?.dmg).toBe(33);
    expect(skillHitOf(events, 1, 'skill.heavy_blow', 8)).toBeUndefined();
    expect(skillHitOf(events, 1, 'skill.second_wind')).toBeUndefined();
  });

  it('prefers moss beetles over fleeing longears', () => {
    const mob = (id: number, templateId: string, x: number): MobStateView =>
      ({ id, templateId, x, z: 0, dead: false }) as MobStateView;
    const own = { x: 0, z: 0 };
    const mobs = [mob(1, 'mob.field_longear', 1), mob(2, 'mob.moss_beetle', 10)];
    expect(pickSkillTarget(mobs, own, new Set())?.id).toBe(2);
    expect(pickSkillTarget(mobs, own, new Set([2]))?.id).toBe(1);
    expect(pickSkillTarget([mob(3, 'mob.grey_wolf', 1)], own, new Set())).toBeUndefined();
  });
});
