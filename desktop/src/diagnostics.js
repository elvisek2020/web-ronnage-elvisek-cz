/** The text of "Kopírovat diagnostiku". No account, character, e-mail, path or address of a player. */

/** The last things that went wrong, newest last. */
export class EventLog {
  /** @type {{ at: Date, text: string }[]} */
  #entries = [];

  constructor(/** @type {number} */ limit = 30) {
    this.limit = limit;
  }

  /** @param {string} text @param {Date} [at] */
  add(text, at = new Date()) {
    this.#entries.push({ at, text });
    if (this.#entries.length > this.limit) this.#entries.shift();
  }

  lines() {
    return this.#entries.map(({ at, text }) => `${at.toISOString()} ${text}`);
  }
}

/**
 * @param {readonly (readonly [string, string | number | null | undefined])[]} facts
 * @param {readonly string[]} events
 */
export function diagnosticText(facts, events) {
  return [
    ...facts.map(([name, value]) => `${name}: ${value ?? '-'}`),
    `Události (${events.length}):`,
    ...events.map((line) => `  ${line}`),
  ].join('\n');
}
