/**
 * P2 to P5 (docs/milestones/T2.md §8): the inhabited shoals in a storm, in the real room over the real content (`pnpm content:build` first): the sea jumps from
 * phase to phase, Pan domácí, both private fights, lamps, oysters and „Velká voda“ run into each other, players come, go, drop and return, the database fails
 * before or after its work, the process dies and starts again. After every turn: he is there once and only between flood and ebb, nobody stays without his
 * event or fight, every client knows what is there. At the end: pearls and gold as the ledger and the finished contracts say, every reward once.
 * A bigger storm: `SHOAL_STORMS=200 pnpm vitest run --project server shoals-storm`; `SHOAL_FULL=1` with every creature of the zone.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type ContentBundle, parseContentBundle } from '@ronnage/content-schema';
import type { ClientMessage, ClientMessageType, LampsMessage } from '@ronnage/protocol';
import { tideAt, tidePeriodMs } from '@ronnage/shared';
import {
  applyDamage,
  chainRunOf,
  chainStateOf,
  createRng,
  encounterFighters,
  encounterStateOf,
  type EntityId,
  EventMob,
  findPlayerEntity,
  GM_COMMANDS,
  Health,
  isAlive,
  isInCombat,
  lampsIn,
  Mob,
  Position,
  Private,
  worldMsOf,
} from '@ronnage/sim';
import { contextOf } from '@ronnage/sim/testing';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { type Link, Trace, WEDNESDAY_NOON } from './support-trace';

const BUNDLE = fileURLToPath(new URL('../../../content/dist/content.bundle.json', import.meta.url));
const STORMS = Number(process.env.SHOAL_STORMS ?? 4);
const FIRST = Number(process.env.SHOAL_FIRST ?? 1);
const TURNS = Number(process.env.SHOAL_TURNS ?? 90);
const ZONE = 'zone.greenhollow';
const CHAIN = 'event.high_water';
const HATA = 'npc.ferrywoman_hata';
const PEARL = 'item.sea_pearl';
const LANDLORD = 'mob.landlord';
/** Contracts of Háta and what they pay in pearls. */
const PEARLS: Readonly<Record<string, number>> = {
  'contract.high_water': 2,
  'contract.landlord_rent': 3,
  'contract.three_oysters': 2,
};
const PATROL_OF_MURK = 6;

type Point = { x: number; z: number };

function shoals(): ContentBundle {
  const content = parseContentBundle(JSON.parse(readFileSync(BUNDLE, 'utf8')));
  if (process.env.SHOAL_FULL) return content;
  const zone = content.zones[ZONE]!;
  // Who belongs to the story of the sea, and a few crabs.
  const spawns = zone.spawns.filter(
    ({ mob, phase }) =>
      phase !== undefined || mob.startsWith('mob.vigil_') || mob === 'mob.bucket_crab',
  );
  return { ...content, zones: { ...content.zones, [ZONE]: { ...zone, spawns } } };
}

/** What a storm did, so that a quiet one cannot pass for a good one. */
const did = new Map<string, number>();
const count = (what: string, n = 1) => did.set(what, (did.get(what) ?? 0) + n);

class Storm {
  private readonly rng;
  private life!: Trace;
  private links = new Map<string, Link>();
  private readonly people: CharacterRecord[] = [];
  private readonly errors: string[] = [];
  /** The stores outlive the process. */
  private readonly stores: Pick<
    Trace,
    | 'characters'
    | 'questStore'
    | 'quests'
    | 'inventory'
    | 'discoveries'
    | 'hotbars'
    | 'events'
    | 'moderation'
  >;
  private nowMs = 0;
  /** A chain from its first step on, across restarts, and who was paid for which of its steps. */
  private plays = 0;
  private readonly paid = new Set<string>();
  /** Steps whose state never reached the database: a crash may repeat them (documented). */
  private readonly unsaved = new Set<string>();
  private broughtIn: number | null = null;
  private script = '';

  constructor(
    private readonly seed: number,
    private readonly content: ContentBundle,
  ) {
    this.rng = createRng(seed);
    const { characters, questStore, quests, inventory, discoveries, hotbars, events, moderation } =
      new Trace({ deps: { content } });
    this.stores = {
      characters,
      questStore,
      quests,
      inventory,
      discoveries,
      hotbars,
      events,
      moderation,
    };
  }

