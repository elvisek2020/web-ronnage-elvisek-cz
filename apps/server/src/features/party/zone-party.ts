/**
 * D1 (docs/milestones/D1.md §4.6, ADR 0099): „Družina“ in the room. The simulation knows who goes with whom; here stands what it cannot know: names, blocks, mutes, guests,
 * limits by account, calls, who named whom after a restart, and what each member is told.
 *
 * Only members hear of a bond. Whoever blocked an account is never asked by it, and the account gets exactly what somebody gets whom nobody answers. That is why everything
 * the simulation says about a bond leaves the room after the step (`report`), together with the answers this class gives in its place.
 */
import type { PartyRules } from '@ronnage/content-schema';
import {
  PARTY_PLACES_INTERVAL_MS,
  PARTY_REJECT_REASONS,
  PARTY_STATE_INTERVAL_MS,
  PARTY_WIRE_LIMITS,
  type ClientMessage,
  type PartyMember,
  type PartyRejectReason,
  type PartyRequest,
  type PartySign,
  type PartyStateMessage,
  type ServerMessages,
} from '@ronnage/protocol';
import { characterNameKey } from '@ronnage/shared';
import {
  bodyLevelOf,
  type EntityId,
  findPlayerEntity,
  Health,
  hpPercent,
  isAlive,
  isInCombat,
  isSitting,
  isTravelling,
  Level,
  Mana,
  PARTY_COMMANDS,
  type PartyInviteView,
  type PartyMemberView,
  partyInviteOf,
  partyOf,
  Player,
  Position,
  PROGRESSION_COMMANDS,
  registerBondGate,
  type SimEvents,
  stepsWith,
  TRAVEL_COMMANDS,
  withAHand,
} from '@ronnage/sim';
import { ChatRateBuckets, muteActive } from '../../chat';
import type { PartyInviteResult } from '../../metrics/party-metrics';
import type { JoinCause, Member, ReleaseCause, RoomSurface } from '../../rooms/host/room-host';
import { InviteLimits } from './invite-limits';
import { Wishes } from './wishes';

/** Requests that are one command of the simulation: the message is its payload. */
const COMMANDS = {
  answer: PARTY_COMMANDS.answer,
  leave: PARTY_COMMANDS.leave,
  remove: PARTY_COMMANDS.remove,
  step: PROGRESSION_COMMANDS.step,
  meet: TRAVEL_COMMANDS.meet,
} as const satisfies Partial<Record<PartyRequest, string>>;
export type PartyCommandRequest = keyof typeof COMMANDS;

/** Every so many steps the gauge is counted. */
const GAUGE_STEPS = 10;

/** What the room remembers of a character that is here or in a bond. */
interface Known {
  readonly accountId: string;
  /** The last one seen: of somebody who is away nobody can ask. */
  level: number;
}

/** A card that went out: whose limits it touches, and how its receiver is called when he is gone. */
interface Card {
  readonly accountId: string;
  readonly name: string;
  /** Ended by a block already. */
  over?: true;
}

/** An invitation that nobody sees, because a block stands between the two. For who sent it, it is one like every other. */
interface Unseen {
  readonly from: string;
  readonly accountId: string;
  readonly to: string;
  readonly name: string;
  untilMs: number;
}

/** What a member was told last. */
interface Told {
  /** All but places, health, mana and what runs down by itself. */
  readonly shape: string;
  readonly places: string;
  readonly atMs: number;
}

/** Runs down on the client by itself, or may wait for a second. */
const shapeOf = (message: PartyStateMessage): string =>
  JSON.stringify(message, (key, value: unknown) => {
    if (key === 'at' || key === 'hpPct' || key === 'mpPct' || key === 'leftMs') return undefined;
    return key === 'meetMs' ? true : value;
  });
const placesOf = ({ members }: PartyStateMessage): string =>
  JSON.stringify(members.map(({ at, hpPct, mpPct }) => [at, hpPct, mpPct]));

