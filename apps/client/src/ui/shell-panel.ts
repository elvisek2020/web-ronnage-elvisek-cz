/**
 * Shell panels whose ends stay in sight (docs/modules/client-shell.md „Překryvy a Esc“): the title and
 * the buttons stand still and only the body between them scrolls, however low the window is.
 * Styles: `.shell-panel--fixed` and `.shell-panel__body` in styles/shell.css.
 */
import { el } from './dom';
import { scrollEdges } from './settings/settings-layout';

/** One press of an arrow, and the share of the body PageUp, PageDown and Space go. */
const LINE_PX = 40;
const PAGE_SHARE = 0.9;

/**
 * Keeps `data-more` of a scrolling box: the edges that hide more content (the styles fade them).
 * `content` = what can change its height inside. Returns the function that stops watching.
 */
export function watchScrollEdges(box: HTMLElement, content: Iterable<Element>): () => void {
  const mark = () => {
    const more = scrollEdges(box.scrollTop, box.scrollHeight, box.clientHeight);
    if (more === '') box.removeAttribute('data-more');
    else box.setAttribute('data-more', more);
  };
  box.addEventListener('scroll', mark, { passive: true });
  if (typeof ResizeObserver === 'undefined') return () => undefined;
  const sizes = new ResizeObserver(mark);
  for (const watched of [box, ...content]) sizes.observe(watched);
  return () => sizes.disconnect();
}

/** Where a key scrolls a box to; null = not a scrolling key. */
export function scrollKeyTarget(
  key: string,
  {
    scrollTop,
    scrollHeight,
    clientHeight,
  }: Pick<HTMLElement, 'scrollTop' | 'scrollHeight' | 'clientHeight'>,
): number | null {
  const page = clientHeight * PAGE_SHARE;
  const end = Math.max(0, scrollHeight - clientHeight);
  const to = {
    ArrowUp: scrollTop - LINE_PX,
    ArrowDown: scrollTop + LINE_PX,
    PageUp: scrollTop - page,
    PageDown: scrollTop + page,
    ' ': scrollTop + page,
    Home: 0,
    End: end,
  }[key];
  return to === undefined ? null : Math.min(Math.max(to, 0), end);
}

/**
 * `parts` are the children of the panel from the title to the buttons, `body` the one that scrolls
 * (a part itself, or inside a form among them).
 */
export function fixedShellPanel(
  className: string,
  body: HTMLElement,
  ...parts: HTMLElement[]
): HTMLElement {
  body.classList.add('shell-panel__body');
  const element = el(
    'section',
    { className: `shell-panel shell-panel--fixed ${className}` },
    ...parts,
  );
  watchScrollEdges(body, body.children);
  // The title and the buttons are outside the scrolling box, so the browser would not scroll it from there.
  element.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const from = event.target as HTMLElement;
    if (body.contains(from) || (event.key === ' ' && from.tagName === 'BUTTON')) return;
    const to = scrollKeyTarget(event.key, body);
    if (to === null) return;
    event.preventDefault();
    body.scrollTop = to;
  });
  return element;
}
