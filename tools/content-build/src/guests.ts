/**
 * Checks of the optional content/guests.yaml (G1, ADR 0098): every name a guest may get. Each one must be a name a new character could have
 * (`validateNewCharacterName`), without a word of content/moderation.yaml, also where two words meet, and neither equal nor one letter apart
 * (without accents and case) from another one or from a bot. And there must be a name for every guest who is kept.
 */
import type { Balance, ChatFilter, GuestsContent } from '@ronnage/content-schema';
import {
  characterNameRules,
  checkChatText,
  findProfanitySpans,
  foldCharacterName,
  guestNamesOf,
  validateNewCharacterName,
} from '@ronnage/shared';
import { looksAlike } from './bots';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

export interface GuestsCheckInput {
  guests: Loaded<GuestsContent>;
  /** Missing = broken, reported already. */
  balance: Balance | undefined;
  filter: ChatFilter | undefined;
  /** `roster.names` of content/bots.yaml. */
  botNames: readonly string[];
}

/** One wrong word spoils a whole row of names: more lines than this say nothing new. */
const MAX_REPORTED = 20;
/** Shorter entries of the filter are inside of many innocent words. */
const MIN_STEM_LENGTH = 4;

export function checkGuests({
  guests,
  balance,
  filter,
  botNames,
}: GuestsCheckInput): ContentIssue[] {
  const { value, source } = guests;
  const names = guestNamesOf(value).all.map(({ name }) => name);
  const issues: ContentIssue[] = [];
  if (names.length <= value.kept_max) {
    issues.push(
      issueAt(source, ['kept_max'], `${names.length} names are not enough for so many guests`),
    );
  }

  const rules = balance && characterNameRules(balance.character);
  const stems = filter
    ? [...filter.blocked, ...filter.profanity]
        .map((entry) => entry.replace(/\*$/, ''))
        .filter((stem) => stem.length >= MIN_STEM_LENGTH)
    : [];
  const wrong: { index: number; message: string }[] = [];
  const seen: { name: string; folded: string }[] = botNames.map((name) => ({
    name,
    folded: foldCharacterName(name),
  }));
  names.forEach((name, index) => {
    const refuse = (why: string) => wrong.push({ index, message: `name "${name}" ${why}` });
    const verdict = rules && validateNewCharacterName(name, rules);
    if (verdict && !verdict.ok) refuse(`is ${verdict.reason} for a player`);
    const folded = foldCharacterName(name);
    const stem = stems.find((bad) => folded.includes(bad));
    if (
      filter &&
      (stem !== undefined ||
        !checkChatText(name, filter).ok ||
        findProfanitySpans(name, filter).length > 0)
    ) {
      refuse('contains a word of the chat filter');
    }
    const twin = seen.find((other) => looksAlike(other.folded, folded));
    if (twin) refuse(`looks like "${twin.name}"`);
    seen.push({ name, folded });
  });

  const { nouns } = value.names;
  for (const { index, message } of wrong.slice(0, MAX_REPORTED)) {
    const path = ['names', 'adjectives', Math.floor(index / nouns.length)];
    issues.push(issueAt(source, path, message));
  }
  if (wrong.length > MAX_REPORTED) {
    issues.push(issueAt(source, ['names'], `and ${wrong.length - MAX_REPORTED} more wrong names`));
  }
  return issues;
}
