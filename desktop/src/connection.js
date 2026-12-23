/**
 * When the game is opened, when an own page is shown instead and when the next try comes. Pure:
 * the window, the network and the clock are injected (`test/connection.test.js`).
 *
 * Every try first asks quietly whether the game answers (`check`) and navigates only then, so the
 * window never shows an error page of Chromium or of a proxy.
 */

/** @typedef {'offline' | 'dns' | 'maintenance' | 'server' | 'certificate' | 'crash' | 'crash_loop'} Reason */
/** @typedef {{ reason: Reason, code: string }} Failure */

export const RETRY_DELAYS_MS = [2_000, 3_000, 5_000, 8_000, 13_000, 20_000, 30_000];
export const CRASH_RETRY_MS = 3_000;
/** This many crashes within the window end the automatic return. */
export const CRASH_LOOP_COUNT = 3;
export const CRASH_LOOP_WINDOW_MS = 120_000;

/**
 * The page arrived but its program did not start: a stalled network or a file replaced by a new
 * version of the game. Enough for about 1 MB on a very slow line.
 */
export const START_LIMIT_MS = 45_000;

/** @param {number} attempt 0 = after the first failure @param {number} random [0, 1) */
export function retryDelayMs(attempt, random) {
  const base = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)] ?? 30_000;
  // ±20 %: players do not all return in the same second after an outage.
  return Math.round(base * (0.8 + 0.4 * random));
}

/** @param {number} status HTTP status of the game's page @returns {Failure | null} null = fine */
export function httpFailure(status) {
  if (status >= 200 && status < 400) return null;
  const maintenance = status === 502 || status === 503 || status === 504;
  return { reason: maintenance ? 'maintenance' : 'server', code: `HTTP ${status}` };
}

/**
 * @param {string} text Chromium's error (`net::ERR_NAME_NOT_RESOLVED`, also inside a message)
 * @param {boolean} online what the system says about the network
 * @returns {Failure}
 */
export function networkFailure(text, online) {
  const code = /ERR_[A-Z0-9_]+/.exec(text)?.[0] ?? 'ERR_FAILED';
  if (/^ERR_(CERT|SSL|BAD_SSL)/.test(code)) return { reason: 'certificate', code };
  if (!online || code === 'ERR_INTERNET_DISCONNECTED') return { reason: 'offline', code };
  if (/^ERR_(NAME_|DNS_)/.test(code)) return { reason: 'dns', code };
  return { reason: 'server', code };
}

/**
 * Whether a failed load is the shell's own doing: -3 (aborted) = replaced by the next navigation,
 * -20 (blocked by client) = the HTTP status was refused, and that was reported already. The number,
 * not the text: Electron gives the text of an aborted load as an empty string.
 * @param {number} code Chromium's `net_error`
 */
export function isExpectedAbort(code) {
  return code === -3 || code === -20;
}

/**
 * @typedef {object} ConnectionOptions
 * @property {() => Promise<Failure | null>} check null = the game answers
 * @property {() => void} openGame navigate the window to the game
 * @property {(failure: Failure) => void} showFailure show the own page, or say on it that the try
 *   the player asked for failed too
 * @property {(callback: () => void, delayMs: number) => () => void} schedule returns a cancel function
 * @property {() => number} now
 * @property {() => number} random
 */

export class GameConnection {
  /** @type {'idle' | 'checking' | 'opening' | 'open' | 'failed'} */
  state = 'idle';
  /** @type {Failure | null} */
  failure = null;
  #attempt = 0;
  /** Bumped by every new try, so a late answer of an older one is ignored. */
  #generation = 0;
  /** @type {(() => void) | null} */
  #cancel = null;
  /** @type {number[]} */
  #crashes = [];
  /** The player asked for the running try and waits for its result. */
  #asked = false;
  #options;

  /** @param {ConnectionOptions} options */
  constructor(options) {
    this.#options = options;
  }

  /**
   * Start, the "try again" button, a returned network, the reload command: try now.
   * @param {{ asked?: boolean }} [options] `asked` = by the button, so a failure is always shown
   */
  async tryNow({ asked = false } = {}) {
    const generation = ++this.#generation;
    this.#asked = asked;
    this.#clearTimer();
    this.state = 'checking';
    const failure = await this.#options.check();
    if (generation !== this.#generation) return;
    if (failure) {
      this.#fail(failure);
      return;
    }
    this.state = 'opening';
    this.#options.openGame();
  }

  /** The page of the game was received (also reloaded by itself); its program must start in time. */
  opened() {
    if (this.state !== 'opening' && this.state !== 'open') return;
    this.#clearTimer();
    this.state = 'open';
    this.failure = null;
    this.#cancel = this.#options.schedule(() => {
      this.#cancel = null;
      this.openFailed({ reason: 'server', code: 'ERR_GAME_NOT_STARTED' });
    }, START_LIMIT_MS);
  }

  /** The program of the game runs. */
  started() {
    if (this.state !== 'open') return;
    this.#clearTimer();
    this.#attempt = 0;
  }

  /** The navigation to the game failed (after a successful check or during a reload). */
  openFailed(/** @type {Failure} */ failure) {
    if (this.state === 'opening' || this.state === 'open') this.#fail(failure);
  }

  /** The renderer process died. */
  crashed(/** @type {string} */ code) {
    const now = this.#options.now();
    this.#crashes = this.#crashes.filter((at) => now - at < CRASH_LOOP_WINDOW_MS);
    this.#crashes.push(now);
    const loop = this.#crashes.length >= CRASH_LOOP_COUNT;
    this.#show({ reason: loop ? 'crash_loop' : 'crash', code });
    if (loop) this.#crashes = [];
    else this.#later(CRASH_RETRY_MS);
  }

  dispose() {
    this.#generation += 1;
    this.#clearTimer();
  }

  #fail(/** @type {Failure} */ failure) {
    this.#show(failure);
    this.#later(retryDelayMs(this.#attempt++, this.#options.random()));
  }

  #show(/** @type {Failure} */ failure) {
    this.#generation += 1;
    this.#clearTimer();
    const same = this.state === 'checking' && this.failure?.reason === failure.reason;
    this.state = 'failed';
    this.failure = failure;
    // The page already says this; repeat it only to somebody who waits for the answer.
    if (!same || this.#asked) this.#options.showFailure(failure);
  }

  #later(/** @type {number} */ delayMs) {
    this.#cancel = this.#options.schedule(() => {
      this.#cancel = null;
      void this.tryNow();
    }, delayMs);
  }

  #clearTimer() {
    this.#cancel?.();
    this.#cancel = null;
  }
}
