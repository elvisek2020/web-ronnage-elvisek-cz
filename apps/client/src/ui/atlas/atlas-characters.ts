/**
 * Players and bots on the atlas of staff (ADR 0062 addendum, docs/modules/client-world-map.md): the look of
 * their marks, the names beside real players, who is under the pointer, and their part of the legend. Where
 * they stand says `admin/staff-map.ts`. `atlas.ts` only calls this file.
 */
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import { drawMapText, drawMark } from '../nav/draw';
import type { MarkStyle } from '../nav/marks';
import { BOT_COLOR, PLAYER_COLOR } from '../nav/palette';
import {
  besideBox,
  clearBox,
  freeBox,
  overlapOf,
  type LabelBox,
  type LabelSide,
} from './atlas-label-layout';
import type { AtlasCharacter } from './types';

/** A character at its place on the screen (px of the viewport). */
export interface PlacedCharacter {
  readonly character: AtlasCharacter;
  readonly sx: number;
  readonly sy: number;
}

/** Hit radius of a mark (px) and how many characters one bubble names. */
const HIT_PX = 11;
const MAX_NAMED = 4;
const NAME_PX = 12;
/** Paler than the mark: letters need more light than a dot. */
const NAME_COLOR = '#d3e8ff';
/** In a tight spot this share of a name may be covered; beyond it the bubble has to do. */
const COVERED_SHARE = 0.3;
const NAME_SIDES: readonly LabelSide[] = ['right', 'left', 'above', 'below'];

export const characterStyle = ({ bot, dead, ring }: AtlasCharacter): MarkStyle => ({
  shape: 'diamond',
  color: bot ? BOT_COLOR : PLAYER_COLOR,
  faded: dead,
  ring,
  ...(bot ? { small: true } : {}),
});

export const characterSize = (zoom: number): number => 6 + Math.min(1.5, zoom * 0.3);

/** Who stands under the pointer: real players first, then the nearest; a crowd is cut off. */
export function charactersAt(
  placed: readonly PlacedCharacter[],
  sx: number,
  sy: number,
): AtlasCharacter[] {
  return placed
    .map(({ character, ...at }) => ({ character, far: Math.hypot(at.sx - sx, at.sy - sy) }))
    .filter(({ far }) => far <= HIT_PX)
    .sort((a, b) => Number(a.character.bot) - Number(b.character.bot) || a.far - b.far)
    .slice(0, MAX_NAMED)
    .map(({ character }) => character);
}

/**
 * Places the names of real players beside their marks: clear of other marks and names (in a tight spot at
 * least readable), never cut by the frame. A name without room is left out (the bubble has it). `sides` remembers the side of every name, so
 * it does not jump while there is room where it is.
 */
export function placeNames(
  players: readonly PlacedCharacter[],
  widthOf: (name: string) => number,
  options: {
    readonly markPx: number;
    /** What no name may cover (the own arrow). */
    readonly taken: readonly LabelBox[];
    /** What it leaves free while another side has room (names of places). */
    readonly avoid?: readonly LabelBox[];
    readonly frame: { readonly width: number; readonly height: number };
    readonly sides: Map<number, LabelSide>;
  },
): { name: string; box: LabelBox }[] {
  const { markPx, avoid = [], frame, sides } = options;
  const signs = players.map(({ sx, sy }) => ({ x: sx, y: sy, hw: markPx, hh: markPx }));
  const taken = [...options.taken, ...signs];
  const isInside = ({ x, y, hw, hh }: LabelBox) =>
    x - hw >= 0 && y - hh >= 0 && x + hw <= frame.width && y + hh <= frame.height;
  const names: { name: string; box: LabelBox }[] = [];
  players.forEach(({ character: { id, name } }, i) => {
    const sign = signs[i] as LabelBox;
    if (!isInside({ ...sign, hw: 0, hh: 0 })) return;
    const size = { hw: widthOf(name) / 2 + 2, hh: NAME_PX / 2 + 1 };
    const last = sides.get(id);
    const order = last ? [last, ...NAME_SIDES.filter((side) => side !== last)] : NAME_SIDES;
    const options = order
      .map((side) => ({ side, box: besideBox(sign, size, side) }))
      .filter(({ box }) => isInside(box));
    if (options.length === 0) return;
    const boxes = options.map((option) => option.box);
    const box = clearBox(boxes, [...taken, ...avoid]) ?? freeBox(boxes, taken);
    const covered = taken.reduce((sum, other) => sum + overlapOf(box, other), 0);
    if (covered > COVERED_SHARE * 4 * size.hw * size.hh) return;
    const side = options.find((option) => option.box === box)?.side;
    if (side) sides.set(id, side);
    taken.push(box);
    names.push({ name, box });
  });
  return names;
}

