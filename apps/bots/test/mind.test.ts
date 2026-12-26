/**
 * M4.19: the mind of a bot of the life, one rule per scene (docs/milestones/M4.19.md §5, §10). The world is an
 * open field; `play` carries intents out like a perfect server (a walk arrives at once).
 */
import type { BotsLife } from '@ronnage/content-schema';
import { type Point, seededRandom } from '@ronnage/loadtest/kit';
import { describe, expect, it } from 'vitest';
import { Commons } from '../src/life/commons';
import type { QuestStep } from '../src/life/errand';
import { type Creature, type Intent, LifeMind, type Other, type Sight } from '../src/life/mind';
import { distance, type Ground, type LifeWorld, type Place } from '../src/life/world';

const RULES: BotsLife = {
  defaults: { count: 5, hours: { from: 8, to: 22 } },
  arrival_s: { min: 1, max: 2 },
  activities: { hunt: 1, walk: 0, rest: 0, talk: 0, shop: 0, quest: 0, home: 0 },
  hunt_s: { min: 300, max: 300 },
  rest_s: { min: 20, max: 20 },
  pause_s: { min: 1, max: 1 },
  kill_pause_s: { min: 1, max: 1 },
  prey: { below: 3, above: 1 },
  run_share: 0.5,
  yield: { creature_m: 25, fight_m: 40, retreat_m: 70, away_s: 180 },
  crowd: { radius_m: 20, max: 3 },
  clear_m: 7,
  rest_below_hp: 0.45,
  rested_hp: 0.9,
  talk_s: { min: 5, max: 5 },
  death_pause_s: { min: 10, max: 10 },
  sight_m: 28,
  leave_creatures: 0,
  trip_m: 450,
};
const HOME: Ground = { x: 500, z: 500, halfW: 5, halfD: 5, level: 3, danger: 0, region: 'meadow' };

interface Options {
  activities?: Partial<BotsLife['activities']>;
  rules?: Partial<BotsLife>;
  grounds?: Ground[];
  places?: Place[];
  towns?: Place[];
  people?: LifeWorld['people'];
  regions?: string[];
  steps?: QuestStep[];
  commons?: Commons;
  slot?: number;
  seed?: number;
  invaded?: (at: Point) => boolean;
}

function field(options: Options): LifeWorld {
  const none = { hunt: 0, walk: 0, rest: 0, talk: 0, shop: 0, quest: 0, home: 0 };
  const near: LifeWorld['near'] = (at, max, random, min = 0) => {
    const angle = random() * 2 * Math.PI;
    const metres = min + random() * (max - min);
    return { x: at.x + Math.sin(angle) * metres, z: at.z + Math.cos(angle) * metres };
  };
  const world: Partial<LifeWorld> = {
    rules: {
      ...RULES,
      ...options.rules,
      activities: options.activities ? { ...none, ...options.activities } : RULES.activities,
    },
    grounds: options.grounds ?? [HOME],
    places: options.places ?? [],
    towns: options.towns ?? [],
    people: options.people ?? [],
    approachM: 32,
    drinkEveryMs: 10_000,
    regionAt: () => 'meadow',
    townAt: () => null,
    isInTheWay: (at) => (options.people ?? []).some((who) => distance(who, at) < RULES.clear_m),
    isForBeginners: (at) => distance(at, HOME) < 20,
    isInvaded: (_event, at) => options.invaded?.(at) ?? false,
    suits: (_region, level) => level <= 6,
    safe: (region, level) => region !== 'ash' || level > 10,
    spotIn: (ground) => ({ x: ground.x, z: ground.z }),
    near,
  };
  return world as LifeWorld;
}

const creature = (id: number, x: number, z: number, more: Partial<Creature> = {}): Creature => ({
  id,
  x,
  z,
  templateId: 'mob.vole',
  level: 3,
  dead: false,
  hurt: false,
  targetId: 0,
  special: false,
  burning: false,
  ...more,
});
const person = (id: number, x: number, z: number, more: Partial<Other> = {}): Other => ({
  id,
  x,
  z,
  bot: false,
  dead: false,
  targetId: 0,
  ...more,
});

