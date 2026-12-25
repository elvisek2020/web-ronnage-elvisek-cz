import { describe, expect, it } from 'vitest';
import { endsWalk, INTENT_RULES, OwnIntents, type IntentKind } from './intents';

function setup() {
  const log: string[] = [];
  const state = { alive: true, world: true, steering: false };
  const intents: OwnIntents = new OwnIntents({
    alive: () => state.alive,
    releaseKeys() {
      if (state.steering) intents.take((seq) => log.push(`send steer null ${seq}`) > 0);
      state.steering = false;
      log.push('keys released');
    },
    restKeys: () => log.push('keys rest'),
    endAttack: () => log.push('attack over'),
    route: () =>
      state.world
        ? {
            intend: (seq) => log.push(`route ${seq}`),
            other: () => log.push('route other'),
            cancel: () => log.push('route cancel'),
          }
        : null,
    told: (kind) => log.push(`told ${kind}`),
    expectPath: (seq) => log.push(`path ${seq}`),
  });
  const take = () => log.splice(0);
  const send = (seq: number) => log.push(`send ${seq}`) > 0;
  return { intents, state, take, send };
}

describe('own intents (M4.20)', () => {
  /** Read out of the places of `app.ts` before the rebuild. */
  const OLD: Readonly<Record<IntentKind, readonly string[]>> = {
    walk: ['keys released', 'send 1', 'attack over', 'route 1', 'told walk'],
    stop: ['keys released', 'send 1', 'attack over', 'route cancel', 'told stop'],
    steer: ['send 1', 'attack over', 'route cancel', 'told steer'],
    attack: ['send 1', 'route other', 'told attack', 'path 1'],
    skill: ['send 1', 'told skill'],
    skill_walk: ['attack over', 'route other', 'told skill_walk', 'keys rest', 'path 7'],
    approach: ['keys released', 'send 1', 'route other', 'told approach', 'path 1'],
    travel: ['keys released', 'send 1', 'attack over', 'route other', 'told travel'],
    sit_down: ['keys released', 'send 0', 'attack over', 'told sit_down'],
    stand_up: ['send 0', 'told stand_up'],
    cast: ['route cancel', 'told cast'],
    staff_jump: ['attack over', 'route other', 'told staff_jump'],
  };

  it.each(Object.keys(OLD) as IntentKind[])('%s ends what it ended before', (kind) => {
    const { intents, take, send } = setup();
    if (kind === 'skill_walk') intents.began(kind, 7);
    else if (kind === 'cast' || kind === 'staff_jump') intents.began(kind);
    else expect(intents.start(kind, send)).toBe(INTENT_RULES[kind].number === 'none' ? 0 : 1);
    expect(take()).toEqual(OLD[kind]);
  });

  it('nothing ends and no number is used when the message did not go out', () => {
    const { intents, take } = setup();
    for (const kind of Object.keys(OLD) as IntentKind[]) {
      expect(intents.start(kind, () => false)).toBeNull();
    }
    expect(take().filter((line) => line !== 'keys released')).toEqual([]);
    expect(intents.latest).toBe(0);
  });

  it('a dead character starts nothing, but the keys can be let go of', () => {
    const { intents, state, take, send } = setup();
    state.alive = false;
    for (const kind of Object.keys(OLD) as IntentKind[]) {
      if (kind !== 'steer') expect(intents.start(kind, send)).toBeNull();
    }
    expect(intents.approach.next()).toBeNull();
    expect(take()).toEqual([]);
    expect(intents.start('steer', send)).toBe(1);
  });

  it('held keys go first and take a number of their own, which tells nobody', () => {
    const { intents, state, take, send } = setup();
    state.steering = true;
    expect(intents.start('walk', send)).toBe(2);
    expect(take().slice(0, 3)).toEqual(['send steer null 1', 'keys released', 'send 2']);
  });

  it('in two steps: the number counts with the commit', () => {
    const { intents, take } = setup();
    expect(intents.approach.next()).toBe(1);
    expect(intents.approach.next()).toBe(1);
    expect(intents.latest).toBe(0);
    take();
    intents.approach.commit(1);
    expect(intents.latest).toBe(1);
    expect(take()).toEqual(['route other', 'told approach', 'path 1']);
  });

  it('a skill leaves the walk before it in charge until the server says that it walks', () => {
    const { intents, send } = setup();
    intents.start('walk', send);
    intents.start('skill', send);
    expect([intents.decides(1), intents.decides(2)]).toEqual([true, false]);
    intents.began('skill_walk', 2);
    expect([intents.decides(1), intents.decides(2)]).toEqual([false, true]);
    expect([intents.isOld(1), intents.isOld(2)]).toEqual([true, false]);
  });

  it('goes on without a world', () => {
    const { intents, state, send } = setup();
    state.world = false;
    expect(intents.start('stop', send)).toBe(1);
  });

  it('only a skill in reach lets the character go on to a person or a thing', () => {
    const kinds = Object.keys(OLD) as IntentKind[];
    expect(kinds.filter((kind) => !endsWalk(kind))).toEqual(['skill']);
  });
});
