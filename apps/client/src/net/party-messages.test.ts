/** D1: a refusal always has words that can be shown. */
import { expect, it } from 'vitest';
import { toPartyRejected } from './party-messages';

it.each([
  ['with its number', { reason: 'cooldown', params: { seconds: 90 } }, 'cooldown', { seconds: 90 }],
  ['without its number', { reason: 'too_many' }, 'unavailable', undefined],
  ['of a newer server', { reason: 'moon' }, 'unavailable', undefined],
  ['a plain one', { reason: 'full' }, 'full', undefined],
])('party_rejected %s', (_, more, reason, params) => {
  const message = toPartyRejected({ request: 'meet', i18nKey: 'x', ...more });
  expect(message).toMatchObject({ request: 'meet', reason });
  expect(message?.i18nKey).toMatch(/^error\.party\./);
  expect(message?.params).toEqual(params);
});

it('an unknown request is no message', () => {
  expect(toPartyRejected({ request: 'dance', reason: 'full' })).toBeNull();
  expect(toPartyRejected(null)).toBeNull();
});