export class ZoneParty {
  private readonly limits: InviteLimits;
  private readonly wishes: Wishes;
  private readonly callRates = new ChatRateBuckets();
  /** By character id. */
  private readonly known = new Map<string, Known>();
  /** By id of the card. */
  private readonly cards = new Map<number, Card>();
  /** Asked since the last step, answered after it like a command. */
  private asked: Unseen[] = [];
  /** By character id of who does not see it: at most one, as of the others. */
  private readonly unseen = new Map<string, Unseen>();
  /** What the simulation said in this step. */
  private said: (() => void)[] = [];
  /** By character id of the reader. */
  private readonly told = new Map<string, Told>();
  /** Lost connections: until when they may come back. */
  private readonly lost = new Map<EntityId, number>();
  private readonly lingering = new Set<EntityId>();
  /** Who is on his way out because of a block. */
  private readonly parting = new Set<string>();
  /** Beside whom somebody is in step, for the line at its end. */
  private readonly friends = new Map<EntityId, string>();
  /** By character id: until when „Sejít se“ rests. The simulation decides, this is only for the button. */
  private readonly meetAgain = new Map<string, number>();
  private steps = 0;
  /** `party_again` is for a restart: nobody is brought together by it later. */
  private againUntilMs = 0;

  constructor(
    private readonly room: RoomSurface,
    private readonly rules: PartyRules,
    private readonly isGuest: (accountId: string) => boolean,
    private readonly reconnectWindowMs: number,
  ) {
    this.limits = new InviteLimits(rules.invite);
    this.wishes = new Wishes(rules.again_s * 1000);
  }

  subscribe(): void {
    const { bus } = this.room.sim;
    this.againUntilMs = this.nowMs + this.rules.again_s * 1000;
    // Asked at the yes itself: a bond may have grown since the card went out, in this very step.
    registerBondGate(this.world, (host, newcomer) => this.mayGoTogether(host, newcomer));
    const after = <K extends keyof SimEvents>(type: K, run: (event: SimEvents[K]) => void) =>
      void bus.on(type, (event) => void this.said.push(() => run(event)));
    after('party.invited', (card) => this.onInvited(card));
    after('party.invite_ended', (card) => this.onInviteEnded(card));
    after('party.joined', (event) => this.onJoined(event));
    after('party.left', (event) => this.onLeft(event));
    after('party.presence', (event) => this.onPresence(event));
    after('party.step_changed', (event) => this.onStepChanged(event));
    after('party.rejected', ({ entity, request, reason, seconds }) =>
      this.refuse(entity, request, reason, seconds),
    );
    after('loot.picked_up', (event) => this.onPickedUp(event));
    after('travel.ended', (event) => this.onTravelled(event));
    // The hands are counted while the simulation still knows them.
    bus.on('spawn.mob_killed', ({ entity, killer }) => this.onKilled(entity, killer));
  }

  // --- what a client asks for ---------------------------------------------------------------------------

  forward(request: PartyCommandRequest, actor: EntityId, payload: unknown): void {
    if (!this.asker(request, actor)) return;
    if (request === 'meet' && !this.rules.meet) return this.refuse(actor, request, 'unavailable');
    this.room.sim.enqueue({ type: COMMANDS[request], actor, payload });
  }

  invite(actor: EntityId, { name }: ClientMessage<'party_invite'>): void {
    const own = this.asker('invite', actor);
    if (!own) return;
    if (this.isMuted(own)) return this.refuse(actor, 'invite', 'muted');
    const waitS = this.limits.waitS(own.accountId, this.isGuest(own.accountId), this.nowMs);
    if (waitS > 0) {
      this.count(own.accountId, 'limited');
      return this.refuse(actor, 'invite', 'too_many', waitS);
    }
    const key = characterNameKey(name);
    const other = [...this.room.played()].find((member) => this.nameKeyOf(member) === key);
    // Whom the own account blocked: another character of that account must not give itself away.
    if (!other || own.social.blocks.has(other.accountId))
      return this.refuse(actor, 'invite', 'not_found');
    if (other.bot) return this.refuse(actor, 'invite', 'bot');
    if (other.characterId === own.characterId) return this.refuse(actor, 'invite', 'self');
    const askAgainS = this.limits.waitForS(own.accountId, other.characterId, this.nowMs);
    if (askAgainS > 0) {
      this.count(own.accountId, 'limited');
      return this.refuse(actor, 'invite', 'too_many', askAgainS);
    }
    if (this.isBlockBetween(own, other)) {
      const { characterId: to } = other;
      const { characterId: from, accountId } = own;
      this.asked.push({ from, accountId, to, name: this.nameOf(other), untilMs: 0 });
      return;
    }
    const payload = { characterId: other.characterId };
    this.room.sim.enqueue({ type: PARTY_COMMANDS.invite, actor, payload });
  }

