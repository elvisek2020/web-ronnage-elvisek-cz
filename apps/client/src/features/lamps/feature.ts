/**
 * P3 (docs/milestones/T2.md §7.4, docs/modules/lamps.md): lamps in the world anybody may light, today the two beside Dvorek. The server says which ones burn and for how
 * long; lighting one is `quest_use` of the group, like an object of a quest. In a fight the key only takes the lamp the character stands at. A content without lamps:
 * only the message is read.
 */
import { defineClientFeature } from '../../host/context';
import { endsWalk } from '../../host/intents';
import { on } from '../../host/messages';
import { KEY_ORDER } from '../../host/parts';
import { PEOPLE, QUEST_CASTING } from '../../host/tokens';
import { QuestUseIntent } from '../../input/quest-use-intent';
import { toLamps } from '../../net/lamp-messages';
import { lampPointsOf, LampPosts, type LampPoint } from '../../render/lamps';
import { PICK_IDS } from '../../render/pick-ids';
import { bakedShoalGuide, shoalZoneOf } from '../../shoals/shoal-guide';
import { LAMPS, LampStore } from './public';

/** Who is so near hears what a lamp is good for (m), and not again for a while (ms). */
const WORDS_M = 45;
const WORDS_AGAIN_MS = 180_000;

/** So near its end a burning one is offered again: it begins its time anew (share of `burn_s`). */
const AGAIN_BELOW = 0.5;

/** The lamp whoever stands at `self` would light: the nearest dark one in reach, else the one that goes out first. Like the server (`lampToLight`). Pure. */
export function lampAt(
  points: readonly LampPoint[],
  self: { readonly x: number; readonly z: number },
  leftMs: (point: LampPoint) => number,
): LampPoint | null {
  const near = points
    .map((point) => ({
      point,
      metres: Math.hypot(point.x - self.x, point.z - self.z),
      left: leftMs(point),
    }))
    .filter(
      ({ left, metres, point: { group } }) =>
        metres <= group.use_radius_m && left <= group.burn_s * 1000 * AGAIN_BELOW,
    )
    .sort((a, b) => a.left - b.left || a.metres - b.metres);
  return near[0]?.point ?? null;
}

export const lampsFeature = defineClientFeature({
  id: 'lamps',
  create({ audio, me, notice, provide, send, t, use, walk, world }) {
    const lamps = new LampStore();
    provide(LAMPS, lamps);
    const guide = bakedShoalGuide();
    if (!Object.values(guide).some((zone) => zone.lamps.length > 0))
      return {
        messages: { lamps: on(toLamps, (message) => lamps.set(message, performance.now())) },
        zoneChanged: () => lamps.clear(),
      };

    const casting = use(QUEST_CASTING);
    const calm =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    let points: readonly LampPoint[] = [];
    let intent = new QuestUseIntent(0);
    let lighting = false;
    const leftOf = ({ group, point }: LampPoint) =>
      lamps.leftMs(group.id, point, performance.now());
    for (const { lamps: groups } of Object.values(guide))
      for (const { id } of groups) casting.name(id, () => t('ui.shoals.lamp.lighting'));

    const atHand = () => {
      const self = me.pose();
      return self && !lighting && !me.dead && world?.questKeyFree() === true
        ? lampAt(points, self, leftOf)
        : null;
    };
    const light = (objectId: string) => {
      if (send('quest_use', { objectId })) intent.sent(performance.now());
    };
    const interact = ({ group, index, x, z }: LampPoint) => {
      const self = me.pose();
      if (!self || lighting || me.dead) return;
      const point = { objectId: group.id, index, x, z };
      const plan = intent.plan(point, self, performance.now());
      if (plan === 'use') light(group.id);
      // The walk is an own intent like any other and forgets the one before it, so this one comes after.
      else if (plan === 'walk' && walk.to(x, z)) intent.walk(point);
    };

    const layer =
      world?.addLayer(
        (layers) =>
          new LampPosts(layers, {
            label: t('ui.shoals.lamp.light'),
            nameOf: ({ name_key }) => t(name_key),
            leftMs: (id, point, nowMs) => lamps.leftMs(id, point, nowMs),
            atHand: () => atHand()?.index ?? null,
            busy: () => lighting,
            calm,
          }),
      ) ?? null;
    const freePeople = use(PEOPLE).addThingAtHand(() => lighting || atHand() !== null);
    const forget = () => intent.cancel();
    /** Nothing else in the game says why anybody should light them. */
    const saidAt = new Map<string, number>();
    const explain = ({ group, x, z }: LampPoint, nowMs: number) => {
      const self = me.pose();
      if (!self || Math.hypot(self.x - x, self.z - z) > WORDS_M) return;
      const all = points
        .filter((one) => one.group.id === group.id)
        .every((one) => lamps.burns(group.id, one.point, nowMs));
      const key = all ? 'ui.shoals.lamp.both' : 'ui.shoals.lamp.one';
      if (nowMs - (saidAt.get(key) ?? Number.NEGATIVE_INFINITY) < WORDS_AGAIN_MS) return;
      saidAt.set(key, nowMs);
      notice(key);
    };

    return {
      messages: {
        lamps: on(toLamps, (message) => {
          const nowMs = performance.now();
          const dark = points.filter(({ group, point }) => !lamps.burns(group.id, point, nowMs));
          lamps.set(message, nowMs);
          for (const lamp of dark) {
            const { group, point, x, z } = lamp;
            // Not for what burnt before the character came.
            if (lamps.leftMs(group.id, point, nowMs) <= (group.burn_s - 2) * 1000) continue;
            audio.soundAt('gate_wake', { x, z });
            explain(lamp, nowMs);
          }
        }),
      },
      picks: {
        owns: (pickId) => PICK_IDS.lamp.indexOf(pickId) !== null,
        interact(pickId) {
          const point = points[PICK_IDS.lamp.indexOf(pickId) ?? -1];
          if (point) interact(point);
        },
      },
      keys: [
        {
          order: KEY_ORDER.object,
          offer() {
            // While one is lit one more press is no wish for loot or a word.
            if (lighting) return { take: () => undefined };
            const point = atHand();
            return point && { take: () => interact(point), at: { x: point.x, z: point.z } };
          },
        },
      ],
      otherIntent(kind) {
        if (endsWalk(kind)) forget();
      },
      selfReady: forget,
      roomChanged: forget,
      died: forget,
      zoneChanged() {
        lamps.clear();
        const groups = shoalZoneOf(guide, me.zoneId)?.lamps ?? [];
        points = lampPointsOf(groups);
        intent = new QuestUseIntent(
          Math.min(...groups.map(({ use_radius_m }) => use_radius_m), 10),
        );
        layer?.setLamps(groups);
      },
      frame(nowMs) {
        const objectId = casting.objectAt(nowMs);
        const mine = objectId !== null && points.some(({ group }) => group.id === objectId);
        if (mine !== lighting) {
          lighting = mine;
          if (mine) {
            forget();
            const self = me.pose();
            world?.setUsing(true, self && lampAt(points, self, leftOf));
          }
        }
        const self = lighting || me.dead ? null : me.pose();
        const point = self && intent.arrived(self, nowMs);
        if (point) light(point.objectId);
      },
      dispose() {
        freePeople();
        if (layer) world?.removeLayer(layer);
      },
    };
  },
});
