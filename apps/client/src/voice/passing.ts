/**
 * When a person says something to the character that walks past (docs/modules/client-voice.md „Hlášky lidí“). Pure: time, places and chance are
 * handed in. Rare on purpose: who will speak is decided while the character is still coming, so only the clip that will be heard is
 * fetched, and whatever is in the way then (another voice, a fight, a window) makes the person silent, never late.
 * A line for a moment (`voice/occasions.ts`) takes the place of an ordinary one and uses its turn up, so nobody speaks more often for having one.
 * Only words about an event may take that turn before it comes: the ordinary line then waits as if it had been said when it was due.
 */
import type { VoiceCatalog, VoicePassingRules } from '@ronnage/content-schema';
import type { GroundPoint } from '../npc/contracts';
import { isAboutEvent, occasionRank } from './occasions';

/** Slower than this the character stands (m/s). */
const WALK_MPS = 0.5;
/** Farther at once than this, or not looked at for so long: it came from somewhere else, nobody saw it walk (m, ms). */
const JUMP_M = 20;
const GAP_MS = 2_000;

export interface PassingRemark {
  readonly npcId: string;
  readonly textKey: string;
  /** Clip below `audio/`. */
  readonly clip: string;
}

/** What `step` asks about the world around the character. */
export interface PassingWorld {
  /** The nearest person within so many metres, null = nobody. */
  nearest(x: number, z: number, radiusM: number): string | null;
  positionOf(npcId: string): GroundPoint | null;
  /** The words over the head of this person could be read now. */
  seen(npcId: string): boolean;
  /** This line is true now (`isTrueNow`). */
  holds(textKey: string): boolean;
}

type Line = readonly [textKey: string, clip: string];

/** Also of two that were never said (−∞). */
const compare = (a: number, b: number): number => (a === b ? 0 : a - b);

export interface PassingOptions {
  readonly rules: VoicePassingRules;
  /** Person → text key → clip. */
  readonly people: NonNullable<VoiceCatalog['passing']>['people'];
  /** `NpcSchema.role` of a person, null = unknown. */
  readonly roleOf: (npcId: string) => string | null;
  readonly world: PassingWorld;
  readonly random: () => number;
  /** This one will be said in a moment if nothing comes in the way: fetch its clip. */
  readonly prepare: (remark: PassingRemark) => void;
}

interface Plan {
  readonly remark: PassingRemark;
  /** The ordinary line whose turn this is, the remark itself or the one it stands for; null = this person has none. */
  readonly turn: string | null;
  /** When that turn was due if it is taken in advance (ms), null = it is due. */
  readonly dueMs: number | null;
}

export class Passing {
  /** Where the character was at the last step. */
  private last: { readonly x: number; readonly z: number; readonly atMs: number } | null = null;
  /** Who has had the chance to say something since the character came near; null = he keeps quiet. */
  private readonly met = new Map<string, Plan | null>();
  private busyMs = Number.NEGATIVE_INFINITY;
  private spokenMs = Number.NEGATIVE_INFINITY;
  private readonly personMs = new Map<string, number>();
  private readonly wordsMs = new Map<string, number>();

  constructor(private readonly options: PassingOptions) {}

  /**
   * A few times a second. `at` = the own character, null = it is not there; `busy` = something more important goes on (a talk, a fight, an
   * alarm, a window), and for `calm_s` after it nobody says anything either.
   */
  step(at: GroundPoint | null, busy: boolean, nowMs: number): PassingRemark | null {
    const { rules, world } = this.options;
    const walks = at !== null && this.walks(at, nowMs);
    if (busy || at === null) this.busyMs = nowMs;
    if (at === null) return null;
    this.forgetFar(at);
    const near = world.nearest(at.x, at.z, rules.again_m);
    if (near === null) return null;
    if (!this.met.has(near)) this.met.set(near, this.plan(near, nowMs));
    const plan = this.met.get(near);
    const place = world.positionOf(near);
    if (!plan || !place || Math.hypot(place.x - at.x, place.z - at.z) > this.reachOf(near))
      return null;
    const { remark, turn, dueMs } = plan;
    if (this.quiet(nowMs) || !world.holds(remark.textKey)) {
      // The moment is gone; whoever comes back later may hear something.
      this.met.set(near, null);
      return null;
    }
    if (!walks || !world.seen(near)) return null;
    this.met.set(near, null);
    this.spokenMs = nowMs;
    this.personMs.set(near, nowMs);
    this.wordsMs.set(remark.textKey, nowMs);
    if (turn !== null) this.wordsMs.set(turn, dueMs ?? nowMs);
    return remark;
  }