  private get where(): string {
    return `seed ${this.seed}, ${this.script}`;
  }
  private get sim() {
    return this.life.sim;
  }
  private sea() {
    return tideAt(this.content.zones[ZONE]!.tide!, worldMsOf(this.sim));
  }

  // --- the process -----------------------------------------------------------------------------------------

  private async boot(): Promise<void> {
    const errors = this.errors;
    const life = new Trace({
      startMs: this.nowMs,
      deps: {
        content: this.content,
        zoneId: ZONE,
        eventsPollIntervalS: 5,
        autosaveIntervalS: 60,
        seed: this.seed,
        logger: pino(
          { level: 'error', base: null, timestamp: false },
          { write: (line: string) => void errors.push(line) },
        ),
      },
    });
    const alive = { is: true };
    /** A dead process writes nothing any more, whatever was still on its way. */
    const mortal = <T extends object>(store: T): T =>
      new Proxy(store, {
        get(target, key) {
          const own = Reflect.get(target, key) as unknown;
          if (typeof own !== 'function') return own;
          return (...args: unknown[]) => {
            if (!alive.is) return Promise.reject(new Error('the process is dead'));
            return (own as (...a: unknown[]) => unknown).apply(target, args);
          };
        },
      });
    const inside = life as unknown as Record<string, unknown>;
    for (const [name, store] of Object.entries(this.stores)) {
      inside[name] = name === 'questStore' ? store : mortal(store);
    }
    // Nobody reads this log.
    Object.assign(inside, {
      silent: true,
      show: () => '',
      compare: () => {},
      kill: () => (alive.is = false),
    });
    this.life = life;
    this.links = new Map();
    this.broughtIn = null;
    await life.open();
  }

  private listen(): void {
    const { bus } = this.sim;
    bus.on('events.chain_changed', ({ chainId, state }) => {
      if (chainId === CHAIN && state.step === 'lamps') this.freshPlay = true;
    });
    bus.on('events.phase_changed', ({ eventId, phase }) => {
      if (eventId !== CHAIN || phase !== 'announced') return;
      const run = chainRunOf(this.sim.world);
      if (run?.cause !== 'step' && run?.cause !== 'resume') this.plays++;
      count(`step ${run?.step} (${run?.cause})`);
    });
    bus.on('events.chain_unsaved', () => {
      this.unsaved.add(`${this.plays}:${chainRunOf(this.sim.world)?.step}`);
    });
    bus.on('events.rewards_planned', ({ eventId, step, outcome, rewards }) => {
      if (eventId !== CHAIN) return;
      count(`${step} ${outcome}`);
      for (const { characterId } of rewards) {
        const key = `${this.plays}:${step}:${characterId}`;
        if (!this.unsaved.has(`${this.plays}:${step}`)) {
          expect(this.paid.has(key), `${this.where}: ${key} is paid twice`).toBe(false);
        }
        this.paid.add(key);
        count('steps paid');
      }
    });
    bus.on('spawn.mob_spawned', ({ entity }) => {
      if (this.sim.world.get(entity, Mob)?.templateId !== LANDLORD) return;
      const { phase, tide } = this.sea();
      expect(['flood', 'falling'], this.where).toContain(phase);
      expect(tide, `${this.where}: twice in one tide`).not.toBe(this.broughtIn);
      this.broughtIn = tide;
      count('Pan domácí comes');
    });
    bus.on('encounters.ended', ({ encounterId, result }) => count(`${encounterId} ${result}`));
    bus.on('quests.use_ended', ({ objectId, reason }) => count(`${objectId} ${reason}`));
    bus.on('lamps.changed', () => count('lamps changed'));
  }
  private freshPlay = false;

  private kill(): void {
    (this.life as unknown as { kill(): void }).kill();
  }

  // --- people ------------------------------------------------------------------------------------------------

  private storyBefore(questId: string) {
    const story = this.content.quests!.quests;
    const last = story.findIndex(({ id }) => id === questId);
    return story.slice(0, last).filter(({ category }) => category === 'main');
  }

