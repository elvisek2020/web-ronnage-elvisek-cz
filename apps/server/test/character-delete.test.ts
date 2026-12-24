/**
 * M4.11 character deletion without HTTP (ADR 0042, docs/milestones/M4.11.md §8.2–§8.5): the
 * process-local `CharacterDeletionGate`, the memory repository's soft delete (live-only list and
 * lookups, live-only limit, name reuse, telemetry helpers) and `CharacterService.delete`.
 */
import { describe, expect, it } from 'vitest';
import { CharacterDeletionGate } from '../src/characters/presence-gate';
import { createCharacterService } from '../src/characters/service';
import type { NewCharacterInput } from '../src/characters/types';
import { createMemoryCharacterRepository } from '../src/persistence/memory';
import { httpTestContent } from './support-http';

const ACCOUNT = '00000000-0000-4000-8000-0000000000a1';
const OTHER = '00000000-0000-4000-8000-0000000000b2';

function input(name: string, accountId = ACCOUNT): NewCharacterInput {
  return {
    accountId,
    name,
    nameKey: name.toLowerCase(),
    classId: 'class.warden',
    zoneId: 'zone.test',
    x: 0,
    z: 0,
    hp: 100,
    mp: 50,
  };
}

function presence(present: Set<string>) {
  return () => ({ isCharacterPresent: (id: string) => present.has(id), enteredAtMs: () => null });
}

describe('CharacterDeletionGate', () => {
  it('refuses a present character and marks an absent one as deleting', () => {
    const gate = new CharacterDeletionGate();
    const present = new Set(['a']);
    gate.attach(presence(present));
    expect(gate.isPresent('a')).toBe(true);
    expect(gate.tryBeginDelete('a')).toBeNull();
    expect(gate.isDeletedSince('a', 0)).toBe(false);

    const finish = gate.tryBeginDelete('b');
    expect(finish).not.toBeNull();
    expect(gate.isDeletedSince('b', 0)).toBe(true); // joins are refused while the transaction runs
    finish?.(false);
    expect(gate.isDeletedSince('b', 0)).toBe(false);
  });

  it('keeps a committed deletion as a tombstone; finish is idempotent', () => {
    const gate = new CharacterDeletionGate();
    const finish = gate.tryBeginDelete('c');
    finish?.(true);
    finish?.(false);
    expect(gate.isDeletedSince('c', 0)).toBe(true);
  });

  it('refuses only joins that read the character before the commit (a restored one may enter)', () => {
    let now = 1000;
    const gate = new CharacterDeletionGate(() => now);
    const finish = gate.tryBeginDelete('e');
    expect(gate.isDeletedSince('e', 5000)).toBe(true); // still running
    now = 2000;
    finish?.(true);
    expect(gate.isDeletedSince('e', 1500)).toBe(true);
    expect(gate.isDeletedSince('e', 2000)).toBe(true);
    expect(gate.isDeletedSince('e', 2001)).toBe(false);
  });

  it('counts overlapping attempts (a rolled back one never clears another)', () => {
    const gate = new CharacterDeletionGate();
    const first = gate.tryBeginDelete('d');
    const second = gate.tryBeginDelete('d');
    first?.(false);
    expect(gate.isDeletedSince('d', 0)).toBe(true);
    second?.(false);
    expect(gate.isDeletedSince('d', 0)).toBe(false);
  });

  it('without a source (or a null room) nobody is present', () => {
    const gate = new CharacterDeletionGate();
    expect(gate.isPresent('x')).toBe(false);
    gate.attach(() => null);
    expect(gate.isPresent('x')).toBe(false);
  });
});

