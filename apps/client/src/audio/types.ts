/**
 * Client audio contract (M4.4 §6, ADR 0013). Final: the app (W1) talks to audio only through
 * `GameAudio`; W3 implements it (`game-audio.ts`, `engine.ts`, `music-director.ts`).
 * Every method is safe before the audio is unlocked by a user gesture and when no audio files
 * exist (then nothing is heard).
 */
import type { AmbientId, MusicContext, SfxId, ZoneScene } from '@ronnage/content-schema';
import type { CombatEventsMessage } from '@ronnage/protocol';
import type { AudioSettings } from '../settings/settings-schema';

export type { AmbientId, MusicContext, SfxId };

/** Which part of the app is on screen (title = title, auth, verify and message screens). */
export type AudioScreen = 'title' | 'lobby' | 'world';

/** UI one-shots (map to sfx `ui_click`, `ui_hover`, `menu_open`, `menu_close`). */
export type UiSound = 'click' | 'hover' | 'menu_open' | 'menu_close';

export interface Point2 {
  x: number;
  z: number;
}

/** What the world part of the audio needs to know about the zone (from `welcome.zone`). */
export interface AudioZone {
  spawnX: number;
  spawnZ: number;
}

export interface GameAudio {
  /** Applies volumes and mutes (`settings.audio`) at once. */
  setVolumes(settings: AudioSettings): void;
  /** Screen changed: title → music `title`, lobby → `lobby`, world → chosen by location/combat. */
  setScreen(screen: AudioScreen): void;
  /** UI one-shot (buttons, menu). */
  ui(sound: UiSound): void;
  /** Entered a zone; `scene` (null = no map) gives the town bounds (walls), else spawn fallback. */
  setZone(zone: AudioZone, scene: ZoneScene | null): void;
  /** Own character position: listener for positional sounds and town/field choice. */
  setSelfPosition(x: number, z: number): void;
  /** `auto_attack` started/stopped (combat music). */
  setAutoAttacking(active: boolean): void;
  /**
   * One `combat_events` message: hit/crit/miss/death one-shots attenuated by distance from the
   * own character; events involving `selfId` keep the combat music alive.
   */
  combatEvents(
    message: CombatEventsMessage,
    selfId: number | null,
    positionOf: (entityId: number) => Point2 | null,
  ): void;
  /** Own `level_up`. */
  levelUp(): void;
  /** Own `died` (also ends combat music). */
  died(): void;
  /** Stops everything and removes listeners (page teardown, tests). */
  dispose(): void;
}
