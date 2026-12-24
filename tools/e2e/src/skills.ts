/**
 * M7 end-to-end scenario `skills` through the public entrypoint (docs/milestones/M7.md §12.1,
 * ADR 0031, ADR 0032): skills, cooldowns, effects and the server-side action bar.
 *
 * 1. A fresh verified warden joins: `skills.known` contains heavy_blow and iron_skin, `hotbar` is
 *    the default bar (M4.18, ADR 0072): the five warden skills in book order, slot 6 empty, the best healing
 *    draught on 7, the best mana draught on 8, 9 and 0 empty; no attack and no „sit“.
 * 2. `skill_use iron_skin` -> own `effects` with the buff, `cooldowns` has iron_skin; an immediate
 *    second use -> `skill_rejected {cooldown}` (with the request's `seq`).
 * 3. The buff leaves the own `effects` within `duration_s` + 1.5 s.
 * 4. In the beginner meadow `skill_use heavy_blow` at a passive mob at least `farM` away (moss beetles
 *    first: longears take fright). M4.16: the server walks the character there: `skill_approach` with
 *    the request's `seq`, then the `path` with it, on arrival a `combat_events` entry with
 *    `skill: 'skill.heavy_blow'` and `src` = self (a miss is retried after the cooldown, at most 3
 *    tries) and `skill_approach null`; an immediate repeat -> `skill_rejected {cooldown}`.
 * 5. `hotbar_set` slot 3 -> null, slot 5 -> the best mana draught, the last slot 9 -> a herb tea: each answered
 *    by the whole `hotbar`; attack and sit -> `hotbar_rejected {basic_action}` (they have their own buttons), a
 *    rune mage skill -> `{not_class_skill}`; slot 10 (beyond the 10-slot bar) -> `{slot_out_of_range}`.
 * 6. Leave, join again on a new connection: `hotbar` equals the saved bar.
 *
 * Uses the fixed coordinates of zone.greenhollow (docs/maps.md). Never logs credentials.
 */
import { randomBytes, randomInt } from 'node:crypto';
import {
  API_ROUTES,
  type CombatEventMessage,
  type CooldownsMessage,
  type EffectsMessage,
  type EffectView,
  type HotbarEntry,
  type HotbarRejectReason,
  MetaResponseSchema,
  type MobStateView,
  PROTOCOL_VERSION,
  type SkillRejectedMessage,
} from '@ronnage/protocol';
import { E2eError, check, sleep, waitFor } from './assert';
import { TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, type Joined } from './m2';
import { describeMobs, describeOwn, ownDead, walkRoute } from './m3';
import { fightMob } from './m4';
import { distance, formatPoint, type Point } from './movement';
import { PLAY_CONTENT, PLAY_ROUTES, pickBeginnerMob } from './play';
import type { ZoneClient } from './zone';

/** Content the scenario relies on (content/classes, content/skills, balance; skills.test.ts). */
export const SKILLS_CONTENT = {
  classId: 'class.warden',
  /** content/classes/warden.yaml `skills`, in order. */
  classSkills: [
    'skill.heavy_blow',
    'skill.iron_skin',
    'skill.battle_cry',
    'skill.hamstring',
    'skill.second_wind',
  ],
  heavyBlow: { id: 'skill.heavy_blow', rangeM: 2.5, cooldownS: 6, levelRequired: 1 },
  ironSkin: { id: 'skill.iron_skin', durationS: 10, cooldownS: 20, levelRequired: 1 },
  /** A skill of another class (rune mage) for `not_class_skill`. */
  foreignSkill: 'skill.spark_rune',
  /** A thing with a `use` for the last slot. */
  usable: 'item.herb_tea',
  /** balance.skills */
  hotbarSlots: 10,
  gcdS: 1,
  /** classes/warden.yaml combat.attack_range: below the heavy blow range, so a swing = in reach. */
  wardenAttackRangeM: 1.8,
  /** Beginner mobs in preference order (field longears take fright once at low HP, M4.13). */
  preferredMobs: ['mob.moss_beetle'],
} as const;

/** Timeouts and limits of the scenario (ms unless noted). */
export const SKILLS_LIMITS = {
  /** The whole scenario. */
  budget: 240_000,
  /** Slack after `duration_s` until the expired buff must be gone from `effects`. */
  expirySlack: 1_500,
  /** A living beginner mob shows up in view. */
  findMob: 20_000,
  /** M4.16: the first blow starts at least this far from the target (m, far out of the skill range). */
  farM: 6,
  /** A walk into range (`balance.skills.approach_max_s` 15) with its blow. */
  approach: 18_000,
  /** Heavy blow tries when it misses (each waits for the cooldown). */
  maxTries: 3,
  /** Re-sends after `out_of_range` / a GCD refusal before a try counts as failed. */
  maxResends: 10,
  /** Pause before re-sending after `out_of_range` or a GCD `cooldown`. */
  resendPause: 300,
  /** Best-effort end of the fight after the skill checks. */
  fight: 45_000,
} as const;

