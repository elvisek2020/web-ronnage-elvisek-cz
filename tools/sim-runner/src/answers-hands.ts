/**
 * R3 (docs/milestones/R3.md §7.1): how a careful player presses the buttons of an answer, for the scripted fights (duel.ts, guardian.ts,
 * answers-fight.ts). A form lies where the old button lay and is pressed under its id; where it stands in the order of urgency says `before`.
 */
import type { AnswerNow } from '@ronnage/shared';
import { changedPlaces, shieldAmount } from '@ronnage/shared';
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
import type { ContentBundle } from '@ronnage/content-schema';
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