  private async settlers(): Promise<void> {
    const cast = [
      ['Alfa', 21, 'class.warden', 'quest.one_word', []],
      ['Beta', 23, 'class.warden', 'quest.second_word', ['quest.second_word']],
      ['Cyril', 4, 'class.rune_mage', null, []],
      ['Dora', 20, 'class.rune_mage', 'quest.where_it_crosses', []],
      ['Emil', 21, 'class.warden', 'quest.the_order', ['quest.the_order']],
      ['Fanda', 23, 'class.rune_mage', 'quest.second_word', ['quest.second_word']],
    ] as const;
    for (const [name, level, classId, before, active] of cast) {
      const { base_hp, hp_per_level } = this.content.classes[classId]!;
      const character = this.life.character(name, {
        ...{ level, classId, zoneId: ZONE, x: 441, z: 1660 },
        hp: Math.floor(base_hp + hp_per_level * (level - 1)),
      });
      if (before) for (const { id } of this.storyBefore(before)) this.life.did(character, id);
      for (const quest of active)
        await this.stores.quests.saveActive(character.id, {
          insert: [{ questId: quest, period: '', stage: 0, counts: {}, points: {} }],
        });
      this.people.push(character);
    }
  }

  /** A join may wait for an answer that is held: the room goes on meanwhile. */
  private async enter(who: CharacterRecord): Promise<boolean> {
    let link: Link | null | undefined;
    const joining = this.life.joining(who).then((found) => (link = found));
    for (let i = 0; link === undefined && i < 30; i++) await this.go(1);
    if (link === undefined) await this.answer();
    await joining;
    if (link) this.links.set(who.id, link);
    else this.links.delete(who.id);
    return Boolean(link);
  }

  private entityOf({ id }: CharacterRecord): EntityId | undefined {
    return findPlayerEntity(this.sim.world, id);
  }

  private someone(): { link: Link; entity: EntityId; who: CharacterRecord } | null {
    const here = this.people.flatMap((who) => {
      const [link, entity] = [this.links.get(who.id), this.entityOf(who)];
      return link && entity !== undefined ? [{ link, entity, who }] : [];
    });
    return here.length === 0 ? null : this.rng.pick(here);
  }

  private put(entity: EntityId, { x, z }: Point): void {
    this.sim.enqueue({ type: GM_COMMANDS.teleport, actor: null, payload: { entity, x, z } });
  }

  private say<K extends ClientMessageType>(link: Link, type: K, payload: ClientMessage<K>): void {
    this.life.say(link, type, payload);
  }

  /** Nobody has to be good at it: whoever is hurt is well again, whoever fell gets up. */
  private nurse(): void {
    const { world } = this.sim;
    for (const who of this.people) {
      const [entity, link] = [this.entityOf(who), this.links.get(who.id)];
      if (entity === undefined || !link) continue;
      if (!isAlive(world, entity)) this.say(link, 'respawn', {});
      else if (this.rng.chance(0.9)) {
        const health = world.require(entity, Health);
        world.add(entity, Health, { ...health, hp: health.maxHp });
      }
    }
  }

  private strike(mob: EntityId, by: EntityId, damage: number): void {
    if (isAlive(this.sim.world, mob) && isAlive(this.sim.world, by)) {
      applyDamage(contextOf(this.sim), mob, damage, by);
    }
  }

  private mobsOf(template: string): EntityId[] {
    const { world } = this.sim;
    return world
      .query(Mob)
      .filter((one) => world.get(one, Mob)!.templateId === template && isAlive(world, one));
  }

  // --- what happens ---------------------------------------------------------------------------------------------

