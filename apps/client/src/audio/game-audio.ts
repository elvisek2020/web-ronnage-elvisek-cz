/**
 * `GameAudio` over Web Audio (M4.4 §6, ADR 0013): buses master → music/sfx/ui/ambient, unlock on
 * the first user gesture, music contexts with crossfade, ambient loops, positional one-shots.
 *
 * Glue only: the engine (`engine.ts`) owns the graph and the files, the director
 * (`music-director.ts`) decides music and ambient, `sfx.ts` maps events to one-shots. Every
 * method is safe before the unlock and with no audio files at all.
 */
import { SFX_IDS, type AudioManifest, type SfxId } from '@ronnage/content-schema';
import {
  AudioEngine,
  createBrowserAudioContext,
  fetchAudioFile,
  type AudioContextLike,
} from './engine';
import { MusicDirector } from './music-director';
import { createNullGameAudio } from './null-audio';
import { planCombatSfx, uiSfx } from './sfx';
import { townBounds } from './town-bounds';
import type { GameAudio, Point2 } from './types';

export interface GameAudioOptions {
  /** `bakedAudioManifest()`; null = silent. */
  manifest: AudioManifest | null;
  /** `import.meta.env.BASE_URL` (files are fetched from `<base>audio/<path>`). */
  baseUrl: string;
  /** Context factory (tests); null result = no Web Audio, silent. Default: `new AudioContext()`. */
  createContext?: () => AudioContextLike | null;
  /** File loader (tests). Default: `fetch`, non-2xx and HTML responses rejected. */
  fetchFile?: (url: string) => Promise<ArrayBuffer>;
  /** Where the unlocking `pointerdown` / `keydown` is awaited; default `window`, null = never. */
  gestureTarget?: EventTarget | null;
  /** Milliseconds clock for the combat linger. Default `performance.now()`. */
  now?: () => number;
  /** [0, 1) source for sfx variants. Default `Math.random`. */
  random?: () => number;
  /** Debug log (missing files, once each). Default `console.debug`. */
  log?: (message: string) => void;
  /** Camera yaw (radians, camera rig convention) for stereo panning; absent/null = no panning. */
  listenerYaw?: () => number | null;
  /** Timer for the end of the combat linger; returns a cancel function. Default `setTimeout`. */
  schedule?: (callback: () => void, delayMs: number) => () => void;
}

const UNLOCK_EVENTS = ['pointerdown', 'keydown'] as const;

function defaultSchedule(callback: () => void, delayMs: number): () => void {
  const handle = setTimeout(callback, delayMs);
  return () => clearTimeout(handle);
}

function defaultLog(message: string): void {
  // eslint-disable-next-line no-console -- debug-level note about a missing optional asset
  console.debug(message);
}

export function createGameAudio(options: GameAudioOptions): GameAudio {
  return options.manifest ? createWebGameAudio(options.manifest, options) : createNullGameAudio();
}

function createWebGameAudio(manifest: AudioManifest, options: GameAudioOptions): GameAudio {
  const rules = manifest.rules;
  const now = options.now ?? (() => performance.now());
  const schedule = options.schedule ?? defaultSchedule;
  const engine = new AudioEngine({
    baseUrl: options.baseUrl,
    createContext: options.createContext ?? createBrowserAudioContext,
    fetchFile: options.fetchFile ?? fetchAudioFile,
    log: options.log ?? defaultLog,
    random: options.random ?? Math.random,
  });
  const director = new MusicDirector(rules);
  const sfxFiles = SFX_IDS.flatMap((id) => manifest.sfx[id].files);
  let listener: Point2 | null = null;
  let cancelLinger: (() => void) | null = null;
  let disposed = false;

  const gestureTarget =
    options.gestureTarget !== undefined
      ? options.gestureTarget
      : typeof window === 'undefined'
        ? null
        : window;

  // Some browsers (older iOS Safari) only resume on a later gesture: keep listening while the
  // context is still suspended; `start()` then just resumes it.
  const unlock = (): void => {
    const first = !engine.running;
    if (disposed || !engine.start()) {
      removeUnlockListeners();
      return;
    }
    if (!engine.suspended) removeUnlockListeners();
    if (!first) return;
    engine.preload(sfxFiles);
    refresh();
  };

  function removeUnlockListeners(): void {
    for (const type of UNLOCK_EVENTS) {
      gestureTarget?.removeEventListener(type, unlock, { capture: true });
    }
  }

  for (const type of UNLOCK_EVENTS) {
    gestureTarget?.addEventListener(type, unlock, { capture: true });
  }

  /** Re-evaluates music and ambient and re-arms the combat linger timer. */
  function refresh(): void {
    if (disposed || !engine.running) return;
    const at = now();
    const decision = director.decide(at);
    const fade = rules.crossfade_s;
    const music = decision.music ? manifest.music[decision.music] : null;
    const ambient = decision.ambient ? manifest.ambient[decision.ambient] : null;
    engine.playLoop('music', decision.music, music, fade);
    engine.playLoop('ambient', decision.ambient, ambient, fade);
    cancelLinger?.();
    cancelLinger = null;
    const lingerEnd = director.lingerEndsAt(at);
    if (lingerEnd !== null) {
      cancelLinger = schedule(() => {
        cancelLinger = null;
        refresh();
      }, lingerEnd - at);
    }
  }

  function play(id: SfxId, gain: number, pan: number | null): void {
    if (disposed) return;
    engine.playOneShot(id, manifest.sfx[id], gain, pan, rules.max_voices_per_sfx);
  }

  return {
    setVolumes(settings) {
      if (!disposed) engine.setVolumes(settings);
    },
    setScreen(screen) {
      director.setScreen(screen);
      if (screen !== 'world') listener = null;
      refresh();
    },
    ui(sound) {
      play(uiSfx(sound), 1, null);
    },
    setZone(zone, scene) {
      director.setTownBounds(townBounds(zone, scene, rules));
      refresh();
    },
    setSelfPosition(x, z) {
      listener = { x, z };
      director.setSelfPosition(listener);
      refresh();
    },
    setAutoAttacking(active) {
      director.setAutoAttacking(active);
      refresh();
    },
    combatEvents(message, selfId, positionOf) {
      const plan = planCombatSfx(message, {
        selfId,
        positionOf,
        listener,
        listenerYaw: options.listenerYaw?.() ?? null,
        rules,
      });
      for (const sound of plan.sounds) play(sound.id, sound.gain, sound.pan);
      if (plan.ownCombat) director.markOwnCombat(now());
      if (plan.ownKilled) director.died();
      if (plan.ownCombat || plan.ownKilled) refresh();
    },
    levelUp() {
      play('level_up', 1, null);
    },
    died() {
      director.died();
      play('player_death', 1, null);
      refresh();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      removeUnlockListeners();
      cancelLinger?.();
      cancelLinger = null;
      engine.dispose();
    },
  };
}
