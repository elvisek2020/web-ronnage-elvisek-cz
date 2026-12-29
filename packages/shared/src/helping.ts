/**
 * K1 (docs/adr/0104-one-helper-at-a-time.md): somebody who goes along gives a little health back. Whoever may ever do that asks here, so there is one wait and one cap for all
 * of them together: two helpers take turns, they never add up. Pure.
 */
import type { CompanionRules } from '@ronnage/content-schema';

export type HelpRules = Pick<NonNullable<CompanionRules['food']>, 'bun' | 'loaf' | 'deed_s'>;
export type HelpKind = 'bun' | 'loaf';

/** The worst of what is at the friend. `watched` = a fight nobody helps in: one's own, an invasion, a step of a chain. */
export type HelpAgainst = 'nobody' | 'ordinary' | 'strong' | 'watched';

/** What was given last: kept by character, also over a new entry into the game. */
export interface HelpGiven {
  /** From then on there is one again (`clock.nowMs`). */
  readonly bunAtMs: number;
  readonly loafAtMs: number;
  /** Who gave it. */
  readonly by: string;
}

export interface HelpAsk {
  readonly nowMs: number;
  /** 0 to 1. */
  readonly health: number;
  /** His last own blow, cast or skill. */
  readonly deedAtMs: number;
  readonly against: HelpAgainst;
  /** The ground burns under him: food is no way to stand in a fire. */
  readonly burns: boolean;
  readonly last: HelpGiven | undefined;
  /** Whoever is near enough, sees him and has a hand free, always in the same order. */
  readonly helpers: readonly string[];
}

export interface Help {
  readonly kind: HelpKind;
  /** Share of the whole health. */
  readonly heals: number;
  readonly by: string;
  /** To be remembered. */
  readonly given: HelpGiven;
}

/** Who helps now and with what; null = nobody. */
export function helpNow(rules: HelpRules, ask: HelpAsk): Help | null {
  const { against, burns, deedAtMs, health, helpers, last, nowMs } = ask;
  const by = helpers.find((one) => one !== last?.by) ?? helpers[0];
  if (by === undefined || burns || against === 'nobody' || against === 'watched') return null;
  if (nowMs - deedAtMs > rules.deed_s * 1000) return null;
  const { bun, loaf } = rules;
  const isStrong = against === 'strong';
  const bunAtMs = nowMs + bun.every_s * 1000;
  if (health < loaf.below_hp && nowMs >= (last?.loafAtMs ?? 0)) {
    const given = { by, bunAtMs, loafAtMs: nowMs + loaf.every_s * 1000 };
    return { kind: 'loaf', heals: isStrong ? loaf.strong_heals : loaf.heals, by, given };
  }
  if (isStrong || health >= bun.below_hp || nowMs < (last?.bunAtMs ?? 0)) return null;
  return {
    kind: 'bun',
    heals: bun.heals,
    by,
    given: { by, bunAtMs, loafAtMs: last?.loafAtMs ?? 0 },
  };
}
