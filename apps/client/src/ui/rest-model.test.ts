import { describe, expect, it } from 'vitest';
import {
  SIT_PRESS_GAP_MS,
  SitPressGate,
  restButtonModel,
  restIndicatorModel,
  sitChangeNotice,
  sitRequest,
} from './rest-model';

const standing = { sitting: false, regenFactor: 3 };
const seated = { sitting: true, regenFactor: 3, reason: 'command' as const };

describe('restButtonModel (M4.8)', () => {
  it('offers sitting while standing and standing up while seated', () => {
    expect(restButtonModel(standing, false)).toEqual({
      labelKey: 'ui.rest.sit',
      disabled: false,
      pressed: false,
    });
    expect(restButtonModel(seated, false)).toEqual({
      labelKey: 'ui.rest.stand',
      disabled: false,
      pressed: true,
    });
  });

  it('is disabled while dead and before the first sit_state', () => {
    expect(restButtonModel(seated, true)).toEqual({
      labelKey: 'ui.rest.sit',
      disabled: true,
      pressed: false,
    });
    expect(restButtonModel(null, false).disabled).toBe(true);
  });
});

describe('restIndicatorModel (M4.8)', () => {
  it('shows the factor from the message while seated, never a hard-coded one', () => {
    expect(restIndicatorModel(seated)).toEqual({ key: 'ui.rest.indicator', params: { factor: 3 } });
    expect(restIndicatorModel({ sitting: true, regenFactor: 2.5 })?.params.factor).toBe(2.5);
    expect(restIndicatorModel(standing)).toBeNull();
    expect(restIndicatorModel(null)).toBeNull();
  });
});

describe('sitRequest / sitChangeNotice (M4.8)', () => {
  it('asks for the opposite of the known posture (none known = sit down)', () => {
    expect(sitRequest(null)).toEqual({ sit: true });
    expect(sitRequest(standing)).toEqual({ sit: true });
    expect(sitRequest(seated)).toEqual({ sit: false });
  });

  it('announces only being stood up by an attack', () => {
    expect(sitChangeNotice('attacked', false)).toBe('ui.rest.stood_up_attacked');
    expect(sitChangeNotice('action', false)).toBeNull();
    expect(sitChangeNotice('command', false)).toBeNull();
    expect(sitChangeNotice('died', false)).toBeNull();
    expect(sitChangeNotice(undefined, false)).toBeNull();
    expect(sitChangeNotice('command', true)).toBeNull();
  });
});

describe('SitPressGate (M4.8)', () => {
  it('ignores presses within the gap and accepts the next one after it', () => {
    const gate = new SitPressGate();
    expect(gate.accept(1000)).toBe(true);
    expect(gate.accept(1000 + SIT_PRESS_GAP_MS - 1)).toBe(false);
    expect(gate.accept(1000 + SIT_PRESS_GAP_MS)).toBe(true);
    gate.reset();
    expect(gate.accept(1000 + SIT_PRESS_GAP_MS + 1)).toBe(true);
  });
});
