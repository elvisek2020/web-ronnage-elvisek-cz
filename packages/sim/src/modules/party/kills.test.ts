/** D1 (docs/milestones/D1.md §4.4, §4.5): given a bond, when a creature falls, then who had a hand in it, and what it gives to whom. */
import { groupReward } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../core';
import { eventsOf, FIGHTER, MAGE } from '../../testing/inventory-fixture';
import {
  JEER,
  MEND,
  PARTY_TABLE,
  partyContent,
  partyWorld,
  TEST_PARTY_RULES,
  type PartyWorld,
} from '../../testing/party-fixture';
import { COMBAT_COMMANDS } from '../combat';
import { Loot, LOOT_COMMANDS } from '../loot';
import { progressOf } from '../progression';
import { SKILLS_COMMANDS } from '../skills';
import { applyDamage, Dead, setOneHit } from '../vitals';
import { crewOf, PARTY_COMMANDS, withAHand } from './index';

const hands = (w: PartyWorld, mob: EntityId, id = 'a') =>
  withAHand(w.ctx, mob, id).map((entity) => w.idOf(entity));
const xpOf = ({ log }: PartyWorld, entity: EntityId) =>
  eventsOf(log, 'progression.xp_gained')
    .filter((event) => event.entity === entity)
    .map(({ xp }) => xp);
const drops = ({ sim: { world } }: PartyWorld) =>
  world.query(Loot).map((entity) => world.require(entity, Loot));
/** Two of a bond and a stranger. */
function three(levels: [number, number, number] = [5, 5, 5]) {
  const w = partyWorld();
  const [a, b, c] = [w.enter('a', levels[0]), w.enter('b', levels[1]), w.enter('c', levels[2])];
  w.bind(a, b);
  return { w, a, b, c };
}

