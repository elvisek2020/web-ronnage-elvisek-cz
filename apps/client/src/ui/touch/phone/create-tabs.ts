/**
 * „Povolání“ and „Vzhled“ of a new character as two tabs (docs/modules/client-phone.md): sideways a phone has room for one of them, and the second
 * lay under the edge where nobody looked for it. Upright both stand on the page and the tabs are gone (phone-lobby.css).
 */
import { el } from '../../dom';
import { nextIndex } from '../../overlay';

export interface CreatePart {
  readonly id: 'class' | 'look';
  readonly label: string;
  readonly panel: HTMLElement;
}

/** `form` says in `data-part` which one is shown. */
export function phoneCreateTabs(
  form: HTMLElement,
  label: string,
  parts: readonly CreatePart[],
): HTMLElement {
  const tabs = parts.map(({ id, label: text, panel }) => {
    panel.id = `lobby-part-${id}`;
    const tab = el('button', {
      className: 'tabs__tab',
      text,
      attrs: { type: 'button', role: 'tab', 'aria-controls': panel.id, 'data-part': id },
    });
    tab.addEventListener('click', () => show(id));
    return tab;
  });
  const show = (id: CreatePart['id']) => {
    form.dataset.part = id;
    parts.forEach((part, index) => {
      const tab = tabs[index];
      if (!tab) return;
      tab.setAttribute('aria-selected', String(part.id === id));
      tab.tabIndex = part.id === id ? 0 : -1;
    });
    form.scrollTop = 0;
  };
  const strip = el(
    'div',
    { className: 'tabs phone-tabs', attrs: { role: 'tablist', 'aria-label': label } },
    ...tabs,
  );
  strip.addEventListener('keydown', ({ key }) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[key];
    if (step === undefined) return;
    const next = nextIndex(
      parts.findIndex(({ id }) => id === form.dataset.part),
      step,
      parts.length,
    );
    const part = parts[next];
    if (!part) return;
    show(part.id);
    tabs[next]?.focus();
  });
  show('class');
  return strip;
}
