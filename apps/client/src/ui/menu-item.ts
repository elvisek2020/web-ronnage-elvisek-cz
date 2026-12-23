import { el } from './dom';
import { icon, type IconName } from './icons';

/** One big icon + label button (title menu, game menu). */
export function menuItem(
  label: string,
  iconName: IconName,
  onClick: () => void,
  primary = false,
): HTMLButtonElement {
  const item = el(
    'button',
    {
      className: primary ? 'menu-item menu-item--primary' : 'menu-item',
      attrs: { type: 'button' },
    },
    icon(iconName, 'icon menu-item__icon'),
    el('span', { className: 'menu-item__label', text: label }),
  );
  item.addEventListener('click', () => {
    // Safari does not focus a clicked button; a dialog opened from here returns the focus to it.
    item.focus();
    onClick();
  });
  return item;
}
