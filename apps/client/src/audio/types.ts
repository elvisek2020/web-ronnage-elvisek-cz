/**
 * Client audio contract (M4.4 §6, ADR 0013). Final: the app (W1) talks to audio only through
 * `GameAudio`; W3 implements it (`game-audio.ts`, `engine.ts`, `music-director.ts`).
 * Every method is safe before the audio is unlocked by a user gesture and when no audio files
 * exist (then nothing is heard).
 */
import type {
  AmbientId,
  MusicContext,
  SfxId,
  SkillSoundPart,
  ZoneScene,
} from '@ronnage/content-schema';
import type { CombatEventsMessage } from '@ronnage/protocol';
import type { AudioSettings } from '../settings/settings-schema';
import type { SeaTone } from './sea-tones';

export type { AmbientId, MusicContext, SfxId };

/** Which part of the app is on screen (title = title, auth, verify and message screens). */
export type AudioScreen = 'title' | 'lobby' | 'world';

/**
 * UI one-shots (map to sfx `ui_click`, `ui_hover`, `menu_open`, `menu_close`, M6 `coins`: a trade the
 * server committed, M6.1 quests: accepted, one step further, completed, chapter closed).
 */
export type UiSound =
  | 'click'
  | 'hover'
  | 'menu_open'
  | 'menu_close'
  | 'coins'
  | 'quest_accept'
  | 'quest_progress'
  | 'quest_complete'
  | 'quest_chapter';

export interface Point2 {
  x: number;
  z: number;
}

/** What the world part of the audio needs to know about the zone (from `welcome.zone`). */
export interface AudioZone {
  /** M6.3: zone id, finds the settlements in the world guide; absent = only the start town. */
  id?: string;
  spawnX: number;
  spawnZ: number;
}

/**
 * M4.15: `locked` = no sound yet, the browser waits for a click or holds the sound (also after an
 * interruption); `running` = sound plays (as far as the volumes allow); `unavailable` = no Web Audio
 * or no audio files in this build.
 */
export type AudioState = 'locked' | 'running' | 'unavailable';

/** How a single file is heard: full `volume` up to `refM`, nothing from `maxM` on. */
export interface FileSound {
  readonly volume: number;
  readonly rate: number;
  readonly refM: number;
  readonly maxM: number;
}

export interface GameAudio {
  /** M4.15: whether the browser lets sound out (the volumes and mutes are in the settings). */
  readonly state: AudioState;
  /** Called after every change of `state`; returns the unsubscribe function. */
  onStateChange(listener: () => void): () => void;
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
  /**
   * R2.1: what a skill sounds like (`skills` in content/audio.yaml), silent without an entry. At a place, attenuated like a
   * blow; null = the own character.
   */
  skillSound(skillId: string, part: SkillSoundPart, at: Point2 | null): void;
  /** R2.1: one sound of a fight at a place, null = the own character. */
  soundAt(sound: SfxId, at: Point2 | null): void;
  /** PV1: the music and the sounds of the land fade away, or come back. What a fight sounds like stays. */
  setSilence(silent: boolean): void;
  /**
   * P1: how loud the surf is where the character stands (1 = as the river of the port), null = no tide here. The surf takes the
   * place of the birds.
   */
  setSurf(level: number | null): void;
  /** H1: under a roof the music steps back and the birds stay outside. */
  setIndoors(indoors: boolean): void;
  /** P1: a bell, a link of the chain, a boat: tones made in code, attenuated by their own distances. */
  seaTone(tone: SeaTone, at: Point2): void;
  /**
   * Single files on the bus of the effects (voices of the creatures): fetches them. False = not now, the sound is held or off, and nothing
   * is downloaded then.
   */
  loadFiles(files: readonly string[]): boolean;
  /** One of them at a place. How long it lasts (ms); null = nothing is heard: too far, not loaded, held or off. */
  fileAt(file: string, at: Point2, sound: FileSound): number | null;
  /** Own `level_up`. M6.1: a quest completed in the same moment sounds first, whichever comes first. */
  levelUp(): void;
  /** Own `died` (also ends combat music). */
  died(): void;
  /**
   * M6.5: spoken clips (paths below `audio/`) that may be needed soon, instead of the ones before; empty = none. While
   * „Hlasy“ or the whole sound is off, nothing is downloaded until it is on again.
   */
  prepareSpeech(files: readonly string[]): void;
  /** M6.5: speaks one clip and cuts off who spoke before. False = it was not heard (off, held, no file, too late, hushed). */
  speak(file: string): Promise<boolean>;
  /** Somebody speaks, or is about to: whoever is less important keeps quiet. */
  readonly speaking: boolean;
  /** M6.5: whoever speaks fades out. True = nothing was heard of the last one: it waited for the one before to fade. */
  hush(): boolean;
  /** Stops everything and removes listeners (page teardown, tests). */
  dispose(): void;
}
