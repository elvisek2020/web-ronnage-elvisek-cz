/** D1 „Srovnat krok“ (docs/milestones/D1.md §4.5): given a strong friend and a weak one, when the strong one steps beside him, then only his body changes. */
import { cappedGear, derivePlayerStats, shopGearOf } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../core';
import { eventsOf, FIGHTER, testInventory } from '../../testing/inventory-fixture';
import { WORLD_TEST_ZONE_ID } from '../../testing';
import { partyWorld, type PartyWorld } from '../../testing/party-fixture';
import { PARTY_COMMANDS, stepsWith } from '../party';
import { spawnMobAt } from '../spawn';
import {
  applyDamage,
  gearBonusOfEntity,
  Health,
  lethalHit,
  Mana,
  sameShare,
  setOneHit,
  spendMana,
} from '../vitals';
import { bodyLevelOf, grantXp, Level, ownVitalsOf, progressOf, statSheetOf } from './index';

const refusals = (w: PartyWorld) =>
  eventsOf(w.log, 'party.rejected').map(({ request, reason }) => `${request} ${reason}`);
const ends = (w: PartyWorld) =>
  eventsOf(w.log, 'party.step_changed').map(({ with: friend, end, waits }) =>
    friend === null ? `end ${end}` : waits ? 'waits' : `with ${friend}`,
  );
const hpOf = ({ sim: { world } }: PartyWorld, entity: EntityId) => world.require(entity, Health);
const mpOf = ({ sim: { world } }: PartyWorld, entity: EntityId) => world.require(entity, Mana);
const statsOf = ({ sim: { world } }: PartyWorld, entity: EntityId) =>
  statSheetOf(world, entity)!.stats;

const RICH = testInventory([
  ['equip:right_hand', 'item.test_blade'],
  ['equip:left_hand', 'item.test_shield'],
]);

function pair(strong = 14, weak = 2) {
  const w = partyWorld();
  const [a, b] = [w.enter('a', strong, { inventory: RICH }), w.enter('b', weak)];
  w.bind(a, b);
  return { w, a, b, world: w.sim.world, content: w.sim.content };
}
/** By the ground, so it is no fight. */
const hurt = (w: PartyWorld, entity: EntityId, share: number) => {
  const { hp } = hpOf(w, entity);
  applyDamage(w.ctx, entity, Math.round(hp * share), null, 'ember');
};

