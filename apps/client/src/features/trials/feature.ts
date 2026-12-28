/**
 * HN „Nikdo“ and PV1 „Naslouchač“ (docs/modules/client-encounters.md „Zkoušky“, ADR 0103): the rules of the own fight that a hand has to know: the silence on the screen and the hands that
 * the client takes off for the player before it begins, ropes to pull, lamps and halberds in the world, the skin that opens. The fight itself, its banner and its end
 * belong to `encounters`, whose store is followed here. A content without such a fight: nothing is made and nothing listens.
 */
import type { EncounterGuide, FxMoment } from '@ronnage/content-schema';
import { bakedEncounterGuide } from '../../encounters/encounter-guide';
import type { OwnEncounter } from '../../encounters/encounter-store';
import { fightKindOf, isTrialKind } from '../../encounters/fight-kind';
import { WALL_SKILL } from '../../encounters/trial-mobs';
import { defineClientFeature } from '../../host/context';
import { endsWalk } from '../../host/intents';
import { KEY_ORDER } from '../../host/parts';
import { AIM, DEVICE_STORAGE, PEOPLE, QUEST_CASTING, STEERING } from '../../host/tokens';
import { handsOff } from '../../input/hands-off';
import { worldStick } from '../../input/touch-stick';
import { forgetSkins, setSkin, skinOf } from '../../render/figures/skin-state';
import { setEmber } from '../../render/figures/ember-state';
import { PICK_IDS } from '../../render/pick-ids';
import { ROPE_LABEL_M, TrialStage, type HalberdRow } from '../../render/trials';
import { NO_TIPS, TRIAL_KEYS } from '../../ui/trials/banner';
import { createSilenceScreen } from '../../ui/trials/silence';
import { ENCOUNTERS } from '../encounters/public';
import { FIGHTS } from '../fights/public';
import { TRIALS } from './public';
import { SilenceRecord, TrialWords } from './record';
import { RopeVisit } from './rope-visit';

const LAMP = 'skill.nobody_lamp';
/** Before anything of this creature was hurt so many blows only rang: then the tin says why. */
const RINGS = 4;
/** So long the banner says that a mark shut the skin (ms). */
const SHUT_SAID_MS = 4_000;
/** The hands are taken off so much earlier than the measured way to the server needs (ms): a tick of the server. */
const TICK_MS = 120;
/** So long after its end a silence nobody has ended is over (ms). */
const LOST_MS = 1_000;
/** So long after its blow a row of halberds is still drawn (ms). */
const ROW_GONE_MS = 1_500;
/** „Ruce pryč.“ stays so long after it began to listen (ms): then one looks at him, not at a word. */
const WORD_STAYS_MS = 400;
/** A rope that slips is worth a word this near to one (m). */
const AT_ROPE_M = 2.5;
/** The own figure is drawn a little ahead of the server (m). */
const HAND_MARGIN_M = 0.1;

type Drops = NonNullable<EncounterGuide['drops']>;
type Place = Drops['places'][number];

