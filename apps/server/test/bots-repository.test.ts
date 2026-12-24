/** M4.19: the in-memory BotRepository against the shared cases, and who the bots are (bots/roster.ts). */
import { BOTS_LIMITS } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { newBotInput } from '../src/bots/roster';
import { createMemoryBotRepository } from '../src/persistence';
import { describeBotRepository } from './bots-repository-cases';
import { RICH_APPEARANCE, testContent, withRichAppearance } from './fixtures';

describeBotRepository('memory BotRepository', () =>
  Promise.resolve({ repo: createMemoryBotRepository(), seed: 'test' }),
);

describe('newBotInput', () => {
  const content = withRichAppearance(testContent());
  const all = (attempt: number) =>
    Array.from({ length: BOTS_LIMITS.maxBots }, (_, slot) =>
      newBotInput(content, 'cesta', slot, attempt),
    );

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
});
