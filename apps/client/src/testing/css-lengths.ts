/**
 * Lengths of the HUD as its sheets work them out (tests only): the custom properties of rules with a given selector, later ones over
 * earlier ones, and the value of an expression in local px on a page of a given size. It knows `calc`, `min`, `max`, `clamp`,
 * `var`, px and `100vw` / `100vh` / `100dvh`; steps like `--cluster-stacked` are lengths of 0px or 1px and come out as 0 or 1.
 */
import { readFileSync } from 'node:fs';

export interface SheetPage {
  readonly width: number;
  readonly height: number;
  /** `--ui-scale` */
  readonly scale?: number;
  /** What the tablet keeps at the bottom, px of the screen. */
  readonly safe?: number;
  /** What a phone on its side keeps left and right. */
  readonly sides?: number;
}

const read = (file: string): string =>
  readFileSync(new URL(`../ui/${file}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The body of every rule with exactly this selector; `media` = inside this media query, else outside of all. */
export function rulesOf(file: string, selector: string, media: string | null = null): string {
  let css = read(file);
  if (media === null) css = css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '');
  else {
    // A sheet may have several of them.
    const bodies = css.split(`@media ${media} {`).slice(1);
    if (bodies.length === 0) throw new Error(`${file}: no @media ${media}`);
    css = bodies.map((body) => body.slice(0, body.indexOf('\n}'))).join('\n');
  }
  const wanted = selector.replace(/\s+/g, ' ');
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, head = '']) => head.trim().replace(/\s+/g, ' ') === wanted)
    .map(([, , body = '']) => body)
    .join('\n');
}

export const tokensOf = (...bodies: readonly string[]): Map<string, string> =>
  new Map(
    bodies.flatMap((body) =>
      [...body.matchAll(/(--[\w-]+):([^;]+);/g)].map(
        ([, name = '', value = '']) => [name, value.trim()] as const,
      ),
    ),
  );

/** Reads `text` in local px of the page. */
export function lengthOf(text: string, tokens: ReadonlyMap<string, string>, page: SheetPage) {
  const { width, height, scale = 1, safe = 0, sides = 0 } = page;
  const given = new Map([
    ['--ui-scale', scale],
    ['--safe-b', safe / scale],
    ['--safe-t', 0],
    ['--safe-l', sides / scale],
    ['--safe-r', sides / scale],
  ]);
  const known = new Map<string, number>();
  const parts = (source: string) =>
    source.match(/--[\w-]+|(?:\d*\.)?\d+(?:px|vw|d?vh)?|[a-z]+\(|[-+*/(),]/g) ?? [];
  const read = (source: string): number => {
    const queue = parts(source);
    let at = 0;
    const list = (): number[] => {
      const values = [sum()];
      while (queue[at] === ',') {
        at++;
        values.push(sum());
      }
      at++; // the bracket
      return values;
    };
    const one = (): number => {
      const token = queue[at++] ?? '';
      if (token === '-') return -one();
      if (token === 'var(') {
        const name = queue[at++] ?? '';
        const fallback = queue[at] === ',' ? (at++, sum()) : undefined;
        at++;
        return valueOf(name) ?? fallback ?? Number.NaN;
      }
      if (token === '(' || token === 'calc(') return list()[0] ?? Number.NaN;
      if (token === 'min(') return Math.min(...list());
      if (token === 'max(') return Math.max(...list());
      if (token === 'clamp(') {
        const [least = 0, value = 0, most = 0] = list();
        return Math.max(least, Math.min(value, most));
      }
      const number = Number.parseFloat(token);
      if (token.endsWith('vw')) return (number / 100) * width;
      if (token.endsWith('vh')) return (number / 100) * height;
      return number;
    };
    const product = (): number => {
      let value = one();
      while (queue[at] === '*' || queue[at] === '/')
        value = queue[at++] === '*' ? value * one() : value / one();
      return value;
    };
    const sum = (): number => {
      let value = product();
      while (queue[at] === '+' || queue[at] === '-')
        value = queue[at++] === '+' ? value + product() : value - product();
      return value;
    };
    return sum();
  };
  const valueOf = (name: string): number | undefined => {
    const fixed = given.get(name) ?? known.get(name);
    if (fixed !== undefined) return fixed;
    const source = tokens.get(name);
    if (source === undefined) return undefined;
    const value = read(source);
    known.set(name, value);
    return value;
  };
  const value = read(text);
  if (!Number.isFinite(value)) throw new Error(`cannot read ${text}`);
  return value;
}