  call(actor: EntityId, { call }: ClientMessage<'party_call'>): void {
    const own = this.asker('call', actor);
    if (!own) return;
    const rules = this.rules.calls;
    if (!rules) return this.refuse(actor, 'call', 'unavailable');
    if (this.isMuted(own)) return this.refuse(actor, 'call', 'muted');
    const bond = partyOf(this.world, own.characterId);
    const caller = bond.find(({ characterId }) => characterId === own.characterId);
    if (!caller || !bond.some(({ entity }) => entity !== null && entity !== actor))
      return this.refuse(actor, 'call', 'no_member');
    const rate = { per_s: 1 / rules.every_s, burst: rules.burst };
    const taken = this.callRates.take(own.accountId, { rate }, this.nowMs);
    if (!taken.ok) return this.refuse(actor, 'call', 'cooldown', taken.retryInS);
    this.metrics.calls.inc({ call });
    const at = call === 'here' ? this.placeOf(actor) : undefined;
    const message = { member: caller.member, call, ...(at && { at }) };
    for (const { entity } of bond)
      if (entity !== null) this.room.sendToEntity(entity, 'party_called', message);
  }

  /**
   * Who is in the game, never where, but for whom the asking account blocked. Somebody who blocked it stands there like everybody else: an invitation to him is one nobody
   * answers, and a list without him would give that silence away.
   */
  people(actor: EntityId): void {
    const own = this.asker('people', actor);
    if (!own) return;
    const people: ServerMessages['party_list']['people'] = [];
    for (const other of this.room.played()) {
      if (other.bot || other.characterId === own.characterId) continue;
      if (own.social.blocks.has(other.accountId)) continue;
      const player = this.world.get(other.entity, Player);
      if (!player) continue;
      const taken = partyOf(this.world, other.characterId).length > 0;
      people.push({
        name: player.name,
        classId: player.classId,
        level: this.levelOf(other.entity),
        ...(taken && { taken }),
      });
    }
    people.sort((a, b) => a.name.localeCompare(b.name, 'cs'));
    this.room.sendToEntity(actor, 'party_list', {
      people: people.slice(0, PARTY_WIRE_LIMITS.maxPeople),
    });
  }

  /**
   * D1b: silence whatever comes of it, or it would tell who is in the game. Refused aloud (`expired`) is only what the asking one knows himself: the server has been running
   * for too long, or he and everybody he names parted on purpose.
   */
  again(actor: EntityId, { names }: ClientMessage<'party_again'>): void {
    const own = this.asker('again', actor);
    if (!own) return;
    const nowMs = this.nowMs;
    if (nowMs > this.againUntilMs) return this.refuse(actor, 'again', 'expired');
    const wished = new Set(names.map(characterNameKey));
    const named = [...this.room.played()].filter(
      (other) =>
        !other.bot && other.characterId !== own.characterId && wished.has(this.nameKeyOf(other)),
    );
    for (const other of named)
      if (this.wishes.haveParted(own.characterId, other.characterId, nowMs))
        wished.delete(this.nameKeyOf(other));
    if (wished.size === 0) return this.refuse(actor, 'again', 'expired');
    this.wishes.add(own.characterId, wished, nowMs);
    const ownKey = this.nameKeyOf(own);
    for (const other of named) {
      const key = this.nameKeyOf(other);
      if (!wished.has(key) || !this.wishes.has(other.characterId, ownKey, nowMs)) continue;
      if (this.isBlockBetween(own, other) || this.isBlockBetween(other, own)) continue;
      this.wishes.grant(own.characterId, key);
      this.wishes.grant(other.characterId, ownKey);
      const characterIds = [other.characterId, own.characterId] as const;
      this.room.sim.enqueue({
        type: PARTY_COMMANDS.again,
        actor: null,
        payload: { characterIds },
      });
    }
  }

  // --- connections --------------------------------------------------------------------------------------

