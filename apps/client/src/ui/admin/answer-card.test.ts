/** R3, P6: the card with which staff lends its own character an answer. */
import type { GmCommandPayload } from '@ronnage/protocol';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { TEST_BRANCH_GUIDE, withDeeper } from '../../answers/answers-fixture';
import { BranchStore } from '../../answers/branch-store';
import { spell } from '../../quests/quest-fixture';
import { createAnswerCard } from './answer-card';
import { byClass, type FakeElement, find, findAll, installFakeDocument } from './test-dom';

beforeEach(() => installFakeDocument());
afterEach(() => void delete (globalThis as { document?: unknown }).document);

function card(guide = withDeeper(TEST_BRANCH_GUIDE, 3)) {
  const sent: GmCommandPayload[] = [];
  const answers = new BranchStore(guide, 'class.warden');
  const command = (payload: GmCommandPayload) => void sent.push(payload);
  const made = createAnswerCard({ t: spell, answers, classId: 'class.warden', command })!;
  const root = made.element as unknown as FakeElement;
  const rows = findAll(root, byClass('admin-answer__ranks')).map(({ children }) => children);
  return { answers, made, root, rows, sent };
}

it('lends all six, also while players cannot learn the last three', () => {
  const { answers, made, root, rows, sent } = card();
  expect(rows.map((row) => row.map(({ textContent }) => textContent).join(' '))).toEqual([
    ...['I II III IV V VI', 'I II III IV V VI'],
  ]);
  rows[1]![5]!.click();
  expect(sent).toEqual([{ cmd: 'answer', answer: 'go', rank: 6 }]);
  expect((rows[1]![4] as unknown as HTMLElement).title).toBe(
    'skill.open_wound.name, skill.thrown_shield.name, skill.all_in.name, branch.edge.rank_4.name, branch.edge.rank_5.name',
  );
  // One line, in front of the first rule.
  expect(rows[0]!.map(({ className }) => className.includes('first-rule'))).toEqual([
    ...[false, false, false, true, false, false],
  ]);
  answers.tell({ answer: null, rank: 0, lent: { answer: 'go', rank: 6, by: 'staff' } });
  made.render();
  expect(rows[1]!.map((one) => one.getAttribute('aria-pressed'))[5]).toBe('true');
  expect(find(root, byClass('admin__state')).textContent).toContain('6');
});

it('a branch without rules has its buttons only', () => {
  const { root, rows } = card(TEST_BRANCH_GUIDE);
  expect(rows.map((row) => row.length)).toEqual([3, 3]);
  expect(findAll(root, byClass('admin-answer__first-rule'))).toEqual([]);
});
