/**
 * M5 end-to-end scenario `loot` through the public entrypoint (docs/milestones/M5.md §7, ADR
 * 0027/0028), extended by M4.10 (docs/milestones/M4.10.md §11, ADR 0035: automatic pickup, 10 s
 * protection, 15 s lifetime, `expiring`): two fresh verified accounts (A warden, B rune mage, mail
 * sink). Both get their starter kit in the first full `inventory`, B sees A's weapon and shield
 * (`PlayerState.weapon` / `offhand`). A switches the automatic pickup off (`set_auto_loot {on:
 * false}`), B keeps the default (on). A walks to the beginner meadow (B follows) and kills passive
 * level-1 mobs until one of the kills drops something A owns (≤ LOOT_LIMITS.maxKills kills); B
 * stands on it with auto pickup on and does not get it, tries `loot_pickup` during the protection
 * and gets `loot_rejected not_owner`; A picks the drop up by hand (`inventory_delta` reason `loot`
 * with `gained`), the entry disappears for both. Then A switches the automatic pickup on and kills
 * until a drop lands in A's bag WITHOUT any `loot_pickup` / `loot_pickup_nearest` from A. With
 * both switched off, the next owned drop stays untouched: protected at first, unprotected after
 * `protect_s`, `expiring` from `despawn_s − expiry_warning_s`, gone within `despawn_s` + 2 s. A
 * takes the buckler off and puts it back on (`stats.pdef` drops and returns, B sees `offhand`
 * change), destroys the healing draughts, gets `inventory_rejected not_found` for an unknown
 * instance, and after a relog has exactly the same inventory (revision, instances, money). Never
 * logs credentials.
 */
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import {
  API_ROUTES,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  type InventoryDeltaMessage,
  type LootStateView,
} from '@ronnage/protocol';
import { check, fail, sleep, waitFor } from './assert';
import { TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import { E2eHttp, expectOk } from './http';
import {
  DropLifetime,
  dropLifetimeProblems,
  inventoryFingerprint,
  itemAt,
  ownedDropsNear,
  quantityOf,
  type InventoryView,
} from './inventory';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, type Actor, type Joined } from './m2';
import { describeMobs, describeOwn, ownDead, walkRoute } from './m3';
import { fightMob } from './m4';
import { distance, formatPoint, type Point } from './movement';
import { PLAY_ROUTES, pickBeginnerMob } from './play';
import type { ZoneClient } from './zone';

/** Content the scenario relies on (content/classes/*.yaml, content/items, balance.loot). */
export const LOOT_CONTENT = {
  /** Warden starter kit (content/classes/warden.yaml `starting_items`). */
  wardenKit: {
    'equip:right_hand': 'item.oak_cudgel',
    'equip:left_hand': 'item.wooden_buckler',
    'equip:head': 'item.leather_cap',
  },
  /** Rune mage starter weapon. */
  mageWeapon: 'item.apprentice_staff',
  draught: 'item.healing_draught',
  /** Two draughts in the warden kit (one stack). */
  wardenDraughts: 2,
  currencyPrefix: 'currency.',
  /** A drop lies within balance.loot.scatter_radius_m (0.9 m) of the corpse, snapped. */
  dropRadiusM: 3,
  /** M4.10 `balance.loot` (content/balance.yaml; loot.test.ts checks they match). */
  rules: {
    protectS: 10,
    despawnS: 15,
    expiryWarningS: 5,
    autoPickupRadiusM: 3.5,
  },
} as const;