  /** After every `self`: the client has forgotten everything. */
  sendJoinState({ accountId, characterId, entity, bot }: Member, _cause: JoinCause): void {
    if (bot) return;
    this.known.set(characterId, { accountId, level: this.levelOf(entity) });
    this.told.delete(characterId);
    const bond = partyOf(this.world, characterId);
    if (bond.length > 0) this.tellBond(characterId, entity, bond);
    const card = partyInviteOf(this.world, characterId);
    if (card) this.sendCard(entity, card);
  }

  release({ entity }: Member, cause: ReleaseCause): void {
    this.lost.delete(entity);
    this.lingering.delete(entity);
    if (cause === 'drop') this.lost.set(entity, this.nowMs + this.reconnectWindowMs);
    if (cause === 'linger') this.lingering.add(entity);
  }

  left(characterId: string, entity: EntityId): void {
    this.lost.delete(entity);
    this.lingering.delete(entity);
    this.told.delete(characterId);
    this.parting.delete(characterId);
    // The bond is asked after the step: the simulation may not know yet that he is gone.
    this.said.push(() => {
      this.friends.delete(entity);
      this.forget(characterId);
    });
  }

  // --- the step ------------------------------------------------------------------------------------------

  report(): void {
    for (const say of this.said.splice(0)) say();
    for (const asked of this.asked.splice(0)) this.pretend(asked);
    for (const [to, asked] of this.unseen)
      if (this.isUnseenOver(to, asked)) this.dropUnseen(to, asked, this.nowMs >= asked.untilMs);
  }

  afterStep(): void {
    const here = new Map<string, Member>();
    for (const member of this.room.played()) if (!member.bot) here.set(member.characterId, member);
    // Whoever blocks somebody must not show him his place any longer, so before anything is sent.
    const quiet = new Set<string>();
    for (const member of here.values()) {
      const { characterId, entity } = member;
      const known = this.known.get(characterId);
      if (known) known.level = this.levelOf(entity);
      if (!this.parts(member)) continue;
      for (const { characterId: id } of partyOf(this.world, characterId)) quiet.add(id);
    }
    this.endBlockedCards(here);
    for (const { characterId, entity } of here.values()) {
      const bond = partyOf(this.world, characterId);
      if (bond.length === 0) this.tellOver(characterId, entity);
      else if (!quiet.has(characterId)) this.tellBond(characterId, entity, bond);
    }
    if (++this.steps % GAUGE_STEPS === 0) this.countBonds(here.keys());
  }

  dispose(): void {
    this.metrics.bonds.reset();
  }

  // --- what the simulation said ---------------------------------------------------------------------------

  private onInvited(card: PartyInviteView): void {
    const { id, fromCharacterId, toCharacterId } = card;
    const accountId = this.known.get(fromCharacterId)?.accountId;
    const to = findPlayerEntity(this.world, toCharacterId);
    const name = to === undefined ? '' : (this.world.get(to, Player)?.name ?? '');
    if (accountId !== undefined) {
      this.limits.sent(accountId, this.nowMs);
      this.cards.set(id, { accountId, name });
    }
    this.notice(fromCharacterId, 'notice.party.invited', { name });
    if (to !== undefined) this.sendCard(to, card);
  }

  private onInviteEnded({ id, end, fromCharacterId, toCharacterId }: EndedCard): void {
    const card = this.cards.get(id);
    this.cards.delete(id);
    this.tell(toCharacterId, 'party_invited', { invite: null });
    if (!card) return;
    this.count(card.accountId, end);
    if (end === 'expired') this.limits.unanswered(card.accountId, toCharacterId, this.nowMs);
    else if (end !== 'gone') this.limits.heard(card.accountId, toCharacterId);
    if (end === 'accepted') this.limits.answered(card.accountId, true, this.nowMs);
    if (end === 'declined') {
      this.limits.answered(card.accountId, false, this.nowMs);
      this.notice(fromCharacterId, 'notice.party.declined', { name: card.name });
    }
    if (end === 'expired' || end === 'gone') this.tellNoAnswer(fromCharacterId, card.name);
  }

  /** Not to somebody whose bond is full meanwhile: he waits for nobody any more, and the other one may well have said yes too late. */
  private tellNoAnswer(from: string, name: string): void {
    if (partyOf(this.world, from).length >= this.rules.max) return;
    this.notice(from, 'notice.party.no_answer', { name });
  }

