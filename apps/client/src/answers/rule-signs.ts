/**
 * P6 (docs/milestones/P6.md §3, docs/modules/client-answers.md „Pravidla ve světě“): what the rules behind the buttons do to others, read out of what the
 * server says anyway: no message names a rule. Of the own answer the client knows which rules it has; of others only that somebody may have one, once the
 * ranks are open. As long as neither is so, everything goes through untouched. Pure, the time is passed in; a picture only, nothing here is a rule of the game.
 */
import type {
  BranchGuide,
  BranchRule,
  BranchRuleKind,
  SkillCatalog,
} from '@ronnage/content-schema';
import type { CombatEventMessage, EffectView } from '@ronnage/protocol';
import { deeperRanksOf, openRanksOf } from '@ronnage/shared';
import type { GroundMark } from '../fights/ground-marks';
import { skillOf } from '../skills/catalog';

export interface Spot {
  readonly x: number;
  readonly z: number;
}

/** A blow, and what a rule had to do with it. */
export interface SignedBlow extends CombatEventMessage {
  /** `fallen_passes`: the wound came from somebody who fell there. */
  readonly passedFrom?: Spot;
  /** `broken_staggers`: it broke a light of this skill. */
  readonly breaks?: string;
  /** `stays_lit`: whom it healed goes on being lit for so long (ms). */
  readonly litMs?: number;
}

/** An effect, and what a rule had to do with it. */
export interface SignedEffect extends EffectView {
  /** `stays_lit`: the light goes along, it is no new effect with every strike. */
  readonly lit?: true;
  /** A stagger the skill itself cannot make: drawn as any other one, not as the skill. */
  readonly dazed?: true;
}

export interface RuleSignsWorld {
  readonly catalog: SkillCatalog | null;
  readonly guide: BranchGuide | null;
  readonly selfId: () => number | null;
  /** The rule of the own button with this form, null = none. */
  readonly ownRule: (form: string) => BranchRule | null;
  readonly placeOf: (id: number) => Spot | null;
  /** A creature that can stagger. */
  readonly isOrdinary: (id: number) => boolean;
  readonly marks: (nowMs: number) => readonly GroundMark[];
  /** The skill of the shield round the own character as it was before the blow, null = none. */
  readonly ownShield: () => string | null;
  /** How long ago the own button with this form was used (ms), null = not lately. */
  readonly usedAgoMs: (form: string, nowMs: number) => number | null;
}

/** The first tick of a passed wound comes one interval after the fall, give or take this (ms): a tick of the server and the network. */
const TICK_SLACK_MS = 220;
/** The own figure and the state are not quite where the server had them (m). */
const PLACE_SLACK_M = 2.5;
/** Fallen ones that are remembered. */
const MAX_FALLEN = 12;

/** So long after the button somebody can still come sliding (ms), and so fast at least (m/s): nobody runs like that. */
const PULL_MS = 700;
const SLIDES_MPS = 9;

/** Where the dust of a pulled one begins, and to where it goes. */
export interface PulledFrom extends Spot {
  readonly form: string;
  readonly heading: number;
}

interface Rule {
  readonly form: string;
  readonly rule: BranchRule;
}

const metres = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z);

export class RuleSigns {
  /** Every rule of the content, one for each kind and button. */
  private readonly rules: readonly Rule[];
  /** Others can have learned one. */
  private readonly othersMay: ReadonlySet<BranchRule>;
  /** Until when somebody bleeds, by body and skill: by its ticks, and by the list of effects of the target. */
  private readonly ticks = new Map<string, number>();
  private readonly told = new Map<string, number>();
  private fallen: { readonly id: number; readonly at: Spot; readonly atMs: number }[] = [];
  /** The own character is lit until then: so long the own light strikes. */
  private litUntilMs = 0;
  /** Whom the own light healed, and when. */
  private readonly touched = new Map<number, number>();
  /** The own button that pulls was used just now: where everybody stood when he was first heard of since. */
  private pull: {
    readonly form: string;
    readonly untilMs: number;
    readonly from: Map<number, Spot & { readonly atMs: number }>;
  } | null = null;

