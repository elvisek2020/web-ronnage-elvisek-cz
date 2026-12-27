/**
 * Web Audio engine (M4.4 §6.1–6.3): the bus graph, volumes, file loading with a missing-file
 * memory, looping tracks with crossfade (music, ambient) and capped one-shot voices.
 *
 * `destination ← master ← { duck ← music, sfx, ui, duck ← ambient, voice }`. Music/ambient tracks:
 * `source → trackGain → bus`; one-shots: `source → voiceGain (→ panner) → sfx | ui`. The two ducks (M6.5) step back
 * while somebody speaks (`speech.ts`); the gain of a bus belongs to its slider.
 *
 * The engine only knows the minimal `AudioContextLike` surface below, so tests run it against a
 * fake context in node (`testing/fake-audio-context.ts`). Nothing here throws on a missing or
 * undecodable file: the path is remembered as missing for the page lifetime and logged once.
 *
 * M4.15 (docs/milestones/M4.15.md §3): `resume()` acts on every state but `running` and `closed`
 * (WebKit also has `interrupted`), `restart()` replaces a dead context, a failed download (network,
 * 5xx) is retried later and only a real 404 / HTML / undecodable file counts as missing.
 */
import type { AudioLoop, SfxEntry, SfxId } from '@ronnage/content-schema';
import {
  AUDIO_CHANNELS,
  VOLUME_MAX,
  VOLUME_MIN,
  type AudioChannel,
  type AudioSettings,
} from '../settings/settings-schema';
import { audioFileUrl } from './manifest';
import { pickVariant } from './sfx';
import type { AudioState } from './types';

export interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, startTime: number): unknown;
  linearRampToValueAtTime(value: number, endTime: number): unknown;
  setTargetAtTime(target: number, startTime: number, timeConstant: number): unknown;
  cancelScheduledValues(cancelTime: number): unknown;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike): unknown;
  disconnect(): void;
}

export interface GainNodeLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}

export interface StereoPannerNodeLike extends AudioNodeLike {
  readonly pan: AudioParamLike;
}

export interface AudioBufferLike {
  readonly duration: number;
}

export interface AudioBufferSourceNodeLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
  loop: boolean;
  readonly playbackRate?: AudioParamLike;
  onended: ((event: Event) => void) | null;
  start(when?: number): void;
  stop(when?: number): void;
}

/** A buffer filled by code (P1). */
export interface ToneBufferLike extends AudioBufferLike {
  copyToChannel(source: Float32Array<ArrayBuffer>, channel: number): void;
}

/** The part of `AudioContext` the engine uses (a real `AudioContext` satisfies it). */
export interface AudioContextLike {
  readonly currentTime: number;
  readonly state: string;
  readonly destination: AudioNodeLike;
  onstatechange: ((event: Event) => void) | null;
  createGain(): GainNodeLike;
  createStereoPanner(): StereoPannerNodeLike;
  createBufferSource(): AudioBufferSourceNodeLike;
  readonly sampleRate?: number;
  createBuffer?(channels: number, length: number, rate: number): ToneBufferLike;
  decodeAudioData(data: ArrayBuffer): Promise<AudioBufferLike>;
  resume(): Promise<void>;
  close(): Promise<void>;
}

export type Bus = Exclude<AudioChannel, 'master'>;
export type LoopSlot = 'music' | 'ambient';

/** Volume changes ramp exponentially with this time constant (no clicks, ~50 ms). */
export const VOLUME_RAMP_TIME_CONSTANT_S = 0.05;
/** … and a loop follows its level in this time (s). */
const LEVEL_TIME_CONSTANT_S = 1.2;

/** A failed download (network, 5xx) is tried again on the first request after this time. */
export const LOAD_RETRY_MS = 30_000;

/** The file does not exist (404, the SPA fallback page): never asked for again. */
export class AudioFileMissingError extends Error {
  override readonly name = 'AudioFileMissingError';
}

/** Bus gain of a channel: muted → 0, else the slider squared (perceptually even steps). */
export function channelGain(channel: { volume: number; muted: boolean }): number {
  if (channel.muted) return 0;
  const fraction = Math.max(VOLUME_MIN, Math.min(VOLUME_MAX, channel.volume)) / VOLUME_MAX;
  return fraction * fraction;
}

