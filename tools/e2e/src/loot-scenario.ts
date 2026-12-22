/**
 * M5 end-to-end scenario `loot` through the public entrypoint (docs/milestones/M5.md §7, ADR
 * 0027/0028): two fresh verified accounts (A warden, B rune mage, mail sink). Both get their
 * starter kit in the first full `inventory`, B sees A's weapon and shield (`PlayerState.weapon` /
 * `offhand`). A walks to the beginner meadow and kills passive level-1 mobs until one of the kills
 * drops something A owns (≤ LOOT_LIMITS.maxKills kills); B, next to it, tries `loot_pickup` during
 * the protection and gets `loot_rejected not_owner`; A picks the drop up (`inventory_delta` reason
 * `loot` with `gained`), the entry disappears for both. A takes the buckler off and puts it back
 * on (`stats.pdef` drops and returns, B sees `offhand` change), destroys the healing draughts,
 * gets `inventory_rejected not_found` for an unknown instance, and after a relog has exactly the
 * same inventory (revision, instances, money). Never logs credentials.
 */
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import {
  API_ROUTES,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  type InventoryDeltaMessage,
  type LootStateView,
} from '@ronnage/protocol';
import { check, sleep, waitFor } from './assert';
import { TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import { E2eHttp, expectOk } from './http';
import {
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
import { formatPoint, type Point } from './movement';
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
} as const;

/** Limits (ms unless noted). */
export const LOOT_LIMITS = {
  budget: 360_000,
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

/** Hunts beginner mobs until a kill leaves a drop owned by A; returns that drop. */
async function huntForDrop(a: Joined, log: (line: string) => void): Promise<LootStateView> {
  const deadline = Date.now() + LOOT_LIMITS.huntBudget;
  const seen = new Set(a.zone.loot().map((drop) => drop.id));
  let kills = 0;
  for (;;) {
    check(
      Date.now() < deadline && kills < LOOT_LIMITS.maxKills,
      `A: no owned drop after ${kills} kill(s) (${describeLoot(a.zone)})`,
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
    const drop = await pollFor(
      LOOT_LIMITS.dropAppears,
      () => ownedDropsNear(a.zone.loot(), a.self, corpse, LOOT_CONTENT.dropRadiusM, seen)[0],
    );
    for (const other of a.zone.loot()) seen.add(other.id);
    log(
      `  kill ${kills}: ${mob.templateId} #${mob.id} at ${formatPoint(corpse)} -> ` +
        (drop ? `drop #${drop.id} ${drop.qty}× ${drop.itemId} (${drop.rarity})` : 'no drop'),
    );
    if (drop) return drop;
  }
}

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
    log('2. both walk to the beginner meadow, A hunts until a kill drops something');
    const [walkA, walkB] = await Promise.all([
      walkRoute(a, PLAY_ROUTES.spawnToMeadow),
      walkRoute(b, PLAY_ROUTES.spawnToMeadow),
    ]);
    check(walkA === 'arrived' && walkB === 'arrived', 'A or B died on the way to the meadow');
    const drop = await huntForDrop(a, log);

    // 3. B may not take it during the protection; A picks it up ---------------------------
    log(`3. B tries drop #${drop.id} during the protection, then A picks it up`);
    const seenByB = await waitFor(
      `B sees drop #${drop.id}`,
      TIMEOUTS.visibility,
      () => b.zone.lootDrop(drop.id),
      () => describeLoot(b.zone),
    );
    check(
      seenByB.ownerId === a.self,
      `B: drop #${drop.id} ownerId ${seenByB.ownerId}, expected A (${a.self}) during the protection`,
    );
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
      quantityOf(b.zone.inventory as InventoryView, drop.itemId) ===
        quantityOf(kitB, drop.itemId) &&
        (b.zone.inventory as InventoryView).currency === kitB.currency,
      'B: inventory changed although A picked the drop up',
    );
    log(`  A picked up ${drop.qty}× ${drop.itemId} (revision ${after.revision}); gone for A and B`);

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
    mark = a.zone.inventoryDeltas.length;
    a.zone.itemDestroy(draughts.instanceId);
    const destroyed = await waitDelta(a.zone, mark, 'destroy');
    check(
      destroyed.removed.includes(draughts.slot),
      `A: destroy delta ${JSON.stringify(destroyed)}, expected ${draughts.slot} removed`,
    );
    check(
      quantityOf(a.zone.inventory as InventoryView, LOOT_CONTENT.draught) ===
        quantityOf(after, LOOT_CONTENT.draught) - draughts.qty,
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
