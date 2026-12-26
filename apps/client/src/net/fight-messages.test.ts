import { expect, it } from 'vitest';
import { toCombatEvents } from './combat-messages';
import { toBlinked, toGroundMark, toGroundMarkEnd, toShieldState } from './fight-messages';
import { toEffects } from './skill-messages';

const MARK = {
  id: 5,
  source: 30,
  skillId: 'skill.stone_ring',
  side: 'mob',
  shape: { kind: 'ring', inner: 5, r: 12 },
  x: 100,
  z: 50.5,
  heading: -1.2,
  remainingMs: 1800,
  totalMs: 2200,
};

it('ground_mark: every shape, a trap, a patch', () => {
  expect(toGroundMark(MARK)).toEqual(MARK);
  for (const shape of [
    { kind: 'circle', r: 3 },
    { kind: 'cone', r: 6, deg: 90 },
    { kind: 'line', len: 14, w: 3 },
  ])
    expect(toGroundMark({ ...MARK, shape: { ...shape, more: 1 } })?.shape).toEqual(shape);
  expect(toGroundMark({ ...MARK, armedInMs: 0 })?.armedInMs).toBe(0);
  expect(toGroundMark({ ...MARK, hazard: 'ember' })?.hazard).toBe('ember');
  expect(toGroundMark({ ...MARK, hazard: '<b>' })).toEqual(MARK);
  // Never longer left than it lasts.
  expect(toGroundMark({ ...MARK, totalMs: 100 })?.totalMs).toBe(1800);
});

it.each([
  null,
  { ...MARK, id: -1 },
  { ...MARK, skillId: 'x' },
  { ...MARK, side: 'both' },
  { ...MARK, x: Number.NaN },
  { ...MARK, heading: '0' },
  { ...MARK, remainingMs: -1 },
  { ...MARK, remainingMs: 1e12 },
  { ...MARK, shape: { kind: 'star', r: 3 } },
  { ...MARK, shape: { kind: 'circle', r: 0 } },
  { ...MARK, shape: { kind: 'circle', r: 1e6 } },
  { ...MARK, shape: { kind: 'cone', r: 3, deg: 270 } },
  { ...MARK, shape: { kind: 'ring', inner: 12, r: 5 } },
])('drops a broken mark %#', (value) => {
  expect(toGroundMark(value)).toBeNull();
});

it('ground_mark_end and shield_state: what is broken only ends', () => {
  expect(toGroundMarkEnd({ id: 5, result: 'landed' })).toEqual({ id: 5, result: 'landed' });
  expect(toGroundMarkEnd({ id: 5, result: 'burst' })).toEqual({ id: 5, result: 'over' });
  expect(toGroundMarkEnd({ result: 'landed' })).toBeNull();
  expect(toShieldState({ shield: 40, remainingMs: 8000 })).toEqual({
    shield: 40,
    remainingMs: 8000,
  });
  for (const value of [
    { shield: 0, remainingMs: 5 },
    { shield: 40 },
    { shield: '4', remainingMs: 5 },
  ])
    expect(toShieldState(value)).toEqual({ shield: 0, remainingMs: 0 });
  expect(toShieldState(null)).toBeNull();
});

it('R2.2: a mark that strikes again, and somebody who is suddenly elsewhere', () => {
  const pulses = { left: 3, everyMs: 1500, nextInMs: 1400 };
  expect(toGroundMark({ ...MARK, pulses })?.pulses).toEqual(pulses);
  for (const bad of [{ ...pulses, left: 0 }, { ...pulses, everyMs: 0 }, { left: 3 }, 3])
    expect(toGroundMark({ ...MARK, pulses: bad })).toEqual(MARK);
  const blinked = {
    entity: 7,
    skillId: 'skill.rune_step',
    from: { x: 1, z: 2 },
    to: { x: 1, z: 9.5 },
  };
  expect(toBlinked(blinked)).toEqual(blinked);
  for (const bad of [null, { ...blinked, entity: -1 }, { ...blinked, to: { x: 1 } }])
    expect(toBlinked(bad)).toBeNull();
});

it('new words of old messages: absorbed, mark, stagger', () => {
  const blow = { src: 30, dst: 7, dmg: 0, crit: false, miss: false, killed: false };
  const events = [
    { ...blow, absorbed: 30, mark: true },
    { ...blow, absorbed: -3, mark: 'yes' },
  ];
  expect(toCombatEvents({ tick: 1, events })?.events).toEqual([
    { ...blow, absorbed: 30, mark: true },
    blow,
  ]);
  const effect = { skillId: 'skill.shield_knock', kind: 'debuff', remainingMs: 1, totalMs: 2 };
  const list = [{ ...effect, stagger: true }, effect];
  expect(toEffects({ entity: 30, list })?.list).toEqual(list);
});