  /** How near the character comes before this person says anything (m). */
  private reachOf(npcId: string): number {
    const { roleOf, rules } = this.options;
    const { radius_m, radius_of: reaches = {} } = rules;
    return (reaches as Record<string, number>)[roleOf(npcId) ?? ''] ?? radius_m;
  }

  private quiet(nowMs: number): boolean {
    const { calm_s, gap_s } = this.options.rules;
    return nowMs - this.busyMs < calm_s * 1000 || nowMs - this.spokenMs < gap_s * 1000;
  }

  /** What this person will say when the character comes close enough, null = nothing this time. */
  private plan(npcId: string, nowMs: number): Plan | null {
    const { people, prepare, random, roleOf, rules, world } = this.options;
    const lines: Line[] = Object.hasOwn(people, npcId) ? Object.entries(people[npcId] ?? {}) : [];
    const { chance_of: chances = {}, person_s, words_s } = rules;
    if (nowMs - this.saidMs(this.personMs, npcId) < person_s * 1000) return null;
    const isFresh = ([textKey]: Line) =>
      nowMs - this.saidMs(this.wordsMs, textKey) >= words_s * 1000;
    const holds = ([textKey]: Line) => world.holds(textKey);
    const ordinary = lines.filter(([textKey]) => occasionRank(textKey) === null);
    // The one not heard for longest first, so nobody says the same twice in a row while there is another.
    ordinary.sort(([a], [b]) =>
      compare(this.saidMs(this.wordsMs, a), this.saidMs(this.wordsMs, b)),
    );
    const turns = ordinary.filter(isFresh);
    // Whoever has said all he has keeps quiet, whatever goes on: an evening makes nobody talkative. An event does not wait half an hour, so
    // words about it take the next turn in advance, never a second one.
    const next = turns.length === 0 ? ordinary[0]?.[0] : undefined;
    const nextSaidMs = next === undefined ? null : this.saidMs(this.wordsMs, next);
    if (nextSaidMs !== null && nextSaidMs > nowMs) return null;
    const [special] = lines
      .filter(
        (line) =>
          (nextSaidMs === null ? occasionRank(line[0]) !== null : isAboutEvent(line[0])) &&
          isFresh(line) &&
          holds(line),
      )
      .sort(([a], [b]) => compare(occasionRank(a) ?? 0, occasionRank(b) ?? 0));
    const usual = turns.find(holds);
    const line = special ?? usual;
    if (!line) return null;
    const chance = (chances as Record<string, number>)[roleOf(npcId) ?? ''] ?? rules.chance;
    if (random() >= chance) return null;
    const [textKey, clip] = line;
    const remark = { npcId, textKey, clip };
    if (!this.quiet(nowMs)) prepare(remark);
    return {
      remark,
      turn: next ?? (usual ?? turns[0])?.[0] ?? null,
      dueMs: nextSaidMs === null ? null : nextSaidMs + words_s * 1000,
    };
  }

  private saidMs(when: ReadonlyMap<string, number>, key: string): number {
    return when.get(key) ?? Number.NEGATIVE_INFINITY;
  }

  private forgetFar(at: GroundPoint): void {
    for (const npcId of this.met.keys()) {
      const place = this.options.world.positionOf(npcId);
      if (!place || Math.hypot(place.x - at.x, place.z - at.z) > this.options.rules.again_m)
        this.met.delete(npcId);
    }
  }

  /** The character is on its feet, not only somewhere else than before. */
  private walks({ x, z }: GroundPoint, nowMs: number): boolean {
    const { last } = this;
    this.last = { x, z, atMs: nowMs };
    const metres = last ? Math.hypot(x - last.x, z - last.z) : Infinity;
    const ms = last ? nowMs - last.atMs : Infinity;
    return metres <= JUMP_M && ms > 0 && ms <= GAP_MS && (metres * 1000) / ms >= WALK_MPS;
  }
}