  private readonly acts: Record<string, () => unknown> = {
    join: async () => {
      const who = this.rng.pick(this.people);
      if (this.links.has(who.id) && this.rng.chance(0.8)) return;
      count((await this.enter(who)) ? 'joins' : 'joins refused');
    },
    leave: async () => {
      const one = this.someone();
      if (!one) return;
      this.links.delete(one.who.id);
      await this.life.leave(one.link);
    },
    drop: async () => {
      const one = this.someone();
      if (!one) return;
      this.links.delete(one.who.id);
      await this.life.drop(one.link);
      await this.go(this.rng.int(1, 40));
      const back = await this.life.reconnect(one.link);
      if (back) this.links.set(one.who.id, back);
      count(back ? 'comes back' : 'comes back too late');
    },
    wait: () => this.go(this.rng.int(200, 700)),
    sea: async () => {
      const tide = this.content.zones[ZONE]!.tide!;
      const { ebb, rising, flood } = tide.phases_s;
      // Shortly before something begins or ends.
      const moments = [0, 240, 360, ebb, ebb + 97, ebb + rising, ebb + rising + flood];
      const period = tidePeriodMs(tide);
      const inTide = worldMsOf(this.sim) % period;
      const to = this.rng.pick(moments) * 1000 - this.rng.int(0, 5000);
      this.life.setTime(Date.now() + ((to - inTide + 2 * period) % period));
      await this.go(12);
      count('the sea jumps');
    },
    /** A new day of contracts. */
    day: async () => {
      this.life.setTime(Date.now() + 86_400_000);
      await this.go(12);
    },
    lamp: async () => {
      const one = this.someone();
      const [group] = this.content.zones[ZONE]!.lamps!;
      if (!one) return;
      for (const at of group!.points) {
        this.put(one.entity, { x: at.x, z: at.z - 1 });
        await this.go(2);
        this.say(one.link, 'quest_use', { objectId: group!.id });
        await this.go(this.rng.int(10, 26));
      }
    },
    chain: async () => {
      // The announcement takes a minute.
      for (let i = 0; i < 700 && chainRunOf(this.sim.world)?.phase === 'announced'; i++)
        await this.go(1);
      if (this.rng.chance(0.25)) {
        // Nobody helps: the lamps are lost, and the track in the sand follows.
        const { step } = chainRunOf(this.sim.world) ?? {};
        for (
          let i = 0;
          i < 2700 && step === 'lamps' && chainRunOf(this.sim.world)?.step === step;
          i++
        )
          await this.go(1);
        return;
      }
      // Two or three lamps with nobody left to disturb it, then whatever the step asks for.
      for (let i = this.rng.int(1, 4); i > 0; i--) {
        this.acts.fight!();
        await this.acts.chainLamp!();
        await this.go(this.rng.int(1, 10));
      }
      this.acts.fight!();
    },
    chainLamp: async () => {
      const run = chainRunOf(this.sim.world);
      const steps = this.content.events!.chains!.find(({ id }) => id === CHAIN)!.steps;
      const step = steps.lamps!;
      const one = this.someone();
      if (!one || step.kind !== 'douse' || run?.eventId !== CHAIN || run.step !== 'lamps') return;
      const open = step.object.points.filter((_, i) => !run.out.includes(i));
      if (open.length === 0) return;
      const at = this.rng.pick(open);
      this.put(one.entity, { x: at.x, z: at.z - 1 });
      await this.go(1);
      this.say(one.link, 'quest_use', { objectId: step.object.id });
      await this.go(this.rng.int(25, 36));
    },
    fight: () => {
      const one = this.someone();
      if (!one) return;
      for (const mob of this.sim.world.query(EventMob)) {
        if (this.rng.chance(0.7)) this.strike(mob, one.entity, 5000);
      }
    },
    landlord: async () => {
      const [mob] = this.mobsOf(LANDLORD);
      const one = this.someone();
      if (mob === undefined || !one) return;
      const { x, z } = this.sim.world.require(mob, Position);
      this.put(one.entity, { x: x + 3, z });
      await this.go(1);
      this.say(one.link, 'attack', { entityId: mob, seq: this.sim.clock.tick });
      await this.go(this.rng.int(3, 30));
      this.strike(mob, one.entity, this.rng.pick([50, 1500, 20_000]));
    },
    home: async () => {
      const one = this.someone();
      const encounter =
        this.content.encounters![this.rng.pick(['encounter.landlord', 'encounter.one_word'])]!;
      if (!one) return;
      const { at } = encounter.object;
      this.put(one.entity, { x: at.x, z: at.z + 3 });
      await this.go(1);
      this.say(one.link, 'encounter_start', { id: encounter.id });
      await this.go(this.rng.int(2, 60));
    },
    beat: () => {
      const { world } = this.sim;
      for (const { fighter, mob } of encounterFighters(world)) {
        if (this.rng.chance(0.5)) this.strike(mob, fighter, this.rng.pick([900, 9000]));
      }
    },
    oyster: async () => {
      const one = this.someone();
      if (!one) return;
      const object = this.content.quests!.objects.find(({ id }) => id === 'pearl_oyster')!;
      for (let i = this.rng.int(1, 3); i > 0; i--) {
        this.put(one.entity, this.rng.pick(object.points));
        await this.go(2);
        this.say(one.link, 'quest_use', { objectId: object.id });
        await this.go(this.rng.int(15, 26));
      }
    },
    hata: async () => {
      const one = this.someone();
      if (!one) return;
      this.put(one.entity, { x: 480, z: 1662 });
      await this.go(1);
      this.say(one.link, 'npc_interact', { npcId: HATA, seq: this.sim.clock.tick });
      await this.go(4);
      for (const questId of Object.keys(PEARLS)) {
        for (const what of ['quest_turn_in', 'quest_accept'] as const) {
          this.say(one.link, what, { npcId: HATA, questId });
          await this.go(this.rng.int(3, 9));
        }
      }
    },
    database: () => {
      const call = this.rng.pick([
        ...[
          'inventory.apply',
          'inventory.apply',
          'inventory.load',
          'events.saveChain',
          'events.saveChain',
        ],
        ...['quests.saveActive', 'characters.saveState', 'quests.load'],
      ] as const);
      const times = this.rng.int(1, 3);
      if (this.rng.chance(0.7))
        this.life.spoil(call, { error: 'down' }, { times, done: this.rng.chance(0.5) });
      else {
        const held = this.life.hold(call, this.rng.pick(['call', 'answer'] as const), times);
        this.held.push(held);
      }
      count('the database fails');
    },
    answers: () => this.answer(),
    staff: async () => {
      const action = this.rng.pick(['start', 'start', 'stop'] as const);
      await this.stores.events.enqueueRequest(
        { action, requestedBy: 'cli', eventId: CHAIN },
        new Date(),
      );
      await this.go(55);
      count(`staff ${action}`);
    },
    autosave: () => this.life.autosave(),
    crash: async () => {
      this.kill();
      await this.end();
      this.nowMs += this.rng.pick([0, 1, 20, 90, 400, 1500]) * 1000;
      await this.boot();
      await this.begin();
      count('crashes');
    },
    shutdown: async () => {
      await this.answer();
      const { done } = await this.life.shutdown();
      void done;
      await this.end();
      this.nowMs += 5000;
      await this.boot();
      await this.begin();
      count('shutdowns');
    },
  };
  private held: { release(): Promise<void> }[] = [];