  private onJoined({ characterId, others, again }: SimEvents['party.joined']): void {
    // Whoever comes to somebody else asks nobody any more.
    for (const [to, asked] of this.unseen)
      if (asked.from === characterId) this.dropUnseen(to, asked);
    const name = this.nameIn(characterId, characterId);
    for (const other of others) {
      if (!again) {
        this.wishes.meet(characterId, other);
        this.notice(other, 'notice.party.joined', { name });
        continue;
      }
      this.notice(other, 'notice.party.again', { name });
      this.notice(characterId, 'notice.party.again', { name: this.nameIn(characterId, other) });
    }
  }

  private onLeft({ characterId, name, others, reason }: SimEvents['party.left']): void {
    // His own will, or that of a friend: neither a wish of before nor the memory of another device brings him back.
    if (reason !== 'gone') {
      this.wishes.forget(characterId);
      for (const other of others)
        this.wishes.part(characterId, other, this.nowMs, this.rules.remember_s * 1000);
    }
    // He blocked one of them: he should know that this was the reason.
    if (this.parting.delete(characterId)) this.notice(characterId, 'notice.party.left_blocked');
    if (reason === 'removed') this.notice(characterId, 'notice.party.removed');
    const key = reason === 'gone' ? 'notice.party.gone' : 'notice.party.left';
    for (const other of others) {
      this.notice(other, key, { name });
      if (partyOf(this.world, other).length === 0) this.notice(other, 'notice.party.over');
    }
    for (const id of [characterId, ...others]) this.forget(id);
  }

  private onPresence({ name, others, here }: SimEvents['party.presence']): void {
    // Maintenance and shutdown send everybody away.
    if (this.room.isClosed()) return;
    const minutes = Math.max(1, Math.round(this.rules.away_s / 60));
    for (const other of others) {
      if (here) this.notice(other, 'notice.party.back', { name });
      else this.notice(other, 'notice.party.away', { name, minutes });
    }
  }

  private onStepChanged({ entity, with: friend, end, waits }: SimEvents['party.step_changed']) {
    const own = this.world.get(entity, Player)?.characterId;
    const before = this.friends.get(entity);
    if (friend !== null) this.friends.set(entity, friend);
    else this.friends.delete(entity);
    if (end !== undefined && friend === null) this.metrics.steps.inc({ end });
    if (own === undefined) return;
    const nameOf = (id: string | undefined) => (id === undefined ? '' : this.nameIn(own, id));
    if (waits) this.notice(own, 'notice.party.step_waits');
    else if (friend !== null) {
      const level = bodyLevelOf(this.world, entity);
      if (friend !== before)
        this.notice(own, 'notice.party.step_begun', { name: nameOf(friend), level });
    } else if (end === 'far') {
      this.notice(own, 'notice.party.step_over_far', { name: nameOf(before) });
    } else if (end !== 'left') this.notice(own, 'notice.party.step_over');
  }

  private onPickedUp({ characterId, itemId, qty, shared }: SimEvents['loot.picked_up']): void {
    if (!shared || !(itemId in this.room.content.items)) return;
    const bond = partyOf(this.world, characterId);
    const finder = bond.find((view) => view.characterId === characterId);
    if (!finder) return;
    for (const { entity, member } of bond)
      if (entity !== null && member !== finder.member)
        this.room.sendToEntity(entity, 'party_loot', { member: finder.member, itemId, qty });
  }

  private onTravelled({ entity, meet, reason }: SimEvents['travel.ended']): void {
    if (!meet) return;
    const isThere = reason === 'arrived';
    this.metrics.meets.inc({ result: isThere ? 'arrived' : 'interrupted' });
    const characterId = this.world.get(entity, Player)?.characterId;
    if (!isThere || characterId === undefined) return;
    for (const [id, untilMs] of this.meetAgain)
      if (untilMs <= this.nowMs) this.meetAgain.delete(id);
    this.meetAgain.set(characterId, this.nowMs + (this.rules.meet?.cooldown_s ?? 0) * 1000);
  }

