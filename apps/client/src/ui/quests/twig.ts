/**
 * M6.1 (docs/milestones/M6-UI.md §10): the chapters of the story as a linden twig, one leaf per chapter
 * from the data (works for three to ten). Finished and reached chapters are buttons that show their
 * quests; later ones are an outline with the level they start at.
 */
import type { Translate } from '../../i18n/translator';
import type { ChapterView } from '../../quests/journal-model';
import { h, leaf, path, s, setKids, setVars } from '../ledger';

const UP = 'M0 20C30 20 34 14 50 14S70 20 100 20';
const DOWN = 'M0 20C30 20 34 26 50 26S70 20 100 20';
const line = (d: string) => path(d, { 'vector-effect': 'non-scaling-stroke' });

export interface Twig {
  readonly element: HTMLElement;
  update(chapters: readonly ChapterView[], shown: string | null): void;
}

export function createTwig(t: Translate, pick: (chapterId: string) => void): Twig {
  const element = h('ol', 'twig', { 'aria-label': t('ui.quests.tab.main') });
  let drawn = '';

  const step = (chapter: ChapterView, index: number, shown: boolean): HTMLElement => {
    const { state } = chapter;
    const low = index % 2 === 1;
    const later = state === 'later';
    const title = `${t('ui.quests.chapter', { n: chapter.number })} · ${
      later ? t('ui.quests.chapter_unknown') : chapter.name
    }`;
    const look = state === 'done' ? 'green' : state === 'now' ? 'gold' : undefined;
    const kids = [
      s(
        'svg',
        {
          viewBox: '0 0 100 40',
          preserveAspectRatio: 'none',
          class: 'twig__stem',
          'aria-hidden': 'true',
        },
        line(low ? DOWN : UP),
        line(low ? 'M50 26C52 31 51 34 50 38' : 'M50 14C48 9 49 6 50 2'),
      ),
      h('span', 'twig__leaf', { 'aria-hidden': true }, leaf(look)),
      h(
        'span',
        'twig__name',
        {},
        later ? t('ui.quests.chapter_from', { level: chapter.level }) : chapter.name,
      ),
    ];
    const className = `twig__step twig__step--${state} ${low ? 'twig__step--low' : ''}`;
    if (later) return h('li', className, { title }, ...kids);
    const button = h(
      'button',
      'twig__button',
      { type: 'button', title, 'aria-label': title, 'aria-pressed': shown },
      ...kids,
    );
    button.addEventListener('click', () => pick(chapter.id));
    return h('li', className, {}, button);
  };

  return {
    element,
    update(chapters, shown) {
      const key = JSON.stringify([chapters, shown]);
      if (key === drawn) return;
      drawn = key;
      const focused = element.contains(document.activeElement);
      setVars(element, { '--steps': chapters.length });
      setKids(
        element,
        chapters.map((chapter, index) => step(chapter, index, chapter.id === shown)),
      );
      if (focused) element.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    },
  };
}