/** Limits (ms unless noted). */
export const LOOT_LIMITS = {
  budget: 660_000,
  /** Hunting until a kill drops something (money ≥ 50 % per kill, M5.md §13 W1 ↔ W3). */
  huntBudget: 200_000,
  maxKills: 15,
  fight: 60_000,
  findMob: 20_000,
  /** The drop appears in the state after the kill (same tick as the death, plus the patch). */
  dropAppears: 2_500,
  /** A pickup (approach + transaction + commit). */
  pickup: 8_000,
  restBelowHpShare: 0.5,
  restUntilHpShare: 0.9,
  /**
   * M4.10: B's checks and A's manual pickup must be done this long before the 10 s protection
   * ends (afterwards B, standing on the drop with auto pickup on, could take it).
   */
  protectionMarginMs: 2_000,
  /** M4.10: B stands this close to A's drop (well inside the 3.5 m auto pickup radius). */
  standOnDropM: 1.5,
  /** M4.10: B keeps auto pickup on next to the protected drop for this long (≈ 15 ticks). */
  autoIdleMs: 1_500,
  /** M4.10: B re-joins A when farther away than this while A hunts. */
  followM: 6,
  followEveryMs: 1_000,
  /** M4.10: after a kill an automatic pickup (claim + transaction + commit) arrives within this. */
  autoPickup: 6_000,
  /** M4.10: a drop is first seen at most this long after it appeared (lower bounds of the timings). */
  sightSlackMs: 2_500,
  /** M4.10 §11: an untouched drop is gone within despawn_s + this. */
  lateSlackMs: 2_000,
} as const;

const NAME_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** A fresh identity on the reserved `.test` domain ("Lup" + 8 letters). */
export function freshLootPlayer(
  label: 'A' | 'B',
  classId: string,
  random: (n: number) => number = randomInt,
): E2ePlayer {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += NAME_LETTERS[random(NAME_LETTERS.length)];
  return {
    label,
    email: `e2e-loot-${label.toLowerCase()}-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Lup${suffix}`,
    classId,
  };
}

/** Problems of a warden's first inventory against the starter kit (empty = ok). Pure. */
export function wardenKitProblems(view: InventoryView): string[] {
  const problems: string[] = [];
  for (const [slot, itemId] of Object.entries(LOOT_CONTENT.wardenKit)) {
    const item = itemAt(view, slot);
    if (item?.itemId !== itemId) problems.push(`${slot} holds ${item?.itemId ?? 'nothing'}`);
  }
  const draughts = quantityOf(view, LOOT_CONTENT.draught);
  if (draughts !== LOOT_CONTENT.wardenDraughts) {
    problems.push(`${draughts} healing draught(s), expected ${LOOT_CONTENT.wardenDraughts}`);
  }
  if (view.currency !== 0) problems.push(`money ${view.currency}, expected 0`);
  if (view.revision < 1) problems.push(`revision ${view.revision}, expected >= 1 (kit granted)`);
  return problems;
}

const hpShare = (zone: ZoneClient): number =>
  zone.vitals && zone.vitals.maxHp > 0 ? zone.vitals.hp / zone.vitals.maxHp : 0;

const describeLoot = (zone: ZoneClient): string => {
  const drops = zone
    .loot()
    .map((d) => `#${d.id} ${d.qty}× ${d.itemId} owner ${d.ownerId} @${formatPoint(d)}`);
  return `${zone.label} sees ${drops.length} drop(s)${drops.length ? `: ${drops.join('; ')}` : ''}`;
};

async function waitInventory(joined: Joined): Promise<InventoryView> {
  return waitFor(
    `${joined.zone.label} receives its inventory`,
    TIMEOUTS.message,
    () => joined.zone.inventory,
  );
}

/** Waits for the next `inventory_delta` after `since` deltas with `reason`. */
async function waitDelta(
  zone: ZoneClient,
  since: number,
  reason: InventoryDeltaMessage['reason'],
  timeout: number = TIMEOUTS.message,
): Promise<InventoryDeltaMessage> {
  return waitFor(
    `${zone.label} receives inventory_delta ${reason}`,
    timeout,
    () => zone.inventoryDeltas.slice(since).find((delta) => delta.reason === reason),
    () =>
      `deltas ${JSON.stringify(zone.inventoryDeltas.slice(since))}, rejections ${JSON.stringify(
        zone.inventoryRejections,
      )} / ${JSON.stringify(zone.lootRejections)}`,
  );
}

/** M4.10: keeps `follower` near `leader` (run `move_to` when farther than `followM`). */
function follow(follower: Joined, leader: Joined): () => void {
  const timer = setInterval(() => {
    const own = ownPosition(follower);
    const target = ownPosition(leader);
    if (!own || !target || own.moving || ownDead(follower)) return;
    if (distance(own, target) > LOOT_LIMITS.followM) follower.zone.moveTo(target.x, target.z, true);
  }, LOOT_LIMITS.followEveryMs);
  return () => clearInterval(timer);
}

