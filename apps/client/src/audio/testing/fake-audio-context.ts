/**
 * Fake Web Audio for node tests (M4.4 §6.7): records nodes, connections and `AudioParam`
 * automation; `decodeAudioData` decodes the bytes produced by `fakeFiles` and rejects HTML or
 * labels listed in `failDecode`. Test-only (imported from `*.test.ts`).
 */
import type { AudioManifest } from '@ronnage/content-schema';
import type {
  AudioBufferLike,
  AudioBufferSourceNodeLike,
  AudioContextLike,
  AudioNodeLike,
  AudioParamLike,
  GainNodeLike,
  StereoPannerNodeLike,
} from '../engine';
import { AudioFileMissingError } from '../engine';

export type ParamMethod =
  'setValueAtTime' | 'linearRampToValueAtTime' | 'setTargetAtTime' | 'cancelScheduledValues';

export interface ParamCall {
  method: ParamMethod;
  args: number[];
}

export class FakeAudioParam implements AudioParamLike {
  readonly calls: ParamCall[] = [];
  constructor(public value: number) {}
  setValueAtTime(value: number, startTime: number): void {
    this.calls.push({ method: 'setValueAtTime', args: [value, startTime] });
    this.value = value;
  }
  linearRampToValueAtTime(value: number, endTime: number): void {
    this.calls.push({ method: 'linearRampToValueAtTime', args: [value, endTime] });
  }
  setTargetAtTime(target: number, startTime: number, timeConstant: number): void {
    this.calls.push({ method: 'setTargetAtTime', args: [target, startTime, timeConstant] });
  }
  cancelScheduledValues(cancelTime: number): void {
    this.calls.push({ method: 'cancelScheduledValues', args: [cancelTime] });
  }
  /** Last recorded call of `method`, if any. */
  last(method: ParamMethod): number[] | undefined {
    return this.calls.filter((call) => call.method === method).at(-1)?.args;
  }
}

export type FakeNodeKind = 'destination' | 'gain' | 'panner' | 'source';

export class FakeNode implements AudioNodeLike {
  readonly connections: FakeNode[] = [];
  disconnected = false;
  constructor(readonly kind: FakeNodeKind) {}
  connect(destination: AudioNodeLike): AudioNodeLike {
    this.connections.push(destination as FakeNode);
    return destination;
  }
  disconnect(): void {
    this.disconnected = true;
  }
}

export class FakeGainNode extends FakeNode implements GainNodeLike {
  readonly gain = new FakeAudioParam(1);
  constructor() {
    super('gain');
  }
}

export class FakePannerNode extends FakeNode implements StereoPannerNodeLike {
  readonly pan = new FakeAudioParam(0);
  constructor() {
    super('panner');
  }
}

export class FakeAudioBuffer implements AudioBufferLike {
  readonly duration = 1;
  constructor(readonly label: string) {}
}

export class FakeBufferSource extends FakeNode implements AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  onended: ((event: Event) => void) | null = null;
  started = false;
  startedAt = 0;
  stoppedAt: number | null = null;
  constructor() {
    super('source');
  }
  get label(): string | null {
    return this.buffer instanceof FakeAudioBuffer ? this.buffer.label : null;
  }
  start(when = 0): void {
    this.started = true;
    this.startedAt = when;
  }
  stop(when = 0): void {
    this.stoppedAt = when;
  }
  /** Simulates the end of playback. */
  end(): void {
    this.onended?.(new Event('ended'));
  }
}

export class FakeAudioContext implements AudioContextLike {
  currentTime = 0;
  state: string;
  onstatechange: ((event: Event) => void) | null = null;
  readonly destination = new FakeNode('destination');
  readonly nodes: FakeNode[] = [];
  readonly failDecode = new Set<string>();
  resumeCalls = 0;
  /** Simulates a browser that ignores `resume()` outside an accepted gesture. */
  resumeKeepsSuspended = false;
  /** State after a refused `resume()` (WebKit: `interrupted`); null = unchanged. */
  refusedState: string | null = null;
  closed = false;

  constructor(state = 'running') {
    this.state = state;
  }

  createGain(): FakeGainNode {
    return this.add(new FakeGainNode());
  }
  createStereoPanner(): FakePannerNode {
    return this.add(new FakePannerNode());
  }
  readonly sampleRate = 8000;
  createBuffer(_channels: number, length: number, rate: number) {
    const buffer = new FakeAudioBuffer(`tone ${length / rate} s`);
    return Object.assign(buffer, { copyToChannel: () => undefined });
  }
  createBufferSource(): FakeBufferSource {
    return this.add(new FakeBufferSource());
  }
  decodeAudioData(data: ArrayBuffer): Promise<AudioBufferLike> {
    const label = new TextDecoder().decode(data);
    if (label.startsWith('<') || this.failDecode.has(label)) {
      return Promise.reject(new Error('EncodingError'));
    }
    return Promise.resolve(new FakeAudioBuffer(label));
  }
  resume(): Promise<void> {
    this.resumeCalls += 1;
    if (!this.resumeKeepsSuspended) this.change('running');
    else if (this.refusedState !== null) this.change(this.refusedState);
    return Promise.resolve();
  }
  /** The browser moves the context to `state` (interruption, its end, …). */
  change(state: string): void {
    if (this.state === state) return;
    this.state = state;
    this.onstatechange?.(new Event('statechange'));
  }
  close(): Promise<void> {
    this.closed = true;
    this.state = 'closed';
    return Promise.resolve();
  }

