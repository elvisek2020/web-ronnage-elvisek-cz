import { beforeEach, describe, expect, it } from 'vitest';
import type { IntentKind } from '../../host/intents';
import { COMING_MS, NextTarget, nextStep, type Doing } from './next-target';

const [A, B, C] = [21, 22, 23];

/** What the server and the player's other keys make of the world. */
let on: boolean;
let nowMs: number;
let target: number | null;
let steering: boolean;
let helping: boolean;
let fighting: boolean;
let attackers: number[];
let bodies: Set<number>;
let reach: Map<number, 'far' | null>;
let sent: string[];
let next: NextTarget;

beforeEach(() => {
  on = true;
  nowMs = 10_000;
  target = null;
  steering = false;
  helping = false;
  fighting = true;
  attackers = [];
  bodies = new Set([A, B, C, 31, 32, 33]);
  reach = new Map();
  sent = [];
  next = new NextTarget({
    on: () => on,
    now: () => nowMs,
    target: () => target,
    steering: () => steering,
    helping: () => helping,
    fighting: () => fighting,
    attackers: (without) => attackers.filter((id) => !without.has(id)),
    hasBody: (id) => bodies.has(id),
    reach: (id) => reach.get(id) ?? (reach.has(id) ? null : 'near'),
    select(id) {
      target = id;
      sent.push(`target ${id}`);
    },
    attack(id) {
      sent.push(`attack ${id}`);
      next.intent('attack');
    },
  });
});

/** Frames of the world for so long. */
const pass = (ms: number) => {
  for (const end = nowMs + ms; nowMs < end;) next.frame((nowMs += 20));
};
const fight = (id: number, kind: IntentKind = 'attack') => {
  target = id;
  next.intent(kind);
};
/** The state may say it later than the message: `attackers` still has the dead one. */
const dies = (...ids: number[]) => next.killed(ids);
const steer = (held: boolean) => {
  steering = held;
  next.intent('steer');
};

describe('what comes after a kill', () => {
  it.each<[Doing, ReturnType<typeof nextStep>]>([
    [{ engaged: true, left: false, steering: false }, 'attack'],
    [{ engaged: true, left: false, steering: true }, 'select'],
    [{ engaged: false, left: false, steering: false }, 'select'],
    [{ engaged: false, left: false, steering: true }, 'select'],
    [{ engaged: true, left: true, steering: false }, 'none'],
    [{ engaged: true, left: true, steering: true }, 'none'],
    [{ engaged: false, left: true, steering: false }, 'none'],
    [{ engaged: false, left: true, steering: true }, 'none'],
  ])('%o → %s', (doing, step) => {
    expect(nextStep(doing)).toBe(step);
  });

  const cases: readonly [string, () => void, string[]][] = [
    ['attacked', () => fight(A), ['target 22', 'attack 22']],
    ['hit by a skill', () => fight(A, 'skill'), ['target 22', 'attack 22']],
    ['only selected', () => (target = A), ['target 22']],
    ['another one is selected by now', () => (fight(A), (target = C)), []],
    ['the target was cleared', () => (fight(A), (target = null)), []],
    ['cleared, then only looked at again', () => {
      fight(A);
      target = null;
      pass(20);
      target = A;
    }, ['target 22']],
    ['a friend, no creature', () => (fight(A), bodies.delete(A)), []],
    ['the setting is off', () => (fight(A), (on = false)), []],
    ['on the run with the keys', () => (fight(A), steer(true)), ['target 22']],
    ['a skill on the run', () => (steer(true), fight(A, 'skill')), ['target 22']],
    ['a skill after a run', () => (steer(true), steer(false), fight(A, 'skill')), ['target 22', 'attack 22']],
    ['stopped after a run', () => (fight(A), steer(true), steer(false)), ['target 22']],
    ['no way to it', () => {
      fight(A);
      next.autoAttack({ target: A });
      next.autoAttack({ target: null, reason: 'target_lost' });
    }, ['target 22']],
    ['the attack runs on after a reconnection', () => {
      target = A;
      next.autoAttack({ target: A });
    }, ['target 22', 'attack 22']],
    ['a cast holds the attack for a while', () => {
      fight(A);
      next.autoAttack({ target: A });
      next.intent('skill');
      next.autoAttack({ target: null, reason: 'command' });
      next.intent('cast');
    }, ['target 22', 'attack 22']],
    ['walked to a skill', () => (fight(A, 'skill'), next.intent('skill_walk')), ['target 22', 'attack 22']],
    ['came back to it', () => (fight(A), next.intent('walk'), fight(A)), ['target 22', 'attack 22']],
    // R2.1: the server takes the attack up again by itself (docs/milestones/R2.md §2.3).
    ['walked out of a mark, the server attacks again', () => {
      fight(A);
      next.autoAttack({ target: A });
      next.intent('walk');
      next.autoAttack({ target: null, reason: 'command' });
      pass(1000);
      next.autoAttack({ target: A });
    }, ['target 22', 'attack 22']],
    ['walked away while the start of the attack was on its way', () => {
      fight(A);
      next.intent('walk');
      next.autoAttack({ target: A });
      next.autoAttack({ target: null, reason: 'command' });
    }, []],
    ['walked out of a mark and away', () => {
      fight(A);
      next.autoAttack({ target: A });
      next.intent('walk');
      next.autoAttack({ target: null, reason: 'command' });
      next.autoAttack({ target: A });
      next.intent('walk');
      next.autoAttack({ target: null, reason: 'command' });
    }, []],
    ['turned to a new one after a walk', () => {
      fight(C);
      next.intent('walk');
      target = A;
      pass(20);
    }, ['target 22']],
  ]; // prettier-ignore
  it.each(cases)('%s', (_name, before, wanted) => {
    attackers = [A, B];
    before();
    dies(A);
    expect(sent).toEqual(wanted);
    pass(COMING_MS + 1000);
    expect(sent).toEqual(wanted);
  });

  it.each(['walk', 'stop', 'travel', 'approach', 'sit_down', 'stand_up', 'staff_jump'] as const)(
    'nothing after an own %s, before the kill or while somebody may still come',
    (kind) => {
      fight(A);
      const tell = () => {
        next.intent(kind);
        // To a drop that is not at hand.
        if (kind === 'approach') next.path();
      };
      tell();
      attackers = [B];
      dies(A);
      if (kind === 'approach') next.path();
      pass(6000);
      attackers = [];
      fight(C);
      dies(C);
      pass(200);
      tell();
      attackers = [B];
      pass(6000);
      expect(sent).toEqual([]);
    },
  );
});

