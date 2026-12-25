import { describe, expect, it, vi } from 'vitest';
import type { SitStateMessage } from '@ronnage/protocol';
import {
  ACTION_BAR_SLOTS,
  actionBarModel,
  attackStyleOf,
  boundKeyText,
  initialActionBarState,
  type ActionBarState,
} from './action-bar';
import { installFakeDocument } from './admin/test-dom';
import { barPercent, createCombatHud, levelMedallionTooltip } from './combat-hud';

describe('barPercent', () => {
  it('maps value/max to 0..100', () => {
    expect(barPercent(50, 200)).toBe(25);
    expect(barPercent(300, 200)).toBe(100);
    expect(barPercent(-5, 200)).toBe(0);
    expect(barPercent(5, 0)).toBe(0);
    expect(barPercent(Number.NaN, 10)).toBe(0);
  });
});

describe('levelMedallionTooltip (M4.11 round 3)', () => {
  const t = (key: string, params?: Record<string, unknown>) => `${key}:${JSON.stringify(params)}`;

  it('names the level and the XP of the level', () => {
    expect(levelMedallionTooltip(t, 3, { xp: 120.4, xpToNext: 400 })).toBe(
      'ui.hud_level.tooltip:{"level":3,"xp":120,"next":400}',
    );
  });

  it('says "highest" on the top level and falls back without XP data', () => {
    expect(levelMedallionTooltip(t, 20, { xp: 0, xpToNext: 0 })).toBe(
      'ui.hud_level.tooltip_max:{"level":20}',
    );
    expect(levelMedallionTooltip(t, 2)).toBe('ui.action_bar.level_label:{"level":2}');
    expect(levelMedallionTooltip(t, 2, { xp: -5, xpToNext: 100 })).toContain('"xp":0');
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
    // Sitting on slot 2, attack on slot 1: a bar stored before M4.18.
    entries: [
      { type: 'action', id: 'attack' },
      { type: 'action', id: 'sit' },
      ...Array<null>(8).fill(null),
    ],
    ...patch,
  });

  it('has ten slots by default (M4.9), empty without a skill catalog (M4.18)', () => {
    const { entries } = initialActionBarState('melee');
    const slots = actionBarModel(state({ entries }));
    expect(ACTION_BAR_SLOTS).toBe(10);
    expect(slots).toHaveLength(10);
    expect(slots.map((s) => s.kind)).toEqual(Array<string>(10).fill('empty'));
    expect(slots.map((s) => s.index)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (const slot of slots) {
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
      { key: 'ui.action_bar.attack_no_target' },
      { key: 'ui.action_bar.attack_hint', params: { key: 'F' } },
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
      { key: 'ui.action_bar.attack_not_attackable' },
      { key: 'ui.action_bar.attack_hint', params: { key: 'F' } },
    ]);
    const deadMob = attack({ hasTarget: true, attackable: false, targetDead: true });
    expect(deadMob?.tooltip).toEqual([
      { key: 'ui.action_bar.attack_target_dead' },
      { key: 'ui.action_bar.attack_hint', params: { key: 'F' } },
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
  });
});

it('more views get the state of the bar, at once and after every change, until they are taken away (M6.7)', () => {
  vi.stubGlobal('requestAnimationFrame', undefined);
  installFakeDocument();
  const hud = createCombatHud({ t: (key) => key, attack() {}, respawn() {}, toggleSit() {} });
  const seen: string[] = [];
  const remove = hud.addView({
    render: ({ hasTarget, attackable, autoAttacking, dead }) =>
      void seen.push([hasTarget, attackable, autoAttacking, dead].map(Number).join('')),
  });
  hud.setTarget({
    name: 'Vlk',
    level: 3,
    hpPct: 100,
    dead: false,
    kind: 'mob',
    con: null,
    aggressive: false,
    targetOf: null,
  });
  hud.setAutoAttacking(true);
  hud.showDeath(null);
  expect(seen).toEqual(['0000', '1100', '1110', '1111']);
  remove();
  hud.hideDeath();
  expect(seen).toHaveLength(4);
  vi.unstubAllGlobals();
});