describe('a hand', () => {
  it('is a blow, a miss, a blow taken, poison, a mark, a jeer', () => {
    const { w, a, b } = three();
    const mob = w.mob(4);
    w.strike(a, mob, 10);
    expect(hands(w, mob)).toEqual(['a']);
    w.strike(b, mob);
    expect(hands(w, mob)).toEqual(['a', 'b']);

    // b has just struck another one, so he is no passenger.
    const biter = w.mob(4);
    w.strike(a, biter, 10);
    w.strike(biter, b);
    expect(hands(w, biter)).toEqual(['a', 'b']);

    const poisoned = w.mob(4);
    w.strike(a, poisoned, 10);
    applyDamage(w.ctx, poisoned, 5, b);
    expect(hands(w, poisoned)).toEqual(['a', 'b']);

    const jeered = w.mob(4);
    w.strike(a, jeered, 10);
    expect(hands(w, jeered)).toEqual(['a']);
    w.run(SKILLS_COMMANDS.use, b, { skillId: JEER.id });
    expect(hands(w, jeered)).toEqual(['a', 'b']);
  });

  it('is an attack or a spell that has begun, though the creature falls before it lands', () => {
    const { w, a, b } = three();
    const mob = w.mob(4);
    w.place(b, 40);
    w.run(COMBAT_COMMANDS.attack, b, { entityId: mob });
    w.strike(a, mob, 100_000);
    expect(xpOf(w, b)).toHaveLength(1);
    // To have looked at it is none.
    const other = w.mob(4);
    w.run(COMBAT_COMMANDS.target, b, { entityId: other });
    w.strike(a, other, 100_000);
    expect(xpOf(w, b)).toHaveLength(1);
  });

  it('is no blow taken by somebody who does nothing himself: no experience, no turn', () => {
    const { w, a, b } = three();
    const fall = (mob: EntityId) => {
      w.strike(a, mob, 10);
      w.strike(mob, b);
      w.strike(a, mob, 100_000);
    };
    for (let i = 0; i < 3; i++) fall(w.mob(4));
    expect(xpOf(w, b)).toEqual([]);
    expect(xpOf(w, a)).toEqual([134, 134, 134]);
    expect(drops(w).every(({ ownerCharacterId }) => ownerCharacterId === 'a')).toBe(true);
    // One who holds three and strikes only the first has a hand in all of them, for as long as his last deed counts.
    const [first, second] = [w.mob(4), w.mob(4)];
    w.strike(b, first, 10);
    fall(second);
    expect(xpOf(w, b)).toHaveLength(1);
    w.seconds(21);
    fall(w.mob(4));
    expect(xpOf(w, b)).toHaveLength(1);
  });

  it('is help for a friend who fights, not for oneself, a helper or an idle one', () => {
    const w = partyWorld();
    const [a, b, c] = [w.enter('a', 5), w.enter('b', 5), w.enter('c', 5)];
    w.bind(a, b);
    w.bind(a, c);
    const mob = w.mob(4);
    applyDamage(w.ctx, b, 30, null);
    // b was struck and is healed by himself; c heals nobody who fights.
    w.strike(b, mob, 10);
    w.run(SKILLS_COMMANDS.use, b, { skillId: MEND.id, targetId: b });
    w.run(SKILLS_COMMANDS.use, c, { skillId: MEND.id, targetId: a });
    expect(hands(w, mob)).toEqual(['b']);
    w.run(SKILLS_COMMANDS.use, a, { skillId: MEND.id, targetId: b });
    expect(hands(w, mob)).toEqual(['a', 'b']);
    // Helping only the helper is no hand.
    w.seconds(2);
    w.run(SKILLS_COMMANDS.use, c, { skillId: MEND.id, targetId: a });
    expect(hands(w, mob)).toEqual(['a', 'b']);
  });

  it('lasts twenty seconds and sixty metres, dead or alive, and never for one who left', () => {
    const { w, a, b } = three();
    const mob = w.mob(4);
    w.strike(b, mob, 10);
    w.seconds(12);
    w.strike(a, mob, 10);
    expect(hands(w, mob)).toEqual(['a', 'b']);
    w.place(b, 115);
    expect(hands(w, mob)).toEqual(['a']);
    w.place(b, 100);
    applyDamage(w.ctx, b, 100_000, null);
    expect(w.sim.world.has(b, Dead)).toBe(true);
    expect(hands(w, mob)).toEqual(['a', 'b']);
    w.seconds(9);
    expect(hands(w, mob)).toEqual(['a']);
    w.strike(b, mob, 10);
    w.leave('b');
    expect(hands(w, mob)).toEqual(['a']);
  });

  it('belongs to the crew of the first blow: who is taken out stays, who comes later does not', () => {
    const { w, a, b, c } = three();
    const mob = w.mob(4);
    w.strike(a, mob, 10);
    w.strike(b, mob, 10);
    w.bind(a, c);
    w.strike(c, mob, 10);
    w.run(PARTY_COMMANDS.leave, b, {});
    expect(hands(w, mob)).toEqual(['a', 'b']);
    expect(crewOf(w.ctx, mob, 'c')).toBeNull();
    expect(hands(w, mob, 'c')).toEqual([]);
    // Forgotten once nobody of it has a hand any more; the next first blow counts anew.
    w.seconds(21);
    expect(crewOf(w.ctx, mob, 'a')).toBeNull();
    w.strike(c, mob, 10);
    w.strike(a, mob, 10);
    expect(hands(w, mob)).toEqual(['a', 'c']);
  });

  it('is nobody but the staff for a creature killed by one blow of theirs', () => {
    const { w, a, b } = three();
    const mob = w.mob(4);
    w.strike(b, mob, 10);
    setOneHit(w.ctx, a, true);
    w.strike(a, mob, 100_000);
    expect(xpOf(w, b)).toEqual([]);
    expect(xpOf(w, a)).toEqual([134]);
  });
});

describe('experience', () => {
  it('goes to everybody with a hand, whoever strikes last; a stranger’s kill to the stranger alone', () => {
    const { w, a, b, c } = three();
    const mob = w.mob(4);
    w.strike(a, mob, 900);
    w.strike(b, mob, 1);
    w.strike(b, mob, 100_000);
    const share = groupReward({
      ...{ base: { xp: 134, sp: 11 }, mobLevel: 4, bodies: [5], xpFactor: 1 },
      own: { level: 5, body: 5, stepsWithAHand: false },
      rules: TEST_PARTY_RULES.reward,
      levelDiff: w.sim.content.balance.progression.level_diff_xp,
    })!;
    expect([xpOf(w, a), xpOf(w, b), xpOf(w, c)]).toEqual([[share.xp], [share.xp], []]);

    const other = w.mob(4);
    w.strike(a, other, 900);
    w.strike(b, other, 50);
    w.strike(c, other, 100_000);
    expect([xpOf(w, a), xpOf(w, b), xpOf(w, c)]).toEqual([[share.xp], [share.xp], [134]]);
  });

  it('is today’s for one with a hand, though a friend stands beside him', () => {
    const { w, a, b } = three([5, 5, 5]);
    w.strike(a, w.mob(14), 100_000);
    expect(xpOf(w, a)).toEqual([Math.round(18 * 14 ** 1.45)]);
    expect(xpOf(w, b)).toEqual([]);
  });

  it('is counted before anybody rises', () => {
    const { w, a, b } = three([4, 1, 1]);
    const mob = w.mob(4);
    w.strike(b, mob, 10);
    w.strike(a, mob, 100_000);
    // b reaches level 2 from it; a got the part of beside a body of 1.
    expect(progressOf(w.sim.world, w.sim.content, b)!.level).toBeGreaterThanOrEqual(1);
    expect(xpOf(w, a)).toEqual([Math.floor(134 * 0.8)]);
  });
});

