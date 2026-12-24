/** `CharacterSummary.lastPlayedAt`: the lobby opens with the character played last, on every device. */
import { CharacterListResponseSchema } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { CharacterDeletionGate } from '../src/characters/presence-gate';
import { type CharacterService, createCharacterService } from '../src/characters/service';
import type { CharacterRecord } from '../src/characters/types';
import { createMemoryCharacterRepository } from '../src/persistence/memory';
import { httpTestContent } from './support-http';

const ACCOUNT = '00000000-0000-4000-8000-0000000000a1';

const save = (record: CharacterRecord, expectedVersion: number, leftWorld: boolean) => ({
  characterId: record.id,
  expectedVersion,
  zoneId: record.zoneId,
  x: 1,
  z: 2,
  heading: 0,
  hp: 10,
  mp: 5,
  leftWorld,
});

/** Two characters of one account, never played. */
async function twoCharacters(
  repo: ReturnType<typeof createMemoryCharacterRepository>,
): Promise<[CharacterRecord, CharacterRecord]> {
  const records: CharacterRecord[] = [];
  for (const name of ['Lada', 'Bora']) {
    const created = await repo.create(
      {
        accountId: ACCOUNT,
        name,
        nameKey: name.toLowerCase(),
        classId: 'class.warden',
        zoneId: 'zone.test',
        x: 0,
        z: 0,
        hp: 10,
        mp: 5,
      },
      3,
    );
    if (!created.ok) throw new Error('create failed');
    records.push(created.character);
  }
  const [first, second] = records;
  if (!first || !second) throw new Error('two characters expected');
  return [first, second];
}

/** As the client reads it. */
const playedOf = async (service: CharacterService) =>
  CharacterListResponseSchema.parse(await service.list(ACCOUNT)).characters.map(
    ({ lastPlayedAt }) => lastPlayedAt,
  );

describe('last played character', () => {
  it('is absent until the zone saves it, then follows every save', async () => {
    let now = Date.parse('2026-12-24T08:00:00.000Z');
    const repo = createMemoryCharacterRepository({ now: () => now });
    const service = createCharacterService({ characters: repo, content: httpTestContent() });
    const [first, second] = await twoCharacters(repo);
    expect(await playedOf(service)).toEqual([undefined, undefined]);

    now += 60_000;
    await repo.saveState(save(second, 1, false));
    expect(await playedOf(service)).toEqual([undefined, '2026-12-24T08:01:00.000Z']);
    now += 60_000;
    await repo.saveState(save(first, 1, true));
    // A refused save is no play.
    now += 60_000;
    await repo.saveState(save(second, 1, true));
    expect(await playedOf(service)).toEqual([
      '2026-12-24T08:02:00.000Z',
      '2026-12-24T08:01:00.000Z',
    ]);
  });

  it('counts a character in the zone from the moment it came in, before its first save', async () => {
    let now = Date.parse('2026-12-24T08:00:00.000Z');
    const repo = createMemoryCharacterRepository({ now: () => now });
    const gate = new CharacterDeletionGate();
    const entered = new Map<string, number>();
    gate.attach(() => ({
      isCharacterPresent: (id) => entered.has(id),
      enteredAtMs: (id) => entered.get(id) ?? null,
    }));
    const service = createCharacterService({
      characters: repo,
      content: httpTestContent(),
      gate,
    });
    const [first, second] = await twoCharacters(repo);

    // The first one left in combat and still stands there, saved when its player left.
    entered.set(first.id, now);
    now += 60_000;
    await repo.saveState(save(first, 1, true));
    // The second one came in and the page was reloaded before anything saved it.
    entered.set(second.id, now + 5_000);
    expect(await playedOf(service)).toEqual([
      '2026-12-24T08:01:00.000Z',
      '2026-12-24T08:01:05.000Z',
    ]);

    // A later save wins over the time it came in.
    now += 60_000;
    await repo.saveState(save(second, 1, false));
    expect((await playedOf(service))[1]).toBe('2026-12-24T08:02:00.000Z');
  });
});