type HuntOutcome =
  | { kind: 'drop'; drop: LootStateView; seenAt: number }
  | { kind: 'auto'; delta: InventoryDeltaMessage };

/** Polls `probe` until it returns a value or `timeout` ms pass (undefined then). */
async function pollFor<T>(timeout: number, probe: () => T | undefined): Promise<T | undefined> {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = probe();
    if (value !== undefined) return value;
    if (Date.now() >= deadline) return undefined;
    await sleep(50);
  }
}

/**
 * M4.10: what happens after a kill with A's automatic pickup ON: the `inventory_delta loot` that
 * the server's pickup produced (A walks next to a drop lying outside the radius, which is still
 * not a pickup message), or undefined when the kill dropped nothing.
 */
async function awaitAutoPickup(
  a: Joined,
  corpse: Point,
  seen: Set<number>,
  deltaMark: number,
): Promise<InventoryDeltaMessage | undefined> {
  const killedAt = Date.now();
  const radius = LOOT_CONTENT.rules.autoPickupRadiusM;
  let sawDrop: LootStateView | undefined;
  let walked = false;
  for (;;) {
    const delta = a.zone.inventoryDeltas.slice(deltaMark).find((d) => d.reason === 'loot');
    if (delta) return delta;
    const drop = ownedDropsNear(a.zone.loot(), a.self, corpse, LOOT_CONTENT.dropRadiusM, seen)[0];
    if (drop) {
      sawDrop = drop;
      const own = ownPosition(a);
      if (!walked && own && distance(own, drop) > radius - 0.3) {
        // Outside the radius (the mob fled a little): walk there; still no pickup message.
        a.zone.moveTo(drop.x, drop.z);
        walked = true;
      }
    }
    const elapsed = Date.now() - killedAt;
    if (!sawDrop && elapsed > LOOT_LIMITS.dropAppears) return undefined;
    if (elapsed > LOOT_LIMITS.dropAppears + LOOT_LIMITS.autoPickup) {
      fail(
        `A: drop #${sawDrop?.id ?? '?'} ${sawDrop?.itemId ?? ''} was not picked up automatically ` +
          `within ${((LOOT_LIMITS.dropAppears + LOOT_LIMITS.autoPickup) / 1000).toFixed(1)} s ` +
          `(${describeLoot(a.zone)}; A at ${describeOwn(a)}; loot_rejected ${JSON.stringify(
            a.zone.lootRejections.slice(-3),
          )})`,
      );
    }
    await sleep(50);
  }
}

/**
 * Hunts beginner mobs until a kill leaves a drop owned by A (`mode` `drop`, A's automatic pickup
 * OFF; returns the drop and when it was first seen) or, with `mode` `auto` (pickup ON), until a
 * kill's drop lands in A's bag on its own (returns that `inventory_delta`).
 */
