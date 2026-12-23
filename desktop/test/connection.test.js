import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CRASH_RETRY_MS,
  GameConnection,
  START_LIMIT_MS,
  httpFailure,
  isExpectedAbort,
  networkFailure,
  retryDelayMs,
} from '../src/connection.js';

/** A connection with a hand-driven network and clock. */
function setup() {
  /** @type {any[]} */
  const log = [];
  /** @type {((failure: any) => void)[]} */
  const checks = [];
  /** @type {{ callback: () => void, delayMs: number } | null} */
  let timer = null;
  let now = 0;
  const connection = new GameConnection({
    check: () => new Promise((done) => checks.push(done)),
    openGame: () => log.push('game'),
    showFailure: ({ reason }) => log.push(reason),
    schedule(callback, delayMs) {
      assert.equal(timer, null, 'one timer at a time');
      timer = { callback, delayMs };
      return () => (timer = null);
    },
    now: () => now,
    random: () => 0.5,
  });
  return {
    connection,
    log,
    checks,
    delay: () => timer?.delayMs ?? null,
    advance: (/** @type {number} */ ms) => (now += ms),
    fire() {
      const current = timer;
      timer = null;
      current?.callback();
    },
    async answer(/** @type {any} */ failure) {
      checks.shift()?.(failure);
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}

const DOWN = { reason: 'maintenance', code: 'HTTP 502' };
const OFFLINE = { reason: 'offline', code: 'ERR_INTERNET_DISCONNECTED' };

describe('GameConnection', () => {
  it('opens the game when it answers', async () => {
    const t = setup();
    void t.connection.tryNow();
    assert.deepEqual(t.log, []);
    await t.answer(null);
    assert.deepEqual(t.log, ['game']);
    t.connection.opened();
    assert.equal(t.connection.state, 'open');
    t.connection.started();
    assert.equal(t.delay(), null);
  });

  it('does not wait for ever for a page whose program does not start', async () => {
    const t = setup();
    void t.connection.tryNow();
    const delays = [];
    for (let i = 0; i < 3; i += 1) {
      await t.answer(null);
      t.connection.opened();
      assert.equal(t.delay(), START_LIMIT_MS);
      t.fire();
      assert.equal(t.connection.failure?.code, 'ERR_GAME_NOT_STARTED');
      delays.push(t.delay());
      t.fire();
    }
    assert.deepEqual(t.log, ['game', 'server', 'game', 'server', 'game', 'server']);
    assert.deepEqual(delays, [2000, 3000, 5000]);
    // A running game that loads itself again is watched again, one that runs is left alone.
    await t.answer(null);
    t.connection.opened();
    t.connection.started();
    t.connection.opened();
    assert.equal(t.delay(), START_LIMIT_MS);
    t.connection.started();
    t.connection.started();
    assert.equal(t.delay(), null);
  });

  it('answers the player who asked, even when nothing has changed', async () => {
    const t = setup();
    void t.connection.tryNow();
    await t.answer(DOWN);
    void t.connection.tryNow({ asked: true });
    await t.answer(DOWN);
    assert.deepEqual(t.log, ['maintenance', 'maintenance']);
    t.fire(); // the next automatic try is quiet again
    await t.answer(DOWN);
    assert.deepEqual(t.log, ['maintenance', 'maintenance']);
  });

  it('waits longer and longer, shows the page once and returns by itself', async () => {
    const t = setup();
    void t.connection.tryNow();
    const delays = [];
    for (let i = 0; i < 9; i += 1) {
      await t.answer(DOWN);
      delays.push(t.delay());
      t.fire();
    }
    assert.deepEqual(delays, [2000, 3000, 5000, 8000, 13000, 20000, 30000, 30000, 30000]);
    assert.deepEqual(t.log, ['maintenance']);
    await t.answer(OFFLINE);
    assert.deepEqual(t.log, ['maintenance', 'offline']);
    t.fire();
    await t.answer(null);
    t.connection.opened();
    t.connection.started();
    assert.deepEqual(t.log, ['maintenance', 'offline', 'game']);
    // The next outage starts with a short wait again.
    t.connection.openFailed(DOWN);
    assert.equal(t.delay(), 2000);
  });

  it('the button tries at once and a late older answer changes nothing', async () => {
    const t = setup();
    void t.connection.tryNow();
    void t.connection.tryNow();
    await t.answer(DOWN); // the first try, replaced by the second
    assert.deepEqual(t.log, []);
    await t.answer(null);
    assert.deepEqual(t.log, ['game']);
  });

  it('shows the page again when only the navigation fails', async () => {
    const t = setup();
    void t.connection.tryNow();
    await t.answer(null);
    t.connection.openFailed(DOWN);
    t.fire();
    await t.answer(null);
    t.connection.openFailed(DOWN);
    assert.deepEqual(t.log, ['game', 'maintenance', 'game', 'maintenance']);
  });

  it('ignores a failure of a page that is not the game', () => {
    const t = setup();
    t.connection.openFailed(DOWN);
    assert.deepEqual(t.log, []);
    assert.equal(t.delay(), null);
  });

  it('returns after a crash, but not after three in a row', async () => {
    const t = setup();
    for (let i = 0; i < 2; i += 1) {
      t.connection.crashed('crashed 5');
      assert.equal(t.delay(), CRASH_RETRY_MS);
      t.fire();
      await t.answer(null);
      t.connection.opened();
    }
    t.connection.crashed('crashed 5');
    assert.equal(t.delay(), null);
    assert.deepEqual(t.log, ['crash', 'game', 'crash', 'game', 'crash_loop']);
    // The button still works, and an old crash is forgotten.
    void t.connection.tryNow();
    await t.answer(null);
    t.connection.opened();
    t.connection.crashed('crashed 5');
    t.advance(10 * 60_000);
    t.connection.crashed('crashed 5');
    assert.equal(t.log.at(-1), 'crash');
  });

  it('dispose stops everything', async () => {
    const t = setup();
    void t.connection.tryNow();
    t.connection.dispose();
    await t.answer(null);
    assert.deepEqual(t.log, []);
  });
});

describe('failures', () => {
  it('knows its own aborted loads by the number', () => {
    assert.equal(isExpectedAbort(-3), true);
    assert.equal(isExpectedAbort(-20), true);
    for (const code of [-2, -105, -106, -118]) assert.equal(isExpectedAbort(code), false);
  });

  it('spreads the retries by 20 %', () => {
    assert.equal(retryDelayMs(0, 0), 1600);
    assert.equal(retryDelayMs(0, 0.999999), 2400);
    assert.equal(retryDelayMs(99, 0.5), 30000);
  });

  it('reads HTTP statuses', () => {
    assert.equal(httpFailure(200), null);
    assert.equal(httpFailure(304), null);
    for (const status of [502, 503, 504]) assert.equal(httpFailure(status)?.reason, 'maintenance');
    for (const status of [403, 404, 500, 525]) assert.equal(httpFailure(status)?.reason, 'server');
  });

  it('reads Chromium errors', () => {
    const reason = (/** @type {string} */ text, online = true) =>
      networkFailure(text, online).reason;
    assert.equal(reason('Error: net::ERR_NAME_NOT_RESOLVED'), 'dns');
    assert.equal(reason('ERR_NAME_NOT_RESOLVED', false), 'offline');
    assert.equal(reason('ERR_INTERNET_DISCONNECTED'), 'offline');
    assert.equal(reason('ERR_CONNECTION_REFUSED'), 'server');
    assert.equal(reason('ERR_CERT_DATE_INVALID'), 'certificate');
    assert.equal(reason('ERR_CERT_AUTHORITY_INVALID', false), 'certificate');
    assert.equal(reason('ERR_SSL_PROTOCOL_ERROR'), 'certificate');
    assert.deepEqual(networkFailure('something else', true), {
      reason: 'server',
      code: 'ERR_FAILED',
    });
  });
});
