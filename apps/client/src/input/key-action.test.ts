import { describe, expect, it } from 'vitest';
import { keyAction } from './pointer';

describe('keyAction', () => {
  it('maps the M3 combat keys', () => {
    expect(keyAction('KeyS')).toBe('stop');
    expect(keyAction('KeyF')).toBe('attack');
    expect(keyAction('Tab')).toBe('tab_target');
    expect(keyAction('Escape')).toBe('clear_target');
    expect(keyAction('KeyX')).toBeNull();
  });

  it('maps C to the stats panel (M4)', () => {
    expect(keyAction('KeyC')).toBe('toggle_stats');
  });
});
