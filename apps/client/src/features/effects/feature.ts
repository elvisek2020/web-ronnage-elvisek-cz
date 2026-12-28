/**
 * Looks of the actions (docs/modules/client-effects.md): tells the 3D world what nobody else passes on: who struck whom with
 * what, which effects began, and how a quest goes on. It draws nothing itself. R2.1: the own shield counts as one of the own
 * effects; the server tells of it on a way of its own. P6: what the rules behind the buttons of an answer do to others (`answers/rule-signs.ts`).
 */
import type { FxMoment } from '@ronnage/content-schema';
import type { EffectsMessage, QuestChange } from '@ronnage/protocol';
import { RuleSigns } from '../../answers/rule-signs';
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { toQuestUpdate } from '../../net/quest-messages';
import { ANSWERS } from '../answers/public';
import { FIGHTS } from '../fights/public';
import { SKILLS } from '../skills/public';

const QUEST_MOMENTS: Readonly<Record<QuestChange, FxMoment | null>> = {
  accepted: 'quest_accepted',
  stage: 'quest_step',
  progress: 'quest_count',
  abandoned: null,
};

/** A shield that ended so long ago can still be the one a blow broke (ms). */
const GONE_MS = 150;

export const effectsFeature = defineClientFeature({
  id: 'effects',
  after: ['answers', 'skills'],
  create({ around, find, me, skillCatalog, world }) {
    /** The last list of the own effects, and when it came. */
    let own: { readonly list: EffectsMessage['list']; readonly atMs: number } | null = null;
    /** The skill whose shield is shown. */
    let shielded: string | null = null;
    /** The one that has just gone: the blow that took it is told in a message of its own, maybe a frame later (P6). */
    let gone: { readonly skillId: string; readonly atMs: number } | null = null;
    const answers = world ? find(ANSWERS) : null;
    /** Null = nobody would see it. */
    const signs =
      world &&
      new RuleSigns({
        catalog: skillCatalog,
        guide: answers?.guide ?? null,
        selfId: () => me.id,
        ownRule: (form) => answers?.ruleOf(form) ?? null,
        placeOf: (id) => (id === me.id ? me.pose() : (around.mob(id) ?? around.player(id))),
        isOrdinary: (id) => around.mob(id)?.rare === false,
        marks: (nowMs) => find(FIGHTS)?.marks.all(nowMs) ?? [],
        ownShield: () =>
          shielded ?? (gone && performance.now() - gone.atMs < GONE_MS ? gone.skillId : null),
        usedAgoMs(form) {
          const place = answers?.changed().find((one) => one.form === form)?.place;
          const waits = place === undefined ? null : (find(SKILLS)?.cooldown(place) ?? null);
          return waits && waits.totalMs - waits.remainingMs;
        },
      });
    const shieldNow = () => find(FIGHTS)?.shield() ?? null;
    const showOwn = (entity: number, nowMs: number) => {
      const passedMs = own ? nowMs - own.atMs : 0;
      const list = (own?.list ?? [])
        .map((effect) => ({ ...effect, remainingMs: effect.remainingMs - passedMs }))
        .filter(({ remainingMs }) => remainingMs > 0);
      const shield = shieldNow();
      if (shield !== null && shield.skillId !== null) {
        const { remainingMs, skillId, totalMs } = shield;
        list.push({ skillId, kind: 'buff', remainingMs, totalMs });
      }
      world?.showEffects({ entity, list });
    };
    const forget = () => {
      own = null;
      shielded = null;
    };
    // The server tells of the effects of the chosen target only, so nobody would say when those of another one end.
    let target: number | null = null;
    /** The target, once it carries a sign. */
    let marked: number | null = null;
    return {
      hears: {
        // Before `strikes` shows the swings of the same message.
        combat_events: ({ events }) => {
          if (signs) world?.showStrikes(signs.blows(events, performance.now()));
        },
        effects(told) {
          // A list of the target before may still have been on its way.
          if (told.entity !== me.id && told.entity !== target) return;
          const nowMs = performance.now();
          const list = signs?.effects(told.entity, told.list, nowMs) ?? told.list;
          const message = list === told.list ? told : { ...told, list: [...list] };
          if (message.entity !== me.id) {
            marked = message.list.length > 0 ? target : null;
            return world?.showEffects(message);
          }
          own = { list: message.list, atMs: nowMs };
          if (shielded === null) world?.showEffects(message);
          else showOwn(message.entity, own.atMs);
        },
        // The shield goes with the next frame: only that one takes its shell away.
        died: () => void (own = null),
      },
      messages: {
        quest_update: on(toQuestUpdate, ({ change }) => {
          const moment = QUEST_MOMENTS[change];
          if (moment) world?.showOwnMoment(moment);
        }),
      },
      targetChanged(id) {
        target = id;
        if (marked === null || marked === id) return;
        world?.showEffects({ entity: marked, list: [] });
        marked = null;
      },
      selfReady: forget,
      roomChanged() {
        forget();
        target = marked = null;
        signs?.clear();
      },
      bodyChanged(body) {
        if (!('templateId' in body)) return;
        const from = signs?.slid(body.id, body, performance.now());
        // It comes sliding: dust all the way (P6).
        if (from) world?.showMomentAt(from.form as FxMoment, from.x, from.z, from.heading);
      },
      frame(nowMs) {
        const skillId = shieldNow()?.skillId ?? null;
        if (skillId === shielded || me.id === null) return;
        if (shielded !== null) gone = { skillId: shielded, atMs: nowMs };
        shielded = skillId;
        showOwn(me.id, nowMs);
      },
    };
  },
});
