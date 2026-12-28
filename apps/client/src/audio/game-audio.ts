/**
 * `GameAudio` over Web Audio (M4.4 §6, ADR 0013): buses master → music/sfx/ui/ambient/voice, unlock on
 * a user gesture, music contexts with crossfade, ambient loops, positional one-shots.
 *
 * Glue only: the engine (`engine.ts`) owns the graph and the files, the director
 * (`music-director.ts`) decides music and ambient, `sfx.ts` maps events to one-shots, `speech.ts` lets people speak. Every
 * method is safe before the unlock and with no audio files at all.
 *
 * M4.15 (docs/milestones/M4.15.md §3), measured in WebKit: a gesture without user activation (Esc)
 * leaves the context `interrupted`, an interruption (sleep, another app's audio) leaves it
 * `suspended`. So the gesture listeners stay for the whole page, every state but `running` is
 * resumed, the page also tries by itself when it becomes visible or the state changes, and a
 * context that does not come back is replaced on a later gesture.
 */
import {
  SFX_IDS,
  type AudioManifest,
  type SfxId,
  type SkillSounds,
  type VoiceRules,
  type WorldGuide,
} from '@ronnage/content-schema';
import { bakedVoiceCatalog } from '../voice/catalog';
import { bakedWorldGuide, zoneGuideOf } from '../world-guide';
import {
  AudioEngine,
  createBrowserAudioContext,
  fetchAudioFile,
  type AudioContextLike,
} from './engine';
import { MusicDirector } from './music-director';
import { createNullGameAudio } from './null-audio';
import { SEA_TONE_REACH, seaTone } from './sea-tones';
import { LEVEL_UP_HOLD_MS, placed, planCombatSfx, QUEST_MELODY_MS, uiSfx } from './sfx';
import { Speech } from './speech';
import { townSpots } from './town-bounds';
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
  /** Where gestures and page events are awaited; default `window`, null = never. */
  gestureTarget?: EventTarget | null;
  /** M6.3: settlements of the zones (tests). Default: the guide baked into the build. */
  guide?: WorldGuide | null;
  /** M6.5: how people speak (tests), null = nobody does. Default: the rules baked into the build. */
  voices?: VoiceRules | null;
  /**
   * M4.15: whether `event` carries user activation (the browser lets sound start). Default: a
   * trusted event while `navigator.userActivation` is active. `Escape` never counts.
   */
  userActive?: (event: Event) => boolean;
  /** M4.15: whether the page is visible. Default `document.visibilityState`. */
  visible?: () => boolean;
  /** Milliseconds clock for the combat linger. Default `performance.now()`. */
  now?: () => number;
  /** [0, 1) source for sfx variants. Default `Math.random`. */
  random?: () => number;
  /** Debug log (missing files, once each). Default `console.debug`. */
  log?: (message: string) => void;
  /** Camera yaw (radians, camera rig convention) for stereo panning; absent/null = no panning. */
  listenerYaw?: () => number | null;
  /** Timer (end of the combat linger, resume and download retries); returns a cancel function. Default `setTimeout`. */
  schedule?: (callback: () => void, delayMs: number) => () => void;
}

/** Browsers differ in which of them activates the page (touch: only the later ones). */
const GESTURE_EVENTS = ['pointerdown', 'pointerup', 'click', 'touchend', 'keydown'] as const;
/** The page came back: the sound may be allowed again without a gesture. */
const PAGE_EVENTS = ['visibilitychange', 'pageshow', 'focus'] as const;

/** H1: what stays of the music and of the birds, the river and the surf for whoever is in a room. */
export const INDOOR_MUSIC = 0.45;
export const INDOOR_AMBIENT = 0.15;
/** Tries without a gesture run at most this often. */
export const AUTO_RESUME_INTERVAL_MS = 1_000;
/** A gesture must lead to a running context within this time, else the context counts as dead. */
export const UNLOCK_TIMEOUT_MS = 1_500;
/** A `running` context whose clock stands still this long is dead too. */
export const CLOCK_STALL_MS = 2_000;
/** A dead context is replaced at most this often. */
export const RESTART_INTERVAL_MS = 10_000;