async function hunt(
  a: Joined,
  log: (line: string) => void,
  mode: 'drop' | 'auto',
  onKill?: () => void,
): Promise<HuntOutcome> {
  const deadline = Date.now() + LOOT_LIMITS.huntBudget;
  const seen = new Set(a.zone.loot().map((drop) => drop.id));
  const deltaMark = a.zone.inventoryDeltas.length;
  let kills = 0;
  for (;;) {
    check(
      Date.now() < deadline && kills < LOOT_LIMITS.maxKills,
      `A: no ${mode === 'auto' ? 'automatic pickup' : 'owned drop'} after ${kills} kill(s) (${describeLoot(a.zone)})`,
    );
    check(!ownDead(a), `A died in the beginner meadow (${describeOwn(a)})`);
    if (hpShare(a.zone) < LOOT_LIMITS.restBelowHpShare) {
      log(`  HP ${a.zone.vitals?.hp}/${a.zone.vitals?.maxHp}: resting`);
      await waitFor('A rests', Math.max(1, deadline - Date.now()), () =>
        hpShare(a.zone) >= LOOT_LIMITS.restUntilHpShare ? true : undefined,
      );
      continue;
    }
    const killed = new Set(a.zone.combatEvents.filter((e) => e.killed).map((e) => e.dst));
    const mob = await waitFor(
      'A: a living beginner mob in view',
      Math.max(1, Math.min(LOOT_LIMITS.findMob, deadline - Date.now())),
      () => {
        const own = ownPosition(a);
        return own ? pickBeginnerMob(a.zone.mobs(), own, killed) : undefined;
      },
      () => describeMobs(a.zone),
    );
    const result = await fightMob(
      a,
      mob.id,
      Math.min(Date.now() + LOOT_LIMITS.fight, deadline),
      log,
    );
    check(result !== 'died', `A died fighting ${mob.templateId} #${mob.id}`);
    if (result !== 'killed') continue;
    kills++;
    const corpse: Point = a.zone.mob(mob.id) ?? mob;
    if (mode === 'auto') {
      // Review correctness-1: a player intent right when the kill's drops are being claimed.
      onKill?.();
      const delta = await awaitAutoPickup(a, corpse, seen, deltaMark);
      for (const other of a.zone.loot()) seen.add(other.id);
      log(
        `  kill ${kills}: ${mob.templateId} #${mob.id} at ${formatPoint(corpse)} -> ` +
          (delta ? `picked up automatically: ${JSON.stringify(delta.gained ?? [])}` : 'no drop'),
      );
      if (delta) return { kind: 'auto', delta };
      continue;
    }
    const drop = await pollFor(
      LOOT_LIMITS.dropAppears,
      () => ownedDropsNear(a.zone.loot(), a.self, corpse, LOOT_CONTENT.dropRadiusM, seen)[0],
    );
    const seenAt = Date.now();
    for (const other of a.zone.loot()) seen.add(other.id);
    log(
      `  kill ${kills}: ${mob.templateId} #${mob.id} at ${formatPoint(corpse)} -> ` +
        (drop ? `drop #${drop.id} ${drop.qty}× ${drop.itemId} (${drop.rarity})` : 'no drop'),
    );
    if (drop) return { kind: 'drop', drop, seenAt };
  }
}

async function huntForDrop(
  a: Joined,
  log: (line: string) => void,
): Promise<{ drop: LootStateView; seenAt: number }> {
  const outcome = await hunt(a, log, 'drop');
  check(outcome.kind === 'drop', 'A: hunt ended without a drop');
  return outcome;
}

