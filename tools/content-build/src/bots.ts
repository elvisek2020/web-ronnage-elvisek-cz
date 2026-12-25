/**
 * Checks of the optional content/bots.yaml (docs/modules/bots.md, ADR 0064): the time zone and the written
 * names of the bots (`roster.names`). A name must be one a player could choose (`validateCharacterName`),
 * free of the words of content/moderation.yaml, not a double or a look-alike of another one (one letter
 * apart, without accents and case) and not a word from the names of people, creatures and places.
 */
import type { Balance, BotsContent, ChatFilter } from '@ronnage/content-schema';
import {
  characterNameRules,
  checkChatText,
  findProfanitySpans,
  foldCharacterName,
  validateCharacterName,
} from '@ronnage/shared';
import { isValidTimeZone } from './events';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

export interface BotsCheckInput {
  bots: Loaded<BotsContent>;
  /** Missing = broken, reported already. */
  balance: Balance | undefined;
  filter: ChatFilter | undefined;
  catalogs: readonly Readonly<Record<string, string>>[];
}

/** Texts that name somebody or something of the world. */
const WORLD_NAME_KEYS =
  /^(?:npc\..+\.(?:name|role)|(?:mob|class|shop|event|zone|waystone)\..+\.name|area\..+)$/;

/** Folded words of the names of the world. */
function worldWords(catalogs: BotsCheckInput['catalogs']): Set<string> {
  const words = new Set<string>();
  for (const catalog of catalogs) {
    for (const [key, text] of Object.entries(catalog)) {
      if (!WORLD_NAME_KEYS.test(key)) continue;
      for (const word of text.split(/[^\p{L}]+/u)) if (word) words.add(foldCharacterName(word));
    }
  }
  return words;
}

/** Equal, or one letter changed, added or left out. */
export function looksAlike(a: string, b: string): boolean {
  if (a.length > b.length) return looksAlike(b, a);
  if (b.length - a.length > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(a.length === b.length ? i + 1 : i) === b.slice(i + 1);
}

export function checkBots({ bots, balance, filter, catalogs }: BotsCheckInput): ContentIssue[] {
  const { value, source } = bots;
  const issues: ContentIssue[] = [];
  if (!isValidTimeZone(value.timezone)) {
    issues.push(issueAt(source, ['timezone'], `unknown time zone ${value.timezone}`));
  }

  const world = worldWords(catalogs);
  const seen: { name: string; folded: string }[] = [];
  (value.roster.names ?? []).forEach((name, index) => {
    const refuse = (why: string) =>
      issues.push(issueAt(source, ['roster', 'names', index], `name "${name}" ${why}`));
    if (balance) {
      const verdict = validateCharacterName(name, characterNameRules(balance.character));
      if (!verdict.ok) refuse(`is ${verdict.reason} for a player`);
      else if (verdict.name !== name) refuse(`must be written "${verdict.name}"`);
    }
    if (
      filter &&
      (!checkChatText(name, filter).ok || findProfanitySpans(name, filter).length > 0)
    ) {
      refuse('contains a word of the chat filter');
    }
    const folded = foldCharacterName(name);
    if (world.has(folded)) refuse('is a name of the world (person, creature or place)');
    const twin = seen.find((other) => looksAlike(other.folded, folded));
    if (twin) refuse(`looks like "${twin.name}"`);
    seen.push({ name, folded });
  });
  return issues;
}