/** One line of the bubble: the mark, the name, the level, and whether the game plays it. */
export function characterLine(t: Translate, { name, level, bot }: AtlasCharacter): HTMLElement {
  return el(
    'span',
    { className: 'world-atlas__tooltip-person' },
    swatch(bot),
    el(
      'span',
      { className: 'world-atlas__tooltip-who' },
      el('b', { text: name }),
      el('span', {
        className: 'world-atlas__tooltip-role',
        text: t('ui.staff_map.level', { level }),
      }),
      bot
        ? el('span', { className: 'world-atlas__tooltip-role', text: t('ui.staff_map.bot') })
        : null,
    ),
  );
}

const swatch = (bot: boolean) =>
  el('span', {
    className: `world-atlas__swatch world-atlas__swatch--${bot ? 'bot' : 'player'}`,
    attrs: { 'aria-hidden': 'true' },
  });

/** Switch „Pocestní“ of the legend, kept on this device. */
export interface BotsSwitch {
  get(): boolean;
  set(on: boolean): void;
}

/** Everything the atlas keeps for the characters: their marks, names, bubble and legend. */
export class AtlasCharacters {
  /** Entries of the legend, hidden until `setShown(true)`. */
  readonly legend: readonly HTMLElement[];
  private readonly box = el('input', { attrs: { type: 'checkbox' } });
  private list: readonly AtlasCharacter[] = [];
  private readonly widths = new Map<string, number>();
  private readonly sides = new Map<number, LabelSide>();

  constructor(
    private readonly t: Translate,
    private readonly botsSwitch: BotsSwitch | undefined,
    private readonly toScreen: (x: number, z: number) => { sx: number; sy: number },
  ) {
    const entry = (bot: boolean, key: string) =>
      el(
        'li',
        { className: 'world-atlas__legend-item' },
        swatch(bot),
        el('span', { text: t(key) }),
      );
    this.legend = [
      entry(false, 'ui.staff_map.player'),
      entry(true, 'ui.staff_map.bot'),
      el(
        'li',
        { className: 'world-atlas__legend-item world-atlas__legend-item--wide' },
        el(
          'label',
          { className: 'world-atlas__easy' },
          this.box,
          el('span', { text: t('ui.staff_map.show_bots') }),
        ),
      ),
    ];
    this.box.addEventListener('change', () => this.botsSwitch?.set(this.box.checked));
    this.setShown(false);
    this.set([]);
  }

  setShown(shown: boolean): void {
    for (const item of this.legend) item.hidden = !shown;
  }

  set(list: readonly AtlasCharacter[]): void {
    this.list = list;
    this.box.checked = this.botsSwitch?.get() ?? true;
    if (this.sides.size > list.length) {
      const here = new Set(list.map(({ id }) => id));
      for (const id of this.sides.keys()) if (!here.has(id)) this.sides.delete(id);
    }
  }

  private placed(): PlacedCharacter[] {
    return this.list.map((character) => ({
      character,
      ...this.toScreen(character.x, character.z),
    }));
  }

  at(sx: number, sy: number): AtlasCharacter[] {
    return this.list.length === 0 ? [] : charactersAt(this.placed(), sx, sy);
  }

  lines(characters: readonly AtlasCharacter[]): HTMLElement[] {
    return characters.map((character) => characterLine(this.t, character));
  }

  /** Bots lie under the stones and people of the map; players (`names`) over the names of places. */
  draw(
    ctx: CanvasRenderingContext2D,
    zoom: number,
    frame: { readonly width: number; readonly height: number },
    players?: { readonly taken: readonly LabelBox[]; readonly avoid: readonly LabelBox[] },
  ): void {
    if (this.list.length === 0) return;
    const size = characterSize(zoom);
    const placed = this.placed().filter(
      ({ character, sx, sy }) =>
        character.bot === !players &&
        Math.min(sx, sy) > -10 &&
        sx < frame.width + 10 &&
        sy < frame.height + 10,
    );
    for (const { character, sx, sy } of placed) {
      drawMark(ctx, sx, sy, characterStyle(character), size);
    }
    if (!players) return;
    const names = placeNames(placed, (name) => this.widthOf(ctx, name), {
      markPx: size + 1,
      ...players,
      frame,
      sides: this.sides,
    });
    for (const { name, box } of names) drawMapText(ctx, name, box.x, box.y, NAME_COLOR, NAME_PX);
  }

  private widthOf(ctx: CanvasRenderingContext2D, name: string): number {
    let width = this.widths.get(name);
    if (width === undefined) {
      ctx.save();
      ctx.font = `700 ${NAME_PX}px system-ui, sans-serif`;
      width = ctx.measureText(name).width;
      ctx.restore();
      this.widths.set(name, width);
    }
    return width;
  }
}
