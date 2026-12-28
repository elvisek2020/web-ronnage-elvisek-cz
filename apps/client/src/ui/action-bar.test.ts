import type { SkillCatalog } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { MessageParams } from '../i18n/translator';
import { TEST_SKILL_CATALOG, defaultHotbar } from '../skills/catalog';
import {
  actionBarModel,
  initialActionBarState,
  skillKnown,
  slotTooltipText,
  type ActionBarState,
} from './action-bar';
import { dotState } from './hotbar-pages';

const state = (patch: Partial<ActionBarState> = {}): ActionBarState => ({
  ...initialActionBarState('melee'),
  catalog: TEST_SKILL_CATALOG,
  // Sitting on slot 2, as in the bars from before M4.16.
  entries: [
    { type: 'action', id: 'attack' } as const,
    { type: 'action', id: 'sit' } as const,
    ...defaultHotbar(TEST_SKILL_CATALOG, 'class.warden').filter((entry) => entry?.type === 'skill'),
    ...Array<null>(4).fill(null),
  ],
  slotKeys: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  attackKey: 'F',
  sitKey: 'V',
  sitState: { sitting: false, regenFactor: 3 },
  hasTarget: true,
  attackable: true,
  mp: 100,
  level: 1,
  ...patch,
});

const slot = (patch: Partial<ActionBarState>, index: number) => {
  const model = actionBarModel(state(patch))[index];
  if (!model) throw new Error(`slot ${index}`);
  return model;
};