  private onKilled(mob: EntityId, killer: EntityId | null): void {
    const characterId = killer === null ? undefined : this.world.get(killer, Player)?.characterId;
    if (characterId === undefined || partyOf(this.world, characterId).length === 0) return;
    const hands = Math.max(1, withAHand(this.room.sim, mob, characterId).length);
    this.metrics.kills.inc({ hands });
  }

  // --- invitations nobody sees ------------------------------------------------------------------------------

  /** What the simulation would have answered, by its rules and in its order; then an invitation as every other. */
  private pretend(asked: Unseen): void {
    const entity = findPlayerEntity(this.world, asked.from);
    if (entity === undefined) return;
    const bond = partyOf(this.world, asked.from);
    const refuse = (reason: PartyRejectReason) => this.refuse(entity, 'invite', reason);
    if (findPlayerEntity(this.world, asked.to) === undefined) return refuse('away');
    if (bond.some(({ characterId }) => characterId === asked.to)) return refuse('together');
    if (bond.length >= this.rules.max) return refuse('full');
    if (partyOf(this.world, asked.to).length > 0) return refuse('taken');
    if (this.unseen.has(asked.to) || partyInviteOf(this.world, asked.to)) return refuse('asked');
    this.limits.sent(asked.accountId, this.nowMs);
    asked.untilMs = this.nowMs + this.rules.invite.answer_s * 1000;
    this.unseen.set(asked.to, asked);
    this.notice(asked.from, 'notice.party.invited', { name: asked.name });
  }

  private isUnseenOver(to: string, { from, untilMs }: Unseen): boolean {
    return (
      this.nowMs >= untilMs ||
      findPlayerEntity(this.world, from) === undefined ||
      findPlayerEntity(this.world, to) === undefined ||
      partyOf(this.world, to).length > 0
    );
  }

  private dropUnseen(
    to: string,
    { accountId, from, name }: Unseen,
    hasRunOut: boolean = false,
  ): void {
    this.unseen.delete(to);
    if (hasRunOut) this.limits.unanswered(accountId, to, this.nowMs);
    this.count(accountId, 'unseen');
    this.tellNoAnswer(from, name);
  }

  // --- blocks -------------------------------------------------------------------------------------------------

  /** In either direction. */
  private isBlocked(a: Member, b: Member): boolean {
    return a.social.blocks.has(b.accountId) || b.social.blocks.has(a.accountId);
  }

  /** Between the invited one and who invites him, or anybody else he would go with. */
  private isBlockBetween(own: Member, other: Member): boolean {
    if (this.isBlocked(own, other)) return true;
    const ids = new Set(partyOf(this.world, own.characterId).map(({ characterId }) => characterId));
    ids.delete(own.characterId);
    ids.delete(other.characterId);
    for (const id of ids) {
      const accountId = this.known.get(id)?.accountId;
      if (accountId !== undefined && other.social.blocks.has(accountId)) return true;
    }
    for (const member of ids.size === 0 ? [] : this.room.played())
      if (ids.has(member.characterId) && member.social.blocks.has(other.accountId)) return true;
    return false;
  }

  /** May this one come into the bond of that one now? Asked by the simulation at every yes. */
  private mayGoTogether(hostId: string, newcomerId: string): boolean {
    const here = [...this.room.played()];
    const [host, newcomer] = [hostId, newcomerId].map((id) =>
      here.find(({ characterId }) => characterId === id),
    );
    return !host || !newcomer || !this.isBlockBetween(host, newcomer);
  }

  /** Whoever blocked somebody of his bond leaves it. True while he is on his way out. */
  private parts({ characterId, entity, social }: Member): boolean {
    const bond = social.blocks.size === 0 ? [] : partyOf(this.world, characterId);
    const isOut = bond.some(({ characterId: id }) => {
      const accountId = this.known.get(id)?.accountId;
      return accountId !== undefined && social.blocks.has(accountId);
    });
    if (!isOut) return (void this.parting.delete(characterId), false);
    if (!this.parting.has(characterId)) {
      this.parting.add(characterId);
      this.room.sim.enqueue({ type: PARTY_COMMANDS.leave, actor: entity, payload: {} });
    }
    return true;
  }