function defaultUserActive(event: Event): boolean {
  if (!event.isTrusted) return false;
  // Missing in older browsers: then every trusted gesture is worth a try.
  const activation = (navigator as { userActivation?: { isActive: boolean } }).userActivation;
  return activation?.isActive !== false;
}

function defaultVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}

/** Esc never activates a page; creating or resuming a context on it breaks WebKit (see above). */
function isEscape(event: Event): boolean {
  return event.type === 'keydown' && (event as KeyboardEvent).key === 'Escape';
}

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
  const userActive = options.userActive ?? defaultUserActive;
  const visible = options.visible ?? defaultVisible;
  const engine = new AudioEngine({
    baseUrl: options.baseUrl,
    createContext: options.createContext ?? createBrowserAudioContext,
    fetchFile: options.fetchFile ?? fetchAudioFile,
    log: options.log ?? defaultLog,
    random: options.random ?? Math.random,
    now,
    supported: options.createContext !== undefined || typeof AudioContext !== 'undefined',
    onState: () => stateChanged(),
    onLoopFailed: (retryInMs) => {
      cancelLoopRetry ??= schedule(() => {
        cancelLoopRetry = null;
        engine.retryLoops();
        refresh();
      }, retryInMs);
    },
  });
  const director = new MusicDirector(rules);
  const guide = options.guide === undefined ? bakedWorldGuide() : options.guide;
  const voices = options.voices === undefined ? bakedVoiceCatalog()?.rules : options.voices;
  const speech = voices ? new Speech(engine, voices, now) : null;
  const skillSounds: Readonly<Record<string, SkillSounds>> = manifest.skills ?? {};
  const filesOf = (late: boolean) =>
    SFX_IDS.flatMap((id) => {
      const entry = manifest.sfx[id];
      return entry && (entry.late === true) === late ? entry.files : [];
    });
  let listener: Point2 | null = null;
  /** P1: level of the surf, null = no tide where the character stands. */
  let surf: number | null = null;
  /** PV1: somebody listens. */
  let silent = false;
  /** H1: the character is in a room. */
  let indoors = false;
  let cancelLinger: (() => void) | null = null;
  let cancelLoopRetry: (() => void) | null = null;
  /** R2.1: the `late` sounds: not asked for, waiting for their time, or wanted. */
  let late: 'no' | 'soon' | 'yes' = 'no';
  let cancelLate: (() => void) | null = null;
  let disposed = false;
  /** M6.1: end of the melody of a completed quest, and the level-up that waits for it. */
  let melodyEndsAt = Number.NEGATIVE_INFINITY;
  let cancelLevelUp: (() => void) | null = null;

  const gestureTarget =
    options.gestureTarget !== undefined
      ? options.gestureTarget
      : typeof window === 'undefined'
        ? null
        : window;

  const stateListeners = new Set<() => void>();
  let lastState = engine.state;
  let everRan = false;
  let cancelAutoResume: (() => void) | null = null;
  let lastAutoResumeAt = Number.NEGATIVE_INFINITY;
  let cancelWatchdog: (() => void) | null = null;
  /** The watchdog fired: the next gesture replaces the context instead of resuming it. */
  let stuck = false;
  let lastRestartAt = Number.NEGATIVE_INFINITY;
  /** Audio clock at the first gesture that saw this value (stall detection). */
  let clockSample: { clock: number | null; at: number } | null = null;

  /** `engine.start()`, plus the first loads once the context exists. */
  function unlock(): void {
    const first = !engine.running;
    if (!engine.start() || !first) return;
    engine.preload(filesOf(false));
    if (late === 'yes') engine.preload(filesOf(true));
    refresh();
  }

  function clearWatchdog(): void {
    cancelWatchdog?.();
    cancelWatchdog = null;
  }

  /** A resume without a gesture: works once the page has been activated before. */
  function autoResume(): void {
    if (disposed || !engine.running || engine.state !== 'locked' || !visible()) return;
    if (cancelAutoResume) return;
    const wait = lastAutoResumeAt + AUTO_RESUME_INTERVAL_MS - now();
    if (wait > 0) {
      cancelAutoResume = schedule(() => {
        cancelAutoResume = null;
        autoResume();
      }, wait);
      return;
    }
    lastAutoResumeAt = now();
    engine.resume();
  }

  function stateChanged(): void {
    if (disposed) return;
    const state = engine.state;
    if (state === 'running') {
      everRan = true;
      stuck = false;
      clearWatchdog();
    }
    if (state !== lastState) {
      lastState = state;
      speech?.soundChanged();
      for (const listener of [...stateListeners]) listener();
    }
    // An interruption ends in `suspended`, which is a change from `interrupted`, not of `state`.
    if (state === 'locked' && everRan) autoResume();
  }

  /** Whether the clock of a `running` context has stood still since an earlier gesture. */
  function clockStalled(): boolean {
    const clock = engine.clock;
    if (clockSample?.clock !== clock) {
      clockSample = { clock, at: now() };
      return false;
    }
    return now() - clockSample.at >= CLOCK_STALL_MS;
  }

  const onGesture = (event: Event): void => {
    if (disposed || engine.state === 'unavailable') return;
    const running = engine.state === 'running';
    if (running && !clockStalled()) return;
    if (isEscape(event) || !userActive(event)) return;
    if ((running || stuck) && now() - lastRestartAt >= RESTART_INTERVAL_MS) {
      lastRestartAt = now();
      stuck = false;
      clockSample = null;
      if (engine.restart()) {
        speech?.reset();
        refresh();
      }
    } else {
      unlock();
    }
    if (engine.state !== 'locked' || cancelWatchdog) return;
    cancelWatchdog = schedule(() => {
      cancelWatchdog = null;
      stuck = engine.state === 'locked' && visible();
    }, UNLOCK_TIMEOUT_MS);
  };

  const onPageEvent = (): void => {
    clockSample = null; // a hidden page may stop the clock
    autoResume();
  };

  for (const type of GESTURE_EVENTS) {
    gestureTarget?.addEventListener(type, onGesture, { capture: true, passive: true });
  }
  for (const type of PAGE_EVENTS) {
    gestureTarget?.addEventListener(type, onPageEvent, { capture: true });
  }

  /** Re-evaluates music and ambient and re-arms the combat linger timer. */
  function refresh(): void {
    if (disposed || !engine.running) return;
    const at = now();
    const decision = director.decide(at);
    const fade = rules.crossfade_s;
    // M6.3: a manifest without the optional `port` plays `town` there (same key: no restart).
    const music = decision.music === 'port' && !manifest.music.port ? 'town' : decision.music;
    const place = surf !== null && decision.ambient !== null ? 'port' : decision.ambient;
    const ambient = place === 'port' && !manifest.ambient.port ? 'town' : place;
    const level = place === 'port' ? (surf ?? 1) : 1;
    engine.setLoopLevel('ambient', silent ? 0 : level * (indoors ? INDOOR_AMBIENT : 1));
    engine.setLoopLevel('music', silent ? 0 : indoors ? INDOOR_MUSIC : 1);
    engine.playLoop('music', music, (music && manifest.music[music]) || null, fade);
    engine.playLoop('ambient', ambient, (ambient && manifest.ambient[ambient]) || null, fade);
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

  /** Sounds of the fights come once the world stands, not with what it needs to stand. */
  function loadLate(): void {
    if (late !== 'no') return;
    late = 'soon';
    cancelLate = schedule(() => {
      cancelLate = null;
      late = 'yes';
      if (engine.running) engine.preload(filesOf(true));
    }, rules.late_load_s * 1000);
  }

  function soundAt(id: SfxId, at: Point2 | null): void {
    if (!at) return play(id, 1, null);
    const listenerYaw = options.listenerYaw?.() ?? null;
    const from = placed(at, { listener, listenerYaw, rules });
    if (from) play(id, from.gain, from.pan);
  }

  function play(id: SfxId, gain: number, pan: number | null): void {
    if (disposed) return;
    // The quest sounds of M6.1 are optional in the manifest: silent without an entry.
    const entry = manifest.sfx[id];
    if (entry) engine.playOneShot(id, entry, gain, pan, rules.max_voices_per_sfx);
  }

  return {
    get state() {
      return engine.state;
    },
    onStateChange(listener) {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    setVolumes(settings) {
      if (disposed) return;
      engine.setVolumes(settings);
      speech?.soundChanged();
    },
    setScreen(screen) {
      director.setScreen(screen);
      if (screen !== 'world') {
        listener = surf = null;
        indoors = silent = false;
      }
      refresh();
    },
    ui(sound) {
      play(uiSfx(sound), 1, null);
      const melody = QUEST_MELODY_MS[sound];
      if (melody !== undefined) melodyEndsAt = Math.max(melodyEndsAt, now() + melody);
    },
    setZone(zone, scene) {
      const areas = zone.id === undefined ? [] : zoneGuideOf(guide, zone.id).areas;
      director.setTowns(townSpots(zone, scene, rules, areas));
      refresh();
      loadLate();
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
        skills: skillSounds,
      });
      for (const sound of plan.sounds) play(sound.id, sound.gain, sound.pan);
      if (plan.ownCombat) director.markOwnCombat(now());
      if (plan.ownKilled) director.died();
      if (plan.ownCombat || plan.ownKilled) refresh();
    },
    skillSound(skillId, part, at) {
      const sound = skillSounds[skillId]?.[part];
      if (sound !== undefined) soundAt(sound, at);
    },
    soundAt,
    setSilence(next) {
      if (next === silent) return;
      silent = next;
      refresh();
    },
    setSurf(level) {
      surf = level;
      refresh();
    },
    setIndoors(now) {
      if (now === indoors) return;
      indoors = now;
      refresh();
    },
    seaTone(tone, at) {
      if (disposed) return;
      const { farM, nearM, volume } = SEA_TONE_REACH[tone];
      const from = placed(at, {
        listener,
        listenerYaw: options.listenerYaw?.() ?? null,
        rules: { ...rules, sfx_ref_distance_m: nearM, sfx_max_distance_m: farM },
      });
      if (from) engine.playTone(tone, (rate) => seaTone(tone, rate), from.gain * volume, from.pan);
    },
    loadFiles(files) {
      if (disposed || !engine.audible('sfx')) return false;
      engine.preload(files);
      return true;
    },
    fileAt(file, at, { maxM, rate, refM, volume }) {
      if (disposed || !engine.audible('sfx')) return null;
      const listenerYaw = options.listenerYaw?.() ?? null;
      const reach = { sfx_ref_distance_m: refM, sfx_max_distance_m: maxM };
      const from = placed(at, { listener, listenerYaw, rules: reach });
      if (!from) return null;
      return engine.playFile(file, { bus: 'sfx', gain: volume * from.gain, pan: from.pan, rate });
    },
    levelUp() {
      if (disposed || cancelLevelUp) return;
      const ring = () => {
        cancelLevelUp = null;
        const wait = melodyEndsAt - now();
        if (wait > 0) cancelLevelUp = schedule(ring, wait);
        else play('level_up', 1, null);
      };
      cancelLevelUp = schedule(ring, LEVEL_UP_HOLD_MS);
    },
    died() {
      director.died();
      play('player_death', 1, null);
      refresh();
    },
    prepareSpeech(files) {
      if (!disposed) speech?.prepare(files);
    },
    speak: (file) => (disposed || !speech ? Promise.resolve(false) : speech.speak(file)),
    get speaking() {
      return !disposed && speech?.speaking === true;
    },
    hush: () => !disposed && speech?.hush() === true,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const type of GESTURE_EVENTS) {
        gestureTarget?.removeEventListener(type, onGesture, { capture: true });
      }
      for (const type of PAGE_EVENTS) {
        gestureTarget?.removeEventListener(type, onPageEvent, { capture: true });
      }
      stateListeners.clear();
      clearWatchdog();
      cancelAutoResume?.();
      cancelLoopRetry?.();
      cancelLinger?.();
      cancelLinger = null;
      cancelLevelUp?.();
      cancelLate?.();
      engine.dispose();
    },
  };
}
