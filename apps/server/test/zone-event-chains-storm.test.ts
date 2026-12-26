/**
 * R2.3: a chain, its drill and a raid in a storm of things that go wrong at random but always the same way (docs/modules/events.md, "Testy
 * řetězu"): players come and leave, fires go out, creatures fall, the staff starts and stops, the zone closes and opens, the database
 * is slow, silent or stores without an answer, the process dies. After every tick a client that saw all messages must know the same
 * as one that comes right now, no creature may stay without its event, and nobody is paid twice. At the end the chain starts again.
 * A bigger storm: `CHAIN_STORMS=500 pnpm vitest run --project server storm`.
 */
import {
  parseEventAftermath,
  parseEventState,
  type EventAftermathMessage,
  type EventStateMessage,
} from '@ronnage/protocol';
import {
  applyDamage,
  chainRunOf,
  createRng,
  EventMob,
  eventRunOf,
  isAlive,
  useEventObject,
  type EntityId,
} from '@ronnage/sim';
import {
  contextOf,
  TEST_CHAIN_DRILL_ID,
  TEST_CHAIN_FIRE,
  TEST_CHAIN_ID,
} from '@ronnage/sim/testing';
import { expect, it } from 'vitest';
import {
  createMemoryEventRepository,
  type MemoryEventRepository,
} from '../src/persistence/memory-events';
import { chainHarness, PLACES, type ChainHarness, type Sent } from './support-event-chains';
import { DRILL_ID, WEEKDAY_MS } from './support-events';

const STORMS = Number(process.env.CHAIN_STORMS ?? 12);
const TURNS = 100;
const MOODS = ['ok', 'ok', 'fails', 'slow', 'mute'] as const;

const loops = async (count: number) => {
  for (let i = 0; i < count; i++) await new Promise((resolve) => setImmediate(resolve));
};

/** What a client shows that heard everything. */
class Picture {
  chain: EventStateMessage | null = null;
  readonly aftermaths = new Map<string, string>();
  private read = 0;

  follow(sent: readonly Sent[]): void {
    for (; this.read < sent.length; this.read++) this.take(sent[this.read]!);
  }
  take({ type, message }: Sent): void {
    if (type === 'event_state') {
      expect(parseEventState(message)).toEqual(message);
      if (message.kind === 'chain') this.chain = message.phase === 'ended' ? null : message;
    } else if (type === 'event_aftermath') {
      expect(parseEventAftermath(message)).toEqual(message);
      const { id, aftermath }: EventAftermathMessage = message;
      if (aftermath === null) this.aftermaths.delete(id);
      else this.aftermaths.set(id, aftermath);
    }
  }
  get shown() {
    const { id, step, phase, need, done, out, wave, outcome } = this.chain ?? {};
    return {
      chain: { id, step, phase, need, done, out, wave, outcome },
      aftermaths: [...this.aftermaths].sort(),
    };
  }
}

function checkCreatures({ sim: { world } }: ChainHarness, picture: Picture): void {
  const runs = [chainRunOf(world)?.runId, eventRunOf(world)?.runId];
  const strays = world
    .query(EventMob)
    .filter((mob) => isAlive(world, mob) && !runs.includes(world.get(mob, EventMob)!.runId));
  // Without a run only the patrol of the aftermath that is known for it.
  const patrol = picture.aftermaths.get(TEST_CHAIN_ID) === 'smother' ? 2 : 0;
  expect(strays.length).toBeLessThanOrEqual(patrol);
}