describe('who is next', () => {
  it('nobody who does not attack the player: without attackers nothing goes out', () => {
    fight(A);
    dies(A);
    pass(10_000);
    expect(sent).toEqual([]);
  });

  it('two die at once, one after the other, and the chain goes on', () => {
    attackers = [A, B, C];
    fight(A);
    dies(A, B);
    expect(sent).toEqual(['target 23', 'attack 23']);
    dies(C);
    expect(sent).toHaveLength(2);

    sent = [];
    attackers = [31, 32, 33];
    fight(31);
    dies(31);
    dies(32);
    expect(sent).toEqual(['target 32', 'attack 32', 'target 33', 'attack 33']);
  });

  it('the death of somebody else changes nothing', () => {
    attackers = [A, B];
    fight(A);
    dies(B, C);
    expect(sent).toEqual([]);
  });
});

describe('an attacker who comes later', () => {
  beforeEach(() => {
    fight(A);
    dies(A);
  });

  it('is attacked while it is the same fight', () => {
    pass(1200);
    attackers = [B];
    pass(100);
    expect(sent).toEqual(['target 22', 'attack 22']);
  });

  it('is only selected once the fight was over, even when his blow begins a new one', () => {
    pass(1500);
    fighting = false;
    pass(500);
    fighting = true;
    attackers = [B];
    pass(100);
    expect(sent).toEqual(['target 22']);
    // The key makes it a fight again.
    fight(B);
    attackers = [C];
    dies(B);
    expect(sent).toEqual(['target 22', 'target 23', 'attack 23']);
  });

  it('also when the body is gone by then', () => {
    pass(4000);
    bodies.delete(A);
    target = null;
    pass(100);
    attackers = [B];
    pass(100);
    expect(sent[0]).toBe('target 22');
  });

  it('not after Esc, another target, a few seconds or the switch', () => {
    const quiet = (change: () => void) => {
      fight(A);
      attackers = [];
      dies(A);
      pass(100);
      change();
      pass(100);
      attackers = [B];
      pass(6000);
      expect(sent).toEqual([]);
      on = true;
    };
    quiet(() => (target = null));
    quiet(() => (target = C));
    quiet(() => pass(COMING_MS));
    quiet(() => (on = false));
    quiet(() => next.reset());
  });

  it('the keys: in the fight he is selected, after it they are another plan', () => {
    steer(true);
    pass(300);
    attackers = [B];
    pass(100);
    expect(sent).toEqual(['target 22']);

    sent = [];
    steer(false);
    fight(A);
    attackers = [];
    dies(A);
    fighting = false;
    pass(1000);
    steer(true);
    steer(false);
    attackers = [B];
    pass(1000);
    expect(sent).toEqual([]);
  });

  it('the word of the server that it is a fight may come after the kill', () => {
    sent = [];
    fighting = false;
    fight(C);
    dies(C);
    pass(200);
    fighting = true;
    attackers = [B];
    pass(500);
    expect(sent).toEqual(['target 22', 'attack 22']);
  });
});

it('the character has died: nothing, although the state still calls it alive for a moment', () => {
  attackers = [A, B];
  fight(A);
  next.died();
  dies(A);
  pass(6000);
  expect(sent).toEqual([]);
  // Back in the world, a new fight.
  attackers = [B, C];
  fight(B);
  dies(B);
  expect(sent).toEqual(['target 23', 'attack 23']);
});

