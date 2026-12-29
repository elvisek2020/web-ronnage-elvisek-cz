import type { AutoAttackMessage, CombatEventMessage } from '@ronnage/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorldContext } from '../../host/context';
import type { ClientFeaturePart } from '../../host/parts';
import type { PlayerSnapshot } from '../../net';
import { AIM, FIRST_STEPS, type Aim } from '../../host/tokens';
import { setRenderCatalogForTests, type RenderCatalog } from '../../render/assets/catalog';
import type { TabCandidate } from '../../util/tab-target';
import { combatFeature } from './feature';

const WOLF = 21;
const MOLE = 22;
const TEXT = 'error.target_unreachable';

let mobs: Map<number, { dead: boolean; templateId?: string }>;
let notice: ReturnType<typeof vi.fn>;
let part: ClientFeaturePart;
let now: number;
/** For the next attacker. */
let around: TabCandidate[];
let target: number | null;
let sent: string[];
let attacked: ReturnType<typeof vi.fn>;
let sounds: ReturnType<typeof vi.fn>;
const controls = { nextAttacker: true };
const SELF = 7;
const me = { id: SELF, dead: false, fighting: true, pose: () => ({ x: 0, z: 0, heading: 0 }) };
const aim: Aim = {
  target: () => target,
  steering: () => false,
  helping: () => false,
  select(id) {
    target = id;
    sent.push(`target ${id}`);
  },
  attack: (id) => void sent.push(`attack ${id}`),
};

