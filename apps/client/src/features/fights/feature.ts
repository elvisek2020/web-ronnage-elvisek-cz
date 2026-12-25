/**
 * R2.1 (docs/milestones/R2.md §5, §6): attacks announced on the ground, traps and burning patches, the own shield, and who casts
 * what. The state is in `fights/`, pure; here it hears the server, hands the marks to their layer in the 3D world and says what
 * the words and sounds of a fight are: „Uhni!“, „Přerušeno“, „Nejde přerušit“, a mark that strikes, a shield that closes.
 */
import type { FxMoment } from '@ronnage/content-schema';
import type { CombatEventMessage } from '@ronnage/protocol';
import { breaksCasts, Casts } from '../../fights/casts';
import { DodgeWord } from '../../fights/dodge-word';
import { GroundMarks } from '../../fights/ground-marks';
import { RoundTrip } from '../../fights/round-trip';
import { Shield } from '../../fights/shield';
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { CLASS_COLORS, DEVICE_STORAGE, LINE } from '../../host/tokens';
import { toGroundMark, toGroundMarkEnd, toShieldState } from '../../net/fight-messages';
import { renderCatalog } from '../../render/assets/catalog';
import { GroundMarksLayer, markLook } from '../../render/ground-marks';
import { skillOf } from '../../skills/catalog';
import { SKILLS } from '../skills/public';
import { FIGHTS } from './public';

/** One that is filled further when it is heard of came into sight, it did not begin now. */
const BEGINS_BELOW = 0.25;

const landingOf = (skillId: string) => skillId as FxMoment;

export const fightsFeature = defineClientFeature({
  id: 'fights',
  after: ['skills'],
  create({ around, audio, character, me, provide, t, use, world }) {
    const { catalog } = use(SKILLS);
    const colors = use(CLASS_COLORS);
    const line = use(LINE);
    const marks = new GroundMarks();
    const shield = new Shield(catalog, character.classId);
    const casts = new Casts(catalog);
    const roundTrip = new RoundTrip((answer) => line.ping(answer));
    const word = new DodgeWord(
      use(DEVICE_STORAGE),
      `ronnage.dodge.v1.${character.id}`,
      renderCatalog()?.visuals.effects?.signs?.dodge_words ?? 0,
    );
    let dodge = false;
    const look = markLook();
    const calm =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    /** Colour of the class that laid a mark; undefined = nobody knows whose it is. */
    const classColor = (source: number) => {
      const classId = source === me.id ? character.classId : around.player(source)?.classId;
      return classId === undefined ? undefined : colors.of(classId);
    };
    const options = { classColor, dead: () => me.dead, calm };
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
      dodge: () => dodge,
    });
    const forget = () => {
      marks.clear();
      shield.clear();
      dodge = false;
    };

    marks.ended((mark, result) => {
      casts.markEnded(mark, result, performance.now());
      if (result !== 'landed') return;
      const { heading, kind, side, skillId, source, x, z } = mark;
      world?.showMomentAt(landingOf(skillId), x, z, heading);
      audio.skillSound(skillId, 'land', { x, z });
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

    return {
      messages: {
        ground_mark: on(toGroundMark, (message) => {
          const mark = marks.put(message, performance.now(), {
            roundTripMs: roundTrip.ms,
            selfId: me.id,
          });
          const begins = mark.kind === 'trap' ? message.armedInMs! > 0 : mark.kind === 'warning';
          const { heardFilled, skillId, x, z } = mark;
          if (begins && heardFilled < BEGINS_BELOW) audio.skillSound(skillId, 'lay', { x, z });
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
      },
      bodyChanged(body) {
        const change = casts.seen(body, performance.now());
        if (change === 'ended') world?.setCasting(body.id, null);
        else if (change === 'began')
          world?.setCasting(body.id, skillOf(catalog, body.casting)?.vfx ?? 'physical');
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
        dodge = false;
      },
      frame(nowMs) {
        roundTrip.update(nowMs);
        const at = me.dead ? null : me.pose();
        dodge = word.shows(at && marks.warningAt(at.x, at.z, nowMs));
      },
      dispose: () => layer && world?.removeLayer(layer),
    };
  },
});
