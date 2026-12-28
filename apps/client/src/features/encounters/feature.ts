/**
 * Fights that belong to one character (R2.4, docs/modules/client-encounters.md): the bowl that begins one, the banner, the fire in its
 * creature, the arena, the words of an end and the shimmer round others who fight. The creature itself and its blows come by the
 * ordinary messages. V1: a place that sleeps (`EncounterGuide.asleep`) is there for staff alone, as long as they are. It stands before `fights`, `people` and `strikes`: they ask it (`ENCOUNTERS`), it asks them only while the
 * world runs, or they would move in the order of the features. A content without encounters: only the store.
 */
import { isStaffRole } from '../../admin/admin-model';
import { isLampFight } from '../../answers/lamp';
import { toChatStatus } from '../../chat/chat-net';
import { bakedEncounterGuide } from '../../encounters/encounter-guide';
import {
  EncounterStore,
  OLD_NEWS_MS,
  type EncounterChange,
} from '../../encounters/encounter-store';
import {
  CABIN_RISES_MS,
  DREAM_FIGHT_KEYS,
  fightKindOf,
  isTrialKind,
  SHOAL_FIGHT_KEYS,
  TRIAL_FIGHT_KEYS,
  VOICE_KEY,
  WORD_SAID_KEY,
  type FightKind,
} from '../../encounters/fight-kind';
import { isOver, isWanted, waitsForThings } from '../../encounters/wanted';
import { defineClientFeature } from '../../host/context';
import { endsWalk } from '../../host/intents';
import { on } from '../../host/messages';
import { KEY_ORDER } from '../../host/parts';
import { PEOPLE } from '../../host/tokens';
import { metresTo, SpotVisit, type Spot } from '../../input/spot-visit';
import {
  toEncounterFighters,
  toEncounterRejected,
  toEncounterState,
} from '../../net/encounter-messages';
import { renderCatalog } from '../../render/assets/catalog';
import { EncounterStage, type BowlLook } from '../../render/encounters';
import { emberOf, forgetEmbers, holdBowl, setEmber } from '../../render/figures/ember-state';
import { mirroredNow } from '../../render/figures/mirror-state';
import { PICK_IDS } from '../../render/pick-ids';
import { createEncounterBanner } from '../../ui/encounter-banner';
import {
  ENCOUNTER_KEYS,
  encounterBannerView,
  encounterRefusalKey,
  LAMP_FIGHT_KEYS,
} from '../../ui/encounter-banner-model';
import { EVENT_BANNER_PLACE } from '../events/public';
import { FINALES } from '../../ui/quests/completion';
import { FIGHTS } from '../fights/public';
import { NPC_TALK, QUESTS_IN_TALK } from '../npc/public';
import { ANSWERS } from '../answers/public';
import { TRIALS } from '../trials/public';
import { ENCOUNTERS } from './public';

/** He kneels so long when nobody says how long he is staggered (ms): his broken cast is told by its end alone. */
const KNEELS_MS = 3_000;

/** The beacon over the arena burns turquoise for whoever lit it (`render/quest-world.ts`). */
const BEACON_QUEST = 'quest.black_watch';

/** The way up to a bowl begins so near (m): there its creature is got ready, before anybody looks into the fire. */
const EXPECTED_M = 90;

/** P3, P4: what the beginning and every new phase look and sound like, and the end. */
const SHOAL_NEWS = {
  cabin: { moment: 'skill.home_claw', sound: 'stones_land', won: 'quest_progress' },
  stone: { moment: 'skill.word_splash', sound: 'gate_wake', won: 'choir' },
} as const;
const HURRIED: Readonly<Record<FightKind, 'flame_rise' | 'charge' | 'choir'>> = {
  ...{
    fire: 'flame_rise',
    shadow: 'flame_rise',
    cabin: 'charge',
    stone: 'choir',
    dream: 'flame_rise',
    armour: 'charge',
    stag: 'choir',
  },
};

/**
 * HN, PV1: what the beginning and every new phase look and sound like. Neither is a fire: tin throws dust and rattles, stone cracks. Beaten both kneel there for as long as the
 * server keeps them (ms, `balance.spawn.corpse_s`), then they stand on their place again.
 */
