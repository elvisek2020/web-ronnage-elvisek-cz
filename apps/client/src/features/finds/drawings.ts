/**
 * P1 (docs/modules/client-finds.md): the sixteen finds as small drawings for the card and the window of the shelf. Own work, vector, three tones each:
 * `body`, `dark` and `light` of finds.css. Nothing to download; painted icons may come later (docs/milestones/T1.md §7.3).
 */
import { path, s } from '../../ui/ledger';

type Tone = 'body' | 'dark' | 'light' | 'red' | 'glass' | 'metal';
type Piece = readonly [tone: Tone, d: string];
const disc = (x: number, y: number, r: number) =>
  `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const heart = (x: number, y: number) =>
  `M${x} ${y + 3}l-3.2-3.2a2 2 0 0 1 3.2-2.3a2 2 0 0 1 3.2 2.3Z`;

export const FIND_DRAWINGS: Readonly<Record<string, readonly Piece[]>> = {
  chair_half: [
    ['dark', 'M13 5h4v39h-4ZM32 5h4v30l-2 9h-3Z'],
    ['body', 'M17 9h15v4H17ZM17 17h15v4H17Z'],
    ['light', 'M15 26h21l3 3-4 1 2 2-4 0 1 2H15Z'],
  ],
  other_boot: [
    ['body', 'M14 6h13v20c5 2 13 3 13 10v3H13c1-11 1-22 1-33Z'],
    ['light', 'M13 6h15v5H13Z'],
    ['dark', 'M12 38h29v4H12ZM20 16h7v2h-7ZM20 21h7v2h-7Z'],
  ],
  wooden_leg: [
    ['dark', 'M14 5h20l-3 12H17Z'],
    ['metal', 'M16 17h16v4H16ZM21 41h6v4h-6Z'],
    ['body', 'M18 21h12l-3 20h-6Z'],
  ],
  empty_letter: [
    ['glass', 'M20 9h8v7c0 3 7 5 7 11v15a2 2 0 0 1-2 2H15a2 2 0 0 1-2-2V27c0-6 7-8 7-11Z'],
    ['light', 'M18 24l11-2 2 16-11 2Z'],
    ['dark', 'M20 3h8v6h-8Z'],
  ],
  mute_bell: [
    ['metal', disc(24, 8, 4)],
    ['body', 'M24 10c9 0 10 7 11 16 0 5 2 8 6 11H7c4-3 6-6 6-11 1-9 2-16 11-16Z'],
    ['dark', 'M7 37h34v4H7Z'],
    ['light', 'M18 17c2-3 4-3 5-3-3 4-4 10-4 17h-3c0-5 0-10 2-14Z'],
  ],
  strange_spoon: [
    ['metal', 'M31 4c7 3 8 12 2 17-2 2-5 2-7 1L13 44l-4-2 13-23c-3-6 2-17 9-15Z'],
    ['light', 'M31 8c3 3 2 8-1 10-3-1-3-8 1-10Z'],
    ['dark', 'M15 34l5 3-1 2-5-3ZM17 31l1-2 5 3-1 2Z'],
  ],
  hubert_lid: [
    ['metal', disc(24, 26, 17)],
    ['light', 'M24 12a14 14 0 0 1 14 14h-3a11 11 0 0 0-11-11Z'],
    ['dark', 'M16 24a8 7 0 0 1 16 0h-3a5 4 0 0 0-10 0ZM14 24h6v4h-6ZM28 24h6v4h-6Z'],
  ],
  lone_handle: [
    ['body', 'M9 4h15v40H9Z'],
    ['metal', 'M13 14h26a4 4 0 0 1 0 8H27l-1-1H13Z'],
    ['dark', `${disc(16.5, 32, 3)}M15 32h3l1.500 7h-6Z`],
  ],
  two_ear_mug: [
    [
      'dark',
      'M12 15v4c-4 0-5 2-5 6s2 6 6 6v4C6 35 3 31 3 25s3-10 9-10ZM36 15v4c4 0 5 2 5 6s-2 6-6 6v4c7 0 10-4 10-10s-3-10-9-10Z',
    ],
    ['body', 'M11 9h26l-2 32H13Z'],
    ['light', 'M11 9h26l-.4 5H11.400Z'],
  ],
  seven_of_hearts: [
    ['light', 'M13 3h22a3 3 0 0 1 3 3v36a3 3 0 0 1-3 3H13a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Z'],
    [
      'red',
      [
        heart(17, 12),
        heart(31, 12),
        heart(24, 17),
        heart(17, 24),
        heart(31, 24),
        heart(17, 36),
        heart(31, 36),
      ].join(''),
    ],
  ],
  tin_gull: [
    [
      'light',
      'M12 10c4-5 11-3 12 3 1 5 9 9 19 11-4 9-14 12-22 9-7-2-9-9-8-15-2 0-4 0-7 2 1-4 3-7 6-10Z',
    ],
    ['metal', 'M22 21c7 0 13 3 21 3-6 6-14 8-21 3Z'],
    ['dark', `${disc(16.5, 12.5, 1.5)}M22 33h3l-1 8h4v3h-8v-3h1Z`],
    ['body', 'M13 14l-9 4 1 2 9-2Z'],
  ],
  homing_compass: [
    ['body', `${disc(24, 27, 18)}M21 3h6v7h-6Z`],
    ['light', disc(24, 27, 13)],
    ['red', 'M33 17l-6 13-5-5Z'],
    ['dark', 'M15 37l7-12 5 5Z'],
  ],
  backward_clock: [
    ['body', 'M7 38h34v6H7ZM8 24a16 16 0 0 1 32 0v14H8Z'],
    ['light', disc(24, 23, 11.5)],
    ['dark', 'M23 14h2v10h-2ZM25 22v3l-9 1v-2Z'],
  ],
  child_lantern: [
    ['dark', 'M23 2h2v7h-2ZM17 8h14v4H17ZM17 38h14v4H17Z'],
    ['body', 'M17 12h14c6 5 9 9 9 13s-3 8-9 13H17c-6-5-9-9-9-13s3-8 9-13Z'],
    ['light', 'M24 17c4 5 5 8 5 11a5 5 0 0 1-10 0c0-3 2-6 5-11Z'],
  ],
  half_oar: [
    ['body', 'M36 3c5 0 7 4 5 9l-8 14-9-6 6-13c1-3 3-4 6-4Z'],
    ['red', 'M36 3c5 0 7 4 5 9l-2 4-10-6 1-3c1-3 3-4 6-4Z'],
    ['light', 'M25 21l6 3-11 18-3-3-4 3 1-6-4-1Z'],
  ],
  bottled_fog: [
    ['glass', 'M20 10h8v6c8 2 13 8 13 15 0 9-7 14-17 14S7 40 7 31c0-7 5-13 13-15Z'],
    ['light', 'M13 32c0-4 4-6 7-4 2-5 10-4 10 1 4-1 6 2 5 5-2 5-20 7-22-2Z'],
    ['dark', 'M19 4h10v6H19Z'],
  ],
};
/** A find of a newer content: a closed crate. */
const UNKNOWN: readonly Piece[] = [
  ['body', 'M6 12h36v28H6Z'],
  ['dark', 'M6 20h36v3H6ZM22 12h4v28h-4Z'],
];

export function findDrawing(id: string): SVGSVGElement {
  const pieces = (Object.hasOwn(FIND_DRAWINGS, id) ? FIND_DRAWINGS[id] : undefined) ?? UNKNOWN;
  return s(
    'svg',
    { viewBox: '0 0 48 48', class: 'find-art', 'aria-hidden': 'true' },
    ...pieces.map(([tone, d]) => path(d, { class: `find-art__${tone}` })),
  );
}