/** Letters for generated character names (letters only, balance.character.name). */
const NAME_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** A fresh warden on the reserved `.test` domain ("Dovedn" + 8 letters). Password never printed. */
export function freshSkillsPlayer(random: (n: number) => number = randomInt): E2ePlayer {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += NAME_LETTERS[random(NAME_LETTERS.length)];
  return {
    label: 'S',
    email: `e2e-skills-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Dovedn${suffix}`,
    classId: SKILLS_CONTENT.classId,
  };
}

/**
 * The default bar of a class (ADR 0072): up to five skills, slot 6 empty, the best healing draught on 7, the best
 * mana draught on 8, the rest empty. Written out here on purpose, not taken from the shared rule. Pure.
 */
export function defaultBarOf(
  classSkills: readonly string[],
  slots: number = SKILLS_CONTENT.hotbarSlots,
): (HotbarEntry | null)[] {
  check(classSkills.length <= 5, 'more than five skills: the scenario knows no such default bar');
  const bar: (HotbarEntry | null)[] = Array.from({ length: slots }, () => null);
  classSkills.forEach((id, slot) => (bar[slot] = { type: 'skill', id }));
  if (slots > 6) bar[6] = { type: 'draught', id: 'healing' };
  if (slots > 7) bar[7] = { type: 'draught', id: 'mana' };
  return bar.slice(0, slots);
}

/** Whether two bars hold the same entries in the same slots. Pure. */
export function sameBar(
  a: readonly (HotbarEntry | null)[] | undefined,
  b: readonly (HotbarEntry | null)[],
): boolean {
  if (!a || a.length !== b.length) return false;
  return a.every((entry, i) => {
    const other = b[i];
    if (entry === null || other === null || other === undefined) return entry === (other ?? null);
    return entry.type === other.type && entry.id === other.id;
  });
}

/** A copy of `bar` with `entry` in `slot` (what the server answers to an accepted set). Pure. */
export function withSlot(
  bar: readonly (HotbarEntry | null)[],
  slot: number,
  entry: HotbarEntry | null,
): (HotbarEntry | null)[] {
  return bar.map((current, i) => (i === slot ? entry : current));
}

/** The view of `skillId` in an `effects` message, undefined when absent. Pure. */
export function effectOf(
  message: EffectsMessage | undefined,
  skillId: string,
): EffectView | undefined {
  return message?.list.find((effect) => effect.skillId === skillId);
}

/** Whether a `cooldowns` snapshot has a running cooldown of `skillId`. Pure. */
export function hasCooldown(message: CooldownsMessage | undefined, skillId: string): boolean {
  return (
    message?.entries.some((entry) => entry.skillId === skillId && entry.remainingMs > 0) ?? false
  );
}

/** The first `combat_events` entry of `skillId` dealt by `self` to `target` (any target when omitted). Pure. */
export function skillHitOf(
  events: readonly CombatEventMessage[],
  self: number,
  skillId: string,
  target?: number,
): CombatEventMessage | undefined {
  return events.find(
    (e) =>
      e.skill === skillId &&
      e.src === self &&
      e.heal !== true &&
      e.periodic !== true &&
      (target === undefined || e.dst === target),
  );
}

/**
 * The beginner mob to attack: the nearest living preferred one (moss beetle), else any beginner mob
 * (`pickBeginnerMob`). Pure.
 */
export function pickSkillTarget(
  mobs: readonly MobStateView[],
  own: Point,
  killed: ReadonlySet<number>,
): MobStateView | undefined {
  return (
    pickBeginnerMob(mobs, own, killed, SKILLS_CONTENT.preferredMobs) ??
    pickBeginnerMob(mobs, own, killed, PLAY_CONTENT.beginnerMobs)
  );
}

/** Waits for the `skill_rejected` answer with `seq` (after index `from`) and returns it. */
async function rejectionFor(zone: ZoneClient, from: number, seq: number, timeout: number) {
  return waitFor(
    `${zone.label}: skill_rejected for skill_use seq ${seq}`,
    timeout,
    () => zone.skillRejections.slice(from).find((r) => r.seq === seq),
    () => `skill_rejected log ${JSON.stringify(zone.skillRejections.slice(from))}`,
  );
}