describe('action bar M7 slots', () => {
  it('shows the hotbar entries in order with the slot keys (M4.9: 1–9, 0)', () => {
    const slots = actionBarModel(state());
    expect(slots.map((s) => s.kind)).toEqual([
      'attack',
      'sit',
      'skill',
      'skill',
      'skill',
      'skill',
      'empty',
      'empty',
      'empty',
      'empty',
    ]);
    expect(slots.map((s) => s.keyHint)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']);
    expect(slots.map((s) => s.index)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(slots[2]).toMatchObject({
      skillId: 'skill.heavy_blow',
      skillIcon: 'strike',
      labelKey: 'skill.heavy_blow.name',
      disabled: false,
      locked: false,
      noMana: false,
      sweep: null,
    });
  });

  it('falls back to F / V on the action slots when their slot key is unbound', () => {
    const slots = actionBarModel(state({ slotKeys: [null, null, null, null, null] }));
    expect(slots[0]?.keyHint).toBe('F');
    expect(slots[1]?.keyHint).toBe('V');
    expect(slots[2]?.keyHint).toBeNull();
  });

  it('follows any arrangement (actions moved, empty slots, unknown skills)', () => {
    const slots = actionBarModel(
      state({
        entries: [
          null,
          { type: 'skill', id: 'skill.iron_skin' },
          { type: 'action', id: 'attack' },
          { type: 'skill', id: 'skill.gone' },
          { type: 'action', id: 'sit' },
        ],
      }),
    );
    expect(slots.map((s) => s.kind)).toEqual(['empty', 'skill', 'attack', 'empty', 'sit']);
    expect(slots[0]?.tooltip).toEqual([{ key: 'ui.skills.slot_empty_hint_unbound' }]);
    const withKey = actionBarModel(state({ entries: [null], skillBookKey: 'K' }))[0];
    expect(withKey?.tooltip).toEqual([{ key: 'ui.skills.slot_empty_hint', params: { key: 'K' } }]);
  });

  it('locks a skill above the level (badge, disabled, reason line)', () => {
    const cry = slot({}, 4);
    expect(cry).toMatchObject({ skillId: 'skill.battle_cry', locked: true, disabled: true });
    expect(cry.tooltip[0]).toEqual({
      key: 'ui.skills.slot_locked',
      params: { level: 3 },
      keyParams: { name: 'skill.battle_cry.name' },
    });
    expect(slot({ level: 3 }, 4).locked).toBe(false);
    // The `skills` list wins over the level once it arrived.
    expect(slot({ level: 9, known: ['skill.heavy_blow'] }, 4).locked).toBe(true);
    expect(skillKnown({ known: null, level: 2 }, 'x', 3)).toBe(false);
  });

  it('disables an enemy skill without an attackable target, not a self skill', () => {
    const blow = slot({ hasTarget: false, attackable: false }, 2);
    expect(blow.disabled).toBe(true);
    expect(blow.tooltip).toContainEqual({ key: 'error.skill_no_target' });
    expect(slot({ hasTarget: true, attackable: false }, 2).tooltip).toContainEqual({
      key: 'error.skill_invalid_target',
    });
    expect(slot({ hasTarget: false, attackable: false }, 3).disabled).toBe(false);
  });

  it('disables skills while dead or while another skill is cast; highlights the cast one', () => {
    expect(slot({ dead: true }, 3).disabled).toBe(true);
    expect(slot({ dead: true }, 3).tooltip[0]).toEqual({ key: 'ui.action_bar.disabled_dead' });
    expect(slot({ casting: 'skill.heavy_blow' }, 3)).toMatchObject({ disabled: true });
    expect(slot({ casting: 'skill.heavy_blow' }, 3).tooltip).toContainEqual({
      key: 'error.skill_casting',
    });
    expect(slot({ casting: 'skill.heavy_blow' }, 2)).toMatchObject({
      active: true,
      disabled: false,
    });
  });

  it('cooldown sweep with seconds, GCD shading on the other skills', () => {
    const patch = {
      cooldowns: { 'skill.heavy_blow': { remainingMs: 4200, totalMs: 6000 } },
      gcd: { remainingMs: 250, totalMs: 1000 },
    };
    expect(slot(patch, 2).sweep).toEqual({ kind: 'cooldown', fraction: 0.7, seconds: 5 });
    expect(slot(patch, 2).tooltip).toContainEqual({
      key: 'ui.skills.slot_cooldown',
      params: { seconds: 5 },
    });
    expect(slot(patch, 3).sweep).toEqual({ kind: 'gcd', fraction: 0.25, seconds: null });
    // Cooldowns never disable the slot (the server answers), and action slots have none.
    expect(slot(patch, 2).disabled).toBe(false);
    expect(slot(patch, 0).sweep).toBeNull();
    // A locked skill shows no sweep.
    expect(slot(patch, 4).sweep).toBeNull();
  });

  it('marks the skill the character walks into range for (M4.16)', () => {
    const walking = slot({ approaching: 'skill.heavy_blow' }, 2);
    expect(walking.approaching).toBe(true);
    expect(walking.tooltip[0]).toEqual({ key: 'ui.skill_approach.walking' });
    expect(slot({ approaching: 'skill.heavy_blow' }, 3).approaching).toBe(false);
    expect(slot({ approaching: 'skill.heavy_blow', dead: true }, 2).approaching).toBe(false);
    expect(slot({}, 2).approaching).toBe(false);
  });

  it('one the target is not ready for is dim, says why, and can still be pressed (R2.2)', () => {
    const waits = ['skill.heavy_blow'];
    const model = slot({ waits }, 2);
    expect(model).toMatchObject({ waits: true, disabled: false });
    expect(model.tooltip).toContainEqual({ key: 'error.skill_too_close' });
    expect(slot({ waits }, 3).waits).toBe(false);
    expect(slot({ waits, attackable: false }, 2).waits).toBe(false);
    expect(dotState(model)).toBe('waits');
  });

  it('an interrupt calls while there is something to break, not while it recharges (R2.1)', () => {
    const calls = ['skill.heavy_blow'];
    expect(slot({ calls }, 2).calls).toBe(true);
    expect(slot({ calls }, 3).calls).toBe(false);
    expect(slot({}, 2).calls).toBe(false);
    expect(slot({ calls, dead: true }, 2).calls).toBe(false);
    const cooldowns = { 'skill.heavy_blow': { remainingMs: 4200, totalMs: 6000 } };
    expect(slot({ calls, cooldowns }, 2).calls).toBe(false);
    // The global one is over in a moment.
    expect(slot({ calls, gcd: { remainingMs: 250, totalMs: 1000 } }, 2).calls).toBe(true);
  });

  it('names the key of the slot the attack sits on (M4.16)', () => {
    expect(slot({ attackKey: null }, 0).tooltip).toContainEqual({
      key: 'ui.action_bar.attack_hint',
      params: { key: '1' },
    });
  });

  it('a stored bar keeps attack and sit with their states (M4.18)', () => {
    expect(slot({ hasTarget: false, attackable: false }, 0)).toMatchObject({
      kind: 'attack',
      disabled: true,
      tooltip: [{ key: 'ui.action_bar.attack_no_target' }, { key: 'ui.action_bar.attack_hint' }],
    });
    expect(slot({ autoAttacking: true }, 0).active).toBe(true);
    expect(slot({ sitState: { sitting: true, regenFactor: 3 } }, 1)).toMatchObject({
      kind: 'sit',
      pressed: true,
    });
  });

  it('tints a skill without enough mana (unknown MP never tints)', () => {
    expect(slot({ mp: 5 }, 2).noMana).toBe(true);
    expect(slot({ mp: 5 }, 2).tooltip).toContainEqual({ key: 'ui.skills.slot_no_mana' });
    expect(slot({ mp: 6 }, 2).noMana).toBe(false);
    expect(slot({ mp: null }, 2).noMana).toBe(false);
  });

  it('builds the tooltip: key + name, details, then the status lines', () => {
    const t = (key: string, params?: MessageParams) =>
      params ? `${key}(${Object.values(params).join('|')})` : key;
    const text = slotTooltipText(slot({ mp: 1 }, 2), TEST_SKILL_CATALOG, t);
    const lines = text.split('\n');
    expect(lines[0]).toBe('ui.skills.slot_skill_hint(3|skill.heavy_blow.name)');
    expect(lines).toContain('skill.heavy_blow.desc');
    expect(lines).toContain('ui.skills.slot_no_mana');
    expect(lines.slice(-2)).toEqual(['ui.skills.slot_clear_hint', 'ui.bar_drag.slot_hint']);
    const locked = slotTooltipText(slot({}, 4), TEST_SKILL_CATALOG, t).split('\n');
    expect(locked).toContain('ui.skills.slot_locked(3|skill.battle_cry.name)');
  });
});

describe('R3: a button that an answer changed', () => {
  const blow = TEST_SKILL_CATALOG.skills['skill.heavy_blow']!;
  const catalog: SkillCatalog = {
    ...TEST_SKILL_CATALOG,
    skills: {
      ...TEST_SKILL_CATALOG.skills,
      'skill.brace': {
        ...TEST_SKILL_CATALOG.skills['skill.iron_skin']!,
        ...{ id: 'skill.brace', nameKey: 'skill.brace.name', icon: 'stance' },
        ...{ levelRequired: 20, mpCost: 0 },
      },
      'skill.wound': { ...blow, id: 'skill.wound', levelRequired: 20, mpCost: 30 },
    },
  };
  const entries = [{ type: 'skill', id: 'skill.iron_skin' } as const];
  const bar = (form: string, over: Partial<ActionBarState> = {}) =>
    slot({ catalog, entries, formOf: () => form, ...over }, 0);

  it('shows the form and keeps the place, its key and its cooldown', () => {
    const model = bar('skill.brace', {
      cooldowns: { 'skill.iron_skin': { remainingMs: 4000, totalMs: 20_000 } },
      mp: 0,
    });
    expect(model).toMatchObject({
      ...{ skillId: 'skill.iron_skin', formId: 'skill.brace', labelKey: 'skill.brace.name' },
      ...{ skillIcon: 'stance', keyHint: '1', noMana: false, locked: false, disabled: false },
      sweep: { kind: 'cooldown', seconds: 4 },
    });
    expect(slotTooltipText(model, catalog, (key) => key)).toContain('ui.branch.instead_of');
    expect(bar('skill.iron_skin')).not.toHaveProperty('formId');
  });

  it('P6: the rule behind the button is two lines of the tooltip, over the hints, and only of a changed button', () => {
    const rule = {
      ...{ name_key: 'rule.name', desc_key: 'rule.desc' },
      rule: { kind: 'stays_lit', within_m: 30 } as const,
    };
    const model = bar('skill.brace', {
      deeperOf: (form) => (form === 'skill.brace' ? rule : null),
    });
    const lines = slotTooltipText(model, catalog, (key) => key).split('\n');
    const at = lines.indexOf('rule.name: rule.desc');
    expect(lines[at + 1]).toBe('ui.answers.rule_stays_lit');
    expect(lines.indexOf('ui.branch.instead_of')).toBeGreaterThan(at + 1);
    expect(bar('skill.iron_skin', { deeperOf: () => rule })).not.toHaveProperty('rule');
    expect(bar('skill.brace', { deeperOf: () => null })).not.toHaveProperty('rule');
  });

  it('asks the form for its enemy and its mana, and the place whether it is known', () => {
    expect(bar('skill.wound', { attackable: false }).disabled).toBe(true);
    expect(bar('skill.wound', { mp: 20 }).noMana).toBe(true);
    // Lent below the level of the form: the level of the place counts.
    expect(bar('skill.wound', { level: 1 }).locked).toBe(false);
    expect(bar('skill.wound', { known: ['skill.wound'] }).locked).toBe(true);
    expect(bar('skill.wound', { known: ['skill.iron_skin'] }).locked).toBe(false);
  });

  it('a cast carries the form, moments and points the place', () => {
    expect(bar('skill.wound', { casting: 'skill.wound' })).toMatchObject({
      active: true,
      disabled: false,
    });
    expect(bar('skill.wound', { casting: 'skill.iron_skin' }).disabled).toBe(true);
    const told = {
      calls: ['skill.iron_skin'],
      flash: ['skill.iron_skin'],
      points: { 'skill.iron_skin': 2 },
    };
    expect(bar('skill.wound', told)).toMatchObject({ calls: true, flash: true, points: 2 });
    expect(bar('skill.wound', { ...told, known: [] })).toMatchObject({ calls: false });
    expect(bar('skill.wound', { ...told, known: [] })).not.toHaveProperty('points');
  });
});
