/**
 * Content pipeline: YAML in content/ -> validated, cross-checked content.bundle.json.
 *
 * Layout: content/<collection>/<name>.yaml (one entity per file, id `<prefix>.<name>`),
 * content/balance.yaml, content/i18n/<locale>.yaml. See CONTENT_COLLECTIONS. Tiled maps
 * content/maps/<name>.tmj are imported as `map.<name>` (docs/milestones/M2.md §4, docs/maps.md).
 * Optional content/audio.yaml (client audio manifest, docs/milestones/M4.4.md §5) becomes
 * `bundle.audio`.
 */
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import {
  AudioManifestSchema,
  BalanceSchema,
  CONTENT_COLLECTIONS,
  CONTENT_FORMAT_VERSION,
  CONTENT_ID_PREFIXES,
  ContentBundleSchema,
  I18nKey,
  LOCALES,
  MAP_CELL_SIZE_M,
  pathSearchAreaCells,
  type Balance,
  type ContentBundle,
  type ContentCollectionKey,
  type I18nCatalog,
  type Locale,
  type ZoneMap,
} from '@ronnage/content-schema';
import { PROTOCOL_LIMITS, STATE_POSITION_MAX_M } from '@ronnage/protocol';
import type { z } from 'zod';
import {
  checkIcuMessage,
  findGenderedWording,
  flattenCatalog,
  GENDER_CHECK_EXEMPT_KEYS,
  isPlainObject,
  REQUIRED_I18N_KEYS,
} from './i18n';
import { formatPath, type ContentIssue } from './issues';
import { checkZoneAgainstMap, importTiledMap, type MapLabelRef } from './maps';
import { loadYamlFile, type YamlFile } from './yaml-file';

export { formatIssues, type ContentIssue } from './issues';
export {
  checkIcuMessage,
  findGenderedWording,
  flattenCatalog,
  GENDER_CHECK_EXEMPT_KEYS,
  REQUIRED_I18N_KEYS,
} from './i18n';
export * from './maps';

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
/** Folder of the Tiled maps (`content/maps/<name>.tmj` -> id `map.<name>`). */
const MAPS_DIR = 'maps';
const MAP_EXTENSION = '.tmj';
const MAP_NAME = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;
/** Optional client audio manifest (M4.4); the bundle has no `audio` part without it. */
const AUDIO_FILE = 'audio.yaml';