  get sources(): FakeBufferSource[] {
    return this.nodes.filter((node): node is FakeBufferSource => node instanceof FakeBufferSource);
  }
  get gains(): FakeGainNode[] {
    return this.nodes.filter((node): node is FakeGainNode => node instanceof FakeGainNode);
  }
  /** Started sources playing the buffer labelled `label`. */
  playing(label: string): FakeBufferSource[] {
    return this.sources.filter((source) => source.started && source.label === label);
  }

  private add<T extends FakeNode>(node: T): T {
    this.nodes.push(node);
    return node;
  }
}

/**
 * Fake `fetchFile`: URL → bytes of its label (decoded by `FakeAudioContext` into a buffer with
 * that label); unknown URLs reject like a 404, URLs in `offline` like a lost network. Records every
 * requested URL.
 */
export function fakeFiles(
  files: Record<string, string>,
  offline: ReadonlySet<string> = new Set(),
): {
  fetchFile: (url: string) => Promise<ArrayBuffer>;
  requests: string[];
} {
  const requests: string[] = [];
  return {
    requests,
    fetchFile(url) {
      requests.push(url);
      if (offline.has(url)) return Promise.reject(new TypeError('Failed to fetch'));
      const label = files[url];
      if (label === undefined) return Promise.reject(new AudioFileMissingError('HTTP 404'));
      return Promise.resolve(new TextEncoder().encode(label).buffer);
    },
  };
}

/** Lets pending promise chains (fetch → decode → start) settle. */
export function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** A complete manifest for tests (never use `bakedAudioManifest()` in tests). */
export function testManifest(overrides: Partial<AudioManifest['rules']> = {}): AudioManifest {
  return {
    rules: {
      crossfade_s: 2.5,
      combat_linger_s: 8,
      sfx_ref_distance_m: 6,
      sfx_max_distance_m: 40,
      max_voices_per_sfx: 4,
      town_padding_m: 4,
      town_fallback_radius_m: 30,
      late_load_s: 6,
      ...overrides,
    },
    music: {
      title: { file: 'music/title.ogg', volume: 0.8 },
      lobby: { file: 'music/lobby.ogg', volume: 0.7 },
      town: { file: 'music/town.ogg', volume: 0.6 },
      field: { file: 'music/field.ogg', volume: 0.6 },
      combat: { file: 'music/combat.ogg', volume: 0.7 },
    },
    ambient: {
      town: { file: 'ambient/town.ogg', volume: 0.5 },
      field: { file: 'ambient/field.ogg', volume: 0.5 },
    },
    sfx: {
      hit: { files: ['sfx/hit_1.ogg', 'sfx/hit_2.ogg'], volume: 0.8, bus: 'sfx' },
      crit: { files: ['sfx/crit.ogg'], volume: 0.9, bus: 'sfx' },
      miss: { files: ['sfx/miss_1.ogg'], volume: 0.6, bus: 'sfx' },
      death: { files: ['sfx/death.ogg'], volume: 0.8, bus: 'sfx' },
      player_death: { files: ['sfx/player_death.ogg'], volume: 1, bus: 'sfx' },
      level_up: { files: ['sfx/level_up.ogg'], volume: 1, bus: 'sfx' },
      ui_click: { files: ['ui/click.ogg'], volume: 0.7, bus: 'ui' },
      ui_hover: { files: ['ui/hover.ogg'], volume: 0.4, bus: 'ui' },
      menu_open: { files: ['ui/menu_open.ogg'], volume: 0.7, bus: 'ui' },
      menu_close: { files: ['ui/menu_close.ogg'], volume: 0.7, bus: 'ui' },
      coins: { files: ['sfx/coins_1.ogg'], volume: 0.8, bus: 'ui' },
    },
  };
}

/** Every file of `manifest` served at `<base>audio/<path>` with the path as its label. */
export function allFilesOf(manifest: AudioManifest, base = '/'): Record<string, string> {
  const paths = [
    ...Object.values(manifest.music).map((entry) => entry.file),
    ...Object.values(manifest.ambient).map((entry) => entry.file),
    ...Object.values(manifest.sfx).flatMap((entry) => entry.files),
  ];
  return Object.fromEntries(paths.map((path) => [`${base}audio/${path}`, path]));
}
