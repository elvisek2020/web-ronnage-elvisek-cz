/** D1b „Sejít se“ (docs/milestones/D1.md §4.5): given friends far apart, when one wants to come, then he channels anywhere and lands at the known stone nearest to the other. */
import { describe, expect, it } from 'vitest';
import { eventsOf } from '../../testing/inventory-fixture';
import { partyContent, partyWorld, TEST_PARTY_RULES } from '../../testing/party-fixture';
import { DISCOVERY_COMMANDS } from '../discovery';
import { MOVEMENT_COMMANDS } from '../movement';
import { REST_COMMANDS } from '../rest';
import { Position } from '../spatial';
import { applyDamage } from '../vitals';
import { TRAVEL_COMMANDS, TravelCooldown, travelStateOf } from './index';

/** The friend is by the stone in the east, 100 m away; `known` = the caller knows it. */
function apart(known = true) {
  const w = partyWorld();
  const [a, b] = [w.enter('a', 14), w.enter('b', 4)];
  w.bind(a, b);
  w.place(b, 148, 26);
  if (known) {
    const payload = { entity: a, waystones: ['east'], landmarks: [] };
    w.run(DISCOVERY_COMMANDS.restore, null, payload);
  }
  const meet = (member = 2) => w.run(TRAVEL_COMMANDS.meet, a, { member });
  const refusals = () =>
    eventsOf(w.log, 'party.rejected').map(({ reason, seconds }) =>
      seconds === undefined ? reason : `${reason} ${seconds}`,
    );
  return { w, a, b, meet, refusals, world: w.sim.world };
}

describe('travel.meet', () => {
  it('brings him to the stone nearest to the friend, by a clock of its own', () => {
    const { w, a, meet, refusals, world } = apart();
    expect(meet().ok).toBe(true);
    expect(travelStateOf(world, a, w.sim.clock.nowMs)).toMatchObject({
      ...{ to: 'east', meet: true, castMs: 8000, cooldownMs: 0 },
    });
    w.seconds(8.1);
    const { x, z } = world.require(a, Position);
    expect(Math.hypot(x - 150, z - 20)).toBeLessThanOrEqual(4.1);
    expect(eventsOf(w.log, 'travel.ended')).toEqual([
      { entity: a, to: 'east', meet: true, reason: 'arrived', cooldownUntilMs: 0 },
    ]);
    // No clock of the stones was read or set.
    expect(world.has(a, TravelCooldown)).toBe(false);
    expect(w.run(TRAVEL_COMMANDS.start, a, { to: 'home' }).ok).toBe(true);
    w.seconds(5);
    expect(world.has(a, TravelCooldown)).toBe(true);
    meet();
    expect(refusals()).toEqual(['cooldown 595']);
    // Neither a new join nor another number resets it.
    w.leave('a');
    const back = w.enter('a', 14);
    w.run(TRAVEL_COMMANDS.meet, back, { member: 2 });
    expect(refusals().at(-1)).toMatch(/^cooldown 59\d$/);
  });

  it('is broken by a step or a blow, and then costs nothing', () => {
    const { w, a, meet } = apart();
    meet();
    w.run(MOVEMENT_COMMANDS.moveTo, a, { x: 55, z: 55, seq: 1 });
    w.run(MOVEMENT_COMMANDS.stop, a, { seq: 2 });
    meet();
    applyDamage(w.ctx, a, 1, null);
    expect(eventsOf(w.log, 'travel.ended').map(({ reason, meet: to }) => [reason, to])).toEqual([
      ...[
        ['moved', true],
        ['attacked', true],
      ],
    ]);
    w.seconds(10);
    expect(meet().ok).toBe(true);
  });

  it('is refused in the order of the contract', () => {
    const { w, a, meet, refusals } = apart();
    meet(9);
    meet(1);
    w.run(REST_COMMANDS.sit, a, { sit: true });
    meet();
    w.run(REST_COMMANDS.sit, a, { sit: false });
    meet();
    meet();
    w.run(MOVEMENT_COMMANDS.stop, a, { seq: 1 });
    w.strike(a, w.mob(4), 1);
    meet();
    w.leave('b');
    meet();
    applyDamage(w.ctx, a, 100_000, null);
    meet();
    w.enter('b', 4);
    meet();
    expect(refusals()).toEqual([
      ...['no_member', 'no_member', 'sitting', 'busy', 'in_combat', 'away', 'away', 'dead'],
    ]);
  });

  it('takes nobody to a stone he does not know, and nobody who could walk the few steps', () => {
    const { meet, refusals } = apart(false);
    meet();
    expect(refusals()).toEqual(['no_closer']);
    // A trip of a few metres would cost him the ten minutes of its rest.
    const near = apart();
    near.w.place(near.b, 108);
    near.meet();
    expect(near.refusals()).toEqual(['near']);
    near.w.place(near.b, 148, 26);
    expect(near.meet().ok).toBe(true);
  });

  it('brings nobody to the court of a castle when the friend stands under its cliff', () => {
    const { a, meet, refusals, w } = apart();
    const areas = w.ctx.content.zones['zone.test_world']!.areas as unknown[];
    const from = { x: 0, z: 0, width: 200, depth: 40 };
    areas.push({
      ...{ id: 'rock', name_key: 'area.rock', kind: 'landmark' },
      ...{ rect: { x: 149, z: 10, width: 20, depth: 20 }, way_in: { x: 160, z: 160, from } },
    });
    meet();
    // From the stone in the east it would be 140 m down and as far back: walking there is shorter.
    expect(refusals()).toEqual(['no_closer']);
    areas.pop();
    expect(meet().ok).toBe(true);
    expect(w.sim.world.exists(a)).toBe(true);
  });

  it('is not there when the content leaves it out', () => {
    const { meet: _none, ...rules } = TEST_PARTY_RULES;
    const w = partyWorld(partyContent(rules));
    const [a, b] = [w.enter('a'), w.enter('b')];
    w.bind(a, b);
    expect(w.run(TRAVEL_COMMANDS.meet, a, { member: 2 })).toMatchObject({ reason: 'unavailable' });
  });
});
