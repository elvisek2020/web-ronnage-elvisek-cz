/**
 * D1 (docs/milestones/D1.md, docs/modules/client-party.md, ADR 0099): „Družina“ in the client. The server decides everything; here is what it said
 * (`party/party-store.ts`), where it is shown (`ui/party`, the maps, the names in the world) and what a finger, a mouse and a key may ask for. While the content
 * keeps the bond asleep every message has its reader and nothing else exists.
 */
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { ESCAPE_ORDER } from '../../host/parts';
import { CLASS_COLORS, DEVICE_STORAGE, PLAYER_ACTIONS } from '../../host/tokens';
import { isKeyboardWidget, isTypingTarget } from '../../input';
import { bindPartyKey } from '../../input/party-key';
import { itemDisplayName } from '../../inventory/item-catalog';
import { onSystemLine } from '../../chat/system-lines';
import {
  toPartyCalled,
  toPartyInvited,
  toPartyList,
  toPartyLoot,
  toPartyRejected,
  toPartyState,
} from '../../net/party-messages';
import {
  frameOf,
  friendOptions,
  noteKey,
  stepNote,
  type FriendAction,
  type OwnNow,
} from '../../party/frame-model';
import { PartyMemory } from '../../party/memory';
import { setOwnStep } from '../../party/own-body';
import { bakedPartyRules } from '../../party/party-rules';
import { PartyStore, type Friend } from '../../party/party-store';
import { initialOf, seatColor } from '../../party/seats';
import { archBehindWhich } from '../../quests/quest-ways';
import { addPlayerMenuRows, setBlockQuestion, whisperTo } from '../../ui/chat/player-menu-rows';
import { el } from '../../ui/dom';
import type { FriendPlace } from '../../ui/nav/friend-draw';
import { PARTY_ORDER, placeFriendFrame } from '../../ui/friends/friend-column';
import { distance, wrapPi } from '../../ui/nav/geometry';
import { createPartyEntry } from '../../ui/party/entry-button';
import { createPartyFrames } from '../../ui/party/frames';
import { createFriendMenu, type FriendMenuView } from '../../ui/party/friend-menu';
import { createInviteCard } from '../../ui/party/invite-card';
import { createPartyWindow } from '../../ui/party/party-window';
import { zoneGuideOf } from '../../world-guide';
import { clientMessagesOff } from './asleep';
import { PARTY } from './public';

/** So often the frames are looked at (ms): arrows, metres, the health of those in sight. */
const LOOK_MS = 100;
const OWN_LINES = 'notice.party.';
/** By then (ms) a refusal is here. */
const REFUSED_BY_MS = 1000;

