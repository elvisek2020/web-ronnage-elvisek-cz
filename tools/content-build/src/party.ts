/** D1 (ADR 0099): `balance.party` against the rest of the content. Asleep the numbers are looked at all the same: whoever wakes it changes one word. */
import type { Balance, QuestsContent } from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

export interface PartyInput {
  /** Undefined when the file itself is broken. */
  balance: Loaded<Balance> | undefined;
  quests: QuestsContent | undefined;
}

export function checkParty({ balance, quests }: PartyInput): ContentIssue[] {
  const rules = balance?.value.party;
  if (!balance || !rules) return [];
  const issues: ContentIssue[] = [];
  const at = (path: PropertyKey[], message: string) =>
    issues.push(issueAt(balance.source, ['party', ...path], message));

  const { hand, invite, meet, remember_s, again_s, step } = rules;
  // One question for experience, loot and quests, so one distance.
  const credit = quests?.rules.credit_radius_m;
  if (credit !== undefined && credit !== hand.radius_m)
    at(['hand', 'radius_m'], `differs from credit_radius_m ${credit} of the quests`);
  if (step.range_m < hand.radius_m)
    at(['step', 'range_m'], 'whoever still has a hand in the kill would be out of step');
  if (invite.guest_per_window > invite.per_window)
    at(['invite', 'guest_per_window'], 'a guest may invite more often than a player');
  if (invite.answer_s > invite.window_s)
    at(['invite', 'answer_s'], 'the card waits longer than the limit looks back');
  if (remember_s < again_s)
    at(['remember_s'], 'the client forgets before the server stops waiting');
  if (meet && !balance.value.world) at(['meet'], 'balance.yaml has no part "world": no stones');
  return issues;
}
