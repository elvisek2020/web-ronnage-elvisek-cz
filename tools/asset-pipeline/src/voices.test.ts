/**
 * M6.5 spoken greetings: the round trip of `pnpm assets:voices` in a temp tree with a codec that only stores samples, the
 * script of the repository against the texts on the screen, and the shipped clips.
 */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  AssetManifestSchema,
  OWN_WORK_LICENSE,
  OWN_WORK_NC_LICENSE,
} from '@ronnage/content-schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse, stringify } from 'yaml';
import { checkAssets } from './check';
import type { IconPaths } from './icons';
import { sha256 } from './manifest';
import { MANIFEST_FILE, PUBLIC_DIR, RECIPES_DIR } from './paths';
import { loudnessOf, readWav, type Sound, truePeakOf, writeWav } from './pcm';
import {
  type AssetRecipe,
  loadRecipes,
  loadVoiceScript,
  recipeSources,
  voiceRecipes,
  VOICES_PACK,
  VOICES_PACK_OWN,
  VOICES_PACKS,
} from './recipes';
import { type Codec, macCodec, withoutFree, withoutTimes } from './codec';
import {
  checkVoices,
  makeVoices,
  misplacedWords,
  probeRecording,
  staleVoices,
  VOICE_LUFS,
  VOICE_PEAK_DB,
  VOICES_MAX_BYTES,
  writeVoices,
} from './voices';

const codec: Codec = {
  decode: async (file) => readWav(await readFile(file)),
  encode: (sound) => Promise.resolve(writeWav(sound)),
};
/**
 * All shipped clips, „file sha256“ line by line. The owner heard and approved the 99 clips of the first run (`2026-12-24/`)
 * and the 47 of the second (`2026-12-25/`, the people of the road and of the watch). R2.4 took the empty room out of every file
 * (`withoutFree`), which changed these hashes and not one byte of the sound: `HEARD` is made of the files as they were approved.
 */
const APPROVED = 'fd1981d7c844741d5de71d1cbbfdbab5a3dca8aba005dcbc9106024cbb3cc7b6';
/** R2.2, the same for the clips cut from `2026-12-25b/`: chapter 7 and the shouts of the Popeláři, cuts of its listening page. */
const CHAPTER_7 = '6136254fa36ae56e0a5116e42b0fc1676a1b39f44dae5b4a9fde1006c59efc48';
/** R2.4: what the guardian says and how people greet once he was let go, cuts of the same page. */
const LAST_EMBER = 'ce277313da884298ce42c03f78120409a30c1a55d1fcf3fd1b03494733642c65';
/**
 * What 56 people say to somebody who walks past (`pass1`), cuts of the same approved page (there `again2`); in the game since the limit of the
 * voices is 10 MB.
 */
const PASSING = '438807930912d3cf818b3ec7bf6e77b084df5f040221d0314aca776f96a99f83';
/** 29 December 2026: the 83 clips made directly at ElevenLabs (`2026-12-29/`, pack `ronnage_voices_own`), heard and approved by the owner that evening. */
const OWN_RECORDINGS = '394335638e8b8d793c8fd193c6185659ffc7637c3071b7ee358909f9eb2e7cb7';
/**
 * The same evening: the 41 clips that waited for their moment in the client. 24 of people (rain, fog, the evening, after an event, Kašpar) and
 * 17 of a fight (the Popeláři, the guardian, the stone Zpátky and the donkey Soumar).
 */
const OWN_MOMENTS = '2471cdf98a58e0877ac311b10057c4e5dad37daca3aed1f3330638bea3ab3762';
/** The sound alone (`mdat`) of the 162 clips of `APPROVED` and `CHAPTER_7`, taken before anything was cut out of the files. */
const HEARD = 'cad878c39c6ff4fd2128788141dd18cc320f1749a990be1968fef56a68d2c116';
const RATE = 8000;
/** Seconds of a tone (positive) and of silence (negative). */
function recording(...parts: number[]): Sound {
  const samples = parts.flatMap((s) =>
    Array.from({ length: Math.abs(s) * RATE }, (_, i) =>
      s < 0 ? 0 : 0.05 * Math.sin((2 * Math.PI * 440 * i) / RATE),
    ),
  );
  return { rate: RATE, samples: Float64Array.from(samples) };
}

