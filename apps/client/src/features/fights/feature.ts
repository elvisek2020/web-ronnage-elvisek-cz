/**
 * R2.1 (docs/milestones/R2.md §5, §6): attacks announced on the ground, traps and burning patches, the own shield, and who casts
 * what. The state is in `fights/`, pure; here it hears the server, hands the marks to their layer in the 3D world and says what
 * the words and sounds of a fight are: „Uhni!“, „Přerušeno“, „Nejde přerušit“, a mark that strikes, a shield that closes.
 */
import type { FxMoment } from '@ronnage/content-schema';
import type { BlinkedMessage, CombatEventMessage } from '@ronnage/protocol';
import { breaksCasts, Casts, EARLY_MS, type Cast } from '../../fights/casts';
import { FightWords, type FightWord } from '../../fights/dodge-word';
import {
  crackStep,
  fallenShare,
  GroundMarks,
  strikesOf,
  type GroundMark,
} from '../../fights/ground-marks';
import { RoundTrip } from '../../fights/round-trip';
import { Shield } from '../../fights/shield';
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { CLASS_COLORS, DEVICE_STORAGE, LINE } from '../../host/tokens';
import { toBlinked, toGroundMark, toGroundMarkEnd, toShieldState } from '../../net/fight-messages';
import { renderCatalog } from '../../render/assets/catalog';
import type { MobSnapshot, PlayerSnapshot } from '../../net';
import { justBegan } from '../../render/fx/action-effects';
import { GroundMarksLayer, markLook } from '../../render/ground-marks';
import { classSkillIds, skillOf } from '../../skills/catalog';
import { formsForFriends } from '../../answers/branch-guide';
import { bakedEncounterGuide } from '../../encounters/encounter-guide';
import { WALL_SKILL } from '../../encounters/trial-mobs';
import { ANSWERS } from '../answers/public';
import { ENCOUNTERS } from '../encounters/public';
import { SKILLS } from '../skills/public';
import { FIGHTS } from './public';

/** One that is filled further when it is heard of came into sight, it did not begin now. */
const BEGINS_BELOW = 0.25;

/** One effect begins once in this time (ms). */
const GAIN_ONCE_MS = 1000;
/** A blow of a mark that hits again is shown so long after its time at most (ms). */
const FRESH_MS = 400;
/** V1: no frame for so long (ms): the page was hidden. */
const AWAY_MS = 1000;

/** V1: the three cracks of a melting crust, from a hairline to the last warning. */
const CRACK_SOUNDS = ['step', 'shield_knock', 'stones_land'] as const;

const landingOf = (skillId: string) => skillId as FxMoment;

