/**
 * M6.1 (docs/milestones/M6-UI.md §6): the quest marks, one 40 × 40 drawing for every place. The shape
 * alone tells the state, the colour only helps. `questMark` makes the SVG for the DOM (colours in
 * ledger.css, gradients of `gradients()`), `paintQuestMark` draws the same shapes on a canvas
 * (minimap, atlas, label textures). Own drawings, decorative.
 */
import type { QuestMarkKind } from '@ronnage/shared';
import { path, s } from './build';
import { LEAF, STEM, svg } from './drawings';

export { runningMark, type QuestMarkKind } from '@ronnage/shared';

/** How a part is painted; the SVG carries it as the class `qm__<ink>`. */
type Ink =
  | 'stem'
  | 'blade'
  | 'veins'
  | 'line-stem'
  | 'line-blade'
  | 'line-veins'
  | 'rune'
  | 'bud'
  | 'budline'
  | 'petal'
  | 'line-petal'
  | 'heart'
  | 'rays'
  | 'ring'
  | 'tick';

interface Part {
  d: string;
  ink: Ink;
  /** Placement: offset, scale and turn in degrees (in this order), then `origin` moved to 0. */
  at?: { x: number; y: number; scale?: number; turn?: number; origin?: readonly [number, number] };
}

const VEINS = 'M12 4.5V17M12 10.5L16.6 8.3M12 10.5L7.4 8.3M12 14.7L17.2 13M12 14.7L6.8 13';
/**
 * Small sizes: the lobes of the linden leaf would read as a heart, so the leaf is drawn slim, with a
 * stalk, one vein and a pointed tip, and hangs a little askew.
 */
const SMALL_LEAF =
  'M12.6 .8C15 4.8 19.4 8 19 13C18.7 16.6 15.6 19 12 19.2C8.4 19 5.3 16.6 5 13C4.6 8.4 9.6 5.4 12.6 .8Z';
const SMALL_STEM = 'M12 19C11.8 21 12.4 22.8 14.4 24.4';
const SMALL_VEIN = 'M12.4 5.4C12 9 12 14 12 19';
const SMALL_TILT = 20;
const PETAL = 'M0 0C3.8-2.2 4.6-6.6 0-10-4.6-6.6-3.8-2.2 0 0Z';
const circle = (r: number) => `M${-r} 0A${r} ${r} 0 1 1 ${r} 0A${r} ${r} 0 1 1 ${-r} 0Z`;

/** A leaf hanging tip down, so it also points at the person below. */
const hanging =
  (scale: number, dy: number, line = false) =>
  (small: boolean): Part[] => {
    const turn = small ? 180 + SMALL_TILT : 180;
    const at = { x: 20, y: 20 + dy, scale, turn, origin: [12, 11.5] } as const;
    return [
      { d: small ? SMALL_STEM : STEM, ink: line ? 'line-stem' : 'stem', at },
      { d: small ? SMALL_LEAF : LEAF, ink: line ? 'line-blade' : 'blade', at },
      { d: small ? SMALL_VEIN : VEINS, ink: line ? 'line-veins' : 'veins', at },
    ];
  };
const lozenge = (small: boolean): Part => ({
  d: small ? 'M20-2l5.6 7-5.6 7-5.6-7z' : 'M20 .8l4 5-4 5-4-5z',
  ink: 'rune',
});
const blossom = (ink: 'petal' | 'line-petal'): Part[] => [
  ...[0, 72, 144, 216, 288].map((turn): Part => ({
    d: PETAL,
    ink,
    at: { x: 20, y: 20, scale: 1.45, turn },
  })),
  { d: circle(2.6), ink: 'heart', at: { x: 20, y: 20, scale: 1.45 } },
];

const rays = Array.from({ length: 8 }, (_, index) => {
  const angle = (index * Math.PI) / 4;
  const at = (radius: number) =>
    `${(20 + radius * Math.cos(angle)).toFixed(2)} ${(20 + radius * Math.sin(angle)).toFixed(2)}`;
  return `M${at(16.2)}L${at(19)}`;
}).join('');

const shapes: Readonly<Record<QuestMarkKind, (small: boolean) => readonly Part[]>> = {
  main: (small) => [...hanging(1.35, 3)(small), lozenge(small)],
  main_run: (small) => [...hanging(1.25, 3.5, true)(small), lozenge(small)],
  side: hanging(1.35, 0),
  active: hanging(1.2, 0, true),
  soon: () => [
    { d: 'M0-11C5-7 6 2 0 11-6 2-5-7 0-11Z', ink: 'bud', at: { x: 20, y: 19 } },
    { d: 'M0 11V15M0-6V6', ink: 'budline', at: { x: 20, y: 19 } },
  ],
  daily: () => blossom('petal'),
  daily_run: () => blossom('line-petal'),
  ready: (small) => [
    { d: rays, ink: 'rays' },
    { d: circle(13.6), ink: 'ring', at: { x: 20, y: 20 } },
    ...hanging(0.92, -0.5)(small),
  ],
  done: (small) => [...hanging(1.35, 0)(small), { d: 'M12.5 20.5L18.2 26L28 14.5', ink: 'tick' }],
};
const drawn = new Map<string, readonly Part[]>();
function partsOf(kind: QuestMarkKind, small: boolean): readonly Part[] {
  const key = `${kind}:${small}`;
  let known = drawn.get(key);
  if (!known) drawn.set(key, (known = shapes[kind](small)));
  return known;
}