describe('assets:voices', () => {
  let root: string;
  let paths: IconPaths;
  let from: string;
  const lines = [
    { of: 'smith_radim.first', tone: 'gruff', words: 'Vítej v Lipovci.', cut: [40, 1190] },
    { of: 'smith_radim.again', words: 'Kovadlina je teplá.', cut: [1540, 3190] },
  ];
  const writeScript = (changed: readonly object[] = lines): Promise<void> =>
    writeFile(
      join(paths.recipesDir, 'voices.yaml'),
      stringify({ M1: { voice: 'Harry', file: '2026-12-24/M1.wav', lines: changed } }),
    );
  const make = () => makeVoices({ from, codec, recipesDir: paths.recipesDir });
  const record = (sound: Sound): Promise<void> =>
    writeFile(join(from, '2026-12-24/M1.wav'), writeWav(sound));
  const snapshot = async (): Promise<Record<string, string>> => {
    const out: Record<string, string> = {};
    for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
      const file = join(entry.parentPath, entry.name);
      if (entry.isFile()) out[file.slice(root.length)] = sha256(await readFile(file));
    }
    return out;
  };

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ronnage-voices-'));
    from = join(root, 'recordings');
    paths = {
      recipesDir: join(root, 'recipes'),
      publicDir: join(root, 'apps/client/public'),
      licensesDir: join(root, 'content/licenses'),
      manifestFile: join(root, 'content/assets.yaml'),
      creditsFile: join(root, 'apps/client/public/CREDITS.md'),
    };
    const dirs = [paths.recipesDir, paths.publicDir, paths.licensesDir, join(from, '2026-12-24')];
    for (const dir of dirs) await mkdir(dir, { recursive: true });
    await writeFile(
      join(paths.recipesDir, 'packs.yaml'),
      `${VOICES_PACK}:\n  title: voices\n  author: RonnAge\n  url: https://example.org/\n  license: LicenseRef-RonnAge-NC\n  license_quote: own work\n  downloaded: '2026-12-24'\n  evidence: voices\n  own: true\n`,
    );
    await writeFile(join(paths.licensesDir, 'voices.txt'), 'Statement: synthetic voices.\n');
    await writeFile(
      paths.manifestFile,
      'budget: { total_bytes: 1000000, first_entry_bytes: 10 }\npacks: {}\nfiles: {}\n',
    );
    await writeScript();
    await record(recording(-0.1, 1, -0.5, 1.5, -0.2));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('writes clips, manifest, evidence and credits; a second run changes nothing', async () => {
    const made = await make();
    for (const { sound } of made.clips) expect(loudnessOf(sound)).toBeCloseTo(VOICE_LUFS, 1);
    expect(made.clips.map(({ sound }) => sound.samples.length / RATE)).toEqual([1.15, 1.65]);
    const report = await writeVoices(made, { paths, codec });
    expect(report.written).toEqual([
      'asset.voice_smith_radim_first',
      'asset.voice_smith_radim_again',
    ]);
    const manifest = AssetManifestSchema.parse(parse(await readFile(paths.manifestFile, 'utf8')));
    expect(manifest.files['asset.voice_smith_radim_again']).toMatchObject({
      file: 'audio/voices/smith_radim_again.m4a',
      kind: 'audio',
      group: 'lazy',
      sources: ['2026-12-24/M1.wav'],
    });
    expect(await checkAssets({ repoRoot: root })).toEqual([]);

    const before = await snapshot();
    expect((await writeVoices(await make(), { paths, codec })).written).toEqual([]);
    expect(await snapshot()).toEqual(before);
    expect(await checkVoices(await make(), { paths, codec })).toEqual([]);
  });

  it('makes a clip quieter by exactly what its peak needs, by 1 dB at most, and presses nothing down', async () => {
    const plain = recording(-0.1, 1, -0.5, 1.5, -0.2);
    /** One loud sample in the middle of the second line. */
    const withPeak = (level: number): Sound => {
      const samples = plain.samples.slice();
      samples[2.4 * RATE] = level;
      return { rate: RATE, samples };
    };
    await record(plain);
    const [usual] = (await make()).clips;
    await record(withPeak(0.42));
    const [first, again] = (await make()).clips;
    expect(first!.bytes).toEqual(usual!.bytes);
    const less = VOICE_LUFS - loudnessOf(again!.sound);
    // More than the encoder may move: the check after encoding knows the level meant for this clip.
    expect(less).toBeGreaterThan(0.5);
    expect(less).toBeLessThan(1);
    expect(truePeakOf(again!.sound)).toBeCloseTo(VOICE_PEAK_DB, 2);
    // Every sample by the same factor.
    const factor = again!.sound.samples[0.86 * RATE]! / withPeak(0.42).samples[2.4 * RATE]!;
    for (const at of [1000, 5000, 9000]) {
      const before = plain.samples[1.54 * RATE + at]!;
      expect(again!.sound.samples[at]).toBeCloseTo(before * factor, 4);
    }

    await record(withPeak(0.5));
    await expect(make()).rejects.toThrow(/smith_radim\.again: .* dBTP .*more than 1 dB over/);
  });

  it('takes the clip of a removed line away and finds a changed one', async () => {
    await writeVoices(await make(), { paths, codec });
    const clip = (name: string): string => join(paths.publicDir, `audio/voices/${name}.m4a`);
    await writeFile(clip('smith_radim_first'), writeWav(recording(1.15)));
    const { publicDir } = paths;
    expect(await staleVoices((await make()).clips, { publicDir, codec })).toEqual([
      'asset.voice_smith_radim_first',
    ]);
    await writeScript(lines.slice(0, 1));
    await writeVoices(await make(), { paths, codec });
    expect(await readdir(dirname(clip('x')))).toEqual(['smith_radim_first.m4a']);
    expect(await checkAssets({ repoRoot: root })).toEqual([]);
  });

  it('refuses another recording under the same name', async () => {
    await writeVoices(await make(), { paths, codec });
    await record(recording(-0.1, 1, -0.5, 1.5, -0.3));
    expect(await checkVoices(await make(), { paths, codec })).toContain(
      '2026-12-24/M1.wav: another recording than in voices.txt',
    );
    const before = await snapshot();
    await expect(make().then((made) => writeVoices(made, { paths, codec }))).rejects.toThrow(
      /new takes get a new name/,
    );
    expect(await snapshot()).toEqual(before);
  });

  it('refuses a line without a cut, a wrong cut and the same greeting twice', async () => {
    const [first, again] = lines;
    await writeScript([first!, { ...again, cut: undefined }]);
    await expect(make()).rejects.toThrow(/no cut yet/);
    await writeScript([first!, { ...again, cut: [40, 3190] }]);
    await expect(make()).rejects.toThrow(/wrong cut/);
    await writeScript([first!, { ...again, cut: [1540, 9000] }]);
    await expect(make()).rejects.toThrow(/behind the end/);
    await writeScript([first!, { ...again, of: first!.of }]);
    await expect(make()).rejects.toThrow(/recorded twice/);
  });

  it('lets a shout of one word be drawn out, a greeting never', async () => {
    const [first, again] = lines;
    // Six letters and a mark in one second.
    const slow = { ...first!, tone: undefined, words: 'Zpátky!' };
    await writeScript([{ ...slow, of: 'landlord.call1' }, again!]);
    expect((await make()).clips).toHaveLength(2);
    await writeScript([{ ...slow, of: 'smith_radim.first' }, again!]);
    await expect(make()).rejects.toThrow(/wrong cut/);
  });

  it('keeps recordings of another licence in a pack and an evidence of their own', async () => {
    const [first, again] = lines;
    await mkdir(join(from, '2026-12-29'));
    await writeFile(join(from, '2026-12-29/M1.wav'), writeWav(recording(-0.1, 1, -0.5, 1.5, -0.4)));
    const packsFile = join(paths.recipesDir, 'packs.yaml');
    const packs = await readFile(packsFile, 'utf8');
    await writeFile(
      packsFile,
      packs +
        packs
          .replace(VOICES_PACK, VOICES_PACK_OWN)
          .replace(OWN_WORK_NC_LICENSE, OWN_WORK_LICENSE)
          .replace('evidence: voices', 'evidence: own'),
    );
    await writeFile(join(paths.licensesDir, 'own.txt'), 'Statement: another plan.\n');
    await writeFile(
      join(paths.recipesDir, 'voices.yaml'),
      stringify({
        M1: { voice: 'Harry', file: '2026-12-24/M1.wav', lines: [first] },
        M1d: {
          voice: 'Harry',
          pack: VOICES_PACK_OWN,
          file: '2026-12-29/M1.wav',
          lines: [{ ...again, of: 'smith_radim.pass2' }],
        },
      }),
    );
    await writeVoices(await make(), { paths, codec });
    const manifest = AssetManifestSchema.parse(parse(await readFile(paths.manifestFile, 'utf8')));
    expect(manifest.files['asset.voice_smith_radim_first']!.pack).toBe(VOICES_PACK);
    expect(manifest.files['asset.voice_smith_radim_pass2']!.pack).toBe(VOICES_PACK_OWN);
    expect(manifest.packs[VOICES_PACK]!.archives.map(({ file }) => file)).toEqual([
      '2026-12-24/M1.wav',
    ]);
    expect(manifest.packs[VOICES_PACK_OWN]).toMatchObject({
      license: OWN_WORK_LICENSE,
      archives: [{ file: '2026-12-29/M1.wav' }],
    });
    expect(await readFile(join(paths.licensesDir, 'voices.txt'), 'utf8')).not.toContain('12-29');
    expect(await checkAssets({ repoRoot: root })).toEqual([]);
    expect(await checkVoices(await make(), { paths, codec })).toEqual([]);
    // Two days have a recording of the same name: the probe takes the lines of the one it was given.
    const probe = await probeRecording(join(from, '2026-12-29/M1.wav'), {
      codec,
      recipesDir: paths.recipesDir,
    });
    expect(probe).toContain('smith_radim.pass2');
    expect(probe).not.toContain('smith_radim.first');
  });

  it('knows the greetings that are spoken, also the one on the road, and no other node', async () => {
    const [first, again] = lines;
    await writeScript([first!, { ...again, of: 'carter_kveta.road' }]);
    const script = await loadVoiceScript(paths.recipesDir);
    expect(Object.keys(voiceRecipes(script))).toEqual([
      'asset.voice_smith_radim_first',
      'asset.voice_carter_kveta_road',
    ]);
    // R2.2: a shout of a creature.
    await writeScript([
      { ...first!, of: 'ash_raider_f.call1' },
      { ...again, of: 'ash_master.flee' },
    ]);
    expect(Object.keys(voiceRecipes(await loadVoiceScript(paths.recipesDir)))).toEqual([
      'asset.voice_ash_raider_f_call1',
      'asset.voice_ash_master_flee',
    ]);
    // What somebody says in passing, always or only after an event.
    for (const of of ['smith_radim.pass1', 'smith_radim.event_won']) {
      await writeScript([first!, { ...again, of }]);
      expect(Object.keys(voiceRecipes(await loadVoiceScript(paths.recipesDir)))).toContain(
        `asset.voice_${of.replace('.', '_')}`,
      );
    }
    for (const of of [
      'smith_radim.again2',
      'carter_kveta.a_road',
      'carter_kveta.beginner',
      'ash_master.call9',
      'road',
    ]) {
      await writeScript([first!, { ...again, of }]);
      await expect(loadVoiceScript(paths.recipesDir), of).rejects.toThrow();
    }
  });

  it('shows the pauses of a recording and proposes the cuts', async () => {
    const text = await probeRecording(join(from, '2026-12-24/M1.wav'), {
      codec,
      recipesDir: paths.recipesDir,
    });
    expect(text).toContain('1100+500');
    expect(text).toContain('cut: [40, 1190] # smith_radim.first');
    expect(text).toContain('cut: [1540, 3190] # smith_radim.again');
  });

  it('compares the words with the texts and with what the client plays', async () => {
    const content = join(root, 'content');
    await mkdir(join(content, 'i18n'), { recursive: true });
    const texts = (again: string): Promise<void> =>
      writeFile(
        join(content, 'i18n/cs.npc.yaml'),
        stringify({
          npc_text: { smith_radim: { first: 'Vítej v Lipovci, příteli. Jsem Radim.', again } },
        }),
      );
    const script = await loadVoiceScript(paths.recipesDir);
    await texts('Kovadlina je teplá. Co to bude?');
    expect(await misplacedWords(script, content)).toEqual([]);
    await texts('Kovadlina je studená.');
    expect(await misplacedWords(script, content)).toEqual([
      expect.stringMatching(/again.*is not one piece/),
    ]);
    // The last word grew longer: another word.
    await texts('Kovadlina je tepláček.');
    expect(await misplacedWords(script, content)).toHaveLength(1);
    await texts('Kovadlina je teplá.');
    await writeFile(
      join(content, 'voices.yaml'),
      stringify({ lines: { 'npc_text.smith_radim.again': 'Kovadlina je' } }),
    );
    expect(await misplacedWords(script, content)).toEqual([
      expect.stringMatching(/content\/voices.yaml says/),
    ]);
  });
});