it('somebody who was only looked at dies outside a fight: nothing is waited for', () => {
  fighting = false;
  target = A;
  dies(A);
  attackers = [B];
  pass(6000);
  expect(sent).toEqual([]);
});

describe('a drop picked up in the fight', () => {
  beforeEach(() => {
    attackers = [A, B];
    fight(A);
    next.autoAttack({ target: A });
    pass(2000);
    next.intent('approach');
  });

  it('at hand: the attack went on, so does the next one', () => {
    pass(1100);
    dies(A);
    expect(sent).toEqual(['target 22', 'attack 22']);
  });

  it('farther away: the character walks there', () => {
    pass(300);
    next.autoAttack({ target: null, reason: 'command' });
    pass(2000);
    dies(A);
    expect(sent).toEqual([]);
  });

  it('nobody knows yet: a moment later he does, and walks after all or not', () => {
    pass(300);
    dies(A);
    pass(200);
    expect(sent).toEqual([]);
    pass(1000);
    expect(sent).toEqual(['target 22', 'attack 22']);

    // The `path` to the drop came meanwhile.
    next.intent('approach');
    attackers = [B, C];
    dies(B);
    next.path();
    pass(6000);
    expect(sent).toHaveLength(2);
  });
});

describe('the key for the loot right after a kill', () => {
  beforeEach(() => {
    attackers = [A, B];
    fight(A);
    next.autoAttack({ target: A });
    dies(A);
    next.autoAttack({ target: null, reason: 'target_died' });
    expect(sent).toEqual(['target 22', 'attack 22']);
    next.intent('approach');
    next.autoAttack({ target: B });
    attackers = [B, C];
  });

  it('at hand: the fight with the next one goes on, and to the one after him', () => {
    pass(2000);
    dies(B);
    expect(sent.slice(2)).toEqual(['target 23', 'attack 23']);
  });

  it('farther away: the character walks there, and that is that', () => {
    next.autoAttack({ target: null, reason: 'command' });
    pass(2000);
    dies(B);
    pass(6000);
    expect(sent).toHaveLength(2);
  });

  it('before anybody comes: whoever does while it is the same fight is next', () => {
    sent = [];
    attackers = [];
    dies(B);
    pass(100);
    next.intent('approach');
    attackers = [C];
    pass(500);
    expect(sent).toEqual([]);
    pass(700);
    expect(sent).toEqual(['target 23', 'attack 23']);
  });
});

describe('an attacker who is still far away', () => {
  beforeEach(() => {
    attackers = [A, B];
    reach.set(B, 'far');
    fight(A);
    dies(A);
    expect(sent).toEqual(['target 22']);
    pass(1000);
    expect(sent).toHaveLength(1);
  });

  it('is attacked when he is here: the character does not run to him', () => {
    reach.delete(B);
    pass(20);
    expect(sent).toEqual(['target 22', 'attack 22']);
  });

  it('gives up, or attacks somebody else: nobody runs after him', () => {
    reach.set(B, null);
    pass(1500);
    fighting = false;
    pass(100);
    reach.delete(B);
    fighting = true;
    pass(6000);
    expect(sent).toHaveLength(1);
  });

  it('takes so long that the fight is over: he is only selected', () => {
    fighting = false;
    pass(20);
    fighting = true;
    reach.delete(B);
    pass(6000);
    expect(sent).toHaveLength(1);
  });

  it('a pickup at hand meanwhile changes nothing, a walk to it does', () => {
    next.intent('approach');
    reach.delete(B);
    pass(500);
    expect(sent).toHaveLength(1);
    pass(600);
    expect(sent).toEqual(['target 22', 'attack 22']);

    attackers = [B, C];
    reach.set(C, 'far');
    dies(B);
    next.intent('approach');
    next.path();
    reach.delete(C);
    pass(6000);
    expect(sent.slice(2)).toEqual(['target 23']);
  });
});

describe('a cast for a friend', () => {
  beforeEach(() => {
    attackers = [B];
    fight(A);
    helping = true;
    dies(A);
    expect(sent).toEqual(['target 22']);
    pass(500);
    expect(sent).toHaveLength(1);
  });

  it('is finished first', () => {
    helping = false;
    pass(20);
    expect(sent).toEqual(['target 22', 'attack 22']);
    pass(3000);
    expect(sent).toHaveLength(2);
  });

  it('the next one attacks somebody else by then', () => {
    reach.set(B, null);
    helping = false;
    pass(3000);
    expect(sent).toHaveLength(1);
  });

  it('the next one dies meanwhile', () => {
    attackers = [B, C];
    dies(B);
    helping = false;
    pass(20);
    expect(sent).toEqual(['target 22', 'target 23', 'attack 23']);
  });

  it.each<[string, () => void]>([
    ['a walk', () => next.intent('walk')],
    ['the keys', () => steer(true)],
    ['Esc', () => (target = null)],
    ['another target', () => (target = C)],
    ['death', () => next.died()],
  ])('not after %s', (_name, change) => {
    change();
    pass(100);
    helping = false;
    pass(3000);
    expect(sent).toHaveLength(1);
  });
});
