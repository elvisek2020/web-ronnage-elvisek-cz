/**
 * R3 (docs/milestones/R3.md §7.1): how a careful player presses the buttons of an answer, for the scripted fights (duel.ts, guardian.ts,
 * answers-fight.ts). A form lies where the old button lay and is pressed under its id; where it stands in the order of urgency says `before`.
 * P6: whoever has a rule presses for it (`withRules`). Up to rank 3 the hands are the ones the content of R3 was measured with.
 */
import type { AnswerNow } from '@ronnage/shared';
import { changedPlaces, deeperRanksOf, shieldAmount } from '@ronnage/shared';
import {
  castingOf,
  effectiveCombatStats,
  GroundMark,
  Health,
  isSkillReady,
  Position,
  Shield,
  SKILLS_COMMANDS,
  type EntityId,
  type Simulation,
} from '@ronnage/sim';
import { BRANCH_LIMITS, type BranchRuleKind, type ContentBundle } from '@ronnage/content-schema';
import { ANSWER_MS, hostileMarks, type Dodger } from './dodge';
import { type Button, type Moment, pressedOf } from './buttons';

interface FormHand extends Omit<Button, 'skill'> {
  /** Pressed right before this old skill of the class; absent = where the old button stood. Unknown to the class = first of all. */
  before?: string;
}

/** Nobody lights a lamp for people whom nothing hurts. */
const HURT = 0.9;
const isNeeded = ({ isStrong, weakestShare }: Moment): boolean => !isStrong || weakestShare <= HURT;
/** Not worth it on somebody who falls anyway, but for the next one beside him. */
const lasts =
  (share: number) =>
  ({ foes, foeShare }: Moment): boolean =>
    foes >= 2 || foeShare > share;

const FORM_HANDS: Readonly<Record<string, FormHand>> = {
  'skill.brace': {
    on: 'self',
    // Against a strong one she keeps it for his marks (`holdsMark`).
    when: ({ foes, ownShare, isStrong, reads }) =>
      !(isStrong && reads) && (foes >= 2 || (foes >= 1 && ownShare < HURT)),
  },
  'skill.come_here': { on: 'self' },
  'skill.give_back': {
    on: 'self',
    before: 'skill.finisher',
    when: ({ foes, absorbed }) => foes >= 2 || absorbed >= 40,
  },
  'skill.open_wound': { on: 'mob', before: 'skill.sweep', when: lasts(0.3) },
  'skill.thrown_shield': { on: 'mob', mana: 0.4, dear: true },
  'skill.all_in': { on: 'self', before: 'skill.finisher', when: lasts(0.35) },
  'skill.light_circle': { on: 'self', near: 9, before: 'skill.stone_choir', when: isNeeded },
  'skill.ward_all': { on: 'self' },
  'skill.lend_light': { on: 'self', when: isNeeded },
  'skill.lightning': {
    on: 'mob',
    before: 'skill.frost_rune',
    when: ({ runes }) => runes >= 2,
  },
  'skill.write_again': {
    on: 'self',
    before: 'skill.lightning',
    when: ({ sinceBoltMs, isStrong, foes }) => sinceBoltMs < 1600 && (isStrong || foes >= 2),
  },
};

/** The buttons of a class with this answer, most urgent first. A form without a hand is pressed like the skill it replaced. */
export function withAnswer(
  content: ContentBundle,
  classId: string,
  buttons: readonly Button[],
  answer: AnswerNow | null,
): Button[] {
  let row = [...buttons];
  const ranks = changedPlaces(content.branches, classId, answer);
  row = row.map((button) => {
    const rank = ranks.find(({ place }) => place === button.skill);
    if (!rank) return button;
    const { before: _, ...hand } = FORM_HANDS[rank.form] ?? { ...button };
    return { ...hand, skill: rank.form, place: rank.place };
  });
  for (const { form } of ranks) {
    const before = FORM_HANDS[form]?.before;
    const own = row.find(({ skill }) => skill === form);
    if (before === undefined || !own) continue;
    row = row.filter((button) => button !== own);
    row.splice(
      Math.max(
        0,
        row.findIndex(({ skill }) => skill === before),
      ),
      0,
      own,
    );
  }
  return withRules(content, classId, row, answer);
}