export const fightsFeature = defineClientFeature({
  id: 'fights',
  after: ['answers', 'skills'],
  create({ around, audio, character, find, me, provide, t, use, world }) {
    const { catalog } = use(SKILLS);
    const colors = use(CLASS_COLORS);
    const line = use(LINE);
    const marks = new GroundMarks();
    const answers = use(ANSWERS);
    const shield = new Shield(catalog, {
      own: () => classSkillIds(catalog, character.classId).map((place) => answers.formOf(place)),
      friends: formsForFriends(answers.guide, catalog),
    });
    const casts = new Casts(catalog);
    const roundTrip = new RoundTrip((answer) => line.ping(answer));
    const words = new FightWords(
      use(DEVICE_STORAGE),
      character.id,
      renderCatalog()?.visuals.effects?.signs?.dodge_words ?? 0,
    );
    let word: FightWord | null = null;
    const blinks = new Set<(blink: BlinkedMessage) => void>();
    const look = markLook();
    const calm =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    /** Colour of the class that laid a mark; undefined = nobody knows whose it is. */
    const classColor = (source: number) => {
      const classId = source === me.id ? character.classId : around.player(source)?.classId;
      return classId === undefined ? undefined : colors.of(classId);
    };
    /** R2.4: the arena of the own private fight, when this is its creature. */
    const arenaOf = (source: number) => {
      const own = find(ENCOUNTERS)?.own();
      if (own?.mob !== source) return null;
      return bakedEncounterGuide().find(({ id }) => id === own.id)?.arena ?? null;
    };
    // R3: a light for its own people is no attack and has a colour of its own.
    const lantern = renderCatalog()?.visuals.effects?.palettes.lantern;
    const lightOf = (skillId: string) =>
      lantern && skillOf(catalog, skillId)?.ground?.friends === true
        ? { fill: lantern.deep, edge: lantern.light }
        : null;
    const fromWall = (skillId: string) => skillId === WALL_SKILL;
    const options = { classColor, dead: () => me.dead, arenaOf, calm, lightOf, fromWall };
    const layer =
      (look && world?.addLayer((ctx) => new GroundMarksLayer(ctx, look, marks, options))) ?? null;
    provide(FIGHTS, {
      marks,
      casts,
      shield: () => shield.at(performance.now()),
      inDanger() {
        const at = me.pose();
        return at !== null && marks.hostileAt(at.x, at.z, performance.now()) !== null;
      },
      roundTripMs: () => roundTrip.ms,
      word: () => word,
      blinked(heard) {
        blinks.add(heard);
        return () => void blinks.delete(heard);
      },
    });
    /** R2.2: when a good effect of a skill was heard to begin on the own character. */
    const gained = new Map<string, number>();
    /** R2.2: how often marks that hit again have done so, as far as it was shown. */
    const struck = new Map<number, number>();
    const strike = ({ heading, skillId, x, z }: GroundMark) => {
      world?.showMomentAt(landingOf(skillId), x, z, heading);
      audio.skillSound(skillId, 'land', { x, z });
    };
    /** Shows the blows of a mark that hits again up to now; more than one at once is old news (a hidden page). */
    const strikeAgain = (mark: GroundMark, blows: number, fresh = true) => {
      if (blows <= (struck.get(mark.id) ?? 0)) return;
      struck.set(mark.id, blows);
      if (fresh) strike(mark);
    };
    /** V1: the last crack of each melting crust that was heard, and the clods that still fall. */
    const cracked = new Map<number, number>();
    const falling = new Set<number>();
    /** V1: a clod is heard when it lies there, a crust gives way in steps; what happened behind a hidden page is not told again. */
    const hearCrust = (mark: GroundMark, nowMs: number, sinceMs: number) => {
      const { id, x, z } = mark;
      const at = { x, z };
      if (fallenShare(mark, nowMs) < 1) falling.add(id);
      else if (falling.delete(id) && sinceMs < AWAY_MS) audio.soundAt('stones_land', at);
      const step = crackStep(mark, nowMs);
      const before = cracked.get(id) ?? 0;
      if (step <= before) return;
      cracked.set(id, step);
      if (step === before + 1) audio.soundAt(CRACK_SOUNDS[step - 1]!, at);
    };
    let framedMs = 0;
    const forget = () => {
      struck.clear();
      marks.clear();
      shield.clear();
      cracked.clear();
      falling.clear();
      word = null;
    };

    marks.ended((mark, result) => {
      casts.markEnded(mark, result, performance.now());
      const { kind, pulse, side, source } = mark;
      cracked.delete(mark.id);
      falling.delete(mark.id);
      // The server says „over“ with the last blow, maybe a moment before the own clock.
      if (pulse && result === 'over') strikeAgain(mark, pulse.left);
      if (pulse) struck.delete(mark.id);
      if (result !== 'landed') return;
      strike(mark);
      // It strikes also when everybody is out: the body of the creature shows the blow.
      if (kind === 'warning' && side === 'mob' && around.mob(source)?.dead === false)
        world?.showSwing(source, source, true);
    });
    casts.broken((id) => {
      world?.showFloatingText(id, t('ui.cast.interrupted'), 'broken');
      const at = around.mob(id) ?? around.player(id);
      if (at) audio.soundAt('cast_broken', { x: at.x, z: at.z });
    });
    /** An own interrupt on a cast that nothing breaks: the server says nothing, only the wound shows. */
    const inVain = ({ src, dst, skill, miss, killed, periodic }: CombatEventMessage) =>
      src === me.id &&
      skill !== undefined &&
      !miss &&
      !killed &&
      periodic !== true &&
      breaksCasts(catalog, skill) &&
      casts.resists(dst, performance.now());

    /**
     * R2.2: a creature came to the end of a cast that lays nothing on the ground and maybe hits nobody (the bell of the Popeláři): its
     * place shows it. Whoever died or was broken did not.
     */
    const finished = (
      { heading, id, x, z, ...body }: MobSnapshot | PlayerSnapshot,
      { castMs, seenAtMs, skillId }: Cast,
      nowMs: number,
    ) => {
      if (!('templateId' in body) || body.dead || nowMs - seenAtMs < castMs - EARLY_MS) return;
      if (skillOf(catalog, skillId)?.ground || casts.brokenOf(id, nowMs)) return;
      world?.showMomentAt(landingOf(skillId), x, z, heading);
      audio.skillSound(skillId, 'land', { x, z });
    };

    return {
      messages: {
        ground_mark: on(toGroundMark, (message) => {
          const mark = marks.put(message, performance.now(), {
            roundTripMs: roundTrip.ms,
            selfId: me.id,
          });
          // R2.2: told once more (back in sight) it counts from now on again.
          struck.delete(mark.id);
          const { heardFilled, kind, skillId, x, z } = mark;
          const begins = kind === 'trap' ? message.armedInMs! > 0 : kind === 'warning';
          if (begins && heardFilled < BEGINS_BELOW) audio.skillSound(skillId, 'lay', { x, z });
        }),
        blinked: on(toBlinked, (blink) => {
          const { from, skillId, to } = blink;
          const heading = Math.atan2(to.x - from.x, to.z - from.z);
          world?.showMomentAt('blink_out', from.x, from.z, heading);
          world?.showMomentAt('blink_in', to.x, to.z, heading);
          audio.skillSound(skillId, 'land', to);
          for (const heard of blinks) heard(blink);
        }),
        ground_mark_end: on(toGroundMarkEnd, (message) => marks.end(message)),
        shield_state: on(toShieldState, (message) => {
          if (!shield.set(message, performance.now())) return;
          const { skillId } = shield.at(performance.now());
          if (skillId !== null) audio.skillSound(skillId, 'gain', null);
        }),
      },
      hears: {
        combat_events({ events }) {
          for (const event of events)
            if (inVain(event))
              world?.showFloatingText(event.dst, t('ui.fights.cannot_break'), 'held');
          casts.blows(events, performance.now());
        },
        // R2.2: a good effect that is no shield (those say it themselves) begins on the own character.
        effects({ entity, list }) {
          if (entity !== me.id) return;
          const nowMs = performance.now();
          for (const effect of list) {
            const { kind, skillId } = effect;
            // The list comes again with every change in it.
            if (kind !== 'buff' || !justBegan(effect)) continue;
            if (nowMs - (gained.get(skillId) ?? Number.NEGATIVE_INFINITY) < GAIN_ONCE_MS) continue;
            gained.set(skillId, nowMs);
            const { effects = [] } = skillOf(catalog, skillId) ?? {};
            if (!effects.some((one) => one.kind === 'shield'))
              audio.skillSound(skillId, 'gain', null);
          }
        },
      },
      bodyChanged(body) {
        const nowMs = performance.now();
        const before = casts.of(body.id, nowMs);
        const change = casts.seen(body, nowMs);
        if (change !== null && before) finished(body, before, nowMs);
        if (change === 'ended') world?.setCasting(body.id, null);
        else if (change === 'began') {
          const skill = skillOf(catalog, body.casting);
          world?.setCasting(body.id, skill?.vfx ?? 'physical');
          // One that lays a mark is heard with the mark.
          if ('templateId' in body && !skill?.ground)
            audio.skillSound(body.casting, 'lay', { x: body.x, z: body.z });
        }
      },
      bodyGone: (id) => casts.gone(id),
      // The server tells of everything that still lies there, and of a shield, once more.
      selfReady: forget,
      roomChanged() {
        forget();
        casts.clear();
        roundTrip.reset();
      },
      died() {
        shield.clear();
        word = null;
      },
      frame(nowMs) {
        roundTrip.update(nowMs);
        for (const mark of marks.all(nowMs)) {
          if (mark.crust) hearCrust(mark, nowMs, nowMs - framedMs);
          if (!mark.pulse) continue;
          const blows = strikesOf(mark, nowMs);
          const { everyMs, nextAtMs } = mark.pulse;
          strikeAgain(mark, blows, nowMs - nextAtMs - (blows - 1) * everyMs < FRESH_MS);
        }
        framedMs = nowMs;
        const at = me.dead ? null : me.pose();
        word = words.now(marks, at, nowMs);
      },
      dispose: () => layer && world?.removeLayer(layer),
    };
  },
});
