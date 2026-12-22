import { describe, expect, it } from 'vitest';
import {
  SIT_PRESS_GAP_MS,
  SIT_STAND_FIRST_KEY,
  STAND_FIRST_HINT_GAP_MS,
  SitPressGate,
  StandFirstHintGate,
  restButtonModel,
  seatedForMovement,
  sitChangeNotice,
  sitRequest,
  sittingLabelKey,
  standFirstNotice,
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

describe('sittingLabelKey (M4.9)', () => {
  it('labels a seated character: own vs. other players', () => {
    expect(sittingLabelKey(true, false, true)).toBe('ui.rest.label_self');
    expect(sittingLabelKey(true, false, false)).toBe('ui.rest.label_other');
  });

  it('shows nothing while standing or dead', () => {
    expect(sittingLabelKey(false, false, true)).toBeNull();
    expect(sittingLabelKey(false, false, false)).toBeNull();
    expect(sittingLabelKey(true, true, true)).toBeNull();
    expect(sittingLabelKey(true, true, false)).toBeNull();
  });
});

describe('standFirstNotice (M4.9)', () => {
  it('names the bound sit key', () => {
    expect(standFirstNotice('V')).toEqual({ key: 'ui.rest.stand_first', params: { key: 'V' } });
  });

  it('falls back to the server text without a bound key', () => {
    expect(standFirstNotice(null)).toEqual({ key: 'error.sit_stand_first' });
    expect(SIT_STAND_FIRST_KEY).toBe('error.sit_stand_first');
  });
});

describe('seatedForMovement (M4.9)', () => {
  it('blocks movement only while seated and no stand-up was sent', () => {
    expect(seatedForMovement(seated, false)).toBe(true);
    expect(seatedForMovement(seated, true)).toBe(false);
    expect(seatedForMovement(standing, false)).toBe(false);
    expect(seatedForMovement(null, false)).toBe(false);
  });
});

describe('StandFirstHintGate (M4.9)', () => {
  it('shows a click or refusal hint at most once per gap', () => {
    const gate = new StandFirstHintGate();
    expect(gate.accept(0)).toBe(true);
    expect(gate.accept(STAND_FIRST_HINT_GAP_MS - 1)).toBe(false);
    expect(gate.accept(STAND_FIRST_HINT_GAP_MS)).toBe(true);
  });

  it('fires once per key burst while seated and re-arms only after a release', () => {
    const gate = new StandFirstHintGate();
    expect(gate.keys(0, false, true)).toBe(false);
    expect(gate.keys(10, true, true)).toBe(true);
    // Held on: no repeat, however long.
    expect(gate.keys(5_000, true, true)).toBe(false);
    expect(gate.keys(5_010, false, true)).toBe(false);
    expect(gate.keys(5_020, true, true)).toBe(true);
  });

  it('ignores keys held on from walking into the sit', () => {
    const gate = new StandFirstHintGate();
    expect(gate.keys(0, true, false)).toBe(false);
    expect(gate.keys(100, true, true)).toBe(false);
    expect(gate.keys(200, false, true)).toBe(false);
    expect(gate.keys(300, true, true)).toBe(true);
  });

  it('shares the gap with clicks and forgets everything on reset', () => {
    const gate = new StandFirstHintGate();
    expect(gate.accept(0)).toBe(true);
    // A key burst within the gap is consumed silently.
    expect(gate.keys(500, true, true)).toBe(false);
    expect(gate.keys(2_000, true, true)).toBe(false);
    gate.reset();
    expect(gate.keys(2_100, true, true)).toBe(true);
  });
});
