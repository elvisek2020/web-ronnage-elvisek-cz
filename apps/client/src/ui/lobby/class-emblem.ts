/**
 * M4.14 (docs/milestones/M4.14.md §5.2): the round class emblem of the lobby cards: a sword or a
 * staff (`attackStyleOf`, the same rule as the attack slot of the action bar) in the class colour.
 * Decorative: the class name always stands next to it as text.
 */
import { renderCatalog } from '../../render/assets/catalog';
import { safeColor } from '../../util/color';
import { attackStyleOf } from '../action-bar';
import { el } from '../dom';
import { icon } from '../icons';

export function classEmblem(classId: string, color: string | undefined): HTMLSpanElement {
  const style = attackStyleOf(classId, renderCatalog()?.classes);
  const emblem = el(
    'span',
    { className: 'class-emblem', attrs: { 'aria-hidden': 'true' } },
    icon(style === 'cast' ? 'staff' : 'sword', 'icon class-emblem__icon'),
  );
  // CSSOM from script is allowed by the CSP (no inline style attribute in markup).
  emblem.style.setProperty('--class-color', safeColor(color));
  return emblem;
}