/**
 * P6: how somebody presses. `careful` = the hands of these fights (`withRules`); `plain` = he learned the rules and goes on as with rank III; `ahead` =
 * he presses like somebody with every rule, whether he has them or not: what the new order of the buttons is worth without the rules;
 * `mashes` = everything as soon as it is ready, whatever it costs; `waits` = he keeps Naplno for the moment it is worth most.
 */
export const HAND_STYLES = ['careful', 'plain', 'ahead', 'mashes', 'waits'] as const;
export type HandStyle = (typeof HAND_STYLES)[number];

/** `buttons` pressed in that way. What they know of the ranks: `ranksInHand`. */
export function inStyle(buttons: readonly Button[], style: HandStyle): Button[] {
  if (style === 'mashes') {
    // The order stays, and nobody heals somebody who is well.
    return buttons.map(({ when: _, mana: __, dear: ___, big: ____, ...button }) => button);
  }
  if (style !== 'waits') return [...buttons];
  const bolt = buttons.some(({ skill }) => skill === 'skill.lightning');
  return buttons.map((button) =>
    button.skill === 'skill.all_in'
      ? {
          ...button,
          // With the bolt: when a rune lies there and the bolt is nearly ready. With a mace: when the first one is about to fall.
          when: ({ isStrong, foes, foeShare, runes, sinceBoltMs }) =>
            bolt ? runes >= 1 && sinceBoltMs > 8500 : isStrong || foes < 2 || foeShare < 0.45,
        }
      : button,
  );
}
export const ranksInHand = (answer: AnswerNow, style: HandStyle): AnswerNow =>
  style === 'plain'
    ? { ...answer, rank: Math.min(answer.rank, BRANCH_LIMITS.maxButtons) }
    : style === 'ahead' && answer.rank === BRANCH_LIMITS.maxButtons
      ? { ...answer, rank: BRANCH_LIMITS.maxRanks }
      : answer;

const FINISHER = 'skill.finisher';
/** Whoever attacks from nearer than this needs no call to come (m). */
const FAR_M = 4;

/** P6: what somebody does otherwise who knows the rules of his buttons (design §8b, §9). */
function withRules(
  content: ContentBundle,
  classId: string,
  buttons: Button[],
  answer: AnswerNow | null,
): Button[] {
  const rules = deeperRanksOf(content.branches, classId, answer).filter(
    ({ rank }) => answer !== null && rank <= answer.rank,
  );
  const formWith = (kind: BranchRuleKind) => rules.find(({ rule }) => rule.kind === kind)?.form;
  let row = [...buttons];
  /** The same button in another moment only. */
  const only = (skill: string | undefined, when: (moment: Moment) => boolean) => {
    row = row.map((one) =>
      one.skill === skill ? { ...one, when: (m) => (one.when?.(m) ?? true) && when(m) } : one,
    );
  };
  /** These before that one, in their order. */
  const put = (some: readonly Button[], before: string) => {
    const at = row.findIndex(({ skill }) => skill === before);
    row = [...row.slice(0, Math.max(0, at)), ...some, ...row.slice(Math.max(0, at))];
  };
  const effectsOf = ({ skill }: Button) => content.skills[skill]!.effects;
  const held = rules.flatMap(({ form, rule }) =>
    rule.kind === 'held_readies' ? [{ form, readies: rule.skills }] : [],
  )[0];
  if (held) {
    // First what the shield will give back again, or it is ready anyway and the rule does nothing.
    const given = row.filter(({ skill }) => held.readies.some((id) => id === skill));
    row = row.filter((one) => !given.includes(one));
    put(given, held.form);
    // The call gives the shield back when it turns enough of them: that goes before the finisher, which would eat the mana for it.
    for (const call of [...row]) {
      const ready = effectsOf(call).find((effect) => effect.kind === 'ready');
      if (ready?.kind !== 'ready' || !ready.skills.some((id) => id === held.form)) continue;
      put([{ ...call, foes: ready.if_turned ?? 1 }], FINISHER);
    }
  }
  const call = formWith('turned_pulled');
  const opener = row.find(({ skill }) => skill === call);
  // An opener from afar; near by it stands where it stood.
  if (opener) row = [{ ...opener, foes: 1, when: ({ farthestM }) => farthestM > FAR_M }, ...row];
  if (formWith('returned_staggers')) {
    // A stagger lights the finisher every time; whoever presses it every time has no mana for the call that keeps the circle going.
    const { mp_cost, only_if } = content.skills[FINISHER]!;
    const kept = mp_cost + (content.skills[call ?? '']?.mp_cost ?? 0);
    only(FINISHER, ({ foeShare, mp }) => foeShare < (only_if?.hp_below ?? 1) || mp >= kept);
  }
  // Somebody who bleeds already is no use for another wound.
  only(formWith('fallen_passes'), ({ bleeds }) => !bleeds);
  const light = formWith('stays_lit');
  const own = row.find(({ skill }) => skill === light);
  if (!own) return row;
  // For friends it is lit where they are, whoever attacks them and not her; alone as before.
  const { near: _, when: __, ...free } = own;
  const isForFriends = ({ friends, weakestShare }: Moment) => friends > 0 && weakestShare <= HURT;
  put([{ ...free, besideFriend: true, when: isForFriends }], own.skill);
  return row;
}

