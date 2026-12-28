/**
 * R2.2 (docs/milestones/R2.md §14.3): creatures that are people (`RenderCatalog.people`): what they shout, and the free ground on which the
 * beaten ones run off (`render/figures/free-ground.ts`). The figures themselves are drawn by `render/mobs.ts`. R2.4: the creature of the
 * own private fight has words for its moments (`callOfFight`), not by chance.
 */
import { voiceCallOf } from '@ronnage/content-schema';
import { defineClientFeature } from '../../host/context';
import type { MobSnapshot } from '../../net';
import { renderCatalog } from '../../render/assets/catalog';
import { smokeAtS } from '../../render/figures/flight';
import {
  forgetBeaten,
  runningAt,
  setBeatenBy,
  setFreeGround,
} from '../../render/figures/free-ground';
import { figureRulesOf } from '../../render/figures/figure-rules';
import { mobPersonOf } from '../../render/figures/mob-person';
import { mobTenantOf } from '../../render/figures/mob-tenant';
import { ShoutBubbles } from '../../render/shout-bubbles';
import { bakedVoiceCatalog } from '../../voice/catalog';
import { callOfFight, Shouts, type Calls, type Shout } from '../../voice/shouts';
import type { OwnEncounter } from '../../encounters/encounter-store';
import { trialBodyOf } from '../../encounters/trial-mobs';
import { ENCOUNTERS } from '../encounters/public';
import { FIGHTS } from '../fights/public';
import { NPC_TALK } from '../npc/public';

/** After a hidden page it is old news (ms). */
const LATE_MS = 500;
/** R2.4: so long after it was called the creature of a private fight speaks (ms). */
const FIRST_WORD_MS = 1_600;

/** Who has something to say: a person, or (P2) a creature that lives in something. `smokes` = beaten, it is gone in smoke. */
interface Speaker {
  readonly calls: Calls;
  readonly fades: boolean;
  readonly smokes: boolean;
}

interface Seen {
  readonly speaker: Speaker;
  readonly fights: boolean;
  readonly dead: boolean;
  readonly casting: string;
}

/** The Bdělí go into the fog: nothing hisses. */
const QUIET_LEAVERS = 'vigil';

