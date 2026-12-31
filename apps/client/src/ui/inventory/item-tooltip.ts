/**
 * M5 (docs/milestones/M5.md §10.2, §10.3): the item tooltip of the character window, rendered from
 * a `TooltipView` (inventory/tooltip-model.ts). Text through `textContent` only; colours through
 * CSS custom properties set from script (CSP: no inline style attributes in markup).
 */
import type { Translate } from '../../i18n/translator';
import type { GearSetView, TooltipText, TooltipView } from '../../inventory/tooltip-model';
import { isPhoneMode } from '../../input/phone-mode';
import { itemArt } from '../art-icon';
import { el } from '../dom';
import { renderGearSet, renderGearSetChanges } from './gear-set-view';

function text(t: Translate, line: TooltipText): string {
  return t(line.i18nKey, line.params);
}

/** The tooltip content for one item. */
export function renderTooltip(view: TooltipView, t: Translate): HTMLElement {
  const name = el('p', { className: 'item-tooltip__name', text: t(view.nameKey) });
  name.style.setProperty('--rarity-color', view.color);
  const meta = el(
    'p',
    { className: 'item-tooltip__meta' },
    el('span', { className: 'item-tooltip__rarity', text: t(view.rarityKey) }),
    el('span', { text: ' · ' }),
    el('span', { text: t(view.typeKey) }),
    view.slotKey ? el('span', { text: ` · ${t(view.slotKey)}` }) : null,
  );
  meta.querySelector('.item-tooltip__rarity')?.setAttribute('data-rarity', view.rarityKey);
  const art = el('span', { className: 'item-tooltip__icon' }, itemArt(view.itemId, view.icon));
  art.style.setProperty('--rarity-color', view.color);
  const head = el('div', { className: 'item-tooltip__head' }, art, el('div', {}, name, meta));
  const parts: Array<HTMLElement | null> = [head];
  if (view.equipped) {
    parts.push(el('p', { className: 'item-tooltip__equipped', text: t('ui.inventory.equipped') }));
  }
  if (view.qty) parts.push(el('p', { className: 'item-tooltip__qty', text: text(t, view.qty) }));
  if (view.stats.length > 0) {
    parts.push(
      el(
        'ul',
        { className: 'item-tooltip__stats' },
        ...view.stats.map((stat) =>
          el(
            'li',
            { className: 'item-tooltip__stat' },
            el('span', { className: 'item-tooltip__stat-label', text: t(stat.labelKey) }),
            el('span', { className: 'item-tooltip__stat-value', text: text(t, stat.value) }),
          ),
        ),
      ),
    );
  }
  if (view.buckle !== null) {
    parts.push(el('p', { className: 'item-tooltip__buckle', text: view.buckle }));
  }
  if (view.use) parts.push(el('p', { className: 'item-tooltip__use', text: text(t, view.use) }));
  if (view.comparison) {
    const compare = el(
      'div',
      { className: 'item-tooltip__compare' },
      el('p', { className: 'item-tooltip__compare-title', text: t('ui.inventory.compare_title') }),
    );
    if (view.comparison.nothing) {
      compare.append(
        el('p', { className: 'item-tooltip__muted', text: t('ui.inventory.compare_nothing') }),
      );
    }
    if (view.comparison.lines.length > 0) {
      compare.append(
        el(
          'ul',
          { className: 'item-tooltip__stats' },
          ...view.comparison.lines.map((line) =>
            el(
              'li',
              { className: `item-tooltip__stat item-tooltip__delta--${line.direction}` },
              el('span', { className: 'item-tooltip__stat-label', text: t(line.labelKey) }),
              el('span', { className: 'item-tooltip__stat-value', text: text(t, line.value) }),
            ),
          ),
        ),
      );
    }
    parts.push(compare);
  }
  parts.push(...renderGearSetChanges(view.setChanges, t));
  for (const requirement of view.requirements) {
    parts.push(
      el('p', {
        className: `item-tooltip__req${requirement.met ? '' : ' item-tooltip__req--unmet'}`,
        text: text(t, requirement),
      }),
    );
  }
  if (view.descriptionKey) {
    parts.push(el('p', { className: 'item-tooltip__desc', text: t(view.descriptionKey) }));
  }
  if (view.set) parts.push(renderGearSet(view.set, t));
  return el('div', { className: 'item-tooltip__body' }, ...parts);
}