describe('the body in step', () => {
  it('has the numbers of the friend’s level, in no better gear than the shops there sell', () => {
    const { w, a, world, content } = pair();
    const own = statsOf(w, a);
    expect(w.step(a, w.sim.world.query(Level)[1]!).ok).toBe(true);
    const cls = content.classes[FIGHTER]!;
    const cap = shopGearOf(content, FIGHTER, 2);
    const gear = gearBonusOfEntity(world, a);
    expect(gear.patk).toBe(9);
    expect(cap.patk).toBe(5);
    expect(statsOf(w, a)).toEqual(
      derivePlayerStats(cls, 2, content.balance, cappedGear(gear, cap)),
    );
    expect(hpOf(w, a).maxHp).toBe(statsOf(w, a).maxHp);
    expect([bodyLevelOf(world, a), world.get(a, Level)!.level]).toEqual([2, 14]);
    expect(progressOf(world, content, a)).toMatchObject({ level: 14 });
    w.step(a, null);
    expect(statsOf(w, a)).toEqual(own);
    expect(bodyLevelOf(world, a)).toBe(14);
    expect(ends(w)).toEqual(['with b', 'end asked']);
  });

  it('keeps the share of health and mana both ways and never gains by stepping', () => {
    const { w, a, b, world } = pair();
    spendMana(w.ctx, a, 61);
    hurt(w, a, 0.37);
    const shareOf = ({ hp, maxHp }: Health) => hp / maxHp;
    for (let i = 0; i < 12; i++) {
      const [hp, mp] = [hpOf(w, a), mpOf(w, a)];
      expect(w.step(a, i % 2 === 0 ? b : null).ok).toBe(true);
      expect(stepsWith(world, a)).toBe(i % 2 === 0 ? 'b' : null);
      const [hpNow, mpNow] = [hpOf(w, a), mpOf(w, a)];
      expect(hpNow.maxHp).not.toBe(hp.maxHp);
      // One point of the smaller body, and what a tick gives back.
      expect(Math.abs(shareOf(hpNow) - shareOf(hp))).toBeLessThan(0.012);
      expect(Math.abs(mpNow.mp / mpNow.maxMp - mp.mp / mp.maxMp)).toBeLessThan(0.02);
    }
    expect(shareOf(hpOf(w, a))).toBeLessThan(0.63 + 12 * 0.0022);
  });

  it('there and back is what it was at most, and never less a second time', () => {
    for (const [own, body] of [
      [437, 131],
      [1311, 437],
      [980, 97],
    ] as const) {
      for (let hp = 1; hp <= own; hp += 7) {
        const down = sameShare(hp, own, body, 1);
        const up = sameShare(down, body, own, 1);
        expect(up).toBeLessThanOrEqual(Math.max(hp, Math.ceil(own / body)));
        expect(up).toBeGreaterThan(hp - own / body - 1);
        expect(sameShare(up, own, body, 1)).toBe(down);
      }
      expect(sameShare(sameShare(own, own, body, 1), body, own, 1)).toBe(own);
    }
  });

  it('is never what is saved: the own health by its share, the own level always', () => {
    const { w, a, b, world, content } = pair();
    const { maxHp, hp } = hpOf(w, a);
    const saved = () => ({
      ...ownVitalsOf(w.ctx, a),
      level: progressOf(world, content, a)!.level,
    });
    expect(saved()).toEqual({ hp, mp: mpOf(w, a).mp, level: 14 });
    w.step(a, b);
    expect(hpOf(w, a).maxHp).toBeLessThan(maxHp / 1.5);
    expect(saved()).toEqual({ hp: maxHp, mp: 60 + 13 * 5, level: 14 });
    hurt(w, a, 0.5);
    expect(saved().hp! / maxHp).toBeCloseTo(0.5, 1);
    // Whoever leaves in step: the last look at him is the own strength already.
    let last: unknown;
    w.sim.bus.on('presence.player_left', ({ entity }) => {
      if (entity === a) last = { ...hpOf(w, a), level: bodyLevelOf(world, a) };
    });
    const before = saved();
    w.leave('a');
    expect(last).toEqual({ hp: before.hp, maxHp, level: 14 });
    expect(ends(w)).toEqual(['with b', 'end left']);
    applyDamage(w.ctx, b, 1, null);
  });

  it('a dead one stays dead and is saved dead', () => {
    const { w, a, b } = pair();
    w.step(a, b);
    applyDamage(w.ctx, a, 100_000, null);
    expect(ownVitalsOf(w.ctx, a).hp).toBe(0);
    w.run(PARTY_COMMANDS.leave, b, {});
    w.seconds(10);
    expect(hpOf(w, a).hp).toBe(0);
    expect(ends(w)).toEqual(['with b', 'waits', 'end parted']);
  });
});

describe('rising', () => {
  it('follows a new level of the friend without filling the one beside him', () => {
    const { w, a, b, world } = pair();
    w.step(a, b);
    hurt(w, a, 0.5);
    const before = hpOf(w, a);
    grantXp(w.ctx, b, 400, 0, null);
    expect(bodyLevelOf(world, a)).toBe(3);
    const after = hpOf(w, a);
    expect(after.maxHp).toBe(before.maxHp + 10);
    expect(Math.abs(after.hp / after.maxHp - before.hp / before.maxHp)).toBeLessThan(0.01);
  });

  it('fills the body, not more, when he himself rises', () => {
    const { w, a, b, world } = pair();
    w.step(a, b);
    hurt(w, a, 0.5);
    grantXp(w.ctx, a, 100 * 14 ** 2, 0, null);
    expect(world.get(a, Level)!.level).toBe(15);
    expect(hpOf(w, a)).toEqual({ hp: statsOf(w, a).maxHp, maxHp: statsOf(w, a).maxHp });
    expect(bodyLevelOf(world, a)).toBe(2);
  });

  it('ends when the friend is as strong, in a fight only after it', () => {
    const { w, a, b, world } = pair(3, 2);
    w.step(a, b);
    const mob = w.mob(4);
    w.strike(a, mob, 10);
    grantXp(w.ctx, b, 400, 0, null);
    w.seconds(1);
    expect(ends(w)).toEqual(['with b', 'waits']);
    expect(stepsWith(world, a)).toBe('b');
    expect(bodyLevelOf(world, a)).toBe(3);
    w.seconds(9);
    expect(ends(w)).toEqual(['with b', 'waits', 'end level']);
    expect(stepsWith(world, a)).toBeNull();
  });
});