export const partyFeature = defineClientFeature({
  id: 'party',
  after: ['quests', 'map'],
  create(ctx) {
    const rules = bakedPartyRules();
    if (!rules) return { messages: clientMessagesOff };
    const { around, audio, character, hud, items, journal, me, nav, notice, send, settings, t } =
      ctx;
    const { world } = ctx;
    const actions = ctx.use(PLAYER_ACTIONS);
    const colors = ctx.use(CLASS_COLORS);
    const classColor = (classId: string) => colors.of(classId);
    const store = new PartyStore();
    const memory = new PartyMemory(ctx.use(DEVICE_STORAGE), character.id, rules.remember_s * 1000);
    /** Names that got an invitation, and until when their row says so. */
    const asked = new Map<string, number>();
    let lastAsked: string | null = null;
    /** After a restart of the server: for whom the bond waits, and how long. */
    let awaited: { readonly names: readonly string[]; readonly untilMs: number } | null = null;
    /** … and when that is said: not before the server could refuse it. */
    let sayAgainAtMs = Infinity;
    /** The own yes is on its way. */
    let begins = false;
    const hiddenNotes = new Set<string>();
    /** A press on the envelope opened this card in the middle of a fight. */
    let openedCard: number | null = null;
    let meetingName: string | null = null;
    let lookedAtMs = Number.NEGATIVE_INFINITY;
    let namesShown = '';

    ctx.provide(PARTY, {
      meeting: () => meetingName,
      hasCompany: () => store.friends.some(({ sign }) => sign !== 'away'),
    });

    // --- what it all says ------------------------------------------------------------------------------
    const seenOf = ({ entity }: Friend) => (entity === undefined ? null : around.player(entity));
    const placeOf = (friend: Friend, now: number) =>
      seenOf(friend) ?? store.placeOf(friend.member, now);
    const metresTo = (friend: Friend, now: number) => {
      const self = me.pose();
      const place = placeOf(friend, now);
      return self && place ? distance(self.x, self.z, place.x, place.z) : null;
    };
    const ownNow = (now: number): OwnNow => ({
      level: me.level,
      stepsWith: store.own?.step?.member ?? null,
      fighting: me.fighting,
      meetWaitMs: store.meetWaitMs(now),
      silent: character.nameGiven === true,
    });
    /** The living creature he has for a target, as far as it is in sight. */
    const preyOf = (friend: Friend) => {
      const seen = seenOf(friend);
      const mob = seen && !seen.dead ? around.mob(seen.targetId) : null;
      return mob && !mob.dead ? mob.id : null;
    };
    const optionsOf = (friend: Friend, now: number) =>
      friendOptions(
        friend,
        ownNow(now),
        rules,
        store.friends.some(({ sign }) => sign !== 'away'),
        { metres: metresTo(friend, now), hunts: preyOf(friend) !== null },
      );
    const hasRoom = () => store.friends.length + 1 < rules.max;

    // --- what it asks for ------------------------------------------------------------------------------
    const invite = (name: string) => {
      if (!send('party_invite', { name })) return;
      lastAsked = name;
      asked.set(name, performance.now() + rules.invite.answer_s * 1000);
      window_.refresh();
    };
    const answer = (id: number, yes: boolean) => {
      if (!send('party_answer', { id, yes })) return;
      begins = yes;
      store.answered();
      refresh();
    };
    const leave = () => {
      if (send('party_leave', {})) memory.forget();
    };
    const step = (member: number | null) => void send('party_step', { member });
    const run = (action: Exclude<FriendAction, 'calls'>, member: number) => {
      const friend = store.friend(member);
      if (!friend) return;
      switch (action) {
        case 'help': {
          const prey = preyOf(friend);
          if (prey === null) return;
          actions.select(prey);
          return actions.attack();
        }
        case 'step':
          return step(member);
        case 'step_end':
          return step(null);
        case 'meet':
          meetingName = friend.name;
          // Like a trip by a stone: whatever the character was told before is over.
          return void ctx.intents.start('travel', () => send('party_meet', { member }));
        case 'whisper':
          return whisperTo(friend.name);
        case 'remove':
          return void send('party_remove', { member });
        case 'leave':
          return leave();
      }
    };

    // --- the pieces ------------------------------------------------------------------------------------
    const menuView = (friend: Friend, now: number): FriendMenuView => ({
      member: friend.member,
      name: friend.name,
      level: friend.level,
      options: optionsOf(friend, now),
      waitS: Math.ceil(store.meetWaitMs(now) / 1000),
    });
    const openMenu = (member: number, viaPointer: boolean) => {
      const friend = store.friend(member);
      if (!friend) return;
      if (menu.member === member) return menu.close();
      menu.open(menuView(friend, performance.now()), !viaPointer);
      frames.setMenu(member);
    };
    const frames = createPartyFrames({
      t,
      classColor,
      select(member) {
        const friend = store.friend(member);
        // Out of sight there is nobody to select, but much to ask for.
        if (friend && seenOf(friend)) actions.select(friend.entity!);
        else if (friend) openMenu(member, true);
      },
      menu: openMenu,
      step,
      hideNote(note) {
        hiddenNotes.add(noteKey(note));
        refresh();
      },
    });
    const menu = createFriendMenu({
      t,
      run,
      call: (call) => void send('party_call', { call }),
      refused: notice,
      closed: () => frames.setMenu(null),
    });
    frames.element.append(menu.element);
    let takeOut: (() => void) | null = null;
    const card = createInviteCard({ t, classColor, answer });
    hud.element.append(card.element);
    const window_ = createPartyWindow({
      t,
      slot: ctx.slot,
      classColor,
      view: () => ({
        invite: store.invite,
        friends: store.friends,
        room: hasRoom(),
        people: store.people,
        asked: new Set(asked.keys()),
        awaited: awaited?.names ?? null,
      }),
      invite,
      refused: notice,
      answer,
      remove: (member) => run('remove', member),
      leave,
      ask: () => void send('party_people', {}),
      changed(open) {
        if (open) ctx.windows.opened('party');
        else ctx.windows.closed('party');
        refresh();
      },
      sounds: { open: () => audio.ui('menu_open'), close: () => audio.ui('menu_close') },
      keysEnabled: ctx.ready,
    });
    const entry = createPartyEntry(t, () => {
      const waiting = store.invite;
      if (waiting && me.fighting && openedCard !== waiting.id && !window_.isOpen) {
        openedCard = waiting.id;
        refresh();
      } else window_.toggle();
    });
    hud.mountTopRow(entry.element);
    /** „→ 4“ behind the own level. */
    const ownStepText = el('span', { className: 'party-own-step' });

    const showNames = () => {
      const seen = store.friends.filter((friend) => friend.entity !== undefined);
      const key = seen.map(({ entity, seat }) => `${entity}:${seat}`).join();
      if (key === namesShown) return;
      namesShown = key;
      world?.setFriends(new Map(seen.map(({ entity, seat }) => [entity!, seatColor(seat)])));
    };
    const showStep = () => {
      const { step: own } = store.own ?? {};
      const friend = store.stepsWith;
      setOwnStep(own && friend ? { body: own.body, name: friend.name } : null);
      if (own) {
        const text = `→ ${own.body}`;
        if (ownStepText.textContent !== text) ownStepText.textContent = text;
        if (!ownStepText.isConnected) hud.mountIdentity(ownStepText);
      } else ownStepText.remove();
    };
    const showFrames = (now: number) => {
      const { friends } = store;
      const together = friends.length > 0;
      if (!together) {
        if (!takeOut) return;
        menu.close();
        frames.render([], null);
        takeOut();
        takeOut = null;
        return;
      }
      takeOut ??= placeFriendFrame(hud.element, frames.element, PARTY_ORDER);
      const at = {
        now,
        self: me.pose(),
        bearing: world ? wrapPi(-world.rig.currentYaw) : 0,
      };
      const own = ownNow(now);
      frames.render(
        friends.map((friend) =>
          frameOf(
            friend,
            seenOf(friend),
            store.placeOf(friend.member, now),
            store.callOf(friend.member, now),
            own.stepsWith,
            at,
          ),
        ),
        menu.member === null
          ? stepNote(friends, own, (friend) => metresTo(friend, now), rules, hiddenNotes)
          : null,
      );
      const open = menu.member === null ? null : store.friend(menu.member);
      if (open) menu.update(menuView(open, now));
      else menu.close();
    };
    const showCard = (now: number) => {
      const waiting = store.invite;
      const shown =
        waiting && !window_.isOpen && (!me.fighting || openedCard === waiting.id) ? waiting : null;
      card.show(shown, now);
      entry.render({
        waits: waiting && !shown && !window_.isOpen ? waiting.name : null,
        together: store.friends.length > 0,
        open: window_.isOpen,
        key: ctx.keyText('party'),
      });
    };
    function refresh(): void {
      const now = performance.now();
      showFrames(now);
      showCard(now);
      window_.refresh();
    }

    // --- the maps --------------------------------------------------------------------------------------
    const marks = (): readonly FriendPlace[] => {
      const now = performance.now();
      const self = me.pose();
      const guide = zoneGuideOf(ctx.guide, me.zoneId);
      const shown = (at: { readonly x: number; readonly z: number }) =>
        (self && archBehindWhich(guide, self, at)) ?? at;
      return store.friends.flatMap((friend): FriendPlace[] => {
        const { entity, member, name, seat, sign } = friend;
        const look = { color: seatColor(seat), label: name };
        const place = placeOf(friend, now);
        const call = store.markOf(member, now);
        const at = place && shown(place);
        const callAt = call && shown(call);
        return [
          ...(callAt
            ? [
                {
                  ...look,
                  key: `call:${member}`,
                  sign: '!',
                  label: t('ui.party.call_line', { name, call: t('ui.party.call.here') }),
                  x: callAt.x,
                  z: callAt.z,
                  entity: null,
                  faded: false,
                },
              ]
            : []),
          ...(at
            ? [
                {
                  ...look,
                  key: `member:${member}`,
                  sign: initialOf(name),
                  x: at.x,
                  z: at.z,
                  // At an arch he is not where the state has him.
                  entity: at === place ? (entity ?? null) : null,
                  faded: sign === 'fell' || sign === 'lost',
                },
              ]
            : []),
        ];
      });
    };
    let onMaps = false;
    const showMaps = () => {
      if (onMaps === store.friends.length > 0) return;
      onMaps = !onMaps;
      nav.setFriends(onMaps ? marks : null);
    };

    const changed = () => {
      if (store.friends.length === 0) hiddenNotes.clear();
      showNames();
      showStep();
      showMaps();
      refresh();
    };

    // --- from outside ----------------------------------------------------------------------------------
    const stopRows = addPlayerMenuRows((name) => {
      if (name === character.name) return [];
      const friend = store.friends.find((one) => one.name === name);
      if (!friend)
        return hasRoom()
          ? [{ id: 'party_invite', label: t('ui.party.invite'), run: () => invite(name) }]
          : [];
      return optionsOf(friend, performance.now()).flatMap(({ action, off }) =>
        !off &&
        (action === 'help' || action === 'step' || action === 'step_end' || action === 'meet')
          ? [
              {
                id: `party_${action}`,
                label: t(`ui.party.${action}`),
                run: () => run(action, friend.member),
              },
            ]
          : [],
      );
    });
    setBlockQuestion((name) =>
      store.friends.some((one) => one.name === name) ? t('ui.party.block_question') : null,
    );
    const stopLines = onSystemLine(({ i18nKey, params }) => {
      if (!i18nKey.startsWith(OWN_LINES)) return;
      // Whatever became of an invitation, its row is free again.
      if (typeof params?.name === 'string' && i18nKey !== `${OWN_LINES}invited`)
        asked.delete(params.name);
      notice(i18nKey, params);
      window_.refresh();
    });
    const stopKey = bindPartyKey(window, {
      bindings: () => settings.get().controls.bindings,
      ready: ctx.ready,
      toggle: () => window_.toggle(),
      isTyping: isTypingTarget,
      isWidget: isKeyboardWidget,
    });
    refresh();

    return {
      windows: window_.part.windows!,
      escape: [
        {
          order: ESCAPE_ORDER.question,
          active: () => menu.member !== null,
          run: () => menu.close(),
        },
        ...window_.part.escape!,
      ],
      messages: {
        party_state: on(toPartyState, (message) => {
          const before = store.friends.length;
          store.state(message, performance.now());
          if (message.own) awaited = null;
          else memory.forget();
          // To whoever said yes just now: what the two of them have to do for it.
          if (begins && before === 0 && store.friends.length > 0) notice('ui.party.begun');
          if (store.friends.length > 0) begins = false;
          memory.keep(
            store.friends.map(({ name }) => name),
            Date.now(),
          );
          changed();
        }),
        party_invited: on(toPartyInvited, (message) => {
          const before = store.invite?.id;
          store.invited(message, performance.now());
          if (store.invite && store.invite.id !== before) audio.ui('menu_open');
          refresh();
        }),
        party_list: on(toPartyList, ({ people }) => {
          store.people = people;
          window_.refresh();
        }),
        party_called: on(toPartyCalled, (message) => {
          const { call, member } = message;
          const isOwn = member === store.own?.member;
          const friend = store.friend(member);
          if (!isOwn && !friend) return;
          store.called(message, performance.now(), (rules.calls?.mark_s ?? 0) * 1000);
          const words = t(`ui.party.call.${call}`);
          const entity = isOwn ? me.id : friend?.entity;
          if (entity != null) world?.showChatBubble(entity, words);
          journal({
            i18nKey: 'ui.party.call_line',
            params: { name: isOwn ? character.name : friend!.name, call: words },
          });
          refresh();
        }),
        party_loot: on(toPartyLoot, ({ itemId, member, qty }) => {
          const friend = store.friend(member);
          if (!friend) return;
          const item = itemDisplayName(items, itemId, t);
          journal({ i18nKey: 'ui.party.loot', params: { name: friend.name, item, qty } });
        }),
        party_rejected: on(toPartyRejected, ({ i18nKey, params, request }) => {
          if (request === 'invite' && lastAsked !== null) asked.delete(lastAsked);
          if (request === 'again') {
            // Nobody is brought together any more: the server has run for long, or they parted on another device.
            memory.forget();
            awaited = null;
          } else notice(i18nKey, params);
          window_.refresh();
        }),
      },
      selfReady() {
        store.entered(performance.now());
        menu.close();
      },
      roomChanged() {
        menu.close();
        window_.close();
        asked.clear();
      },
      levelChanged: refresh,
      frame(nowMs) {
        if (nowMs - lookedAtMs < LOOK_MS) return;
        lookedAtMs = nowMs;
        const now = performance.now();
        const { changed: over, ended } = store.check(now);
        if (ended) {
          const names = rules.meet || rules.calls ? memory.recall(Date.now()) : null;
          if (names && send('party_again', { names: [...names] })) {
            awaited = { names, untilMs: now + rules.again_s * 1000 };
            sayAgainAtMs = now + REFUSED_BY_MS;
          }
        }
        if (now >= sayAgainAtMs) {
          sayAgainAtMs = Infinity;
          if (awaited) notice('ui.party.again', { names: awaited.names.join(', ') });
        }
        for (const [name, untilMs] of asked) if (now >= untilMs) asked.delete(name);
        if (awaited && now >= awaited.untilMs) awaited = null;
        memory.keep(
          store.friends.map(({ name }) => name),
          Date.now(),
        );
        if (over || ended) changed();
        else refresh();
      },
      dispose() {
        stopRows();
        stopLines();
        setBlockQuestion(null);
        stopKey();
        window_.destroy();
        menu.destroy();
        nav.setFriends(null);
        world?.setFriends(new Map());
        setOwnStep(null);
        card.element.remove();
        entry.element.remove();
        takeOut?.();
        ownStepText.remove();
      },
    };
  },
});
