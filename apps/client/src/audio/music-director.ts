/**
 * Music director (M4.4 §6.4, pure): which music context and ambient loop should play. No timers,
 * no audio: the engine feeds it inputs (with the time passed in) and asks `decide(nowMs)`.
 *
 * - title / lobby screens → their music, no ambient;
 * - world → town or field from the own position against the town bounds (entering strictly
 *   inside, leaving beyond `town_padding_m`; before the first position → town, the spawn is in
 *   town); ambient = location;
 * - combat music while auto-attacking or within `combat_linger_s` of an own combat event; the own
 *   death clears combat until the character fights again.
 */
import type { AmbientId, AudioRules, MusicContext } from '@ronnage/content-schema';
import { isInsideTown, type TownBounds } from './town-bounds';
import type { AudioScreen, Point2 } from './types';

export type Location = 'town' | 'field';

export interface MusicDecision {
  music: MusicContext | null;
  ambient: AmbientId | null;
}

/** Next location after a position update (hysteresis: see the module comment). */
export function nextLocation(
  current: Location,
  position: Point2,
  bounds: TownBounds,
  townPaddingM: number,
): Location {
  if (current === 'town') {
    return isInsideTown(bounds, position, townPaddingM) ? 'town' : 'field';
  }
  return isInsideTown(bounds, position, 0) ? 'town' : 'field';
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
  private bounds: TownBounds | null = null;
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

  /** New zone: town bounds known, position not yet (→ town). */
  setTownBounds(bounds: TownBounds): void {
    const sameZone = this.bounds !== null;
    this.bounds = bounds;
    if (!sameZone) this.location = 'town';
  }

  setSelfPosition(position: Point2): void {
    if (!this.bounds) return;
    this.location = nextLocation(this.location, position, this.bounds, this.rules.town_padding_m);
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
    this.bounds = null;
    this.location = 'town';
    this.autoAttacking = false;
    this.lastOwnCombatMs = -Infinity;
    this.dead = false;
  }
}