  constructor(private readonly world: RuleSignsWorld) {
    const { guide } = world;
    const all = Object.keys(guide?.classes ?? {}).flatMap((classId) =>
      (['stay', 'go'] as const).flatMap((answer) =>
        deeperRanksOf(guide, classId, { answer, rank: 0 }),
      ),
    );
    this.rules = all;
    this.othersMay = new Set(
      all.filter(({ rank }) => rank <= openRanksOf(guide)).map(({ rule }) => rule),
    );
  }

  /** The rule `kind` behind the button `form`, if `src` has it (or may have it). */
  private ruleOf<K extends BranchRuleKind>(
    kind: K,
    form: string | undefined,
    src: number | null,
  ): Extract<BranchRule, { kind: K }> | null {
    if (form === undefined) return null;
    const isKind = (rule: BranchRule | null): rule is Extract<BranchRule, { kind: K }> =>
      rule?.kind === kind;
    if (src !== null && src === this.world.selfId()) {
      const own = this.world.ownRule(form);
      return isKind(own) ? own : null;
    }
    for (const { form: of, rule } of this.rules)
      if (of === form && isKind(rule) && this.othersMay.has(rule)) return rule;
    return null;
  }

  /** Somebody around has a rule, or may have one. */
  private get awake(): boolean {
    return (
      this.othersMay.size > 0 || this.rules.some(({ form }) => this.world.ownRule(form) !== null)
    );
  }

  /** `combat_events`; the same list when there is nothing to say. */
  blows(events: readonly CombatEventMessage[], nowMs: number): readonly SignedBlow[] {
    if (!this.awake) return events;
    // Whoever falls in the same message was there before the ticks of it.
    const signed = events.map((event) => this.blow(event, nowMs));
    return signed.some((one, i) => one !== events[i]) ? signed : events;
  }

  private blow(event: CombatEventMessage, nowMs: number): SignedBlow {
    const passedFrom = this.passedFrom(event, nowMs);
    this.fell(event, nowMs);
    const litMs = this.litMs(event, nowMs);
    const breaks = this.breaks(event, nowMs);
    if (!passedFrom && litMs === 0 && breaks === null) return event;
    return {
      ...event,
      ...(passedFrom ? { passedFrom } : {}),
      ...(litMs > 0 ? { litMs } : {}),
      ...(breaks === null ? {} : { breaks }),
    };
  }

  /** The place of the one the wound of this tick came from: it is the first one, and it comes when one from there has to. */
  private passedFrom(event: CombatEventMessage, nowMs: number): Spot | null {
    const { dst, heal, periodic, skill, src } = event;
    if (periodic !== true || heal === true || skill === undefined) return null;
    const rule = this.ruleOf('fallen_passes', skill, src);
    const wound = skillOf(this.world.catalog, skill)?.effects.find(({ kind }) => kind === 'dot');
    if (!rule || wound?.kind !== 'dot') return null;
    const everyMs = wound.intervalS * 1000;
    const key = `${dst} ${skill}`;
    const isFirst = (this.ticks.get(key) ?? 0) < nowMs;
    this.ticks.set(key, nowMs + everyMs + 2 * TICK_SLACK_MS);
    const at = isFirst ? this.world.placeOf(dst) : null;
    if (!at) return null;
    const from = this.fallen.filter(
      (one) =>
        one.id !== dst &&
        Math.abs(nowMs - one.atMs - everyMs) <= TICK_SLACK_MS &&
        metres(one.at, at) <= rule.within_m + PLACE_SLACK_M,
    );
    return from.sort((a, b) => metres(a.at, at) - metres(b.at, at))[0]?.at ?? null;
  }

