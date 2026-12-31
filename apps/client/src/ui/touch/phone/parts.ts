/**
 * Every part of the screen of the world and its place on a phone (docs/modules/client-phone.md „Co je kde“). A phone has no room for a part
 * nobody thought of: the client trace (`testing/app-trace.test.ts`) walks through all scenes of the game and fails for one that is not here.
 * Whoever adds a part gives it a place in `phone.css` or `phone-lanes.css`, looks at it with `tools/touch-check --sizes phone-tabs,phone-small`,
 * and writes its line.
 */

export type PhonePlace =
  /** Holds other parts, each of which has a line of its own. */
  | 'holds'
  /** The row at the top left: menu, health, the first tracked quest. */
  | 'top_left'
  /** In the middle at the top, one big thing at a time: target, banners, notices. */
  | 'lane'
  /** The chat closed, the small map, the sea. */
  | 'top_right'
  /** Under the quest: friends, first steps, an invitation. */
  | 'left'
  | 'stick'
  /** Round buttons under the right thumb. */
  | 'arc'
  /** The lower middle: own cast, loot, the open bar. */
  | 'bottom'
  /** Behind the button of the menu. */
  | 'drawer'
  /** Has the whole page for itself. */
  | 'window'
  /** Lies over the whole page or its edge and takes no finger. */
  | 'page'
  /** Not on a phone; what says it instead stands beside the line. */
  | 'hidden';

/** By the class of the part. */
export const PHONE_PARTS: Readonly<Record<string, PhonePlace>> = {
  // --- the row at the top ---
  'phone-menu': 'top_left',
  'phone-drawer': 'holds',
  hud__topleft: 'holds',
  // Only a connection that is not up.
  hud__info: 'lane',
  hud__toprow: 'holds',
  hud__menu: 'drawer',
  'sound-button': 'drawer',
  'party-entry': 'drawer',
  'super-switches': 'drawer',
  'hud-menu': 'drawer',
  'combat-hud': 'holds',
  'combat-hud__center': 'holds',
  vitals: 'top_left',
  'effect-row--self': 'top_left',
  hud__right: 'holds',
  'quest-tracker': 'top_left',
  hud__target: 'lane',
  hud__nav: 'holds',
  'nav-hud': 'holds',
  // The arrow of the quest line and the small map say the way.
  'nav-compass': 'hidden',
  'nav-minimap': 'top_right',
  hud__chat: 'holds',
  // Open it takes the left half, over the stick.
  chat: 'top_right',

  // --- the lane ---
  hud__notice: 'lane',
  hud__toast: 'lane',
  hud__events: 'holds',
  'event-banner': 'lane',
  'event-reward': 'lane',
  'encounter-banner': 'lane',
  hud__maintenance: 'holds',
  'maintenance-banner': 'lane',
  'maintenance-screen': 'page',
  'nav-banner': 'lane',
  'discovery-toasts': 'lane',
  hud__moments: 'holds',
  'quest-moments': 'lane',
  'find-lane': 'lane',
  'travel-slot': 'lane',
  'dodge-word': 'lane',
  hud__death: 'lane',

  // --- the left side ---
  hud__left: 'holds',
  hud__friends: 'left',
  'companion-frame': 'left',
  hud__tutorial: 'left',
  'party-card': 'left',
  'stick-area': 'stick',
  stick: 'stick',

  // --- the right thumb ---
  'touch-grid': 'holds',
  'round--attack': 'arc',
  'round--next': 'arc',
  'round--take': 'arc',
  'round--skill': 'arc',
  'phone-more': 'arc',
  'skill-card': 'window',
  'skill-card-behind': 'page',

  // --- the lower middle ---
  'cast-bar--own': 'bottom',
  'travel-channel': 'bottom',
  hud__loot: 'holds',
  'loot-toasts': 'bottom',
  // With the whole bar open.
  'action-bar': 'bottom',
  'bar-pages': 'bottom',
  hud__meta: 'holds',
  stance: 'bottom',
  // The stick says by itself whether it runs.
  hud__run: 'hidden',
  hud__lag: 'hidden',
  // Attack is the largest circle, to sit down stands beside the open bar.
  basics: 'hidden',
  // For whoever asked for it in the settings.
  perf: 'bottom',
  xpbar: 'page',

  // --- the whole page ---
  'hud__skills-slot': 'holds',
  hud__skills: 'window',
  hud__character: 'holds',
  'hud__character-slot': 'window',
  'phone-picker': 'window',
  'rl-scrim': 'page',
  silence: 'page',
  'hazard-edge': 'page',
  'hazard-spoken': 'page',
  'low-hp-vignette': 'page',
  'travel-veil': 'page',
  'drag-layer': 'page',
  'world-loading': 'page',
  // Read by nobody but a screen reader.
  gauge__sr: 'page',
};

interface Part {
  readonly className: unknown;
  readonly children: Iterable<Part>;
}

/** The parts under `root` that nobody gave a place, as „where > what“. */
export function withoutPlace(root: Part, where = 'screen'): string[] {
  return [...root.children].flatMap((part) => {
    const names = String(part.className).split(/\s+/u).filter(Boolean);
    const known = names.filter((name) => Object.hasOwn(PHONE_PARTS, name));
    if (known.length === 0) return [`${where} > ${names.join('.') || '(no class)'}`];
    const holder = known.find((name) => PHONE_PARTS[name] === 'holds');
    // Its own line is worth more: „hud-menu basics“.
    return holder !== undefined && known.length === 1 ? withoutPlace(part, holder) : [];
  });
}
