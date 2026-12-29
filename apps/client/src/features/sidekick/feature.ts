/**
 * D2 (docs/milestones/D2.md, docs/modules/client-companions.md, ADR 0100): the companion in the client. The server says what he does and where he is; his figure
 * (`render/companion`), his frame with what can be asked of him (`ui/companion`), what he says and when (`companions/talk.ts`) and „Uhni!“ (`companions/warning.ts`)
 * are here. While the content keeps companions asleep every message has its reader and nothing else exists; the same for whoever has not finished his quest.
 */
import { companionLineKey } from '@ronnage/content-schema';
import type { CompanionOrder } from '@ronnage/protocol';
import { bakedCompanionGuide, setHasCompanion } from '../../companions/companion-guide';
import { CompanionStore, isThere } from '../../companions/companion-store';
import { areasAt, mobsNear } from '../../companions/surroundings';
import {
  CompanionTalk,
  WORK,
  type CompanionAnswer,
  type TalkAround,
  type TalkFriend,
} from '../../companions/talk';
import { CompanionWarning } from '../../companions/warning';
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { ESCAPE_ORDER } from '../../host/parts';
import { DEVICE_STORAGE } from '../../host/tokens';
import {
  toCompanionBody,
  toCompanionBrought,
  toCompanionFood,
  toCompanionPebble,
  toCompanionRejected,
  toCompanionState,
} from '../../net/companion-messages';
import { bakedNpcGuide } from '../../npc/npc-guide';
import { followCompanion } from '../../npc/presence';
import { CompanionLayer } from '../../render/companion/companion-layer';
import { createCompanionFrame } from '../../ui/companion/companion-frame';
import { placeCompanion, type CompanionPlace } from '../../ui/companion/companion-place';
import {
  createCompanionMenu,
  wishesOf,
  type CompanionWish,
} from '../../ui/companion/companion-menu';
import { zoneGuideOf } from '../../world-guide';
import { PACE } from '../calm/public';
import { FIGHTS } from '../fights/public';
import { QUESTS_IN_TALK } from '../npc/public';
import { PARTY } from '../party/public';
import { createHush, SMALL_TALK } from '../passing/public';

/** What is around and the frame are looked at so often (ms). */
const LOOK_MS = 250;
/** `companion` once a second: a second wish waits for its turn. */
const ORDER_MS = 1_050;
/** Whoever fell is back on his feet for so long before that is worth a word: he may be brought elsewhere at once (ms). */
const RISEN_MS = 1_500;
/** The quest log is read so soon after the entry; whoever appears later was earned just now (ms). */
const OPENS_MS = 5_000;
/** „Uhni!“ stands only as long as it helps (s). */
const WARN_S = 1.8;
/** While he walks the picture moves, also when the character only stands there. */
const PACE_MS = 400;
/** Out of breath he speaks this near (m), at the latest so long after he turned up (ms). */
const HERE_M = 9;
const HERE_MS = 8_000;
/** A number whose bread landed so long ago belongs to nothing any more: the page was hidden (ms). */
const LATE_MS = 1_000;
/** The layout of the plates has found a place for his words by then, or none (ms). */
const ROOM_MS = 300;
/** Whoever gets up from his bench is drawn a moment later: so long his word waits for the place over his head (ms). */
const UP_MS = 1_000;