function expectCooldownRefusal(zone: ZoneClient, rejection: SkillRejectedMessage, skillId: string) {
  check(
    rejection.skillId === skillId &&
      rejection.reason === 'cooldown' &&
      rejection.i18nKey === 'error.skill_cooldown',
    `${zone.label}: immediate second ${skillId} answered ${JSON.stringify(rejection)}, expected cooldown`,
  );
}

/** Step 1: known skills and the default bar after the join. */
async function checkJoinState(joined: Joined, log: (line: string) => void): Promise<void> {
  const { zone } = joined;
  const skills = await waitFor(
    `${zone.label} receives skills`,
    TIMEOUTS.message,
    () => zone.skills,
  );
  for (const id of [SKILLS_CONTENT.heavyBlow.id, SKILLS_CONTENT.ironSkin.id]) {
    check(
      skills.known.includes(id),
      `${zone.label}: skills.known ${JSON.stringify(skills.known)} lacks ${id}`,
    );
  }
  const expected = defaultBarOf(SKILLS_CONTENT.classSkills);
  const hotbar = await waitFor(
    `${zone.label} receives hotbar`,
    TIMEOUTS.message,
    () => zone.hotbar,
  );
  check(
    sameBar(hotbar.slots, expected),
    `${zone.label}: hotbar ${JSON.stringify(hotbar.slots)}, expected the default ${JSON.stringify(expected)}`,
  );
  await waitFor(`${zone.label} receives cooldowns`, TIMEOUTS.message, () => zone.cooldowns);
  log(`  skills.known ${JSON.stringify(skills.known)}, default hotbar`);
}

/** Steps 2-3: self buff, its cooldown, the refusal, the expiry. */
async function checkSelfBuff(joined: Joined, log: (line: string) => void): Promise<void> {
  const { zone, self } = joined;
  const { id, durationS } = SKILLS_CONTENT.ironSkin;
  const cooldownsFrom = zone.cooldownsLog.length;
  const sentAt = Date.now();
  zone.skillUse(id);
  const applied = await waitFor(
    `${zone.label}: own effects with ${id}`,
    TIMEOUTS.message,
    () => {
      const view = effectOf(zone.effectsOf(self), id);
      return view?.kind === 'buff' ? view : undefined;
    },
    () => `effects log ${JSON.stringify(zone.effectsLog)}`,
  );
  check(
    applied.totalMs === durationS * 1000,
    `${zone.label}: ${id} totalMs ${applied.totalMs}, content says ${durationS * 1000}`,
  );
  await waitFor(
    `${zone.label}: cooldowns with ${id}`,
    TIMEOUTS.message,
    () => zone.cooldownsLog.slice(cooldownsFrom).find((c) => hasCooldown(c.message, id)),
    () => `cooldowns log ${JSON.stringify(zone.cooldownsLog.slice(cooldownsFrom))}`,
  );
  const rejectedFrom = zone.skillRejections.length;
  const again = zone.skillUse(id);
  expectCooldownRefusal(zone, await rejectionFor(zone, rejectedFrom, again, TIMEOUTS.message), id);
  log(`  ${id}: buff ${applied.totalMs} ms, cooldown running, second use refused (cooldown)`);

  const deadline = sentAt + durationS * 1000 + SKILLS_LIMITS.expirySlack;
  await waitFor(
    `${zone.label}: ${id} gone from the own effects within ${durationS} s + ${SKILLS_LIMITS.expirySlack} ms`,
    Math.max(0, deadline - Date.now()),
    () => (effectOf(zone.effectsOf(self), id) ? undefined : true),
    () => `effects log ${JSON.stringify(zone.effectsLog)}`,
  );
  log(`  ${id} expired after ${((Date.now() - sentAt) / 1000).toFixed(1)} s`);
}

