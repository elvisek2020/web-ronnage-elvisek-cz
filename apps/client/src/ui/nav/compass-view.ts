/**
 * Compass ribbon DOM (docs/milestones/M4.5.md §7.2). Thin glue over `compassModel`: a fixed pool
 * of tick nodes and one node per marker, positioned with `style.left` (percent) and written only
 * when a value changed. Decorative for assistive tech as a whole (`role=img` with a label).
 */
import type { QuestMarkKind } from '@ronnage/shared';
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import { questMark } from '../ledger';
import {
  COMPASS_TICK_DEG,
  COMPASS_WINDOW_DEG,
  type CompassModel,
  type CompassMarkerId,
  type FriendMarkerId,
} from './compass-model';
import type { FriendPlace } from './friend-draw';

/** Distances below this are not shown under a marker (the player stands on it). */
const MIN_DISTANCE_SHOWN_M = 3;

interface MarkerNode {
  root: HTMLElement;
  distance: HTMLElement;
  text: string;
  left: string;
  edge: number;
}

export interface CompassView {
  readonly element: HTMLElement;
  update(model: CompassModel): void;
  /** `title` of a marker (town name, goal), '' for none. */
  setMarkerTitle(id: CompassMarkerId, title: string): void;
  /** M6.1: drawing of the `quest` marker; M4.18 `rare` = the star of a rare creature. */
  setQuestMark(kind: QuestMarkKind | 'rare'): void;
  /** D1: the own bond: colour, letter and name of the markers with these keys. */
  setFriends(friends: readonly FriendPlace[]): void;
}

/** D1: the marker of a friend. */
export const friendMarker = ({ key }: Pick<FriendPlace, 'key'>): FriendMarkerId => `friend:${key}`;

export function createCompassView(t: Translate): CompassView {
  const track = el('div', { className: 'nav-compass__track' });
  const tickCount = Math.floor(COMPASS_WINDOW_DEG / COMPASS_TICK_DEG) + 2;
  const ticks = Array.from({ length: tickCount }, () => {
    const node = el('span', { className: 'nav-compass__tick' });
    node.hidden = true;
    track.append(node);
    return { node, label: '', left: '', className: '' };
  });

  // Markers in their own layer: the tick track fades out at the edges, clamped markers must not.
  const markerLayer = el('div', { className: 'nav-compass__markers' });
  const markers = new Map<CompassMarkerId, MarkerNode>();
  const addMarker = (id: CompassMarkerId, look: string) => {
    const distance = el('span', { className: 'nav-compass__distance' });
    const root = el(
      'span',
      { className: `nav-compass__marker nav-compass__marker--${look}` },
      el('span', { className: 'nav-compass__glyph' }),
      distance,
    );
    root.hidden = true;
    markerLayer.append(root);
    const node: MarkerNode = { root, distance, text: '', left: '', edge: 0 };
    markers.set(id, node);
    return node;
  };
  for (const id of ['town', 'waystone', 'find', 'event', 'quest', 'route', 'target'] as const)
    addMarker(id, id);

  const element = el(
    'div',
    {
      className: 'nav-compass',
      attrs: { role: 'img', 'aria-label': t('ui.nav.compass_label') },
    },
    track,
    el('span', { className: 'nav-compass__notch', attrs: { 'aria-hidden': 'true' } }),
    markerLayer,
  );

  let questKind: QuestMarkKind | 'rare' | null = null;

  const percent = (offset: number) => `${(50 + offset * 50).toFixed(2)}%`;

  return {
    element,
    update(model) {
      ticks.forEach((slot, index) => {
        const tick = model.ticks[index];
        if (!tick) {
          slot.node.hidden = true;
          return;
        }
        slot.node.hidden = false;
        const left = percent(tick.offset);
        if (left !== slot.left) {
          slot.node.style.left = left;
          slot.left = left;
        }
        const className = `nav-compass__tick${tick.labelKey ? ' nav-compass__tick--label' : ''}${
          tick.major ? ' nav-compass__tick--major' : ''
        }`;
        if (className !== slot.className) {
          slot.node.className = className;
          slot.className = className;
        }
        const label = tick.labelKey ? t(tick.labelKey) : '';
        if (label !== slot.label) {
          slot.node.textContent = label;
          slot.label = label;
        }
      });

      const seen = new Set<CompassMarkerId>();
      for (const marker of model.markers) {
        const node = markers.get(marker.id);
        if (!node) continue;
        seen.add(marker.id);
        node.root.hidden = false;
        const left = percent(marker.offset);
        if (left !== node.left) {
          node.root.style.left = left;
          node.left = left;
        }
        if (marker.edge !== node.edge) {
          node.root.classList.toggle('nav-compass__marker--edge-left', marker.edge < 0);
          node.root.classList.toggle('nav-compass__marker--edge-right', marker.edge > 0);
          node.edge = marker.edge;
        }
        // D1: the disc whose metres stand there is the one that is seen.
        if (marker.id.startsWith('friend:'))
          node.root.classList.toggle('is-under', !marker.showDistance);
        const text =
          marker.showDistance && marker.distanceM >= MIN_DISTANCE_SHOWN_M
            ? t('ui.nav.distance', { meters: marker.distanceM })
            : '';
        if (text !== node.text) {
          node.distance.textContent = text;
          node.text = text;
        }
      }
      for (const [id, node] of markers) if (!seen.has(id)) node.root.hidden = true;
    },
    setQuestMark(kind) {
      if (kind === questKind) return;
      questKind = kind;
      markers
        .get('quest')
        ?.root.firstElementChild?.replaceChildren(
          kind === 'rare' ? el('span', { className: 'nav-compass__rare' }) : questMark(kind, true),
        );
    },
    setFriends(friends) {
      const wanted = new Set<string>(friends.map(friendMarker));
      for (const [id, { root }] of markers) {
        if (!id.startsWith('friend:') || wanted.has(id)) continue;
        root.remove();
        markers.delete(id);
      }
      for (const friend of friends) {
        const id = friendMarker(friend);
        const { root } = markers.get(id) ?? addMarker(id, 'friend');
        root.title = friend.label;
        root.style.setProperty('--seat', friend.color);
        const glyph = root.firstElementChild;
        if (glyph && glyph.textContent !== friend.sign) glyph.textContent = friend.sign;
      }
    },
    setMarkerTitle(id, title) {
      const node = markers.get(id);
      if (!node) return;
      if (title) node.root.title = title;
      else node.root.removeAttribute('title');
    },
  };
}
