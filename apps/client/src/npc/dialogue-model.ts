/**
 * M6 (docs/milestones/M6-UI.md §8): the rows of the dialogue window. Pure. M4.17 (M4.17.md §D, replaces
 * U9 „the shop is key 1“): in groups, story, side quests, contracts of the day, shop, questions
 * (`DIALOGUE_GROUPS`), then leaving (`Esc`). The numbers run through all groups.
 */
import type { NpcRole } from '@ronnage/content-schema';
import type { NpcDialogueMessage } from '@ronnage/protocol';
import { DIALOGUE_GROUPS, type DialogueGroup, type DialogueRow, type NpcMark } from './contracts';

/** Rows with a key: 1–9, then 0 for the tenth. */
export const MAX_NUMBERED_ROWS = 10;

export interface TalkRow {
  /** M4.17: the group whose heading stands above the first row of it, null = leaving. */
  group: DialogueGroup | null;
  kind: 'shop' | 'extension' | 'talk' | 'leave';
  /** Option id of the node, or the row id of the extension. */
  id: string;
  /** Key of the row, 1–10 (10 = the key 0), null = none (`Esc`, not usable or too many rows). */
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
      group: 'shop' as const,
      id,
      text: { key: textKey },
      state: { key: 'ui.npc.tag.shop' },
      strong: true,
    })),
    ...extension.map((row) => ({
      ...plain,
      kind: 'extension' as const,
      group: row.group,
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
        group: 'ask' as const,
        id,
        text: { key: textKey },
        state: known ? { key: 'ui.npc.heard' } : null,
        heard: known,
      };
    }),
  ];
  const place = ({ group }: Pick<TalkRow, 'group'>) =>
    group === null ? DIALOGUE_GROUPS.length : DIALOGUE_GROUPS.indexOf(group);
  rows.sort((a, b) => place(a) - place(b)); // stable: the order inside a group stays
  // A node without `end` can still be left.
  const [end] = of('end');
  rows.push({
    ...plain,
    kind: 'leave',
    group: null,
    id: end?.id ?? '',
    text: { key: end?.textKey ?? 'ui.npc.option.bye' },
  });
  let digit = 0;
  return rows.map((row) => ({
    ...row,
    digit: row.kind !== 'leave' && row.enabled && digit < MAX_NUMBERED_ROWS ? (digit += 1) : null,
  }));
}

/**
 * Up to so many lines (rows and headings) grow to fill the plate of a large room; more make the list dense: a
 * higher window, tighter rows.
 */
const FEW_LINES = 5;

export interface TalkGroup {
  group: DialogueGroup;
  rows: TalkRow[];
}

export interface TalkList {
  /** Only groups with a row, in their order; leaving is not in them. */
  groups: TalkGroup[];
  /** One group alone needs no heading. */
  headed: boolean;
  /** How much room the list needs. */
  size: 'few' | 'dense';
}

/** M4.17: how the rows of `talkRows` stand in the window. */
export function talkList(rows: readonly TalkRow[]): TalkList {
  const groups: TalkGroup[] = [];
  for (const row of rows) {
    if (row.group === null) continue;
    const last = groups.at(-1);
    if (last?.group === row.group) last.rows.push(row);
    else groups.push({ group: row.group, rows: [row] });
  }
  const headed = groups.length > 1;
  const lines = rows.length + (headed ? groups.length : 0);
  const size = lines <= FEW_LINES ? 'few' : 'dense';
  return { groups, headed, size };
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
