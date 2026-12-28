/**
 * D1 (docs/milestones/D1.md §4.7): rows other parts of the client add to the menu of a player (a held figure, „⋯“ beside the target, a name in the chat), and the
 * way back: whispering to somebody from outside of the chat. Module state like `buckles/own-buckles.ts`, so nobody has to be opened for it.
 */

export interface PlayerMenuRow {
  readonly id: string;
  /** Text, not a key. */
  readonly label: string;
  readonly run: () => void;
}
/** Rows for this name, in front of those of the chat; empty = none. */
export type PlayerMenuRows = (name: string) => readonly PlayerMenuRow[];

const sources = new Set<PlayerMenuRows>();

/** Returns how to take them away again. */
export function addPlayerMenuRows(rows: PlayerMenuRows): () => void {
  sources.add(rows);
  return () => void sources.delete(rows);
}
export const playerMenuRows = (name: string): readonly PlayerMenuRow[] =>
  [...sources].flatMap((rows) => rows(name));

let blockQuestion: ((name: string) => string | null) | null = null;

/** What blocking this one would do besides, asked before it is done; null = nothing. */
export const setBlockQuestion = (ask: ((name: string) => string | null) | null): void =>
  void (blockQuestion = ask);
export const blockQuestionOf = (name: string): string | null => blockQuestion?.(name) ?? null;

let whisper: ((name: string) => void) | null = null;

/** The chat that is on the page, null = none. */
export const setWhisper = (open: ((name: string) => void) | null): void => void (whisper = open);
/** Opens the line for writing with „/w Jméno “. */
export const whisperTo = (name: string): void => whisper?.(name);
