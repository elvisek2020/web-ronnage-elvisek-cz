import { describe, expect, it } from 'vitest';
import { runPillState } from './world-hud';

describe('runPillState (M4.5)', () => {
  it('walks without the intent, runs with it, and shows the lockout while it lasts', () => {
    expect(runPillState({ run: false, locked: false })).toBe('walking');
    expect(runPillState({ run: false, locked: true })).toBe('walking');
    expect(runPillState({ run: true, locked: false })).toBe('running');
    expect(runPillState({ run: true, locked: true })).toBe('locked');
  });
});
