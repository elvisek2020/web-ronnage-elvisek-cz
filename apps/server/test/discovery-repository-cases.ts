/**
 * M6.2 (ADR 0040): behaviour shared by every DiscoveryRepository (in-memory and Drizzle), run by
 * discovery-repository.test.ts and discovery-repository.db.test.ts.
 */
import { expect, it } from 'vitest';
import type { DiscoveryRepository } from '../src/characters/discoveries';

export function discoveryRepositoryCases(
  make: () => { repo: DiscoveryRepository; newCharacter: () => Promise<string> },
): void {
  it('loads nothing for a new character and round-trips rows sorted by kind then id', async () => {
    const { repo, newCharacter } = make();
    const id = await newCharacter();
    expect(await repo.load(id, 'zone.greenhollow')).toEqual([]);
    await repo.add(id, 'zone.greenhollow', [
      { kind: 'waystone', refId: 'sedlo' },
      { kind: 'landmark', refId: 'stone_table' },
      { kind: 'waystone', refId: 'navrsi' },
    ]);
    expect(await repo.load(id, 'zone.greenhollow')).toEqual([
      { kind: 'landmark', refId: 'stone_table' },
      { kind: 'waystone', refId: 'navrsi' },
      { kind: 'waystone', refId: 'sedlo' },
    ]);
  });

  it('ignores duplicates and retries (insert-only, ON CONFLICT DO NOTHING)', async () => {
    const { repo, newCharacter } = make();
    const id = await newCharacter();
    await repo.add(id, 'zone.greenhollow', [{ kind: 'waystone', refId: 'rakosna' }]);
    await repo.add(id, 'zone.greenhollow', [
      { kind: 'waystone', refId: 'rakosna' },
      { kind: 'waystone', refId: 'rakosna' },
      { kind: 'landmark', refId: 'rakosna' },
    ]);
    await repo.add(id, 'zone.greenhollow', []);
    expect(await repo.load(id, 'zone.greenhollow')).toEqual([
      { kind: 'landmark', refId: 'rakosna' },
      { kind: 'waystone', refId: 'rakosna' },
    ]);
  });

  it('keeps zones and characters apart', async () => {
    const { repo, newCharacter } = make();
    const a = await newCharacter();
    const b = await newCharacter();
    await repo.add(a, 'zone.greenhollow', [{ kind: 'waystone', refId: 'hlaska' }]);
    await repo.add(a, 'zone.elsewhere', [{ kind: 'waystone', refId: 'paseky' }]);
    expect(await repo.load(a, 'zone.greenhollow')).toEqual([{ kind: 'waystone', refId: 'hlaska' }]);
    expect(await repo.load(a, 'zone.elsewhere')).toEqual([{ kind: 'waystone', refId: 'paseky' }]);
    expect(await repo.load(b, 'zone.greenhollow')).toEqual([]);
  });

  it('P1: keeps the time of a find, and only of a find', async () => {
    const { repo, newCharacter } = make();
    const id = await newCharacter();
    const foundAtMs = Date.UTC(2026, 11, 26, 14, 30);
    await repo.add(id, 'zone.greenhollow', [
      { kind: 'find', refId: 'tin_gull', foundAtMs },
      { kind: 'waystone', refId: 'rakosna' },
    ]);
    // Found again: the first time stays.
    await repo.add(id, 'zone.greenhollow', [{ kind: 'find', refId: 'tin_gull', foundAtMs: 0 }]);
    expect(await repo.load(id, 'zone.greenhollow')).toEqual([
      { kind: 'find', refId: 'tin_gull', foundAtMs },
      { kind: 'waystone', refId: 'rakosna' },
    ]);
  });
}
