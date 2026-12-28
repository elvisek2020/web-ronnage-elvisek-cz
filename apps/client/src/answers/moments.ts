/**
 * R3 (docs/milestones/R3.md §7.3): when a button of a branch has its moment. Pure, the time is passed in. The client only advises: what a shield
 * took and which runes counted is decided by the server.
 *
 * P6 (docs/milestones/P6.md): of the rules behind the buttons it mirrors two, `one_rune_is_enough` and a blow that lands at once (`OwnRules`).
 */
import type { SkillCatalog, SkillCatalogEntry } from '@ronnage/content-schema';
import type { CombatEventMessage, StatsMessage } from '@ronnage/protocol';
import { shieldAmount, strikesAt } from '@ronnage/shared';
import { crustPlaces, type GroundMark } from '../fights/ground-marks';
import { skillOf } from '../skills/catalog';
import { heaviestBlow, type MarkBlows } from './mark-blows';

/** From this many points on a button that counts runes calls. */
export const POINTS_THAT_CALL = 2;
/** A shield pressed now closes so much later (ms): the way to the server, and its tick. */
const CLOSES_MS = 250;

const isMagicBlow = (entry: SkillCatalogEntry | undefined): boolean =>
  entry?.effects.some((effect) => effect.kind === 'damage' && effect.school === 'magic') === true;

const perRuneOf = (entry: SkillCatalogEntry | undefined) =>
  entry?.effects.flatMap((effect) => (effect.kind === 'damage' && effect.perRune) || [])[0] ?? null;

/** P6: effects of the own character that change what counts, as the server told them last. `performance.now()`, 0 = not there. */
export interface OwnRules {
  /** `one_rune_is_enough`: until then one rune counts as all of them. */
  readonly oneRuneUntilMs: number;
  /** `next_cast_at_once`: until then a cast that begins now lands now. */
  readonly swiftUntilMs: number;
}
export const NO_RULES: OwnRules = { oneRuneUntilMs: 0, swiftUntilMs: 0 };

/**
 * The runes that hit an enemy a moment ago (`damage.per_rune`), counted from `combat_events` by the rule of the server: a blow at somebody else
 * begins anew, a mark on the ground does not, nor do the jumps of a chain behind its first enemy; the skill that counts them uses them up.
 */
export class RuneCount {
  private target: number | null = null;
  private readonly hitAtMs = new Map<string, number>();
  /** The last chain: all its blows come in one message, the enemy it was thrown at first, also when that one was missed. */
  private chain: { readonly skill: string; readonly atMs: number } | null = null;

  constructor(private readonly catalog: SkillCatalog | null) {}

  /** A blow of the own character. */
  hit({ dst, heal, miss, periodic, skill }: CombatEventMessage, nowMs: number): void {
    if (skill === undefined || heal === true || periodic === true) return;
    const entry = skillOf(this.catalog, skill);
    const isJump = this.chain?.skill === skill && this.chain.atMs === nowMs;
    if (entry?.effects.some((effect) => effect.kind === 'damage' && effect.jump))
      this.chain = { skill, atMs: nowMs };
    if (miss) return;
    if (!isMagicBlow(entry)) return;
    if (perRuneOf(entry)) {
      this.clear();
      return;
    }
    if (dst !== this.target) {
      if (entry?.ground || isJump) return;
      this.clear();
      this.target = dst;
    }
    this.hitAtMs.set(skill, nowMs);
  }

  /**
   * Points of the skill `form` against `target`, null = it counts none. The server counts when the blow lands: `landsInMs` from now, without it as if
   * the cast began now. So a rune that would be over by then is dark already. P6: so is the time in which one rune is enough.
   */
  of(
    form: string,
    target: number | null,
    nowMs: number,
    landsInMs?: number,
    { oneRuneUntilMs, swiftUntilMs }: OwnRules = NO_RULES,
  ): number | null {
    const rule = perRuneOf(skillOf(this.catalog, form));
    if (!rule) return null;
    if (target === null || target !== this.target) return 0;
    const castMs = swiftUntilMs > nowMs ? 0 : (skillOf(this.catalog, form)?.castTimeS ?? 0) * 1000;
    const landsAtMs = nowMs + (landsInMs ?? castMs);
    const recent = [...this.hitAtMs.values()].filter(
      (at) => landsAtMs - at <= rule.within_s * 1000,
    );
    if (recent.length > 0 && oneRuneUntilMs > landsAtMs) return rule.max;
    return Math.min(recent.length, rule.max);
  }

  clear(): void {
    this.target = null;
    this.hitAtMs.clear();
  }
}

/** What the own character is made of, as the server said it last (`stats`). */
export type OwnBody = Pick<StatsMessage, 'maxHp' | 'matk' | 'mdef' | 'pdef'>;

/** When a mark strikes next, null = it does not strike by itself (a trap, burning ground), or a shield pressed now would come after the blow. */
function strikesAtMs({ fullAtMs, kind, pulse }: GroundMark, nowMs: number): number | null {
  if (kind === 'warning') return nowMs < fullAtMs ? fullAtMs : null;
  if (kind !== 'pulse' || !pulse) return null;
  const { everyMs, left, nextAtMs } = pulse;
  if (nowMs <= nextAtMs) return nextAtMs;
  const blow = Math.ceil((nowMs - nextAtMs) / everyMs);
  return blow < left ? nextAtMs + blow * everyMs : null;
}

/**
 * Is now the time for a shield that holds whole marks (`shield.holds`)? The character stands in a hostile one, everything that strikes him while
 * the shield lasts goes into it whole, and it would not be over before the blow. Of a mark nobody can say how hard it is: no.
 */
export function holdsNow(
  catalog: SkillCatalog | null,
  blows: MarkBlows | null,
  form: string,
  body: OwnBody | null,
  at: { readonly x: number; readonly z: number } | null,
  marks: readonly GroundMark[],
  nowMs: number,
): boolean {
  const shield = skillOf(catalog, form)?.effects.find((effect) => effect.kind === 'shield');
  if (shield?.kind !== 'shield' || shield.holdsStaggerS === undefined || !body || !at) return false;
  const overAtMs = nowMs + shield.durationS * 1000 - CLOSES_MS;
  const crusts = crustPlaces(marks);
  let left = shieldAmount(body, shield);
  let any = false;
  for (const mark of marks) {
    if (mark.side !== 'mob' || !strikesAt(mark, crusts, at.x, at.z, 0)) continue;
    const strikes = strikesAtMs(mark, nowMs);
    if (strikes === null || strikes > overAtMs) continue;
    const blow = heaviestBlow(skillOf(catalog, mark.skillId), blows, body);
    if (blow === null) return false;
    left -= blow;
    any = true;
  }
  return any && left >= 0;
}
