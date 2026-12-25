/**
 * `pnpm assets:voices` (M6.5, ADR 0086, docs/assets.md): recordings of the spoken greetings + `recipes/voices.yaml` →
 * clips under apps/client/public/audio/voices/, manifest, evidence (sha256 of every recording) and credits. Local only:
 * needs the downloaded recordings and `afconvert` of macOS; everything else is own arithmetic (pcm.ts).
 * A clip is the chosen piece of the recording, made as loud as the others by one factor and encoded, nothing more.
 */
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { promisify } from 'node:util';
import { flattenCatalog } from '@ronnage/content-build';
import { type AssetFile, AssetManifestSchema } from '@ronnage/content-schema';
import { parse } from 'yaml';
import { existingEntry, formatYaml, ownArchives, packEntry } from './build';
import type { IconPaths } from './icons';
import { evidenceWith, manifestYaml, parseEvidence, renderCredits, sha256 } from './manifest';
import {
  CONTENT_DIR,
  CREDITS_FILE,
  LICENSES_DIR,
  MANIFEST_FILE,
  PUBLIC_DIR,
  RECIPES_DIR,
  VENDOR_DIR,
} from './paths';
import {
  gained,
  loudnessOf,
  pausesOf,
  pieceOf,
  proposeCuts,
  readWav,
  type Sound,
  truePeakOf,
  writeWav,
} from './pcm';
import {
  loadVoiceScript,
  type PackRecipe,
  PacksFileSchema,
  VOICES_PACK,
  voiceRecipes,
  type VoiceScript,
} from './recipes';

/** Downloaded recordings (`file` of the script is relative to it). */
export const VOICES_DIR = join(VENDOR_DIR, 'voices');
/**
 * Loudness of the one channel (LUFS); both speakers play it, so it is heard at −19.5. No peak is ever pressed down for it:
 * that would change the recorded sound.
 */
export const VOICE_LUFS = -22.5;
/** No clip louder than this between its samples (dBTP). */
export const VOICE_PEAK_DB = -1.5;
/** A clip whose peak would pass the limit is quieter by exactly what the peak needs, but never by more than this (dB). */
export const VOICE_QUIETER_DB = 1;
/** All clips together (B). */
export const VOICES_MAX_BYTES = 5_000_000;
const FADE_MS = 10;
const LONGEST_MS = 7000;
/** Characters per second; outside of it the cut or the reading is wrong. */
const PACE = { slowest: 9, fastest: 22 } as const;
/** What the encoder may move: loudness (LU), peak (dB). */
const ENCODED = { loudness: 0.5, peak: 0.5 } as const;
/** Two files of the same sound may differ by the rounding of the decoder. */
const SAME_SOUND = 0.001;

/** Encoder and decoder; tests bring their own. */
export interface Codec {
  /** Any sound file → one channel of 16 bits. */
  decode(file: string): Promise<Sound>;
  /** AAC-LC, 64 kbit/s, in `.m4a`. */
  encode(sound: Sound): Promise<Uint8Array>;
}

const run = promisify(execFile);

/**
 * `afconvert` of macOS. Its encoder rounds differently by where its memory lies, and that depends on how long the
 * environment and the arguments of the process are. So both are always the same: nothing, and short names in `dir`.
 */
const afconvert = (dir: string, ...args: readonly string[]) =>
  run('/usr/bin/afconvert', args, { cwd: dir, env: {} });

export const macCodec: Codec = {
  decode: (file) =>
    inTemp(async (dir) => {
      const from = `from${extname(file)}`;
      await copyFile(file, join(dir, from));
      await afconvert(dir, '-f', 'WAVE', '-d', 'LEI16', '-c', '1', from, 'sound.wav');
      return readWav(await readFile(join(dir, 'sound.wav')));
    }),
  encode: (sound) =>
    inTemp(async (dir) => {
      await writeFile(join(dir, 'sound.wav'), writeWav(sound));
      const format = ['-f', 'm4af', '-d', 'aac', '-b', '64000', '--no-filler'];
      await afconvert(dir, ...format, 'sound.wav', 'sound.m4a');
      return withoutTimes(await readFile(join(dir, 'sound.m4a')));
    }),
};