it('takes the time of day out of an m4a', () => {
  const box = (type: string, ...body: number[]): number[] => [
    ...[0, 0, 0, body.length + 8],
    ...Buffer.from(type, 'latin1'),
    ...body,
  ];
  const dated = (type: string): number[] =>
    box(type, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 172, 68);
  const file = (header: (type: string) => number[]): Uint8Array =>
    Uint8Array.from([
      ...box('ftyp', 77, 52, 65, 32),
      ...box('moov', ...header('mvhd'), ...box('trak', ...box('mdia', ...header('mdhd')))),
      ...box('mdat', 9, 9, 9, 9),
    ]);
  const clean = (type: string): number[] =>
    box(type, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 172, 68);
  expect(withoutTimes(file(dated))).toEqual(file(clean));
});

it('takes the empty room out of an m4a and moves the places of the sound by as much', () => {
  const number = (value: number) =>
    [value >> 24, value >> 16, value >> 8, value].map((v) => v & 255);
  const box = (type: string, ...body: number[]): number[] => [
    ...number(body.length + 8),
    ...Buffer.from(type, 'latin1'),
    ...body,
  ];
  /** Two chunks of sound behind `room` bytes of nothing; one more empty box after the sound moves nobody. */
  const file = (room: number | null, after: boolean): Uint8Array => {
    const make = (at: number) => [
      ...box('ftyp', 77, 52, 65, 32),
      ...box(
        'moov',
        ...box(
          'trak',
          ...box(
            'mdia',
            ...box(
              'minf',
              ...box(
                'stbl',
                ...box('stco', 0, 0, 0, 0, ...number(2), ...number(at), ...number(at + 2)),
              ),
            ),
          ),
        ),
      ),
      ...(room === null ? [] : box('free', ...Array.from({ length: room }, () => 0))),
    ];
    const at = make(0).length + 8;
    return Uint8Array.from([
      ...make(at),
      ...box('mdat', 5, 6, 7, 8),
      ...(after ? box('free', 0) : []),
    ]);
  };
  expect(withoutFree(file(40, true))).toEqual(file(null, false));
  expect(withoutFree(file(null, false))).toEqual(file(null, false));
});