/** Step 4: a damage skill on a beginner mob, then the cooldown refusal. */
async function checkDamageSkill(joined: Joined, log: (line: string) => void): Promise<void> {
  const { zone, self } = joined;
  const { id, cooldownS } = SKILLS_CONTENT.heavyBlow;
  check((await walkRoute(joined, PLAY_ROUTES.spawnToMeadow)) === 'arrived', 'S died on the way');
  const killed = new Set(zone.combatEvents.filter((e) => e.killed).map((e) => e.dst));
  const mob = await waitFor(
    `${zone.label}: a living beginner mob in view`,
    SKILLS_LIMITS.findMob,
    () => {
      const own = ownPosition(joined);
      if (!own) return undefined;
      const far = zone.mobs().filter((other) => distance(own, other) >= SKILLS_LIMITS.farM);
      return pickSkillTarget(far, own, killed);
    },
    () => describeMobs(zone),
  );
  const from = ownPosition(joined);
  log(
    `  ${id} at ${mob.templateId} #${mob.id} at ${formatPoint(mob)}, ${from ? distance(from, mob).toFixed(1) : '?'} m away`,
  );
  const approachesBefore = zone.skillApproaches.length;
  let hit: CombatEventMessage | undefined;
  for (let attempt = 1; attempt <= SKILLS_LIMITS.maxTries && !hit; attempt++) {
    let resends = 0;
    for (;;) {
      check(!ownDead(joined), `${zone.label} died fighting #${mob.id}`);
      const target = zone.mob(mob.id);
      check(target && !target.dead, `${zone.label}: #${mob.id} died before ${id} landed`);
      const from = zone.combatEvents.length;
      const rejectedFrom = zone.skillRejections.length;
      const sent = zone.skillUse(id, mob.id);
      const answer = await waitFor(
        `${zone.label}: ${id} hit or skill_rejected (seq ${sent})`,
        SKILLS_LIMITS.approach,
        () => {
          const entry = skillHitOf(zone.combatEvents.slice(from), self, id, mob.id);
          if (entry) return { entry };
          const rejected = zone.skillRejections.slice(rejectedFrom).find((r) => r.seq === sent);
          return rejected ? { rejected } : undefined;
        },
      );
      if ('entry' in answer && answer.entry) {
        if (!answer.entry.miss) hit = answer.entry;
        else log(`  try ${attempt}: ${id} missed, waiting for the cooldown`);
        break;
      }
      const reason = answer.rejected?.reason;
      check(
        (reason === 'out_of_range' || reason === 'cooldown') && resends < SKILLS_LIMITS.maxResends,
        `${zone.label}: ${id} on #${mob.id} refused ${JSON.stringify(answer.rejected)} (${describeOwn(joined)}; ${describeMobs(zone)})`,
      );
      resends++;
      await sleep(SKILLS_LIMITS.resendPause);
    }
    if (!hit && attempt < SKILLS_LIMITS.maxTries) await sleep(cooldownS * 1000 + 200);
  }
  if (!hit) throw new E2eError(`${zone.label}: ${id} missed ${SKILLS_LIMITS.maxTries} times`);
  log(`  ${id} hit #${mob.id} for ${hit.dmg}${hit.crit ? ' (crit)' : ''}`);
  const [walk, ...later] = zone.skillApproaches.slice(approachesBefore);
  const path = walk ? zone.paths[walk.paths] : undefined;
  check(
    walk?.message.approach?.skillId === id &&
      walk.message.approach.targetId === mob.id &&
      path?.seq === walk.message.approach.seq,
    `${zone.label}: ${id} from afar: skill_approach ${JSON.stringify(walk)}, next path seq ${path?.seq}`,
  );
  check(
    later.at(-1)?.message.approach === null,
    `${zone.label}: the walk into range never ended: ${JSON.stringify(later)}`,
  );
  log('  the walk into range was announced before its path and ended with the blow');

  const rejectedFrom = zone.skillRejections.length;
  const repeat = zone.skillUse(id, mob.id);
  expectCooldownRefusal(zone, await rejectionFor(zone, rejectedFrom, repeat, TIMEOUTS.message), id);
  log(`  immediate repeat refused (cooldown)`);

  // Best effort: finish the mob so the leave in step 6 is not a combat-logout linger.
  const target = zone.mob(mob.id);
  if (target && !target.dead && !hit.killed) {
    try {
      const result = await fightMob(joined, mob.id, Date.now() + SKILLS_LIMITS.fight, log);
      log(`  fight ended: ${result}`);
    } catch (error) {
      log(`  finishing the fight failed (${(error as Error).message}); continuing`);
    }
  }
}

/** Pause between two `hotbar_set` messages (transport limit 4/s). */
const HOTBAR_SET_GAP_MS = 260;

