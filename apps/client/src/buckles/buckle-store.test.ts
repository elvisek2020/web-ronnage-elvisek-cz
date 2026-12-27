import type { BuckleRejectedMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { toBuckleRejected, toBuckles } from '../net/buckle-messages';
import { BuckleStore } from './buckle-store';

describe('the own buckles (V3)', () => {
  it('knows nothing until the server says something, and again after `self`', () => {
    const store = new BuckleStore();
    let changes = 0;
    store.onChange(() => (changes += 1));
    store.clear();
    expect([store.steps(), changes]).toEqual([null, 0]);
    store.tell({ steps: {} });
    expect(store.steps()).toEqual({});
    store.tell({ steps: { head: 2 } });
    expect([store.steps(), changes]).toEqual([{ head: 2 }, 2]);
    store.clear();
    expect([store.steps(), changes]).toEqual([null, 3]);
  });

  it('hands a refusal to whoever asked, and knows whether he says it', () => {
    const store = new BuckleStore();
    const heard: BuckleRejectedMessage[] = [];
    const refusal = toBuckleRejected({ slot: 'head', reason: 'not_next' })!;
    expect(store.reject(refusal)).toBe(false);
    let asked = true;
    store.takeRefusals((message) => asked && heard.push(message) > 0);
    expect(store.reject(refusal)).toBe(true);
    asked = false;
    expect(store.reject(refusal)).toBe(false);
    expect(heard).toEqual([
      { slot: 'head', reason: 'not_next', i18nKey: 'error.buckles.not_next' },
    ]);
  });
});

describe('messages of the buckles', () => {
  it('steps are whole or nothing', () => {
    expect(toBuckles({ steps: { feet: 3 } })).toEqual({ steps: { feet: 3 } });
    for (const bad of [null, 7, {}, { steps: { tail: 1 } }, { steps: { feet: 'x' } }])
      expect(toBuckles(bad)).toBeNull();
  });

  it('a refusal always has words that can be read', () => {
    const read = (value: unknown) => toBuckleRejected(value);
    expect(
      read({ slot: 'feet', reason: 'not_enough_gold', i18nKey: 'x', params: { missing: 40 } }),
    ).toEqual({
      ...{ slot: 'feet', reason: 'not_enough_gold', i18nKey: 'error.buckles.not_enough_gold' },
      params: { missing: 40 },
    });
    // A number is missing in the words, a reason or a place nobody knows.
    for (const odd of [
      { slot: 'tail', reason: 'not_enough_grains' },
      { reason: 'level_too_low', params: { level: 'twenty' } },
      { slot: 7, reason: 'constructor' },
    ])
      expect(read(odd)).toEqual({ slot: null, reason: 'failed', i18nKey: 'error.buckles.failed' });
    expect(read('no')).toBeNull();
  });
});