function scene(options: Options = {}, own: Partial<Sight['own']> = {}) {
  const world = field(options);
  const commons = options.commons ?? new Commons();
  const mind = new LifeMind(
    {
      slot: options.slot ?? 0,
      world,
      commons,
      regions: () => options.regions ?? [],
      questSteps: () => options.steps ?? [],
      random: seededRandom(options.seed ?? 5),
    },
    0,
  );
  const sight: Sight = {
    nowMs: 0,
    own: { id: 1, x: 500, z: 500, level: 3, dead: false, sitting: false, hp: 1, ...own },
    others: [],
    creatures: [],
    drops: [],
    target: null,
    casting: false,
    walk: 'none',
    talk: 'none',
    errand: false,
    invasion: null,
    better: null,
    draught: null,
  };
  const said: Intent[] = [];
  const play = (seconds: number, during?: (intent: Intent | null) => void) => {
    for (let i = 0; i < seconds * 2; i++) {
      sight.nowMs += 500;
      const intent = mind.tick(sight);
      if (intent) said.push(intent);
      if (intent?.do === 'go') {
        sight.target = null;
        sight.own = { ...sight.own, x: intent.x, z: intent.z };
        sight.walk = 'arrived';
      } else if (intent?.do === 'attack') sight.target = intent.id;
      else if (intent?.do === 'halt') sight.target = null;
      else if (intent?.do === 'sit') sight.own = { ...sight.own, sitting: true };
      else if (intent?.do === 'stand') sight.own = { ...sight.own, sitting: false };
      during?.(intent);
    }
    return said;
  };
  const kinds = () => said.map((intent) => intent.do);
  return { mind, sight, play, said, kinds, commons, world };
}

describe('hunting', () => {
  it('walks to its ground and attacks the nearest free creature of its level', () => {
    const s = scene();
    s.sight.creatures = [
      creature(10, 510, 500, { level: 8 }),
      creature(11, 508, 500, { special: true }),
      creature(12, 506, 500, { hurt: true }),
      creature(13, 504, 500, { targetId: 77 }),
      creature(14, 503, 500, { dead: true }),
      creature(15, 512, 500),
      creature(16, 514, 500),
    ];
    s.play(5);
    expect(s.said).toContainEqual({ do: 'attack', id: 15 });
    expect(s.kinds().filter((kind) => kind === 'attack')).toHaveLength(1);
  });

  it('leaves the last creatures of a ground alone', () => {
    const s = scene({ rules: { leave_creatures: 2 } });
    s.sight.creatures = [creature(10, 505, 500), creature(11, 506, 500)];
    s.play(20);
    expect(s.kinds()).not.toContain('attack');
  });

  it('goes after nothing that stands on burning ground', () => {
    const s = scene();
    s.sight.creatures = [creature(10, 505, 500, { burning: true }), creature(11, 509, 500)];
    s.play(5);
    expect(s.said.filter(({ do: what }) => what === 'attack')).toEqual([{ do: 'attack', id: 11 }]);
  });

  it('hunts nothing where a stronger creature attacks by itself', () => {
    const s = scene({ grounds: [{ ...HOME, danger: 5 }] });
    s.sight.creatures = [creature(10, 505, 500)];
    s.play(20);
    expect(s.said).toEqual([]);
    const strong = scene({ grounds: [{ ...HOME, danger: 5 }] }, { level: 4 });
    strong.sight.creatures = [creature(10, 505, 500)];
    strong.play(5);
    expect(strong.said).toContainEqual({ do: 'attack', id: 10 });
  });

  it('two bots never hunt the same creature', () => {
    const commons = new Commons();
    const a = scene({ commons, slot: 0 });
    const b = scene({ commons, slot: 1 });
    a.sight.creatures = b.sight.creatures = [creature(10, 505, 500), creature(11, 515, 500)];
    a.play(5);
    b.play(5);
    expect(a.said).toContainEqual({ do: 'attack', id: 10 });
    expect(b.said).toContainEqual({ do: 'attack', id: 11 });
    expect(b.said).not.toContainEqual({ do: 'attack', id: 10 });
  });

  it('takes turns where people start, and gives its turn on when it stops', () => {
    const commons = new Commons();
    // Far enough from one another not to be a crowd.
    const own = { ...HOME, halfW: 0, halfD: 0 };
    const rules = {
      beginners: { level: 2, hunters: 2 },
      crowd: { radius_m: 1, max: 9 },
      hunt_s: { min: 20, max: 20 },
    };
    const bots = [0, 1, 2].map((slot) => scene({ commons, slot, rules, grounds: [own] }));
    const [first, second, third] = bots as [(typeof bots)[0], (typeof bots)[0], (typeof bots)[0]];
    for (const bot of bots) bot.play(5);
    expect([first, second].map((bot) => bot.mind.activity.endsWith('hunt'))).toEqual([true, true]);
    expect(third.said).toEqual([]);
    // The first one dies: its place is free at once.
    first.sight.own = { ...first.sight.own, dead: true };
    first.play(1);
    third.play(5);
    expect(third.mind.activity).toContain('hunt');
    // Elsewhere nobody waits.
    const far = scene({ commons, slot: 3, rules, grounds: [{ ...own, x: 900 }] });
    far.play(5);
    expect(far.mind.activity).toContain('hunt');
  });

  it('hunts only in regions that the admin chose', () => {
    const s = scene({ regions: ['lake'] });
    s.sight.creatures = [creature(10, 505, 500)];
    s.play(30);
    expect(s.said).toEqual([]);
  });

  it('sets out on a long way when nothing near fits its level any more', () => {
    const s = scene({ grounds: [{ ...HOME, x: 1500 }] });
    s.play(3);
    expect(s.said[0]).toMatchObject({ do: 'go', x: 1500, z: 500 });
  });

  it('drinks in a hard fight, then sits until it is well', () => {
    const s = scene();
    s.sight.creatures = [creature(10, 505, 500)];
    s.play(5);
    expect(s.sight.target).toBe(10);
    s.sight.own = { ...s.sight.own, hp: 0.3 };
    s.sight.draught = 'draught-1';
    s.play(1);
    expect(s.said.at(-1)).toEqual({ do: 'drink', id: 'draught-1' });
    s.sight.target = null;
    s.sight.creatures = [];
    s.play(3);
    expect(s.said.at(-1)).toEqual({ do: 'sit' });
    s.sight.creatures = [creature(11, 505, 500)];
    s.play(10);
    expect(s.kinds().filter((kind) => kind === 'attack')).toHaveLength(1);
    s.sight.own = { ...s.sight.own, hp: 0.95 };
    s.play(5);
    expect(s.said.at(-1)).toEqual({ do: 'attack', id: 11 });
  });
});

