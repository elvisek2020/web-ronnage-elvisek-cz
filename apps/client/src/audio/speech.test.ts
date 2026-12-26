/** Spoken clips over the fake Web Audio (docs/modules/client-voice.md): one voice, ducking, what is loaded and kept. */
import type { VoiceRules } from '@ronnage/content-schema';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type AudioSettings } from '../settings/settings-schema';
import { LOAD_RETRY_MS } from './engine';
import {
  CLOCK_STALL_MS,
  createGameAudio,
  RESTART_INTERVAL_MS,
  type GameAudioOptions,
} from './game-audio';
import {
  FakeAudioContext,
  fakeFiles,
  type FakeGainNode,
  flush,
  testManifest,
} from './testing/fake-audio-context';
import type { GameAudio } from './types';

const RULES: VoiceRules = {
  repeat_s: 60,
  max_wait_ms: 400,
  fade_ms: 250,
  volume: 0.6,
  duck: { music: 0.5, ambient: 0.7, in_ms: 1500, out_ms: 3000 },
  keep_clips: 12,
};
const RADIM = 'voices/smith_radim_first.m4a';
const VESNA = 'voices/herbalist_vesna_first.m4a';
const urlOf = (path: string) => `/audio/${path}`;

const open: GameAudio[] = [];
afterEach(() => {
  for (const audio of open.splice(0)) audio.dispose();
});

/** `files`: clips the server has. The sound is unlocked by `gesture()`. */
function setup({
  files = [RADIM, VESNA],
  contexts = [new FakeAudioContext()],
  ...options
}: { files?: string[]; contexts?: FakeAudioContext[] } & Partial<GameAudioOptions> = {}) {
  const page = new EventTarget();
  const clock = { ms: 0 };
  const offline = new Set<string>();
  const served = Object.fromEntries(files.map((path) => [urlOf(path), path]));
  const { fetchFile, requests } = fakeFiles(served, offline);
  const next = [...contexts];
  const audio = createGameAudio({
    manifest: testManifest(),
    voices: RULES,
    baseUrl: '/',
    createContext: () => next.shift() ?? null,
    fetchFile,
    gestureTarget: page,
    userActive: () => true,
    visible: () => true,
    now: () => clock.ms,
    guide: null,
    log: () => {},
    schedule: () => () => {},
    ...options,
  });
  open.push(audio);
  return {
    audio,
    context: contexts[0]!,
    clock,
    offline,
    gesture: () => void page.dispatchEvent(new Event('pointerdown')),
    /** Clips asked for, in order. */
    asked: () => requests.filter((url) => url.includes('/voices/')).map((url) => url.slice(7)),
  };
}

async function unlocked(options: Parameters<typeof setup>[0] = {}) {
  const harness = setup(options);
  harness.gesture();
  await flush();
  return harness;
}

const volumes = (change: Partial<AudioSettings>): AudioSettings => ({
  ...DEFAULT_SETTINGS.audio,
  ...change,
});
const OFF = { volume: 85, muted: true };

/** Where music and surroundings are going: [music, ambient]. */
const ducks = (context: FakeAudioContext) =>
  context.gains.slice(1, 3).map(({ gain }) => gain.last('setTargetAtTime')?.[0] ?? gain.value);