  /** Somebody fell who bled of such a wound. */
  private fell({ dst, killed }: CombatEventMessage, nowMs: number): void {
    if (!killed) return;
    const bled = [...this.ticks, ...this.told].some(
      ([key, untilMs]) => untilMs >= nowMs && key.startsWith(`${dst} `),
    );
    const at = bled ? this.world.placeOf(dst) : null;
    if (at)
      this.fallen = [...this.fallen, { id: dst, at: { x: at.x, z: at.z }, atMs: nowMs }].slice(
        -MAX_FALLEN,
      );
    for (const all of [this.ticks, this.told])
      for (const [key, untilMs] of all)
        if (untilMs < nowMs || key.startsWith(`${dst} `)) all.delete(key);
  }

  /** How long whom this strike of a light healed is lit from now on (ms), 0 = no rule, or the light itself shines on him. */
  private litMs({ dst, heal, skill, src }: CombatEventMessage, nowMs: number): number {
    if (heal !== true || skill === undefined) return 0;
    const { catalog, marks, placeOf, selfId } = this.world;
    const ground = skillOf(catalog, skill)?.ground;
    if (!ground?.friends || ground.every_s === undefined) return 0;
    if (src === selfId()) this.touched.set(dst, nowMs);
    const rule = this.ruleOf('stays_lit', skill, src);
    if (!rule) return 0;
    const everyMs = ground.every_s * 1000;
    if (src === selfId()) {
      // The caster is the first whom it reaches, so his own effect says when the last strike was.
      const leftMs = this.litUntilMs - nowMs;
      return leftMs > TICK_SLACK_MS ? Math.min(everyMs + TICK_SLACK_MS, leftMs) : 0;
    }
    const light = marks(nowMs).find((mark) => mark.source === src && mark.skillId === skill);
    // The last strike: it goes out.
    if (light?.pulse) {
      const { left, nextAtMs } = light.pulse;
      if (nowMs > nextAtMs + (left - 1) * everyMs - everyMs / 2) return 0;
    }
    const at = placeOf(dst);
    // Of somebody else nobody says whether he has the rule: only who is healed far from the light is lit for certain.
    const isOutside =
      light?.shape.kind === 'circle' &&
      at !== null &&
      metres(light, at) > light.shape.r + PLACE_SLACK_M;
    return isOutside ? everyMs + TICK_SLACK_MS : 0;
  }

  /** The skill whose light this blow broke, null = none: something got through a shield, and the shield was such a light. */
  private breaks(event: CombatEventMessage, nowMs: number): string | null {
    const { absorbed = 0, dmg, dst, hazard, heal, miss, periodic, src } = event;
    if (absorbed <= 0 || dmg <= 0 || miss || heal === true || periodic === true) return null;
    if (hazard !== undefined || !this.world.isOrdinary(src)) return null;
    const { catalog, ownShield, selfId, usedAgoMs } = this.world;
    const isOwn = dst === selfId();
    for (const { form, rule } of this.rules) {
      if (rule.kind !== 'broken_staggers') continue;
      const mine = this.ruleOf('broken_staggers', form, selfId()) !== null;
      if (!mine && !this.othersMay.has(rule)) continue;
      const lights = this.lightsBeside(form);
      if (isOwn) {
        const shield = ownShield();
        if (shield !== null && lights.includes(shield)) return form;
        continue;
      }
      // Round a friend: nobody says whose shield it was. The own light has just touched him, or was lent to somebody.
      if (!mine) continue;
      const shone = nowMs - (this.touched.get(dst) ?? Number.NEGATIVE_INFINITY);
      for (const light of lights) {
        const entry = skillOf(catalog, light);
        const shield = entry?.effects.find(({ kind }) => kind === 'shield');
        if (shield?.kind !== 'shield') continue;
        const lastsMs = shield.durationS * 1000;
        // The button without a mark gave it to one, maybe to the own character.
        const used = ownShield() === light ? null : usedAgoMs(light, nowMs);
        if (entry?.ground ? shone <= lastsMs : used !== null && used <= lastsMs) return form;
      }
    }
    return null;
  }

