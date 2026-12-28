/**
 * D1: the lines of the server in the channel „Systém“ (`system_msg`), for a feature whose lines matter also to somebody whose chat is folded. The chat reads the
 * message and stays the only one that writes it down. Module state, one page has one chat.
 */
import type { MessageParams } from '../i18n/translator';

export interface SystemLine {
  readonly i18nKey: string;
  readonly params?: MessageParams | undefined;
}
type Listener = (line: SystemLine) => void;

const listeners = new Set<Listener>();

/** Returns how to end it. */
export function onSystemLine(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
/** Only for the chat. */
export function tellSystemLine(line: SystemLine): void {
  for (const listener of listeners) listener(line);
}
