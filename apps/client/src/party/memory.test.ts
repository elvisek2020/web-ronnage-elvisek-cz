import { expect, it, vi } from 'vitest';
import { PartyMemory } from './memory';

const storage = () => {
  const all = new Map<string, string>();
  return {
    all,
    getItem: (key: string) => all.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => void all.set(key, value)),
  };
};
const HALF_HOUR = 1_800_000;

it('remembers the friends of a character for half an hour, also on another page', () => {
  const store = storage();
  new PartyMemory(store, 'c1', HALF_HOUR).keep(['Miki', 'Anežka'], 1000);
  expect([...store.all.keys()]).toEqual(['ronnage.party.v1.c1']);
  const later = new PartyMemory(store, 'c1', HALF_HOUR);
  expect(later.recall(1000 + HALF_HOUR)).toEqual(['Miki', 'Anežka']);
  expect(later.recall(1001 + HALF_HOUR)).toBeNull();
  expect(new PartyMemory(store, 'c2', HALF_HOUR).recall(1000)).toBeNull();
});

it('writes a change at once, the time once a minute, and nothing without friends', () => {
  const store = storage();
  const memory = new PartyMemory(store, 'c1', HALF_HOUR);
  memory.keep([], 0);
  memory.keep(['Miki'], 0);
  memory.keep(['Miki'], 59_999);
  expect(store.setItem).toHaveBeenCalledTimes(1);
  memory.keep(['Miki'], 60_000);
  memory.keep(['Miki', 'Anežka'], 60_001);
  expect(store.setItem).toHaveBeenCalledTimes(3);
});

it('forgets who was left on purpose; a broken record or storage is nobody', () => {
  const store = storage();
  const memory = new PartyMemory(store, 'c1', HALF_HOUR);
  memory.keep(['Miki'], 0);
  memory.forget();
  expect(memory.recall(1)).toBeNull();
  store.all.set('ronnage.party.v1.c1', '{');
  expect(memory.recall(1)).toBeNull();
  expect(new PartyMemory(null, 'c1', HALF_HOUR).recall(1)).toBeNull();
});