  /** The skills of the same branch that give a shield to others. */
  private lightsBeside(form: string): string[] {
    const { catalog, guide } = this.world;
    const branch = Object.values(guide?.classes ?? {})
      .flatMap(({ stay, go }) => [stay, go])
      .find(({ ranks }) => ranks.some((rank) => rank.form === form));
    return (branch?.ranks ?? [])
      .map((rank) => rank.form)
      .filter((one) =>
        skillOf(catalog, one)?.effects.some(
          (effect) => effect.kind === 'shield' && effect.holdsStaggerS === undefined,
        ),
      );
  }

  /** `effects` of the own character or the target; the same list when there is nothing to say. */
  effects(entity: number, list: readonly EffectView[], nowMs: number): readonly SignedEffect[] {
    if (!this.awake) return list;
    const isOwn = entity === this.world.selfId();
    if (isOwn) {
      this.pulls(list, nowMs);
      this.litUntilMs = 0;
    }
    for (const { kind, remainingMs, skillId } of list)
      if (kind === 'dot') this.told.set(`${entity} ${skillId}`, nowMs + remainingMs);
    const signed = list.map((effect): SignedEffect => {
      const entry = skillOf(this.world.catalog, effect.skillId);
      // Without the rule a light puts nothing on anybody but its shield, and that one is told on a way of its own.
      if (effect.kind === 'buff' && entry?.ground?.friends) {
        if (isOwn) this.litUntilMs = nowMs + effect.remainingMs;
        return { ...effect, lit: true };
      }
      const canDaze = entry?.effects.some(
        (one) =>
          one.kind === 'interrupt' || (one.kind === 'shield' && one.holdsStaggerS !== undefined),
      );
      return effect.stagger === true && entry && !canDaze ? { ...effect, dazed: true } : effect;
    });
    return signed.some((one, i) => one !== list[i]) ? signed : list;
  }

  /** `turned_pulled`: the effects of the own character say that the button was used. */
  private pulls(list: readonly EffectView[], nowMs: number): void {
    for (const { kind, remainingMs, skillId, totalMs } of list) {
      const isNew = kind === 'buff' && totalMs - remainingMs < PULL_MS;
      const rule = isNew && this.ruleOf('turned_pulled', skillId, this.world.selfId());
      if (rule && !this.pull)
        this.pull = { form: skillId, untilMs: nowMs + PULL_MS, from: new Map() };
    }
  }

  /**
   * A creature is somewhere else now. While the own button pulls: where it stood, once it comes sliding to the own character, faster than it could run;
   * else null.
   */
  slid(id: number, to: Spot, nowMs: number): PulledFrom | null {
    const { pull } = this;
    if (!pull) return null;
    if (nowMs > pull.untilMs) {
      this.pull = null;
      return null;
    }
    const from = pull.from.get(id);
    if (!from) {
      pull.from.set(id, { ...{ x: to.x, z: to.z }, atMs: nowMs });
      return null;
    }
    const selfId = this.world.selfId();
    const own = selfId === null ? null : this.world.placeOf(selfId);
    const seconds = (nowMs - from.atMs) / 1000;
    if (!own || seconds < 0.05) return null;
    if (metres(from, own) - metres(to, own) < SLIDES_MPS * seconds) return null;
    // Once for everybody.
    pull.from.set(id, { ...from, atMs: Number.POSITIVE_INFINITY });
    const heading = Math.atan2(own.x - from.x, own.z - from.z);
    return { form: pull.form, x: from.x, z: from.z, heading };
  }

  /** Another room. */
  clear(): void {
    this.ticks.clear();
    this.told.clear();
    this.fallen = [];
    this.touched.clear();
    this.litUntilMs = 0;
    this.pull = null;
  }
}
