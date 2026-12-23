import { describe, expect, it } from 'vitest';
import {
  GM_COMMAND_NAMES,
  GM_REJECT_REASONS,
  GM_SUCCESS_KEYS,
  GmCommandSchema,
  ROUTE_END_REASONS,
  ROUTE_I18N_KEYS,
  SUPER_STATE_OFF,
} from './index';

/** M4.15 (docs/milestones/M4.15.md §6, §7): additive wire contracts. */
describe('super_mode', () => {
  it('sets any subset of the three switches', () => {
    expect(GmCommandSchema.parse({ cmd: 'super_mode', speed: true })).toEqual({
      cmd: 'super_mode',
      speed: true,
    });
    const all = { cmd: 'super_mode', speed: false, health: true, oneHit: true };
    expect(GmCommandSchema.parse(all)).toEqual(all);
  });

  it('takes no target, number or unknown field', () => {
    for (const extra of [{ target: 'Lipa' }, { speed: 3 }, { factor: 9 }]) {
      expect(GmCommandSchema.safeParse({ cmd: 'super_mode', ...extra }).success).toBe(false);
    }
  });

  it('is listed with its result keys', () => {
    expect(GM_COMMAND_NAMES.at(-1)).toBe('super_mode');
    expect(GM_SUCCESS_KEYS.super_mode).toBe('ui.gm.result.super_changed');
    expect(GM_REJECT_REASONS.super_unavailable.i18nKey).toBe('ui.gm.result.super_unavailable');
    expect(SUPER_STATE_OFF).toEqual({ speed: false, health: false, oneHit: false, speedFactor: 1 });
  });
});

describe('route_ended', () => {
  it('names one text per reason', () => {
    expect(ROUTE_I18N_KEYS).toEqual(['notice.route.combat', 'notice.route.interrupted']);
    expect(Object.keys(ROUTE_END_REASONS)).toEqual(['combat', 'interrupted']);
  });
});