  private async answer(): Promise<void> {
    for (const held of this.held.splice(0)) await held.release();
  }

  private async end(): Promise<void> {
    this.held = [];
    this.nowMs = Date.now();
    await this.life.close();
  }

  /** The room exists with the first join. */
  private async begin(): Promise<void> {
    const who = this.rng.pick(this.people);
    await this.life.join(who).then((link) => this.links.set(who.id, link));
    this.listen();
    await this.go(3);
    for (const other of this.people)
      if (other !== who && this.rng.chance(0.6)) await this.enter(other);
  }

  private async go(steps: number): Promise<void> {
    for (let i = 0; i < steps; i++) {
      await this.life.step();
      if (this.sim.clock.tick % 10 === 0) this.nurse();
      this.check();
    }
  }

  // --- what must be so -----------------------------------------------------------------------------------------------

  private check(): void {
    const { sim } = this;
    const ctx = contextOf(sim);
    const { world } = sim;
    const { phase } = this.sea();
    const lords = this.mobsOf(LANDLORD);
    expect(lords.length, `${this.where}: Pan domácí`).toBeLessThanOrEqual(1);
    if (phase === 'ebb' || phase === 'rising') {
      // The clock may have moved after the system of this tick looked.
      const stays = lords.filter((one) => !isInCombat(ctx, one));
      this.late = stays.length > 0 ? this.late + 1 : 0;
      expect(this.late, `${this.where}: Pan domácí on dry land`).toBeLessThan(3);
    }
    const run = chainRunOf(world);
    const state = chainStateOf(world, CHAIN);
    const strays = world
      .query(EventMob)
      .filter((one) => isAlive(world, one) && world.get(one, EventMob)!.runId !== run?.runId);
    const patrol = state?.aftermath?.id === 'murk' && !run ? PATROL_OF_MURK : 0;
    expect(strays.length, `${this.where}: creatures without an event`).toBeLessThanOrEqual(patrol);
    const fights = encounterFighters(world);
    const alone = world.query(Private).filter((one) => isAlive(world, one));
    this.lone = alone.length > fights.length ? this.lone + 1 : 0;
    expect(this.lone, `${this.where}: private creatures without a fight`).toBeLessThan(3);
    for (const { fighter } of fights) expect(world.exists(fighter), this.where).toBe(true);
  }
  private late = 0;
  private lone = 0;