export const trialsFeature = defineClientFeature({
  id: 'trials',
  after: ['encounters', 'quests'],
  create(ctx) {
    const { around, audio, character, find, hud, intents, journal, me, notice, provide } = ctx;
    const { send, t, use, walk, world } = ctx;
    const guide = bakedEncounterGuide().filter((one) => isTrialKind(fightKindOf(one)));
    const encounters = find(ENCOUNTERS);
    if (guide.length === 0 || !encounters) return {};

    const steering = use(STEERING);
    const casting = use(QUEST_CASTING);
    const aim = use(AIM);
    const words = new TrialWords(use(DEVICE_STORAGE), character.id);
    const record = new SilenceRecord();
    const screen = createSilenceScreen(t);
    hud.element.append(screen.element);
    const calm =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const guideOf = (fight: OwnEncounter | null) =>
      fight && guide.find(({ id }) => id === fight.id);
    /** The own fight, when it is one of these. */
    const own = () => {
      const fight = encounters.own();
      const its = guideOf(fight);
      return fight && its ? { fight, guide: its } : null;
    };
    const roundTripMs = () => find(FIGHTS)?.roundTripMs() ?? 0;

    // --- the silence -------------------------------------------------------------------------------------
    /** The one that goes on; `silences` counts them, so that each is one of the three with a word. */
    let hushed = false;
    let silences = 0;
    /** Keys that are still held count again afterwards; the stick has to come down anew. */
    let letGo = false;
    /** „Ruce pryč.“ stands there. */
    let calledOff = false;
    const takeHandsOff = () => {
      if (worldStick.held) worldStick.release();
      if (!steering.active) return;
      steering.release();
      letGo = true;
    };
    const endHush = (now: boolean) => {
      if (!hushed) return;
      [hushed, calledOff] = [false, false];
      handsOff.now = false;
      audio.setSilence(false);
      screen.open(now);
      if (letGo) steering.resume();
      letGo = false;
    };
    const followHush = (nowMs: number) => {
      const fight = own();
      const hush = fight?.fight.rules.hush ?? null;
      // The last: the server never said how it ended (a hidden page, a lost word).
      if (!fight || !hush || me.dead || nowMs > hush.endsAtMs + LOST_MS) return endHush(true);
      const { fadeMs, listenMs } = fight.guide.hush ?? { fadeMs: 2000, listenMs: 2500 };
      if (!hushed) {
        hushed = true;
        silences += 1;
        audio.setSilence(true);
      }
      // Whatever goes out now arrives when he listens already.
      const offAtMs = hush.listensAtMs - roundTripMs();
      if (nowMs < offAtMs) {
        const lastsMs = Math.max(fadeMs - roundTripMs(), 1);
        screen.show('closes', lastsMs, offAtMs - nowMs);
      } else {
        const lastsMs = listenMs + roundTripMs();
        const leftMs = hush.endsAtMs - nowMs;
        screen.show(hush.loud === null ? 'listens' : 'loud', lastsMs, leftMs);
      }
      if (nowMs >= hush.listensAtMs + WORD_STAYS_MS && calledOff) {
        calledOff = false;
        screen.silent();
      }
      handsOff.now = nowMs >= offAtMs - TICK_MS;
      // From here to the first moment in which he listens nobody can mean a step: it would only be loud.
      if (handsOff.now && nowMs < hush.listensAtMs) takeHandsOff();
    };

    // --- ropes -------------------------------------------------------------------------------------------
    let visit = new RopeVisit(0);
    /** Lamps that fall, the oldest first: `hit` and `missed` do not say which. */
    let falling: Place[] = [];
    let rows: HalberdRow[] = [];
    let shutAtMs = Number.NEGATIVE_INFINITY;
    let rings = 0;
    const placesNow = (): readonly Place[] => own()?.guide.drops?.places ?? [];
    const pulledNow = (nowMs = performance.now()): number | null => {
      const id = casting.objectAt(nowMs);
      const index = id === null ? -1 : placesNow().findIndex((place) => place.id === id);
      return index < 0 ? null : index;
    };
    for (const { drops } of guide)
      for (const { id } of drops?.places ?? []) casting.name(id, () => t(TRIAL_KEYS.pulling));

    /** It hangs there, and no mark has shaken the hands. */
    const isReady = (index: number, nowMs: number) => {
      const { fight } = own() ?? {};
      const drop = fight?.rules.drops[index];
      if (!fight || !drop) return false;
      return nowMs >= Math.max(drop.readyAtMs, fight.rules.slippedUntilMs, fight.fightsAtMs);
    };
    /** An attack that is announced lies over it: nobody is sent there now. */
    const isBarred = ({ rope }: Place, nowMs: number) =>
      (find(FIGHTS)?.marks.warningAt(rope.x, rope.z, nowMs) ?? null) !== null;
    const areWallsOut = () => rows.some(({ struckAtMs }) => struckAtMs === null);
    const metresTo = ({ rope }: Place) => {
      const self = me.pose();
      return self ? Math.hypot(rope.x - self.x, rope.z - self.z) : Number.POSITIVE_INFINITY;
    };
    const reachM = () => (own()?.guide.drops?.useRadiusM ?? 0) - HAND_MARGIN_M;
    /** The nearest rope that can be pulled now, from as far as its plate shows: here the key may lead him away from the creature, it is what the fight wants. */
    const ropeInSight = (): number | null => {
      const nowMs = performance.now();
      if (me.dead || pulledNow(nowMs) !== null || world?.questKeyFree() !== true) return null;
      let best: number | null = null;
      let bestM = ROPE_LABEL_M;
      for (const [i, place] of placesNow().entries()) {
        const metres = metresTo(place);
        if (metres <= bestM && isReady(i, nowMs) && !isBarred(place, nowMs))
          [best, bestM] = [i, metres];
      }
      return best;
    };
    const offerRope = (index: number | null) => {
      const rope = index === null ? undefined : placesNow()[index]?.rope;
      return rope && index !== null ? { take: () => interact(index), at: rope } : null;
    };
    /**
     * No `stop` before it: the server halts him. It is an own intent with a number: the attack goes on afterwards under it, whatever was refused before. At a rope
     * nobody can pull now it is only a question, and what he does goes on.
     */
    const pull = (place: Place) => {
      const nowMs = performance.now();
      const use = (seq: number) => send('quest_use', { objectId: place.id, seq });
      const isSent = isReady(placesNow().indexOf(place), nowMs)
        ? intents.start('approach', use) !== null
        : send('quest_use', { objectId: place.id });
      if (isSent) visit.sent(nowMs);
    };
    const interact = (index: number) => {
      const place = placesNow()[index];
      if (!place || me.dead || pulledNow() !== null) return;
      const plan = visit.plan(metresTo(place), performance.now());
      if (plan === 'use') pull(place);
      // The walk is an own intent like any other and forgets the one before it, so this one comes after.
      else if (plan === 'walk' && walk.to(place.rope.x, place.rope.z)) visit.walk(index);
    };
    const creature = () => {
      const body = around.mob(encounters.own()?.mob ?? -1);
      return body && !body.dead ? body : null;
    };
    /** Is the creature in the ring of a lamp for which that holds? */
    const isUnder = (counts: (index: number) => boolean = () => true) => {
      const body = creature();
      const { drops } = own()?.guide ?? {};
      return (
        !!body &&
        !!drops &&
        drops.places.some(
          ({ x, z }, i) => counts(i) && Math.hypot(body.x - x, body.z - z) <= drops.r,
        )
      );
    };
    /** In this fight a lamp has hit; the creature was once in no ring, so whoever finds it in one has led it there. */
    let hasHit = false;
    let wasOut = false;
    /** Until then the rope that slipped from the pulling hands is worth a word. */
    let droppedUntilMs = 0;
    provide(TRIALS, {
      tips(nowMs) {
        const fight = own();
        if (!fight) return NO_TIPS;
        const { mob, rules } = fight.fight;
        const isStag = fightKindOf(fight.guide) === 'stag';
        const body = around.mob(mob);
        const learns = !isStag && words.lampIn(mob);
        return {
          // Only until it has worked once in this fight.
          teaches: isStag ? !cracked && rules.openUntilMs !== null : learns && !hasHit,
          shut: nowMs - shutAtMs < SHUT_SAID_MS,
          under: learns && wasOut && isUnder((i) => isReady(i, nowMs)),
          walls: areWallsOut(),
          slips:
            nowMs < droppedUntilMs || placesNow().some((place) => metresTo(place) <= AT_ROPE_M),
          body: body && { nameKey: body.nameKey, hpPct: body.hpPct },
        };
      },
    });
    let cracked = false;

    const stage =
      world?.addLayer(
        (layers) =>
          new TrialStage(layers, {
            label: t(TRIAL_KEYS.pull),
            rules: () => own()?.fight.rules ?? null,
            creature,
            atHand: ropeInSight,
            pulled: () => pulledNow(),
            barred: (index) => {
              const place = placesNow()[index];
              return !!place && isBarred(place, performance.now());
            },
            halberds: () => rows,
            calm,
          }),
      ) ?? null;
    const freePeople = find(PEOPLE)?.addThingAtHand(() => own() !== null);

    // --- what the server says --------------------------------------------------------------------------
    /** The skin of the creature as the last word has it. */
    const showSkin = ({ mob, phase, phases, rules }: OwnEncounter, isNews: boolean) => {
      const bare = skinOf(mob).bare;
      const loses = fightKindOf(guideOf(encounters.own()) ?? undefined) === 'armour';
      setSkin(mob, {
        openUntilMs: rules.openUntilMs ?? 0,
        listens: rules.hush !== null,
        ...(loses && phase === phases && phases > 1 && bare === null
          ? { bare: { sinceMs: isNews ? performance.now() : null } }
          : {}),
      });
    };
    const tellStaff = (fight: EncounterGuide) => {
      const { all, broken, kept } = record.take();
      if (fight.asleep !== true || all === 0) return;
      journal({ i18nKey: TRIAL_KEYS.silenceKept, params: { count: kept, all } });
      for (const { n, noise } of broken)
        journal({ i18nKey: TRIAL_KEYS.silenceBroken, params: { n, noise } });
    };
    const stopChange = encounters.changed((change, fight) => {
      const its = guideOf(fight);
      if (!its) return;
      if (encounters.own() === null) {
        // It is over: nothing hangs there any more, and he shows no light.
        setSkin(fight.mob, { openUntilMs: 0, listens: false });
        endHush(true);
        tellStaff(its);
        stage?.setFight(null);
        forget();
        return;
      }
      if (change === 'began') {
        [cracked, rings, hasHit, wasOut, droppedUntilMs] = [false, 0, false, false, 0];
        record.take();
      }
      showSkin(fight, change === 'phase');
      stage?.setFight(its);
      if (visit.reachM !== reachM()) visit = new RopeVisit(reachM());
    });
    const landing = (place: Place | undefined) => {
      if (!place) return;
      const at = { x: place.x, z: place.z };
      world?.showMomentAt(LAMP satisfies FxMoment, at.x, at.z);
      audio.skillSound(LAMP, 'land', at);
    };
    const stopNews = encounters.happened((news, { mob, rules }) => {
      const its = own();
      if (!its) return;
      const { skin } = its.guide;
      const there = around.mob(mob);
      const body = there && { x: there.x, z: there.z };
      const kneels = () => {
        cracked = true;
        setEmber(mob, { kneelsUntilMs: performance.now() + (skin?.kneelsMs ?? 0) });
      };
      switch (news) {
        case 'fades':
          if (words.handsIn(silences + 1)) {
            screen.say(TRIAL_KEYS.stag.handsOff, { keep: true });
            calledOff = true;
          }
          break;
        case 'loud':
          record.heard(rules.hush?.loud ?? null);
          audio.soundAt('cast_broken', null);
          screen.silent();
          break;
        case 'quiet':
        case 'wave': {
          const quiet = news === 'quiet';
          record.over(quiet);
          endHush(false);
          const { heard, noise } = TRIAL_KEYS.stag;
          screen.say(quiet ? heard : noise, { loud: !quiet });
          if (quiet) {
            kneels();
            audio.soundAt('gate_wake', body);
          } else if (body) {
            world?.showMomentAt('skill.stag_wave', body.x, body.z);
            audio.skillSound('skill.stag_wave', 'land', body);
          }
          break;
        }
        case 'pulled': {
          const index = rules.drops.findIndex(
            ({ downAtMs }, i) => downAtMs !== null && !falling.includes(placesNow()[i]!),
          );
          const place = placesNow()[index];
          if (!place) break;
          falling.push(place);
          audio.soundAt('chain', { x: place.x, z: place.z });
          break;
        }
        case 'hit':
          hasHit = true;
          words.lampHit(mob);
          kneels();
          landing(falling.shift());
          break;
        case 'missed':
          landing(falling.shift());
          break;
        case 'slipped':
          if (pulledNow() !== null || visit.walkingTo !== null)
            droppedUntilMs = rules.slippedUntilMs;
          audio.soundAt('trap_lay', null);
          break;
        case 'shut':
          shutAtMs = performance.now();
          audio.soundAt('stance', body);
          break;
        case 'drank':
          if (rules.draughtsLeft === 0 && fightKindOf(its.guide) === 'stag')
            notice(TRIAL_KEYS.stag.full);
          break;
      }
    });

    // The rows of „Zbraň ven!“ stand where their marks lie. `fights` comes behind this feature.
    let stopMarks: (() => void)[] | null = null;
    const followMarks = () => {
      const marks = find(FIGHTS)?.marks;
      if (stopMarks || !marks) return;
      stopMarks = [
        marks.laid(({ heading, heardAtMs, heardFilled, id, shape, side, skillId, x, z }) => {
          // What the ground says goes before why the last silence broke.
          const fight = own();
          if (side === 'mob' && fight && fightKindOf(fight.guide) === 'stag') screen.silent();
          if (skillId !== WALL_SKILL || shape.kind !== 'line') return;
          if (rows.some((row) => row.id === id)) return;
          // One heard of in the middle has stood there for a while.
          const bornAtMs = heardFilled > 0.2 ? heardAtMs - 5_000 : heardAtMs;
          rows = [
            ...rows,
            { ...{ id, x, z, heading, len: shape.len }, bornAtMs, struckAtMs: null },
          ];
        }),
        marks.ended(({ id, skillId }, result) => {
          if (skillId !== WALL_SKILL) return;
          const struckAtMs = result === 'landed' ? performance.now() : null;
          rows = rows.flatMap((row) =>
            row.id !== id ? [row] : struckAtMs === null ? [] : [{ ...row, struckAtMs }],
          );
        }),
      ];
    };

    /** The one enemy there is: nobody has to look for it before the first blow, and its panel stands on the banner. */
    let chosenFor: number | null = null;
    const followCreature = (nowMs: number) => {
      const fight = own()?.fight;
      const isThere = !!fight && creature() !== null && !me.dead;
      if (isThere && chosenFor !== fight.mob) {
        chosenFor = fight.mob;
        const { targetId } = around;
        if (targetId === null || around.mob(targetId)?.dead) aim.select(fight.mob);
      }
      hud.combat.setTargetElsewhere(!!fight && around.targetId === fight.mob);
      if (isThere && nowMs >= fight.fightsAtMs && !isUnder()) wasOut = true;
    };

    const forget = () => {
      chosenFor = null;
      hud.combat.setTargetElsewhere(false);
      visit.cancel();
      falling = [];
      rows = [];
      shutAtMs = Number.NEGATIVE_INFINITY;
    };
    const forgetAll = () => {
      forget();
      endHush(true);
      screen.silent();
      stage?.setFight(null);
    };

    return {
      hears: {
        // „Do prázdného plechu se buší dlouho.“: said by the blows themselves, once.
        combat_events({ events }) {
          const fight = own();
          if (!fight || cracked || fightKindOf(fight.guide) !== 'armour') return;
          const { mob } = fight.fight;
          const mine = events.filter(
            ({ dst, miss, periodic, src }) =>
              src === me.id && dst === mob && !miss && periodic !== true,
          );
          rings += mine.length;
          if (rings < RINGS || rings - mine.length >= RINGS) return;
          if (words.tinIn(mob)) screen.say(TRIAL_KEYS.armour.tin, { long: true });
        },
      },
      picks: {
        owns: (pickId) => PICK_IDS.rope.indexOf(pickId) !== null,
        interact(pickId) {
          const index = PICK_IDS.rope.indexOf(pickId);
          if (index !== null) interact(index);
        },
      },
      keys: [
        {
          order: KEY_ORDER.object,
          offer() {
            // One more press while he pulls is no wish for anything else.
            if (pulledNow() !== null) return { take: () => undefined };
            // Also at one that is not there yet, or slips: the server says why, and the key means nothing else beside it.
            const free = !me.dead && world?.questKeyFree() === true;
            const index = free ? placesNow().findIndex((place) => metresTo(place) <= reachM()) : -1;
            const rope = placesNow()[index];
            return offerRope(rope && !isBarred(rope, performance.now()) ? index : null);
          },
        },
        { order: KEY_ORDER.in_sight, offer: () => offerRope(ropeInSight()) },
      ],
      otherIntent(kind) {
        if (endsWalk(kind)) visit.cancel();
      },
      selfReady() {
        forgetSkins();
        forgetAll();
      },
      roomChanged() {
        forgetSkins();
        forgetAll();
      },
      died() {
        forget();
        endHush(true);
        screen.silent();
      },
      frame(nowMs) {
        followMarks();
        followCreature(nowMs);
        screen.update(nowMs);
        followHush(nowMs);
        if (rows.some(({ struckAtMs }) => struckAtMs !== null && nowMs - struckAtMs > ROW_GONE_MS))
          rows = rows.filter(
            ({ struckAtMs }) => struckAtMs === null || nowMs - struckAtMs <= ROW_GONE_MS,
          );
        const { walkingTo } = visit;
        const place = walkingTo === null ? undefined : placesNow()[walkingTo];
        if (walkingTo === null || !place || me.dead || pulledNow(nowMs) !== null) return;
        // He waits at a rope that is not there yet: one tap is enough.
        const isThere = visit.arrived(metresTo(place), nowMs);
        if (isThere && isReady(walkingTo, nowMs) && !isBarred(place, nowMs)) pull(place);
      },
      dispose() {
        stopChange();
        stopNews();
        for (const stop of stopMarks ?? []) stop();
        freePeople?.();
        handsOff.now = false;
        audio.setSilence(false);
        screen.element.remove();
        forgetSkins();
        if (stage) world?.removeLayer(stage);
      },
    };
  },
});
