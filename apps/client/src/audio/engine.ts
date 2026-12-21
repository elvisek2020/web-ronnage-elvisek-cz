/**
 * Web Audio engine (M4.4 §6.1–6.3): the bus graph, volumes, file loading with a missing-file
 * memory, looping tracks with crossfade (music, ambient) and capped one-shot voices.
 *
 * `destination ← master ← { music, sfx, ui, ambient }`. Music/ambient tracks:
 * `source → trackGain → bus`; one-shots: `source → voiceGain (→ panner) → sfx | ui`.
 *
 * The engine only knows the minimal `AudioContextLike` surface below, so tests run it against a
 * fake context in node (`testing/fake-audio-context.ts`). Nothing here throws on a missing or
 * undecodable file: the path is remembered as missing for the page lifetime and logged once.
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
  onended: ((event: Event) => void) | null;
  start(when?: number): void;
  stop(when?: number): void;
}

/** The part of `AudioContext` the engine uses (a real `AudioContext` satisfies it). */
export interface AudioContextLike {
  readonly currentTime: number;
  readonly state: string;
  readonly destination: AudioNodeLike;
  createGain(): GainNodeLike;
  createStereoPanner(): StereoPannerNodeLike;
  createBufferSource(): AudioBufferSourceNodeLike;
  decodeAudioData(data: ArrayBuffer): Promise<AudioBufferLike>;
  resume(): Promise<void>;
  close(): Promise<void>;
}

export type Bus = Exclude<AudioChannel, 'master'>;
export type LoopSlot = 'music' | 'ambient';

/** Volume changes ramp exponentially with this time constant (no clicks, ~50 ms). */
export const VOLUME_RAMP_TIME_CONSTANT_S = 0.05;

/** Bus gain of a channel: muted → 0, else the slider squared (perceptually even steps). */
export function channelGain(channel: { volume: number; muted: boolean }): number {
  if (channel.muted) return 0;
  const fraction = Math.max(VOLUME_MIN, Math.min(VOLUME_MAX, channel.volume)) / VOLUME_MAX;
  return fraction * fraction;
}

/** Default loader: `fetch` → bytes; non-2xx and the SPA fallback (HTML) count as missing. */
export async function fetchAudioFile(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const type = response.headers.get('content-type') ?? '';
  if (type.includes('text/html')) throw new Error('not an audio file');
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
}

interface Track {
  source: AudioBufferSourceNodeLike;
  gain: GainNodeLike;
}

interface LoopState {
  /** Wanted context id (null = silence); the same id again changes nothing. */
  key: string | null;
  /** Bumped on every change, so a slow load never starts an outdated track. */
  generation: number;
  track: Track | null;
}

interface Graph {
  master: GainNodeLike;
  buses: Record<Bus, GainNodeLike>;
}

export class AudioEngine {
  private context: AudioContextLike | null = null;
  private graph: Graph | null = null;
  /** `createContext` gave nothing (or threw): silent for good. */
  private silent = false;
  private disposed = false;
  private volumes: AudioSettings | null = null;
  private readonly buffers = new Map<string, AudioBufferLike>();
  private readonly loading = new Map<string, Promise<AudioBufferLike | null>>();
  private readonly missing = new Set<string>();
  private readonly loops: Record<LoopSlot, LoopState> = {
    music: { key: null, generation: 0, track: null },
    ambient: { key: null, generation: 0, track: null },
  };
  private readonly voices = new Map<SfxId, number>();
  private readonly activeSources = new Set<AudioBufferSourceNodeLike>();

  constructor(private readonly options: AudioEngineOptions) {}

  /** Whether the context exists (after the unlocking gesture). */
  get running(): boolean {
    return this.graph !== null;
  }

  /** The context exists but the browser still holds it suspended (needs another gesture). */
  get suspended(): boolean {
    return this.context?.state === 'suspended';
  }

  /**
   * Creates the context and the bus graph (call from a user gesture). Returns whether audio runs;
   * a second call only resumes a suspended context.
   */
  start(): boolean {
    if (this.disposed || this.silent) return false;
    if (this.context) {
      this.resume();
      return true;
    }
    let context: AudioContextLike | null = null;
    try {
      context = this.options.createContext();
    } catch {
      context = null;
    }
    if (!context) {
      this.silent = true;
      return false;
    }
    this.context = context;
    const master = context.createGain();
    master.connect(context.destination);
    const bus = (): GainNodeLike => {
      const node = context.createGain();
      node.connect(master);
      return node;
    };
    this.graph = { master, buses: { music: bus(), sfx: bus(), ui: bus(), ambient: bus() } };
    if (this.volumes) this.applyVolumes(this.volumes, false);
    this.resume();
    return true;
  }