it.skipIf(process.platform !== 'darwin')(
  'afconvert gives the same bytes in any environment',
  async () => {
    // A sound whose bytes did change with the length of the environment before `afconvert` was called without one.
    const samples = Float64Array.from(
      { length: 88_200 },
      (_, i) =>
        0.25 * Math.sin(i / 7) * Math.sin(i / 700) +
        0.12 * Math.sin(i / 3.3 + Math.sin(i / 500)) +
        0.05 * Math.sin((i * i) / 90_000),
    );
    const made = new Set<string>();
    try {
      for (const length of [0, 4, 8, 12, 16, 20, 24, 28, 32]) {
        vi.stubEnv('RONNAGE_TEST_PADDING', 'x'.repeat(length));
        made.add(sha256(await macCodec.encode({ rate: 44_100, samples })));
      }
    } finally {
      vi.unstubAllEnvs();
    }
    expect(made.size).toBe(1);
  },
);

it.skipIf(process.platform !== 'darwin')('afconvert keeps length and loudness', async () => {
  const sound = { ...recording(1.5), rate: 44_100 };
  const dir = await mkdtemp(join(tmpdir(), 'ronnage-voices-'));
  try {
    const bytes = await macCodec.encode(sound);
    expect(await macCodec.encode(sound)).toEqual(bytes);
    await writeFile(join(dir, 'a.m4a'), bytes);
    const heard = await macCodec.decode(join(dir, 'a.m4a'));
    expect(heard.samples).toHaveLength(sound.samples.length);
    expect(loudnessOf(heard)).toBeCloseTo(loudnessOf(sound), 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

describe('the shipped greetings', () => {
  it('are words that stand on the screen as one piece', async () => {
    expect(await misplacedWords(await loadVoiceScript(RECIPES_DIR))).toEqual([]);
  });

  it('are greetings, what people say in passing and shouts, never in the first entry, each under the licence of its pack', async () => {
    const { recipes, packs } = await loadRecipes(RECIPES_DIR);
    const manifest = AssetManifestSchema.parse(parse(await readFile(MANIFEST_FILE, 'utf8')));
    const clipsOf = (id: string) =>
      Object.entries(manifest.files).filter(([, { pack }]) => pack === id);
    /** How many of each kind, and how many people greet. */
    const kindsOf = (id: string) => {
      const ids = clipsOf(id).map(([clip]) => clip);
      const passing = ids.filter((clip) =>
        /_(?:pass\d|event_won|event_lost|rain|fog|evening)$/.test(clip),
      );
      const shouts = ids.filter(
        (clip) =>
          !passing.includes(clip) && /_(?:call\d|flee|end|lost|won|doused|come)$/.test(clip),
      );
      const greetings = ids.filter((clip) => !passing.includes(clip) && !shouts.includes(clip));
      const people = greetings.map((clip) =>
        clip.replace(/_(?:first|again|after|road|quest|ember|home)$/, ''),
      );
      return {
        greetings: greetings.length,
        people: new Set(people).size,
        passing: passing.length,
        shouts: shouts.length,
      };
    };
    expect(kindsOf(VOICES_PACK)).toEqual({ greetings: 159, people: 58, passing: 56, shouts: 15 });
    expect(kindsOf(VOICES_PACK_OWN)).toEqual({
      greetings: 13 + 1,
      people: 5,
      passing: 47 + 23,
      shouts: 23 + 17,
    });
    const clips = VOICES_PACKS.flatMap(clipsOf);
    const made = Object.entries(recipes.assets).filter(([, { pack }]) =>
      VOICES_PACKS.some((id) => id === pack),
    );
    // The manifest puts new clips last, the script has them where they were recorded.
    expect(made.map(([id]) => id).sort()).toEqual(clips.map(([id]) => id).sort());
    const recipeOf = new Map<string, AssetRecipe>(made);
    for (const [id, clip] of clips) {
      const { file, kind, group, pack, process } = recipeOf.get(id)!;
      expect(clip, id).toMatchObject({ file, kind, group, pack, sources: recipeSources(process) });
      expect([kind, group]).toEqual(['audio', 'lazy']);
    }
    expect(clips.reduce((sum, [, { bytes }]) => sum + bytes, 0)).toBeLessThan(VOICES_MAX_BYTES);
    expect(packs[VOICES_PACK]).toMatchObject({ license: OWN_WORK_NC_LICENSE, own: true });
    // Made on a paid plan of the service itself (ADR 0086): never mixed with the ones above.
    expect(packs[VOICES_PACK_OWN]).toMatchObject({ license: OWN_WORK_LICENSE, own: true });
    for (const { file, pack } of Object.values(await loadVoiceScript(RECIPES_DIR))) {
      expect(pack, file).toBe(file < '2026-12-29' ? VOICES_PACK : VOICES_PACK_OWN);
    }
  });

  /** The shipped file of every line of the script. */
  async function shipped(): Promise<
    { of: string; pack: string; cut: readonly number[]; bytes: Buffer }[]
  > {
    const lines = Object.values(await loadVoiceScript(RECIPES_DIR)).flatMap(({ lines, pack }) =>
      lines.map((line) => ({ ...line, pack })),
    );
    return Promise.all(
      lines.map(async ({ of, cut, pack }) => ({
        of,
        pack,
        cut: cut ?? [],
        bytes: await readFile(join(PUBLIC_DIR, `audio/voices/${of.replace('.', '_')}.m4a`)),
      })),
    );
  }

  // CI has no decoder: the file itself says what it is and how long, so a swapped or moved cut is found there too.
  it('are one channel of 44.1 kHz, exactly as long as their cut, without a time of day', async () => {
    for (const { of, cut, bytes } of await shipped()) {
      expect(formatOf(bytes), of).toEqual({
        codec: 'AAC-LC, 44100 Hz, 1 channel',
        samples: Math.round((cut[1]! * 44_100) / 1000) - Math.round((cut[0]! * 44_100) / 1000),
      });
      expect(sha256(withoutTimes(bytes)), of).toBe(sha256(bytes));
      expect(sha256(withoutFree(bytes)), of).toBe(sha256(bytes));
      // The first place of the sound the file states is where the sound is.
      const table = bytes.indexOf('stco');
      expect(bytes.readUInt32BE(table + 12), of).toBe(soundAt(bytes) + 8);
    }
  });

  // `assets:build` takes over whatever lies in the folder, so the manifest alone would accept a swapped or a louder clip.
  it('are the very files made from the cuts of the script (see APPROVED for who heard them)', async () => {
    const isNew = ({ of }: { of: string }) => /^(?:ash_|hermit_ignac|runaway_blanka)/.test(of);
    const isLast = ({ of }: { of: string }) =>
      /^ember_|\.ember$|^(?:hermit_ignac|runaway_blanka)\.after$/.test(of);
    const hashOf = (
      clips: readonly { of: string; bytes: Buffer }[],
      part = (bytes: Buffer): Buffer => bytes,
    ) =>
      sha256(
        Buffer.from(
          clips
            .map(({ of, bytes }) => `${of.replace('.', '_')}.m4a ${sha256(part(bytes))}`)
            .sort()
            .join('\n'),
        ),
      );
    const everything = await shipped();
    const all = everything.filter(({ pack }) => pack === VOICES_PACK);
    const why =
      'a clip changed: `pnpm assets:voices --check` says which; a new recording: let the owner hear it, then write its hash here';
    const inPassing = ({ of }: { of: string }) => /\.pass\d$/.test(of);
    expect(hashOf(all.filter(inPassing)), why).toBe(PASSING);
    const before = all.filter((clip) => !isLast(clip) && !inPassing(clip));
    expect(hashOf(before.filter((clip) => !isNew(clip))), why).toBe(APPROVED);
    expect(hashOf(before.filter(isNew)), why).toBe(CHAPTER_7);
    expect(hashOf(all.filter(isLast)), why).toBe(LAST_EMBER);
    const sound = (bytes: Buffer): Buffer => bytes.subarray(soundAt(bytes));
    expect(hashOf(before, sound), 'the sound itself is another one').toBe(HEARD);
    const hasMoment = ({ of }: { of: string }) =>
      /\.(?:event_won|event_lost|rain|fog|evening)$|^sleepless_kaspar\.(?:pass1|home)$/.test(of) ||
      /\.(?:lost|won|doused)$|^(?:word_stone|pack_donkey)\./.test(of);
    const own = everything.filter(({ pack }) => pack === VOICES_PACK_OWN);
    expect(own.filter(hasMoment)).toHaveLength(41);
    expect(hashOf(own.filter(hasMoment)), why).toBe(OWN_MOMENTS);
    expect(hashOf(own.filter((clip) => !hasMoment(clip))), why).toBe(OWN_RECORDINGS);
  });
});

/** Where the box with the sound begins; it is the last one of a clip. */
function soundAt(bytes: Buffer): number {
  const at = bytes.indexOf('mdat') - 4;
  expect(at + bytes.readUInt32BE(at)).toBe(bytes.length);
  return at;
}

/** Format and length an m4a of `afconvert` states about itself. */
function formatOf(bytes: Buffer): { codec: string; samples: number } {
  // Tag 5 of the esds box, two bytes: 5 bits object type (2 = LC), 4 bits rate (4 = 44.1 kHz), 4 bits channels.
  const config = bytes.indexOf(Buffer.from([0x05, 0x80, 0x80, 0x80, 0x02]));
  const codec = bytes.readUInt16BE(config + 5) === 0x1208 ? 'AAC-LC, 44100 Hz, 1 channel' : 'other';
  // iTunSMPB: 0, silence of the encoder before, after, samples of the sound (hex).
  const numbers = / [0-9A-F]{8} [0-9A-F]{8} [0-9A-F]{8} ([0-9A-F]{16}) /.exec(
    bytes.toString('latin1', bytes.indexOf('iTunSMPB'), bytes.indexOf('mdat')),
  );
  return { codec, samples: Number.parseInt(numbers?.[1] ?? '', 16) };
}