async function inTemp<T>(task: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'ronnage-voice-'));
  try {
    return await task(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const decodeBytes = (codec: Codec, bytes: Uint8Array): Promise<Sound> =>
  inTemp(async (dir) => {
    const file = join(dir, 'clip.m4a');
    await writeFile(file, bytes);
    return codec.decode(file);
  });

const BOXES = new Set(['moov', 'trak', 'mdia']);
const DATED = new Set(['mvhd', 'tkhd', 'mdhd']);

/** The encoder writes the time of day into the file; without it the same sound gives the same bytes. */
export function withoutTimes(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes);
  const view = new DataView(out.buffer);
  const walk = (from: number, to: number): void => {
    for (let at = from; at + 8 <= to;) {
      const size = view.getUint32(at);
      if (size < 8 || at + size > to) return;
      const type = String.fromCharCode(...out.subarray(at + 4, at + 8));
      if (BOXES.has(type)) walk(at + 8, at + size);
      // Version 0: creation and change, 4 bytes each, after version and flags.
      if (DATED.has(type)) out.fill(0, at + 12, at + (out[at + 8] === 1 ? 28 : 20));
      at += size;
    }
  };
  walk(0, out.byteLength);
  return out;
}

export interface VoiceClip {
  readonly id: string;
  readonly file: string;
  readonly bytes: Uint8Array;
  readonly sound: Sound;
}
export interface MadeVoices {
  readonly script: VoiceScript;
  readonly clips: readonly VoiceClip[];
  readonly recordings: readonly { file: string; sha256: string }[];
}

export interface MakeOptions {
  /** Folder of the recordings (default assets/vendor/voices). */
  readonly from: string;
  readonly codec?: Codec;
  readonly recipesDir?: string;
}

/** Cuts, levels, encodes and measures every clip of the script; the first fault ends it, nothing is written. */
export async function makeVoices({
  from,
  codec = macCodec,
  recipesDir = RECIPES_DIR,
}: MakeOptions): Promise<MadeVoices> {
  const script = await loadVoiceScript(recipesDir);
  const files = voiceRecipes(script);
  const clips: VoiceClip[] = [];
  const recordings = [];
  for (const { file, lines } of Object.values(script)) {
    const path = join(from, file);
    recordings.push({ file, sha256: sha256(await readFile(path)) });
    const recording = await codec.decode(path);
    const length = (recording.samples.length * 1000) / recording.rate;
    for (const { of, words, cut } of lines) {
      if (!cut) throw new Error(`${of}: no cut yet, run --probe ${basename(file)}`);
      if (cut[1] > Math.ceil(length)) throw new Error(`${of}: cut behind the end of ${file}`);
      const id = `asset.voice_${of.replace('.', '_')}`;
      const { sound, lufs } = clipOf(recording, cut, of, words);
      const bytes = await codec.encode(sound);
      const heard = await decodeBytes(codec, bytes);
      const wrong = wrongLevel(heard, lufs);
      if (wrong) throw new Error(`${of}: ${wrong} after encoding`);
      const recipe = files[id];
      if (!recipe || bytes.byteLength > recipe.max_bytes) {
        throw new Error(`${of}: ${bytes.byteLength} B is too large`);
      }
      clips.push({ id, file: recipe.file, bytes, sound: heard });
    }
  }
  const total = clips.reduce((sum, { bytes }) => sum + bytes.byteLength, 0);
  if (total > VOICES_MAX_BYTES) throw new Error(`voices: ${total} B, limit ${VOICES_MAX_BYTES} B`);
  return { script, clips, recordings };
}

/** What is wrong with the level of an encoded clip, undefined = as loud as it was meant (`lufs`). */
function wrongLevel(heard: Sound, lufs: number): string | undefined {
  const [loudness, peak] = [loudnessOf(heard), truePeakOf(heard)];
  const right =
    Math.abs(loudness - lufs) <= ENCODED.loudness && peak <= VOICE_PEAK_DB + ENCODED.peak;
  return right ? undefined : `${loudness.toFixed(1)} LUFS, ${peak.toFixed(1)} dBTP`;
}

/** The piece of one line and the loudness meant for it: `VOICE_LUFS`, or less when its peak would pass the limit. */
function clipOf(
  recording: Sound,
  cut: readonly [number, number],
  of: string,
  words: string,
): { sound: Sound; lufs: number } {
  const piece = pieceOf(recording, cut, FADE_MS);
  const { voice } = pausesOf(piece);
  const pace = (words.length * 1000) / (voice[1] - voice[0]);
  if (cut[1] - cut[0] > LONGEST_MS || pace < PACE.slowest || pace > PACE.fastest) {
    throw new Error(
      `${of}: ${cut[1] - cut[0]} ms, ${pace.toFixed(1)} characters per second, wrong cut?`,
    );
  }
  const gain = VOICE_LUFS - loudnessOf(piece);
  const sound = gained(piece, gain);
  const peak = truePeakOf(sound);
  const over = peak - VOICE_PEAK_DB;
  if (over <= 0) return { sound, lufs: VOICE_LUFS };
  if (over > VOICE_QUIETER_DB) {
    throw new Error(
      `${of}: ${peak.toFixed(1)} dBTP at ${VOICE_LUFS} LUFS, limit ${VOICE_PEAK_DB}, more than ${VOICE_QUIETER_DB} dB over`,
    );
  }
  return { sound: gained(piece, gain - over), lufs: VOICE_LUFS - over };
}

function sameSound(a: Sound, b: Sound): boolean {
  return (
    a.rate === b.rate &&
    a.samples.length === b.samples.length &&
    a.samples.every((sample, i) => Math.abs(sample - (b.samples[i] ?? 0)) <= SAME_SOUND)
  );
}

/** Ids whose committed clip is missing or sounds different from what the script makes today. */
export async function staleVoices(
  clips: readonly VoiceClip[],
  { publicDir = PUBLIC_DIR, codec = macCodec }: { publicDir?: string; codec?: Codec } = {},
): Promise<string[]> {
  const stale: string[] = [];
  for (const { id, file, bytes, sound } of clips) {
    const shipped = await readFile(join(publicDir, file)).catch(() => undefined);
    const same =
      shipped !== undefined &&
      (sha256(shipped) === sha256(bytes) || sameSound(await decodeBytes(codec, shipped), sound));
    if (!same) stale.push(id);
  }
  return stale;
}

/** One unbroken piece of whole words; the last mark is left to the voice, a piece may end inside of a sentence. */
function isPieceOf(words: string, text: string): boolean {
  const piece = words.replace(/[\s.!?…,–-]+$/u, '').replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\d])${piece}(?![\\p{L}\\d])`, 'u').test(text);
}

/**
 * What is spoken stands on the screen: the words are one unbroken piece of the text of the greeting, and
 * content/voices.yaml (what the client plays) says the same. Returns the lines for which that is not true.
 */
export async function misplacedWords(
  script: VoiceScript,
  contentDir = CONTENT_DIR,
): Promise<string[]> {
  const read = async (file: string): Promise<unknown> =>
    parse(await readFile(join(contentDir, file), 'utf8'));
  const texts = new Map<string, unknown>();
  for (const name of await readdir(join(contentDir, 'i18n'))) {
    if (!/^cs(?:\.\w+)?\.yaml$/.test(name)) continue;
    for (const { key, value } of flattenCatalog(await read(join('i18n', name)))) {
      texts.set(key, value);
    }
  }
  const played = (await read('voices.yaml').catch(() => ({}))) as {
    lines?: Record<string, string>;
  };
  return Object.values(script)
    .flatMap(({ lines }) => lines)
    .flatMap(({ of, words }) => {
      const key = `npc_text.${of}`;
      const text = texts.get(key);
      const line = played.lines?.[key];
      if (typeof text !== 'string') return [`${key}: no such text`];
      if (!isPieceOf(words, text)) {
        return [`${key}: „${words}“ is not one piece of „${text}“`];
      }
      return line !== undefined && line !== words
        ? [`${key}: content/voices.yaml says „${line}“, recorded is „${words}“`]
        : [];
    });
}

const REPO_PATHS: IconPaths = {
  recipesDir: RECIPES_DIR,
  publicDir: PUBLIC_DIR,
  licensesDir: LICENSES_DIR,
  manifestFile: MANIFEST_FILE,
  creditsFile: CREDITS_FILE,
};

export interface VoicesReport {
  /** Clips whose file changed. */
  readonly written: readonly string[];
  readonly totalBytes: number;
}

type Evidence = { pack: PackRecipe; evidenceFile: string; statement: string };

async function evidenceOf(paths: IconPaths): Promise<Evidence> {
  const packs = PacksFileSchema.parse(
    parse(await readFile(join(paths.recipesDir, 'packs.yaml'), 'utf8')),
  );
  const pack = packs[VOICES_PACK];
  if (pack?.own !== true) throw new Error(`packs.yaml: ${VOICES_PACK} with own: true is missing`);
  const evidenceFile = join(paths.licensesDir, `${pack.evidence}.txt`);
  return { pack, evidenceFile, statement: await readFile(evidenceFile, 'utf8') };
}

/** Recordings that are not those of the evidence, although they carry their name. */
function otherRecordings(recordings: MadeVoices['recordings'], statement: string): string[] {
  const known = new Map(parseEvidence(statement).map(({ file, sha256 }) => [file, sha256]));
  return recordings
    .filter(({ file, sha256 }) => known.has(file) && known.get(file) !== sha256)
    .map(({ file }) => file);
}

/** `--check`: everything in the repository that is not what the script and the recordings make today. */
export async function checkVoices(
  { clips, recordings }: MadeVoices,
  { paths = REPO_PATHS, codec = macCodec }: { paths?: IconPaths; codec?: Codec } = {},
): Promise<string[]> {
  const { pack, statement } = await evidenceOf(paths);
  const stale = await staleVoices(clips, { publicDir: paths.publicDir, codec });
  return [
    ...stale.map((id) => `${id}: not what the script makes`),
    ...otherRecordings(recordings, statement).map(
      (file) => `${file}: another recording than in ${pack.evidence}.txt`,
    ),
  ];
}

/** Writes clips, manifest, evidence and credits. A clip that sounds the same keeps its file. */
export async function writeVoices(
  { script, clips, recordings }: MadeVoices,
  { paths = REPO_PATHS, codec = macCodec }: { paths?: IconPaths; codec?: Codec } = {},
): Promise<VoicesReport> {
  const { pack, evidenceFile, statement } = await evidenceOf(paths);
  const [other] = otherRecordings(recordings, statement);
  if (other) {
    throw new Error(
      `${other} is not the recording of ${pack.evidence}.txt; new takes get a new name`,
    );
  }
  const previous = AssetManifestSchema.parse(parse(await readFile(paths.manifestFile, 'utf8')));
  const recipes = voiceRecipes(script);
  const archives = ownArchives(
    VOICES_PACK,
    recordings,
    new Set(recordings.map(({ file }) => file)),
  );

  const stale = new Set(await staleVoices(clips, { publicDir: paths.publicDir, codec }));
  const isVoice = ({ pack: id }: AssetFile): boolean => id === VOICES_PACK;
  const files: Record<string, AssetFile> = Object.fromEntries(
    Object.entries(previous.files).filter(([, file]) => !isVoice(file)),
  );
  let totalBytes = 0;
  for (const { id, file, bytes } of clips) {
    const recipe = recipes[id];
    if (!recipe || id in files) throw new Error(`${id}: exists outside of the voices`);
    const shipped = stale.has(id) ? bytes : await readFile(join(paths.publicDir, file));
    files[id] = existingEntry(recipe, shipped);
    totalBytes += shipped.byteLength;
  }
  const manifest = AssetManifestSchema.parse({
    ...previous,
    packs: { ...previous.packs, [VOICES_PACK]: packEntry(pack, archives) },
    files,
  });

  for (const { id, file, bytes } of clips) {
    if (!stale.has(id)) continue;
    const target = join(paths.publicDir, file);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
  for (const [id, entry] of Object.entries(previous.files)) {
    if (isVoice(entry) && !(id in files))
      await rm(join(paths.publicDir, entry.file), { force: true });
  }
  await writeFile(evidenceFile, evidenceWith(statement, archives));
  await writeFile(paths.manifestFile, await formatYaml(manifestYaml(manifest), paths.manifestFile));
  await writeFile(paths.creditsFile, renderCredits(manifest));
  return { written: [...stale], totalBytes };
}

/** `--probe`: pauses of a recording and, when the script has lines for it, a proposal where to cut them. */
export async function probeRecording(
  path: string,
  { codec = macCodec, recipesDir = RECIPES_DIR }: { codec?: Codec; recipesDir?: string } = {},
): Promise<string> {
  const sound = await codec.decode(path);
  const { voice, pauses } = pausesOf(sound);
  const out = [
    `${basename(path)}: voice ${voice[0]}–${voice[1]} ms, ${pauses.length} pauses (from + length, ms)`,
    `  ${pauses.map(([from, to]) => `${from}+${to - from}`).join('  ')}`,
  ];
  const script = await loadVoiceScript(recipesDir);
  const lines = Object.values(script).find(({ file }) => basename(file) === basename(path))?.lines;
  if (lines) {
    proposeCuts(
      sound,
      lines.map(({ words }) => words),
    ).forEach(([from, to], i) => {
      const pace = ((lines[i]?.words.length ?? 0) * 1000) / (to - from);
      out.push(`  cut: [${from}, ${to}] # ${lines[i]?.of}, ${pace.toFixed(1)} characters/s`);
    });
  }
  return out.join('\n');
}
