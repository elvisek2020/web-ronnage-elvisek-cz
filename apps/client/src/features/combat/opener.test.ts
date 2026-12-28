import { beforeEach, describe, expect, it } from 'vitest';
import { BREATH_MS, KEYS_MS, Opener } from './opener';

const [WOLF, BOAR] = [21, 22];

let nowMs: number;
let target: number | null;
let alive: boolean;
let steering: boolean;
let casting: boolean;
let fighting: boolean;
let reach: 'near' | 'far' | null;
let attacks: number[];
let opener: Opener;

beforeEach(() => {
  nowMs = 10_000;
  target = WOLF;
  alive = true;
  steering = false;
  casting = false;
  fighting = true;
  reach = 'near';
  attacks = [];
  opener = new Opener({
    on: () => alive,
    now: () => nowMs,
    target: () => target,
    steering: () => steering,
    casting: () => casting,
    fighting: () => fighting,
    reach: () => reach,
    attack(id) {
      attacks.push(id);
      opener.intent('attack');
    },
  });
});

const pass = (ms: number) => {
  for (const end = nowMs + ms; nowMs < end;) opener.frame((nowMs += 20));
};
/** A skill on the target that lands at once. */
const strike = () => {
  opener.intent('skill');
  opener.struck([WOLF]);
};

describe('a fight that began with a skill', () => {
  it('goes on with one attack once the skill has landed', () => {
    opener.intent('skill');
    pass(1000);
    expect(attacks).toEqual([]);
    opener.struck([WOLF]);
    pass(2000);
    expect(attacks).toEqual([WOLF]);
  });

  it('needs nothing when the player attacks already, or the server takes the attack up itself', () => {
    opener.autoAttack(WOLF);
    strike();
    pass(1000);
    // A cast stops the attack; it begins again right after the blow.
    opener.intent('skill');
    opener.autoAttack(null);
    opener.struck([WOLF]);
    pass(BREATH_MS / 2);
    opener.autoAttack(WOLF);
    pass(1000);
    expect(attacks).toEqual([]);
  });

  it('nobody runs to a creature that comes anyway', () => {
    reach = 'far';
    strike();
    pass(2000);
    expect(attacks).toEqual([]);
    reach = 'near';
    pass(100);
    expect(attacks).toEqual([WOLF]);
  });

  it('a creature that gives up on the way, dies or is no target any more is left alone', () => {
    for (const end of [
      () => (fighting = false),
      () => (reach = null),
      () => (target = null),
      () => (target = BOAR),
      () => (alive = false),
    ]) {
      [target, alive, fighting, reach] = [WOLF, true, true, 'far'];
      strike();
      pass(300);
      end();
      pass(1000);
      [target, alive, fighting, reach] = [WOLF, true, true, 'near'];
      pass(1000);
    }
    expect(attacks).toEqual([]);
  });

  it('never breaks a cast', () => {
    strike();
    casting = true;
    pass(1500);
    expect(attacks).toEqual([]);
    casting = false;
    pass(100);
    expect(attacks).toEqual([WOLF]);
  });

  it('the next skill waits for its own blow', () => {
    strike();
    opener.intent('skill');
    pass(1000);
    expect(attacks).toEqual([]);
    opener.struck([WOLF]);
    pass(1000);
    expect(attacks).toEqual([WOLF]);
  });

  it('every other plan of the player ends it, parts of the skill do not', () => {
    for (const kind of ['walk', 'stop', 'approach', 'travel', 'sit_down', 'attack'] as const) {
      strike();
      opener.intent(kind);
      pass(500);
      opener.intent('skill');
      opener.intent(kind);
      opener.struck([WOLF]);
      pass(500);
    }
    expect(attacks).toEqual([]);
    opener.intent('skill');
    opener.intent('skill_walk');
    opener.intent('cast');
    opener.struck([WOLF]);
    pass(500);
    expect(attacks).toEqual([WOLF]);
  });

  it('a blow on somebody else is no beginning', () => {
    opener.intent('skill');
    opener.struck([BOAR]);
    pass(500);
    expect(attacks).toEqual([]);
  });
});

describe('the movement keys', () => {
  const keys = (held: boolean) => {
    steering = held;
    opener.intent('steer');
  };

  it('struck on the run: whoever stops beside the creature fights on', () => {
    keys(true);
    strike();
    pass(400);
    keys(true); // another direction
    pass(400);
    expect(attacks).toEqual([]);
    keys(false);
    pass(100);
    expect(attacks).toEqual([WOLF]);
  });

  it('whoever runs on is on his way', () => {
    keys(true);
    strike();
    pass(KEYS_MS + 100);
    keys(false);
    pass(500);
    expect(attacks).toEqual([]);
  });

  it('whoever steps back after the blow keeps his distance', () => {
    reach = 'far';
    strike();
    pass(300);
    keys(true);
    pass(300);
    keys(false);
    reach = 'near';
    pass(500);
    expect(attacks).toEqual([]);
  });
});
