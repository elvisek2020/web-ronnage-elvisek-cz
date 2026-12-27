/** Pure sums with `#rrggbb` colours. */

/** Multiplies two colours channel by channel (tint over a base colour). */
export function multiplyColors(a: string, b: string): string {
  const parse = (hex: string): [number, number, number] => {
    const value = /^#[0-9a-f]{6}$/i.test(hex) ? Number.parseInt(hex.slice(1), 16) : 0xffffff;
    return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
  };
  const [ar, ag, ab] = parse(a);
  const [br, bg, bb] = parse(b);
  const channel = (x: number, y: number) =>
    Math.round((x * y) / 255)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(ar, br)}${channel(ag, bg)}${channel(ab, bb)}`;
}