/** Width of a tooltip that lies over a column of this width: its own 280 px, in a slim column a little wider than it. Pure. */
export const tooltipWidthOver = (columnPx: number): number =>
  Math.min(280, Math.max(220, columnPx + 16));
/** On a phone it is the column itself: the places of the gear are right beside it. Pure. */
export const phoneTooltipWidthOver = (columnPx: number): number => Math.min(280, columnPx + 6);

export interface TooltipHost {
  readonly element: HTMLElement;
  /** Shows `view` next to `anchor` (inside the host's positioned container). */
  show(view: TooltipView, anchor: HTMLElement): void;
  /** R2.4: a set of clothes instead of one item, next to `anchor`, or over the column `over` for a finger. */
  showSet(view: GearSetView, anchor: HTMLElement, over: HTMLElement | null): void;
  /** M6.7: shows `view` over the column `over`, from its upper edge down (a finger would lie on a neighbour of the thing). */
  showOver(view: TooltipView, anchor: HTMLElement, over: HTMLElement): void;
  hide(): void;
  readonly shownFor: HTMLElement | null;
}

/**
 * A floating tooltip inside `container` (position: relative). Placed right of the anchor, or left
 * of it when there is no room, clamped vertically.
 */
export function createTooltipHost(container: HTMLElement, t: Translate): TooltipHost {
  const element = el('div', { className: 'item-tooltip', attrs: { role: 'tooltip' } });
  element.hidden = true;
  container.append(element);
  let shownFor: HTMLElement | null = null;

  /** What the room and the shown tooltip measure, in the container's own (UI-scaled) units. */
  const measure = (node: HTMLElement) => {
    const box = container.getBoundingClientRect();
    const at = node.getBoundingClientRect();
    // Client rects are in screen pixels.
    const scale = container.offsetWidth > 0 ? box.width / container.offsetWidth : 1;
    return {
      left: (at.left - box.left) / scale,
      right: (at.right - box.left) / scale,
      top: (at.top - box.top) / scale,
      roomWidth: box.width / scale,
      roomHeight: box.height / scale,
    };
  };
  const place = (left: number, top: number) => {
    element.style.left = `${Math.max(0, left)}px`;
    element.style.top = `${top}px`;
  };

  const showBeside = (content: HTMLElement, anchor: HTMLElement) => {
    shownFor = anchor;
    element.replaceChildren(content);
    element.style.width = '';
    element.hidden = false;
    const at = measure(anchor);
    const width = element.offsetWidth;
    const gap = 8;
    let left = at.right + gap;
    if (left + width > at.roomWidth) left = at.left - gap - width;
    place(left, Math.max(0, Math.min(at.top, at.roomHeight - element.offsetHeight)));
  };
  const showOver = (content: HTMLElement, anchor: HTMLElement, over: HTMLElement) => {
    shownFor = anchor;
    element.replaceChildren(content);
    const at = measure(over);
    const column = at.right - at.left;
    const width = isPhoneMode() ? phoneTooltipWidthOver(column) : tooltipWidthOver(column);
    element.style.width = `${width}px`;
    element.hidden = false;
    place(
      (at.left + at.right - width) / 2,
      Math.max(0, Math.min(at.top, at.roomHeight - element.offsetHeight)),
    );
  };

  return {
    element,
    get shownFor() {
      return shownFor;
    },
    show: (view, anchor) => showBeside(renderTooltip(view, t), anchor),
    showSet(view, anchor, over) {
      const content = el('div', { className: 'item-tooltip__body' }, renderGearSet(view, t));
      if (over) showOver(content, anchor, over);
      else showBeside(content, anchor);
    },
    showOver: (view, anchor, over) => showOver(renderTooltip(view, t), anchor, over),
    hide() {
      shownFor = null;
      element.hidden = true;
      element.replaceChildren();
    },
  };
}