describe('what falls', () => {
  /** One kill both had a hand in, who got what, and the ground is clean again. */
  function share(w: PartyWorld, a: EntityId, b: EntityId): Record<string, string> {
    const mob = w.mob(4);
    w.strike(a, mob, 900);
    w.strike(b, mob, 100_000);
    const owners = Object.fromEntries(
      drops(w).map(({ itemId, ownerCharacterId, shared }) => {
        expect(shared).toBe(itemId === 'currency.test_coin' ? undefined : true);
        return [itemId.split('.')[1]!, ownerCharacterId!];
      }),
    );
    for (const entity of w.sim.world.query(Loot)) w.sim.world.destroyEntity(entity);
    return owners;
  }

  it('goes by turns, money and things apart, a coat to whoever wears it', () => {
    const w = partyWorld();
    const [a, b] = [w.enter('a', 5, { cls: MAGE }), w.enter('b', 1)];
    w.bind(a, b);
    const kills = Array.from({ length: 4 }, () => share(w, a, b));
    // The blade (fighters from level 3, he is 1) always goes to b, so the fur always goes to a.
    for (const { test_blade, test_fur } of kills)
      expect([test_blade, test_fur]).toEqual(['b', 'a']);
    const [first, second, third, fourth] = kills.map(({ test_coin }) => test_coin);
    expect([third, fourth]).toEqual([first, second]);
    expect(first).not.toBe(second);
  });

  it('begins with nobody in particular, and two things of a kill change hands', () => {
    const firsts = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const w = partyWorld(partyContent(), seed);
      const [a, b] = [w.enter('a', 5), w.enter('b', 5)];
      w.bind(a, b);
      const kills = Array.from({ length: 12 }, () => share(w, a, b));
      firsts.add(kills[0]!.test_coin!);
      // One thing each, every time, but not always the same one.
      for (const { test_blade, test_fur } of kills) expect(test_blade).not.toBe(test_fur);
      expect(new Set(kills.map(({ test_blade }) => test_blade)).size).toBe(2);
    }
    expect(firsts.size).toBe(2);
  });

  it('forgets no turn with the bond: who leaves and comes back is not the first again', () => {
    const { w, a, b } = three();
    const purses = Array.from({ length: 10 }, () => {
      const { test_coin } = share(w, a, b);
      w.run(PARTY_COMMANDS.leave, a, {});
      w.bind(b, a);
      return test_coin;
    });
    expect(purses.filter((id) => id === 'a')).toHaveLength(5);
  });

  it('gives a piece first to whom it is better than what he wears', () => {
    const w = partyWorld();
    const worn = {
      slot: 'equip:right_hand',
      instanceId: 'worn',
      itemId: 'item.test_blade',
      qty: 1,
    };
    const inventory = { revision: 1, currency: 0, items: [worn] };
    const [a, b] = [w.enter('a', 20, { inventory }), w.enter('b', 3)];
    w.bind(a, b);
    for (let i = 0; i < 4; i++) expect(share(w, a, b).test_blade).toBe('b');
  });

  it('is an ordinary thing when it suits nobody', () => {
    const w = partyWorld();
    const [a, b] = [w.enter('a', 5, { cls: MAGE }), w.enter('b', 5, { cls: MAGE })];
    w.bind(a, b);
    const mob = w.mob(4);
    w.strike(a, mob, 900);
    w.strike(b, mob, 100_000);
    const own = (id: string) => drops(w).find(({ itemId }) => itemId === id)!.ownerCharacterId;
    expect([own('item.test_fur'), own('item.test_blade')].sort()).toEqual(['a', 'b']);
  });

  it('counts the claims of a crew together against strangers', () => {
    const { w, a, b, c } = three();
    const mob = w.mob(4);
    w.strike(c, mob, 400);
    w.strike(a, mob, 300);
    w.strike(b, mob, 100_000);
    expect(new Set(drops(w).map(({ ownerCharacterId }) => ownerCharacterId))).toEqual(
      new Set(['a', 'b']),
    );
    for (const entity of w.sim.world.query(Loot)) w.sim.world.destroyEntity(entity);

    const second = w.mob(4);
    w.strike(c, second, 600);
    w.strike(a, second, 200);
    w.strike(b, second, 100_000);
    expect(drops(w).every(({ ownerCharacterId }) => ownerCharacterId === 'c')).toBe(true);
    expect(drops(w).some(({ shared }) => shared)).toBe(false);
  });

  it('is all of the one with a hand, though the friend did more before', () => {
    const { w, a, b } = three();
    const mob = w.mob(4);
    w.strike(a, mob, 800);
    w.place(a, 150);
    w.strike(b, mob, 100_000);
    expect(drops(w).every(({ ownerCharacterId }) => ownerCharacterId === 'b')).toBe(true);
    expect(drops(w)).toHaveLength(1 + PARTY_TABLE.groups.length);
  });

  it('tells the others what somebody of the bond picked up, never what a stranger did', () => {
    const { w, a, b, c } = three();
    w.sim.enqueue({ type: LOOT_COMMANDS.setAuto, actor: a, payload: { on: false } });
    w.sim.enqueue({ type: LOOT_COMMANDS.setAuto, actor: b, payload: { on: false } });
    w.sim.enqueue({ type: LOOT_COMMANDS.setAuto, actor: c, payload: { on: false } });
    w.sim.step();
    const mob = w.mob(4);
    w.strike(a, mob, 900);
    w.strike(b, mob, 100_000);
    const { world } = w.sim;
    const fur = () =>
      world.query(Loot).find((e) => world.get(e, Loot)!.itemId !== 'currency.test_coin')!;
    const owner = world.get(fur(), Loot)!.ownerEntity!;
    w.run(LOOT_COMMANDS.pickup, owner, { lootId: fur() });
    w.seconds(1);
    w.seconds(w.sim.content.balance.loot.protect_s);
    w.run(LOOT_COMMANDS.pickup, c, { lootId: fur() });
    w.seconds(1);
    const picked = eventsOf(w.log, 'loot.picked_up');
    expect(picked.map(({ characterId, shared }) => [characterId, shared])).toEqual([
      [w.idOf(owner), true],
      ['c', undefined],
    ]);
  });
});