const transformOf = ({ x, y, scale = 1, turn = 0, origin = [0, 0] }: NonNullable<Part['at']>) =>
  `translate(${x} ${y}) scale(${scale}) rotate(${turn}) translate(${-origin[0]} ${-origin[1]})`;

/**
 * The mark as an SVG node (`.qm--<kind>`), 1.7em unless the sheet says otherwise; `small` = the
 * drawing for places up to `SMALL_MARK_PX`.
 */
export function questMark(kind: QuestMarkKind, small = false): SVGSVGElement {
  return svg(
    '0 0 40 40',
    `qm qm--${kind}${small ? ' qm--small' : ''}`,
    ...partsOf(kind, small).map(({ d, ink, at }) =>
      at
        ? s('g', { transform: transformOf(at) }, path(d, { class: `qm__${ink}` }))
        : path(d, { class: `qm__${ink}` }),
    ),
  );
}

/** R3: over whoever has a button of the own answer to teach now: the flame of the old lamp with a rune in it. No quest, so no leaf. */
export const lessonMark = (): SVGSVGElement =>
  svg(
    '0 0 40 40',
    'qm qm--lesson',
    path(
      'M20 2.5C22 9.5 31 14.5 31 24.5C31 32 26 37 20 37C14 37 9 32 9 24.5C9 19.5 12 16.5 13.6 12.6C14.6 15 15.8 16.2 17.4 16.8C16.6 12 17.4 7 20 2.5Z',
      { class: 'qm__blade' },
    ),
    path('M20 18.5l5 7-5 7-5-7z', { class: 'qm__rune' }),
  );

// --- canvas ---------------------------------------------------------------------------------------

interface Paint {
  fill?: string;
  stroke?: string;
  width?: number;
  alpha?: number;
}
const BLADE = { stroke: '#17110a', width: 1.1 };
const paints: Readonly<Record<Ink, Paint>> = {
  stem: { stroke: '#b98d3c', width: 1.6 },
  blade: { ...BLADE, fill: '#e6bf5c' },
  veins: { stroke: '#3a2a0a', width: 1.2, alpha: 0.8 },
  'line-stem': { stroke: '#e3dac4', width: 1.6 },
  'line-blade': { fill: 'rgb(12 12 13 / 72%)', stroke: '#e3dac4', width: 2 },
  'line-veins': { stroke: '#e3dac4', width: 1.2, alpha: 0.55 },
  rune: { fill: '#7fd8cf', stroke: '#0d2a28', width: 1.2 },
  bud: { fill: 'rgb(12 12 13 / 60%)', stroke: '#a8a08d', width: 2 },
  budline: { stroke: '#a8a08d', width: 1.8 },
  petal: { fill: '#8fe6dc', stroke: '#0d2a28', width: 0.9 },
  'line-petal': { fill: 'rgb(9 30 29 / 78%)', stroke: '#8fe6dc', width: 1.3 },
  heart: { fill: '#f1d68e', stroke: '#0d2a28', width: 0.9 },
  rays: { stroke: '#ffe39a', width: 2.6 },
  ring: { fill: 'rgb(34 25 8 / 92%)', stroke: '#f1d68e', width: 2.6 },
  tick: { stroke: '#f7f2dc', width: 4 },
};
/** Leaf colour of the kinds that are not gold. */
const LEAVES: Partial<Record<QuestMarkKind, string>> = { side: '#d9d6c6', done: '#7f9d4b' };
/** Outline of the running story quest. */
const STORY_LINE = '#f1cf78';
/** Small outlines are filled, too: on a map a dark leaf would be a hole. */
const SMALL_FILL: Partial<Record<QuestMarkKind, string>> = {
  main_run: '#765617',
  active: '#5b5748',
};
/** Up to this size the slim leaf is drawn. */
export const SMALL_MARK_PX = 22;

const outlines = new Map<string, Path2D>();
const outline = (d: string): Path2D => {
  let known = outlines.get(d);
  if (!known) outlines.set(d, (known = new Path2D(d)));
  return known;
};

/** Draws the mark centred on (x, y), `size` px wide, in the units of the context. */
export function paintQuestMark(
  context: CanvasRenderingContext2D,
  kind: QuestMarkKind,
  x: number,
  y: number,
  size: number,
): void {
  const small = size <= SMALL_MARK_PX;
  context.save();
  context.translate(x - size / 2, y - size / 2);
  context.scale(size / 40, size / 40);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  for (const { d, ink, at } of partsOf(kind, small)) {
    const { fill, width = 1, alpha = 1, ...paint } = paints[ink];
    const stroke = kind === 'main_run' && ink.startsWith('line-') ? STORY_LINE : paint.stroke;
    context.save();
    if (at) {
      const [ox, oy] = at.origin ?? [0, 0];
      context.translate(at.x, at.y);
      context.scale(at.scale ?? 1, at.scale ?? 1);
      context.rotate(((at.turn ?? 0) * Math.PI) / 180);
      context.translate(-ox, -oy);
    }
    context.globalAlpha *= alpha;
    if (fill !== undefined) {
      context.fillStyle =
        (ink === 'blade' && LEAVES[kind]) ||
        (small && ink === 'line-blade' && SMALL_FILL[kind]) ||
        fill;
      context.fill(outline(d));
    }
    if (stroke !== undefined) {
      context.strokeStyle = stroke;
      context.lineWidth = small && ink === 'line-blade' ? width * 1.3 : width;
      context.stroke(outline(d));
    }
    context.restore();
  }
  context.restore();
}