/** Default loader: `fetch` → bytes; 404/410 and the SPA fallback (HTML) count as missing. */
export async function fetchAudioFile(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (response.status === 404 || response.status === 410) {
    throw new AudioFileMissingError(`HTTP ${response.status}`);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const type = response.headers.get('content-type') ?? '';
  if (type.includes('text/html')) throw new AudioFileMissingError('not an audio file');
  return response.arrayBuffer();
}

/** Default context factory: null where Web Audio does not exist (→ silent). */
export function createBrowserAudioContext(): AudioContextLike | null {
  return typeof AudioContext === 'undefined' ? null : new AudioContext();
}

export interface AudioEngineOptions {
  baseUrl: string;
  createContext: () => AudioContextLike | null;
  fetchFile: (url: string) => Promise<ArrayBuffer>;
  log: (message: string) => void;
  random: () => number;
  /** Milliseconds clock (retry of failed downloads). */
  now: () => number;
  /** False = no Web Audio in this browser: `unavailable` from the start. Default true. */
  supported?: boolean;
  /** The context (or its state) changed; read `state`. */
  onState?: () => void;
  /** The file of a wanted loop could not be downloaded: call `retryLoops()` after the delay. */
  onLoopFailed?: (retryInMs: number) => void;
}

interface Track {
  source: AudioBufferSourceNodeLike;
  gain: GainNodeLike;
  /** Volume of its entry, and when it has faded in (audio clock). */
  volume: number;
  fadedInAt: number;
  /** The level it was started or last turned to. */
  level: number;
}

interface LoopState {
  /** Wanted context id (null = silence); the same id again changes nothing. */
  key: string | null;
  /** Bumped on every change, so a slow load never starts an outdated track. */
  generation: number;
  track: Track | null;
  /** The download of the wanted file failed and waits for `retryLoops()`. */
  failed: boolean;
  /** P1: times the volume of the entry (`setLoopLevel`). */
  level: number;
}

function idleLoop(): LoopState {
  return { key: null, generation: 0, track: null, failed: false, level: 1 };
}

/** How a short sound is played: `gain` with its own volume in it, `pan` null = centred. */
export interface ShortSound {
  readonly bus: Bus;
  readonly gain: number;
  readonly pan: number | null;
  readonly rate?: number | undefined;
}

/** A playing clip of the bus „voice“ (M6.5). */
export interface Clip {
  /** Fades out and stops; one that has not begun yet never does. False = nothing of it was heard. */
  stop(fadeS: number): boolean;
}

interface Graph {
  master: GainNodeLike;
  ducks: Record<LoopSlot, GainNodeLike>;
  buses: Record<Bus, GainNodeLike>;
}

export class AudioEngine {
  private context: AudioContextLike | null = null;
  private graph: Graph | null = null;
  /** `createContext` gave nothing (or threw): silent for good. */
  private silent: boolean;
  private disposed = false;
  private volumes: AudioSettings | null = null;
  private readonly buffers = new Map<string, AudioBufferLike>();
  private readonly loading = new Map<string, Promise<AudioBufferLike | null>>();
  private readonly missing = new Set<string>();
  /** Every path somebody has asked for (`playFile` asks for a lost one again, never for one nobody wanted). */
  private readonly asked = new Set<string>();
  /** Path → earliest time of the next try after a failed download. */
  private readonly retryAt = new Map<string, number>();
  private readonly loops: Record<LoopSlot, LoopState> = {
    music: idleLoop(),
    ambient: idleLoop(),
  };
  /** Playing voices per sfx id; a restart starts a new map (old sources count into the old one). */
  private voices = new Map<SfxId, number>();
  private readonly activeSources = new Set<AudioBufferSourceNodeLike>();

  constructor(private readonly options: AudioEngineOptions) {
    this.silent = options.supported === false;
  }

  /** Whether the context exists (after the unlocking gesture). */
  get running(): boolean {
    return this.graph !== null;
  }

  /**
   * What the player hears: `locked` = no context yet or the browser holds it (`suspended`, WebKit's
   * `interrupted`), `running` = sound comes out, `unavailable` = no Web Audio.
   */
  get state(): AudioState {
    if (this.silent || this.disposed) return 'unavailable';
    return this.context?.state === 'running' ? 'running' : 'locked';
  }

  /** The audio clock (stands still in a dead context); null without a context. */
  get clock(): number | null {
    return this.context?.currentTime ?? null;
  }

  /**
   * Creates the context and the bus graph (call from a user gesture). Returns whether audio runs;
   * a second call only resumes a held context.
   */
  start(): boolean {
    if (this.disposed || this.silent) return false;
    if (this.context) {
      this.resume();
      return true;
    }
    const context = this.createContext();
    if (!context) {
      this.silent = true;
      this.options.onState?.();
      return false;
    }
    this.adopt(context);
    return true;
  }

  /**
   * Asks the browser to run the context again. Acts on every state but `running` and `closed`: after
   * a gesture without user activation WebKit answers `interrupted`, not `suspended`. Harmless when
   * the browser refuses or leaves the promise pending.
   */
  resume(): void {
    const context = this.context;
    if (!context || context.state === 'running' || context.state === 'closed') return;
    try {
      void context.resume().catch(() => {});
    } catch {
      // Some browsers throw synchronously in odd states; the next gesture tries again.
    }
  }

  /**
   * Replaces a context that does not come back (call from a user gesture). Decoded buffers stay
   * usable; the loops are silent afterwards, the caller asks for them again (`playLoop`).
   */
  restart(): boolean {
    const old = this.context;
    if (this.disposed || this.silent || !old) return false;
    const next = this.createContext();
    if (!next) return false; // keep the old one, it may still wake up
    old.onstatechange = null;
    for (const state of Object.values(this.loops)) {
      state.key = null;
      state.generation += 1;
      state.track = null;
      state.failed = false;
    }
    this.activeSources.clear();
    this.voices = new Map();
    this.loading.clear(); // a decode running in the old context may fail when it closes
    this.adopt(next);
    void old.close().catch(() => {});
    return true;
  }

  /** Remembers the volumes; applies them (ramped) when the graph exists. */
  setVolumes(volumes: AudioSettings): void {
    this.volumes = volumes;
    if (this.graph) this.applyVolumes(volumes, true);
  }

  /**
   * Decoded buffer of `path`, or null when there is none (never throws). A missing file is never
   * asked for again, a failed download first after `LOAD_RETRY_MS`.
   */
  load(path: string): Promise<AudioBufferLike | null> {
    this.asked.add(path);
    const cached = this.buffers.get(path);
    if (cached) return Promise.resolve(cached);
    if (this.missing.has(path)) return Promise.resolve(null);
    const pending = this.loading.get(path);
    if (pending) return pending;
    if (!this.context || this.options.now() < (this.retryAt.get(path) ?? 0)) {
      return Promise.resolve(null);
    }
    const promise = this.decode(path).finally(() => {
      if (this.loading.get(path) === promise) this.loading.delete(path);
    });
    this.loading.set(path, promise);
    return promise;
  }

  /** Starts loading every path in the background. */
  preload(paths: Iterable<string>): void {
    for (const path of paths) void this.load(path);
  }

  /** Forgets a decoded file; the next `load` asks for it again. What plays goes on. */
  release(path: string): void {
    this.buffers.delete(path);
  }

  isMissing(path: string): boolean {
    return this.missing.has(path);
  }

  /**
   * Switches a looping slot to the context `key` (null = silence) with a crossfade of `fadeS`:
   * the old track fades out and stops, the new one fades in to its volume once loaded. The same
   * key again does nothing; a missing file leaves the slot silent.
   */
  playLoop(slot: LoopSlot, key: string | null, entry: AudioLoop | null, fadeS: number): void {
    const context = this.context;
    const graph = this.graph;
    const state = this.loops[slot];
    if (!context || !graph || this.disposed || state.key === key) return;
    state.key = key;
    state.failed = false;
    const generation = ++state.generation;
    if (state.track) {
      this.fadeOut(context, state.track, fadeS);
      state.track = null;
    }
    if (key === null || !entry) return;
    void this.load(entry.file).then((buffer) => {
      if (this.disposed || state.generation !== generation) return;
      if (!buffer) {
        const retryAt = this.retryAt.get(entry.file);
        if (retryAt === undefined) return;
        state.failed = true;
        this.options.onLoopFailed?.(Math.max(0, retryAt - this.options.now()));
        return;
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const gain = context.createGain();
      const now = context.currentTime;
      gain.gain.value = 0;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(Math.min(1, entry.volume * state.level), now + fadeS);
      source.connect(gain);
      gain.connect(graph.buses[slot]);
      this.track(source, () => {
        source.disconnect();
        gain.disconnect();
      });
      source.start();
      state.track = {
        source,
        gain,
        volume: entry.volume,
        fadedInAt: now + fadeS,
        level: state.level,
      };
    });
  }

  /**
   * P1: a loop louder or quieter than its entry, for what plays and what comes. A track that still fades in keeps its way: ask again
   * later. False = not yet.
   */
  setLoopLevel(slot: LoopSlot, level: number): boolean {
    const state = this.loops[slot];
    const clock = this.context?.currentTime ?? 0;
    const { track } = state;
    state.level = level;
    if (!track || track.level === level) return true;
    if (clock < track.fadedInAt) return false;
    track.level = level;
    track.gain.gain.setTargetAtTime(
      Math.min(1, track.volume * level),
      clock,
      LEVEL_TIME_CONSTANT_S,
    );
    return true;
  }

  /** P1: plays samples made in code (`make`, once per `key`) on the bus of the effects. One rings into the other, as strokes of a bell do. */
  playTone(
    key: string,
    make: (rate: number) => Float32Array<ArrayBuffer>,
    gain: number,
    pan: number | null,
  ): boolean {
    const context = this.context;
    const graph = this.graph;
    if (!context?.createBuffer || !graph || this.disposed || context.state !== 'running')
      return false;
    let buffer = this.buffers.get(key);
    if (!buffer) {
      const rate = context.sampleRate ?? 44_100;
      const samples = make(rate);
      const made = context.createBuffer(1, samples.length, rate);
      made.copyToChannel(samples, 0);
      this.buffers.set(key, (buffer = made));
    }
    this.begin(context, graph, buffer, { bus: 'sfx', gain, pan }, () => {});
    return true;
  }

  /** Forgets loops whose download failed, so the next `playLoop` asks for them again. */
  retryLoops(): void {
    for (const state of Object.values(this.loops)) {
      if (state.failed) state.key = null;
      state.failed = false;
    }
  }

  /** Current context id of a slot (tests, debugging). */
  loopKey(slot: LoopSlot): string | null {
    return this.loops[slot].key;
  }

  /**
   * Plays one variant of `entry` at `gain` × its volume, optionally panned. Dropped when the
   * voice cap of `id` is reached, no variant is loaded yet or the context is held (a missing or
   * still loading file is silence, not a late sound, and nothing piles up during an interruption).
   * Returns whether a voice started.
   */
  playOneShot(
    id: SfxId,
    entry: SfxEntry,
    gain: number,
    pan: number | null,
    maxVoices: number,
  ): boolean {
    const context = this.context;
    const graph = this.graph;
    if (!context || !graph || this.disposed || context.state !== 'running') return false;
    const voices = this.voices;
    const playing = voices.get(id) ?? 0;
    if (playing >= maxVoices) return false;
    const loaded = entry.files.filter((path) => this.buffers.has(path));
    if (loaded.length < entry.files.length) this.preload(entry.files);
    if (loaded.length === 0) return false;
    const buffer = this.buffers.get(pickVariant(loaded, this.options.random));
    if (!buffer) return false;

    voices.set(id, playing + 1);
    const { bus, rate, volume } = entry;
    this.begin(context, graph, buffer, { bus, rate, gain: volume * gain, pan }, () => {
      voices.set(id, Math.max(0, (voices.get(id) ?? 1) - 1));
    });
    return true;
  }

  /**
   * One file by itself, without the cap of `playOneShot`: whoever asks counts. Returns how long it lasts (ms), null = it is not loaded or
   * the context is held.
   */
  playFile(path: string, sound: ShortSound): number | null {
    const { context, graph } = this;
    const buffer = this.buffers.get(path);
    if (!context || !graph || context.state !== 'running') return null;
    if (!buffer) {
      // Its download failed, or `restart` came while it was decoded: tried again, for the next time.
      if (this.asked.has(path)) void this.load(path);
      return null;
    }
    this.begin(context, graph, buffer, sound, () => {});
    return (buffer.duration * 1000) / (sound.rate ?? 1);
  }

  /** Whether a sound on `bus` would be heard now: the context runs, neither the bus nor the whole is at 0. */
  audible(bus: Bus): boolean {
    const { volumes } = this;
    if (this.state !== 'running') return false;
    return !volumes || channelGain(volumes.master) * channelGain(volumes[bus]) > 0;
  }

  /**
   * M6.5: a loaded clip on the bus „voice“, not before `atS` of the audio clock. Null = it is not loaded or the context is
   * held.
   */
  playClip(path: string, volume: number, atS: number, onEnded: () => void): Clip | null {
    const { context, graph } = this;
    const buffer = this.buffers.get(path);
    if (!context || !graph || !buffer || context.state !== 'running') return null;
    const source = context.createBufferSource();
    source.buffer = buffer;
    const gain = context.createGain();
    gain.gain.value = volume;
    source.connect(gain);
    gain.connect(graph.buses.voice);
    this.track(source, () => {
      source.disconnect();
      gain.disconnect();
      onEnded();
    });
    const beginsAt = Math.max(context.currentTime, atS);
    source.start(beginsAt);
    return {
      stop: (fadeS) => {
        const begun = context.currentTime >= beginsAt;
        this.fadeOut(context, { source, gain }, begun ? fadeS : 0);
        return begun;
      },
    };
  }

  /** M6.5: music and surroundings go to these parts of their volume, almost there after `overS`. */
  duck(parts: Readonly<Record<LoopSlot, number>>, overS: number): void {
    const { context, graph } = this;
    if (!context || !graph) return;
    for (const slot of ['music', 'ambient'] as const) {
      // Three time constants are 95 % of the way; it starts from wherever the last change has got to.
      graph.ducks[slot].gain.setTargetAtTime(parts[slot], context.currentTime, overS / 3);
    }
  }

  /** Number of playing voices of `id` (tests, debugging). */
  voiceCount(id: SfxId): number {
    return this.voices.get(id) ?? 0;
  }

  /** Stops every source and closes the context; the engine stays silent afterwards. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const source of this.activeSources) {
      try {
        source.stop();
      } catch {
        // Already stopped.
      }
    }
    this.activeSources.clear();
    const context = this.context;
    this.context = null;
    this.graph = null;
    if (context) {
      context.onstatechange = null;
      void context.close().catch(() => {});
    }
  }

  private createContext(): AudioContextLike | null {
    try {
      return this.options.createContext();
    } catch {
      return null;
    }
  }

  /** Builds the bus graph in a new context, applies the volumes and asks it to run. */
  private adopt(context: AudioContextLike): void {
    this.context = context;
    const into = (target: AudioNodeLike): GainNodeLike => {
      const node = context.createGain();
      node.connect(target);
      return node;
    };
    const master = into(context.destination);
    const ducks = { music: into(master), ambient: into(master) };
    this.graph = {
      master,
      ducks,
      buses: {
        music: into(ducks.music),
        sfx: into(master),
        ui: into(master),
        ambient: into(ducks.ambient),
        voice: into(master),
      },
    };
    if (this.volumes) this.applyVolumes(this.volumes, false);
    context.onstatechange = () => this.options.onState?.();
    this.resume();
    this.options.onState?.();
  }

  private async decode(path: string): Promise<AudioBufferLike | null> {
    let data: ArrayBuffer;
    try {
      data = await this.options.fetchFile(audioFileUrl(this.options.baseUrl, path));
    } catch (error) {
      if (error instanceof AudioFileMissingError) return this.markMissing(path);
      this.retryAt.set(path, this.options.now() + LOAD_RETRY_MS);
      this.options.log(`[audio] download failed ${path}`);
      return null;
    }
    this.retryAt.delete(path);
    // The context is read here, not before the download: a restart may have replaced it meanwhile.
    const context = this.context;
    if (!context) return null;
    try {
      const buffer = await context.decodeAudioData(data);
      this.buffers.set(path, buffer);
      return buffer;
    } catch {
      // A context closed by a restart fails too; then the file is not to blame.
      return this.context === context ? this.markMissing(path) : null;
    }
  }

  private markMissing(path: string): null {
    this.missing.add(path);
    this.options.log(`[audio] missing ${path}`);
    return null;
  }

  private applyVolumes(volumes: AudioSettings, ramp: boolean): void {
    const graph = this.graph;
    const context = this.context;
    if (!graph || !context) return;
    for (const channel of AUDIO_CHANNELS) {
      const node = channel === 'master' ? graph.master : graph.buses[channel];
      const value = channelGain(volumes[channel]);
      if (ramp) {
        node.gain.setTargetAtTime(value, context.currentTime, VOLUME_RAMP_TIME_CONSTANT_S);
      } else {
        node.gain.value = value;
      }
    }
  }

  private begin(
    context: AudioContextLike,
    graph: Graph,
    buffer: AudioBufferLike,
    { bus, gain, pan, rate }: ShortSound,
    ended: () => void,
  ): void {
    const source = context.createBufferSource();
    source.buffer = buffer;
    if (rate !== undefined && source.playbackRate) source.playbackRate.value = rate;
    const voiceGain = context.createGain();
    voiceGain.gain.value = gain;
    source.connect(voiceGain);
    let panner: StereoPannerNodeLike | null = null;
    if (pan !== null) {
      panner = context.createStereoPanner();
      panner.pan.value = pan;
      voiceGain.connect(panner);
      panner.connect(graph.buses[bus]);
    } else {
      voiceGain.connect(graph.buses[bus]);
    }
    this.track(source, () => {
      ended();
      source.disconnect();
      voiceGain.disconnect();
      panner?.disconnect();
    });
    source.start();
  }

  private fadeOut(
    context: AudioContextLike,
    track: Pick<Track, 'gain' | 'source'>,
    fadeS: number,
  ): void {
    const now = context.currentTime;
    const param = track.gain.gain;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(0, now + fadeS);
    track.source.stop(now + fadeS);
  }

  private track(source: AudioBufferSourceNodeLike, cleanup: () => void): void {
    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
      cleanup();
    };
  }
}
