/**
 * Voices of the creatures (docs/modules/client-creatures.md): tells `CreatureVoices` when one turns against somebody, is hit, falls or is at
 * peace nearby, and has the voices of the kinds around fetched. People have shouts instead (`features/people`). It knows only what is in the
 * state, so the creature of somebody else's private fight has no voice here.
 */
import { type CreatureKind, type CreatureSounds, creatureVoiceOf } from '@ronnage/content-schema';
import { bakedAudioManifest } from '../../audio';
import { CreatureVoices, type Speaker } from '../../audio/creature-voices';
import { defineClientFeature } from '../../host/context';
import type { MobSnapshot } from '../../net';

/** Who is around and at peace is looked at so often (ms). */
const LOOK_MS = 1_000;

const filesOf = (sounds: CreatureSounds, kind: CreatureKind) =>
  Object.values(sounds.kinds[kind]).flatMap((files) => files ?? []);

export const creaturesFeature = defineClientFeature({
  id: 'creatures',
  create({ around, audio, me, settings }) {
    const manifest = bakedAudioManifest();
    const sounds = manifest?.creatures;
    if (!sounds) return {};
    const { rules } = sounds;
    const voices = new CreatureVoices({
      sounds,
      loudest: manifest.sfx.hit.volume,
      random: Math.random,
      play: (file, at, sound) => audio.fileAt(file, at, sound),
    });
    /** Creatures in sight that have a voice, and whether they fight. */
    const seen = new Map<number, { readonly who: Speaker; readonly fights: boolean }>();
    const fetched = new Set<CreatureKind>();
    let nextLookMs = 0;
    /** The world first, then the sounds. */
    let fetchFromMs: number | null = null;
    /** When the next one at peace is heard, null = nobody is near. */
    let calmAtMs: number | null = null;

    const speakerOf = ({ id, model, rare, scale, templateId }: MobSnapshot): Speaker | null => {
      const voice = creatureVoiceOf(sounds, { id: templateId, model, rare });
      return voice && { id, scale, ...voice };
    };
    const forget = () => {
      seen.clear();
      voices.forget();
      calmAtMs = null;
    };

    const look = (nowMs: number) => {
      const at = me.pose();
      if (!at) return;
      const peace =
        !me.dead && !me.fighting && !audio.speaking && !settings.get().graphics.saveBattery;
      const fetches = nowMs >= (fetchFromMs ??= nowMs + manifest.rules.late_load_s * 1000);
      const calm: { readonly who: Speaker; readonly mob: MobSnapshot }[] = [];
      for (const [id, { fights, who }] of seen) {
        const mob = around.mob(id);
        if (!mob || mob.dead) continue;
        const metres = Math.hypot(mob.x - at.x, mob.z - at.z);
        if (fetches && metres <= rules.load_m && !fetched.has(who.kind)) {
          // Off or held: asked again with the next look.
          if (audio.loadFiles(filesOf(sounds, who.kind))) fetched.add(who.kind);
        }
        if (peace && !fights && metres <= rules.calm.radius_m) calm.push({ who, mob });
      }
      if (calm.length === 0) {
        calmAtMs = null;
        return;
      }
      const [from, to] = rules.calm.every_s;
      const next = nowMs + (from + Math.random() * (to - from)) * 1000;
      calmAtMs ??= next;
      if (nowMs < calmAtMs) return;
      calmAtMs = next;
      const { mob, who } = calm[Math.floor(Math.random() * calm.length)]!;
      voices.wish('calm', who, mob, false, nowMs);
    };

    return {
      bodyChanged(body) {
        if (!('templateId' in body)) return;
        const before = seen.get(body.id);
        const who = before?.who ?? speakerOf(body);
        if (!who) return;
        const fights = body.targetId !== 0;
        if (before?.fights === fights) return;
        seen.set(body.id, { who, fights });
        // Whoever comes into sight in the middle of a fight has turned already.
        if (before && fights && !body.dead)
          voices.wish('notice', who, body, body.targetId === me.id, performance.now());
      },
      bodyGone(id) {
        seen.delete(id);
        voices.gone(id);
      },
      hears: {
        combat_events({ events }) {
          const nowMs = performance.now();
          const hurt = new Set<number>();
          for (const { dmg, dst, heal, killed, miss, periodic, src } of events) {
            const who = seen.get(dst)?.who;
            const mob = who && around.mob(dst);
            if (!mob) continue;
            const own = src === me.id || mob.targetId === me.id;
            if (killed) voices.wish('fall', who, mob, own, nowMs);
            else if (!miss && !heal && !periodic && dmg > 0 && !hurt.has(dst)) {
              hurt.add(dst);
              voices.wish('hurt', who, mob, own, nowMs);
            }
          }
        },
      },
      roomChanged: forget,
      frame(nowMs) {
        voices.step(nowMs, me.pose());
        if (nowMs < nextLookMs) return;
        nextLookMs = nowMs + LOOK_MS;
        look(nowMs);
      },
      dispose: forget,
    };
  },
});
