/**
 * R2.2 (docs/milestones/R2.md §14.3): creatures that are people (`RenderCatalog.people`): what they shout, and the free ground on which the
 * beaten ones run off (`render/figures/free-ground.ts`). The figures themselves are drawn by `render/mobs.ts`. R2.4: the creature of the
 * own private fight has words for its moments (`callOfFight`), not by chance. Beside a fight they have a sentence once in a long while
 * (`Shouts.beside`): one gave the character up, beat it, or saw its fire go out.
 */
import type { VoiceMoment } from '@ronnage/content-schema';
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
import { isOfBdeli, mobPersonOf } from '../../render/figures/mob-person';
import { mobTenantOf } from '../../render/figures/mob-tenant';
import { ShoutBubbles, type Shouter } from '../../render/shout-bubbles';
import { bakedVoiceCatalog } from '../../voice/catalog';
import {
  answerOf,
  callOfFight,
  callOfPhase,
  isStaged,
  Shouts,
  type Calls,
  type Shout,
} from '../../voice/shouts';
import { bakedEncounterGuide } from '../../encounters/encounter-guide';
import { OLD_NEWS_MS, type OwnEncounter } from '../../encounters/encounter-store';
import { trialBodyOf } from '../../encounters/trial-mobs';
import { ENCOUNTERS } from '../encounters/public';
import { EVENT_WORK } from '../event-chains/public';
import { FIGHTS } from '../fights/public';
import { NPC_TALK } from '../npc/public';
import { SEEN } from '../seen/public';

/** After a hidden page it is old news (ms). */
const LATE_MS = 500;
/** R2.4: so long after it was called the creature of a private fight speaks (ms). */
const FIRST_WORD_MS = 1_600;
/** Who let go of the character looks round so long (ms): by then nobody else took over. */
const LOST_MS = 1_200;
/** After the blow, not into it (ms). */
const WON_MS = 1_200;
/** The stone thinks about the new word (ms); the sea needs longer to come (`render/encounters/word-water.ts`). */
const ANSWER_MS = 1_000;
/** The stone of a quest is no creature of the state: its words have an id of their own. */
const THING_ID = -1;

/**
 * Who has something to say: a person, or (P2) a creature that lives in something. `staged` = only at the moments of its private fight. `smokes` = beaten,
 * it is gone in smoke.
 */
interface Speaker {
  readonly calls: Calls;
  readonly staged: boolean;
  readonly smokes: boolean;
}

