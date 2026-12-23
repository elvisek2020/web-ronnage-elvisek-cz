/**
 * M6 (docs/milestones/M6-UI.md §8): the rows of the dialogue window. Pure. Order: the shop (always
 * key 1, U9), the rows of the extension (quests of M6.1), the questions, leaving (`Esc`).
 */
import type { NpcRole } from '@ronnage/content-schema';
import type { NpcDialogueMessage } from '@ronnage/protocol';
import type { DialogueRow, NpcMark } from './contracts';

export interface TalkRow {
  kind: 'shop' | 'extension' | 'talk' | 'leave';
  /** Option id of the node, or the row id of the extension. */
  id: string;
  /** Number of the row on the keyboard, null = none (`Esc` or not usable). */
  digit: number | null;
  /** Translated already for extension rows, else an i18n key. */
  text: { key: string } | { words: string };
  /** Words at the right end; `key` = i18n key. */
  state: { key: string } | { words: string } | null;
  mark: NpcMark | null;
  strong: boolean;
  enabled: boolean;
  heard: boolean;
}

/** Remembers a question across nodes and conversations of this visit. */
export const heardKey = (npcId: string, optionId: string): string => `${npcId}:${optionId}`;

export function talkRows(
  dialogue: Pick<NpcDialogueMessage, 'npcId' | 'options'>,
  extension: readonly DialogueRow[],
  heard: ReadonlySet<string>,
): TalkRow[] {
  const { npcId, options } = dialogue;
  const plain = { mark: null, strong: false, enabled: true, heard: false, state: null };
  const of = (kind: 'shop' | 'goto' | 'end') => options.filter((option) => option.kind === kind);
  const rows: Omit<TalkRow, 'digit'>[] = [
    ...of('shop').map(({ id, textKey }) => ({
      ...plain,
      kind: 'shop' as const,
      id,
      text: { key: textKey },
      state: { key: 'ui.npc.tag.shop' },
      strong: true,
    })),
    ...extension.map((row) => ({
      ...plain,
      kind: 'extension' as const,
      id: row.id,
      text: { words: row.text },
      state: row.state === null ? null : { words: row.state },
      mark: row.mark,
      strong: row.strong,
      enabled: row.enabled,
    })),
    ...of('goto').map(({ id, textKey }) => {
      const known = heard.has(heardKey(npcId, id));
      return {
        ...plain,
        kind: 'talk' as const,
        id,
        text: { key: textKey },
        state: known ? { key: 'ui.npc.heard' } : null,
        heard: known,
      };
    }),
  ];
  // A node without `end` can still be left.
  const [end] = of('end');
  rows.push({
    ...plain,
    kind: 'leave',
    id: end?.id ?? '',
    text: { key: end?.textKey ?? 'ui.npc.option.bye' },
  });
  let digit = 0;
  return rows.map((row) => ({
    ...row,
    digit: row.kind !== 'leave' && row.enabled && digit < 9 ? (digit += 1) : null,
  }));
}

/** Cloth class and line icon of a role (M6-UI.md §3, §4). */
export const ROLE_ICONS = {
  weaponsmith: 'blade',
  armourer: 'shield',
  quartermaster: 'crossed',
  alchemist: 'flask',
  innkeeper: 'mug',
  trader: 'scales',
  keeper: 'lantern',
} as const satisfies Record<NpcRole, string>;