it.each(Array.from({ length: STORMS }, (_, i) => i + 1))('storm %i', async (seed) => {
  const rng = createRng(seed);
  const base = createMemoryEventRepository();
  let mood: (typeof MOODS)[number] = 'ok';
  const repository: MemoryEventRepository = {
    ...base,
    chains: async (zone) => {
      if (mood === 'fails') throw new Error('no connection');
      if (mood === 'slow') await loops(30);
      return base.chains(zone);
    },
    saveChain: async (row, now) => {
      const at = mood;
      if (at === 'fails') throw new Error('no connection');
      if (at === 'slow') await loops(rng.int(1, 180));
      await base.saveChain(row, now);
      if (at === 'mute') throw new Error('the answer was lost');
    },
  };

  const heroes = new Map<string, EntityId>();
  let picture = new Picture();
  let startMs = WEEKDAY_MS;
  const boot = async (): Promise<ChainHarness> => {
    heroes.clear();
    picture = new Picture();
    const h = chainHarness({ repository, baseMs: startMs });
    const paid = new Set<string>();
    h.sim.bus.on('events.reward_delivered', ({ runId, characterId }) => {
      expect(paid.has(`${runId}:${characterId}`)).toBe(false);
      paid.add(`${runId}:${characterId}`);
    });
    void h.events.start();
    await loops(2);
    return h;
  };
  let h = await boot();
  const go = async (seconds: number) => {
    for (let i = 0; i < seconds * 10; i++) {
      await h.run(0.1);
      picture.follow(h.sent);
      const fresh = new Picture();
      fresh.follow(h.joinState());
      expect(picture.shown).toEqual(fresh.shown);
      checkCreatures(h, picture);
    }
  };

  const acts: Record<string, () => unknown> = {
    join: async () => {
      const name = rng.pick(['ann', 'ben', 'eve']);
      if (heroes.has(name)) return;
      const at = rng.pick([PLACES.waiting, PLACES.fires[0]!, PLACES.store, PLACES.camp]);
      heroes.set(name, await h.join(name, at));
    },
    leave: () => {
      const name = rng.pick([...heroes.keys(), 'nobody']);
      if (heroes.delete(name)) h.leave(name);
    },
    douse: () => {
      if (heroes.size === 0) return;
      const isDrill = chainRunOf(h.sim.world)?.eventId === TEST_CHAIN_DRILL_ID;
      const object = isDrill ? 'test_spark' : TEST_CHAIN_FIRE;
      const by = [rng.pick([...heroes.values()])];
      useEventObject(contextOf(h.sim), by, object, isDrill ? 0 : rng.int(0, 2));
    },
    fight: () => {
      if (heroes.size === 0) return;
      const by = rng.pick([...heroes.values()]);
      for (const mob of h.sim.world.query(EventMob)) {
        if (isAlive(h.sim.world, mob) && rng.chance(0.8)) {
          applyDamage(contextOf(h.sim), mob, 10_000, by);
        }
      }
    },
    start: () =>
      void h.events.startInvasion(
        rng.pick([TEST_CHAIN_ID, TEST_CHAIN_DRILL_ID, DRILL_ID]),
        'gm',
        'gm:x',
      ),
    stop: () =>
      void h.events.stopInvasion(
        'gm',
        'gm:x',
        rng.pick([undefined, TEST_CHAIN_ID, TEST_CHAIN_DRILL_ID]),
      ),
    close: () => {
      h.zone.closed = !h.zone.closed;
      if (h.zone.closed) h.events.drain('maintenance');
    },
    database: () => (mood = rng.pick(MOODS)),
    poll: () => void h.events.poll(),
    crash: async () => {
      h.events.dispose();
      // A write of the dead process that is still under way lands before the next one starts.
      await loops(200);
      startMs += h.sim.clock.nowMs + rng.pick([0, 1, 20, 120]) * 1000;
      h = await boot();
    },
  };
  const often = ['join', 'join', 'douse', 'douse', 'douse', 'fight', 'fight', 'database', 'poll'];
  const seldom = ['leave', 'start', 'stop', 'close', 'crash'];
  for (let turn = 0; turn < TURNS; turn++) {
    await acts[rng.pick(rng.chance(0.75) ? often : seldom)]!();
    await go(rng.int(1, 6));
  }

  // The wind lies down: whatever happened, the chain comes back to somebody who is there, and the database knows it.
  mood = 'ok';
  h.zone.closed = false;
  await go(1);
  await h.events.poll();
  await h.join('zoe');
  const deadline = h.sim.clock.nowMs + 400_000;
  while (!(h.step() === 'smoke' && h.phase() === 'announced') && h.sim.clock.nowMs < deadline) {
    await go(1);
  }
  await h.events.settled();
  const rows = await base.chains();
  expect(rows.find(({ chainId }) => chainId === TEST_CHAIN_ID)?.step).toBe('smoke');
  const open = base.runs().filter(({ kind, endedAt }) => kind === 'chain' && endedAt === null);
  expect(open.map(({ step }) => step)).toEqual(['smoke']);
});