describe('real players come first', () => {
  it('never attacks a creature near a player, but does near another bot', () => {
    const s = scene();
    s.sight.creatures = [creature(10, 505, 500)];
    s.sight.others = [person(50, 520, 510)];
    s.play(20);
    expect(s.kinds()).not.toContain('attack');
    s.sight.others = [person(50, 520, 510, { bot: true })];
    const near = scene();
    near.sight.creatures = s.sight.creatures;
    near.sight.others = s.sight.others;
    near.play(5);
    expect(near.kinds()).toContain('attack');
  });

  it('leaves its own fight to a player who joins it, goes far away and stays there', () => {
    const s = scene();
    s.sight.creatures = [creature(10, 505, 500), creature(11, 507, 500)];
    s.play(5);
    expect(s.sight.target).toBe(10);
    const player = person(50, 503, 500, { targetId: 10 });
    s.sight.others = [player];
    s.sight.creatures = [
      creature(10, 505, 500, { hurt: true, targetId: 1 }),
      creature(11, 507, 500),
    ];
    s.play(0.5);
    const away = s.said.at(-1);
    expect(away).toMatchObject({ do: 'go', run: true });
    expect(distance(s.sight.own, player)).toBeGreaterThanOrEqual(70);
    // Out of sight now; for the next three minutes it does not come back.
    s.sight.others = [];
    s.sight.creatures = [];
    const before = s.said.length;
    s.play(170);
    for (const intent of s.said.slice(before)) {
      if (intent.do === 'go') expect(distance(intent, player)).toBeGreaterThanOrEqual(70);
      expect(intent.do).not.toBe('attack');
    }
    s.play(40);
    expect(s.said.at(-1)).toMatchObject({ do: 'go', x: 500, z: 500 });
  });

  it('ends its hunt when a player fights within 40 m, and not when the player only stands there', () => {
    const s = scene();
    s.play(5);
    s.sight.others = [person(50, 530, 500)];
    s.play(5);
    expect(s.mind.activity).toMatch(/hunt|pause/);
    s.sight.creatures = [creature(20, 532, 500, { targetId: 50 })];
    s.play(0.5);
    expect(distance(s.sight.own, { x: 530, z: 500 })).toBeGreaterThanOrEqual(70);
  });

  it('drops an untouched creature when a player comes near it', () => {
    const s = scene();
    s.sight.creatures = [creature(10, 518, 500)];
    s.play(5);
    expect(s.sight.target).toBe(10);
    s.sight.others = [person(50, 540, 500)];
    s.play(0.5);
    expect(s.said.at(-1)).toEqual({ do: 'halt' });
  });

  it('finishes a fight it is in the middle of when a player only passes by', () => {
    const s = scene();
    s.sight.creatures = [creature(10, 505, 500)];
    s.play(5);
    s.sight.creatures = [creature(10, 505, 500, { hurt: true, targetId: 1 })];
    s.sight.others = [person(50, 515, 500)];
    s.play(5);
    expect(s.said.at(-1)).toEqual({ do: 'attack', id: 10 });
  });

  it('defends itself, but runs when the creature stands beside a player', () => {
    const alone = scene({ activities: { rest: 1 } });
    alone.sight.creatures = [creature(10, 503, 500, { targetId: 1 })];
    alone.play(1);
    expect(alone.said.at(-1)).toEqual({ do: 'attack', id: 10 });
    const beside = scene({ activities: { rest: 1 } });
    beside.sight.creatures = [creature(10, 503, 500, { targetId: 1 })];
    beside.sight.others = [person(50, 510, 500)];
    beside.play(1);
    expect(beside.kinds()).toEqual(['go']);
  });
});