const TRIAL_NEWS = {
  armour: { moment: 'skill.nobody_stamp', sound: 'shield_knock', won: 'bell' },
  stag: { moment: 'skill.stag_stomp', sound: 'stones_land', won: 'choir' },
} as const;
const TRIAL_HOME_MS = 3_950;

/** V1: a dream begins, burns and goes out like the fire of the bowl, in words of its own. */
const fireKeys = (kind: FightKind) => (kind === 'dream' ? DREAM_FIGHT_KEYS : ENCOUNTER_KEYS);

interface Bowl extends Spot {
  readonly index: number;
}

export const encountersFeature = defineClientFeature({
  id: 'encounters',
  after: ['events', 'quests'],
  create(ctx) {
    const { around, audio, find, journal, me, notice, provide, send, t, walk, world } = ctx;
    const store = new EncounterStore();
    provide(ENCOUNTERS, store);
    const guide = bakedEncounterGuide();
    const refusalKey = (refused: Parameters<typeof encounterRefusalKey>[1]) =>
      encounterRefusalKey(guide, refused, (key) => t(key) !== key);
    const messages = {
      encounter_state: on(toEncounterState, (state) => store.state(state, performance.now())),
      encounter_fighters: on(toEncounterFighters, (message) => store.fighters(message)),
      encounter_rejected: on(toEncounterRejected, (refused) => notice(refusalKey(refused))),
    };
    const clear = () => store.clear();
    if (guide.length === 0) return { messages, selfReady: clear, roomChanged: clear };

    const log = find(QUESTS_IN_TALK)?.store;
    const people = find(PEOPLE);
    const place = find(EVENT_BANNER_PLACE);
    const fade = renderCatalog()?.visuals.characters.people?.fade;
    const calm =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const banner = createEncounterBanner(t);
    place?.mount(banner);
    let bowls: readonly Bowl[] = [];
    let selfAtMs = Number.NEGATIVE_INFINITY;
    const isOld = () => performance.now() - selfAtMs < OLD_NEWS_MS;
    /** The creature that comes out of the fire now, until it was seen to. */
    let rising: number | null = null;
    /** The spark that will be left of him: of which fight, where and when. */
    let spark: {
      readonly id: string;
      readonly x: number;
      readonly z: number;
      readonly atMs: number;
    } | null = null;
    /** What the log last said of each bowl. */
    const looks = new Map<string, BowlLook>();

    /** What each bowl shows now. */
    const shownLooks = new Map<string, BowlLook>();
    /** Something was still to be laid into one when the log last spoke. */
    let owed: ReadonlySet<string> = new Set();

    /** R3: a fight at the old lamp: the own second shadow, not the fire of the bowl. */
    const isShadow = (id: string | undefined) => isLampFight(guide.find((one) => one.id === id));
    /** P3, P4: what the fight is about: a fire, a shadow, a cabin or a stone. */
    const kindOf = (id: string | undefined) => fightKindOf(guide.find((one) => one.id === id));

    /** V1: these are there for staff alone; the server asks the database at every start, here the role only says whether to show them. */
    const asleep: ReadonlySet<string> = new Set(guide.flatMap((one) => (one.asleep ? one.id : [])));
    let isStaff = false;
    const wants = (id: string) => (asleep.has(id) ? isStaff : isWanted(log, id));
    const calls = (id: string) => store.own() === null && spark === null && wants(id);
    const lookOf = (id: string): BowlLook => {
      // He is out there, also while he goes out.
      if (store.own()?.id === id || spark?.id === id) return 'empty';
      // HN, PV1: two of them stand on the same ground: while one fights nothing of the other is there.
      if (asleep.has(id)) return isStaff && !store.own() && !spark ? 'calling' : 'low';
      // A closed log (a quick return, an answer got lost) knows nothing: the bowl stays as it was.
      if (log?.who() === null) return looks.get(id) ?? 'low';
      const look = isWanted(log, id)
        ? 'calling'
        : waitsForThings(log, id)
          ? 'empty'
          : isOver(log, id)
            ? 'quiet'
            : 'low';
      looks.set(id, look);
      return look;
    };

    const visit = new SpotVisit<Bowl>({
      self: () => me.pose(),
      grid: () => walk.grid(),
      moveTo: (x, z) => walk.to(x, z),
      use: ({ id }) => {
        walk.halt();
        return send('encounter_start', { id });
      },
    });
    const atHand = (): Bowl | null => {
      const self = me.pose();
      if (!self || me.dead || me.fighting || world?.questKeyFree() !== true) return null;
      return (
        bowls.find((bowl) => metresTo(bowl, self) <= bowl.useRadiusM && calls(bowl.id)) ?? null
      );
    };
    const stage =
      world?.addLayer(
        (layers) =>
          new EncounterStage(layers, {
            label(one) {
              const kind = fightKindOf(one);
              if (kind === 'dream') return t(DREAM_FIGHT_KEYS.start);
              if (isTrialKind(kind)) return t(TRIAL_FIGHT_KEYS[kind].start);
              return t(
                kind === 'cabin' || kind === 'stone'
                  ? SHOAL_FIGHT_KEYS[kind].start
                  : ENCOUNTER_KEYS.start,
              );
            },
            own(nowMs) {
              const own = store.own();
              if (!own) return null;
              const mob = around.mob(own.mob);
              const health = (mob?.hpPct ?? 100) / 100;
              return { fightInMs: own.fightsAtMs - nowMs, health, isThere: mob !== null };
            },
            atHand: () => atHand()?.index ?? null,
            fighters: () =>
              store.others().flatMap((id) => {
                const player = around.player(id);
                return player && !player.dead ? [{ id, x: player.x, z: player.z }] : [];
              }),
            guardian() {
              // R3, P3, P4: a shadow, a crab or a stone is no fire.
              const own = store.own();
              const id = own && kindOf(own.id) === 'fire' ? own.mob : undefined;
              const body = id === undefined ? null : around.mob(id);
              return body && !body.dead ? { id: body.id, x: body.x, z: body.z } : null;
            },
            calm,
          }),
      ) ?? null;
    const freePeople = people?.addThingAtHand(() => atHand() !== null);

    /** The fire turned quiet before the eyes of the character: the greatest moment of the story, and of every fight after it. */
    const release = (bowl: Bowl, things: boolean) => {
      const kind = kindOf(bowl.id);
      if (kind === 'cabin') return;
      if (kind === 'stone') {
        if (!things) return;
        // The best second of all of it is silent: the sea comes and stops at the feet (`render/encounters/word-water.ts`).
        stage?.release(bowl.id);
        const at = calm ? me.pose() : null;
        if (at) world?.showMomentAt('awaken', at.x, at.z);
        journal({ i18nKey: WORD_SAID_KEY });
        return;
      }
      stage?.release(bowl.id);
      world?.showMomentAt('awaken', bowl.x, bowl.z);
      audio.soundAt('gate_wake', bowl);
      if (!things) return;
      notice(ENCOUNTER_KEYS.laid);
      journal({ i18nKey: ENCOUNTER_KEYS.laid });
    };
    const showBowls = () => {
      for (const bowl of bowls) {
        const { id } = bowl;
        const before = shownLooks.get(id);
        const look = lookOf(id);
        shownLooks.set(id, look);
        stage?.setBowl(id, look, isOld());
        if (look === 'quiet' && before === 'empty' && !isOld()) release(bowl, owed.has(id));
      }
      if (log?.who() !== null)
        owed = new Set(bowls.filter(({ id }) => waitsForThings(log, id)).map(({ id }) => id));
      const { walkingTo } = visit;
      if (walkingTo && !calls(walkingTo.id)) visit.cancel();
    };
    /**
     * The end of the story is read over the world, not over the rows of a talk, whose words are of yesterday already; whoever speaks to him
     * again hears the new ones.
     */
    const endings = Object.keys(FINALES);
    let told: ReadonlySet<string> | null = null;
    const endTalk = () => {
      if (!log || log.who() === null) return;
      const done = new Set(endings.filter((id) => log.isDone(id)));
      const isNew = told !== null && [...done].some((id) => !told!.has(id));
      told = done;
      // The talk itself still hears of the hand-in in this very moment.
      if (isNew && !isOld()) queueMicrotask(() => find(NPC_TALK)?.close());
    };
    /** The beacon burns like the fire below it. With every word of the log the quests light it again (`render/quest-world.ts`). */
    let embered = false;
    let logSpoke = false;
    const stopLog = log?.subscribe(() => {
      logSpoke = true;
      showBowls();
      endTalk();
    });

    /** Where the creature of a fight is now. */
    const bodyOf = (id: number) => around.mob(id);
    const showAt = (id: number, moment: 'flame_rise' | 'flame_phase') => {
      const body = bodyOf(id);
      const kind = kindOf(store.own()?.id);
      if (isTrialKind(kind)) {
        if (body) world?.showMomentAt(TRIAL_NEWS[kind].moment, body.x, body.z, body.heading);
        audio.soundAt(TRIAL_NEWS[kind].sound, body ? { x: body.x, z: body.z } : null);
        return;
      }
      if (kind === 'cabin' || kind === 'stone') {
        if (body) world?.showMomentAt(SHOAL_NEWS[kind].moment, body.x, body.z, body.heading);
        audio.soundAt(SHOAL_NEWS[kind].sound, body ? { x: body.x, z: body.z } : null);
        return;
      }
      const shadow = kind === 'shadow';
      // V1: no runes call a dream, the ground only breaks open.
      const look = shadow ? 'blink_in' : kind === 'dream' ? 'flame_phase' : moment;
      if (body) world?.showMomentAt(look, body.x, body.z, body.heading);
      audio.soundAt(shadow ? 'smoke' : 'flame_rise', body ? { x: body.x, z: body.z } : null);
    };

    /** He may come into sight a moment after the fight began. */
    const rise = () => {
      if (rising === null || !bodyOf(rising)) return;
      showAt(rising, 'flame_rise');
      rising = null;
    };

    const stopFight = store.changed((change: EncounterChange, fight) => {
      const nowMs = performance.now();
      const { fightsAtMs, phase, phases } = fight;
      const heat = phases > 1 ? (phase - 1) / (phases - 1) : 0;
      switch (change) {
        case 'began': {
          nameBar(around.targetId);
          forgetEmbers();
          const rises = fightsAtMs > nowMs;
          const comesAtMs = kindOf(fight.id) === 'cabin' ? fightsAtMs - CABIN_RISES_MS : nowMs;
          setEmber(fight.mob, { heat, risesAtMs: rises ? comesAtMs : null });
          if (rises) rising = fight.mob;
          rise();
          break;
        }
        case 'told':
          // Whoever comes back into his own fight finds him standing.
          setEmber(fight.mob, { heat });
          break;
        case 'phase':
          setEmber(fight.mob, { heat });
          showAt(fight.mob, 'flame_phase');
          break;
        case 'hurried':
          audio.soundAt(HURRIED[kindOf(fight.id)], bodyOf(fight.mob));
          break;
        default: {
          const body = bodyOf(fight.mob);
          const kind = kindOf(fight.id);
          if (isTrialKind(kind)) {
            const { results } = TRIAL_FIGHT_KEYS[kind];
            const homeMs = nowMs + (change === 'won' && body ? TRIAL_HOME_MS : 0);
            if (change === 'won') {
              journal({ i18nKey: results.won });
              audio.soundAt(TRIAL_NEWS[kind].won, body);
              if (body) spark = { id: fight.id, x: body.x, z: body.z, atMs: homeMs };
              else notice(results.won);
            } else {
              forgetEmbers();
              if (body) world?.showMomentAt(TRIAL_NEWS[kind].moment, body.x, body.z);
              audio.soundAt(TRIAL_NEWS[kind].sound, body);
              notice(results[change]);
            }
          } else if (kind === 'cabin' || kind === 'stone') {
            if (change === 'won') journal({ i18nKey: SHOAL_FIGHT_KEYS[kind].results.won });
            else forgetEmbers();
            if (body) world?.showMomentAt(SHOAL_NEWS[kind].moment, body.x, body.z);
            audio.soundAt(change === 'won' ? SHOAL_NEWS[kind].won : 'smoke', body);
            notice(SHOAL_FIGHT_KEYS[kind].results[change]);
          } else if (isShadow(fight.id)) {
            // Beaten it kneels, says the other half and lies down; the words come once it has.
            const outMs = change === 'won' && body ? (fade?.kneel_s ?? 0) * 1000 : 0;
            if (change !== 'won') forgetEmbers();
            if (body) world?.showMomentAt('blink_out', body.x, body.z);
            audio.soundAt('smoke', body);
            shadowEnd = { key: LAMP_FIGHT_KEYS.results[change], atMs: nowMs + outMs };
          } else if (change === 'won') {
            const outMs = ((fade?.kneel_s ?? 0) + (fade?.out_s ?? 0)) * 1000;
            if (body) {
              spark = { id: fight.id, x: body.x, z: body.z, atMs: nowMs + outMs };
              if (kind !== 'dream') holdBowl(spark.atMs);
            }
            audio.soundAt('flame_out', body);
            journal({ i18nKey: fireKeys(kind).results.won });
            // His last words first: the notice comes with the spark.
            if (!body) notice(fireKeys(kind).results.won);
          } else {
            // He is gone at once: the fire falls back into the bowl.
            if (body) world?.showMomentAt('flame_phase', body.x, body.z);
            forgetEmbers();
            notice(fireKeys(kind).results[change]);
          }
        }
      }
      const news = change === 'began' || change === 'phase' || change === 'hurried';
      stage?.setArena(store.own()?.id ?? null, store.own() ? heat : 0, news);
      showBowls();
      showBanner(nowMs);
    });

    /** R3: how the fight against the own shadow ended, until it is said. */
    let shadowEnd: { readonly key: string; readonly atMs: number } | null = null;
    /** Asked when it is said: the log has heard of the fight by then. */
    const wonKey = () => {
      const lamp = guide.filter(isLampFight);
      if (lamp.some(({ id }) => isWanted(log, id))) return LAMP_FIGHT_KEYS.results.won;
      const isAnswered = (find(ANSWERS)?.state()?.answer ?? null) !== null;
      return isAnswered || lamp.some(({ freeAfter }) => freeAfter && log?.isDone(freeAfter))
        ? LAMP_FIGHT_KEYS.wonAgain
        : LAMP_FIGHT_KEYS.wonBoth;
    };
    let shown = false;
    const showBanner = (nowMs: number) => {
      const own = store.own();
      const gold = own !== null && find(FIGHTS)?.casts.of(own.mob, nowMs)?.interruptible === true;
      const branch = find(ANSWERS)?.branchNow()?.id ?? null;
      const tips = find(TRIALS)?.tips(nowMs);
      banner.show(encounterBannerView(own, guide, gold, nowMs, branch, tips));
      if (banner.shown === shown) return;
      shown = banner.shown;
      place?.changed();
    };

    let stopBroken: (() => void) | null = null;
    /** `fights` stands behind this feature: it is there once the world runs. */
    const listen = () => {
      stopBroken ??=
        find(FIGHTS)?.casts.broken((id) => {
          if (id === store.own()?.mob)
            setEmber(id, { kneelsUntilMs: performance.now() + KNEELS_MS });
        }) ?? null;
    };

    /** Who may come out of a fire near the character, once somebody asks for it; the picture must not stop when he does. */
    let expected = '';
    let dressed = '';
    const expect = () => {
      const self = me.pose();
      const own = store.own()?.id;
      const soon = guide.filter(({ freeAfter, id, object, zone }) => {
        if (self === null || zone !== me.zoneId) return false;
        if (metresTo(object, self) > EXPECTED_M) return false;
        // R3: once won, or after its quest, a fight may be tried again at any time.
        const isFree = freeAfter !== undefined && (log?.isDone(freeAfter) || isOver(log, id));
        return id === own || isFree || wants(id);
      });
      const mobs = soon.map(({ mob }) => mob);
      // R3: a shadow wears what the character wears, so other clothes are another body.
      const like = soon.some(isLampFight) ? mirroredNow() : null;
      const looks = like ? [like.worn, like.weapon, like.offhand].join() : '';
      if (mobs.join() === expected && looks === dressed) return;
      if (looks !== dressed && expected !== '' && mobs.length > 0)
        world?.expectPeople('encounters', []);
      [expected, dressed] = [mobs.join(), looks];
      world?.expectPeople('encounters', mobs);
    };

    const forget = () => {
      expected = '';
      shownLooks.clear();
      owed = new Set();
      told = null;
      visit.cancel();
      store.clear(performance.now());
      forgetEmbers();
      holdBowl(0);
      spark = null;
      shadowEnd = null;
      rising = null;
      stage?.setArena(null);
      showBanner(performance.now());
    };

    /** While he feeds the fire, and until it is quiet, the beacon over them burns like it. */
    const showBeacon = () => {
      const ember = [...shownLooks].some(([id, look]) => look === 'empty' && kindOf(id) === 'fire');
      if (ember && (!embered || logSpoke)) world?.setBeacon(false);
      else if (!ember && embered) world?.setBeacon(log?.isDone(BEACON_QUEST) === true);
      [embered, logSpoke] = [ember, false];
    };

    /** P4: a stone has no health, only a voice. */
    let named = false;
    const nameBar = (id: number | null) => {
      const own = store.own();
      const isStone = own !== null && own.mob === id && kindOf(own.id) === 'stone';
      if (isStone === named) return;
      named = isStone;
      ctx.hud.combat.setTargetBarName(isStone ? t(VOICE_KEY) : null);
    };

    /** The core has read it first. A role that is lost takes the place away at once. */
    const chat_status = on(toChatStatus, ({ role }) => {
      if (isStaffRole(role) === isStaff) return;
      isStaff = isStaffRole(role);
      showBowls();
    });

    return {
      // Nobody asks for the role where nothing sleeps.
      messages: asleep.size > 0 ? { ...messages, chat_status } : messages,
      targetChanged: nameBar,
      hears: {
        // The server says how long he is on his knees, once he is the target.
        effects({ entity, list }) {
          if (entity !== store.own()?.mob) return;
          const nowMs = performance.now();
          const down = list.filter(({ stagger }) => stagger === true);
          const longest = Math.max(0, ...down.map(({ remainingMs }) => remainingMs));
          if (longest > 0 || emberOf(entity).kneelsUntilMs - nowMs < KNEELS_MS - 500)
            setEmber(entity, { kneelsUntilMs: longest > 0 ? nowMs + longest : 0 });
        },
      },
      picks: {
        // The lamp has a card of its own (`features/lamp`).
        owns: (pickId) => bowls.some(({ index }) => index === PICK_IDS.encounter.indexOf(pickId)),
        interact(pickId) {
          const bowl = bowls.find(({ index }) => index === PICK_IDS.encounter.indexOf(pickId));
          if (!bowl || me.dead || !calls(bowl.id)) return;
          if (me.fighting)
            notice(
              refusalKey({
                id: bowl.id,
                reason: 'in_combat',
                i18nKey: 'error.encounter_in_combat',
              }),
            );
          else visit.interact(bowl, performance.now());
        },
      },
      keys: [
        {
          order: KEY_ORDER.encounter,
          offer() {
            const bowl = atHand();
            return bowl && { take: () => visit.interact(bowl, performance.now()), at: bowl };
          },
        },
      ],
      bodyChanged(body) {
        if (body.id === rising) rise();
      },
      otherIntent(kind) {
        if (endsWalk(kind)) visit.cancel();
      },
      selfReady() {
        selfAtMs = performance.now();
        forget();
        showBowls();
      },
      roomChanged() {
        // It is told anew in the next room.
        isStaff = false;
        forget();
      },
      zoneChanged() {
        const own = guide.flatMap((one, index) =>
          one.zone === me.zoneId ? [{ guide: one, index }] : [],
        );
        bowls = own
          .filter(({ guide: one }) => !isLampFight(one))
          .map(({ guide: { id, object }, index }) => ({
            ...{ id, index, x: object.x, z: object.z },
            useRadiusM: object.useRadiusM,
          }));
        stage?.setEncounters(own);
        showBowls();
      },
      died: () => visit.cancel(),
      frame(nowMs) {
        listen();
        expect();
        visit.update(nowMs);
        showBanner(nowMs);
        showBeacon();
        if (shadowEnd && shadowEnd.atMs <= nowMs) {
          notice(shadowEnd.key === LAMP_FIGHT_KEYS.results.won ? wonKey() : shadowEnd.key);
          shadowEnd = null;
        }
        if (!spark || spark.atMs > nowMs) return;
        const { id, x, z } = spark;
        spark = null;
        showBowls();
        const kind = kindOf(id);
        // HN, PV1: his last words were read, and he stands on his place again.
        if (isTrialKind(kind)) return notice(TRIAL_FIGHT_KEYS[kind].results.won);
        world?.showMomentAt('flame_out', x, z);
        notice(fireKeys(kind).results.won);
      },
      dispose() {
        stopFight();
        stopLog?.();
        stopBroken?.();
        freePeople?.();
        forgetEmbers();
        holdBowl(0);
        if (stage) world?.removeLayer(stage);
      },
    };
  },
});
