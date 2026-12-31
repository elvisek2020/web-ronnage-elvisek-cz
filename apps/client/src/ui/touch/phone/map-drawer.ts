/**
 * The map of a phone (docs/modules/client-phone.md „Mapa“): the painting has the whole page, and what stands beside it on a tablet lies in
 * a drawer over its right side. Used by ui/atlas/atlas.ts only in the phone mode; the sheet is phone-map.css.
 */
import type { Translate } from '../../../i18n/translator';
import { button } from '../../dom';

/** An opening map is at least this near (px per metre): a town takes most of the height, so its signs stand beside each other. */
export const PHONE_MAP_PX_PER_M = 1.5;
/** From here on people are drawn; further away a town would be one heap of signs. */
export const PHONE_MAP_PEOPLE_PX_PER_M = 0.6;
/** The whole zone is half as large as on a tablet, so one can go twice as near. */
export const PHONE_MAP_MAX_ZOOM = 16;
/** „Ukázat na mapě“ comes this near at most. */
export const PHONE_MAP_PLACE_ZOOM = 8;

export interface MapDrawer {
  readonly button: HTMLButtonElement;
  show(open: boolean): void;
}

/** `side` = the stones, the quests and the legend. */
export function mapDrawer(t: Translate, side: HTMLElement): MapDrawer {
  let open = false;
  const toggle = button(
    t('ui.phone.map_list'),
    () => show(!open),
    'button button--small phone-map-list',
  );
  function show(next: boolean) {
    open = next;
    side.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }
  show(false);
  return { button: toggle, show };
}
