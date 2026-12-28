/**
 * D1b (docs/milestones/D1.md §4.6): „with whom was I“ after a restart of the server (`party_again`). Two who named each other are together again; one alone never learns
 * anything. By name, because the other one may not be here yet, and no client knows an id.
 */
interface Wish {
  /** `characterNameKey` of the others. */
  readonly names: Set<string>;
  readonly untilMs: number;
}

export class Wishes {
  private readonly wishes = new Map<string, Wish>();
  /** Pairs of character ids, until when. */
  private readonly parted = new Map<string, number>();

  constructor(private readonly keepMs: number) {}

  /** The last wish of a character counts. */
  add(characterId: string, nameKeys: Iterable<string>, nowMs: number): void {
    for (const [id, { untilMs }] of this.wishes) if (untilMs <= nowMs) this.wishes.delete(id);
    this.wishes.set(characterId, { names: new Set(nameKeys), untilMs: nowMs + this.keepMs });
  }

  /** Whether this character wishes for somebody of that name now. */
  has(characterId: string, nameKey: string, nowMs: number): boolean {
    const wish = this.wishes.get(characterId);
    return wish !== undefined && wish.untilMs > nowMs && wish.names.has(nameKey);
  }

  /** These two went their own ways on purpose: a memory on another device must not bring them together without a card. */
  part(a: string, b: string, nowMs: number, keepMs: number): void {
    for (const [pair, untilMs] of this.parted) if (untilMs <= nowMs) this.parted.delete(pair);
    this.parted.set(pairOf(a, b), nowMs + keepMs);
  }

  /** A card and a yes: whatever was before is over. */
  meet(a: string, b: string): void {
    this.parted.delete(pairOf(a, b));
  }

  haveParted(a: string, b: string, nowMs: number): boolean {
    return (this.parted.get(pairOf(a, b)) ?? 0) > nowMs;
  }

  /** Granted: it works once. */
  grant(characterId: string, nameKey: string): void {
    this.wishes.get(characterId)?.names.delete(nameKey);
  }

  /** Whoever goes his own way now is brought back by nobody. */
  forget(characterId: string): void {
    this.wishes.delete(characterId);
  }
}

const pairOf = (a: string, b: string): string => [a, b].sort().join(' ');