/** Step 5: edit the bar; returns the saved bar. */
async function editBar(
  joined: Joined,
  log: (line: string) => void,
): Promise<(HotbarEntry | null)[]> {
  const { zone } = joined;
  let bar = zone.hotbar?.slots ?? defaultBarOf(SKILLS_CONTENT.classSkills);
  const edits: Array<[number, HotbarEntry | null]> = [
    [3, null],
    [5, { type: 'draught', id: 'mana' }],
    // M4.9: the last of the 10 slots (key 0).
    [SKILLS_CONTENT.hotbarSlots - 1, { type: 'item', id: SKILLS_CONTENT.usable }],
  ];
  for (const [slot, entry] of edits) {
    await sleep(HOTBAR_SET_GAP_MS);
    const from = zone.hotbarLog.length;
    const expected = withSlot(bar, slot, entry);
    zone.hotbarSet(slot, entry);
    const answer = await waitFor(
      `${zone.label}: hotbar after hotbar_set slot ${slot}`,
      TIMEOUTS.message,
      () => zone.hotbarLog[from],
      () => `hotbar_rejected log ${JSON.stringify(zone.hotbarRejections)}`,
    );
    check(
      sameBar(answer.slots, expected),
      `${zone.label}: hotbar ${JSON.stringify(answer.slots)}, expected ${JSON.stringify(expected)}`,
    );
    bar = expected;
  }
  const foreign: HotbarEntry = { type: 'skill', id: SKILLS_CONTENT.foreignSkill };
  const refusals: [number, HotbarEntry, HotbarRejectReason][] = [
    // M4.18: attack and sit are not for the bar.
    [2, { type: 'action', id: 'attack' }, 'basic_action'],
    [2, { type: 'action', id: 'sit' }, 'basic_action'],
    [2, foreign, 'not_class_skill'],
    // M4.9: one slot beyond the 10-slot bar (the protocol allows 0–11).
    [SKILLS_CONTENT.hotbarSlots, { type: 'draught', id: 'healing' }, 'slot_out_of_range'],
  ];
  for (const [slot, entry, reason] of refusals) {
    await sleep(HOTBAR_SET_GAP_MS);
    const from = zone.hotbarRejections.length;
    const bars = zone.hotbarLog.length;
    zone.hotbarSet(slot, entry);
    const answer = await waitFor(
      `${zone.label}: hotbar_rejected ${reason}`,
      TIMEOUTS.message,
      () => zone.hotbarRejections[from],
    );
    check(
      answer.reason === reason && answer.slot === slot && zone.hotbarLog.length === bars,
      `${zone.label}: ${entry.id} on ${slot} answered ${JSON.stringify(answer)}, expected ${reason}`,
    );
  }
  log(
    `  bar ${JSON.stringify(bar.map((e) => e?.id ?? null))}; attack, sit, a foreign skill and slot ${SKILLS_CONTENT.hotbarSlots} refused`,
  );
  return bar;
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runSkills(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const open: ZoneClient[] = [];
  const started = Date.now();

  log(`skills: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    log(
      '1. fresh account S (warden, verified through the mail sink), join, skills + default hotbar',
    );
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    const actor = await prepareActor(http, freshSkillsPlayer(), password, log);
    const s = await join(baseUrl, 'S', actor);
    open.push(s.zone);
    await checkJoinState(s, log);

    log(`2.-3. ${SKILLS_CONTENT.ironSkin.id}: buff, cooldown, refusal, expiry`);
    await checkSelfBuff(s, log);

    log(`4. walk to the beginner meadow, ${SKILLS_CONTENT.heavyBlow.id} on a mob`);
    await checkDamageSkill(s, log);

    log('5. hotbar_set: slot 3 -> empty, the best draught and a tea; attack and sit are refused');
    const saved = await editBar(s, log);

    log('6. leave, join again on a new connection: the saved bar comes back');
    await s.zone.leave();
    const again = await join(baseUrl, 'S2', actor);
    open.push(again.zone);
    const hotbar = await waitFor('S2 receives hotbar', TIMEOUTS.message, () => again.zone.hotbar);
    check(
      sameBar(hotbar.slots, saved),
      `S2: hotbar after the rejoin ${JSON.stringify(hotbar.slots)}, saved ${JSON.stringify(saved)}`,
    );
    log('  hotbar survived the rejoin');

    for (const client of open) {
      check(
        client.errors.length === 0,
        `${client.label}: unexpected error messages ${JSON.stringify(client.errors)}`,
      );
    }
    const elapsed = Date.now() - started;
    log(`  skills took ${(elapsed / 1000).toFixed(1)} s`);
    check(
      elapsed <= SKILLS_LIMITS.budget,
      `skills took ${(elapsed / 1000).toFixed(1)} s, budget ${(SKILLS_LIMITS.budget / 1000).toFixed(0)} s`,
    );
  } finally {
    await Promise.all(open.map((client) => client.leaveQuietly()));
  }
}
