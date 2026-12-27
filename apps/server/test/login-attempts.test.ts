/** Security review 2026-12-27, ucty-3 (ADR 0005, addendum): who guesses locks himself out, not the owner of the e-mail. */
import { describe, expect, it } from 'vitest';
import { ipRateLimitKey } from '../src/http/client-ip';
import { createLoginAttempts } from '../src/http/login-attempts';
import { manualClock } from './support-http';

const EMAIL = 'hrac@ronnage.test';

function setup(perEmail = 100) {
  const clock = manualClock();
  const attempts = createLoginAttempts(
    { perEmailAndIp: { max: 5, windowS: 900 }, perEmail: { max: perEmail, windowS: 900 } },
    clock.now,
  );
  const fail = (address: string, times: number, email = EMAIL) =>
    Array.from({ length: times }, () => attempts.hit(email, address).ok);
  return { clock, attempts, fail };
}

describe('login attempts', () => {
  it('are strict for one address and leave the others alone', () => {
    const { clock, fail } = setup();
    expect(fail('a', 6)).toEqual([true, true, true, true, true, false]);
    expect(fail('b', 1)).toEqual([true]);
    expect(fail('a', 1, 'jina@ronnage.test')).toEqual([true]);
    clock.advance(900_000);
    expect(fail('a', 1)).toEqual([true]);
  });

  it('one address uses up no more than its own five of the limit of the e-mail', () => {
    const { fail } = setup(8);
    fail('a', 50);
    expect(fail('b', 4)).toEqual([true, true, true, false]);
    // Refused by the limit of the e-mail: not counted for the address either.
    expect(fail('c', 1)).toEqual([false]);
  });

  it('guessing from many addresses ends at the limit of the e-mail', () => {
    const { attempts } = setup(8);
    const answers = Array.from({ length: 9 }, (_, i) => attempts.hit(EMAIL, `ip${i}`));
    expect(answers.map(({ ok }) => ok)).toEqual([...Array<boolean>(8).fill(true), false]);
    expect(answers[8]).toMatchObject({ retryAfterS: 900 });
  });

  it('one line with all its IPv6 networks is one address', () => {
    const { attempts, fail } = setup();
    const from = (network: number) => ipRateLimitKey(`2001:db8:1:${network.toString(16)}::1`, 48);
    const answers = Array.from({ length: 256 }, (_, network) => attempts.hit(EMAIL, from(network)));
    expect(answers.filter(({ ok }) => ok)).toHaveLength(5);
    expect(fail(ipRateLimitKey('198.51.100.1', 48), 1)).toEqual([true]);
  });

  it('the right password clears the address and the e-mail, a reset every address', () => {
    const { attempts, fail } = setup(8);
    fail('a', 5);
    fail('b', 3);
    attempts.succeeded(EMAIL, 'b');
    expect(fail('b', 1)).toEqual([true]);
    expect(fail('a', 1)).toEqual([false]);
    fail('a', 1, 'jina@ronnage.test');
    attempts.passwordReset(EMAIL);
    expect(fail('a', 5)).toEqual([true, true, true, true, true]);
  });

  it('an attempt without a verdict is taken back in both', () => {
    const { attempts, fail } = setup(5);
    for (let i = 0; i < 20; i++) {
      expect(attempts.hit(EMAIL, 'a').ok).toBe(true);
      attempts.release(EMAIL, 'a');
    }
    expect(fail('a', 6)).toEqual([true, true, true, true, true, false]);
  });
});