describe('what a fight asks', () => {
  it('a creature with `fighters` and one that gives up see the body, skills and quests the level', () => {
    const { w, a, b, world, content } = pair(18, 4);
    const strong = { ...content.mobs['mob.test_l18']!, id: 'mob.test_landlord' as const };
    const fighters = { by_level: { 5: 0.5, 18: 1 }, max: 3, within_m: 20, within_s: 10 };
    content.mobs[strong.id] = { ...strong, fighters };
    const at = { templateId: strong.id, zoneId: WORLD_TEST_ZONE_ID, x: 50, z: 51 };
    const c = w.enter('c', 18);
    const blow = () => {
      const mob = spawnMobAt(w.ctx, at)!;
      for (const one of [c, a]) applyDamage(w.ctx, mob, 1, one);
      return lethalHit(w.ctx, c, mob, { dmg: 100, crit: false, miss: false }).dmg;
    };
    expect(blow()).toBe(50);
    w.seconds(12);
    w.step(a, b);
    // As strong as a level 4, below the lowest level: he makes it no tougher.
    expect(bodyLevelOf(world, a)).toBe(4);
    expect(blow()).toBe(100);
  });
});

describe('asking for a step', () => {
  it('is refused in the order of the contract', () => {
    const { w, a, b, world } = pair();
    const c = w.enter('c', 3);
    w.bind(a, c);
    const member = (n: number) => w.run('progression.step', a, { member: n });
    member(9);
    member(1);
    w.step(b, a);
    w.leave('c');
    member(3);
    w.place(b, 175);
    member(2);
    setOneHit(w.ctx, a, true);
    member(2);
    setOneHit(w.ctx, a, false);
    w.place(b, 51);
    w.strike(a, w.mob(4), 10);
    member(2);
    applyDamage(w.ctx, a, 100_000, null);
    member(2);
    w.run('progression.step', a, { member: 'b' });
    expect(refusals(w)).toEqual([
      ...['step no_member', 'step no_member', 'step not_weaker', 'step away', 'step too_far'],
      ...['step super_mode', 'step in_combat', 'step dead', 'step invalid'],
    ]);
    expect(stepsWith(world, a)).toBeNull();
    // The way back is never refused.
    expect(w.step(a, null).ok).toBe(true);
  });

  it('counts the real level of a friend who is in step himself', () => {
    const w = partyWorld();
    const [a, b, c] = [w.enter('a', 18), w.enter('b', 14), w.enter('c', 2)];
    w.bind(a, b);
    w.bind(a, c);
    w.step(b, c);
    w.step(a, b);
    expect([bodyLevelOf(w.sim.world, a), bodyLevelOf(w.sim.world, b)]).toEqual([14, 2]);
    // From one friend to the other at once.
    w.step(a, c);
    expect(bodyLevelOf(w.sim.world, a)).toBe(2);
  });
});

describe('how it ends', () => {
  it('waits for the end of the fight, and a second thought takes it back', () => {
    const { w, a, b, world } = pair();
    w.step(a, b);
    w.strike(a, w.mob(4), 10);
    expect(w.step(a, null).ok).toBe(true);
    expect(stepsWith(world, a)).toBe('b');
    expect(w.step(a, b).ok).toBe(true);
    w.seconds(12);
    expect(stepsWith(world, a)).toBe('b');
    expect(ends(w)).toEqual(['with b', 'waits', 'with b']);
    w.strike(a, w.mob(4), 10);
    w.step(a, null);
    w.seconds(12);
    expect(ends(w).slice(3)).toEqual(['waits', 'end asked']);
  });

  it('is over when the friend goes far away, but not when he is back before the fight is over', () => {
    const { w, a, b } = pair();
    w.step(a, b);
    w.place(b, 169);
    w.seconds(1);
    expect(ends(w)).toEqual(['with b']);
    w.strike(a, w.mob(4), 10);
    w.place(b, 171);
    w.seconds(1);
    w.place(b, 60);
    w.seconds(12);
    expect(ends(w)).toEqual(['with b', 'waits', 'with b']);
    w.place(b, 171);
    w.seconds(1);
    expect(ends(w).at(-1)).toBe('end far');
  });

  it('waits a minute for a friend who left the game', () => {
    const { w, a, b, world } = pair();
    w.step(a, b);
    w.leave('b');
    w.seconds(50);
    expect(bodyLevelOf(world, a)).toBe(2);
    w.enter('b', 2);
    w.seconds(30);
    expect(ends(w)).toEqual(['with b']);
    w.leave('b');
    w.seconds(61);
    expect(ends(w)).toEqual(['with b', 'end away']);
    expect(bodyLevelOf(world, a)).toBe(14);
  });

  it('is over with the bond, and for staff who switch the test mode on', () => {
    const { w, a, b } = pair();
    w.step(a, b);
    w.run(PARTY_COMMANDS.leave, a, {});
    w.seconds(0.2);
    expect(ends(w)).toEqual(['with b', 'end parted']);
    w.bind(a, b);
    w.step(a, b);
    setOneHit(w.ctx, a, true);
    w.seconds(0.2);
    expect(ends(w).slice(2)).toEqual(['with b', 'end asked']);
  });
});
