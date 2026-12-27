/**
 * P1 (ADR 0095, docs/milestones/T1.md §4.5): the sea as this client knows it. When comes from the clock of the world and the baked guide
 * (`__TIDE_GUIDE__`), where from the scene of the zone (`ZoneScene.tide`); the server is never asked and answers the same. Tests pass a guide: the
 * Vite define does not exist under Vitest.
 */
import type { TideGuide, TideRules, ZoneScene, ZoneTide } from '@ronnage/content-schema';
import {
  floodedKindAt,
  openGullies,
  openTideGround,
  seaLevelAt,
  tideAt,
  wadeStepOf,
  type OpenGully,
  type TideGround,
  type TideNow,
} from '@ronnage/shared';

/** The baked guide; null for a content without a tide and outside a Vite build. */
export function bakedTideGuide(): TideGuide | null {
  return typeof __TIDE_GUIDE__ === 'undefined' ? null : __TIDE_GUIDE__;
}

/** Where a boat lies that is worth guarding. */
export interface BoatGround {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

/** What everybody may ask (`TIDE` of `features/tide/public.ts`). */
export interface TideSource {
  /** Absent in a picture without a clock. */
  warnSooner?(ms: number): void;
  /** P5: whoever has the layer of the sea loads the boat nearest to that ground with sacks and barrels, null = none. */
  loadBoat?: ((ground: BoatGround | null) => void) | undefined;
  /** `zone.tide` of the zone the character is in, null = its sea stands still. */
  readonly zone: ZoneTide | null;
  readonly rules: TideRules;
  /** The gullies with the curve everybody uses. */
  readonly gullies: readonly OpenGully[];
  /** Null until the scene of the zone is loaded. */
  readonly ground: TideGround | null;
  /** Null in a zone without a tide. */
  now(): TideNow | null;
  /** The last so many milliseconds of the ebb the sea announces itself. */
  readonly warningMs: number;
  /** Level of the sea there now (m), null = nobody knows (no tide, no scene). */
  levelAt(x: number, z: number): number | null;
  /** `wadeStep` of `runFactorOf` for a character of `level` at that point now: null = dry, or it slows him no more. */
  wadeStepAt(x: number, z: number, level: number, walkMps: number): number | null;
}

export class TideWorld implements TideSource {
  loadBoat: TideSource['loadBoat'];
  readonly rules: TideRules;
  private tide: ZoneTide | null = null;
  private lines: readonly OpenGully[] = [];
  private scene: ZoneScene | null = null;
  private opened: TideGround | null = null;
  private sooner = 0;

  constructor(
    private readonly guide: TideGuide,
    private readonly worldMs: () => number,
  ) {
    this.rules = guide.rules;
  }

  get zone(): ZoneTide | null {
    return this.tide;
  }
  get gullies(): readonly OpenGully[] {
    return this.lines;
  }
  get ground(): TideGround | null {
    return this.opened;
  }

  enter(zoneId: string): void {
    const { zones } = this.guide;
    this.tide = Object.hasOwn(zones, zoneId) ? (zones[zoneId] as ZoneTide) : null;
    this.lines = openGullies(this.tide?.gullies ?? []);
    this.open();
  }

  /** The scene comes before or after the zone is known. */
  setScene(scene: ZoneScene | null): void {
    this.scene = scene;
    this.open();
  }

  get warningMs(): number {
    return (this.tide?.warning_s ?? 0) * 1000 + this.sooner;
  }

  /** P5: the sea announces itself so much sooner while an aftermath lasts (`EventAftermathGuide.warningMoreMs`); 0 = as ever. */
  warnSooner(ms: number): void {
    this.sooner = ms;
  }

  now(): TideNow | null {
    if (!this.tide) return null;
    const now = tideAt(this.tide, this.worldMs());
    return this.sooner > 0 && now.phase === 'ebb' && now.leftMs <= this.warningMs
      ? { ...now, warning: true }
      : now;
  }

  levelAt(x: number, z: number): number | null {
    return this.tide && this.opened
      ? seaLevelAt(this.tide, this.worldMs(), this.opened.riseAt(x, z))
      : null;
  }

  wadeStepAt(x: number, z: number, level: number, walkMps: number): number | null {
    const now = this.opened && this.now();
    if (!this.opened || !now || floodedKindAt(this.opened, now, x, z) === 'none') return null;
    return wadeStepOf(level, this.rules.step_mps, walkMps);
  }

  private open(): void {
    this.opened = this.tide && this.scene && openTideGround(this.scene, this.tide, this.rules);
  }
}