describe('memory CharacterRepository soft delete', () => {
  it('hides a deleted character, frees its name and its slot, keeps the telemetry history', async () => {
    let now = 1000;
    const repo = createMemoryCharacterRepository({ now: () => now });
    const first = await repo.create(input('Lada'), 3);
    const second = await repo.create(input('Bora'), 3);
    await repo.create(input('Mira'), 3);
    expect(first.ok && first.firstOfAccount).toBe(true);
    expect(second.ok && second.firstOfAccount).toBe(false);
    if (!first.ok) throw new Error('create failed');
    expect(await repo.create(input('Ctvrta'), 3)).toEqual({ ok: false, reason: 'limit_reached' });

    now = 2000;
    const deleted = await repo.softDelete(ACCOUNT, first.character.id, () => 'ok');
    expect(deleted.ok).toBe(true);
    if (deleted.ok) expect(deleted.character.version).toBe(first.character.version + 1);
    expect(repo.deletedAt(first.character.id)).toEqual(new Date(2000));
    expect((await repo.listByAccount(ACCOUNT)).map((c) => c.name)).toEqual(['Bora', 'Mira']);
    expect(await repo.findOwned(ACCOUNT, first.character.id)).toBeNull();

    // The name is free again and a fourth (third live) character fits; never "first" again.
    const reused = await repo.create(input('Lada'), 3);
    expect(reused.ok).toBe(true);
    if (reused.ok) expect(reused.firstOfAccount).toBe(false);
    expect(await repo.firstCharacterIdOfAccount(ACCOUNT)).toBe(first.character.id);
    expect(await repo.firstCharacterIdOfAccount(OTHER)).toBeNull();
    // Two live characters still never share a name.
    expect(await repo.create(input('LADA', OTHER), 3)).toEqual({ ok: false, reason: 'name_taken' });
  });

  it('answers not_found for unknown, foreign and already deleted ids without calling decide', async () => {
    const repo = createMemoryCharacterRepository();
    const created = await repo.create(input('Vlna'), 3);
    if (!created.ok) throw new Error('create failed');
    let calls = 0;
    const decide = () => {
      calls += 1;
      return 'ok' as const;
    };
    expect(await repo.softDelete(OTHER, created.character.id, decide)).toEqual({
      ok: false,
      reason: 'not_found',
    });
    expect(await repo.softDelete(ACCOUNT, '00000000-0000-4000-8000-000000000999', decide)).toEqual({
      ok: false,
      reason: 'not_found',
    });
    expect(calls).toBe(0);
    expect((await repo.softDelete(ACCOUNT, created.character.id, decide)).ok).toBe(true);
    expect(await repo.softDelete(ACCOUNT, created.character.id, decide)).toEqual({
      ok: false,
      reason: 'not_found',
    });
    expect(calls).toBe(1);
  });

  it('keeps the row on a refusing decision', async () => {
    const repo = createMemoryCharacterRepository();
    const created = await repo.create(input('Hora'), 3);
    if (!created.ok) throw new Error('create failed');
    for (const reason of ['confirm_mismatch', 'online'] as const) {
      expect(await repo.softDelete(ACCOUNT, created.character.id, () => reason)).toEqual({
        ok: false,
        reason,
      });
    }
    expect(await repo.findOwned(ACCOUNT, created.character.id)).not.toBeNull();
    expect(repo.deletedAt(created.character.id)).toBeNull();
  });
});

describe('CharacterService.delete', () => {
  function setup() {
    const repo = createMemoryCharacterRepository();
    const gate = new CharacterDeletionGate();
    const present = new Set<string>();
    gate.attach(presence(present));
    const service = createCharacterService({
      characters: repo,
      content: httpTestContent(),
      gate,
    });
    return { repo, gate, present, service };
  }

  it('deletes with the exact name and tombstones the id in the gate', async () => {
    const { repo, gate, service } = setup();
    const created = await repo.create(input('Růžena'), 3);
    if (!created.ok) throw new Error('create failed');
    const id = created.character.id;
    expect(await service.delete(ACCOUNT, id, '  Růžena ')).toEqual({ ok: true });
    expect(gate.isDeletedSince(id, 0)).toBe(true);
    expect((await service.list(ACCOUNT)).characters).toEqual([]);
  });

  it('refuses a wrong name (case and diacritics matter) without marking the gate', async () => {
    const { repo, gate, service } = setup();
    const created = await repo.create(input('Růžena'), 3);
    if (!created.ok) throw new Error('create failed');
    const id = created.character.id;
    for (const typed of ['růžena', 'Ruzena', 'x', '']) {
      expect(await service.delete(ACCOUNT, id, typed)).toEqual({
        ok: false,
        error: 'character_confirm_mismatch',
        outcome: 'confirm_mismatch',
      });
    }
    expect(gate.isDeletedSince(id, 0)).toBe(false);
    expect(await repo.findOwned(ACCOUNT, id)).not.toBeNull();
  });

  it('refuses a character present in the zone with character_online', async () => {
    const { repo, gate, present, service } = setup();
    const created = await repo.create(input('Online'), 3);
    if (!created.ok) throw new Error('create failed');
    present.add(created.character.id);
    expect(await service.delete(ACCOUNT, created.character.id, 'Online')).toEqual({
      ok: false,
      error: 'character_online',
      outcome: 'online',
    });
    expect(gate.isDeletedSince(created.character.id, 0)).toBe(false);
    present.clear();
    expect(await service.delete(ACCOUNT, created.character.id, 'Online')).toEqual({ ok: true });
  });

  it('answers not_found for foreign and deleted ids', async () => {
    const { repo, service } = setup();
    const created = await repo.create(input('Cizi'), 3);
    if (!created.ok) throw new Error('create failed');
    const notFound = { ok: false, error: 'not_found', outcome: 'not_found' };
    expect(await service.delete(OTHER, created.character.id, 'Cizi')).toEqual(notFound);
    expect(await service.delete(ACCOUNT, created.character.id, 'Cizi')).toEqual({ ok: true });
    expect(await service.delete(ACCOUNT, created.character.id, 'Cizi')).toEqual(notFound);
  });

  it('clears the gate mark when the repository throws', async () => {
    const gate = new CharacterDeletionGate();
    const repo = createMemoryCharacterRepository();
    const created = await repo.create(input('Chyba'), 3);
    if (!created.ok) throw new Error('create failed');
    const id = created.character.id;
    const service = createCharacterService({
      characters: {
        ...repo,
        softDelete: (_accountId, _characterId, decide) => {
          decide(created.character); // marks the gate, then the commit fails
          return Promise.reject(new Error('connection lost'));
        },
      },
      content: httpTestContent(),
      gate,
    });
    await expect(service.delete(ACCOUNT, id, 'Chyba')).rejects.toThrow('connection lost');
    expect(gate.isDeletedSince(id, 0)).toBe(false);
  });
});
