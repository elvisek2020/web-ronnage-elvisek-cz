/** Action bars (ADR 0032): what the memory and the Drizzle HotbarRepository both have to do. */
import { FIRST_SKILLS } from '@ronnage/shared';
import { expect, it } from 'vitest';
import type { HotbarRepository, HotbarSlots } from '../src/characters/hotbars';

export interface HotbarCaseSetup {
  readonly repo: HotbarRepository;
  readonly newCharacter: () => Promise<string>;
}

const ATTACK = { type: 'action', id: 'attack' } as const;
const BLOW = { type: 'skill', id: 'skill.heavy_blow' } as const;
const DRAUGHT = { type: 'item', id: 'item.small_draught' } as const;
const EMPTY = { type: 'empty', ref: '' } as const;

export function hotbarRepositoryCases(setup: () => HotbarCaseSetup): void {
  it('a new character has no rows and was offered the first skills', async () => {
    const { repo, newCharacter } = setup();
    expect(await repo.load(await newCharacter())).toEqual({ rows: [], offered: FIRST_SKILLS });
  });

  it('stores a whole bar with its number, a cleared slot is a row of its own', async () => {
    const { repo, newCharacter } = setup();
    const id = await newCharacter();
    await repo.save(id, [ATTACK, null, BLOW, DRAUGHT, { type: 'draught', id: 'mana' }], 7);
    expect(await repo.load(id)).toEqual({
      rows: [
        { slot: 0, type: 'action', ref: 'attack' },
        { slot: 1, ...EMPTY },
        { slot: 2, type: 'skill', ref: 'skill.heavy_blow' },
        { slot: 3, type: 'item', ref: 'item.small_draught' },
        { slot: 4, type: 'action', ref: 'draught_mana' },
      ],
      offered: 7,
    });
  });

  it('R2.1: holds two pages; a shorter bar leaves nothing behind; others are not touched', async () => {
    const { repo, newCharacter } = setup();
    const [id, other] = [await newCharacter(), await newCharacter()];
    const bar: HotbarSlots = Array.from({ length: 20 }, (_, slot) =>
      slot % 9 === 1 ? BLOW : null,
    );
    await repo.save(other, [BLOW], 6);
    await repo.save(id, bar, 11);
    const { rows, offered } = await repo.load(id);
    expect(rows.map(({ slot }) => slot)).toEqual([...bar.keys()]);
    expect(rows.filter(({ type }) => type === 'skill').map(({ slot }) => slot)).toEqual([
      1, 10, 19,
    ]);
    expect(offered).toBe(11);
    await repo.save(id, [null, ATTACK], 5);
    expect(await repo.load(id)).toEqual({
      rows: [
        { slot: 0, ...EMPTY },
        { slot: 1, type: 'action', ref: 'attack' },
      ],
      offered: 5,
    });
    expect(await repo.load(other)).toEqual({
      rows: [{ slot: 0, type: 'skill', ref: 'skill.heavy_blow' }],
      offered: 6,
    });
  });

  it('refuses a bar of no or too many places and keeps the old one with its number', async () => {
    const { repo, newCharacter } = setup();
    const id = await newCharacter();
    await repo.save(id, [ATTACK], 6);
    const before = await repo.load(id);
    await expect(repo.save(id, [], 7)).rejects.toThrow();
    const tooLong = Array.from({ length: 21 }, () => null);
    await expect(repo.save(id, tooLong, 7)).rejects.toThrow();
    expect(await repo.load(id)).toEqual(before);
  });
}
