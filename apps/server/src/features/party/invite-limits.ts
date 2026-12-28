/** D1 (docs/milestones/D1.md §4.6): how often an account may invite (`balance.party.invite`). By account, so a new connection or another character starts nothing anew. */
import type { PartyRules } from '@ronnage/content-schema';

interface Invites {
  /** When a card went out, oldest first. */
  sentMs: number[];
  /** „Teď ne“ in a row. */
  refusals: number;
  silentUntilMs: number;
}

/** Cards of one account to one person that ran out in a row. */
interface Ignored {
  count: number;
  lastMs: number;
}

export class InviteLimits {
  private readonly accounts = new Map<string, Invites>();
  /** By account and character. Two accounts by turns would else keep somebody from ever being asked by a friend. */
  private readonly ignored = new Map<string, Ignored>();

  constructor(private readonly rules: PartyRules['invite']) {}

  /** Whole seconds until the account may invite again, 0 = now. */
  waitS(accountId: string, isGuest: boolean, nowMs: number): number {
    const { guest_per_window, per_window, window_s } = this.rules;
    const invites = this.accounts.get(accountId);
    if (!invites) return 0;
    const sent = invites.sentMs.filter((atMs) => atMs > nowMs - window_s * 1000);
    const last = sent.at(-(isGuest ? guest_per_window : per_window));
    const freeMs = last === undefined ? 0 : last + window_s * 1000;
    return Math.max(0, Math.ceil((Math.max(freeMs, invites.silentUntilMs) - nowMs) / 1000));
  }

  /** Whole seconds until the account may ask this person again: so many cards in a row he did not answer. */
  waitForS(accountId: string, characterId: string, nowMs: number): number {
    const ignored = this.ignored.get(pairOf(accountId, characterId));
    if (!ignored || ignored.count < this.rules.unanswered) return 0;
    return Math.max(0, Math.ceil((ignored.lastMs + this.rules.silence_s * 1000 - nowMs) / 1000));
  }

  /** A card ran out, also one that nobody saw. */
  unanswered(accountId: string, characterId: string, nowMs: number): void {
    const key = pairOf(accountId, characterId);
    const isOver = this.waitForS(accountId, characterId, nowMs) === 0;
    const before = this.ignored.get(key);
    const count = before && !(isOver && before.count >= this.rules.unanswered) ? before.count : 0;
    this.ignored.set(key, { count: count + 1, lastMs: nowMs });
  }

  /** He answered, whatever it was, or asked himself: nobody ignores anybody. */
  heard(accountId: string, characterId: string): void {
    this.ignored.delete(pairOf(accountId, characterId));
  }

  /** A card went out, also one that nobody sees. */
  sent(accountId: string, nowMs: number): void {
    this.prune(nowMs);
    const invites = this.accounts.get(accountId) ?? { sentMs: [], refusals: 0, silentUntilMs: 0 };
    invites.sentMs.push(nowMs);
    this.accounts.set(accountId, invites);
  }

  /** A yes forgets every no before it; one that ran out is neither. */
  answered(accountId: string, yes: boolean, nowMs: number): void {
    const invites = this.accounts.get(accountId);
    if (!invites) return;
    invites.refusals = yes ? 0 : invites.refusals + 1;
    if (invites.refusals < this.rules.refusals) return;
    invites.refusals = 0;
    invites.silentUntilMs = nowMs + this.rules.silence_s * 1000;
  }

  /** Accounts and pairs that are remembered (tests). */
  get size(): number {
    return this.accounts.size + this.ignored.size;
  }

  private prune(nowMs: number): void {
    const { answer_s, window_s } = this.rules;
    // The last card may still be answered when the window is over.
    const beforeMs = nowMs - Math.max(window_s, answer_s) * 1000;
    for (const [accountId, invites] of this.accounts) {
      invites.sentMs = invites.sentMs.filter((atMs) => atMs > beforeMs);
      if (invites.sentMs.length === 0 && invites.silentUntilMs <= nowMs)
        this.accounts.delete(accountId);
    }
    for (const [key, { lastMs }] of this.ignored)
      if (lastMs <= nowMs - this.rules.silence_s * 1000) this.ignored.delete(key);
  }
}

const pairOf = (accountId: string, characterId: string): string => `${accountId} ${characterId}`;
