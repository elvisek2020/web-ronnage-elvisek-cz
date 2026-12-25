import type { AutoAttackMessage } from '@ronnage/protocol';
import { beforeEach, expect, it, vi } from 'vitest';
import type { WorldContext } from '../../host/context';
import type { ClientFeaturePart } from '../../host/parts';
import { combatFeature } from './feature';

const WOLF = 21;
const MOLE = 22;
const TEXT = 'error.target_unreachable';

let mobs: Map<number, { dead: boolean }>;
let notice: ReturnType<typeof vi.fn>;
let part: ClientFeaturePart;
let now: number;

beforeEach(() => {
  mobs = new Map([WOLF, MOLE].map((id) => [id, { dead: false }]));
  notice = vi.fn();
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  part = combatFeature.create({
    notice,
    world: { mobSnapshot: (id: number) => mobs.get(id) ?? null },
  } as unknown as WorldContext);
  return () => vi.restoreAllMocks();
});

const say = (message: AutoAttackMessage) =>
  (part.messages?.auto_attack?.handle as (message: AutoAttackMessage) => void)(message);
const pass = (ms: number) => {
  now += ms;
  part.frame?.(now);
};
/** `attack` on something the server finds no way to: it starts and ends in one tick. */
const attack = (id: number) => {
  part.otherIntent?.('attack');
  say({ target: id });
  say({ target: null, reason: 'target_lost' });
};

it('says why an attack ended by itself, at most once in a few seconds', () => {
  attack(WOLF);
  pass(500);
  expect(notice.mock.calls).toEqual([[TEXT]]);
  for (let i = 0; i < 4; i++) {
    attack(WOLF);
    pass(500);
  }
  expect(notice).toHaveBeenCalledTimes(1);
  pass(5000);
  attack(MOLE);
  pass(500);
  expect(notice).toHaveBeenCalledTimes(2);
});

it('says nothing about the ordinary ends', () => {
  for (const reason of ['command', 'target_died', 'attacker_died', 'leash'] as const) {
    say({ target: WOLF });
    say({ target: null, reason });
    pass(6000);
  }
  // Told again after a reconnection.
  say({ target: WOLF });
  say({ target: null });
  pass(6000);
  // Nothing was attacked.
  say({ target: null, reason: 'target_lost' });
  pass(6000);
  expect(notice).not.toHaveBeenCalled();
});

it('says nothing when the target is dead or gone a moment later', () => {
  attack(WOLF);
  mobs.delete(WOLF);
  pass(500);
  attack(MOLE);
  mobs.set(MOLE, { dead: true });
  pass(500);
  expect(notice).not.toHaveBeenCalled();
});

it('says nothing when the player has ended it himself, attacks another one or left the room', () => {
  for (const kind of ['walk', 'steer', 'stop', 'sit_down', 'attack'] as const) {
    // On its way while the server gives up.
    say({ target: WOLF });
    part.otherIntent?.(kind);
    say({ target: null, reason: 'target_lost' });
    pass(300);
    if (kind === 'attack') say({ target: MOLE });
    pass(6000);
    // Right after it.
    attack(WOLF);
    part.otherIntent?.(kind);
    pass(6000);
  }
  attack(WOLF);
  part.roomChanged?.(false);
  pass(6000);
  expect(notice).not.toHaveBeenCalled();
  // A skill, a pickup and standing up do not end an attack.
  say({ target: WOLF });
  part.otherIntent?.('skill');
  say({ target: null, reason: 'target_lost' });
  pass(500);
  expect(notice).toHaveBeenCalledTimes(1);
});

it('says it also after a second attack on the same target, which the server does not answer', () => {
  part.otherIntent?.('attack');
  say({ target: WOLF });
  // The key once more on the way there.
  part.otherIntent?.('attack');
  pass(2000);
  say({ target: null, reason: 'target_lost' });
  pass(300);
  expect(notice).not.toHaveBeenCalled();
  pass(1000);
  expect(notice.mock.calls).toEqual([[TEXT]]);
});
