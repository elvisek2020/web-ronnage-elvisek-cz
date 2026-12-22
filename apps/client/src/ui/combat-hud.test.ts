import { describe, expect, it } from 'vitest';
import type { SitStateMessage } from '@ronnage/protocol';
import {
  ACTION_BAR_SLOTS,
  actionBarModel,
  attackStyleOf,
  boundKeyText,
  initialActionBarState,
  type ActionBarState,
} from './action-bar';
import { barPercent } from './combat-hud';
import { LOW_HP_PCT, lowHpNotice, orbModel } from './orbs';

describe('barPercent', () => {
  it('maps value/max to 0..100', () => {
    expect(barPercent(50, 200)).toBe(25);
    expect(barPercent(300, 200)).toBe(100);
    expect(barPercent(-5, 200)).toBe(0);
    expect(barPercent(5, 0)).toBe(0);
    expect(barPercent(Number.NaN, 10)).toBe(0);
  });
});

describe('orbModel', () => {
  it('maps the value to a 0..1 liquid level', () => {
    expect(orbModel('hp', 50, 200)).toEqual({
      kind: 'hp',
      level: 0.25,
      value: 50,
      max: 200,
      low: false,
    });
    expect(orbModel('mp', 80, 80).level).toBe(1);
    expect(orbModel('mp', 0, 80).level).toBe(0);
  });

  it('clamps garbage to an empty or full orb, never NaN', () => {
    expect(orbModel('hp', 300, 200)).toMatchObject({ level: 1, value: 200, max: 200 });
    expect(orbModel('hp', -5, 200)).toMatchObject({ level: 0, value: 0 });
    expect(orbModel('hp', 5, 0)).toMatchObject({ level: 0, value: 0, max: 0, low: false });
    expect(orbModel('mp', Number.NaN, 10)).toMatchObject({ level: 0, value: 0, max: 10 });
    expect(orbModel('mp', 5, Number.POSITIVE_INFINITY)).toMatchObject({ level: 0, max: 0 });
    expect(orbModel('hp', 10.6, 20.2)).toMatchObject({ value: 11, max: 20 });
  });

  it('marks health under LOW_HP_PCT as low, but not mana, empty or dead', () => {
    expect(LOW_HP_PCT).toBe(25);
    expect(orbModel('hp', 24, 100).low).toBe(true);
    expect(orbModel('hp', 1, 100).low).toBe(true);
    expect(orbModel('hp', 25, 100).low).toBe(false);
    expect(orbModel('hp', 0, 100).low).toBe(false);
    expect(orbModel('mp', 5, 100).low).toBe(false);
  });

  it('announces low health once per drop', () => {
    expect(lowHpNotice(false, true)).toBe('announce');
    expect(lowHpNotice(true, true)).toBe('keep');
    expect(lowHpNotice(true, false)).toBe('clear');
    expect(lowHpNotice(false, false)).toBe('keep');
  });
});

describe('attackStyleOf', () => {
  const classes = {
    'class.warden': { attack_anim: 'melee' },
    'class.rune_mage': { attack_anim: 'cast' },
  };

  it('uses the class attack animation (staff for casters, sword otherwise)', () => {
    expect(attackStyleOf('class.rune_mage', classes)).toBe('cast');
    expect(attackStyleOf('class.warden', classes)).toBe('melee');
  });

  it('falls back to melee for an unknown class or without a catalog', () => {
    expect(attackStyleOf('class.unknown', classes)).toBe('melee');
    expect(attackStyleOf(undefined, classes)).toBe('melee');
    expect(attackStyleOf('class.rune_mage', null)).toBe('melee');
    expect(attackStyleOf('toString', classes)).toBe('melee');
  });
});

describe('boundKeyText', () => {
  it('treats null, empty and the unbound text as no key', () => {
    expect(boundKeyText('F', 'nepřiřazeno')).toBe('F');
    expect(boundKeyText(' V ', 'nepřiřazeno')).toBe('V');
    expect(boundKeyText('nepřiřazeno', 'nepřiřazeno')).toBeNull();
    expect(boundKeyText('', 'nepřiřazeno')).toBeNull();
    expect(boundKeyText(null, 'nepřiřazeno')).toBeNull();
  });
});

