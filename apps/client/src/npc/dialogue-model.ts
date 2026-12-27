/**
 * M4.20 (docs/modules/client-npc.md, ADR 0049): what the dialogue window shows. Pure. The same three tabs at every
 * person, „Úkoly“, „Obchod“ and „Zeptat se“ (keys 1, 2, 3), and „Úschova“ (key 4) at a keeper of the chests are only
 * a picture of the groups of M4.17: the server sends its nodes and options as ever, the quests come from an extension.
 * A tab holds rows to press, one of them lit, and grey lines that only say something.
 */
import type { NpcRole } from '@ronnage/content-schema';
import type { NpcDialogueMessage } from '@ronnage/protocol';
import {
  DIALOGUE_GROUPS,
  GUEST_TABS,
  type DialogueGroup,
  type DialogueRow,
  type GuestTab,
  type NpcMark,
  type QuestPlace,
} from './contracts';

/**
 * In the order on screen; the key of a tab is its place, 1–4, at everybody: a keeper without a shop has „Úschova“ on 4
 * too. M6.5: that one stands only at a keeper, the other three also when they are empty. V3: the fifth is drawn by another
 * feature (`TalkTabPart`) and stands only at a person it says so of; nobody has two of them.
 */
const OWN_TABS = ['quests', 'shop', 'ask', 'chest'] as const;
export const TALK_TABS = [...OWN_TABS, ...GUEST_TABS] as const;
export type TalkTab = (typeof TALK_TABS)[number];
const GUEST_DIGIT = OWN_TABS.length + 1;
export const isGuestTab = (tab: TalkTab): tab is GuestTab =>
  (GUEST_TABS as readonly TalkTab[]).includes(tab);

export const TAB_OF_GROUP = {
  story: 'quests',
  side: 'quests',
  contracts: 'quests',
  shop: 'shop',
  ask: 'ask',
  chest: 'chest',
} as const satisfies Record<DialogueGroup, TalkTab>;

/** An i18n key, or words an extension translated already. */
export type TalkWords = { key: string } | { words: string };

export interface TalkRow {
  group: DialogueGroup;
  /** Option id of the node, or the row id of the extension. */
  id: string;
  text: TalkWords;
  /** Words at the right end. */
  state: TalkWords | null;
  mark: NpcMark | null;
  /** A question asked before („už víš“). */
  heard: boolean;
}

export interface TalkSection {
  /** i18n key of the heading, null = none. */
  title: string | null;
  rows: TalkRow[];
}

export interface TalkTabView {
  /** Only those with a row. */
  sections: TalkSection[];
  /** Running quests, then locked ones: no buttons. */
  grey: DialogueRow[];
}
/** A tab of another feature has no rows. */
export type TalkView = Record<TalkTab, TalkTabView>;

/** Remembers a question across nodes and conversations of this visit. */
export const heardKey = (npcId: string, optionId: string): string => `${npcId}:${optionId}`;

const section = (title: string | null, rows: TalkRow[]): TalkSection[] =>
  rows.length > 0 ? [{ title, rows }] : [];