interface Seen {
  readonly speaker: Speaker;
  readonly fights: boolean;
  readonly dead: boolean;
  readonly casting: string;
}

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
        // The Bdělí go into the fog: nothing hisses.
        const smokes = person.defeat === 'flee' && !isOfBdeli(person);
        return { calls: person.calls, staged: person.defeat === 'fade', smokes };
      }
      const calls = mobTenantOf(catalog, templateId)?.calls;
      return calls ? { calls, staged: isStaged(calls), smokes: false } : null;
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
              () => {
                const panel = document.querySelector('.hud__death:not([hidden])');
                return panel ? [panel.getBoundingClientRect()] : [];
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
    /** The clips of everybody near enough to be heard soon, whatever voices they have: a pair of two voices must not take turns in the memory. */
    const ready = new Set<string>();
    let ground: ReturnType<typeof walk.grid> = null;

    const metresTo = (mob: MobSnapshot) => {
      const at = me.pose();
      return at ? Math.hypot(mob.x - at.x, mob.z - at.z) : Infinity;
    };
    const say = (id: number, shout: Shout | null | undefined, at?: Shouter) => {
      if (!shout) return;
      bubbles?.show(id, t(shout.textKey), performance.now(), { at, showS: shout.showS });
      if (shout.clip !== null) void audio.speak(shout.clip);
    };
    /** What is said a moment later, unless the world has moved on. */
    let later: { readonly atMs: number; readonly run: () => unknown }[] = [];
    const inAMoment = (ms: number, run: () => unknown) =>
      void later.push({ atMs: performance.now() + ms, run });
    /** One sentence beside a fight, of the nearest of these who has it; somebody else's voice goes on. */
    const sayBeside = (moment: VoiceMoment, ids: Iterable<number>, quiet = false) => {
      const [nearest] = [...ids]
        .flatMap((id) => {
          const [mob, speaker] = [around.mob(id), seen.get(id)?.speaker];
          if (!mob || mob.dead || !speaker || speaker.staged) return [];
          return speaker.calls && moment in speaker.calls
            ? [{ id, calls: speaker.calls, metres: metresTo(mob) }]
            : [];
        })
        .sort((a, b) => a.metres - b.metres);
      if (!nearest) return;
      const { calls, id, metres } = nearest;
      const silent = quiet || talking || audio.speaking;
      say(id, shouts?.beside(calls, moment, metres, performance.now(), silent));
    };
    /** Who has the character for a target, whatever it is. */
    const hunters = new Set<number>();
    /** Who let go of it a moment ago. */
    const letGo = new Set<number>();
    const lost = () => {
      const ids = [...letGo].filter((id) => around.mob(id)?.targetId === 0);
      letGo.clear();
      // Somebody else is still at it: nobody lost anybody.
      if (!me.dead && hunters.size === 0) sayBeside('lost', ids);
    };
    let selfAtMs = Number.NEGATIVE_INFINITY;
    /** Both stand behind this feature: they are there once the world runs. */
    let stopWork: (() => void) | null = null;
    let stopUsed: (() => void) | null = null;
    const listen = () => {
      // A voice over the crackle of the ground the character burns on is no help.
      stopWork ??=
        find(EVENT_WORK)?.doused(() =>
          sayBeside('doused', seen.keys(), find(FIGHTS)?.inDanger() === true),
        ) ?? null;
      stopUsed ??= find(SEEN)?.used(answer) ?? null;
    };
    /** The stone of a quest says again what it was taught. It stands where its fight begins (`EncounterGuide.object`). */
    const answer = (objectId: string) => {
      for (const [templateId, { calls }] of Object.entries(catalog?.tenants ?? {})) {
        const call = answerOf(calls, objectId);
        const place = bakedEncounterGuide().find(({ mob }) => mob === templateId)?.object;
        if (!call || !place) continue;
        audio.prepareSpeech(shouts?.clipsOf(calls) ?? []);
        const at = { x: place.x, z: place.z, top: height };
        inAMoment(ANSWER_MS, () =>
          say(THING_ID, shouts?.says(calls, call, performance.now(), talking), at),
        );
      }
    };
    /** R2.4: a moment of the own private fight. */
    const sayAt = (
      change: Parameters<typeof callOfFight>[0],
      fight: { readonly mob: number; readonly phase: number; readonly phases: number },
    ) => {
      const mob = around.mob(fight.mob);
      const person = mob && mobPersonOf(catalog, mob.templateId);
      const calls = person ? person.calls : mob && mobTenantOf(catalog, mob.templateId)?.calls;
      if (!mob || !calls) return;
      const call = person
        ? callOfFight(change, fight, trialBodyOf(mob.templateId) === 'armour')
        : callOfPhase(calls, change, fight.phase);
      if (!call) return;
      const speak = (at?: Shouter) =>
        say(fight.mob, shouts?.says(calls, call, performance.now(), talking), at);
      if (change !== 'died') return speak();
      // He is gone at once, back into his fire: the words come from there.
      const at = { x: mob.x, z: mob.z, top: height * mob.scale };
      inAMoment(WON_MS, () => me.dead && speak(at));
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
      if (!calls || talking || clips.every((clip) => ready.has(clip))) return;
      if (metres > calls.rules.radius_m * 1.5) return;
      for (const clip of clips) ready.add(clip);
      audio.prepareSpeech([...ready]);
    };
    /** Nobody with this voice is in sight any more: whoever comes next asks for it again. */
    const letGoOf = (words: Calls) => {
      const others = new Set([...seen.values()].map(({ speaker }) => speaker.calls));
      const needed = new Set([...others].flatMap((calls) => shouts?.clipsOf(calls) ?? []));
      for (const clip of shouts?.clipsOf(words) ?? []) if (!needed.has(clip)) ready.delete(clip);
    };
    /** Who ran off and is gone in smoke, and when, one after the other. */
    const smokes: { readonly x: number; readonly z: number; readonly atMs: number }[] = [];
    const forget = () => {
      smokes.length = 0;
      seen.clear();
      forgetBeaten();
      ready.clear();
      first = null;
      hunters.clear();
      letGo.clear();
      later = [];
    };

    return {
      bodyChanged(body) {
        if (!('templateId' in body)) return;
        const hunts = !body.dead && body.targetId !== 0 && body.targetId === me.id;
        if (hunts) hunters.add(body.id);
        const letsGo = !hunts && hunters.delete(body.id) && !body.dead && body.targetId === 0;
        const before = seen.get(body.id);
        const speaker = before?.speaker ?? speakerOf(body.templateId);
        if (!speaker) return;
        const { dead, casting } = body;
        const now = { speaker, fights: body.targetId !== 0, dead, casting };
        seen.set(body.id, now);
        const nowMs = performance.now();
        if (letsGo) {
          letGo.add(body.id);
          inAMoment(LOST_MS, lost);
        }
        if (!before && speaker.staged) prepare(speaker.calls, metresTo(body));
        const { flight } = catalog?.visuals.characters.people ?? {};
        if (before && !before.dead && now.dead && speaker.smokes && flight)
          smokes.push({ x: body.x, z: body.z, atMs: nowMs + smokeAtS(flight) * 1000 });
        // Whoever comes into sight in the middle of a fight has said it already.
        if (!before || !shouts) return;
        const metres = metresTo(body);
        prepare(speaker.calls, metres);
        const casts = now.casting !== '' && now.casting !== before.casting && !now.dead;
        if (speaker.staged) {
          if (casts) say(body.id, shouts.casts(speaker.calls, now.casting, metres, nowMs, talking));
          return;
        }
        if (now.dead && !before.dead) {
          say(body.id, shouts.flees(speaker.calls, metres, nowMs, talking));
        } else if (now.fights && !before.fights && !now.dead)
          say(body.id, shouts.finds(speaker.calls, metres, nowMs, talking));
        else if (casts)
          say(body.id, shouts.casts(speaker.calls, now.casting, metres, nowMs, talking));
      },
      bodyGone(id) {
        const gone = seen.get(id);
        seen.delete(id);
        if (gone) letGoOf(gone.speaker.calls);
        hunters.delete(id);
        letGo.delete(id);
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
        // Told once more after every reconnection: that is no news.
        died({ killerId }) {
          letGo.clear();
          if (killerId === null || performance.now() - selfAtMs < OLD_NEWS_MS) return;
          inAMoment(WON_MS, () => me.dead && sayBeside('won', [killerId]));
        },
      },
      selfReady() {
        selfAtMs = performance.now();
        later = [];
        letGo.clear();
        listen();
      },
      roomChanged: forget,
      frame(nowMs) {
        const due = later.filter(({ atMs }) => atMs <= nowMs);
        if (due.length > 0) {
          later = later.filter(({ atMs }) => atMs > nowMs);
          for (const { atMs, run } of due) {
            if (nowMs - atMs < LATE_MS) run();
            else letGo.clear();
          }
        }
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
        stopWork?.();
        stopUsed?.();
        forget();
        setFreeGround(null);
        if (bubbles) world?.removeLayer(bubbles);
      },
    };
  },
});
