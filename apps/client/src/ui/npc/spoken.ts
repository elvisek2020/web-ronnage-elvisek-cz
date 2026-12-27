import { h, setVars } from '../ledger';

/** All words of a text are readable after this long (ms). */
const WORDS_MS = 600;
const WORD_STEP_MS = 40;

/** What a person says, every word in its own span so that they can appear one after the other (npc-dialogue.css). */
export function spoken(text: string): HTMLElement {
  const words = text.split(' ');
  const element = h('p', 'dlg-text');
  setVars(element, { '--step': `${Math.min(WORD_STEP_MS, WORDS_MS / words.length)}ms` });
  words.forEach((word, index) => {
    const span = h('span', 'dlg-text__word', {}, word);
    setVars(span, { '--i': index });
    if (index > 0) element.append(' ');
    element.append(span);
  });
  return element;
}
