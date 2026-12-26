/** M4.19: the in-memory BotRepository against the shared cases, and who the bots are (bots/roster.ts). */
import { BOTS_LIMITS } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { hasWrittenName, newBotInput, writtenBotNames } from '../src/bots/roster';
import type { NewBotInput } from '../src/bots/types';
import {
  createMemoryAccountRepository,
  createMemoryBotRepository,
  createMemoryCharacterRepository,
  createMemoryQuestStore,
} from '../src/persistence';
import { describeBotRepository } from './bots-repository-cases';
import { RICH_APPEARANCE, testContent, withRichAppearance } from './fixtures';

describeBotRepository('memory BotRepository', () =>
  Promise.resolve({ repo: createMemoryBotRepository(), seed: 'test' }),
);

describe('newBotInput', () => {
  const content = withRichAppearance(testContent());
  const all = (attempt: number) =>
    Array.from({ length: BOTS_LIMITS.maxBots }, (_, slot) =>
      usable(newBotInput(content, { seed: 'cesta' }, slot, attempt)),
    );
  function usable(input: NewBotInput | 'skip' | null): NewBotInput | null {
    return input === 'skip' ? null : input;
  }

  it('gives every slot its own name, also after a taken one, and always the same', () => {
    const names = [all(0), all(1), all(2)].flat().flatMap((i) => i?.character.nameKey ?? []);
    expect(new Set(names).size).toBe(names.length);
    const strip = (list: ReturnType<typeof all>) => list.map((input) => input?.character);
    expect(strip(all(0))).toEqual(strip(all(0)));
    // No row of rhymes: neighbours differ in more than the first letter.
    const endings = all(0).flatMap((input) => input?.character.name.slice(2) ?? []);
    expect(new Set(endings).size).toBe(endings.length);
  });

  it('every slot finds a name spelt like a Czech one within a few tries', () => {
    const tries = Array.from({ length: 10 }, (_, attempt) => all(attempt));
    for (let slot = 0; slot < BOTS_LIMITS.maxBots; slot++) {
      const name = tries.map((list) => list[slot]).find((input) => input)?.character.name;
      expect(name).toBeDefined();
      expect(name).not.toMatch(/(?:h|k|r|d|t|n)i|[čj]y/i);
    }
  });

  it('gives a complete, varied look, an address nobody can write to and full health', () => {
    const inputs = all(0).flatMap((input) => input ?? []);
    for (const { email, character } of inputs) {
      expect(email).toMatch(/^bot-[0-9a-f-]{36}@bots\.invalid$/);
      expect(Object.keys(character.appearance ?? {}).sort()).toEqual(
        RICH_APPEARANCE.slots.map((slot) => slot.id).sort(),
      );
      expect(character.hp).toBeGreaterThan(0);
    }
    expect(new Set(inputs.map((i) => JSON.stringify(i.character.appearance))).size).toBeGreaterThan(
      1,
    );
    expect(new Set(inputs.map((input) => input.email)).size).toBe(inputs.length);
  });

  it('takes the written names first: its own, then the spare ones, then the seed', () => {
    const own = Array.from({ length: BOTS_LIMITS.maxBots }, (_, i) => `Bot${letters(i)}`);
    const roster = { seed: 'cesta', names: [...own, 'Mrkvous', 'Bubla', 'Šupin'] };
    const names = (slot: number) =>
      Array.from({ length: 5 }, (_, attempt) => newBotInput(content, roster, slot, attempt)).map(
        (input) => (input === 'skip' ? 'skip' : input?.character.name),
      );
    expect(names(0).slice(0, 4)).toEqual([own[0], 'Mrkvous', 'Bubla', 'Šupin']);
    expect(names(1).slice(0, 4)).toEqual([own[1], 'Bubla', 'Šupin', 'Mrkvous']);
    const seeded = newBotInput(content, { seed: 'cesta' }, 1, 0);
    expect(names(1)[4]).toBe(seeded === 'skip' ? 'skip' : seeded?.character.name);
    // The look belongs to the slot, whatever the name.
    const written = usable(newBotInput(content, roster, 1, 0));
    const other = usable(newBotInput(content, roster, 1, 1));
    expect(written?.character.appearance).toEqual(other?.character.appearance);
    // A list shorter than the slots: the rest go straight to the seed. It ends some day.
    expect(writtenBotNames(content, { seed: 'cesta', names: ['Bubla'] }, 7)).toEqual([]);
    expect(newBotInput(content, roster, 0, 1000)).toBeNull();
    expect(hasWrittenName(roster, 'ŠUPIN')).toBe(true);
    expect(hasWrittenName(roster, 'Supin')).toBe(false);
  });
});

