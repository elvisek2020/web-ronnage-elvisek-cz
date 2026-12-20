/**
 * Content pipeline: YAML in content/ -> validated, cross-checked content.bundle.json.
 *
 * Layout: content/<collection>/<name>.yaml (one entity per file, id `<prefix>.<name>`),
 * content/balance.yaml, content/i18n/<locale>.yaml. See CONTENT_COLLECTIONS.
 */
import { mkdir, readdir, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import {
  BalanceSchema,
  CONTENT_COLLECTIONS,
  CONTENT_FORMAT_VERSION,
  CONTENT_ID_PREFIXES,
  ContentBundleSchema,
  I18nKey,
  LOCALES,
  type Balance,
  type ContentBundle,
  type ContentCollectionKey,
  type I18nCatalog,
  type Locale,
} from '@ronnage/content-schema';
import type { z } from 'zod';
import { checkIcuMessage, flattenCatalog, isPlainObject, REQUIRED_I18N_KEYS } from './i18n';
import { formatPath, type ContentIssue } from './issues';
import { loadYamlFile, type YamlFile } from './yaml-file';

export { formatIssues, type ContentIssue } from './issues';
export { checkIcuMessage, flattenCatalog, REQUIRED_I18N_KEYS } from './i18n';

export type ContentResult =
  { ok: true; bundle: ContentBundle; issues: [] } | { ok: false; issues: ContentIssue[] };

export interface BuildOptions {
  contentDir: string;
  /** Output file; parent directories are created. */
  outFile: string;
}

type CollectionValue<K extends ContentCollectionKey> = z.output<(typeof CONTENT_COLLECTIONS)[K]>;

interface Loaded<T> {
  value: T;
  source: YamlFile;
}

type LoadedCollections = {
  [K in ContentCollectionKey]: Map<string, Loaded<CollectionValue<K>>>;
};

interface LoadedCatalog {
  catalog: I18nCatalog;
  file: string;
}

const COLLECTION_KEYS = Object.keys(CONTENT_COLLECTIONS) as ContentCollectionKey[];
const YAML_EXTENSIONS = new Set(['.yaml', '.yml']);

/** Load + schema-validate + cross-reference check (drop->item, mob->drop_table, skill->class, shop->item, zone->mob/shop, class->zone/item, *_key->i18n). */
export async function checkContent(contentDir: string): Promise<ContentResult> {
  const issues: ContentIssue[] = [];
  const collections = {} as Record<ContentCollectionKey, Map<string, Loaded<unknown>>>;
  // Ids of files that failed to load: references to them are not reported again.
  const invalidIds = new Set<string>();

  for (const key of COLLECTION_KEYS) {
    collections[key] = await loadCollection(contentDir, key, issues, invalidIds);
  }
  const balance = await loadSingle(contentDir, 'balance.yaml', BalanceSchema, issues);
  const catalogs = new Map<Locale, LoadedCatalog>();
  for (const locale of LOCALES) {
    const catalog = await loadCatalog(contentDir, locale, issues);
    if (catalog) catalogs.set(locale, catalog);
  }

  const loaded = collections as LoadedCollections;
  checkReferences(loaded, invalidIds, issues);
  if (balance) checkBalanceBounds(loaded, balance.value, issues);
  checkI18nReferences(loaded, balance, catalogs, issues);

  if (issues.length > 0 || !balance || catalogs.size !== LOCALES.length) {
    return { ok: false, issues: sortIssues(issues) };
  }

  const i18n = Object.fromEntries(
    [...catalogs].map(([locale, { catalog }]) => [locale, catalog]),
  ) as Record<Locale, I18nCatalog>;
  const bundle = {
    format_version: CONTENT_FORMAT_VERSION,
    ...Object.fromEntries(
      COLLECTION_KEYS.map((key) => [
        key,
        Object.fromEntries([...collections[key]].map(([id, entry]) => [id, entry.value])),
      ]),
    ),
    balance: balance.value,
    i18n,
  };
  const parsed = ContentBundleSchema.safeParse(bundle);
  if (!parsed.success) {
    // Every part was validated already; this guards the assembly itself.
    return {
      ok: false,
      issues: parsed.error.issues.map((issue) => ({
        file: 'content.bundle.json',
        path: formatPath(issue.path),
        message: issue.message,
      })),
    };
  }
  return { ok: true, bundle: parsed.data, issues: [] };
}

/** checkContent, then write the bundle as deterministic (sorted keys) JSON if ok. */
export async function buildContent(options: BuildOptions): Promise<ContentResult> {
  const result = await checkContent(options.contentDir);
  if (!result.ok) return result;
  await mkdir(dirname(options.outFile), { recursive: true });
  // Write + rename so a running server never reads a half-written bundle.
  const tmpFile = `${options.outFile}.tmp`;
  await writeFile(tmpFile, `${JSON.stringify(sortKeys(result.bundle), null, 2)}\n`, 'utf8');
  await rename(tmpFile, options.outFile);
  return result;
}

// --- loading ------------------------------------------------------------------

async function listYamlFiles(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && YAML_EXTENSIONS.has(extname(entry.name)))
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

async function loadCollection(
  contentDir: string,
  key: ContentCollectionKey,
  issues: ContentIssue[],
  invalidIds: Set<string>,
): Promise<Map<string, Loaded<unknown>>> {
  const entities = new Map<string, Loaded<unknown>>();
  const schema: z.ZodType = CONTENT_COLLECTIONS[key];
  for (const name of await listYamlFiles(join(contentDir, key))) {
    const file = `${key}/${name}`;
    const expectedId = `${CONTENT_ID_PREFIXES[key]}.${basename(name, extname(name))}`;
    const loaded = await loadYamlFile(join(contentDir, key, name), file);
    if (!loaded.ok) {
      issues.push(...loaded.issues);
      invalidIds.add(expectedId);
      continue;
    }
    const parsed = schema.safeParse(loaded.yaml.data);
    if (!parsed.success) {
      issues.push(...zodIssues(loaded.yaml, parsed.error.issues));
      invalidIds.add(expectedId);
      continue;
    }
    const value = parsed.data as { id: string };
    if (value.id !== expectedId) {
      issues.push(
        issueAt(loaded.yaml, ['id'], `id "${value.id}" must be "${expectedId}" (file name)`),
      );
      invalidIds.add(expectedId);
      continue;
    }
    if (entities.has(value.id)) {
      issues.push(issueAt(loaded.yaml, ['id'], `duplicate id "${value.id}"`));
      continue;
    }
    entities.set(value.id, { value, source: loaded.yaml });
  }
  return entities;
}

async function loadSingle<T extends z.ZodType>(
  contentDir: string,
  file: string,
  schema: T,
  issues: ContentIssue[],
): Promise<Loaded<z.output<T>> | undefined> {
  const loaded = await loadRequiredYaml(contentDir, file, issues);
  if (!loaded) return undefined;
  const parsed = schema.safeParse(loaded.data);
  if (!parsed.success) {
    issues.push(...zodIssues(loaded, parsed.error.issues));
    return undefined;
  }
  return { value: parsed.data, source: loaded };
}

async function loadRequiredYaml(
  contentDir: string,
  file: string,
  issues: ContentIssue[],
): Promise<YamlFile | undefined> {
  try {
    const loaded = await loadYamlFile(join(contentDir, file), file);
    if (loaded.ok) return loaded.yaml;
    issues.push(...loaded.issues);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    issues.push({ file, message: 'required file is missing' });
  }
  return undefined;
}

async function loadCatalog(
  contentDir: string,
  locale: Locale,
  issues: ContentIssue[],
): Promise<LoadedCatalog | undefined> {
  const file = `i18n/${locale}.yaml`;
  const yaml = await loadRequiredYaml(contentDir, file, issues);
  if (!yaml) return undefined;
  if (!isPlainObject(yaml.data)) {
    issues.push({ file, message: 'must be a map of i18n keys to messages' });
    return undefined;
  }

  const catalog: I18nCatalog = {};
  for (const { key, value, yamlPath } of flattenCatalog(yaml.data)) {
    const at = (message: string) => issues.push({ ...issueAt(yaml, yamlPath, message), path: key });
    if (!I18nKey.safeParse(key).success) {
      at('key must be dotted snake_case (e.g. "mob.forest_wolf.name")');
    } else if (typeof value !== 'string' || value.trim() === '') {
      at('message must be a non-empty string');
    } else if (Object.hasOwn(catalog, key)) {
      at('duplicate key (defined both nested and dotted)');
    } else {
      const icuError = checkIcuMessage(value);
      if (icuError) at(`invalid ICU message: ${icuError}`);
      catalog[key] = value;
    }
  }
  for (const key of REQUIRED_I18N_KEYS) {
    if (!Object.hasOwn(catalog, key)) {
      issues.push({ file, message: `missing required key "${key}" (used by code)` });
    }
  }
  // Returned even when invalid so content references can still be checked against it.
  return { catalog, file };
}

// --- cross-checks -------------------------------------------------------------

function checkReferences(
  content: LoadedCollections,
  invalidIds: ReadonlySet<string>,
  issues: ContentIssue[],
): void {
  const requireRef = (
    source: YamlFile,
    path: PropertyKey[],
    target: ContentCollectionKey,
    id: string | undefined,
  ) => {
    if (id !== undefined && !content[target].has(id) && !invalidIds.has(id)) {
      issues.push(issueAt(source, path, `unknown ${target} reference "${id}"`));
    }
  };

  for (const { value, source } of content.mobs.values()) {
    requireRef(source, ['drop_table'], 'drop_tables', value.drop_table);
  }
  for (const { value, source } of content.drop_tables.values()) {
    value.groups.forEach((group, g) =>
      group.items.forEach((entry, i) =>
        requireRef(source, ['groups', g, 'items', i, 'item'], 'items', entry.item),
      ),
    );
  }
  for (const { value, source } of content.skills.values()) {
    value.classes.forEach((id, i) => requireRef(source, ['classes', i], 'classes', id));
  }
  for (const { value, source } of content.shops.values()) {
    value.items.forEach((entry, i) =>
      requireRef(source, ['items', i, 'item'], 'items', entry.item),
    );
  }
  for (const { value, source } of content.zones.values()) {
    value.spawns.forEach((spawn, i) => requireRef(source, ['spawns', i, 'mob'], 'mobs', spawn.mob));
    value.npcs.forEach((npc, i) => requireRef(source, ['npcs', i, 'shop'], 'shops', npc.shop));
  }
  for (const { value, source } of content.classes.values()) {
    requireRef(source, ['starting_zone'], 'zones', value.starting_zone);
    value.starting_items.forEach((id, i) => requireRef(source, ['starting_items', i], 'items', id));
  }
}

function checkBalanceBounds(
  content: LoadedCollections,
  balance: Balance,
  issues: ContentIssue[],
): void {
  const maxLevel = balance.xp_curve.max_level;
  const tooHigh = (level: number) => `${level} exceeds balance xp_curve.max_level (${maxLevel})`;
  for (const { value, source } of content.mobs.values()) {
    if (value.level > maxLevel) issues.push(issueAt(source, ['level'], tooHigh(value.level)));
  }
  for (const { value, source } of content.skills.values()) {
    value.levels.forEach((entry, i) => {
      if (entry.req_char_level > maxLevel) {
        issues.push(
          issueAt(source, ['levels', i, 'req_char_level'], tooHigh(entry.req_char_level)),
        );
      }
    });
  }
}

/** Every `*_key` string field anywhere in content must exist in every locale's catalog. */
function checkI18nReferences(
  content: LoadedCollections,
  balance: Loaded<Balance> | undefined,
  catalogs: ReadonlyMap<Locale, LoadedCatalog>,
  issues: ContentIssue[],
): void {
  const sources: Loaded<unknown>[] = COLLECTION_KEYS.flatMap((key) => [...content[key].values()]);
  if (balance) sources.push(balance);
  for (const { value, source } of sources) {
    for (const { path, key } of collectI18nKeys(value)) {
      for (const { catalog, file } of catalogs.values()) {
        if (!Object.hasOwn(catalog, key)) {
          issues.push(issueAt(source, path, `i18n key "${key}" is missing in ${file}`));
        }
      }
    }
  }
}

function collectI18nKeys(
  value: unknown,
  path: PropertyKey[] = [],
): { path: PropertyKey[]; key: string }[] {
  if (Array.isArray(value)) return value.flatMap((item, i) => collectI18nKeys(item, [...path, i]));
  if (!isPlainObject(value)) return [];
  return Object.entries(value).flatMap(([field, child]) =>
    field.endsWith('_key') && typeof child === 'string'
      ? [{ path: [...path, field], key: child }]
      : collectI18nKeys(child, [...path, field]),
  );
}

// --- helpers ------------------------------------------------------------------

function issueAt(source: YamlFile, path: readonly PropertyKey[], message: string): ContentIssue {
  return { file: source.file, line: source.lineOf(path), path: formatPath(path), message };
}

function zodIssues(source: YamlFile, zodIssueList: readonly z.core.$ZodIssue[]): ContentIssue[] {
  return zodIssueList.map((issue) => {
    // Point unknown keys at the offending key rather than at the enclosing object.
    const linePath =
      issue.code === 'unrecognized_keys' && issue.keys[0]
        ? [...issue.path, issue.keys[0]]
        : issue.path;
    return {
      file: source.file,
      line: source.lineOf(linePath),
      path: formatPath(linePath),
      message: issue.message,
    };
  });
}

function sortIssues(issues: ContentIssue[]): ContentIssue[] {
  const byFile = (a: ContentIssue, b: ContentIssue) =>
    a.file < b.file ? -1 : a.file > b.file ? 1 : 0;
  return issues.sort((a, b) => byFile(a, b) || (a.line ?? 0) - (b.line ?? 0));
}

/** Recursively sort object keys so the JSON output is byte-for-byte deterministic. */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortKeys(value[key])]),
  );
}