  /** What everybody who heard everything knows, against what is so. */
  private known(): void {
    const { sim } = this;
    const run = chainRunOf(sim.world);
    const lit = (groups: LampsMessage['groups']) =>
      groups.map(({ id, lit }) => [id, lit.map(({ point }) => point)]);
    for (const [id, link] of this.links) {
      const who = this.people.find((one) => one.id === id)!;
      const entity = this.entityOf(who);
      if (entity === undefined || link.socket.readyState !== 1) continue;
      if (!link.got.some(({ type }) => type === 'self')) continue;
      const last = (type: string, fits: (message: never) => boolean = () => true) =>
        link.got.filter((one) => one.type === type && fits(one.message as never)).at(-1)?.message;
      const chain = last('event_state', ({ kind }: { kind: string }) => kind === 'chain') as
        { phase: string; step?: string; out?: number[] } | undefined;
      const shown =
        chain && chain.phase !== 'ended' ? [chain.step, chain.phase, chain.out ?? []] : null;
      const real = run
        ? [
            run.step,
            run.phase,
            run.phase !== 'announced' && run.kind === 'douse' ? [...run.out] : [],
          ]
        : null;
      expect(shown, `${this.where}: the chain as ${who.name} knows it`).toEqual(real);
      expect(
        lit((last('lamps') as LampsMessage).groups),
        `${this.where}: lamps of ${who.name}`,
      ).toEqual(lit(lampsIn(sim, ZONE)));
      const own = last('encounter_state') as { mob: number; result?: string } | undefined;
      const fight = encounterStateOf(contextOf(sim), entity);
      expect(
        own && !own.result ? own.mob : null,
        `${this.where}: the fight of ${who.name}`,
      ).toEqual(fight?.mob ?? null);
    }
  }

  /** Everything that must be so in the stores, whatever happened. */
  private stored(): void {
    const { inventory, questStore } = this.stores;
    const currency = this.content.balance.currency.id;
    for (const { id, name } of this.people) {
      const bag = inventory.snapshotOf(id);
      if (!bag) continue;
      const held = new Map<string, number>([[currency, bag.currency]]);
      for (const { itemId, qty } of bag.items) held.set(itemId, (held.get(itemId) ?? 0) + qty);
      const booked = new Map<string, number>();
      for (const row of inventory.ledger) {
        if (row.characterId !== id) continue;
        booked.set(currency, (booked.get(currency) ?? 0) + row.currencyDelta);
        if (row.itemId !== null)
          booked.set(row.itemId, (booked.get(row.itemId) ?? 0) + row.qtyDelta);
      }
      for (const item of new Set([...held.keys(), ...booked.keys()])) {
        expect(held.get(item) ?? 0, `${this.where}: ${item} of ${name}`).toBe(
          booked.get(item) ?? 0,
        );
      }
      const done = [...(questStore.done.get(id)?.values() ?? [])];
      const pearls = done.reduce((sum, { questId }) => sum + (PEARLS[questId] ?? 0), 0);
      expect(held.get(PEARL) ?? 0, `${this.where}: pearls of ${name}`).toBe(pearls);
      count('pearls', pearls);
    }
    const keys = [...inventory.lootKeys].filter((key) => key.startsWith('event:'));
    count('event rewards in the database', keys.length);
  }

  /** XP since level 1. */
  private xpOf({ level, xp }: Pick<CharacterRecord, 'level' | 'xp'>): number {
    return this.content.balance.progression.xp_to_next
      .slice(0, level - 1)
      .reduce((sum, one) => sum + one, xp);
  }

  /** Every completion is in the level once: what was paid, what a dead process had not marked yet and what an answer was lost for. */
  private paidOnce(before: ReadonlyMap<string, number>): void {
    for (const { id, name } of this.people) {
      const done = [...(this.stores.questStore.done.get(id)?.values() ?? [])];
      expect(
        done.filter(({ xpApplied }) => !xpApplied),
        `${this.where}: unpaid of ${name}`,
      ).toEqual([]);
      const earned = done.reduce((sum, { xp }) => sum + xp, 0);
      const has = this.xpOf(this.stores.characters.records.get(id)!) - before.get(id)!;
      expect(has, `${this.where}: XP of ${name}`).toBe(earned);
      count('contracts paid', done.filter(({ questId }) => questId in PEARLS).length);
    }
  }