const BRACE = 'skill.brace';
/** What a mark takes that says no share of the health itself: so much of it, at a guess. */
const USUAL_SHARE = 0.25;

/** Health a mark would take from her: the client knows it from the skill, too (`hpShare` of the catalog). */
function blowOf({ world, content }: Simulation, mark: EntityId, player: EntityId): number {
  const { effects } = content.skills[world.require(mark, GroundMark).skillId]!;
  const shares = effects.flatMap((effect) =>
    effect.kind === 'damage' && effect.hp_share !== undefined ? [effect.hp_share] : [],
  );
  const share = shares.length > 0 ? Math.max(...shares) : USUAL_SHARE;
  return Math.round(share * world.require(player, Health).maxHp);
}

/**
 * Hradba stays in a mark she has read and braces for it, as often as others leave one (the share of the `dodger`); from one her shield cannot
 * hold whole she walks away like everybody. True = she pressed, or stands and waits for the blow: she does nothing else in this step.
 */
export function holdsMark(
  sim: Simulation,
  player: EntityId,
  buttons: readonly Button[],
  dodger: Dodger | null,
): boolean {
  const brace = buttons.find(({ skill }) => skill === BRACE);
  if (!brace || !dodger) return false;
  const { world, clock, content } = sim;
  const now = clock.nowMs;
  const { x, z } = world.require(player, Position);
  const inside = hostileMarks(world)
    .filter(({ hits, fromMs }) => hits(x, z) && now - fromMs >= ANSWER_MS)
    .map(({ id }) => ({
      id,
      landsMs: world.require(id, GroundMark).landsMs,
      blow: blowOf(sim, id, player),
    }));
  const [first] = inside;
  // V1: nobody waits for a flood off a crust, it goes on burning.
  if (!first || world.require(first.id, GroundMark).glow) return false;
  const shield = world.get(player, Shield);
  const isBraced =
    shield?.holds !== undefined &&
    inside.every(({ landsMs, blow }) => landsMs <= shield.untilMs && blow <= shield.points);
  if (isBraced) return true;
  const effect = content.skills[BRACE]!.effects.find(({ kind }) => kind === 'shield');
  const stats = effectiveCombatStats(sim, player);
  if (effect?.kind !== 'shield' || !stats) return false;
  const points = shieldAmount({ pdef: stats.pdef, matk: stats.matk ?? 0 }, effect);
  if (first.blow > points) return false;
  if (castingOf(world, player) || !dodger.leaves(first.id)) return false;
  if (first.landsMs - now > effect.duration_s * 1000 - 100) return false;
  if (!isSkillReady(world, player, pressedOf(brace), now)) return false;
  sim.enqueue({
    type: SKILLS_COMMANDS.use,
    actor: player,
    payload: { skillId: pressedOf(brace), targetId: player },
  });
  return true;
}
