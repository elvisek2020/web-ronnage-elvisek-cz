/**
 * M4.19 (ADR 0064, docs/milestones/M4.19.md §2 D3): who the bot of a slot is: name, class and look follow
 * from `roster.seed` of content/bots.yaml, so a slot is the same traveller on every fresh database.
 */
import { randomUUID } from 'node:crypto';
import type { ContentBundle } from '@ronnage/content-schema';
import { BOTS_LIMITS } from '@ronnage/protocol';
import {
  appearanceRulesOf,
  botCharacterName,
  botClassId,
  characterNameRules,
  derivePlayerStats,
  hashText,
  randomAppearance,
  seededRandom,
  validateAppearance,
  validateCharacterName,
} from '@ronnage/shared';
import { BOT_EMAIL_DOMAIN, type NewBotInput } from './types';

/**
 * Neighbouring indices of `botCharacterName` differ in the first sound only („Brodyslav“, „Drodyslav“, …).
 * A step without a common divisor with the name space changes every part of the name.
 */
const NAME_STEP = 97_561;

/** Czech never writes a soft „i“ after a hard consonant or „y“ after a soft one („Hyčyka“, „Chitybor“). */
const MISSPELT = /(?:h|k|r|d|t|n)i|[čj]y/i;

/**
 * The account and the character of `slot`. `attempt` 0, 1, … gives another name (the one before was
 * taken); null = this name breaks the rules of names or of spelling, try the next one.
 */
export function newBotInput(
  content: ContentBundle,
  seed: string,
  slot: number,
  attempt: number,
): NewBotInput | null {
  const text = botCharacterName(seed, (slot + attempt * BOTS_LIMITS.maxBots) * NAME_STEP);
  const name = validateCharacterName(text, characterNameRules(content.balance.character));
  if (!name.ok || MISSPELT.test(text)) return null;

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
    slot,
    email: `bot-${randomUUID()}@${BOT_EMAIL_DOMAIN}`,
    character: {
      name: name.name,
      nameKey: name.key,
      classId,
      zoneId: zone.id,
      x: zone.spawn_point.x,
      z: zone.spawn_point.z,
      hp: maxHp,
      mp: maxMp,
      appearance: look.appearance,
    },
  };
}