describe('a voice', () => {
  it('plays once on its own bus, at the volume of the rules', async () => {
    const { audio, context } = await unlocked();
    expect(await audio.speak(RADIM)).toBe(true);
    const [source, ...more] = context.playing(RADIM);
    expect(more).toEqual([]);
    expect(source?.loop).toBe(false);
    const gain = source?.connections[0] as FakeGainNode;
    expect(gain.gain.value).toBe(0.6);
    const [master, , , , , , , voice] = context.gains;
    expect(gain.connections).toEqual([voice]);
    expect(voice?.connections).toEqual([master]);
  });

  it('follows its slider', async () => {
    const { audio, context } = await unlocked();
    audio.setVolumes(volumes({ voice: { volume: 50, muted: false } }));
    expect(context.gains[7]?.gain.last('setTargetAtTime')?.[0]).toBe(0.25);
  });

  it('lets music and surroundings step back and come again', async () => {
    const { audio, context } = await unlocked();
    context.currentTime = 5;
    await audio.speak(RADIM);
    const [, music, ambient, musicBus, , , ambientBus] = context.gains;
    expect(musicBus?.connections).toEqual([music]);
    expect(ambientBus?.connections).toEqual([ambient]);
    expect(music?.gain.last('setTargetAtTime')).toEqual([0.5, 5, 0.5]);
    expect(ambient?.gain.last('setTargetAtTime')).toEqual([0.7, 5, 0.5]);
    context.currentTime = 8;
    context.playing(RADIM)[0]?.end();
    expect(music?.gain.last('setTargetAtTime')).toEqual([1, 8, 1]);
    expect(ambient?.gain.last('setTargetAtTime')).toEqual([1, 8, 1]);
  });

  it('gives way to the next one: it fades, then the new one begins, never both', async () => {
    const { audio, context } = await unlocked();
    await audio.speak(RADIM);
    context.currentTime = 2;
    expect(await audio.speak(VESNA)).toBe(true);
    const [first] = context.playing(RADIM);
    const [second] = context.playing(VESNA);
    expect((first?.connections[0] as FakeGainNode).gain.last('linearRampToValueAtTime')).toEqual([
      0, 2.25,
    ]);
    expect(first?.stoppedAt).toBe(2.25);
    expect(second?.startedAt).toBe(2.25);
    expect(ducks(context)).toEqual([0.5, 0.7]);
    // The end of the old one is not the end of the new one.
    first?.end();
    expect(ducks(context)).toEqual([0.5, 0.7]);
    second?.end();
    expect(ducks(context)).toEqual([1, 1]);
  });

  it('is never begun when the next one comes while the one before still fades', async () => {
    const files = Array.from({ length: 10 }, (_, n) => `voices/p${n}_first.m4a`);
    const { audio, context } = await unlocked({ files });
    audio.prepareSpeech(files);
    await flush();
    context.currentTime = 1;
    for (const file of files) {
      expect(await audio.speak(file)).toBe(true);
      context.currentTime += 0.02;
    }
    const voices = files.map((file) => context.playing(file)[0]!);
    // Heard: the first one till it has faded, then the last one.
    expect(voices.map(({ startedAt }) => startedAt)).toEqual([
      1,
      ...files.slice(1).map(() => 1.27),
    ]);
    expect(voices[0]!.stoppedAt).toBe(1.27);
    for (const { stoppedAt } of voices.slice(1, 9)) expect(stoppedAt).toBeLessThan(1.27);
    expect(voices[9]!.stoppedAt).toBeNull();
    for (const voice of voices.slice(0, 9)) voice.end();
    expect(ducks(context)).toEqual([0.5, 0.7]);
    // The last one is cut off before its first word, too.
    expect(audio.hush()).toBe(true);
    expect(ducks(context)).toEqual([1, 1]);
    expect(audio.hush()).toBe(false);
  });

  it.each(['suspended', 'interrupted'])(
    'says nothing more when a sound held by the browser (%s) comes back',
    async (state) => {
      const { audio, context } = await unlocked();
      await audio.speak(RADIM);
      context.currentTime = 1;
      context.resumeKeepsSuspended = true;
      context.change(state);
      expect(context.playing(RADIM)[0]?.stoppedAt).toBe(1);
      expect(ducks(context)).toEqual([1, 1]);
      expect(await audio.speak(VESNA)).toBe(false);
      context.change('running');
      await flush();
      expect(context.playing(VESNA)).toEqual([]);
      expect(await audio.speak(VESNA)).toBe(true);
      expect(context.playing(VESNA)[0]?.startedAt).toBe(1);
    },
  );

  it('fades when it is hushed; without a voice that is nothing', async () => {
    const { audio, context } = await unlocked();
    audio.hush();
    expect(ducks(context)).toEqual([1, 1]);
    await audio.speak(RADIM);
    context.currentTime = 1;
    expect(audio.hush()).toBe(false);
    expect(context.playing(RADIM)[0]?.stoppedAt).toBe(1.25);
    expect(ducks(context)).toEqual([1, 1]);
  });

  it('says that somebody speaks, from the wish on until the end', async () => {
    const { audio, context } = await unlocked();
    expect(audio.speaking).toBe(false);
    const wish = audio.speak(RADIM);
    expect(audio.speaking).toBe(true);
    await wish;
    expect(audio.speaking).toBe(true);
    audio.hush();
    expect(audio.speaking).toBe(false);
    // One that does not exist promised nothing for long.
    await audio.speak('voices/nobody.m4a');
    expect(audio.speaking).toBe(false);
    expect(context.state).toBe('running');
  });

  it('is not begun after a hush or another voice that came while it was loading', async () => {
    const { audio, context } = await unlocked();
    const first = audio.speak(RADIM);
    audio.hush();
    expect(await first).toBe(false);
    const second = audio.speak(RADIM);
    const third = audio.speak(VESNA);
    expect([await second, await third]).toEqual([false, true]);
    expect(context.playing(RADIM)).toEqual([]);
  });

  it('is not begun when the clip takes longer than the wait', async () => {
    let arrive = () => {};
    const harness = await unlocked({
      fetchFile: (url) =>
        new Promise((resolve) => {
          const bytes = new TextEncoder().encode(url).buffer;
          if (url.includes('/voices/')) arrive = () => resolve(bytes);
        }),
    });
    const { audio, clock, context } = harness;
    const late = audio.speak(RADIM);
    clock.ms = RULES.max_wait_ms + 1;
    arrive();
    expect(await late).toBe(false);
    expect(context.playing(urlOf(RADIM))).toEqual([]);
    expect(ducks(context)).toEqual([1, 1]);
    // It is there now.
    expect(await audio.speak(RADIM)).toBe(true);
  });

  it('is cut off by the mute, and music comes back', async () => {
    const { audio, context } = await unlocked();
    await audio.speak(RADIM);
    audio.setVolumes(volumes({ voice: OFF }));
    expect(context.playing(RADIM)[0]?.stoppedAt).toBe(0.25);
    expect(ducks(context)).toEqual([1, 1]);
  });

  it('works in the context that replaces a dead one', async () => {
    const [dead, fresh] = [new FakeAudioContext(), new FakeAudioContext()];
    const { audio, clock, gesture } = await unlocked({ contexts: [dead, fresh] });
    await audio.speak(RADIM);
    clock.ms = RESTART_INTERVAL_MS;
    gesture();
    clock.ms += CLOCK_STALL_MS;
    gesture();
    expect(dead.closed).toBe(true);
    expect(ducks(fresh)).toEqual([1, 1]);
    expect(await audio.speak(VESNA)).toBe(true);
    expect(fresh.playing(VESNA)[0]?.startedAt).toBe(0);
    expect(ducks(fresh)).toEqual([0.5, 0.7]);
    dead.playing(RADIM)[0]?.end();
    expect(ducks(fresh)).toEqual([0.5, 0.7]);
  });
});

