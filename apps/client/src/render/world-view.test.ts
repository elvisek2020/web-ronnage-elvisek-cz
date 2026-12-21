import { describe, expect, it } from 'vitest';
import { renderDebugEnabled } from './world-view';

describe('renderDebugEnabled', () => {
  it('is on only with ?debug=render (alone or in a list) or in the dev server', () => {
    expect(renderDebugEnabled('?debug=render', false)).toBe(true);
    expect(renderDebugEnabled('?x=1&debug=audio,render', false)).toBe(true);
    expect(renderDebugEnabled('?debug=audio&debug=render', false)).toBe(true);
    expect(renderDebugEnabled('', false)).toBe(false);
    expect(renderDebugEnabled('?debug=renderer', false)).toBe(false);
    expect(renderDebugEnabled('?render=debug', false)).toBe(false);
    expect(renderDebugEnabled('', true)).toBe(true);
  });
});