beforeEach(() => {
  mobs = new Map([WOLF, MOLE].map((id) => [id, { dead: false }]));
  notice = vi.fn();
  now = 1000;
  around = [];
  target = null;
  sent = [];
  attacked = vi.fn();
  sounds = vi.fn();
  controls.nextAttacker = true;
  me.dead = false;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  part = combatFeature.create({
    notice,
    me,
    provide: () => undefined,
    use: (token: unknown) =>
      token === AIM ? aim : token === FIRST_STEPS ? { attacked } : undefined,
    audio: { combatEvents: sounds },
    around: { player: () => null, mob: (id: number) => mobs.get(id) ?? null },
    settings: { get: () => ({ controls }) },
    hud: {
      element: { closest: () => null, querySelectorAll: () => [] },
      combat: { setSkillContext: () => undefined },
    },
    world: {
      mobSnapshot(id: number) {
        const seen = around.find((mob) => mob.id === id);
        return seen ? { ...seen, targetId: seen.attacksMe ? SELF : 0 } : (mobs.get(id) ?? null);
      },
      tabView: () => ({
        candidates: around,
        view: { self: { x: 0, z: 0 }, forward: { x: 0, z: 1 } },
      }),
    },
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

it('R2.2: whoever runs off beaten gives no cry of death, a creature does', () => {
  const people = { 'mob.raider': { defeat: 'flee' } };
  const visuals = { characters: { people: {} } };
  setRenderCatalogForTests({ people, visuals } as unknown as RenderCatalog);
  mobs = new Map([
    [WOLF, { dead: false, templateId: 'mob.wolf' }],
    [MOLE, { dead: false, templateId: 'mob.raider' }],
  ]);
  const blow = { src: SELF, dmg: 9, crit: false, miss: false, killed: true };
  const events: CombatEventMessage[] = [WOLF, MOLE].map((dst) => ({ ...blow, dst }));
  part.hears!.combat_events!({ tick: 1, events });
  setRenderCatalogForTests(undefined);
  const [message] = sounds.mock.calls[0] as [{ events: CombatEventMessage[] }];
  expect(message.events.map(({ killed }) => killed)).toEqual([true, false]);
});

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

it('tells the guide of an attack the player ordered, never of one the server took up again (R2.1)', () => {
  // A walk out of a mark ends it, the server goes on by itself.
  say({ target: WOLF });
  expect(attacked).not.toHaveBeenCalled();
  for (const kind of ['attack', 'skill', 'skill_walk'] as const) {
    attacked.mockClear();
    part.otherIntent?.(kind);
    say({ target: WOLF });
    // Its own blows go on after a cast for himself.
    say({ target: null });
    say({ target: WOLF });
    expect(attacked).toHaveBeenCalledTimes(2);
    part.otherIntent?.('steer');
    say({ target: null });
    say({ target: WOLF });
    expect(attacked).toHaveBeenCalledTimes(2);
  }
});

it('sounds: a blow yes, healing no', () => {
  const blow = { src: WOLF, dst: SELF, dmg: 4, crit: false, miss: false, killed: false };
  const heal = { ...blow, src: SELF, heal: true };
  part.hears?.combat_events?.({ tick: 1, events: [heal] });
  expect(sounds).not.toHaveBeenCalled();
  part.hears?.combat_events?.({ tick: 2, events: [blow, heal] });
  expect(sounds).toHaveBeenCalledExactlyOnceWith(
    { tick: 2, events: [blow] },
    SELF,
    expect.any(Function),
  );
  const whoIs = sounds.mock.calls[0]![2] as (id: number) => unknown;
  expect(whoIs(WOLF)).toBe(mobs.get(WOLF));
});

describe('the next attacker', () => {
  const creature = (id: number, over: Partial<TabCandidate> = {}): TabCandidate => ({
    id,
    x: 0,
    z: 5,
    dead: false,
    attacksMe: true,
    visible: true,
    ...over,
  });
  const falls = (...ids: number[]) =>
    part.hears?.combat_events?.({
      tick: 1,
      events: ids.map((dst): CombatEventMessage => ({
        src: 0,
        dst,
        dmg: 9,
        crit: false,
        miss: false,
        killed: true,
      })),
    });
  const fightsWolf = () => {
    target = WOLF;
    part.otherIntent?.('attack');
    say({ target: WOLF });
  };

  it('is the one Tab would take among those who attack the character', () => {
    around = [
      creature(WOLF),
      creature(MOLE, { attacksMe: false, z: 1 }),
      creature(31, { visible: false, z: 2 }),
      creature(32, { z: 9 }),
      creature(33, { z: 4 }),
      creature(34, { dead: true, z: 1 }),
      creature(35, { z: 60 }),
    ];
    fightsWolf();
    falls(WOLF);
    expect(sent).toEqual(['target 33', 'attack 33']);
  });

  it('is waited for while he is farther than a step beyond the reach of the character', () => {
    const range = (attackRange: number) =>
      (part.messages?.stats?.handle as (message: { attackRange: number }) => void)({ attackRange });
    around = [creature(31, { z: 12 })];
    range(1.8);
    fightsWolf();
    falls(WOLF);
    pass(200);
    expect(sent).toEqual(['target 31']);
    // He turned to somebody else on the way and comes back.
    around = [creature(31, { z: 5, attacksMe: false })];
    pass(200);
    expect(sent).toEqual(['target 31']);
    around = [creature(31, { z: 5 })];
    pass(200);
    expect(sent).toEqual(['target 31', 'attack 31']);

    // A mage reaches him from here.
    sent = [];
    range(10);
    around = [creature(32, { z: 12 })];
    part.otherIntent?.('attack');
    mobs.set(31, { dead: true });
    falls(31);
    expect(sent).toEqual(['target 32', 'attack 32']);
  });

  it('is one out of the picture when nobody else attacks', () => {
    around = [creature(MOLE, { attacksMe: false }), creature(31, { visible: false, z: 3 })];
    fightsWolf();
    falls(WOLF);
    expect(sent).toEqual(['target 31', 'attack 31']);
  });

  it('is nobody without the switch, for a dead character, in another room and after `self`', () => {
    const quiet = (change: () => void, back = () => {}) => {
      around = [creature(MOLE)];
      fightsWolf();
      change();
      falls(WOLF);
      pass(6000);
      back();
      around = [];
    };
    quiet(
      () => (controls.nextAttacker = false),
      () => (controls.nextAttacker = true),
    );
    quiet(
      () => (me.dead = true),
      () => (me.dead = false),
    );
    expect(sent).toEqual([]);
    for (const end of [
      () => part.died?.(),
      () => part.roomChanged?.(true),
      () => part.selfReady?.(),
    ]) {
      fightsWolf();
      falls(WOLF);
      pass(200);
      end();
      around = [creature(MOLE)];
      pass(6000);
      around = [];
    }
    expect(sent).toEqual([]);
  });
});

it('a fight that began with a skill goes on, near enough, and nobody runs for it', () => {
  const at = (z: number) => {
    around = [{ id: WOLF, dead: false, x: 0, z, attacksMe: true } as unknown as TabCandidate];
  };
  const casts = (casting: string) => part.selfChanged?.({ casting } as PlayerSnapshot);
  const blow = { dmg: 5, crit: false, miss: false, killed: false, skill: 'skill.x' };
  const struck = [{ src: SELF, dst: WOLF, ...blow }];
  at(9);
  target = WOLF;
  part.otherIntent?.('skill');
  casts('skill.x');
  part.hears?.combat_events?.({ tick: 1, events: struck });
  pass(1000);
  casts('');
  pass(100);
  // Nine metres are too far for whoever has not even heard of his reach (`stats`).
  expect(sent).toEqual([]);
  at(3);
  casts('skill.x');
  pass(100);
  expect(sent).toEqual([]);
  casts('');
  pass(100);
  expect(sent).toEqual([`attack ${WOLF}`]);
});