describe('clips', () => {
  it('are loaded ahead and once', async () => {
    const { audio, asked } = await unlocked();
    audio.prepareSpeech([RADIM, VESNA]);
    await flush();
    expect(asked()).toEqual([RADIM, VESNA]);
    audio.prepareSpeech([RADIM]);
    await audio.speak(RADIM);
    expect(asked()).toHaveLength(2);
  });

  it.each([
    ['„Hlasy“ are muted', { voice: OFF }],
    ['„Hlasy“ are at 0', { voice: { volume: 0, muted: false } }],
    ['the whole sound is muted', { master: OFF }],
    ['the whole sound is at 0', { master: { volume: 0, muted: false } }],
  ])('are not downloaded while %s, only once that is over', async (_, change) => {
    const { audio, asked, context } = await unlocked();
    audio.setVolumes(volumes(change));
    audio.prepareSpeech([RADIM]);
    expect(await audio.speak(VESNA)).toBe(false);
    await flush();
    expect(asked()).toEqual([]);
    expect(context.playing(VESNA)).toEqual([]);
    audio.setVolumes(volumes({}));
    await flush();
    expect(asked()).toEqual([RADIM]);
  });

  it('wait for the unlocked sound; a voice asked for before is not heard', async () => {
    const { audio, asked, gesture } = setup();
    audio.prepareSpeech([RADIM]);
    expect(await audio.speak(RADIM)).toBe(false);
    expect(asked()).toEqual([]);
    gesture();
    await flush();
    expect(asked()).toEqual([RADIM]);
  });

  it('that are missing are asked for once, a failed download again later', async () => {
    const { audio, asked, clock, offline } = await unlocked({ files: [VESNA] });
    expect(await audio.speak(RADIM)).toBe(false);
    expect(await audio.speak(RADIM)).toBe(false);
    offline.add(urlOf(VESNA));
    expect(await audio.speak(VESNA)).toBe(false);
    offline.clear();
    expect(await audio.speak(VESNA)).toBe(false);
    expect(asked()).toEqual([RADIM, VESNA]);
    clock.ms = LOAD_RETRY_MS;
    expect(await audio.speak(VESNA)).toBe(true);
  });

  it('are kept up to the limit, the one used last stays longest', async () => {
    const files = Array.from({ length: 13 }, (_, n) => `voices/p${n}_first.m4a`);
    const { audio, asked } = await unlocked({ files });
    for (const file of files.slice(0, 12)) audio.prepareSpeech([file]);
    await flush();
    await audio.speak(files[0]!);
    audio.prepareSpeech([files[12]!]);
    await flush();
    expect(asked()).toHaveLength(13);
    await audio.speak(files[0]!);
    expect(asked()).toHaveLength(13);
    await audio.speak(files[1]!);
    expect(asked().slice(13)).toEqual([files[1]]);
  });
});

it('nobody speaks without rules, without Web Audio and after the end', async () => {
  const { audio, asked } = await unlocked({ voices: null });
  audio.prepareSpeech([RADIM]);
  audio.hush();
  expect(await audio.speak(RADIM)).toBe(false);
  expect(asked()).toEqual([]);
  const silent = await unlocked({ contexts: [] });
  expect(await silent.audio.speak(RADIM)).toBe(false);
  const { audio: over } = await unlocked();
  over.dispose();
  expect(await over.speak(RADIM)).toBe(false);
});
