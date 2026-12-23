/**
 * Music director (M4.4 §6.4, pure): which music context and ambient loop should play. No timers,
 * no audio: the engine feeds it inputs (with the time passed in) and asks `decide(nowMs)`.
 *
 * - title / lobby screens → their music, no ambient;
 * - world → a settlement (`town`, M6.3 also `port`) or field from the own position against the
 *   settlements of the zone (entering strictly inside, leaving beyond `town_padding_m`; before the
 *   first position → town, the spawn is in town); ambient = location;
 * - combat music while auto-attacking or within `combat_linger_s` of an own combat event; the own
 *   death clears combat until the character fights again.
 */
import type {
  AmbientId,
  AudioRules,
  MusicContext,
  OptionalLocationContext,
} from '@ronnage/content-schema';
import { isInsideTown, type TownContext, type TownSpot } from './town-bounds';
import type { AudioScreen, Point2 } from './types';

export type Location = TownContext | 'field';

export interface MusicDecision {
  music: MusicContext | OptionalLocationContext | null;
  ambient: AmbientId | OptionalLocationContext | null;
}

/** Next location after a position update (hysteresis: see the module comment). */
export function nextLocation(
  current: Location,
  position: Point2,
  towns: readonly TownSpot[],
  townPaddingM: number,
): Location {
  const inside = (spot: TownSpot, padding: number) => isInsideTown(spot.bounds, position, padding);
  // Strictly inside a settlement always wins (a teleport from one into another).
  const entered = towns.find((spot) => inside(spot, 0));
  if (entered) return entered.context;
  if (current === 'field') return 'field';
  return towns.some((spot) => spot.context === current && inside(spot, townPaddingM))
    ? current
    : 'field';
}

export interface MusicInput {
  screen: AudioScreen | null;
  location: Location;
  inCombat: boolean;
}

/** Pure mapping of the current situation to music and ambient. */
export function chooseMusic(input: MusicInput): MusicDecision {
  switch (input.screen) {
    case null:
      return { music: null, ambient: null };
    case 'title':
      return { music: 'title', ambient: null };
    case 'lobby':
      return { music: 'lobby', ambient: null };
    case 'world':
      return { music: input.inCombat ? 'combat' : input.location, ambient: input.location };
  }
}

type DirectorRules = Pick<AudioRules, 'combat_linger_s' | 'town_padding_m'>;

const MS_PER_S = 1000;

/** Small state holder around the pure functions above (one per `GameAudio`). */
export class MusicDirector {
  private screen: AudioScreen | null = null;
  private towns: readonly TownSpot[] | null = null;
  private location: Location = 'town';
  private autoAttacking = false;
  private lastOwnCombatMs = -Infinity;
  private dead = false;

  constructor(private readonly rules: DirectorRules) {}

  setScreen(screen: AudioScreen): void {
    if (screen === this.screen) return;
    this.screen = screen;
    if (screen !== 'world') this.resetWorld();
  }

  /** New zone: settlements known, position not yet (→ town). */
  setTowns(towns: readonly TownSpot[]): void {
    const sameZone = this.towns !== null;
    this.towns = towns;
    if (!sameZone) this.location = 'town';
  }

  setSelfPosition(position: Point2): void {
    if (!this.towns) return;
    this.location = nextLocation(this.location, position, this.towns, this.rules.town_padding_m);
  }

  setAutoAttacking(active: boolean): void {
    this.autoAttacking = active;
    if (active) this.dead = false;
  }

  /** The own character attacked or was attacked at `nowMs`. */
  markOwnCombat(nowMs: number): void {
    this.lastOwnCombatMs = nowMs;
    this.dead = false;
  }

  /** The own character died: no combat music until it fights again. */
  died(): void {
    this.dead = true;
    this.autoAttacking = false;
    this.lastOwnCombatMs = -Infinity;
  }

  inCombat(nowMs: number): boolean {
    if (this.dead) return false;
    return (
      this.autoAttacking || nowMs - this.lastOwnCombatMs < this.rules.combat_linger_s * MS_PER_S
    );
  }

  /** When the linger of the last own combat event ends (ms), or null when nothing is pending. */
  lingerEndsAt(nowMs: number): number | null {
    if (this.dead || this.autoAttacking || this.lastOwnCombatMs === -Infinity) return null;
    const end = this.lastOwnCombatMs + this.rules.combat_linger_s * MS_PER_S;
    return end > nowMs ? end : null;
  }

  decide(nowMs: number): MusicDecision {
    return chooseMusic({
      screen: this.screen,
      location: this.location,
      inCombat: this.inCombat(nowMs),
    });
  }

  private resetWorld(): void {
    this.towns = null;
    this.location = 'town';
    this.autoAttacking = false;
    this.lastOwnCombatMs = -Infinity;
    this.dead = false;
  }
}