describe('defence at burning ground', () => {
  const attacked = (x: number) => {
    const s = scene({ activities: { rest: 1 } });
    s.sight.creatures = [creature(10, x, 500, { targetId: 1, burning: true })];
    return s;
  };

  it('strikes what is in reach, waits for what comes and leaves what strikes from there', () => {
    const near = attacked(501.5);
    near.play(1);
    expect(near.said).toEqual([{ do: 'attack', id: 10 }]);
    const far = attacked(506);
    far.play(4);
    expect(far.said).toEqual([]);
    far.sight.creatures = [creature(10, 503, 500, { targetId: 1 })];
    far.play(1);
    expect(far.said).toEqual([{ do: 'attack', id: 10 }]);
    const stays = attacked(506);
    stays.play(6);
    expect(stays.kinds()).toEqual(['go']);
    expect(distance(stays.sight.own, { x: 506, z: 500 })).toBeGreaterThanOrEqual(70);
  });
});

describe('places', () => {
  const sign = (x: number): Place => ({ x, z: 500, region: 'meadow', town: null });

  it('takes another place when enough characters are there', () => {
    const commons = new Commons();
    for (const slot of [1, 2, 3]) commons.settle(slot, { x: 600, z: 500 });
    const s = scene({
      commons,
      activities: { walk: 1 },
      places: [sign(600), sign(700)],
      seed: 9,
    });
    s.play(60);
    const goals = s.said.flatMap((intent) => (intent.do === 'go' ? [intent.x] : []));
    expect(goals.length).toBeGreaterThan(0);
    expect(goals.every((x) => x > 650)).toBe(true);
  });

  it('never sits down in front of a person, whether it rests or is hurt', () => {
    const reeve = { npcId: 'npc.reeve', x: 500, z: 500, region: null, town: null, trader: false };
    for (let seed = 1; seed <= 40; seed++) {
      const activities = { rest: 1, talk: 2 };
      const s = scene({ people: [reeve], activities, seed }, { x: 502, hp: seed % 2 ? 1 : 0.3 });
      let sat = 0;
      s.play(120, (intent) => {
        s.sight.talk = intent?.do === 'talk' ? 'open' : s.sight.talk;
        if (intent?.do !== 'sit') return;
        sat++;
        expect(distance(s.sight.own, reeve)).toBeGreaterThanOrEqual(RULES.clear_m);
      });
      expect(sat).toBeGreaterThan(0);
    }
  });

  it('does not walk where it would not survive', () => {
    const s = scene({ activities: { walk: 1 }, places: [{ ...sign(600), region: 'ash' }] });
    s.play(30);
    expect(s.said).toEqual([]);
  });

  it('leaves a settlement under attack and does not go there', () => {
    const invaded = (at: Point) => distance(at, { x: 500, z: 500 }) < 100;
    const s = scene({
      activities: { home: 1 },
      towns: [{ x: 500, z: 500, region: 'meadow', town: 'town' }],
      invaded,
    });
    s.play(30);
    expect(s.kinds()).toContain('sit');
    s.sight.invasion = 'event.raid';
    s.sight.walk = 'none';
    s.play(2);
    expect(invaded(s.sight.own)).toBe(false);
    const before = s.said.length;
    s.play(120);
    expect(s.said.slice(before).some((intent) => intent.do === 'go')).toBe(false);
  });
});