/** 0 → aa, 1 → ab, …: names have no digits. */
function letters(index: number): string {
  return String.fromCharCode(97 + Math.floor(index / 26), 97 + (index % 26));
}

describe('memory BotRepository over the characters', () => {
  it('renames the character itself, keeps all it has and never takes the name of a player', async () => {
    const characters = createMemoryCharacterRepository();
    const repo = createMemoryBotRepository({ characters });
    const bot = newBotInput(testContent(), { seed: 'test', names: ['Knedla'] }, 0, 0);
    if (!bot || bot === 'skip') throw new Error('no usable name');
    const player = await characters.create(
      { ...bot.character, accountId: 'player', name: 'Houba', nameKey: 'houba' },
      1,
    );
    const created = await repo.create(bot, new Date(0));
    if (!created.ok || !player.ok) throw new Error('not created');
    const { profile } = created;
    const before = await characters.findOwned(profile.accountId, profile.characterId);

    expect(await repo.rename(profile, { name: 'HOUBA', nameKey: 'houba' })).toBe('name_taken');
    expect(await repo.rename(profile, { name: 'Mrkvous', nameKey: 'mrkvous' })).toBe('renamed');
    expect(await characters.findOwned(profile.accountId, profile.characterId)).toEqual({
      ...before,
      name: 'Mrkvous',
    });
    expect(await characters.findOwned('player', player.character.id)).toEqual(player.character);
  });

  it('starts a bot again and never touches the character of a player, whatever the slot claims', async () => {
    const quests = createMemoryQuestStore();
    const characters = createMemoryCharacterRepository({ quests });
    const accounts = createMemoryAccountRepository();
    const repo = createMemoryBotRepository({ accounts, characters });
    const bot = newBotInput(testContent(), { seed: 'test', names: ['Knedla'] }, 0, 0);
    if (!bot || bot === 'skip') throw new Error('no usable name');
    const person = await accounts.create({ email: 'houba@example.test', passwordHash: 'x' });
    const created = await repo.create(bot, new Date(0));
    if (!person.ok || !created.ok) throw new Error('not created');
    const { profile } = created;
    const { character } = bot;
    const player = await characters.create(
      { ...character, accountId: person.account.id, name: 'Houba', nameKey: 'houba' },
      3,
    );
    if (!player.ok) throw new Error('not created');
    const grown = { level: 7, xp: 90, sp: 12, zoneId: 'zone.test', x: 1, z: 2, heading: 0 };
    for (const characterId of [profile.characterId, player.character.id]) {
      const state = { ...grown, hp: 5, mp: 5, characterId, expectedVersion: 1, leftWorld: true };
      expect(await characters.saveState(state)).toMatchObject({ ok: true });
    }
    const before = await characters.findOwned(person.account.id, player.character.id);

    // The character of a player as a bot: with its own account, and with the one of the bot.
    const asked: string[] = [];
    const mayGo = (id: string) => asked.push(id) > 0;
    const claimed = { ...profile, characterId: player.character.id };
    expect(await repo.restart([{ profile: claimed, character }], mayGo)).toEqual([]);
    const theirs = { ...claimed, accountId: person.account.id };
    expect(await repo.restart([{ profile: theirs, character }], mayGo)).toEqual([]);
    // Even a slot of a player's account: the kind of the account decides.
    accounts.setKind(profile.accountId, 'player');
    expect(await repo.restart([{ profile, character }], mayGo)).toEqual([]);
    accounts.setKind(profile.accountId, 'bot');
    expect(asked).toEqual([]);

    const [renewed] = (await repo.restart([{ profile, character }], mayGo)) ?? [];
    expect(characters.deletedAt(profile.characterId)).not.toBeNull();
    expect(await characters.listByAccount(profile.accountId)).toMatchObject([
      { id: renewed?.characterId, name: 'Knedla', level: 1, xp: 0, sp: 0 },
    ]);
    expect(await characters.findOwned(person.account.id, player.character.id)).toEqual(before);
    expect(before).toMatchObject({ level: 7, xp: 90 });
  });
});