  /** Remembers the volumes; applies them (ramped) when the graph exists. */
  setVolumes(volumes: AudioSettings): void {
    this.volumes = volumes;
    if (this.graph) this.applyVolumes(volumes, true);
  }

  /** Decoded buffer of `path`, or null when it is missing (never throws, never retries). */
  load(path: string): Promise<AudioBufferLike | null> {
    const cached = this.buffers.get(path);
    if (cached) return Promise.resolve(cached);
    if (this.missing.has(path)) return Promise.resolve(null);
    const pending = this.loading.get(path);
    if (pending) return pending;
    const context = this.context;
    if (!context) return Promise.resolve(null);
    const promise = this.decode(context, path).finally(() => this.loading.delete(path));
    this.loading.set(path, promise);
    return promise;
  }

  /** Starts loading every path in the background. */
  preload(paths: Iterable<string>): void {
    for (const path of paths) void this.load(path);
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
    const generation = ++state.generation;
    if (state.track) {
      this.fadeOut(context, state.track, fadeS);
      state.track = null;
    }
    if (key === null || !entry) return;
    void this.load(entry.file).then((buffer) => {
      if (!buffer || this.disposed || state.generation !== generation) return;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const gain = context.createGain();
      const now = context.currentTime;
      gain.gain.value = 0;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(entry.volume, now + fadeS);
      source.connect(gain);
      gain.connect(graph.buses[slot]);
      this.track(source, () => {
        source.disconnect();
        gain.disconnect();
      });
      source.start();
      state.track = { source, gain };
    });
  }

  /** Current context id of a slot (tests, debugging). */
  loopKey(slot: LoopSlot): string | null {
    return this.loops[slot].key;
  }

  /**
   * Plays one variant of `entry` at `gain` × its volume, optionally panned. Dropped when the
   * voice cap of `id` is reached or no variant is loaded yet (a missing or still loading file is
   * silence, not a late sound). Returns whether a voice started.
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
    if (!context || !graph || this.disposed) return false;
    const playing = this.voices.get(id) ?? 0;
    if (playing >= maxVoices) return false;
    const loaded = entry.files.filter((path) => this.buffers.has(path));
    if (loaded.length < entry.files.length) this.preload(entry.files);
    if (loaded.length === 0) return false;
    const buffer = this.buffers.get(pickVariant(loaded, this.options.random));
    if (!buffer) return false;

    const source = context.createBufferSource();
    source.buffer = buffer;
    const voiceGain = context.createGain();
    voiceGain.gain.value = entry.volume * gain;
    source.connect(voiceGain);
    let panner: StereoPannerNodeLike | null = null;
    if (pan !== null) {
      panner = context.createStereoPanner();
      panner.pan.value = pan;
      voiceGain.connect(panner);
      panner.connect(graph.buses[entry.bus]);
    } else {
      voiceGain.connect(graph.buses[entry.bus]);
    }
    this.voices.set(id, playing + 1);
    this.track(source, () => {
      this.voices.set(id, Math.max(0, (this.voices.get(id) ?? 1) - 1));
      source.disconnect();
      voiceGain.disconnect();
      panner?.disconnect();
    });
    source.start();
    return true;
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
    if (context) void context.close().catch(() => {});
  }

  private async decode(context: AudioContextLike, path: string): Promise<AudioBufferLike | null> {
    try {
      const data = await this.options.fetchFile(audioFileUrl(this.options.baseUrl, path));
      const buffer = await context.decodeAudioData(data);
      this.buffers.set(path, buffer);
      return buffer;
    } catch {
      this.missing.add(path);
      this.options.log(`[audio] missing ${path}`);
      return null;
    }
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

  private fadeOut(context: AudioContextLike, track: Track, fadeS: number): void {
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

  private resume(): void {
    const context = this.context;
    if (context?.state === 'suspended') void context.resume().catch(() => {});
  }
}
