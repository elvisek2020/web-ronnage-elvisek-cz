import type { AudioManifest } from '@ronnage/content-schema';
import { AudioManifestSchema } from '@ronnage/content-schema';
import type { CombatEventMessage } from '@ronnage/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AudioSettings } from '../settings/settings-schema';
import { channelGain, fetchAudioFile, VOLUME_RAMP_TIME_CONSTANT_S } from './engine';
import { createGameAudio, type GameAudioOptions } from './game-audio';
import {
  allFilesOf,
  FakeAudioContext,
  fakeFiles,
  FakeGainNode,
  FakePannerNode,
  flush,
  testManifest,
} from './testing/fake-audio-context';
import type { GameAudio } from './types';

const SELF = 1;

interface Harness {
  audio: GameAudio;
  context: FakeAudioContext;
  gestures: EventTarget;
  requests: string[];
  logs: string[];
  clock: { ms: number };
  timers: { callback: () => void; delayMs: number; cancelled: boolean }[];
  createContext: ReturnType<typeof vi.fn<() => FakeAudioContext | null>>;
}

const harnesses: Harness[] = [];
afterEach(() => {
  for (const harness of harnesses.splice(0)) harness.audio.dispose();
});

function setup(
  options: {
    manifest?: AudioManifest;
    files?: Record<string, string>;
    context?: FakeAudioContext | null;
    listenerYaw?: () => number | null;
  } = {},
): Harness {
  const manifest = options.manifest ?? testManifest();
  const context = options.context === undefined ? new FakeAudioContext() : options.context;
  const { fetchFile, requests } = fakeFiles(options.files ?? allFilesOf(manifest));
  const gestures = new EventTarget();
  const logs: string[] = [];
  const clock = { ms: 0 };
  const timers: Harness['timers'] = [];
  const createContext = vi.fn<() => FakeAudioContext | null>(() => context);
  const audioOptions: GameAudioOptions = {
    manifest,
    baseUrl: '/',
    createContext,
    fetchFile,
    gestureTarget: gestures,
    now: () => clock.ms,
    random: () => 0,
    log: (message) => logs.push(message),
    schedule: (callback, delayMs) => {
      const timer = { callback, delayMs, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    ...(options.listenerYaw ? { listenerYaw: options.listenerYaw } : {}),
  };
  const harness: Harness = {
    audio: createGameAudio(audioOptions),
    context: context ?? new FakeAudioContext(),
    gestures,
    requests,
    logs,
    clock,
    timers,
    createContext,
  };
  harnesses.push(harness);
  return harness;
}

async function unlocked(options: Parameters<typeof setup>[0] = {}): Promise<Harness> {
  const harness = setup(options);
  harness.gestures.dispatchEvent(new Event('pointerdown'));
  await flush();
  return harness;
}

/** master (connected to the destination) and the four buses (connected to master). */
function graphOf(context: FakeAudioContext) {
  const master = context.gains.find((gain) => gain.connections.includes(context.destination));
  if (!master) throw new Error('no master');
  const buses = context.gains.filter((gain) => gain.connections.includes(master));
  const [music, sfx, ui, ambient] = buses;
  if (!music || !sfx || !ui || !ambient) throw new Error('missing bus');
  return { master, music, sfx, ui, ambient };
}

/** The gain node a source plays through. */
function gainOf(source: { connections: unknown[] }): FakeGainNode {
  const gain = source.connections[0];
  if (!(gain instanceof FakeGainNode)) throw new Error('source not connected to a gain');
  return gain;
}

function volumes(change: Partial<AudioSettings>): AudioSettings {
  return { ...DEFAULT_SETTINGS.audio, ...change };
}

function event(
  src: number,
  dst: number,
  extra: Partial<CombatEventMessage> = {},
): CombatEventMessage {
  return { src, dst, dmg: 5, crit: false, miss: false, killed: false, ...extra };
}

describe('test manifest', () => {
  it('is a valid audio manifest', () => {
    expect(AudioManifestSchema.safeParse(testManifest()).success).toBe(true);
  });
});

describe('channelGain', () => {
  it('squares the slider and mutes to zero', () => {
    expect(channelGain({ volume: 100, muted: false })).toBe(1);
    expect(channelGain({ volume: 50, muted: false })).toBe(0.25);
    expect(channelGain({ volume: 0, muted: false })).toBe(0);
    expect(channelGain({ volume: 80, muted: true })).toBe(0);
  });
});

describe('unlock', () => {
  it('creates no context before a user gesture', () => {
    const { audio, createContext, requests } = setup();
    audio.setScreen('title');
    audio.ui('click');
    expect(createContext).not.toHaveBeenCalled();
    expect(requests).toEqual([]);
  });

  it('creates the context on the first pointerdown, once', async () => {
    const harness = await unlocked();
    harness.gestures.dispatchEvent(new Event('pointerdown'));
    harness.gestures.dispatchEvent(new Event('keydown'));
    expect(harness.createContext).toHaveBeenCalledTimes(1);
  });

  it('also unlocks on keydown and resumes a suspended context', async () => {
    const context = new FakeAudioContext('suspended');
    const harness = setup({ context });
    harness.gestures.dispatchEvent(new Event('keydown'));
    await flush();
    expect(harness.createContext).toHaveBeenCalledTimes(1);
    expect(context.resumeCalls).toBe(1);
  });

  it('keeps listening while the browser keeps the context suspended', async () => {
    const context = new FakeAudioContext('suspended');
    context.resumeKeepsSuspended = true;
    const harness = setup({ context });
    harness.audio.setScreen('title');
    harness.gestures.dispatchEvent(new Event('pointerdown'));
    await flush();
    expect(context.resumeCalls).toBe(1);
    context.resumeKeepsSuspended = false;
    harness.gestures.dispatchEvent(new Event('pointerdown'));
    harness.gestures.dispatchEvent(new Event('pointerdown'));
    await flush();
    expect(context.resumeCalls).toBe(2);
    expect(harness.createContext).toHaveBeenCalledTimes(1);
    expect(context.playing('music/title.ogg')).toHaveLength(1);
  });

  it('stays silent when there is no Web Audio', async () => {
    const harness = setup({ context: null });
    harness.gestures.dispatchEvent(new Event('pointerdown'));
    await flush();
    expect(() => {
      harness.audio.setScreen('world');
      harness.audio.ui('click');
      harness.audio.combatEvents({ tick: 1, events: [event(SELF, 2)] }, SELF, () => null);
      harness.audio.died();
    }).not.toThrow();
    expect(harness.requests).toEqual([]);
  });

  it('is silent with a null manifest', () => {
    const audio = createGameAudio({ manifest: null, baseUrl: '/' });
    expect(() => {
      audio.setScreen('title');
      audio.dispose();
    }).not.toThrow();
  });
});

describe('graph and volumes', () => {
  it('wires destination ← master ← music, sfx, ui, ambient', async () => {
    const { context } = await unlocked();
    const graph = graphOf(context);
    expect(graph.master.connections).toEqual([context.destination]);
    for (const bus of [graph.music, graph.sfx, graph.ui, graph.ambient]) {
      expect(bus.connections).toEqual([graph.master]);
    }
  });

  it('applies volumes remembered before the unlock', async () => {
    const harness = setup();
    harness.audio.setVolumes(
      volumes({ master: { volume: 50, muted: false }, ui: { volume: 100, muted: true } }),
    );
    harness.gestures.dispatchEvent(new Event('pointerdown'));
    await flush();
    const graph = graphOf(harness.context);
    expect(graph.master.gain.value).toBe(0.25);
    expect(graph.music.gain.value).toBeCloseTo(0.36);
    expect(graph.ui.gain.value).toBe(0);
  });

  it('ramps later volume changes with setTargetAtTime', async () => {
    const harness = await unlocked();
    harness.context.currentTime = 3;
    harness.audio.setVolumes(volumes({ sfx: { volume: 50, muted: false } }));
    expect(graphOf(harness.context).sfx.gain.last('setTargetAtTime')).toEqual([
      0.25,
      3,
      VOLUME_RAMP_TIME_CONSTANT_S,
    ]);
  });
});

describe('music', () => {
  it('starts the title music wanted before the unlock', async () => {
    const harness = setup();
    harness.audio.setScreen('title');
    await flush();
    expect(harness.requests).toEqual([]);
    harness.gestures.dispatchEvent(new Event('pointerdown'));
    await flush();
    const [title] = harness.context.playing('music/title.ogg');
    expect(title?.loop).toBe(true);
    const gain = gainOf(title ?? { connections: [] });
    expect(gain.connections).toEqual([graphOf(harness.context).music]);
    expect(gain.gain.last('linearRampToValueAtTime')).toEqual([0.8, 2.5]);
    expect(
      harness.context.sources.filter((source) => source.label?.startsWith('ambient/')),
    ).toEqual([]);
  });

  it('crossfades over crossfade_s and ignores the same context again', async () => {
    const harness = await unlocked();
    harness.audio.setScreen('title');
    await flush();
    const [title] = harness.context.playing('music/title.ogg');
    if (!title) throw new Error('no title music');
    harness.context.currentTime = 10;
    harness.audio.setScreen('lobby');
    await flush();
    const oldGain = gainOf(title).gain;
    expect(oldGain.last('cancelScheduledValues')).toEqual([10]);
    expect(oldGain.last('linearRampToValueAtTime')).toEqual([0, 12.5]);
    expect(title.stoppedAt).toBe(12.5);
    const [lobby] = harness.context.playing('music/lobby.ogg');
    expect(gainOf(lobby ?? { connections: [] }).gain.last('linearRampToValueAtTime')).toEqual([
      0.7, 12.5,
    ]);
    const sourceCount = harness.context.sources.length;
    harness.audio.setScreen('lobby');
    await flush();
    expect(harness.context.sources.length).toBe(sourceCount);
  });

  it('plays location music and ambient in the world and combat music while attacking', async () => {
    const harness = await unlocked();
    harness.audio.setScreen('world');
    harness.audio.setZone({ spawnX: 0, spawnZ: 0 }, null);
    await flush();
    expect(harness.context.playing('music/town.ogg')).toHaveLength(1);
    const [ambient] = harness.context.playing('ambient/town.ogg');
    expect(gainOf(ambient ?? { connections: [] }).connections).toEqual([
      graphOf(harness.context).ambient,
    ]);
    harness.audio.setSelfPosition(100, 0);
    await flush();
    expect(harness.context.playing('music/field.ogg')).toHaveLength(1);
    expect(harness.context.playing('ambient/field.ogg')).toHaveLength(1);
    harness.audio.setAutoAttacking(true);
    await flush();
    expect(harness.context.playing('music/combat.ogg')).toHaveLength(1);
    expect(harness.context.playing('ambient/field.ogg')).toHaveLength(1);
  });

  it('ends combat music when the linger timer fires', async () => {
    const harness = await unlocked();
    harness.audio.setScreen('world');
    harness.audio.setZone({ spawnX: 0, spawnZ: 0 }, null);
    harness.audio.setSelfPosition(0, 0);
    harness.clock.ms = 1000;
    harness.audio.combatEvents({ tick: 1, events: [event(2, SELF)] }, SELF, () => null);
    await flush();
    expect(harness.context.playing('music/combat.ogg')).toHaveLength(1);
    const timer = harness.timers.filter((entry) => !entry.cancelled).at(-1);
    expect(timer?.delayMs).toBe(8000);
    harness.clock.ms = 9000;
    timer?.callback();
    await flush();
    expect(harness.context.playing('music/town.ogg').length).toBeGreaterThanOrEqual(1);
    const combat = harness.context.playing('music/combat.ogg')[0];
    expect(combat?.stoppedAt).not.toBeNull();
  });

  it('died() ends the combat music and plays player_death', async () => {
    const harness = await unlocked();
    harness.audio.setScreen('world');
    harness.audio.setZone({ spawnX: 0, spawnZ: 0 }, null);
    harness.audio.setAutoAttacking(true);
    await flush();
    harness.audio.died();
    await flush();
    expect(harness.context.playing('music/combat.ogg')[0]?.stoppedAt).not.toBeNull();
    expect(harness.context.playing('sfx/player_death.ogg')).toHaveLength(1);
  });
});

describe('missing files', () => {
  it('logs once, never throws and never fetches the file again', async () => {
    const manifest = testManifest();
    const files = allFilesOf(manifest);
    delete files['/audio/music/title.ogg'];
    files['/audio/music/lobby.ogg'] = '<!doctype html>';
    const harness = await unlocked({ manifest, files });
    harness.audio.setScreen('title');
    await flush();
    harness.audio.setScreen('lobby');
    await flush();
    harness.audio.setScreen('title');
    await flush();
    harness.audio.setScreen('lobby');
    await flush();
    expect(harness.logs).toEqual([
      '[audio] missing music/title.ogg',
      '[audio] missing music/lobby.ogg',
    ]);
    expect(harness.requests.filter((url) => url === '/audio/music/title.ogg')).toHaveLength(1);
    expect(harness.requests.filter((url) => url === '/audio/music/lobby.ogg')).toHaveLength(1);
    expect(harness.context.sources.filter((source) => source.label?.startsWith('music/'))).toEqual(
      [],
    );
  });

  it('works with no audio files at all', async () => {
    const harness = await unlocked({ files: {} });
    expect(() => {
      harness.audio.setScreen('world');
      harness.audio.setZone({ spawnX: 0, spawnZ: 0 }, null);
      harness.audio.ui('click');
      harness.audio.levelUp();
    }).not.toThrow();
    await flush();
    expect(harness.context.sources).toEqual([]);
    expect(new Set(harness.logs).size).toBe(harness.logs.length);
  });

  it('shares in-flight loads', async () => {
    const harness = setup();
    harness.audio.setScreen('title');
    harness.gestures.dispatchEvent(new Event('pointerdown'));
    harness.audio.setScreen('lobby');
    harness.audio.setScreen('title');
    await flush();
    expect(harness.requests.filter((url) => url === '/audio/music/title.ogg')).toHaveLength(1);
  });
});

describe('one-shots', () => {
  it('preloads every sfx file after the unlock', async () => {
    const harness = await unlocked();
    const manifest = testManifest();
    const sfxUrls = Object.values(manifest.sfx).flatMap((entry) =>
      entry.files.map((path) => `/audio/${path}`),
    );
    expect(new Set(harness.requests)).toEqual(new Set(sfxUrls));
  });

  it('plays UI sounds on the ui bus with their volume', async () => {
    const harness = await unlocked();
    harness.audio.ui('click');
    const [click] = harness.context.playing('ui/click.ogg');
    const gain = gainOf(click ?? { connections: [] });
    expect(gain.gain.value).toBe(0.7);
    expect(gain.connections).toEqual([graphOf(harness.context).ui]);
    harness.audio.levelUp();
    expect(harness.context.playing('sfx/level_up.ogg')).toHaveLength(1);
  });

  it('caps simultaneous voices per sfx id', async () => {
    const harness = await unlocked({ manifest: testManifest({ max_voices_per_sfx: 2 }) });
    for (let i = 0; i < 3; i += 1) harness.audio.ui('hover');
    const hovers = harness.context.playing('ui/hover.ogg');
    expect(hovers).toHaveLength(2);
    hovers[0]?.end();
    harness.audio.ui('hover');
    expect(harness.context.playing('ui/hover.ogg')).toHaveLength(3);
  });

  it('attenuates and pans combat sounds of others, own events at full volume', async () => {
    const harness = await unlocked({ listenerYaw: () => 0 });
    harness.audio.setScreen('world');
    harness.audio.setSelfPosition(0, 0);
    const positions: Record<number, { x: number; z: number }> = { 11: { x: 23, z: 0 } };
    harness.audio.combatEvents(
      { tick: 1, events: [event(10, 11, { miss: true }), event(SELF, 12, { crit: true })] },
      SELF,
      (id) => positions[id] ?? null,
    );
    const [miss] = harness.context.playing('sfx/miss_1.ogg');
    const missGain = gainOf(miss ?? { connections: [] });
    expect(missGain.gain.value).toBeCloseTo(0.6 * 0.5);
    const panner = missGain.connections[0];
    expect(panner).toBeInstanceOf(FakePannerNode);
    expect((panner as FakePannerNode).pan.value).toBeCloseTo(0.8);
    expect((panner as FakePannerNode).connections).toEqual([graphOf(harness.context).sfx]);
    const [crit] = harness.context.playing('sfx/crit.ogg');
    const critGain = gainOf(crit ?? { connections: [] });
    expect(critGain.gain.value).toBe(0.9);
    expect(critGain.connections).toEqual([graphOf(harness.context).sfx]);
  });

  it('skips sounds without a position', async () => {
    const harness = await unlocked();
    harness.audio.setSelfPosition(0, 0);
    harness.audio.combatEvents({ tick: 1, events: [event(10, 11)] }, SELF, () => null);
    expect(harness.context.sources.filter((source) => source.started)).toEqual([]);
  });
});

describe('dispose', () => {
  it('stops sources, closes the context and removes the gesture listeners', async () => {
    const harness = await unlocked();
    harness.audio.setScreen('title');
    await flush();
    harness.audio.dispose();
    expect(harness.context.closed).toBe(true);
    expect(harness.context.playing('music/title.ogg')[0]?.stoppedAt).not.toBeNull();
    const fresh = setup();
    fresh.audio.dispose();
    fresh.gestures.dispatchEvent(new Event('pointerdown'));
    expect(fresh.createContext).not.toHaveBeenCalled();
  });
});

describe('fetchAudioFile', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('rejects non-2xx responses and the SPA fallback HTML', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        Promise.resolve(
          url.endsWith('404.ogg')
            ? new Response('nope', { status: 404 })
            : url.endsWith('spa.ogg')
              ? new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } })
              : new Response(new Uint8Array([1, 2, 3]), {
                  headers: { 'content-type': 'audio/ogg' },
                }),
        ),
      ),
    );
    await expect(fetchAudioFile('/audio/404.ogg')).rejects.toThrow();
    await expect(fetchAudioFile('/audio/spa.ogg')).rejects.toThrow();
    const bytes = await fetchAudioFile('/audio/ok.ogg');
    expect(bytes.byteLength).toBe(3);
  });
});