export const sidekickFeature = defineClientFeature({
  // Not `companions`: by that name it would pull `quests` and `people` before `skills`, and everybody keeps his place.
  id: 'sidekick',
  after: ['quests', 'people'],
  create(ctx) {
    const { around, audio, character, hud, me, nav, notice, send, settings, t, world } = ctx;
    const refused = on(toCompanionRejected, ({ i18nKey }: { i18nKey: string }) => notice(i18nKey));
    const guide = bakedCompanionGuide();
    const him = guide?.companions[0];
    const person = Object.values(bakedNpcGuide()?.zones ?? {})
      .flat()
      .find(({ id }) => id === him?.npc);
    if (!guide || !him || !person)
      return {
        messages: {
          companion_state: on(toCompanionState, () => undefined),
          companion_body: on(toCompanionBody, () => undefined),
          companion_pebble: on(toCompanionPebble, () => undefined),
          companion_food: on(toCompanionFood, () => undefined),
          companion_brought: on(toCompanionBrought, () => undefined),
          companion_rejected: refused,
        },
      };

    const { talk: rules } = guide;
    const store = new CompanionStore();
    const name = t(him.nameKey);
    const talk = new CompanionTalk(
      {
        ...{ lines: him.lines, rules, random: Math.random },
        foodWordsEveryS: guide.foodWordsEveryS,
        ...{ store: ctx.use(DEVICE_STORAGE), key: `ronnage.companion.v1.${character.id}` },
      },
      Date.now(),
    );
    const warning = new CompanionWarning(rules.warn_after_ms);
    const hush = createHush(ctx);
    const layer = world?.addLayer((one) => new CompanionLayer(one, { person })) ?? null;
    const stopPresence = followCompanion(him.npc, () => store.isAway || layer?.isSeen === true);

    // --- what he says -----------------------------------------------------------------------------------
    /** Until when words stand beside the frame. */
    let besideMs = 0;
    /** What he said last, over his head or there. */
    let words: { readonly text: string; readonly loud: boolean; readonly sinceMs: number } = {
      ...{ text: '', loud: false, sinceMs: 0 },
    };
    /** Until when it stands anywhere. */
    let wordsMs = 0;
    /** Until when words to a loaf stand: a pebble right behind it does not take them away. */
    let loafMs = 0;
    const mutedVoices = () => {
      const { muted, volume } = settings.get().audio.voice;
      return muted || volume === 0;
    };
    const wanted = () => settings.get().interface.companionWords;
    const isSilent = () => !wanted() || mutedVoices();
    /** Over his head, or beside his frame when nobody could read it there. */
    const show = (text: string, nowMs: number, loud = false) => {
      const showS = loud ? WARN_S : rules.show_s;
      ctx.find(SMALL_TALK)?.begin(showS, nowMs);
      const seen = layer?.say(text, showS, nowMs, loud) === true;
      words = { text, loud, sinceMs: nowMs };
      wordsMs = nowMs + showS * 1000;
      frame.say(seen ? null : text, loud);
      besideMs = seen ? 0 : wordsMs;
    };
    /** The plate with the words found no room after all: they go on beside his frame. */
    const showAside = (nowMs: number) => {
      if (besideMs > 0 || nowMs - words.sinceMs < ROOM_MS || !layer?.isUnread(nowMs)) return;
      layer.hush();
      frame.say(words.text, words.loud);
      besideMs = wordsMs;
    };
    const say = (line: { readonly id: string } | null) => {
      if (line) show(t(companionLineKey(him.id, line.id)), performance.now());
    };
    const quests = () => ctx.find(QUESTS_IN_TALK)?.store;
    const friend: TalkFriend = {
      get level() {
        return me.level;
      },
      isDone: (questId) => quests()?.isDone(questId) === true,
      isOpen: (questId) => quests()?.who()?.active.has(questId) === true,
    };
    /** „Uhni!“ still stands: it protects his friend, so no word to what he does with his hands takes it away. It is not said then, and may come another time. */
    const isWarning = (nowMs: number) => words.loud && nowMs < wordsMs;
    const reply = (kind: CompanionAnswer, refusal?: string) => {
      if (WORK.has(kind) && isWarning(performance.now())) return;
      if (!isSilent()) say(talk.answer(kind, friend, Date.now(), refusal));
    };
    /** A word he keeps until he can be seen: on his last metres after a way on foot, or getting up from his bench. */
    let kept: { readonly kind: 'on_foot' | 'whistled'; readonly sinceMs: number } | null = null;
    /** Ids of the creatures in sight. */
    const creatures = new Set<number>();
    const surroundings = (): TalkAround => {
      const at = me.pose() ?? { x: 0, z: 0 };
      const sky = world?.world.atmosphere.state();
      return {
        areas: areasAt(zoneGuideOf(ctx.guide, me.zoneId).areas, at),
        mobs: mobsNear(
          [...creatures].map((id) => around.mob(id)),
          at,
          rules.sight_m,
        ),
        weather: sky?.weather ?? null,
        hour: sky ? sky.timeOfDay * 24 : null,
      };
    };

    // --- something to eat ---------------------------------------------------------------------------------
    /** Bread on its way: the green number comes when it is caught. */
    let flying: { readonly amount: number; readonly atMs: number }[] = [];
    const caught = (amount: number) => {
      if (me.id !== null)
        world?.showFloatingText(me.id, t('ui.skills.float_heal', { amount }), 'heal');
    };
    const land = (nowMs: number) => {
      if (!flying.some(({ atMs }) => nowMs >= atMs)) return;
      for (const { amount, atMs } of flying)
        if (nowMs >= atMs && nowMs - atMs < LATE_MS) caught(amount);
      flying = flying.filter(({ atMs }) => nowMs < atMs);
    };

    // --- what happened to his friend ----------------------------------------------------------------------
    let level: number | null = null;
    let sits = false;
    let narrow = false;
    let fell = false;
    let risenMs: number | null = null;
    let busyMs = Number.NEGATIVE_INFINITY;
    let lookedMs = Number.NEGATIVE_INFINITY;
    /** Since when this connection is known: whoever has him learns it right behind. */
    let selfMs = performance.now();

    // --- his frame ----------------------------------------------------------------------------------------
    let waiting: CompanionOrder | null = null;
    let orderedMs = Number.NEGATIVE_INFINITY;
    const order = (wish: CompanionOrder) => {
      const nowMs = performance.now();
      if (nowMs - orderedMs < ORDER_MS) {
        waiting = wish;
        return;
      }
      waiting = null;
      if (send('companion', { do: wish })) orderedMs = nowMs;
      frame.setNew(false);
    };
    const run = (wish: CompanionWish) => {
      if (wish !== 'quiet' && wish !== 'talk') return order(wish);
      const now = settings.get();
      settings.set({ ...now, interface: { ...now.interface, companionWords: wish === 'talk' } });
      if (wish === 'talk' && mutedVoices()) notice('ui.companion.muted');
      if (wish === 'quiet') {
        layer?.hush();
        frame.say(null);
        wordsMs = 0;
      }
    };
    const openMenu = (viaPointer: boolean) => {
      if (menu.isOpen) return menu.close();
      if (!store.own) return;
      menu.open(wishesOf(store.own.mood, !wanted()), !viaPointer);
      frame.setMenu(true);
    };
    const frame = createCompanionFrame({
      t,
      name,
      npc: him.npc,
      whistle: () => order('whistle'),
      menu: openMenu,
    });
    const menu = createCompanionMenu({ t, name, run, closed: () => frame.setMenu(false) });
    frame.element.append(menu.element);
    let under: CompanionPlace | null = null;
    /** His frame has been on this page. */
    let isKnown = false;
    /** With a friend of the bond here he sits at home and cannot be called: his frame gives its place to theirs. */
    const hasCompany = () => ctx.find(PARTY)?.hasCompany() === true;
    let hadCompany = false;
    const refresh = (nowMs: number) => {
      const { own } = store;
      const company = hasCompany();
      if (company) menu.close();
      // His goodbye is read to the end first: where his plate has no room it stands beside the frame.
      if (!own || (company && nowMs >= wordsMs)) {
        if (!own) isKnown = false;
        menu.close();
        frame.say(null);
        besideMs = 0;
        under?.remove();
        under = null;
        return;
      }
      if (!under) {
        // He is what the quest was for, and the frame appears behind the window of the talk.
        if (!isKnown) frame.setNew(nowMs - selfMs > OPENS_MS);
        isKnown = true;
        under = placeCompanion(hud.element, frame.element);
      }
      if (him.keepsake !== undefined) layer?.setKeepsake(friend.isDone(him.keepsake));
      const { mood, refusal, watches } = own;
      frame.render({
        mood,
        wordsKey:
          mood === 'stays_out' && refusal !== undefined
            ? `ui.companion.stays.${refusal}`
            : watches
              ? 'ui.companion.watches'
              : `ui.companion.mood.${mood}`,
        pebble: store.hasPebble(nowMs),
      });
      const covered = under.look();
      frame.setCovered(covered);
      if (covered) menu.close();
      menu.update(wishesOf(mood, !wanted()));
    };

    /** From the character to where he is drawn, null = one of them is nowhere. */
    const metresToHim = () => {
      const [at, place] = [me.pose(), layer?.position()];
      return at && place ? Math.hypot(place.x - at.x, place.z - at.z) : null;
    };

    const look = (nowMs: number) => {
      refresh(nowMs);
      showAside(nowMs);
      if (besideMs > 0 && nowMs >= besideMs) {
        besideMs = 0;
        frame.say(null);
      }
      if (waiting && nowMs - orderedMs >= ORDER_MS) order(waiting);
      if (hush()) busyMs = nowMs;
      const wall = Date.now();
      if (narrow && !me.fighting) {
        narrow = false;
        if (!me.dead) talk.happened('narrow', wall);
      }
      const { own } = store;
      if (own?.mood !== 'with') {
        kept = null;
        return;
      }
      if (kept) {
        const { kind, sinceMs } = kept;
        const isUp = kind === 'whistled';
        const metres = metresToHim();
        const here = layer?.readable === true && metres !== null && (isUp || metres <= HERE_M);
        if (!here && nowMs - sinceMs < (isUp ? UP_MS : HERE_MS)) return;
        kept = null;
        return reply(kind);
      }
      if (fell && risenMs !== null && nowMs - risenMs >= RISEN_MS) {
        fell = false;
        risenMs = null;
        talk.happened('got_up', wall);
      }
      if (isSilent() || !talk.isDue(wall) || !layer?.readable) return;
      if (nowMs - busyMs < rules.calm_s * 1000 || ctx.find(SMALL_TALK)?.stands(nowMs)) return;
      say(talk.next(surroundings, friend, wall));
    };

    const warn = (nowMs: number) => {
      const at = me.pose();
      const fights = ctx.find(FIGHTS);
      const mark = at && !me.dead ? fights?.marks.warningAt(at.x, at.z, nowMs) : null;
      const metres = store.own?.mood === 'with' ? metresToHim() : null;
      const isNear = metres !== null && metres <= rules.sight_m;
      const quiet = !isNear || fights?.word() != null;
      if (warning.step(mark?.id ?? null, at, quiet, nowMs))
        show(t('ui.companion.warn'), nowMs, true);
    };

    nav.setCompanion(() => layer?.position() ?? null);

    return {
      messages: {
        companion_state: on(toCompanionState, (message) => {
          const nowMs = performance.now();
          const { answer, now } = store.apply(message, nowMs);
          setHasCompanion(now !== null);
          refresh(nowMs);
          if (store.isAway) layer?.expect();
          else fell = false;
          // Out of breath: he says it once he is here. Whoever fell hears of that instead.
          if (answer === 'on_foot') kept = fell ? null : { kind: answer, sinceMs: nowMs };
          else if (answer === 'whistled' && now?.mood === 'with') {
            kept = { kind: answer, sinceMs: nowMs };
          } else if (answer) reply(answer, now?.refusal);
          if (!isThere(now)) layer?.place(null, nowMs);
        }),
        companion_body: on(toCompanionBody, ({ body }) => {
          const nowMs = performance.now();
          if (body && !isThere(store.own)) return;
          layer?.place(body, nowMs);
          if (body?.moving) ctx.find(PACE)?.keep(PACE_MS);
        }),
        companion_pebble: on(toCompanionPebble, ({ target }) => {
          const nowMs = performance.now();
          store.threw(guide.pebbleEveryS * 1000, nowMs);
          refresh(nowMs);
          layer?.throwAt(target, around.mob(target));
          if (nowMs >= loafMs) reply('pebble');
        }),
        // K1: nobody else hears of it, so the number and the sound are here and not among the blows.
        companion_food: on(toCompanionFood, ({ amount, kind }) => {
          if (me.id === null) return;
          const flightS = layer?.throwAt(me.id, me.pose(), kind) ?? 0;
          audio.soundAt('food_throw', layer?.position() ?? null);
          if (flightS > 0) flying.push({ amount, atMs: performance.now() + flightS * 1000 });
          else caught(amount);
          reply(kind);
          if (kind === 'loaf') loafMs = wordsMs;
        }),
        companion_brought: on(toCompanionBrought, () => talk.happened('brings', Date.now())),
        companion_rejected: refused,
      },
      escape: [
        { order: ESCAPE_ORDER.question, active: () => menu.isOpen, run: () => menu.close() },
      ],
      bodyChanged(body) {
        if ('templateId' in body && !body.eventMob) creatures.add(body.id);
      },
      bodyGone: (id) => void creatures.delete(id),
      selfReady() {
        selfMs = performance.now();
        store.anew();
      },
      roomChanged() {
        creatures.clear();
        flying = [];
        menu.close();
        waiting = null;
      },
      selfChanged({ dead, hpPct, sitting }) {
        if (sitting && !sits && !dead) talk.happened('sits', Date.now());
        sits = sitting;
        if (dead) narrow = false;
        else if (me.fighting && hpPct > 0 && hpPct / 100 < rules.narrow_hp) narrow = true;
        if (dead) risenMs = null;
        else if (fell) risenMs ??= performance.now();
      },
      // He was not there: to whom should he say that nothing happened?
      died: () => void (fell = store.isAway),
      levelChanged(now) {
        if (level !== null && now > level) talk.happened('level', Date.now());
        level = now;
      },
      frame(nowMs) {
        land(nowMs);
        if (!store.own) return;
        warn(nowMs);
        // At once, or both would stand there for a moment and push the card and the chat down.
        if (hadCompany !== hasCompany()) {
          hadCompany = !hadCompany;
          refresh(nowMs);
        }
        if (nowMs - lookedMs < LOOK_MS) return;
        lookedMs = nowMs;
        look(nowMs);
      },
      dispose() {
        nav.setCompanion(null);
        setHasCompanion(false);
        stopPresence();
        menu.destroy();
        under?.remove();
        if (layer) world?.removeLayer(layer);
      },
    };
  },
});
