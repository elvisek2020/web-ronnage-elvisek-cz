/**
 * M4.19 (ADR 0064, docs/milestones/M4.19.md §2 D3): who the bot of a slot is. The name comes from the
 * written list `roster.names` of content/bots.yaml, class and look (and names when the list is used up)
 * follow from `roster.seed`, so a slot is the same traveller on every fresh database.
 */
import { randomUUID } from 'node:crypto';
import type { BotsContent, ContentBundle } from '@ronnage/content-schema';
import { BOTS_LIMITS } from '@ronnage/protocol';
import {
  appearanceRulesOf,
  botCharacterName,
  botClassId,
  characterNameKey,
  characterNameRules,
  derivePlayerStats,
  hashText,
  randomAppearance,
  seededRandom,
  validateAppearance,
  validateCharacterName,
} from '@ronnage/shared';
import { BOT_EMAIL_DOMAIN, type BotName, type NewBotInput } from './types';

/**
 * Neighbouring indices of `botCharacterName` differ in the first sound only („Brodyslav“, „Drodyslav“, …).
 * A step without a common divisor with the name space changes every part of the name.
 */
const NAME_STEP = 97_561;

/** Czech never writes a soft „i“ after a hard consonant or „y“ after a soft one („Hyčyka“, „Chitybor“). */
const MISSPELT = /(?:h|k|r|d|t|n)i|[čj]y/i;

/** Names from the seed that are tried after the written ones. */
const SEED_ATTEMPTS = 20;

function nameOf(content: ContentBundle, text: string): BotName | null {
  const name = validateCharacterName(text, characterNameRules(content.balance.character));
  return name.ok ? { name: name.name, nameKey: name.key } : null;
}

/**
 * The written names a slot may take, in order: its own, then the spare ones (each slot starts at another
 * one). Never the own name of another slot, so one taken name does not push all the others on.
 */
export function writtenBotNames(
  content: ContentBundle,
  roster: BotsContent['roster'],
  slot: number,
): BotName[] {
  const names = roster.names ?? [];
  const spare = names.slice(BOTS_LIMITS.maxBots);
  const start = slot % Math.max(1, spare.length);
  return [...names.slice(slot, slot + 1), ...spare.slice(start), ...spare.slice(0, start)].flatMap(
    (text) => nameOf(content, text) ?? [],
  );
}

/** The bot already has a written name, whichever slot it belongs to. */
export function hasWrittenName(roster: BotsContent['roster'], name: string): boolean {
  const key = characterNameKey(name);
  return (roster.names ?? []).some((written) => characterNameKey(written) === key);
}

/**
 * The account and the character of `slot`. `attempt` 0, 1, … gives another name (the one before was
 * taken): the written ones, then `SEED_ATTEMPTS` from the seed. `skip` = this name breaks the rules of names
 * or of spelling, try the next one; null = there are no more.
 */
export function newBotInput(
  content: ContentBundle,
  roster: BotsContent['roster'],
  slot: number,
  attempt: number,
): NewBotInput | 'skip' | null {
  const { seed } = roster;
  const written = writtenBotNames(content, roster, slot);
  let name = written[attempt] ?? null;
  if (!name) {
    const next = attempt - written.length;
    if (next >= SEED_ATTEMPTS) return null;
    const text = botCharacterName(seed, (slot + next * BOTS_LIMITS.maxBots) * NAME_STEP);
    name = MISSPELT.test(text) ? null : nameOf(content, text);
    if (!name) return 'skip';
  }

  return {
    slot,
    email: `bot-${randomUUID()}@${BOT_EMAIL_DOMAIN}`,
    character: newBotCharacter(content, roster, slot, name),
  };
}

/** A new character of the slot, of the first level at the spawn point, under this name. */
export function newBotCharacter(
  content: ContentBundle,
  { seed }: BotsContent['roster'],
  slot: number,
  name: BotName,
): NewBotInput['character'] {
  const classId = botClassId(Object.keys(content.classes), slot);
  const characterClass = content.classes[classId];
  const zone = characterClass && content.zones[characterClass.starting_zone];
  if (!characterClass || !zone) throw new Error(`bot of slot ${slot}: broken class ${classId}`);

  const offered = {
    slots: content.appearance.slots.map(({ id }) => ({
      id,
      options: (content.appearance.options[id] ?? []).filter((option) => !option.deprecated),
    })),
  };
  const look = validateAppearance(
    randomAppearance(offered, classId, seededRandom(hashText(`${seed}:${slot}`))),
    appearanceRulesOf(content),
    classId,
  );
  if (!look.ok) throw new Error(`bot of slot ${slot}: invalid look (${look.slot ?? 'unknown'})`);

  const { maxHp, maxMp } = derivePlayerStats(characterClass, 1, content.balance);
  return {
    ...name,
    classId,
    zoneId: zone.id,
    x: zone.spawn_point.x,
    z: zone.spawn_point.z,
    hp: maxHp,
    mp: maxMp,
    appearance: look.appearance,
  };
}