  /** Everybody has his own stone at the same place: whose blow is it, and who hears of it? */
  async crowd(): Promise<void> {
    this.nowMs = WEDNESDAY_NOON;
    await this.boot();
    try {
      const { base_hp, hp_per_level } = this.content.classes['class.warden']!;
      const { at } = this.content.encounters!['encounter.one_word']!.object;
      for (let i = 0; i < 9; i++) {
        const one = this.life.character(`Kapka${'abcdefghi'[i]}`, {
          ...{ level: 23, classId: 'class.warden', zoneId: ZONE, hp: base_hp + hp_per_level * 22 },
          ...{
            x: at.x + 3 * Math.sin((i * 2 * Math.PI) / 9),
            z: at.z + 3 * Math.cos((i * 2 * Math.PI) / 9),
          },
        });
        for (const { id } of this.storyBefore('quest.second_word')) this.life.did(one, id);
        await this.life.does(one, 'quest.second_word');
        this.people.push(one);
      }
      for (const one of this.people) this.links.set(one.id, await this.life.join(one));
      this.listen();
      await this.go(3);
      const { bus, world } = this.sim;
      const ownerOf = new Map<EntityId, EntityId>();
      bus.on('encounters.started', ({ entity, mob }) => void ownerOf.set(mob, entity));
      let blows = 0;
      bus.on('vitals.damaged', ({ entity, source }) => {
        const pair = source !== null && (ownerOf.get(source) ?? ownerOf.get(entity));
        if (!pair) return;
        blows++;
        expect([entity, source]).toContain(pair);
        expect(ownerOf.get(source) === entity || ownerOf.get(entity) === source).toBe(true);
      });
      const links = [...this.links.values()];
      for (const link of links) this.say(link, 'encounter_start', { id: 'encounter.one_word' });
      await this.go(2);
      expect(encounterFighters(world)).toHaveLength(8);
      expect(this.life.last<{ reason: string }>(links[8]!, 'encounter_rejected').reason).toBe(
        'busy',
      );
      const mobs = new Map(encounterFighters(world).map(({ fighter, mob }) => [fighter, mob]));
      await this.go(45);
      for (const who of this.people.slice(0, 8)) {
        const entityId = mobs.get(this.entityOf(who)!)!;
        this.say(this.links.get(who.id)!, 'attack', { entityId, seq: 1 });
      }
      await this.go(300);
      expect(blows).toBeGreaterThan(80);
      for (const [index, link] of links.entries()) {
        const own = mobs.get(this.entityOf(this.people[index]!)!) ?? -1;
        const others = [...mobs.values()].filter((mob) => mob !== own);
        for (const { type, message } of link.got) {
          if (type === 'combat_events') {
            for (const { src, dst } of (message as { events: { src: number; dst: number }[] })
              .events) {
              expect(
                others.includes(src) || others.includes(dst),
                `${link.name} hears of a blow`,
              ).toBe(false);
            }
          } else if (type === 'ground_mark') {
            expect(others, `${link.name} sees a mark`).not.toContain(
              (message as { source: number }).source,
            );
          }
        }
      }
      // One leaves, one drops and stays away: their stones go, the seven or six others do not notice, and there is room for the ninth.
      await this.life.leave(links[0]!);
      await this.life.drop(links[1]!);
      this.links.delete(this.people[0]!.id);
      this.links.delete(this.people[1]!.id);
      await this.go(5);
      expect(encounterFighters(world)).toHaveLength(7);
      await this.go(60);
      expect(encounterFighters(world)).toHaveLength(6);
      this.say(links[8]!, 'encounter_start', { id: 'encounter.one_word' });
      await this.go(3);
      expect(encounterFighters(world)).toHaveLength(7);
      for (const { fighter, mob } of encounterFighters(world)) this.strike(mob, fighter, 100_000);
      await this.go(3);
      expect(encounterFighters(world)).toEqual([]);
      await this.go(20);
      for (const who of this.people.slice(2, 8)) {
        const [row] = this.stores.questStore.active.get(who.id)?.values() ?? [];
        expect(row, who.name).toMatchObject({ questId: 'quest.second_word', stage: 1 });
      }
      await this.go(100);
      expect(world.query(Private)).toEqual([]);
    } finally {
      await this.life.close();
    }
  }

