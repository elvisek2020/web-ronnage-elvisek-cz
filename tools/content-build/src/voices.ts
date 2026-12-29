/**
 * M6.5 (ADR 0086, docs/milestones/M6.5.md §3.4): what is spoken is on the screen. A line is one unbroken piece of the text
 * of its key, so a text changed later shows its outdated recording by itself. A line whose clip is missing is no fault (the
 * person is silent), a clip without a line is.
 */
import {
  VOICE_GREETINGS,
  voiceAssetId,
  voiceCallOf,
  voiceLineOf,
  voicePassingOf,
  type AssetManifest,
  type ContentBundle,
  type Dialogue,
  type Mob,
  type Npc,
  type VoicesContent,
} from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';
import { mobCallKeys, tenantCallKeys } from './mob-people';
import { icuArgumentNames } from './tutorial';

const VOICE_ASSET = /^asset\.voice_/;

export interface VoicesInput {
  voices: Loaded<VoicesContent>;
  dialogues: ReadonlyMap<string, Loaded<Dialogue>>;
  /** R2.2: whose shouts may be spoken. */
  mobs: ReadonlyMap<string, Loaded<Mob>>;
  /** Who may say something to somebody who walks past. */
  npcs: ReadonlyMap<string, Loaded<Npc>>;
  assets: Loaded<AssetManifest> | undefined;
  catalogs: ReadonlyArray<{ catalog: Readonly<Record<string, string>>; file: string }>;
}

/** The last mark is left to the voice: a piece may end inside a sentence. */
const withoutEnd = (words: string): string => words.replace(/[\s.!?…,–-]+$/u, '');

export function checkVoices({
  voices,
  dialogues,
  mobs,
  npcs,
  assets,
  catalogs,
}: VoicesInput): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const greetings = new Set<string>();
  for (const { value } of dialogues.values()) {
    for (const { node } of value.start) {
      const key = value.nodes[node]?.text_key;
      if (key !== undefined) greetings.add(key);
    }
  }
  const shouts = new Set(
    [...mobs.values()].flatMap(({ value: { appearance } }) => [
      ...mobCallKeys(appearance.person),
      ...tenantCallKeys(appearance.calls),
    ]),
  );
  const clips = new Set<string>();
  for (const [key, words] of Object.entries(voices.value.lines)) {
    const at = (message: string) => issues.push(issueAt(voices.source, ['lines', key], message));
    const clip = voiceAssetId(key);
    if (clip) clips.add(clip);
    const remark = voicePassingOf(key);
    if (remark) {
      if (!npcs.has(`npc.${remark.name}`)) {
        at(`there is no npc.${remark.name} to say it`);
        continue;
      }
      if (!voices.value.passing) at('nobody says it: the rules `passing` are missing');
    } else if (voiceCallOf(key) ? !shouts.has(key) : !voiceLineOf(key) || !greetings.has(key)) {
      at(
        voiceCallOf(key)
          ? 'no creature shouts it (appearance.person.calls, appearance.calls)'
          : `only the greeting of a dialogue is spoken (npc_text.<name>.${VOICE_GREETINGS.join('|')})`,
      );
      continue;
    }
    for (const { catalog, file } of catalogs) {
      const text = catalog[key];
      if (text === undefined) at(`i18n key "${key}" is missing in ${file}`);
      else if ((icuArgumentNames(text)?.size ?? 0) > 0)
        at('a text with arguments cannot be spoken');
      else if (!text.includes(withoutEnd(words)))
        at(
          'the recorded words are no longer one piece of the text: record again or remove the line',
        );
    }
  }
  if (assets) {
    for (const id of Object.keys(assets.value.files)) {
      if (VOICE_ASSET.test(id) && !clips.has(id))
        issues.push(issueAt(assets.source, ['files', id], `${id} has no line in voices.yaml`));
    }
  }
  return issues;
}

/**
 * People whose greetings may be spoken but were not recorded yet, and how many such greetings there are. Only a warning of
 * the CLI. Nobody while no voices are shipped at all.
 */
export function unrecordedGreetings({
  voices,
  npcs,
  dialogues,
}: Pick<ContentBundle, 'voices' | 'npcs' | 'dialogues'>): { people: string[]; greetings: number } {
  const people: string[] = [];
  let greetings = 0;
  for (const [id, { dialogue }] of voices ? Object.entries(npcs) : []) {
    const { start = [], nodes = {} } = dialogues[dialogue] ?? {};
    const keys = new Set(start.map(({ node }) => nodes[node]?.text_key ?? ''));
    const missing = [...keys].filter((key) => voiceLineOf(key) && !(key in voices!.lines));
    if (missing.length === 0) continue;
    people.push(id.replace(/^npc\./, ''));
    greetings += missing.length;
  }
  return { people: people.sort(), greetings };
}

/** Text keys of the lines nobody can hear, because their clip is missing. Only a warning of the CLI: the person is silent. */
export function silentVoiceLines({
  voices,
  assets,
}: Pick<ContentBundle, 'voices'> & {
  assets: { files: Readonly<Record<string, { planned?: true | undefined }>> };
}): string[] {
  return Object.keys(voices?.lines ?? {}).filter((key) => {
    const clip = assets.files[voiceAssetId(key) ?? ''];
    return !clip || clip.planned === true;
  });
}