describe('a chain of events (R2.3)', () => {
  it('leaves the place of a running step', () => {
    const invaded = (at: Point) => distance(at, { x: 500, z: 500 }) < 60;
    const s = scene({ activities: { home: 1 }, invaded });
    s.play(5);
    expect(invaded(s.sight.own)).toBe(true);
    s.sight.chain = 'event.foreign_fire/smoke';
    s.sight.walk = 'none';
    s.play(2);
    expect(invaded(s.sight.own)).toBe(false);
  });
});

describe('small things', () => {
  it('takes only drops of its own, and gives up after three tries', () => {
    const s = scene();
    s.sight.drops = [{ id: 30, x: 502, z: 500 }];
    s.play(20);
    expect(s.said.filter((intent) => intent.do === 'pick')).toEqual(
      Array.from({ length: 3 }, () => ({ do: 'pick', id: 30 })),
    );
  });

  it('lies for a while, then returns to life', () => {
    const s = scene({}, { dead: true, hp: 0 });
    s.play(9);
    expect(s.said).toEqual([]);
    s.play(3);
    expect(s.said).toEqual([{ do: 'respawn' }]);
    s.play(6);
    expect(s.said).toHaveLength(2);
  });

  it('listens to a person and says goodbye', () => {
    const s = scene({
      activities: { talk: 1 },
      people: [
        { npcId: 'npc.miller', x: 505, z: 500, region: 'meadow', town: null, trader: false },
      ],
    });
    s.play(2, (intent) => {
      if (intent?.do === 'talk') s.sight.talk = 'open';
    });
    expect(s.said).toEqual([{ do: 'talk', npcId: 'npc.miller' }]);
    s.play(7);
    expect(s.said[1]).toEqual({ do: 'bye' });
  });

  it('puts a better piece on only in peace', () => {
    const s = scene();
    s.sight.better = 'piece-1';
    s.play(0.5);
    expect(s.said).toEqual([{ do: 'equip', id: 'piece-1' }]);
  });

  it('follows its quests: the first step it may do', () => {
    const far: QuestStep = { kind: 'reach', x: 5000, z: 500 };
    const use: QuestStep = { kind: 'use', objectId: 'wild_thyme', x: 520, z: 500 };
    const s = scene({ activities: { quest: 1 }, steps: [far, use] });
    s.play(5);
    expect(s.kinds().slice(0, 2)).toEqual(['go', 'use']);
    expect(s.said[1]).toEqual({ do: 'use', objectId: 'wild_thyme' });
  });

  it('hunts for a quest only until it has what the quest asked for, then goes on with it', () => {
    const giver = {
      npcId: 'npc.miller',
      x: 505,
      z: 500,
      region: 'meadow',
      town: null,
      trader: false,
    };
    const steps: QuestStep[] = [
      { kind: 'hunt', ground: HOME, only: new Set(['mob.vole']), objective: 'quest.voles:a' },
    ];
    // Seed: the next step follows at once.
    const s = scene({ activities: { quest: 1 }, steps });
    s.sight.creatures = [creature(10, 505, 500, { templateId: 'mob.fox' }), creature(11, 509, 500)];
    s.play(5);
    expect(s.said.at(-1)).toEqual({ do: 'attack', id: 11 });
    s.sight.target = null;
    s.sight.creatures = [creature(12, 505, 500)];
    steps.splice(0, 1, { kind: 'visit', person: giver });
    s.play(10);
    expect(s.kinds().filter((kind) => kind === 'attack')).toHaveLength(1);
    expect(s.said.at(-1)).toEqual({ do: 'errand', what: 'quests' });
  });
});
