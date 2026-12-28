/**
 * Presentation colours of the minimap and the zone map (docs/milestones/M4.5.md §7.3). Not game
 * data: only the look of the map. Difficulty colours follow `conBand` (@ronnage/shared); every
 * dot also has a shape, so colour is never the only cue.
 */
import type { ConBand, GroundType, PropModel } from '@ronnage/content-schema';
import type { CastlePaint } from '../atlas/castle-paint';

export const GROUND_COLORS: Readonly<Record<GroundType, string>> = {
  grass: '#5d7a3f',
  forest: '#3e5a2e',
  dirt: '#8c7550',
  cobble: '#8f8a80',
  water: '#3d6f94',
  rock: '#77746c',
  bridge: '#8a6a44',
  ford: '#5f8fa8',
  // M6.2: minimap fallback colours before the painted atlas is ready (ui/atlas/atlas-palette.ts).
  sand: '#b9a77a',
  mud: '#56462f',
  heath: '#6f566f',
  boardwalk: '#7a5c3c',
  ash: '#6e6a64',
  ember: '#5a2a1c',
  snow: '#dfe5ea',
  field: '#a98f4c',
  salt: '#cfcbc0',
  tideflat: '#a8ad8c',
  gully: '#6f938c',
};

/** Background of a zone without a map scene (flat placeholder) and outside the zone. */
export const FLAT_GROUND_COLOR = GROUND_COLORS.grass;
export const OUTSIDE_COLOR = '#1b2126';

/** Structures drawn as rotated rectangles (darker than the ground around them). */
export const STRUCTURE_COLORS: Readonly<Partial<Record<PropModel, string>>> = {
  wall: '#3f3a33',
  house: '#6b4a35',
  gate: '#4d4236',
  fence: '#5a4a36',
  bridge: '#7a5a38',
  stall: '#7a5c3c',
  ruin_tower: '#56524b',
  well: '#4c5a66',
};

/** H1: the castle Strážov, dark walls round pale floors. */
export const CASTLE_COLORS: Readonly<Record<CastlePaint, string>> = {
  moat: '#4d4433',
  garden: '#6b8a45',
  court: '#8f8a80',
  ward_wall: '#56524b',
  house: '#6b4a35',
  wall: '#3f3a33',
  walk: '#a49d8e',
  room: '#a88f66',
  bridge: '#a49d8e',
  stairs: '#8c8472',
  furniture: '#6b4a35',
  tower: '#b9b1a0',
  well: '#4c5a66',
  tree: '#2f4a22',
};

/** Trees and large rocks drawn as small dots. */
export const DOT_COLORS: Readonly<Partial<Record<PropModel, string>>> = {
  tree_pine: '#253d1f',
  tree_oak: '#2f4a22',
  rock_large: '#9a978d',
};

export const CON_COLORS: Readonly<Record<ConBand, string>> = {
  trivial: '#9a9a9a',
  easy: '#6fcf7a',
  even: '#f2efe6',
  hard: '#f0a043',
  deadly: '#e0544c',
};

export const PLAYER_COLOR = '#5aa8f0';
/** M4.19: a bot of the server, the grey-green of its sign (ui/styles/bot-sign.css). */
export const BOT_COLOR = '#b9c7b4';
/** M6.1: distance to the goal of a quest and the edge of its area. */
export const GOAL_COLOR = '#f1d68e';
export const SELF_COLOR = '#f3dc9a';
export const TARGET_RING_COLOR = '#ffd75e';
/** M4.15: the flag at the end of the running walk (minimap, atlas). */
export const DESTINATION_COLOR = '#ffd75e';
/** M4.18: the rare creature of an own hunt (as its name: `balance.ui.rare_mob_color`). */
export const RARE_COLOR = '#e8c04a';
/** R2.3: the step of an event and its fires. */
export const EVENT_COLOR = '#ff8f5a';
export const TOWN_COLOR = '#d9b45a';
export const OUTLINE_COLOR = 'rgba(8, 10, 12, 0.85)';
export const RIM_COLOR = 'rgba(217, 180, 90, 0.55)';
export const NORTH_COLOR = '#f3dc9a';
/** Unexplored fog cell on the zone map (alpha in the colour). */
export const FOG_COLOR = 'rgba(10, 13, 16, 0.82)';
/** M6.2: waystone marks on the minimap (known = discovered or known by default). */
export const WAYSTONE_KNOWN_COLOR = '#4fe3d2';
export const WAYSTONE_UNKNOWN_COLOR = '#9a9892';
/** M6: ring of a person's mark (minimap, atlas). */
export const PERSON_COLOR = '#c29a4f';
/** Opacity of dead mobs. */
export const DEAD_ALPHA = 0.35;