export const peopleFeature = defineClientFeature({
  id: 'people',
  after: ['npc'],
  create({ around, audio, find, me, t, use, walk, world }) {
    const catalog = renderCatalog();
    if (Object.keys(catalog?.people ?? {}).length === 0) return {};
    const calls = bakedVoiceCatalog()?.calls;
    const shouts = calls && new Shouts({ ...calls, random: Math.random });
    const speakerOf = (templateId: string): Speaker | null => {
      const person = mobPersonOf(catalog, templateId);
      if (person) {
        const voice = voiceCallOf(person.calls?.fight[0]?.text_key ?? '')?.voice;
        const smokes = person.defeat === 'flee' && voice !== QUIET_LEAVERS;
        return { calls: person.calls, fades: person.defeat === 'fade', smokes };
      }
      const calls = mobTenantOf(catalog, templateId)?.calls;
      return calls ? { calls, fades: false, smokes: false } : null;
    };
    const height = figureRulesOf(catalog).character_height_m;
    const seen = new Map<number, Seen>();
    const bubbles =
      (calls &&
        world?.addLayer(
          ({ scene }) =>
            new ShoutBubbles(
              scene,
              (id) => {
                const mob = around.mob(id);
                if (!mob) return null;
                // His last words go with him.
                const { x, z } = runningAt(id) ?? mob;
                return { x, z, top: height * mob.scale };
              },
              calls.rules.show_s,
              () => {
                const box = (selector: string) => {
                  const part = document.querySelector(selector)?.getBoundingClientRect();
                  return part && part.width > 0 ? [part] : [];
                };
                const banner = box('.encounter-banner:not([hidden])');
                return banner.length > 0 ? [...banner, ...box('.hud__target:not([hidden])')] : [];
              },
            ),
        )) ??
      null;
    /** Somebody talks to the player: what he says goes first. */
    let talking = false;
    const talk = use(NPC_TALK);
    const stops = [
      talk.onGreeting(() => void (talking = true)),
      talk.onEnd(() => void (talking = false)),
    ];
    /** Whose voices are loaded ahead: the files of the first one that came near enough to be heard soon. */
    let ready: string | null = null;
    let ground: ReturnType<typeof walk.grid> = null;

    const metresTo = (mob: MobSnapshot) => {
      const at = me.pose();
      return at ? Math.hypot(mob.x - at.x, mob.z - at.z) : Infinity;
    };
    const say = (id: number, shout: Shout | null | undefined) => {
      if (!shout) return;
      bubbles?.show(id, t(shout.textKey), performance.now());
      if (shout.clip !== null) void audio.speak(shout.clip);
    };
    /** R2.4: a moment of the own private fight. */
    const sayAt = (
      change: Parameters<typeof callOfFight>[0],
      fight: { readonly mob: number; readonly phase: number; readonly phases: number },
    ) => {
      const templateId = around.mob(fight.mob)?.templateId ?? '';
      const call = callOfFight(change, fight, trialBodyOf(templateId) === 'armour');
      const person = mobPersonOf(catalog, templateId);
      if (call && person)
        say(fight.mob, shouts?.says(person.calls, call, performance.now(), talking));
    };
    const encounters = find(ENCOUNTERS);
    /** His first word comes once he has his voice (the clips are fetched with him) and half of his body. */
    let first: { readonly fight: OwnEncounter; readonly atMs: number } | null = null;
    const stopFight = encounters?.changed((change, fight) => {
      first = change === 'began' ? { fight, atMs: performance.now() + FIRST_WORD_MS } : null;
      if (change !== 'began') sayAt(change, fight);
    });
    const stopBroken = find(FIGHTS)?.casts.broken((id) => {
      const own = encounters?.own();
      if (own?.mob === id) sayAt('broken', own);
    });
    /** The clips of a voice are asked for before the first word, or it would come too late. */
    const prepare = (words: Calls, metres: number) => {
      const clips = shouts?.clipsOf(words) ?? [];
      const [first] = clips;
      if (!calls || first === undefined || first === ready || talking) return;
      if (metres > calls.rules.radius_m * 1.5) return;
      ready = first;
      audio.prepareSpeech(clips);
    };
    /** Who ran off and is gone in smoke, and when, one after the other. */
    const smokes: { readonly x: number; readonly z: number; readonly atMs: number }[] = [];
    const forget = () => {
      smokes.length = 0;
      seen.clear();
      forgetBeaten();
      ready = null;
      first = null;
    };

    return {
      bodyChanged(body) {
        if (!('templateId' in body)) return;
        const before = seen.get(body.id);
        const speaker = before?.speaker ?? speakerOf(body.templateId);
        if (!speaker) return;
        const { dead, casting } = body;
        const now = { speaker, fights: body.targetId !== 0, dead, casting };
        seen.set(body.id, now);
        const nowMs = performance.now();
        if (!before && speaker.fades) prepare(speaker.calls, metresTo(body));
        const { flight } = catalog?.visuals.characters.people ?? {};
        if (before && !before.dead && now.dead && speaker.smokes && flight)
          smokes.push({ x: body.x, z: body.z, atMs: nowMs + smokeAtS(flight) * 1000 });
        // Whoever comes into sight in the middle of a fight has said it already.
        if (!before || !shouts) return;
        const metres = metresTo(body);
        prepare(speaker.calls, metres);
        if (speaker.fades) return;
        if (now.dead && !before.dead) {
          say(body.id, shouts.flees(speaker.calls, metres, nowMs, talking));
        } else if (now.fights && !before.fights && !now.dead)
          say(body.id, shouts.finds(speaker.calls, metres, nowMs, talking));
        else if (now.casting !== '' && now.casting !== before.casting && !now.dead)
          say(body.id, shouts.casts(speaker.calls, now.casting, metres, nowMs, talking));
      },
      bodyGone(id) {
        seen.delete(id);
        forgetBeaten(id);
      },
      hears: {
        // It runs from whoever struck last, also when it was looking elsewhere (in the middle of a cast).
        combat_events({ events }) {
          for (const { dst, killed, src } of events) {
            if (!killed || !seen.has(dst)) continue;
            const by = around.player(src) ?? around.mob(src);
            if (by) setBeatenBy(dst, by);
          }
        },
      },
      roomChanged: forget,
      frame(nowMs) {
        // Heard where it was beaten: the few metres it ran make no difference.
        while (smokes[0] && smokes[0].atMs <= nowMs) {
          const { atMs, x, z } = smokes.shift()!;
          if (nowMs - atMs < LATE_MS) audio.soundAt('smoke', { x, z });
        }
        if (first && first.atMs <= nowMs) {
          sayAt('began', first.fight);
          first = null;
        }
        const grid = walk.grid();
        if (grid === ground) return;
        ground = grid;
        setFreeGround(grid);
      },
      dispose() {
        for (const stop of stops) stop();
        stopFight?.();
        stopBroken?.();
        forget();
        setFreeGround(null);
        if (bubbles) world?.removeLayer(bubbles);
      },
    };
  },
});