/** Any order of joining, leaving, falling and last blows: rules that must hold whatever happens. */
describe('whatever happens', () => {
  it('drops of a crew are the drops of one kill, and nobody without a hand gets anything', () => {
    let kills = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const w = partyWorld(partyContent(), seed);
      const { rng, world } = { rng: w.ctx.rng, world: w.sim.world };
      const ids = ['a', 'b', 'c', 'd'];
      const entity = new Map(
        ids.map((id) => [
          id,
          w.enter(id, rng.int(1, 20), { cls: rng.chance(0.5) ? MAGE : FIGHTER }),
        ]),
      );
      const pick = () => entity.get(ids[rng.int(0, 3)]!)!;
      for (let round = 0; round < 25; round++) {
        const mob = w.mob([1, 4, 6, 14, 18][rng.int(0, 4)]!);
        // By character: whoever comes back has a new entity.
        const struck = new Set<string>();
        while (!world.has(mob, Dead)) {
          const one = pick();
          const id = w.idOf(one);
          switch (rng.int(0, 7)) {
            case 0:
              w.run(PARTY_COMMANDS.invite, one, { characterId: w.idOf(pick()) });
              break;
            case 1:
              w.run(PARTY_COMMANDS.answer, one, { id: rng.int(1, 60), yes: true });
              break;
            case 2:
              if (rng.chance(0.2)) w.run(PARTY_COMMANDS.leave, one, {});
              break;
            case 3:
              if (rng.chance(0.1)) {
                w.leave(id);
                entity.set(id, w.enter(id, 10));
              }
              break;
            case 4:
              applyDamage(w.ctx, one, 100_000, null);
              break;
            default:
              if (world.has(one, Dead)) break;
              struck.add(id);
              w.log.length = 0;
              w.strike(one, mob, rng.int(0, 600));
          }
        }
        kills += 1;
        const paid = eventsOf(w.log, 'progression.xp_gained').map((event) => w.idOf(event.entity));
        expect(new Set(paid).size).toBe(paid.length);
        for (const one of paid) expect(struck.has(one)).toBe(true);
        const fallen = eventsOf(w.log, 'loot.dropped');
        expect(fallen.map(({ itemId, qty }) => [itemId, qty])).toEqual([
          ...[
            ['currency.test_coin', 5],
            ['item.test_fur', 1],
            ['item.test_blade', 1],
          ],
        ]);
        for (const { ownerEntity } of fallen) {
          expect(ownerEntity === null || struck.has(w.idOf(ownerEntity))).toBe(true);
        }
        for (const loot of world.query(Loot)) world.destroyEntity(loot);
      }
    }
    expect(kills).toBe(1000);
  });
});
