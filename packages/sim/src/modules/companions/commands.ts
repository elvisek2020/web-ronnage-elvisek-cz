import { z } from 'zod';
import type { CommandHandler, CommandResult, EntityId, SimContext } from '../../core';
import { endTalkWithNobody } from '../npc';
import { isBot, Player } from '../presence';
import { questLogOf } from '../quests';
import { Dead, isInCombat } from '../vitals';
import { stopMoving } from '../movement';
import { InZone, navGridFor, Position } from '../spatial';
import { hasCompany } from './api';
import { APPEARS_WITHIN_M, metresBetween, turnUp } from './follow';
import { gridNow, groundFor, hangTogether, isOpen } from './ground';
import {
  companionsStateOf,
  freshSearch,
  sendHome,
  tell,
  walkWith,
  type CompanionsState,
  type Walk,
} from './state';
import {
  COMPANIONS_COMMANDS,
  COMPANIONS_ERRORS,
  type CompanionAwayPayload,
  type CompanionLeavePayload,
  type CompanionOrderName,
  type CompanionOrderPayload,
  type CompanionsError,
} from './types';

const OK: CommandResult = { ok: true };
const reject = (reason: string): CommandResult => ({ ok: false, reason });
const EntitySchema = z.number().int().min(1);
const OrderSchema = z.strictObject({ do: z.enum(['whistle', 'wait', 'come', 'home']) });
const AwaySchema = z.strictObject({ entity: EntitySchema, away: z.boolean() });
const LeaveSchema = z.strictObject({ entity: EntitySchema });

/** @internal The character has finished the quest of the companion, and is no bot. */
export function mayHaveHim(
  { world }: Pick<SimContext, 'world'>,
  { companion }: CompanionsState,
  entity: EntityId,
): boolean {
  return !isBot(world, entity) && questLogOf(world, entity)?.done.has(companion.quest.id) === true;
}

/** Of those whose friends have done nothing for `idle_s` (they stand, lie there or have no connection) the one of whom that is true longest; undefined = none. */
const idlestOf = ({ clock }: SimContext, { rules, walks }: CompanionsState): Walk | undefined =>
  [...walks.values()]
    .filter(({ busyAtMs }) => clock.nowMs - busyAtMs >= rules.idle_s * 1000)
    .sort((a, b) => a.busyAtMs - b.busyAtMs || a.friend - b.friend)[0];

/** Whoever whistles beside his home sees him get up and come: he starts from there at once. */
function leaveHome(ctx: SimContext, state: CompanionsState, walk: Walk): void {
  const { world, content } = ctx;
  const { home } = state.companion;
  const at = world.get(walk.friend, Position);
  const zoneId = world.get(walk.friend, InZone)?.zoneId;
  if (!at || zoneId !== home.zone || metresBetween(at, home) > APPEARS_WITHIN_M) return;
  const ground = groundFor(content, zoneId, state.companion, state.rules);
  if (!ground || !isOpen(gridNow(ctx, zoneId, ground), home)) return;
  if (!hangTogether(navGridFor(content, zoneId), home, at)) return;
  walk.mood = 'with';
  const heading = Math.atan2(home.face.x - home.x, home.face.z - home.z);
  turnUp(ctx, state, walk, zoneId, { x: home.x, z: home.z, heading });
}

/** `whistle` while he sits at home. */
function whistleFor(
  ctx: SimContext,
  state: CompanionsState,
  friend: EntityId,
  characterId: string,
): CompanionsError | null {
  const { world, clock } = ctx;
  if (isInCombat(ctx, friend)) return COMPANIONS_ERRORS.in_combat;
  if (hasCompany(world, characterId)) return COMPANIONS_ERRORS.company;
  if (state.walks.size >= state.rules.max_in_zone) {
    const idler = idlestOf(ctx, state);
    if (!idler) return COMPANIONS_ERRORS.full;
    sendHome(ctx, state, idler);
  }
  const walk: Walk = {
    characterId,
    friend,
    mood: 'comes',
    entity: null,
    arrivesAtMs: clock.nowMs + state.rules.follow.late_s * 1000,
    refusal: null,
    isAway: false,
    hasJumped: false,
    isCarried: false,
    fetches: null,
    leaves: new Set(),
    marks: new Set(),
    busyAtMs: clock.nowMs,
    deedAtMs: Number.NEGATIVE_INFINITY,
    watches: false,
    handAtMs: 0,
    search: freshSearch(),
    grid: null,
  };
  state.walks.set(characterId, walk);
  // From now on nobody sits at home for this character: a talk with him is over.
  endTalkWithNobody(ctx, friend);
  leaveHome(ctx, state, walk);
  tell(ctx, walk, 'order');
  return null;
}