  /** A card between two who do not want to know each other any more: the answer is no. */
  private endBlockedCards(here: ReadonlyMap<string, Member>): void {
    if (this.cards.size === 0) return;
    for (const to of here.values()) {
      const view = partyInviteOf(this.world, to.characterId);
      const card = view && this.cards.get(view.id);
      const from = view && here.get(view.fromCharacterId);
      if (!view || !card || card.over || !from || !this.isBlocked(from, to)) continue;
      card.over = true;
      const payload = { id: view.id, yes: false };
      this.room.sim.enqueue({ type: PARTY_COMMANDS.answer, actor: to.entity, payload });
    }
  }

  // --- what a member is told -----------------------------------------------------------------------------------

  private tellOver(characterId: string, entity: EntityId): void {
    if (this.told.delete(characterId))
      this.room.sendToEntity(entity, 'party_state', { own: null, members: [] });
  }

  /** At once when he knows nothing yet, else as often as D1.md §4.2 allows. */
  private tellBond(characterId: string, entity: EntityId, bond: readonly PartyMemberView[]): void {
    const last = this.told.get(characterId);
    const agoMs = last ? this.nowMs - last.atMs : Infinity;
    if (agoMs < PARTY_STATE_INTERVAL_MS) return;
    const message = this.stateFor(characterId, entity, bond);
    if (!message) return;
    const shape = shapeOf(message);
    const places = placesOf(message);
    const isDue =
      shape !== last?.shape || (places !== last.places && agoMs >= PARTY_PLACES_INTERVAL_MS);
    if (!isDue) return;
    this.told.set(characterId, { shape, places, atMs: this.nowMs });
    this.room.sendToEntity(entity, 'party_state', message);
  }

  private stateFor(
    characterId: string,
    entity: EntityId,
    bond: readonly PartyMemberView[],
  ): PartyStateMessage | null {
    const own = bond.find((view) => view.characterId === characterId);
    if (!own) return null;
    const friendId = stepsWith(this.world, entity);
    const friend = bond.find((view) => view.characterId === friendId);
    const meetMs = (this.meetAgain.get(characterId) ?? 0) - this.nowMs;
    return {
      own: {
        member: own.member,
        seat: own.seat,
        ...(friend && { step: { member: friend.member, body: bodyLevelOf(this.world, entity) } }),
        ...(meetMs > 0 && { meetMs: Math.ceil(meetMs) }),
      },
      members: bond
        .filter((view) => view !== own)
        .sort((a, b) => a.seat - b.seat)
        .map((view) => this.memberFor(characterId, view)),
    };
  }

  private memberFor(reader: string, view: PartyMemberView): PartyMember {
    const { characterId, classId, entity, invitedBy, member, name, seat } = view;
    const about = {
      member,
      seat,
      name,
      classId,
      level: entity === null ? (this.known.get(characterId)?.level ?? 1) : this.levelOf(entity),
      ...this.signOf(view),
      ...(invitedBy === reader && { mine: true as const }),
    };
    if (entity === null) return about;
    const health = this.world.get(entity, Health);
    const mana = this.world.get(entity, Mana);
    const at = this.placeOf(entity);
    return {
      ...about,
      ...(stepsWith(this.world, entity) !== null && { body: bodyLevelOf(this.world, entity) }),
      entity,
      ...(health && { hpPct: hpPercent(health.hp, health.maxHp) }),
      ...(mana && { mpPct: hpPercent(mana.mp, mana.maxMp) }),
      ...(at && { at }),
    };
  }

  /** The first that holds, in the order of `PARTY_SIGNS`. */
  private signOf(view: PartyMemberView): { sign?: PartySign; leftMs?: number } {
    const { entity } = view;
    const left = (untilMs: number) => Math.max(0, Math.round(untilMs - this.nowMs));
    if (entity === null) return { sign: 'away', leftMs: left(view.awayUntilMs ?? this.nowMs) };
    const lostUntilMs = this.lost.get(entity);
    if (lostUntilMs !== undefined) return { sign: 'lost', leftMs: left(lostUntilMs) };
    if (!isAlive(this.world, entity)) return { sign: 'fell' };
    if (isTravelling(this.world, entity)) return { sign: 'travels' };
    if (this.lingering.has(entity) || isInCombat(this.room.sim, entity)) return { sign: 'fights' };
    return isSitting(this.world, entity) ? { sign: 'sits' } : {};
  }

