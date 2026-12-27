import { describe, expect, it } from 'vitest';
import { chatMenuEntries } from './context-menu';

describe('chatMenuEntries', () => {
  it('shows block or unblock by the block list', () => {
    expect(chatMenuEntries(false, false)).toEqual(['whisper', 'block', 'report']);
    expect(chatMenuEntries(true, false)).toEqual(['whisper', 'unblock', 'report']);
  });

  it('G1: somebody who cannot write may only block', () => {
    expect(chatMenuEntries(false, false, true, true)).toEqual(['block']);
    expect(chatMenuEntries(true, false, true, true)).toEqual(['unblock']);
  });

  it('adds the GM quick actions for staff; the mute only with its content minutes', () => {
    expect(chatMenuEntries(false, true)).toEqual([
      'whisper',
      'block',
      'report',
      'gm_mute',
      'gm_kick',
      'gm_teleport',
      'gm_summon',
    ]);
    expect(chatMenuEntries(false, true, false)).not.toContain('gm_mute');
  });
});
