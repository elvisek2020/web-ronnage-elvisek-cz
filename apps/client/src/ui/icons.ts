/**
 * Inline line icons for the shell menus (M4.4 §3.2) and the world action bar: 24×24 viewBox,
 * stroked with `currentColor`, decorative (`aria-hidden`; the button label carries the meaning).
 * Built with `createElementNS` (no innerHTML, CSP-safe).
 *
 * M7 (docs/milestones/M7.md §9.4): one own drawing per skill icon id of the content
 * (`SKILL_ICONS` of @ronnage/content-schema, `SKILL_ICON_PATHS` below; a test checks every id has
 * one) and a small lock for skills not learned yet. Never downloaded, same grid and stroke.
 * M4.9: two rune glyphs for the HP / MP gauges (`rune_life`, `rune_mind`).
 * M4.11: `bag`, `person`, `book` and `map` for the window buttons next to the action bar (round 2:
 * the map button draws `compass`).
 * M6: roles of people (`npc/dialogue-model.ts` `ROLE_ICONS`) and marks of the trade window.
 */
import type { SkillIcon } from '@ronnage/content-schema';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Path data per icon (each string is one `<path d>`); drawn with round 1.75 px strokes. */
const ICONS = {
  play: ['M8 5.5v13l10.5-6.5z'],
  gear: [
    'M12 15.25a3.25 3.25 0 1 0 0-6.5 3.25 3.25 0 0 0 0 6.5z',
    'M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.55-2-3.45-2.4.95a7.5 7.5 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.45a7.5 7.5 0 0 0-2.6 1.5l-2.4-.95-2 3.45 2 1.55a7.6 7.6 0 0 0 0 3l-2 1.55 2 3.45 2.4-.95a7.5 7.5 0 0 0 2.6 1.5l.4 2.45h4l.4-2.45a7.5 7.5 0 0 0 2.6-1.5l2.4.95 2-3.45z',
  ],
  keyboard: [
    'M3.5 6.5h17a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-17a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z',
    'M6.5 10h1M10 10h1M13.5 10h1M17 10h1M6.5 13.5h1M17 13.5h1M10 13.5h4',
  ],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 11v5.5M12 7.75v.01'],
  logout: ['M14 4.5H6.5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1H14', 'M10.5 12h10M17 8.5l3.5 3.5-3.5 3.5'],
  door: ['M6 20.5V4.5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v16', 'M3.5 20.5h17', 'M14.5 12.5v.01'],
  speaker: ['M4 9.5h3.5L12 5.5v13l-4.5-4H4z', 'M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11'],
  speaker_off: ['M4 9.5h3.5L12 5.5v13l-4.5-4H4z', 'M16 9.5l5 5M21 9.5l-5 5'],
  // M4.15: the browser waits for a click: a speaker without waves and a play mark.
  speaker_wait: ['M3 9.5h3.5L11 5.5v13l-4.5-4H3z', 'M15 8.25v7.5l6-3.75z'],
  // M4.15: endless health in the SUPER badge.
  heart: ['M12 20C5.5 15.5 3 12.5 3 9a4.5 4.5 0 0 1 9-1.2A4.5 4.5 0 0 1 21 9c0 3.5-2.5 6.5-9 11z'],
  sparkle: [
    'M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z',
    'M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z',
  ],
  // The desktop app (ADR 0054): an arrow into a tray.
  download: ['M12 4v11M7.5 10.5L12 15l4.5-4.5', 'M4.5 15.5V20h15v-4.5'],
  // M4.18: ground that burns (chip beside the own effects).
  flame: [
    'M12.2 3c.6 3.3 5.3 5.6 5.3 10.6a5.5 5.5 0 0 1-11 .4c0-2.1 1.1-3.6 2.2-4.8.3 1.3.9 2 1.8 2.4-.4-3.2.2-6.3 1.7-8.6z',
    'M12.2 19.1a2.4 2.4 0 0 0 2.3-2.5c0-1.5-1.3-2.3-1.9-3.7-1.3 1.2-2.7 2.2-2.7 3.8a2.3 2.3 0 0 0 2.3 2.4z',
  ],
  // R2.4: the worn set of clothes: a breastplate with a flame.
  gear_set: [
    'M8 3.5L4 6l1.5 5-1 8.5c2.2 1 4.8 1.5 7.5 1.5s5.3-.5 7.5-1.5L18.5 11 20 6l-4-2.5c-.8 1.5-2.2 2.3-4 2.3S8.8 5 8 3.5z',
    'M12 10c.4 1.5 2.3 2.5 2.3 4.5a2.3 2.3 0 0 1-4.6 0c0-1.8 1.8-2.6 2.3-4.5z',
  ],
  // D1: „Družina“: three side by side, a card that waits, a connection that is gone.
  party: [
    'M12 5.5a2.75 2.75 0 1 0 0 5.5 2.75 2.75 0 0 0 0-5.5z',
    'M6.75 19.5v-1.75a5.25 5.25 0 0 1 10.5 0v1.75',
    'M5.5 7.5a2 2 0 1 0 .01 0M18.5 7.5a2 2 0 1 0 .01 0',
    'M2.5 17v-1a3.4 3.4 0 0 1 3.4-3.4M21.5 17v-1a3.4 3.4 0 0 0-3.4-3.4',
  ],
  letter: ['M3.5 6h17v12.5h-17z', 'M3.5 6.5l8.5 6.5 8.5-6.5'],
  unlinked: [
    'M9.5 14.5l-2 2a3.2 3.2 0 0 1-4.5-4.5l2.5-2.5M14.5 9.5l2-2A3.2 3.2 0 0 1 21 12l-2.5 2.5',
    'M8.5 4.5l1 2.5M4.5 8.5L7 9.5M15.5 19.5l-1-2.5M19.5 15.5L17 14.5',
  ],
  back: ['M19.5 12h-15M10 6.5L4.5 12l5.5 5.5'],
  menu: ['M4.5 7h15M4.5 12h15M4.5 17h15'],
  close: ['M6 6l12 12M18 6L6 18'],
  copy: ['M9 8.5h10.5v11H9z', 'M15 8.5v-4H4.5v11H9'],
  // Action bar (M4.8.1): the attack slot (sword for melee classes, staff for casters) and the
  // sit / stand slot. Own drawings, same 24×24 grid and stroke as the menu icons.
  blade: [
    'M20.5 3.5h-4l-9 9 4 4 9-9z',
    'M18.5 5.5L10 14',
    'M5.5 12.5l6 6',
    'M8.5 15.5L5 19',
    'M3 19.75a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0z',
  ],
  staff: [
    'M17.5 3.5a3 3 0 1 0 0 6 3 3 0 1 0 0-6z',
    'M15.4 8.6L3.5 20.5',
    'M12.5 9.5l2 2',
    'M21 1.75v2M20 2.75h2',
    'M13.25 3.25v.01M21.75 9.75v.01',
  ],
  sit: [
    'M9 2.5a2 2 0 1 0 0 4 2 2 0 1 0 0-4z',
    'M9 8.5V15h6.5v5.5H18',
    'M9 11l3.5 2.5',
    'M4.5 15H9M5.5 15v5.5',
  ],
  // M7: the level lock badge of a skill slot / skill book row.
  lock: ['M7.5 11V8a4.5 4.5 0 0 1 9 0v3', 'M5.5 11h13v9.5h-13z', 'M12 14.5v2.5'],
  // M4.18: „the best draught“ on a bar slot.
  star: ['M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z'],
  // M4.9: rune glyphs engraved at the top of the HP / MP gauges (own drawings): the life rune is
  // a stave with a diamond heart and rising branches, the mind rune a stave with a hooked crescent.
  rune_life: ['M12 2.5v19', 'M12 8.5l3 3.5-3 3.5-3-3.5z', 'M12 6.5l4-3M12 6.5l-4-3', 'M9 21.5h6'],
  rune_mind: ['M12 2.5v19', 'M12 6a5 5 0 1 1 0 9', 'M8 4.5l4 3.5', 'M9 21.5h6'],
  // M4.10: the admin menu „Správa hry“ (a shield with a key bit).
  admin: [
    'M12 3l7.5 3v5.25c0 4.6-3.1 8.1-7.5 9.75-4.4-1.65-7.5-5.15-7.5-9.75V6z',
    'M12 8.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM12 12.5v4M12 15h1.75',
  ],
  // M4.11: the window buttons next to the action bar (ui/hud-menu.ts): a drawstring travel pouch
  // (inventory; a round sack with a ruffled, tied neck, so it never reads as the skill lock), a
  // bust (character), an open book (skill book) and a folded map (zone map).
  bag: [
    'M9.25 8.75C6.5 10.25 4.75 13 4.75 15.75c0 2.9 2.1 4.75 5 4.75h4.5c2.9 0 5-1.85 5-4.75 0-2.75-1.75-5.5-4.5-7',
    'M8.75 8.75h6.5',
    'M9.25 8.75 8 4.25c1.4.7 2.7.7 4 0 1.3.7 2.6.7 4 0l-1.25 4.5',
    'M15.25 8.75l2.75 1.75',
  ],
  person: ['M12 3.5a3.75 3.75 0 1 0 0 7.5 3.75 3.75 0 1 0 0-7.5z', 'M4.5 20.5a7.5 7.5 0 0 1 15 0'],
  book: [
    'M12 6.75C10 5.25 7.25 4.75 3.75 5v13.25c3.5-.25 6.25.25 8.25 1.75 2-1.5 4.75-2 8.25-1.75V5c-3.5-.25-6.25.25-8.25 1.75z',
    'M12 6.75V20',
  ],
  map: ['M3.5 6.5 9 4l6 2.5L20.5 4v13.5L15 20l-6-2.5-5.5 2.5z', 'M9 4v13.5M15 6.5V20'],
  // M4.11 round 2: the map button's compass (a ring with four ticks and a tilted needle), so it
  // no longer looks like the open skill book next to it.
  compass: [
    'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17z',
    'M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2',
    'M15.5 8.5l-2.25 4.75L8.5 15.5l2.25-4.75z',
    'M12 12h.01',
  ],
  // M4.11 polish: the per-character delete button in the lobby (a lidded bin).
  trash: [
    'M4.5 6.5h15',
    'M9.5 6.5V4.5h5v2',
    'M6.5 6.5l1 13.5h9l1-13.5',
    'M10.25 10.5v6M13.75 10.5v6',
  ],
  // M6: the dialogue and trade windows (ui/ledger): roles of people, purse, talk, undo, marks.
  scales: [
    'M12 4v16M8 20.5h8',
    'M5 7.5l7-1.5 7 1.5',
    'M5 7.5L2.5 14a2.9 2.9 0 0 0 5 0zM19 7.5L16.5 14a2.9 2.9 0 0 0 5 0z',
  ],
  purse: [
    'M9 8.5c-3.5 2.2-5 5-5 7.5 0 3 2.5 4.5 8 4.5s8-1.5 8-4.5c0-2.5-1.5-5.3-5-7.5z',
    'M8.5 3.5l1.5 5h4l1.5-5-2 1-1.5-1.5-1.5 1.5z',
    'M12 12v5M10 13.5h3.2a1 1 0 0 1 0 2.2',
  ],
  /** D2: somebody whistles. */
  whistle: [
    'M9 17.5V6l10-2.5V15',
    'M9 17.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
    'M19 15a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
  ],
  speech: ['M4 5.5h16V16h-9l-4.5 3.5V16H4z', 'M8 9.5h8M8 12.5h5'],
  leave: ['M13.5 4.5h-7v15h7', 'M10.5 12h10M17 8.5l3.5 3.5-3.5 3.5'],
  sword: [
    'M20.5 3.5L16.2 4.6L8.25 12.5L11.5 15.75L19.4 7.8z',
    'M5.9 10.2L13.85 18.1',
    'M9.9 14.1L5.6 18.4',
    'M4.2 17.7L6.3 19.8',
  ],
  shield: [
    'M12 3l7.5 3v5.25c0 4.6-3.1 8.1-7.5 9.75-4.4-1.65-7.5-5.15-7.5-9.75V6z',
    'M12 3v18M4.7 11h14.6',
  ],
  flask: [
    'M9.5 3.5h5M10.5 3.5V9l-5 8.5c-1 1.8 0 3 1.5 3h10c1.5 0 2.5-1.2 1.5-3L13.5 9V3.5',
    'M7.8 14.5h8.4',
  ],
  mug: [
    'M5 8h11v11.5H5z',
    'M16 10.5h2.5A1.5 1.5 0 0 1 20 12v3a1.5 1.5 0 0 1-1.5 1.5H16',
    'M5 8c0-2 1.5-3 3-3 .8-1.5 3.7-1.5 4.5 0 2-.3 3.5 1 3.5 3',
    'M8.5 11.5v5M12.5 11.5v5',
  ],
  crossed: ['M4 4l12 12M20 4L8 16', 'M14 18l4-4M10 18l-4-4', 'M17 17l3 3M7 17l-3 3'],
  lantern: [
    'M12 2.5v2M8.5 7.5h7L17 17H7z',
    'M9 4.5h6l.5 3h-7zM7 20h10v-3H7z',
    'M12 10.5c1.5 1.5 1.5 3 0 4-1.5-1-1.5-2.5 0-4z',
  ],
  // M6.5: roles `guard` and `traveller` (the same drawings as in ui/nav/role-icons.ts).
  watch: [
    'M12 1.8l1.9 3.2-1.9 2.5-1.9-2.5z',
    'M17.7 13a5.7 5.7 0 1 1-11.4 0 5.7 5.7 0 0 1 11.4 0z',
    'M12 11.2v3.6M10.2 13h3.6M12 18.7V22',
  ],
  bundle: [
    'M4.5 21.5L15.4 9.6',
    'M15.4 9.6c-2.2-2.3-1.4-6.3 1.8-6.9 2.9-.5 5 2.3 3.9 4.9-.9 2.1-3.6 2.9-5.7 2z',
    'M15.4 9.6l-3-.7M15.4 9.6l.5 3',
  ],
  // M6.5: the chests of a keeper.
  chest: [
    'M3.5 11V9a4 4 0 0 1 4-4h9a4 4 0 0 1 4 4v2',
    'M3.5 11h17v7.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z',
    'M10 11v2.5a2 2 0 0 0 4 0V11M7 5v6M17 5v6',
  ],
  // V3: a buckle with its tongue and the strap that runs through it.
  buckle: [
    'M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z',
    'M12 5v14M12 12h9',
    'M2.5 9.5H5M2.5 14.5H5',
  ],
  undo: ['M4.5 9.5h10a5 5 0 0 1 0 10H9', 'M8.5 5.5l-4 4 4 4'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  up: ['M12 5.5l6.5 12h-13z'],
  down: ['M12 18.5l6.5-12h-13z'],
  same: ['M6 9.5h12M6 14.5h12'],
  eye: [
    'M2.5 12C5 7.7 8.2 5.5 12 5.5s7 2.2 9.5 6.5c-2.5 4.3-5.7 6.5-9.5 6.5S5 16.3 2.5 12z',
    'M12 14.75a2.75 2.75 0 1 0 0-5.5 2.75 2.75 0 0 0 0 5.5z',
  ],
  // M6.5: the helmet is not seen.
  eye_off: [
    'M4.8 8.9A17 17 0 0 0 2.5 12C5 16.3 8.2 18.5 12 18.5c1.3 0 2.5-.3 3.7-.8',
    'M9.5 5.8c.8-.2 1.6-.3 2.5-.3 3.8 0 7 2.2 9.5 6.5-.8 1.4-1.7 2.6-2.7 3.5',
    'M10 10.1a2.75 2.75 0 0 0 3.9 3.9',
    'M4 4l16 16',
  ],
  // M6.1: the quest windows: a scroll with a seal (window button), a place, the way, time.
  scroll: [
    'M7 4.5h11.5v11',
    'M7 4.5v13a2.5 2.5 0 0 1-5 0V16h3',
    'M4.5 20H15',
    'M10 8.5h5.5M10 12h5.5',
    'M18 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5z',
  ],
  pin: [
    'M12 21c-4-5-6-8.2-6-11.2a6 6 0 0 1 12 0c0 3-2 6.2-6 11.2z',
    'M12 12a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5z',
  ],
  pointer: ['M12 3l6.5 17L12 16.5 5.5 20z'],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5.3l3.5 2'],
  // M4.19: „Síň slávy“.
  laurel: [
    'M10.5 20.5C5.5 19 3.5 14 5 7M13.5 20.5C18.5 19 20.5 14 19 7',
    'M5 10.5C3.2 9.8 2.4 8 2.8 6M4.8 14.5C2.9 14.3 1.7 12.9 1.6 11M6.9 18C5 18.4 3.3 17.6 2.6 16',
    'M19 10.5c1.8-.7 2.6-2.5 2.2-4.5M19.2 14.5c1.9-.2 3.1-1.6 3.2-3.5M17.1 18c1.9.4 3.6-.4 4.3-2',
    'M12 6.5l1.4 3 3.2.4-2.4 2.2.7 3.3-2.9-1.7-2.9 1.7.7-3.3-2.4-2.2 3.2-.4z',
  ],
} as const;

/**
 * M7: skill icons (own drawings, one per `SKILL_ICONS` id; content picks them in
 * content/skills/*.yaml `icon`). Same 24×24 grid and stroke as `ICONS`.
 */
export const SKILL_ICON_PATHS: Readonly<Record<SkillIcon, readonly string[]>> = {
  // A heavy mace striking, with impact sparks.
  strike: [
    'M14.5 3.5l6 6-3 3-6-6z',
    'M12.5 9.5L4.75 17.25a1.6 1.6 0 0 0 2 2L14.5 11.5',
    'M3 6l2 2M6.5 2.75V5.5M2.75 10H5.5',
  ],
  // A tower shield with a riveted band (iron skin).
  shield: [
    'M12 3l7.5 3v5.25c0 4.6-3.1 8.1-7.5 9.75-4.4-1.65-7.5-5.15-7.5-9.75V6z',
    'M7.5 11h9',
    'M9.25 7.75v.01M14.75 7.75v.01M12 14.5v3',
  ],
  // A war horn with sound lines (battle cry).
  shout: [
    'M3 10.5l10.5-5.5v14L3 13.5z',
    'M5.5 13.75l1 4.5h2.75l-1-3.75',
    'M16.5 8.5l3-2M17 12h3.75M16.5 15.5l3 2',
  ],
  // A leg cut low across the tendon (hamstring).
  tendon: [
    'M9.5 2.5v11l-4 4.25v2.75h10v-2.75l-3-3V2.5',
    'M3.5 15.5l17-5.5',
    'M18 6.5l2.5-1M18.75 13.5l2 .75',
  ],
  // Swirling breath (second wind).
  second_wind: [
    'M3 8.5h10a3 3 0 1 0-3-3',
    'M3 12.5h14.5a3 3 0 1 1-3 3',
    'M3 16.5h6',
    'M19.5 6.5v.01',
  ],
  // A lightning spark (spark rune).
  spark: ['M13.5 2.5L5.5 13.5h6l-1.5 8 8.5-11.5h-6z', 'M19.5 3.5l1.5-1M3 20l1.5-1'],
  // A rune inside a protective circle (ward rune).
  ward: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 6.5v11', 'M8.5 9.5l3.5 3 3.5-3', 'M9 16h6'],
  // A snowflake (frost rune).
  frost: [
    'M12 2.75v18.5M4 7.4l16 9.2M4 16.6l16-9.2',
    'M9.75 4.25L12 6l2.25-1.75M9.75 19.75L12 18l2.25 1.75',
    'M4.6 10.4l2.6-1-.4-2.75M19.4 13.6l-2.6 1 .4 2.75',
  ],
  // A heart with a cross (mending rune).
  mending: [
    'M12 20.25s-7.5-4.6-7.5-10.5a4.25 4.25 0 0 1 7.5-2.75 4.25 4.25 0 0 1 7.5 2.75c0 5.9-7.5 10.5-7.5 10.5z',
    'M12 9.5v6M9 12.5h6',
  ],
  // An eight-pointed burst around a glowing core (rune burst).
  burst: [
    'M12 2.5l1.75 4.8 4.95-2-2 4.95 4.8 1.75-4.8 1.75 2 4.95-4.95-2L12 21.5l-1.75-4.8-4.95 2 2-4.95L2.5 12l4.8-1.75-2-4.95 4.95 2z',
    'M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  ],
  // A spider web (weaver web).
  web: [
    'M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4',
    'M12 7.5l3.2 1.3 1.3 3.2-1.3 3.2-3.2 1.3-3.2-1.3L7.5 12l1.3-3.2z',
    'M12 4.5l5.3 2.2 2.2 5.3-2.2 5.3-5.3 2.2-5.3-2.2L4.5 12l2.2-5.3z',
  ],
  // R2.1: a shield that strikes; a wide arc; feet on firm ground; a crossed-out voice; a snare on the ground; a sphere.
  slam: ['M4 4.5l7-1.5v18l-7-3.5z', 'M14.5 12h6.5M14 7l5-3M14 17l5 3'],
  sweep: [
    'M3 14.5a9.5 9.5 0 0 1 18 0',
    'M6.5 16a5.75 5.75 0 0 1 11 0',
    'M21 14.5l.5-4M21 14.5l-3.75-1',
  ],
  stance: ['M8.5 3v11L5 17h5.5V3M15.5 3v11l3.5 3h-5.5V3', 'M2.5 20.5h19'],
  hush: ['M4 5h16v10h-8l-4 4v-4H4z', 'M9.5 7.75l5 4.5M14.5 7.75l-5 4.5'],
  snare: [
    'M12 20.5c5 0 9-1.6 9-3.5s-4-3.5-9-3.5S3 15.1 3 17s4 3.5 9 3.5z',
    'M7 13.5V8M12 12V3.5M17 13.5V8',
  ],
  rune_shield: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 3l5 9-5 9-5-9z', 'M3 12h18'],
  // R2.2: a run at a wall; a blade that comes down on a broken shield; a raised torch; a spark over three stones; a step out of
  // the own shadow; stones around a circle. Smoke, a bell in its frame and embers in a pan are of the Popeláři.
  charge: ['M20 4v16', 'M3 12h12.5M11 7l5 5-5 5', 'M3 7h4M3 17h4'],
  finisher: [
    'M12 2.5v11M9 10.5l3 3.5 3-3.5M9.5 5h5',
    'M4 12.5l5.5 3-1 6H4zM20 12.5l-5.5 3 1 6H20z',
  ],
  oath: [
    'M10 12h4l-.75 9h-2.5z',
    'M12 10c-3-1.5-2.5-4 0-7 2.5 3 3 5.5 0 7z',
    'M4 5l2 1.5M20 5l-2 1.5M3 11h3M18 11h3',
  ],
  chain: [
    'M5.5 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM18.5 14a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM7.5 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
    'M8 7.5l4 .5-1 2 5 1M16 13l-3 .5.5 2.5-3.5 1.5',
  ],
  step: [
    'M16 6.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM16 8.5v6l3 6M16 14.5l-3 6',
    'M7 9v5M7 17v3M7 5v1M11 11H9M12 7h-1.5',
  ],
  choir: [
    'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
    'M10.5 5.5V3h3v2.5M10.5 18.5V21h3v-2.5M5.5 10.5H3v3h2.5M18.5 10.5H21v3h-2.5',
    'M6 6l1.5 1.5M18 6l-1.5 1.5M6 18l1.5-1.5M18 18l-1.5-1.5',
  ],
  smoke: [
    'M7 20c-3-2.5 1.5-5 0-8s1-4.5 3-8M13 20c-3-2.5 1.5-5 0-8s1-4.5 3-8M18.5 20c-2-2 .5-4 0-6',
  ],
  bell: ['M4 21V4h16v17', 'M12 4v3M8 16c1-1.5 1-3 1-5a3 3 0 0 1 6 0c0 2 0 3.5 1 5zM11 18.5h2'],
  embers: [
    'M3 14h14a7 5.5 0 0 1-14 0zM17 14.5l4.5-2.5',
    'M7 11l1.5-2.5L10 11M11.5 9.5L13 6l1.5 3.5M7 5.5V4',
  ],
};

export type IconName = keyof typeof ICONS;

/** Path data of an icon (each string is one `<path d>`; tests check the drawings). */
export function iconPaths(name: IconName): readonly string[] {
  return ICONS[name];
}

/** A decorative `<svg class="icon icon--<name>">`. */
export function icon(name: IconName, className = 'icon'): SVGSVGElement {
  return drawIcon(ICONS[name], `${className} icon--${name}`);
}

/** M7: a decorative skill icon `<svg class="icon icon--skill-<id>">`. */
export function skillIcon(id: SkillIcon, className = 'icon'): SVGSVGElement {
  const paths = Object.hasOwn(SKILL_ICON_PATHS, id)
    ? SKILL_ICON_PATHS[id]
    : SKILL_ICON_PATHS.strike;
  return drawIcon(paths, `${className} icon--skill icon--skill-${id}`);
}

function drawIcon(paths: readonly string[], classes: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', classes);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
