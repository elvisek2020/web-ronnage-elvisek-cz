/**
 * When a person says something to the character that walks past (docs/modules/client-voice.md „Hlášky lidí“). Pure: time, places and chance are
 * handed in. Rare on purpose: who will speak is decided while the character is still coming, so only the clip that will be heard is
 * fetched, and whatever is in the way then (another voice, a fight, a window) makes the person silent, never late.
 */
import type { VoiceCatalog, VoicePassingRules } from '@ronnage/content-schema';
import type { GroundPoint } from '../npc/contracts';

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
}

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

export class Passing {
  /** Where the character was at the last step. */
  private last: { readonly x: number; readonly z: number; readonly atMs: number } | null = null;
  /** Who has had the chance to say something since the character came near; null = he keeps quiet. */
  private readonly met = new Map<string, PassingRemark | null>();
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
    const remark = this.met.get(near);
    const place = world.positionOf(near);
    if (!remark || !place || Math.hypot(place.x - at.x, place.z - at.z) > this.reachOf(near))
      return null;
    if (this.quiet(nowMs)) {
      // The moment is gone; whoever comes back later may hear something.
      this.met.set(near, null);
      return null;
    }
    if (!walks || !world.seen(near)) return null;
    this.met.set(near, null);
    this.spokenMs = nowMs;
    this.personMs.set(near, nowMs);
    this.wordsMs.set(remark.textKey, nowMs);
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
  private plan(npcId: string, nowMs: number): PassingRemark | null {
    const { people, prepare, random, roleOf, rules } = this.options;
    const lines = Object.hasOwn(people, npcId) ? Object.entries(people[npcId] ?? {}) : [];
    const { chance_of: chances = {}, person_s, words_s } = rules;
    if (nowMs - (this.personMs.get(npcId) ?? Number.NEGATIVE_INFINITY) < person_s * 1000)
      return null;
    const fresh = lines.filter(
      ([textKey]) =>
        nowMs - (this.wordsMs.get(textKey) ?? Number.NEGATIVE_INFINITY) >= words_s * 1000,
    );
    if (fresh.length === 0) return null;
    const chance = (chances as Record<string, number>)[roleOf(npcId) ?? ''] ?? rules.chance;
    if (random() >= chance) return null;
    // The one not heard for longest, so nobody says the same twice in a row while there is another.
    const saidMs = ([textKey]: [string, string]) =>
      this.wordsMs.get(textKey) ?? Number.NEGATIVE_INFINITY;
    const [textKey, clip] = fresh.reduce((best, line) =>
      saidMs(line) < saidMs(best) ? line : best,
    );
    const remark = { npcId, textKey, clip };
    if (!this.quiet(nowMs)) prepare(remark);
    return remark;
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