/** An order to somebody who is on the way. One that changes nothing says the state again. */
function obey(
  ctx: SimContext,
  state: CompanionsState,
  walk: Walk,
  order: CompanionOrderName,
): void {
  if (order === 'home') return sendHome(ctx, state, walk, 'order');
  if (order === 'wait' && walk.entity !== null && walk.mood !== 'waits') {
    stopMoving(ctx, walk.entity);
    walk.mood = 'waits';
    walk.refusal = null;
    walk.fetches = null;
    return tell(ctx, walk, 'order');
  }
  if ((order === 'come' || order === 'whistle') && walk.mood === 'waits') {
    // He runs there, or comes on foot like after a journey.
    const [own, friendAt] = [walk.entity, walk.friend].map((entity) =>
      entity === null ? undefined : ctx.world.get(entity, Position),
    );
    const isFar = !own || !friendAt || metresBetween(own, friendAt) > state.rules.follow.lost_m;
    walk.hasJumped = isFar;
    walk.mood = 'with';
    walk.search = freshSearch();
    return tell(ctx, walk, 'order');
  }
  tell(ctx, walk);
}

/** `companions.order`: the checks in the order of `COMPANIONS_ERRORS`; every refusal is one `companions.rejected`. */
export const orderCommand: CommandHandler<CompanionOrderPayload> = {
  type: COMPANIONS_COMMANDS.order,
  handle(command, ctx) {
    const { world, bus } = ctx;
    const { actor } = command;
    const parsed = OrderSchema.safeParse(command.payload);
    if (!parsed.success || actor === null || !world.exists(actor)) {
      return reject(COMPANIONS_ERRORS.invalid);
    }
    const order = parsed.data.do;
    const refuse = (reason: CompanionsError): CommandResult => {
      bus.emit('companions.rejected', { owner: actor, order, reason });
      return reject(reason);
    };
    const player = world.get(actor, Player);
    if (!player || isBot(world, actor)) return refuse(COMPANIONS_ERRORS.invalid);
    const state = companionsStateOf(world);
    if (!state) return refuse(COMPANIONS_ERRORS.unavailable);
    if (!mayHaveHim(ctx, state, actor)) return refuse(COMPANIONS_ERRORS.unknown);
    if (world.has(actor, Dead)) return refuse(COMPANIONS_ERRORS.dead);
    const walk = state.walks.get(player.characterId);
    if (walk) {
      obey(ctx, state, walk, order);
      return OK;
    }
    if (order !== 'whistle') return refuse(COMPANIONS_ERRORS.not_here);
    const refused = whistleFor(ctx, state, actor, player.characterId);
    return refused ? refuse(refused) : OK;
  },
};

/** `companions.away`: he stands still until somebody is there again. */
export const awayCommand: CommandHandler<CompanionAwayPayload> = {
  type: COMPANIONS_COMMANDS.away,
  handle(command, ctx) {
    if (command.actor !== null) return reject('forbidden');
    const parsed = AwaySchema.safeParse(command.payload);
    if (!parsed.success) return reject(COMPANIONS_ERRORS.invalid);
    const { entity, away } = parsed.data;
    const state = companionsStateOf(ctx.world);
    const walk = state && walkWith(state, entity);
    if (!walk) return OK;
    walk.isAway = away;
    if (away && walk.entity !== null) stopMoving(ctx, walk.entity);
    return OK;
  },
};

export const leaveCommand: CommandHandler<CompanionLeavePayload> = {
  type: COMPANIONS_COMMANDS.leave,
  handle(command, ctx) {
    if (command.actor !== null) return reject('forbidden');
    const parsed = LeaveSchema.safeParse(command.payload);
    if (!parsed.success) return reject(COMPANIONS_ERRORS.invalid);
    const state = companionsStateOf(ctx.world);
    const walk = state && walkWith(state, parsed.data.entity);
    if (walk) sendHome(ctx, state, walk);
    return OK;
  },
};