  /** Nobody fights and everybody knows the land: all XP is of contracts. */
  async dive(): Promise<void> {
    this.nowMs = WEDNESDAY_NOON + this.rng.int(0, 86_000) * 1000;
    await this.boot();
    await this.settlers();
    this.people.splice(
      0,
      this.people.length,
      ...this.people.filter(({ name }) => /Alfa|Dora/.test(name)),
    );
    const { areas, waystones = [] } = this.content.zones[ZONE]!;
    for (const { id } of this.people) {
      await this.stores.discoveries.add(id, ZONE, [
        ...waystones.map((one) => ({ kind: 'waystone' as const, refId: one.id })),
        ...areas.map((one) => ({ kind: 'landmark' as const, refId: one.id })),
      ]);
    }
    const before = new Map(this.people.map((one) => [one.id, this.xpOf(one)]));
    const often = ['join', 'oyster', 'oyster', 'oyster', 'hata', 'hata', 'hata', 'sea', 'day'];
    const seldom = [
      'leave',
      'drop',
      'database',
      'database',
      'answers',
      'autosave',
      'crash',
      'crash',
      'shutdown',
    ];
    await this.play(often, seldom, () => this.paidOnce(before));
  }

  async run(): Promise<void> {
    this.nowMs = WEDNESDAY_NOON + this.rng.int(0, 86_000) * 1000;
    await this.boot();
    await this.settlers();
    const often = [
      ...['join', 'join', 'lamp', 'chain', 'chain', 'chain', 'landlord', 'landlord'],
      ...[
        'home',
        'home',
        'beat',
        'beat',
        'beat',
        'oyster',
        'oyster',
        'hata',
        'hata',
        'sea',
        'wait',
      ],
    ];
    const seldom = [
      ...[
        'leave',
        'leave',
        'drop',
        'drop',
        'drop',
        'database',
        'database',
        'database',
        'answers',
        'answers',
      ],
      ...['staff', 'staff', 'staff', 'autosave', 'crash', 'crash', 'shutdown'],
    ];
    await this.play(often, seldom);
  }

  private async play(often: string[], seldom: string[], atTheEnd = () => {}): Promise<void> {
    try {
      await this.begin();
      for (let turn = 0; turn < TURNS; turn++) {
        const act = this.rng.pick(this.rng.chance(0.75) ? often : seldom);
        this.script = `turn ${turn} ${act}`;
        await this.acts[act]!();
        await this.go(this.rng.int(1, 25));
        this.known();
      }
      // The wind lies down.
      this.script = 'the end';
      await this.answer();
      (this.life as unknown as { rules: Map<string, unknown> }).rules.clear();
      for (const who of this.people) {
        if (!this.links.has(who.id)) await this.enter(who);
      }
      await this.go(200);
      this.known();
      for (const link of this.links.values()) await this.life.leave(link);
      await this.go(110);
      this.stored();
      atTheEnd();
      const unexpected = this.errors.filter(
        (line) => !/down|dead|not stored in time|could not be stored/.test(line),
      );
      expect(unexpected, this.where).toEqual([]);
    } finally {
      await this.life.close();
    }
  }
}

describe.skipIf(!existsSync(BUNDLE))('the shoals in a storm', () => {
  const content = existsSync(BUNDLE) ? shoals() : null;
  it.each(Array.from({ length: STORMS }, (_, i) => i + FIRST))(
    'storm %i',
    async (seed) => {
      await new Storm(seed, content!).run();
    },
    600_000,
  );

  it.each(Array.from({ length: STORMS }, (_, i) => i + FIRST))(
    'divers %i',
    async (seed) => {
      await new Storm(seed + 7000, content!).dive();
    },
    600_000,
  );

  it('nine before one stone: eight fights at one place, each its own, and the ninth waits', async () => {
    await new Storm(99, content!).crowd();
  });

  it('something happened', () => {
    if (process.env.SHOAL_REPORT)
      process.stderr.write(
        [...did]
          .sort()
          .map(([k, n]) => `${k}: ${n}`)
          .join('\n') + '\n',
      );
    expect(did.get('steps paid') ?? 0).toBeGreaterThan(0);
    expect(did.get('Pan domácí comes') ?? 0).toBeGreaterThan(0);
    expect(did.get('contracts paid') ?? 0).toBeGreaterThan(0);
  });
});
