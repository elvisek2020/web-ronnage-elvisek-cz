/** D2: a refusal always has words that can be shown. */
import { expect, it } from 'vitest';
import { toCompanionRejected } from './companion-messages';

it('takes the words from the table, never from the message', () => {
  expect(toCompanionRejected({ do: 'whistle', reason: 'company', i18nKey: 'x' })).toEqual({
    do: 'whistle',
    reason: 'company',
    i18nKey: 'error.companion.company',
  });
  expect(toCompanionRejected({ do: 'home', reason: 'moon' })).toMatchObject({
    reason: 'unavailable',
  });
  expect(toCompanionRejected({ do: 'dance', reason: 'full' })).toBeNull();
  expect(toCompanionRejected(null)).toBeNull();
});
