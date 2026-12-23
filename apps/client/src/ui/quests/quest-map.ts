/**
 * M6.1 (docs/milestones/M6-UI.md §10): the small map of the window „Úkoly“: one `<img>` of the painted
 * atlas shifted by custom properties, the target circle, its mark and the own arrow; below it the
 * place and the way there. The frame is there from the start: until the atlas is painted it is blank
 * parchment with the mark in the middle, so nothing jumps when the picture comes.
 */
import type { QuestMarkKind } from '@ronnage/shared';
import type { Translate } from '../../i18n/translator';
import { mapWindow } from '../../quests/journal-model';
import type { AtlasThumbnailSource, QuestTarget } from '../../quests/contracts';
import { directionTo, distanceText, isHere, metresTo } from '../../quests/quest-target';
import type { QuestWords } from '../../quests/quest-text';
import { whenDecoded } from '../art-icon';
import { bindShort, h, lineIcon, questMark, setText, setVars } from '../ledger';

/** Radius drawn around a person or a stone (m). */
const POINT_RADIUS_M = 12;

export interface SelfPose {
  x: number;
  z: number;
  /** Radians, 0 = +z, a quarter turn = +x. */
  heading: number;
}

export interface QuestMap {
  readonly element: HTMLElement;
  /** Own position moved, or the picture may be ready now (asked twice a second). */
  update(target: QuestTarget | null, self: SelfPose | null): void;
}

const percent = (value: number): string => `${(value * 100).toFixed(2)}%`;

/** „Kotlina · 210 m na východ“. */
export function wayText(
  target: QuestTarget,
  self: SelfPose | null,
  words: QuestWords,
  t: Translate,
): { place: string; way: string } {
  const place = target.label === '' ? words.place(target) : target.label;
  if (!self) return { place, way: '' };
  const metres = metresTo(target, self);
  const far = distanceText(metres, t);
  return {
    place,
    way: isHere(metres) ? far : `${far} ${t(`ui.quests.dir.${directionTo(target, self)}`)}`,
  };
}

export function createQuestMap(options: {
  t: Translate;
  words: QuestWords;
  thumbnail: AtlasThumbnailSource;
  mark: QuestMarkKind;
}): QuestMap {
  const { t, words, thumbnail } = options;
  const image = h('img', '', { alt: '', draggable: 'false' });
  const area = h('span', 'jr-map__area');
  const mark = h('span', 'jr-map__mark', {}, questMark(options.mark));
  const me = h('span', 'jr-map__me', {}, lineIcon('pointer'));
  const view = h('div', 'jr-map__view', { 'aria-hidden': true }, image, area, mark, me);
  const wait = () => {
    view.classList.add('is-blank');
    area.hidden = true;
    me.hidden = true;
    setVars(view, { '--x': '50%', '--y': '50%' });
  };
  wait();
  const place = h('b', '');
  const way = h('span', 'jr-map__way');
  const dot = h('span', 'jr-map__dot', { 'aria-hidden': true }, ' · ');
  const element = h(
    'figure',
    'jr-map',
    {},
    view,
    h('figcaption', '', {}, lineIcon('pin'), h('span', '', {}, place, dot, way)),
  );
  image.addEventListener('load', () => whenDecoded(image, () => view.classList.remove('is-blank')));
  image.addEventListener('error', wait);

  return {
    element,
    update(target, self) {
      element.hidden = target === null;
      if (!target) return;
      const text = wayText(target, self, words, t);
      setText(place, bindShort(text.place));
      setText(way, text.way);
      dot.hidden = text.way === '';
      const picture = thumbnail();
      if (!picture) return;
      if (image.getAttribute('src') !== picture.url) image.src = picture.url;
      const { clientWidth: width, clientHeight: height } = view;
      if (width === 0 || height === 0) return;
      const { area: shape } = target;
      const radius =
        shape?.shape === 'circle'
          ? shape.radius
          : shape
            ? Math.max(shape.width, shape.depth) / 2
            : POINT_RADIUS_M;
      const shown = mapWindow({ ...target, radius }, self, width / height, picture);
      const rect =
        shape?.shape === 'rect'
          ? shape
          : { x: target.x - radius, z: target.z - radius, width: radius * 2, depth: radius * 2 };
      area.hidden = shape === null;
      area.classList.toggle('is-round', shape?.shape === 'circle');
      setVars(view, {
        '--img-w': percent(picture.widthM / shown.width),
        '--img-h': percent(picture.depthM / shown.depth),
        '--img-x': percent(-shown.x / shown.width),
        '--img-y': percent(-shown.z / shown.depth),
        '--area-x': percent((rect.x - shown.x) / shown.width),
        '--area-y': percent((rect.z - shown.z) / shown.depth),
        '--area-w': percent(rect.width / shown.width),
        '--area-h': percent(rect.depth / shown.depth),
        '--x': percent((target.x - shown.x) / shown.width),
        '--y': percent((target.z - shown.z) / shown.depth),
      });
      const inside =
        self !== null &&
        self.x >= shown.x &&
        self.x <= shown.x + shown.width &&
        self.z >= shown.z &&
        self.z <= shown.z + shown.depth;
      me.hidden = !inside;
      if (!inside) return;
      setVars(me, {
        '--x': percent((self.x - shown.x) / shown.width),
        '--y': percent((self.z - shown.z) / shown.depth),
        '--turn': `${Math.round(180 - (self.heading * 180) / Math.PI)}deg`,
      });
    },
  };
}