  private sendCard(entity: EntityId, { expiresAtMs, fromCharacterId, id }: PartyInviteView): void {
    const from = findPlayerEntity(this.world, fromCharacterId);
    const player = from === undefined ? undefined : this.world.get(from, Player);
    if (from === undefined || !player) return;
    const invite = {
      id,
      name: player.name,
      classId: player.classId,
      level: this.levelOf(from),
      leftMs: Math.max(0, Math.round(expiresAtMs - this.nowMs)),
    };
    this.room.sendToEntity(entity, 'party_invited', { invite });
  }

  // --- small things ------------------------------------------------------------------------------------------------

  private get world() {
    return this.room.sim.world;
  }

  private get metrics() {
    return this.room.metrics.party;
  }

  /** One clock with the simulation: a card nobody sees ends in the same step as one somebody does. */
  private get nowMs(): number {
    return this.room.sim.clock.nowMs;
  }

  /** Who asks, or null once he was refused: a bot never goes with anybody. */
  private asker(request: PartyRequest, actor: EntityId): Member | null {
    for (const member of this.room.played())
      if (member.entity === actor && !member.bot) return member;
    this.refuse(actor, request, 'invalid');
    return null;
  }

  private isMuted({ social }: Member): boolean {
    return muteActive(social.mute, this.room.now());
  }

  private levelOf(entity: EntityId): number {
    return this.world.get(entity, Level)?.level ?? 1;
  }

  private nameOf({ entity }: Member): string {
    return this.world.get(entity, Player)?.name ?? '';
  }

  private nameKeyOf(member: Member): string {
    return characterNameKey(this.nameOf(member));
  }

  /** Name of a character in the bond of another one, also when it is away. */
  private nameIn(bondOf: string, characterId: string): string {
    const view = partyOf(this.world, bondOf).find((one) => one.characterId === characterId);
    if (view) return view.name;
    const entity = findPlayerEntity(this.world, characterId);
    return entity === undefined ? '' : (this.world.get(entity, Player)?.name ?? '');
  }

  private placeOf(entity: EntityId): { x: number; z: number } | undefined {
    const position = this.world.get(entity, Position);
    return position && { x: Math.round(position.x), z: Math.round(position.z) };
  }

  /** Nothing of somebody who is neither here nor in a bond stays. */
  private forget(characterId: string): void {
    if (findPlayerEntity(this.world, characterId) !== undefined) return;
    if (partyOf(this.world, characterId).length === 0) this.known.delete(characterId);
  }

  private tell<K extends keyof ServerMessages>(
    characterId: string,
    type: K,
    message: ServerMessages[K],
  ): void {
    const entity = findPlayerEntity(this.world, characterId);
    if (entity !== undefined) this.room.sendToEntity(entity, type, message);
  }

  private notice(
    characterId: string,
    i18nKey: string,
    params?: Record<string, string | number>,
  ): void {
    this.tell(characterId, 'system_msg', { i18nKey, ...(params && { params }) });
  }

  private refuse(
    entity: EntityId,
    request: PartyRequest,
    reason: PartyRejectReason,
    seconds?: number,
  ): void {
    const { i18nKey } = PARTY_REJECT_REASONS[reason];
    this.room.sendToEntity(entity, 'party_rejected', {
      request,
      reason,
      i18nKey,
      ...(seconds !== undefined && { params: { seconds } }),
    });
  }

  private count(accountId: string, result: PartyInviteResult): void {
    this.metrics.invites.inc({ from: this.isGuest(accountId) ? 'guest' : 'player', result });
  }

  private countBonds(characterIds: Iterable<string>): void {
    // A number of a member is never used again, so the smallest names the bond.
    const sizes = new Map<number, number>();
    for (const id of characterIds) {
      const bond = partyOf(this.world, id);
      if (bond.length > 0) sizes.set(Math.min(...bond.map(({ member }) => member)), bond.length);
    }
    for (let size = 2; size <= this.rules.max; size++) {
      const bonds = [...sizes.values()].filter((members) => members === size).length;
      this.metrics.bonds.set({ size }, bonds);
    }
  }
}

type EndedCard = SimEvents['party.invite_ended'];
