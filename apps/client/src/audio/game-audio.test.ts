import type { AudioManifest, WorldGuide, ZoneScene } from '@ronnage/content-schema';
import { AudioManifestSchema } from '@ronnage/content-schema';
import type { CombatEventMessage } from '@ronnage/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AudioSettings } from '../settings/settings-schema';
import { channelGain, fetchAudioFile, LOAD_RETRY_MS, VOLUME_RAMP_TIME_CONSTANT_S } from './engine';
import {
  AUTO_RESUME_INTERVAL_MS,
  CLOCK_STALL_MS,
  createGameAudio,
  INDOOR_AMBIENT,
  INDOOR_MUSIC,
  RESTART_INTERVAL_MS,
  UNLOCK_TIMEOUT_MS,
  type GameAudioOptions,
} from './game-audio';
import {
  allFilesOf,
  FakeAudioContext,
  fakeFiles,
  FakeGainNode,
  FakePannerNode,
  flush,
  testManifest,
} from './testing/fake-audio-context';
import { LEVEL_UP_HOLD_MS, QUEST_MELODY_MS } from './sfx';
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
    guide?: WorldGuide;
    userActive?: (event: Event) => boolean;
    /** Contexts handed out one by one (restart tests); wins over `context`. */
    contexts?: FakeAudioContext[];
    offline?: ReadonlySet<string>;
    page?: { visible: boolean };
  } = {},
): Harness {
  const manifest = options.manifest ?? testManifest();
  const contexts = options.contexts?.slice();
  const context =
    options.contexts?.[0] ??
    (options.context === undefined ? new FakeAudioContext() : options.context);
  const { fetchFile, requests } = fakeFiles(options.files ?? allFilesOf(manifest), options.offline);
  const gestures = new EventTarget();
  const logs: string[] = [];
  const clock = { ms: 0 };
  const timers: Harness['timers'] = [];
  const createContext = vi.fn<() => FakeAudioContext | null>(() =>
    contexts ? (contexts.shift() ?? null) : context,
  );
  const audioOptions: GameAudioOptions = {
    manifest,
    baseUrl: '/',
    createContext,
    fetchFile,
    gestureTarget: gestures,
    // Synthetic events are never trusted; the default rule has its own test.
    userActive: options.userActive ?? (() => true),
    visible: () => options.page?.visible ?? true,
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
    guide: options.guide ?? null,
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

/** Master, the two ducks (M6.5) and the buses, in the order the engine creates them. */
function graphOf(context: FakeAudioContext) {
  const [master, musicDuck, ambientDuck, music, sfx, ui, ambient, voice] = context.gains;
  if (!master || !musicDuck || !ambientDuck || !music || !sfx || !ui || !ambient || !voice) {
    throw new Error('missing bus');
  }
  return { master, musicDuck, ambientDuck, music, sfx, ui, ambient, voice };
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

function keydown(key: string): Event {
  return Object.assign(new Event('keydown'), { key });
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

  it('ignores gestures without user activation and Esc', () => {
    let active = false;
    const harness = setup({ userActive: () => active });
    harness.gestures.dispatchEvent(new Event('pointerdown'));
    active = true;
    harness.gestures.dispatchEvent(keydown('Escape'));
    expect(harness.createContext).not.toHaveBeenCalled();
    expect(harness.audio.state).toBe('locked');
    harness.gestures.dispatchEvent(keydown('w'));
    expect(harness.createContext).toHaveBeenCalledTimes(1);
    expect(harness.audio.state).toBe('running');
  });

  it('by default takes only trusted events', () => {
    const createContext = vi.fn(() => new FakeAudioContext());
    const gestures = new EventTarget();
    const audio = createGameAudio({
      manifest: testManifest(),
      baseUrl: '/',
      createContext,
      gestureTarget: gestures,
    });
    gestures.dispatchEvent(new Event('pointerdown'));
    expect(createContext).not.toHaveBeenCalled();
    audio.dispose();
  });

  it('resumes an interrupted context on a later gesture (WebKit after a refused start)', async () => {
    const context = new FakeAudioContext('suspended');
    context.resumeKeepsSuspended = true;
    context.refusedState = 'interrupted';
    const harness = setup({ context });
    harness.audio.setScreen('title');
    harness.gestures.dispatchEvent(new Event('pointerdown'));
    expect(context.state).toBe('interrupted');
    expect(harness.audio.state).toBe('locked');
    context.resumeKeepsSuspended = false;
    harness.gestures.dispatchEvent(new Event('click'));
    await flush();
    expect(harness.audio.state).toBe('running');
    expect(context.playing('music/title.ogg')).toHaveLength(1);
  });

  it.each(['pointerdown', 'pointerup', 'click', 'touchend', 'keydown'])(
    'still listens to %s after an interruption',
    async (type) => {
      const harness = await unlocked();
      const { context } = harness;
      context.resumeKeepsSuspended = true;
      context.change('interrupted');
      context.change('suspended');
      expect(harness.audio.state).toBe('locked');
      context.resumeKeepsSuspended = false;
      harness.gestures.dispatchEvent(new Event(type));
      expect(harness.audio.state).toBe('running');
      expect(harness.createContext).toHaveBeenCalledTimes(1);
    },
  );

  it('reports state changes until unsubscribed', () => {
    const harness = setup();
    const states: string[] = [];
    const off = harness.audio.onStateChange(() => states.push(harness.audio.state));
    harness.gestures.dispatchEvent(new Event('pointerdown'));
    harness.context.resumeKeepsSuspended = true;
    harness.context.change('interrupted');
    off();
    harness.context.change('running');
    expect(states).toEqual(['running', 'locked']);
  });

  it('is unavailable without Web Audio or a manifest', () => {
    const harness = setup({ context: null });
    harness.gestures.dispatchEvent(new Event('pointerdown'));
    expect(harness.audio.state).toBe('unavailable');
    expect(createGameAudio({ manifest: null, baseUrl: '/' }).state).toBe('unavailable');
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

describe('resume without a gesture', () => {
  it('resumes at once after an interruption, then at most once per second', async () => {
    const harness = await unlocked();
    const { context, clock } = harness;
    const before = context.resumeCalls;
    context.resumeKeepsSuspended = true;
    clock.ms = 5_000;
    context.change('interrupted');
    expect(context.resumeCalls).toBe(before + 1);
    context.change('suspended');
    harness.gestures.dispatchEvent(new Event('focus'));
    expect(context.resumeCalls).toBe(before + 1);
    const timer = harness.timers.filter((entry) => !entry.cancelled).at(-1);
    expect(timer?.delayMs).toBe(AUTO_RESUME_INTERVAL_MS);
    context.resumeKeepsSuspended = false;
    clock.ms = 6_000;
    timer?.callback();
    expect(context.resumeCalls).toBe(before + 2);
    expect(harness.audio.state).toBe('running');
  });

  it.each(['visibilitychange', 'pageshow', 'focus'])('tries on %s, only when visible', (type) => {
    const page = { visible: true };
    const harness = setup({ page });
    harness.gestures.dispatchEvent(new Event(type));
    expect(harness.createContext).not.toHaveBeenCalled();
    harness.gestures.dispatchEvent(new Event('pointerdown'));
    page.visible = false;
    harness.context.change('suspended');
    harness.gestures.dispatchEvent(new Event(type));
    expect(harness.audio.state).toBe('locked');
    page.visible = true;
    harness.gestures.dispatchEvent(new Event(type));
    expect(harness.audio.state).toBe('running');
  });

  it('plays no one-shots while the context is held', async () => {
    const harness = await unlocked();
    harness.context.resumeKeepsSuspended = true;
    harness.context.change('interrupted');
    harness.audio.levelUp();
    expect(harness.context.playing('sfx/level_up.ogg')).toEqual([]);
  });
});

describe('dead context', () => {
  it('replaces a context that ignores a gesture, on the next gesture, and keeps the buffers', async () => {
    const dead = new FakeAudioContext('suspended');
    dead.resumeKeepsSuspended = true;
    const fresh = new FakeAudioContext('suspended');
    const harness = setup({ contexts: [dead, fresh] });
    harness.audio.setVolumes(volumes({ master: { volume: 50, muted: false } }));
    harness.audio.setScreen('title');
    harness.gestures.dispatchEvent(new Event('pointerdown'));
    await flush();
    const watchdog = harness.timers.find((timer) => timer.delayMs === UNLOCK_TIMEOUT_MS);
    harness.gestures.dispatchEvent(new Event('click'));
    expect(harness.createContext).toHaveBeenCalledTimes(1);
    harness.clock.ms = UNLOCK_TIMEOUT_MS;
    watchdog?.callback();
    const requests = harness.requests.length;
    harness.gestures.dispatchEvent(new Event('pointerdown'));
    await flush();
    expect(harness.createContext).toHaveBeenCalledTimes(2);
    expect(dead.closed).toBe(true);
    expect(harness.audio.state).toBe('running');
    expect(fresh.playing('music/title.ogg')).toHaveLength(1);
    expect(graphOf(fresh).master.gain.value).toBe(0.25);
    expect(harness.requests).toHaveLength(requests);
    harness.audio.ui('click');
    expect(fresh.playing('ui/click.ogg')).toHaveLength(1);
  });

  it('replaces a running context whose clock stands still, not more often than every 10 s', () => {
    const contexts = [new FakeAudioContext(), new FakeAudioContext(), new FakeAudioContext()];
    const harness = setup({ contexts });
    const click = (atMs: number) => {
      harness.clock.ms = atMs;
      harness.gestures.dispatchEvent(new Event('pointerdown'));
    };
    click(0);
    click(100); // first look at the clock
    click(100 + CLOCK_STALL_MS - 1);
    expect(harness.createContext).toHaveBeenCalledTimes(1);
    click(100 + CLOCK_STALL_MS);
    expect(harness.createContext).toHaveBeenCalledTimes(2);
    click(3_000);
    click(6_000);
    expect(harness.createContext).toHaveBeenCalledTimes(2);
    click(100 + CLOCK_STALL_MS + RESTART_INTERVAL_MS);
    expect(harness.createContext).toHaveBeenCalledTimes(3);
  });

  it('leaves a context with a moving clock alone', async () => {
    const harness = await unlocked();
    for (let second = 1; second < 20; second += 3) {
      harness.clock.ms = second * 1000;
      harness.context.currentTime = second;
      harness.gestures.dispatchEvent(new Event('pointerdown'));
    }
    expect(harness.createContext).toHaveBeenCalledTimes(1);
  });
});

describe('graph and volumes', () => {
  it('wires destination ← master ← sfx, ui, voice and, through their ducks, music and ambient', async () => {
    const { context } = await unlocked();
    const graph = graphOf(context);
    expect(graph.master.connections).toEqual([context.destination]);
    const { musicDuck, ambientDuck, sfx, ui, voice } = graph;
    for (const node of [musicDuck, ambientDuck, sfx, ui, voice]) {
      expect(node.connections).toEqual([graph.master]);
    }
    expect(graph.music.connections).toEqual([musicDuck]);
    expect(graph.ambient.connections).toEqual([ambientDuck]);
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

  // M6.3 (docs/milestones/M6.3.md §2.5).
  const portGuide: WorldGuide = {
    conBands: { trivial_max: -5, easy_max: -2, even_max: 1, hard_max: 3 },
    travel: { waystoneUseRadiusM: 5 },
    zones: {
      'zone.test': {
        areas: [
          {
            id: 'port',
            nameKey: 'area.test.port',
            kind: 'town',
            levelRange: null,
            rect: { x: 200, z: 200, width: 100, depth: 100 },
          },
        ],
        town: null,
      },
    },
  };
  const portScene = {
    id: 'map.test',
    props: [{ model: 'quay_wall', x: 250, z: 290, rot: 0, scale: 1 }],
  } as unknown as ZoneScene;
  const portZone = { id: 'zone.test', spawnX: 0, spawnZ: 0 };

  it('plays the port loops in a town with a quay, the town loops when the manifest has none', async () => {
    const base = testManifest();
    const manifest = {
      ...base,
      music: { ...base.music, port: { file: 'music/port.ogg', volume: 0.5 } },
    };
    const harness = await unlocked({ manifest, guide: portGuide });
    harness.audio.setScreen('world');
    harness.audio.setZone(portZone, portScene);
    harness.audio.setSelfPosition(250, 250);
    await flush();
    expect(harness.context.playing('music/port.ogg')).toHaveLength(1);
    // No `ambient.port` in this manifest: the town ambient of the start keeps playing.
    const ambient = harness.context.playing('ambient/town.ogg');
    expect(ambient).toHaveLength(1);
    expect(ambient[0]?.stoppedAt).toBeNull();
    harness.audio.setSelfPosition(150, 150);
    await flush();
    expect(harness.context.playing('music/field.ogg')).toHaveLength(1);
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

  it('asks again for a file whose download failed, after a pause', async () => {
    const offline = new Set(['/audio/music/title.ogg', '/audio/ui/click.ogg']);
    const harness = await unlocked({ offline });
    const titles = () => harness.requests.filter((url) => url === '/audio/music/title.ogg').length;
    harness.audio.setScreen('title');
    await flush();
    harness.audio.setScreen('title');
    harness.audio.ui('click');
    await flush();
    expect(titles()).toBe(1);
    expect(harness.requests.filter((url) => url === '/audio/ui/click.ogg')).toHaveLength(1);
    const retry = harness.timers.find((timer) => timer.delayMs === LOAD_RETRY_MS);
    offline.clear();
    harness.clock.ms = LOAD_RETRY_MS;
    retry?.callback();
    await flush();
    expect(titles()).toBe(2);
    expect(harness.context.playing('music/title.ogg')).toHaveLength(1);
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

  it('fetches the late sounds some seconds after the entry, never on the first screen (R2.1)', async () => {
    const manifest = testManifest();
    manifest.sfx.trap_snap = { files: ['sfx/snap.ogg'], volume: 1, bus: 'sfx', late: true };
    manifest.skills = { 'skill.snare': { land: 'trap_snap' } };
    const harness = await unlocked({ manifest });
    const asked = () => harness.requests.filter((url) => url.includes('snap')).length;
    expect(asked()).toBe(0);
    harness.audio.setScreen('world');
    harness.audio.setZone({ spawnX: 0, spawnZ: 0 }, null);
    harness.audio.setZone({ spawnX: 0, spawnZ: 0 }, null);
    const waits = harness.timers.filter(({ delayMs }) => delayMs === 6000);
    expect(waits).toHaveLength(1);
    expect(asked()).toBe(0);
    waits[0]!.callback();
    await flush();
    expect(asked()).toBe(1);
    // At a place: as loud as it is near; a skill or a part without a sound is silent.
    harness.audio.setSelfPosition(0, 0);
    const playing = () => harness.context.playing('sfx/snap.ogg').length;
    harness.audio.skillSound('skill.snare', 'land', { x: 100, z: 0 });
    harness.audio.skillSound('skill.snare', 'lay', null);
    harness.audio.skillSound('skill.other', 'land', null);
    expect(playing()).toBe(0);
    harness.audio.skillSound('skill.snare', 'land', { x: 3, z: 0 });
    harness.audio.soundAt('trap_snap', null);
    expect(playing()).toBe(2);
  });

  it('plays UI sounds on the ui bus with their volume', async () => {
    const harness = await unlocked();
    harness.audio.ui('click');
    const [click] = harness.context.playing('ui/click.ogg');
    const gain = gainOf(click ?? { connections: [] });
    expect(gain.gain.value).toBe(0.7);
    expect(gain.connections).toEqual([graphOf(harness.context).ui]);
    harness.audio.levelUp();
    harness.timers.at(-1)?.callback();
    expect(harness.context.playing('sfx/level_up.ogg')).toHaveLength(1);
  });

  it('lets the melody of a completed quest end before the level-up (M6.1)', async () => {
    const harness = await unlocked();
    const played = () => harness.context.playing('sfx/level_up.ogg').length;
    // `level_up` arrives a moment before `quest_completed`.
    harness.audio.levelUp();
    harness.audio.ui('quest_complete');
    const held = harness.timers.at(-1);
    expect(held?.delayMs).toBe(LEVEL_UP_HOLD_MS);
    harness.clock.ms += LEVEL_UP_HOLD_MS;
    held?.callback();
    expect(played()).toBe(0);
    const rest = harness.timers.at(-1);
    expect(rest?.delayMs).toBe((QUEST_MELODY_MS.quest_complete ?? 0) - LEVEL_UP_HOLD_MS);
    harness.clock.ms += rest?.delayMs ?? 0;
    rest?.callback();
    expect(played()).toBe(1);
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

describe('the sea (P1)', () => {
  it('the surf is the river of the port, louder with the water, and gone with the tide', async () => {
    const manifest = testManifest();
    manifest.ambient.port = { file: 'ambient/port.ogg', volume: 0.4 };
    const harness = await unlocked({ manifest });
    const { audio, context } = harness;
    audio.setScreen('world');
    audio.setZone({ spawnX: 0, spawnZ: 0 }, null);
    audio.setSelfPosition(500, 500);
    await flush();
    const { field, port } = manifest.ambient;
    const loop = (file: string) => context.playing(file).at(-1);
    const quiet = loop(field.file);
    expect(quiet).toBeDefined();
    audio.setSurf(0.5);
    await flush();
    const surf = loop(port.file);
    const gain = gainOf(surf!).gain;
    expect(gain.last('linearRampToValueAtTime')![0]).toBeCloseTo(port.volume * 0.5);
    // Never against its own fading in; the next step of the character tells it.
    audio.setSurf(1);
    expect(gain.last('setTargetAtTime')).toBeUndefined();
    context.currentTime = 60;
    audio.setSelfPosition(501, 500);
    expect(gain.last('setTargetAtTime')![0]).toBeCloseTo(port.volume);
    audio.setSurf(null);
    await flush();
    expect(surf!.stoppedAt).not.toBeNull();
  });

  it('under a roof the music steps back and the birds stay outside; both come back at the door (H1)', async () => {
    const manifest = testManifest();
    const { audio, context } = await unlocked({ manifest });
    audio.setScreen('world');
    audio.setZone({ spawnX: 0, spawnZ: 0 }, null);
    audio.setSelfPosition(500, 500);
    await flush();
    context.currentTime = 60;
    const { music, ambient } = manifest;
    const levels = () =>
      [music.field, ambient.field].map(({ file, volume }) => {
        const said = gainOf(context.playing(file).at(-1)!).gain.last('setTargetAtTime');
        return said ? (said[0] as number) / volume : null;
      });
    expect(levels()).toEqual([null, null]);
    audio.setIndoors(true);
    expect(levels()).toEqual([expect.closeTo(INDOOR_MUSIC), expect.closeTo(INDOOR_AMBIENT)]);
    audio.setIndoors(false);
    expect(levels()).toEqual([expect.closeTo(1), expect.closeTo(1)]);
  });

  it('a tone of code is as loud as it is near, and strokes of the bell ring into each other', async () => {
    const { audio, context } = await unlocked();
    audio.setScreen('world');
    audio.setSelfPosition(0, 0);
    audio.seaTone('creak', { x: 200, z: 0 });
    expect(context.sources.filter(({ started }) => started)).toEqual([]);
    audio.seaTone('bell', { x: 0, z: 30 });
    audio.seaTone('bell', { x: 0, z: 30 });
    const strokes = context.playing('tone 6 s');
    expect(strokes.map(({ stoppedAt }) => stoppedAt)).toEqual([null, null]);
    expect(strokes[0]!.buffer).toBe(strokes[1]!.buffer);
    expect(gainOf(strokes[0]!).gain.value).toBeCloseTo(0.7);
  });
});

describe('single files (voices of the creatures)', () => {
  const HOWL = 'creatures/wolf_calm_1.m4a';
  const NEAR = { volume: 0.5, rate: 0.8, refM: 5, maxM: 25 };
  const files = { ...allFilesOf(testManifest()), [`/audio/${HOWL}`]: HOWL };

  it('are fetched when asked for and heard at their place, on the bus of the effects', async () => {
    const { audio, context, requests } = await unlocked({ files, listenerYaw: () => 0 });
    audio.setSelfPosition(0, 0);
    expect(audio.fileAt(HOWL, { x: 3, z: 0 }, NEAR)).toBeNull();
    expect(audio.loadFiles([HOWL])).toBe(true);
    await flush();
    expect(requests).toContain(`/audio/${HOWL}`);
    // The fake lasts a second as recorded.
    expect(audio.fileAt(HOWL, { x: 15, z: 0 }, NEAR)).toBeCloseTo(1250);
    const source = context.sources.at(-1)!;
    expect(source.label).toBe(HOWL);
    expect((source.connections[0] as FakeGainNode).gain.value).toBeCloseTo(0.25);
    expect(source.connections[0]!.connections[0]).toBeInstanceOf(FakePannerNode);
    expect(audio.fileAt(HOWL, { x: 25, z: 0 }, NEAR)).toBeNull();
    source.end();
    expect(source.disconnected).toBe(true);
  });

  it('one whose download failed is asked for again when it is wanted, one never asked for is not', async () => {
    const offline = new Set([`/audio/${HOWL}`]);
    const { audio, clock, requests } = await unlocked({ files, offline });
    audio.setSelfPosition(0, 0);
    const wanted = async () => {
      const lastsMs = audio.fileAt(HOWL, { x: 1, z: 0 }, NEAR);
      await flush();
      return lastsMs;
    };
    await wanted();
    expect(requests).not.toContain(`/audio/${HOWL}`);
    audio.loadFiles([HOWL]);
    await flush();
    offline.clear();
    expect(await wanted()).toBeNull();
    clock.ms += LOAD_RETRY_MS;
    expect(await wanted()).toBeNull();
    expect(await wanted()).toBeCloseTo(1250);
    expect(requests.filter((url) => url === `/audio/${HOWL}`)).toHaveLength(2);
  });

  it('one that a dead context never decoded is asked for again in the next one', async () => {
    const contexts = [new FakeAudioContext(), new FakeAudioContext()];
    const { audio, clock, gestures, requests } = await unlocked({ files, contexts });
    audio.setSelfPosition(0, 0);
    // Safari says „running“, but nothing in it moves any more.
    contexts[0]!.decodeAudioData = () => new Promise(() => undefined);
    audio.loadFiles([HOWL]);
    await flush();
    for (const ms of [RESTART_INTERVAL_MS, RESTART_INTERVAL_MS + CLOCK_STALL_MS]) {
      clock.ms = ms;
      gestures.dispatchEvent(new Event('pointerdown'));
    }
    expect(contexts[0]!.closed).toBe(true);
    expect(audio.fileAt(HOWL, { x: 1, z: 0 }, NEAR)).toBeNull();
    await flush();
    expect(audio.fileAt(HOWL, { x: 1, z: 0 }, NEAR)).toBeCloseTo(1250);
    expect(contexts[1]!.playing(HOWL)).toHaveLength(1);
    expect(requests.filter((url) => url === `/audio/${HOWL}`)).toHaveLength(2);
  });

  it('are neither fetched nor heard while the effects are off or the browser holds the sound', async () => {
    const { audio, context, requests } = await unlocked({ files });
    audio.setSelfPosition(0, 0);
    const volumes = DEFAULT_SETTINGS.audio;
    audio.setVolumes({ ...volumes, sfx: { ...volumes.sfx, muted: true } });
    expect(audio.loadFiles([HOWL])).toBe(false);
    audio.setVolumes(volumes);
    context.resumeKeepsSuspended = true;
    context.change('suspended');
    expect(audio.loadFiles([HOWL])).toBe(false);
    context.change('running');
    expect(requests).not.toContain(`/audio/${HOWL}`);
    expect(audio.loadFiles([HOWL])).toBe(true);
    await flush();
    audio.setVolumes({ ...volumes, master: { ...volumes.master, muted: true } });
    expect(audio.fileAt(HOWL, { x: 1, z: 0 }, NEAR)).toBeNull();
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