export function talkView(
  { npcId, options }: Pick<NpcDialogueMessage, 'npcId' | 'options'>,
  extension: readonly DialogueRow[],
  heard: ReadonlySet<string>,
): TalkView {
  const plain = { mark: null, state: null, heard: false };
  const of = (kind: 'shop' | 'goto' | 'chest') => options.filter((option) => option.kind === kind);
  // Stable: inside a group the order of the extension stays.
  const quests = [...extension].sort(
    (a, b) => DIALOGUE_GROUPS.indexOf(a.group) - DIALOGUE_GROUPS.indexOf(b.group),
  );
  const at = (place: QuestPlace) => quests.filter((row) => row.place === place);
  const questRows = (place: QuestPlace): TalkRow[] =>
    at(place).map(({ group, id, text, state, mark }) => ({
      ...plain,
      ...{ group, id, mark, text: { words: text } },
      state: state === null ? null : { words: state },
    }));
  const shops = of('shop');
  return {
    quests: {
      sections: [
        ...section('ui.npc.list.hand_in', questRows('hand_in')),
        ...section('ui.npc.list.take', questRows('take')),
      ],
      grey: [...at('running'), ...at('locked')],
    },
    shop: {
      sections: section(
        null,
        shops.map(({ id, textKey }) =>
          // One shop is „Otevřít obchod“ at everybody; only several need the words that tell them apart.
          shops.length === 1
            ? {
                ...{ ...plain, group: 'shop', id, text: { key: 'ui.npc.open_shop' } },
                state: { key: 'ui.npc.open_shop_note' },
              }
            : { ...plain, group: 'shop', id, text: { key: textKey } },
        ),
      ),
      grey: [],
    },
    ask: {
      sections: section(
        null,
        of('goto').map(({ id, textKey }) => {
          const known = heard.has(heardKey(npcId, id));
          return {
            ...{ ...plain, group: 'ask', id, text: { key: textKey }, heard: known },
            state: known ? { key: 'ui.npc.heard' } : null,
          };
        }),
      ),
      grey: [],
    },
    chest: {
      sections: section(
        null,
        of('chest').map(({ id }) => ({
          ...{ ...plain, group: 'chest', id, text: { key: 'ui.npc.open_chest' } },
          state: { key: 'ui.npc.open_chest_note' },
        })),
      ),
      grey: [],
    },
    buckles: { sections: [], grey: [] },
    answer: { sections: [], grey: [] },
  };
}

export const rowsOf = ({ sections }: TalkTabView): TalkRow[] =>
  sections.flatMap(({ rows }) => rows);

/** The person has nothing for this tab. */
export const isEmpty = (tab: TalkTabView): boolean =>
  tab.sections.length === 0 && tab.grey.length === 0;

/** Badge of „Úkoly“: how many things can be done here now. */
export const waitingCount = (view: TalkView): number => rowsOf(view.quests).length;

/** The tab a conversation begins on: the first one with something to do, else the grey lines of the quests. */
export const openingTab = (view: TalkView): TalkTab =>
  TALK_TABS.find((tab) => rowsOf(view[tab]).length > 0) ?? 'quests';

/** The row that is lit first: something to hand in, then to take; a question nobody asked yet. */
export function leadingRow(tab: TalkTabView): string | null {
  const rows = rowsOf(tab);
  return (rows.find((row) => !row.heard) ?? rows[0])?.id ?? null;
}

/** The light stays on its row as long as the tab has it. */
export const keptRow = (tab: TalkTabView, lit: string | null): string | null =>
  rowsOf(tab).some(({ id }) => id === lit) ? lit : leadingRow(tab);

/** Arrows, `Home` and `End`: the next row to press, round the ends. */
export function stepRow(
  tab: TalkTabView,
  lit: string | null,
  step: -1 | 1 | 'first' | 'last',
): string | null {
  const rows = rowsOf(tab);
  const at = rows.findIndex(({ id }) => id === lit);
  const next = typeof step === 'number' && at >= 0 ? (at + step + rows.length) % rows.length : 0;
  const to = step === 'last' ? -1 : next;
  return rows.at(to)?.id ?? null;
}

/** The number key of a tab. */
export const digitOfTab = (tab: TalkTab): number =>
  isGuestTab(tab) ? GUEST_DIGIT : TALK_TABS.indexOf(tab) + 1;
/** The number keys of the whole conversation, null = that number is no tab; `guest` = the tab another feature draws at this person. */
export const tabOfDigit = (digit: number, guest: GuestTab | null): TalkTab | null =>
  digit === GUEST_DIGIT ? guest : (OWN_TABS[digit - 1] ?? null);

/** Cloth class and line icon of a role (M6-UI.md §3, §4). */
export const ROLE_ICONS = {
  weaponsmith: 'blade',
  armourer: 'shield',
  quartermaster: 'crossed',
  alchemist: 'flask',
  innkeeper: 'mug',
  trader: 'scales',
  keeper: 'lantern',
  guard: 'watch',
  traveller: 'bundle',
} as const satisfies Record<NpcRole, string>;
