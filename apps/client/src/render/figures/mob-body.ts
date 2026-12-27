/** What `render/mobs.ts` draws a creature with: a model of its own (`CreatureFigure`) or a dressed person (`PersonMobFigure`, R2.2). */
import type { FxMoment } from '@ronnage/content-schema';
import type { Group } from 'three';
import type { Beaten, FlightPose } from './flight';

/** The smoke in which somebody is gone: from where it was beaten (m), and when it bursts (s after that). */
export interface Smoke {
  readonly dx: number;
  readonly dz: number;
  readonly afterS: number;
  /** P2: another look than the smoke of the Popeláři. */
  readonly look?: FxMoment;
}

/** The body of a person that ran off: where it is drawn now, from where the server has it. */
export interface Fled {
  readonly pose: FlightPose;
  /** It is in the smoke, nobody is there any more. */
  readonly gone: boolean;
}

export interface MobBody {
  /** Add to the scaled group (faces +Z at mob scale 1). */
  readonly root: Group;
  /** At mob scale 1. */
  readonly height: number;
  readonly radius: number;
  readonly modelShown: boolean;
  readonly bodyShown: boolean;
  readonly animated: boolean;
  setModels(enabled: boolean): void;
  setCastShadow(cast: boolean): void;
  attack(nowMs: number): void;
  hit(nowMs: number, landsMs?: number): void;
  setDead(dead: boolean, nowMs: number): void;
  update(
    dtS: number,
    nowMs: number,
    walkedM: number,
    moving: boolean,
    scale: number,
    full: boolean,
  ): void;
  dispose(): void;

  // --- only people -------------------------------------------------------------------------------
  /** What stays at the feet when the body leaves. */
  readonly ground?: Group;
  /** Its weapon, or spells. A creature has claws. */
  readonly fightsWith?: 'weapon' | 'spells';
  /** What it casts by the state, '' = nothing. */
  cast?(skillId: string, nowMs: number): void;
  /** It is beaten where it stands and runs off, if it is one who does; `side` = to which side it turns first. */
  flee?(at: Beaten, side: 1 | -1, nowMs: number): void;
  /** Null = it did not run off. */
  fled?(nowMs: number): Fled | null;
  /** R2.4: it went out where it stood, nothing of it is left. */
  readonly out?: boolean;
  readonly smoke?: Smoke | null;

  // --- P3: only what is as big as a hut --------------------------------------------------------------
  /** It is gone for the server; true = it still sinks into the sand and says with `left` when it is done. */
  leave?(nowMs: number): boolean;
  left?(nowMs: number): boolean;
}