/** Milliseconds left of a drop's protection first seen at `seenAt` (minus the safety margin). */
const protectionLeftMs = (seenAt: number): number =>
  LOOT_CONTENT.rules.protectS * 1000 - LOOT_LIMITS.protectionMarginMs - (Date.now() - seenAt);

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runLoot(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const open: ZoneClient[] = [];
  const started = Date.now();

  log(`loot: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    // 1. Two fresh verified accounts, starter kits, visible gear ------------------------------
    log("1. fresh accounts A (warden) and B (rune mage), starter kits, B sees A's gear");
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    const actorA: Actor = await prepareActor(
      http,
      freshLootPlayer('A', 'class.warden'),
      password,
      log,
    );
    const actorB: Actor = await prepareActor(
      http,
      freshLootPlayer('B', 'class.rune_mage'),
      password,
      log,
    );
    let a = await join(baseUrl, 'A', actorA);
    open.push(a.zone);
    // M4.10: A picks up by hand until step 3b; B keeps the default (automatic pickup on).
    a.zone.setAutoLoot(false);
    const b = await join(baseUrl, 'B', actorB);
    open.push(b.zone);
    const kitA = await waitInventory(a);
    const kitProblems = wardenKitProblems(kitA);
    check(kitProblems.length === 0, `A: starter kit: ${kitProblems.join('; ')}`);
    const kitB = await waitInventory(b);
    check(
      itemAt(kitB, 'equip:right_hand')?.itemId === LOOT_CONTENT.mageWeapon,
      `B: right hand holds ${itemAt(kitB, 'equip:right_hand')?.itemId ?? 'nothing'}, expected ${LOOT_CONTENT.mageWeapon}`,
    );
    await waitFor(
      'B sees A with cudgel and buckler',
      TIMEOUTS.visibility,
      () => {
        const seen = b.zone.player(a.self);
        return seen?.weapon === LOOT_CONTENT.wardenKit['equip:right_hand'] &&
          seen.offhand === LOOT_CONTENT.wardenKit['equip:left_hand']
          ? true
          : undefined;
      },
      () => JSON.stringify(b.zone.player(a.self) ?? null),
    );
    log(
      `  A: ${kitA.items.length} item(s), revision ${kitA.revision}; B: ${kitB.items.length} item(s)`,
    );

    // 2. Hunt until A owns a drop ----------------------------------------------------------
    log(
      '2. both walk to the beginner meadow, A (auto pickup off) hunts until a kill drops something, B follows',
    );
    const [walkA, walkB] = await Promise.all([
      walkRoute(a, PLAY_ROUTES.spawnToMeadow),
      walkRoute(b, PLAY_ROUTES.spawnToMeadow),
    ]);
    check(walkA === 'arrived' && walkB === 'arrived', 'A or B died on the way to the meadow');
    const stopFollowing = follow(b, a);
    let found: { drop: LootStateView; seenAt: number };
    try {
      found = await huntForDrop(a, log);
    } finally {
      stopFollowing();
    }
    const { drop, seenAt } = found;

    // 3. B (auto pickup on) stands on it and may not take it; A picks it up by hand ----------
    log(
      `3. B (auto pickup on) stands on drop #${drop.id} during the protection, tries it, then A picks it up`,
    );
    const bDeltaMark = b.zone.inventoryDeltas.length;
    const bLootRejectionMark = b.zone.lootRejections.length;
    const seenByB = await waitFor(
      `B sees drop #${drop.id}`,
      Math.max(1, Math.min(TIMEOUTS.visibility, protectionLeftMs(seenAt))),
      () => b.zone.lootDrop(drop.id),
      () => describeLoot(b.zone),
    );
    check(
      seenByB.ownerId === a.self && seenByB.isProtected,
      `B: drop #${drop.id} ownerId ${seenByB.ownerId} protected ${String(seenByB.isProtected)}, expected A (${a.self}) during the protection`,
    );
    b.zone.moveTo(drop.x, drop.z, true);
    await waitFor(
      `B stands within ${LOOT_LIMITS.standOnDropM} m of drop #${drop.id}`,
      Math.max(1, protectionLeftMs(seenAt) - LOOT_LIMITS.autoIdleMs),
      () => {
        const own = ownPosition(b);
        return own && distance(own, drop) <= LOOT_LIMITS.standOnDropM ? true : undefined;
      },
      () =>
        `B at ${describeOwn(b)}, ${(protectionLeftMs(seenAt) / 1000).toFixed(1)} s of the protection left`,
    );
    await sleep(LOOT_LIMITS.autoIdleMs);
    const stillThere = b.zone.lootDrop(drop.id);
    check(
      stillThere?.ownerId === a.self,
      `B (auto pickup on, standing on it): drop #${drop.id} ${stillThere ? `owner ${stillThere.ownerId}` : 'vanished'} during the protection`,
    );
    check(
      !b.zone.inventoryDeltas.slice(bDeltaMark).some((delta) => delta.reason === 'loot') &&
        b.zone.lootRejections.length === bLootRejectionMark,
      `B: automatic pickup touched A's protected drop (deltas ${JSON.stringify(b.zone.inventoryDeltas.slice(bDeltaMark))}, rejections ${JSON.stringify(b.zone.lootRejections.slice(bLootRejectionMark))})`,
    );
    log(`  B stood on it with auto pickup on for ${LOOT_LIMITS.autoIdleMs} ms: untouched`);
    const bRejectionsBefore = b.zone.lootRejections.length;
    b.zone.lootPickup(drop.id);
    const rejected = await waitFor(
      `B gets loot_rejected for drop #${drop.id}`,
      TIMEOUTS.message,
      () => b.zone.lootRejections.slice(bRejectionsBefore).find((r) => r.lootId === drop.id),
    );
    check(
      rejected.reason === 'not_owner' && rejected.i18nKey === 'error.loot.not_owner',
      `B: loot_rejected ${JSON.stringify(rejected)}, expected not_owner`,
    );
    check(b.zone.lootDrop(drop.id), `B: drop #${drop.id} vanished after a refused pickup`);
    log('  B: loot_rejected not_owner');
    check(
      protectionLeftMs(seenAt) > 0,
      `B's checks took too long: only ${((protectionLeftMs(seenAt) + LOOT_LIMITS.protectionMarginMs) / 1000).toFixed(1)} s of the ${LOOT_CONTENT.rules.protectS} s protection left for A's pickup`,
    );

    const before = a.zone.inventory as InventoryView;
    const deltasBefore = a.zone.inventoryDeltas.length;
    a.zone.lootPickup(drop.id);
    const lootDelta = await waitDelta(a.zone, deltasBefore, 'loot', LOOT_LIMITS.pickup);
    check(
      lootDelta.gained?.some((g) => g.itemId === drop.itemId && g.qty === drop.qty),
      `A: delta.gained ${JSON.stringify(lootDelta.gained)}, expected ${drop.qty}× ${drop.itemId}`,
    );
    const after = a.zone.inventory as InventoryView;
    if (drop.itemId.startsWith(LOOT_CONTENT.currencyPrefix)) {
      check(
        after.currency === before.currency + drop.qty,
        `A: money ${before.currency} -> ${after.currency}, expected +${drop.qty}`,
      );
    } else {
      check(
        quantityOf(after, drop.itemId) === quantityOf(before, drop.itemId) + drop.qty,
        `A: ${drop.itemId} ${quantityOf(before, drop.itemId)} -> ${quantityOf(after, drop.itemId)}, expected +${drop.qty}`,
      );
    }
    for (const zone of [a.zone, b.zone]) {
      await waitFor(
        `${zone.label}: drop #${drop.id} disappears`,
        TIMEOUTS.visibility,
        () => (zone.lootDrop(drop.id) ? undefined : true),
        () => describeLoot(zone),
      );
    }
    check(
      !b.zone.inventoryDeltas.slice(bDeltaMark).some((delta) => delta.reason === 'loot'),
      `B: got loot although A picked the drop up (${JSON.stringify(b.zone.inventoryDeltas.slice(bDeltaMark))})`,
    );
    log(`  A picked up ${drop.qty}× ${drop.itemId} (revision ${after.revision}); gone for A and B`);

    // 3b. M4.10: automatic pickup without any pickup message ----------------------------------
    log('3b. A switches auto pickup on and kills until a drop lands in the bag on its own');
    a.zone.setAutoLoot(true);
    const pickupsSentBefore = a.zone.lootPickupsSent;
    const aLootRejectionMark = a.zone.lootRejections.length;
    // Review correctness-1: right after each kill (its drops are claimed automatically in the kill
    // tick), A moves a bag item once; a pending automatic claim defers it instead of `busy`.
    const moveMark = a.zone.inventoryDeltas.length;
    const rejectMark = a.zone.inventoryRejections.length;
    let probeSent = false;
    const probe = (): void => {
      const view = a.zone.inventory as InventoryView;
      const bag = view.items.filter((item) => item.slot.startsWith('bag:'));
      const used = new Set(view.items.map((item) => item.slot));
      let free: string | undefined;
      for (let i = view.bagSlots - 1; i >= 0 && free === undefined; i--) {
        if (!used.has(`bag:${i}`)) free = `bag:${i}`;
      }
      const from = bag[0];
      if (probeSent || !from || free === undefined) return;
      a.zone.itemMove(from.slot, free);
      probeSent = true;
    };
    const automatic = await hunt(a, log, 'auto', probe);
    check(automatic.kind === 'auto', 'A: hunt ended without an automatic pickup');
    check(
      (automatic.delta.gained ?? []).length > 0,
      `A: automatic inventory_delta without gained (${JSON.stringify(automatic.delta)})`,
    );
    check(
      a.zone.lootPickupsSent === pickupsSentBefore,
      `A sent ${a.zone.lootPickupsSent - pickupsSentBefore} loot_pickup message(s) during the automatic step`,
    );
    check(
      a.zone.lootRejections.length === aLootRejectionMark,
      `A: loot_rejected during the automatic step ${JSON.stringify(a.zone.lootRejections.slice(aLootRejectionMark))}`,
    );
    log(
      `  inventory_delta loot r${automatic.delta.revision} ${JSON.stringify(automatic.delta.gained)} without a pickup message`,
    );
    if (probeSent) {
      await waitDelta(a.zone, moveMark, 'move');
      check(
        a.zone.inventoryRejections.slice(rejectMark).every((r) => r.reason !== 'busy'),
        `A: item_move during the automatic pickup was refused busy ${JSON.stringify(
          a.zone.inventoryRejections.slice(rejectMark),
        )}`,
      );
      log('  item_move sent right after the kill (drops being collected): applied, never busy');
    }

    // 3c. M4.10: an untouched drop: protection 10 s, expiring, gone within 15 s + 2 s ---------
    log(
      `3c. both switch auto pickup off; an untouched drop: protection ${LOOT_CONTENT.rules.protectS} s, ` +
        `expiring after ${LOOT_CONTENT.rules.despawnS - LOOT_CONTENT.rules.expiryWarningS} s, ` +
        `gone within ${LOOT_CONTENT.rules.despawnS} s + ${LOOT_LIMITS.lateSlackMs / 1000} s`,
    );
    a.zone.setAutoLoot(false);
    b.zone.setAutoLoot(false);
    await sleep(200);
    const untouched = await huntForDrop(a, log);
    const lifetime = new DropLifetime();
    lifetime.observe(a.zone.lootDrop(untouched.drop.id) ?? untouched.drop, untouched.seenAt);
    const watchUntil =
      untouched.seenAt + LOOT_CONTENT.rules.despawnS * 1000 + LOOT_LIMITS.lateSlackMs + 1_000;
    while (!lifetime.done && Date.now() < watchUntil) {
      await sleep(100);
      lifetime.observe(a.zone.lootDrop(untouched.drop.id), Date.now());
    }
    const lifetimeProblems = dropLifetimeProblems(lifetime, LOOT_CONTENT.rules, a.self, {
      sightSlackMs: LOOT_LIMITS.sightSlackMs,
      lateSlackMs: LOOT_LIMITS.lateSlackMs,
    });
    check(
      lifetimeProblems.length === 0,
      `drop #${untouched.drop.id}: ${lifetimeProblems.join('; ')}`,
    );
    const at = (t: number | null) =>
      t === null ? '?' : `${((t - untouched.seenAt) / 1000).toFixed(1)} s`;
    log(
      `  drop #${untouched.drop.id}: unprotected ${at(lifetime.unprotectedAt)}, expiring ${at(lifetime.expiringAt)}, ` +
        `gone ${at(lifetime.goneAt)} after the first sight`,
    );

    // 4. Equipment changes the stats and what others see -----------------------------------
    log('4. A takes the buckler off and puts it back on (stats.pdef, offhand for B)');
    const pdefBefore = await waitFor('A has stats', TIMEOUTS.message, () => a.zone.stats?.pdef);
    const buckler = itemAt(a.zone.inventory as InventoryView, 'equip:left_hand');
    check(buckler, 'A: no item in equip:left_hand');
    let mark = a.zone.inventoryDeltas.length;
    a.zone.itemUnequip('left_hand');
    await waitDelta(a.zone, mark, 'unequip');
    const pdefOff = await waitFor(
      'A: stats.pdef drops without the buckler',
      TIMEOUTS.message,
      () => {
        const pdef = a.zone.stats?.pdef;
        return pdef !== undefined && pdef < pdefBefore ? pdef : undefined;
      },
      () => `pdef ${a.zone.stats?.pdef}, before ${pdefBefore}`,
    );
    const inBag = (a.zone.inventory as InventoryView).items.find(
      (item) => item.instanceId === buckler.instanceId,
    );
    check(
      inBag?.slot.startsWith('bag:'),
      `A: buckler after unequip at ${inBag?.slot ?? 'nowhere'}`,
    );
    await waitFor('B sees A without a shield', TIMEOUTS.visibility, () =>
      b.zone.player(a.self)?.offhand === '' ? true : undefined,
    );
    mark = a.zone.inventoryDeltas.length;
    a.zone.itemEquip(buckler.instanceId);
    await waitDelta(a.zone, mark, 'equip');
    await waitFor(
      'A: stats.pdef back with the buckler',
      TIMEOUTS.message,
      () => (a.zone.stats?.pdef === pdefBefore ? true : undefined),
      () => `pdef ${a.zone.stats?.pdef}, expected ${pdefBefore}`,
    );
    await waitFor('B sees A with the buckler again', TIMEOUTS.visibility, () =>
      b.zone.player(a.self)?.offhand === LOOT_CONTENT.wardenKit['equip:left_hand']
        ? true
        : undefined,
    );
    log(`  pdef ${pdefBefore} -> ${pdefOff} -> ${pdefBefore}; B saw the offhand change`);

    // 5. Destroy and a refused action ------------------------------------------------------
    log('5. A destroys the healing draughts; an unknown instance is refused');
    const draughts = (a.zone.inventory as InventoryView).items.find(
      (item) => item.itemId === LOOT_CONTENT.draught,
    );
    check(draughts, 'A: no healing draught stack');
    const draughtsBefore = quantityOf(a.zone.inventory as InventoryView, LOOT_CONTENT.draught);
    mark = a.zone.inventoryDeltas.length;
    a.zone.itemDestroy(draughts.instanceId);
    const destroyed = await waitDelta(a.zone, mark, 'destroy');
    check(
      destroyed.removed.includes(draughts.slot),
      `A: destroy delta ${JSON.stringify(destroyed)}, expected ${draughts.slot} removed`,
    );
    check(
      quantityOf(a.zone.inventory as InventoryView, LOOT_CONTENT.draught) ===
        draughtsBefore - draughts.qty,
      'A: draughts still there after destroy',
    );
    const rejectionsBefore = a.zone.inventoryRejections.length;
    a.zone.itemDestroy(randomUUID());
    const refused = await waitFor(
      'A gets inventory_rejected for an unknown instance',
      TIMEOUTS.message,
      () => a.zone.inventoryRejections[rejectionsBefore],
    );
    check(
      refused.action === 'destroy' && refused.reason === 'not_found',
      `A: inventory_rejected ${JSON.stringify(refused)}, expected destroy not_found`,
    );
    log(`  destroyed ${draughts.qty}× draught; unknown instance -> ${refused.reason}`);

    // 6. Relog keeps everything ------------------------------------------------------------
    log('6. A relogs: the same inventory (revision, instances, money)');
    for (const zone of open) {
      check(
        zone.errors.length === 0,
        `${zone.label}: error messages ${JSON.stringify(zone.errors)}`,
      );
      check(
        zone.inventoryGaps.length === 0,
        `${zone.label}: inventory revision gaps ${JSON.stringify(zone.inventoryGaps)}`,
      );
    }
    await sleep(300);
    const fingerprint = inventoryFingerprint(a.zone.inventory as InventoryView);
    await a.zone.leave();
    open.splice(open.indexOf(a.zone), 1);
    a = await join(baseUrl, 'A', actorA);
    open.push(a.zone);
    const relogged = await waitInventory(a);
    check(
      inventoryFingerprint(relogged) === fingerprint,
      `A after the relog: ${inventoryFingerprint(relogged)}, expected ${fingerprint}`,
    );
    check(
      !ownDead(a) && a.zone.player(a.self)?.weapon === LOOT_CONTENT.wardenKit['equip:right_hand'],
      `A after the relog: weapon ${a.zone.player(a.self)?.weapon ?? 'unknown'}`,
    );
    log(`  inventory identical after the relog (revision ${relogged.revision})`);

    const elapsed = Date.now() - started;
    log(`  loot took ${(elapsed / 1000).toFixed(1)} s`);
    check(
      elapsed <= LOOT_LIMITS.budget,
      `loot took ${(elapsed / 1000).toFixed(1)} s, budget ${(LOOT_LIMITS.budget / 1000).toFixed(0)} s`,
    );
  } finally {
    await Promise.all(open.map((zone) => zone.leaveQuietly()));
  }
}
