import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { MessageParams } from '../i18n/translator';
import { initialActionBarState, type ActionBarState } from './action-bar';
import { basicActionModel, basicActionTooltip } from './basic-actions';

const t = (key: string, params?: MessageParams) =>
  params ? `${key}(${Object.values(params).join('|')})` : key;
const state = (patch: Partial<ActionBarState> = {}): ActionBarState => ({
  ...initialActionBarState('melee'),
  sitState: { sitting: false, regenFactor: 3 },
  hasTarget: true,
  attackable: true,
  ...patch,
});

describe('basic actions (M4.18)', () => {
  it('the attack says why it cannot be used and shines while it runs', () => {
    const attack = (patch: Partial<ActionBarState>) => {
      const { disabled, active, statusKey } = basicActionModel(state(patch), 'attack');
      return [disabled, active, statusKey];
    };
    expect(attack({})).toEqual([false, false, null]);
    expect(attack({ autoAttacking: true })).toEqual([false, true, 'ui.action_bar.attack_active']);
    expect(attack({ hasTarget: false, attackable: false })).toEqual([
      true,
      false,
      'ui.action_bar.attack_no_target',
    ]);
    expect(attack({ attackable: false, targetDead: true })).toEqual([
      true,
      false,
      'ui.action_bar.attack_target_dead',
    ]);
    // Another player.
    expect(attack({ attackable: false })).toEqual([
      true,
      false,
      'ui.action_bar.attack_not_attackable',
    ]);
    expect(attack({ dead: true, autoAttacking: true })).toEqual([
      true,
      false,
      'ui.action_bar.disabled_dead',
    ]);
  });

  it('sitting is a toggle that names what it does next', () => {
    const sit = (patch: Partial<ActionBarState>) => {
      const { labelKey, disabled, pressed } = basicActionModel(state(patch), 'sit');
      return [labelKey, disabled, pressed];
    };
    expect(sit({})).toEqual(['ui.basics.sit', false, false]);
    expect(sit({ sitState: { sitting: true, regenFactor: 3 } })).toEqual([
      'ui.basics.stand',
      false,
      true,
    ]);
    expect(sit({ sitState: { sitting: true, regenFactor: 3 }, dead: true })).toEqual([
      'ui.basics.sit',
      true,
      false,
    ]);
    // Before the first `sit_state` of a room.
    expect(sit({ sitState: null })).toEqual(['ui.basics.sit', true, false]);
  });

  it('the tooltip carries the bound key, none without one, and the status under it', () => {
    const model = { labelKey: 'ui.basics.attack', statusKey: null };
    expect(basicActionTooltip(t, model, 'E')).toBe('ui.hud_menu.tooltip(ui.basics.attack|E)');
    expect(basicActionTooltip(t, model, null)).toBe('ui.basics.attack');
    expect(basicActionTooltip(t, { ...model, statusKey: 'why' }, 'E').split('\n')).toEqual([
      'ui.hud_menu.tooltip(ui.basics.attack|E)',
      'why',
    ]);
  });

  it('is no drag source and no drop target', () => {
    const source = readFileSync(new URL('./basic-actions.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/DragLayer|\.source\(|\.target\(|contextmenu/);
  });
});
