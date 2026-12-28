import { expect, it } from 'vitest';
import { MOVE_NOTICE_MS, noticeMsOf } from './notice-time';

it('a few words stay as long as ever, a sentence until it has been read, nothing for ever', () => {
  expect(noticeMsOf('Tam se dojít nedá.')).toBe(MOVE_NOTICE_MS);
  expect(noticeMsOf('x'.repeat(80))).toBe(4_800);
  expect(noticeMsOf('x'.repeat(155))).toBe(9_300);
  expect(noticeMsOf('x'.repeat(400))).toBe(10_000);
});