describe('actionBarModel', () => {
  const sitting: SitStateMessage = { sitting: true, regenFactor: 3 };
  const standing: SitStateMessage = { sitting: false, regenFactor: 3 };
  const state = (patch: Partial<ActionBarState> = {}): ActionBarState => ({
    ...initialActionBarState('melee'),
    attackKey: 'F',
    sitKey: 'V',
    sitState: standing,
    ...patch,
  });

  it('always has exactly five slots: attack, sit and three empty ones', () => {
    const slots = actionBarModel(state());
    expect(ACTION_BAR_SLOTS).toBe(5);
    expect(slots).toHaveLength(5);
    expect(slots.map((s) => s.kind)).toEqual(['attack', 'sit', 'empty', 'empty', 'empty']);
    expect(slots.map((s) => s.index)).toEqual([1, 2, 3, 4, 5]);
    for (const slot of slots.slice(2)) {
      expect(slot).toMatchObject({
        labelKey: 'ui.action_bar.slot_empty',
        icon: null,
        keyHint: null,
        disabled: true,
        active: false,
        tooltip: [{ key: 'ui.action_bar.empty_hint' }],
      });
    }
  });

  it('draws a sword for melee classes and a staff for casters', () => {
    expect(actionBarModel(state())[0]?.icon).toBe('sword');
    expect(actionBarModel(state({ attackStyle: 'cast' }))[0]?.icon).toBe('staff');
  });

  it('enables the attack slot only for a living mob target while alive', () => {
    const attack = (patch: Partial<ActionBarState>) => actionBarModel(state(patch))[0];
    expect(attack({})?.disabled).toBe(true);
    expect(attack({ hasTarget: true, attackable: false })?.disabled).toBe(true);
    expect(attack({ hasTarget: true, attackable: true })?.disabled).toBe(false);
    expect(attack({ hasTarget: true, attackable: true, dead: true })?.disabled).toBe(true);
  });

  it('explains the attack slot in the tooltip', () => {
    const attack = (patch: Partial<ActionBarState>) => actionBarModel(state(patch))[0];
    expect(attack({})?.tooltip).toEqual([
      { key: 'ui.action_bar.attack_hint', params: { key: 'F' } },
      { key: 'ui.action_bar.attack_no_target' },
    ]);
    expect(attack({ attackKey: null, hasTarget: true, attackable: true })?.tooltip).toEqual([
      { key: 'ui.action_bar.attack_hint_unbound' },
    ]);
    expect(attack({ hasTarget: true, attackable: true, autoAttacking: true })?.tooltip).toEqual([
      { key: 'ui.action_bar.attack_active' },
      { key: 'ui.action_bar.attack_hint', params: { key: 'F' } },
    ]);
    expect(attack({ dead: true })?.tooltip[0]).toEqual({ key: 'ui.action_bar.disabled_dead' });
  });

  it('says why the attack slot is disabled for a selected target it cannot attack', () => {
    const attack = (patch: Partial<ActionBarState>) => actionBarModel(state(patch))[0];
    const player = attack({ hasTarget: true, attackable: false });
    expect(player?.disabled).toBe(true);
    expect(player?.tooltip).toEqual([
      { key: 'ui.action_bar.attack_hint', params: { key: 'F' } },
      { key: 'ui.action_bar.attack_not_attackable' },
    ]);
    const deadMob = attack({ hasTarget: true, attackable: false, targetDead: true });
    expect(deadMob?.tooltip).toEqual([
      { key: 'ui.action_bar.attack_hint', params: { key: 'F' } },
      { key: 'ui.action_bar.attack_target_dead' },
    ]);
    // Own death wins; an attackable target adds no reason.
    expect(
      attack({ hasTarget: true, attackable: false, targetDead: true, dead: true })?.tooltip,
    ).toEqual([
      { key: 'ui.action_bar.disabled_dead' },
      { key: 'ui.action_bar.attack_hint', params: { key: 'F' } },
    ]);
    expect(attack({ hasTarget: true, attackable: true })?.tooltip).toEqual([
      { key: 'ui.action_bar.attack_hint', params: { key: 'F' } },
    ]);
  });

  it('highlights the attack slot while auto-attack runs (not when dead)', () => {
    const attack = (patch: Partial<ActionBarState>) => actionBarModel(state(patch))[0];
    expect(attack({ autoAttacking: true, hasTarget: true, attackable: true })?.active).toBe(true);
    expect(attack({ autoAttacking: false })?.active).toBe(false);
    expect(attack({ autoAttacking: true, dead: true })?.active).toBe(false);
    expect(attack({})?.pressed).toBeNull();
  });

  it('shows the key hints from the key registry (rebinding, unbound)', () => {
    const [attack, sit] = actionBarModel(state({ attackKey: 'G', sitKey: null }));
    expect(attack?.keyHint).toBe('G');
    expect(sit?.keyHint).toBeNull();
    expect(sit?.tooltip).toContainEqual({ key: 'ui.action_bar.sit_hint_unbound' });
    const [, sitBound] = actionBarModel(state({ sitKey: 'B' }));
    expect(sitBound?.tooltip).toContainEqual({ key: 'ui.rest.button_hint', params: { key: 'B' } });
  });

  it('follows sit_state in the sit slot (pressed, active, label line)', () => {
    const sit = (patch: Partial<ActionBarState>) => actionBarModel(state(patch))[1];
    expect(sit({})).toMatchObject({
      icon: 'sit',
      labelKey: 'ui.action_bar.slot_sit',
      disabled: false,
      active: false,
      pressed: false,
    });
    expect(sit({})?.tooltip[0]).toEqual({ key: 'ui.rest.sit' });
    expect(sit({ sitState: sitting })).toMatchObject({ active: true, pressed: true });
    expect(sit({ sitState: sitting })?.tooltip[0]).toEqual({ key: 'ui.rest.stand' });
  });

  it('disables the sit slot before the first sit_state and when dead', () => {
    const sit = (patch: Partial<ActionBarState>) => actionBarModel(state(patch))[1];
    expect(sit({ sitState: null })?.disabled).toBe(true);
    expect(sit({ sitState: sitting, dead: true })).toMatchObject({
      disabled: true,
      active: false,
      pressed: false,
    });
    expect(sit({ dead: true })?.tooltip[0]).toEqual({ key: 'ui.action_bar.disabled_dead' });
  });

  it('starts with nothing usable', () => {
    const slots = actionBarModel(initialActionBarState('cast'));
    expect(slots.every((s) => s.disabled)).toBe(true);
    expect(slots.every((s) => s.keyHint === null)).toBe(true);
    expect(slots[0]?.icon).toBe('staff');
  });
});