/** Load + schema-validate + cross-reference check (drop->item, mob->drop_table, skill->class, shop->item, zone->mob/shop/map, class->zone/item, *_key->i18n) + map import. */
export async function checkContent(contentDir: string): Promise<ContentResult> {
  const issues: ContentIssue[] = [];
  const collections = {} as Record<ContentCollectionKey, Map<string, Loaded<unknown>>>;
  // Ids of files that failed to load: references to them are not reported again.
  const invalidIds = new Set<string>();

  for (const key of COLLECTION_KEYS) {
    collections[key] = await loadCollection(contentDir, key, issues, invalidIds);
  }
  const invalidMapIds = new Set<string>();
  const mapLabels: MapLabels[] = [];
  const maps = await loadMaps(contentDir, issues, invalidMapIds, mapLabels);
  const balance = await loadSingle(contentDir, 'balance.yaml', BalanceSchema, issues);
  const audio = await loadOptionalSingle(contentDir, AUDIO_FILE, AudioManifestSchema, issues);
  const catalogs = new Map<Locale, LoadedCatalog>();
  for (const locale of LOCALES) {
    const catalog = await loadCatalog(contentDir, locale, issues);
    if (catalog) catalogs.set(locale, catalog);
  }

  const loaded = collections as LoadedCollections;
  checkReferences(loaded, invalidIds, issues);
  checkZoneMaps(loaded, maps, invalidMapIds, issues);
  if (balance) checkBalanceBounds(loaded, balance.value, issues);
  if (balance) checkProtocolLimits(loaded, balance, issues);
  if (balance) checkXpTable(balance, issues);
  checkI18nReferences(loaded, balance, catalogs, issues);
  checkMapLabels(mapLabels, catalogs, issues);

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
    maps: Object.fromEntries(maps),
    balance: balance.value,
    ...(audio ? { audio: audio.value } : {}),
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

/** The `label_key`s of one imported map file (M4.2 signposts). */
interface MapLabels {
  file: string;
  labels: MapLabelRef[];
}

/**
 * Imports every content/maps/*.tmj (sorted by file name) into a map id -> ZoneMap table; the
 * props' i18n keys go to `mapLabels` for the catalog check.
 */
async function loadMaps(
  contentDir: string,
  issues: ContentIssue[],
  invalidMapIds: Set<string>,
  mapLabels: MapLabels[],
): Promise<Map<string, ZoneMap>> {
  const maps = new Map<string, ZoneMap>();
  let names: string[];
  try {
    const entries = await readdir(join(contentDir, MAPS_DIR), { withFileTypes: true });
    names = entries
      .filter((entry) => entry.isFile() && extname(entry.name) === MAP_EXTENSION)
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return maps;
    throw error;
  }
  for (const name of names) {
    const file = `${MAPS_DIR}/${name}`;
    const stem = basename(name, MAP_EXTENSION);
    const mapId = `map.${stem}`;
    if (!MAP_NAME.test(stem)) {
      issues.push({ file, message: `map file name "${stem}" must be snake_case (id ${mapId})` });
      continue;
    }
    const source = await readFile(join(contentDir, MAPS_DIR, name), 'utf8');
    let data: unknown;
    try {
      data = JSON.parse(source);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const line = jsonErrorLine(source, message);
      issues.push({
        file,
        ...(line === undefined ? {} : { line }),
        message: `JSON syntax error: ${message}`,
      });
      invalidMapIds.add(mapId);
      continue;
    }
    const result = importTiledMap(data, file, mapId);
    if (!result.ok) {
      issues.push(...result.issues);
      invalidMapIds.add(mapId);
      continue;
    }
    maps.set(mapId, result.map);
    mapLabels.push({ file, labels: result.labels });
  }
  return maps;
}

/** Line of a JSON.parse error (V8 reports "line L column C" or "position N"). */
function jsonErrorLine(source: string, message: string): number | undefined {
  const line = /line (\d+)/.exec(message);
  if (line) return Number(line[1]);
  const position = /position (\d+)/.exec(message);
  if (!position) return undefined;
  return source.slice(0, Number(position[1])).split('\n').length;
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

/** Like loadSingle, but a missing file is not an issue (undefined). */
async function loadOptionalSingle<T extends z.ZodType>(
  contentDir: string,
  file: string,
  schema: T,
  issues: ContentIssue[],
): Promise<Loaded<z.output<T>> | undefined> {
  let loaded;
  try {
    loaded = await loadYamlFile(join(contentDir, file), file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  if (!loaded.ok) {
    issues.push(...loaded.issues);
    return undefined;
  }
  const parsed = schema.safeParse(loaded.yaml.data);
  if (!parsed.success) {
    issues.push(...zodIssues(loaded.yaml, parsed.error.issues));
    return undefined;
  }
  return { value: parsed.data, source: loaded.yaml };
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
      // M4.2: the player is addressed gender-neutrally (docs/milestones/M4.2.md §8.2).
      const gendered = GENDER_CHECK_EXEMPT_KEYS.has(key) ? undefined : findGenderedWording(value);
      if (gendered !== undefined) {
        at(
          `gendered wording "${gendered}" (address the player neutrally, docs/milestones/M4.2.md §8.2)`,
        );
      }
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

/** zone.map -> content/maps, and the zone's spawn point / NPCs / mob areas against the map. */
function checkZoneMaps(
  content: LoadedCollections,
  maps: ReadonlyMap<string, ZoneMap>,
  invalidMapIds: ReadonlySet<string>,
  issues: ContentIssue[],
): void {
  for (const { value, source } of content.zones.values()) {
    if (value.map === undefined) {
      // M3: `area` spawns need a map; zones without one use the circle form.
      value.spawns.forEach((spawn, i) => {
        if ('area' in spawn) {
          issues.push(issueAt(source, ['spawns', i, 'area'], 'area spawns need a zone map'));
        }
      });
      continue;
    }
    const map = maps.get(value.map);
    if (!map) {
      if (!invalidMapIds.has(value.map)) {
        issues.push(issueAt(source, ['map'], `unknown maps reference "${value.map}"`));
      }
      continue;
    }
    for (const problem of checkZoneAgainstMap(value, map)) {
      issues.push(issueAt(source, problem.path, problem.message));
    }
  }
}

/** Content numbers that the wire protocol (or the path search) must be able to carry. */
function checkProtocolLimits(
  content: LoadedCollections,
  balance: Loaded<Balance>,
  issues: ContentIssue[],
): void {
  for (const { value, source } of content.zones.values()) {
    for (const axis of ['width', 'depth'] as const) {
      if (value.size[axis] > STATE_POSITION_MAX_M) {
        issues.push(
          issueAt(
            source,
            ['size', axis],
            `${value.size[axis]} m exceeds the protocol position range (STATE_POSITION_MAX_M = ${STATE_POSITION_MAX_M})`,
          ),
        );
      }
    }
  }
  const movement = balance.value.movement;
  // M4.2 (ADR 0012): a player's move_to searches up to max_detour_path_length_m.
  if (movement.max_detour_path_length_m < movement.max_path_length_m) {
    issues.push(
      issueAt(
        balance.source,
        ['movement', 'max_detour_path_length_m'],
        `${movement.max_detour_path_length_m} must be >= max_path_length_m (${movement.max_path_length_m})`,
      ),
    );
  }
  const searchLength = Math.max(movement.max_path_length_m, movement.max_detour_path_length_m);
  const searchArea = pathSearchAreaCells(searchLength, MAP_CELL_SIZE_M);
  if (movement.max_search_nodes < searchArea) {
    issues.push(
      issueAt(
        balance.source,
        ['movement', 'max_search_nodes'],
        `${movement.max_search_nodes} is below the area a ${searchLength} m path search can cover (${searchArea} cells); long reachable paths would be refused`,
      ),
    );
  }
  const maxWaypoints = movement.max_waypoints;
  if (maxWaypoints > PROTOCOL_LIMITS.maxPathPoints) {
    issues.push(
      issueAt(
        balance.source,
        ['movement', 'max_waypoints'],
        `${maxWaypoints} exceeds the protocol path limit (PROTOCOL_LIMITS.maxPathPoints = ${PROTOCOL_LIMITS.maxPathPoints})`,
      ),
    );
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

/**
 * M4: `progression.xp_to_next` has exactly `xp_curve.max_level - 1` entries (levels 1..max-1)
 * and strictly increases.
 */
function checkXpTable(balance: Loaded<Balance>, issues: ContentIssue[]): void {
  const table = balance.value.progression.xp_to_next;
  const expected = balance.value.xp_curve.max_level - 1;
  if (table.length !== expected) {
    issues.push(
      issueAt(
        balance.source,
        ['progression', 'xp_to_next'],
        `must have ${expected} entries (xp_curve.max_level - 1), got ${table.length}`,
      ),
    );
  }
  for (let i = 1; i < table.length; i++) {
    if ((table[i] ?? 0) <= (table[i - 1] ?? 0)) {
      issues.push(
        issueAt(
          balance.source,
          ['progression', 'xp_to_next', i],
          'must be greater than the previous entry',
        ),
      );
    }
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

/** M4.2: every map `label_key` (signpost boards) must exist in every locale's catalog. */
function checkMapLabels(
  mapLabels: readonly MapLabels[],
  catalogs: ReadonlyMap<Locale, LoadedCatalog>,
  issues: ContentIssue[],
): void {
  for (const { file, labels } of mapLabels) {
    for (const { path, key } of labels) {
      for (const { catalog, file: catalogFile } of catalogs.values()) {
        if (!Object.hasOwn(catalog, key)) {
          issues.push({ file, path, message: `i18n key "${key}" is missing in ${catalogFile}` });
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
