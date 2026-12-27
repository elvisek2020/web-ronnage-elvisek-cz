/**
 * M6.5 checks of the visible equipment (docs/modules/client-armour.md): `look` and `visual` of the items,
 * content/visuals/wardrobe.yaml and what a new character downloads before its first picture. References only, no I/O on the
 * shipped files: what is inside of a set says the manifest (`pieces`, `pnpm assets:check` compares it with the file).
 */
import {
  type AssetFile,
  type AssetKind,
  type AssetManifest,
  type CharacterClass,
  type CharacterVisuals,
  type Item,
  PLAIN_LOOK,
  WEAR_SLOTS,
  type Wardrobe,
  type WardrobeClass,
} from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

export interface WardrobeCheckInput {
  readonly wardrobe: Loaded<Wardrobe>;
  readonly items: ReadonlyMap<string, Loaded<Item>>;
  readonly classes: ReadonlyMap<string, Loaded<CharacterClass>>;
  /** Body options of the appearance, undefined when it failed to load. */
  readonly bodies: ReadonlySet<string> | undefined;
  /** Undefined when content/assets.yaml failed to load (skips what needs the files). */
  readonly assets: Loaded<AssetManifest> | undefined;
  readonly gear: CharacterVisuals['gear'] | undefined;
}

type WardrobeFamily = WardrobeClass['families'][string];

function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

const wearsArmour = ({ slot }: Item): boolean => WEAR_SLOTS.some((name) => name === slot);
const isHeld = ({ slot }: Item): boolean => slot === 'right_hand' || slot === 'left_hand';

/** The family an item is drawn as on a character of `classId`, with the texture; the rule of the client (`piecesOf`). */
export function drawnBy(
  wardrobe: Wardrobe,
  { id, look }: Item,
  classId: string,
): { family: WardrobeFamily; atlas: string } | undefined {
  if (look === undefined) return undefined;
  for (const from of [
    wardrobe.drawn_by[id] ?? classId,
    classId,
    ...Object.keys(wardrobe.classes),
  ]) {
    const cls = own(wardrobe.classes, from);
    const family = own(cls?.families, look);
    if (cls && family) return { family, atlas: cls.atlas };
  }
  return undefined;
}

/**
 * Rules (for whatever a class of the wardrobe can use; a new class without one stays plain YAML): every armour item of the five slots has a look, and every class that may wear it gets a file with that slot for every
 * body; every item of the two hand slots has a model or a colour of its own; every class has the simple clothes with all five slots;
 * the files are models and textures of the manifest; a family with a head piece has a colour for it on `low`, every family
 * but the simple clothes a cloth and a trim; `drawn_by` names items and classes that have the family; the first
 * entry with the start clothes and weapons of the dearest class fits the budget.
 */
export function checkWardrobe(input: WardrobeCheckInput): ContentIssue[] {
  const { wardrobe, items, classes, assets } = input;
  const { value, source } = wardrobe;
  const issues: ContentIssue[] = [];
  const at = (path: readonly PropertyKey[], message: string) =>
    issues.push(issueAt(source, path, message));
  const files: Readonly<Record<string, AssetFile | undefined>> = assets?.value.files ?? {};
  const needs = (path: readonly PropertyKey[], id: string, kind: AssetKind) => {
    if (assets && files[id]?.kind !== kind) at(path, `${id} is no ${kind} of assets.yaml`);
  };
  /** Bodies a file has no such slot for. */
  const missing = (asset: string, slot: (typeof WEAR_SLOTS)[number]): string[] => {
    if (!files[asset] || !input.bodies) return [];
    const has: readonly string[] = files[asset].pieces?.[slot] ?? [];
    return [...input.bodies].filter((body) => !has.includes(body));
  };

  for (const [classId, { atlas, families }] of Object.entries(value.classes)) {
    const path = ['classes', classId];
    if (!classes.has(classId)) at(path, `unknown class "${classId}"`);
    needs([...path, 'atlas'], atlas, 'texture');
    const plain = own(families, PLAIN_LOOK);
    if (!plain) at([...path, 'families'], `the simple clothes "${PLAIN_LOOK}" are missing`);
    for (const slot of plain ? WEAR_SLOTS : []) {
      for (const body of missing(plain?.asset ?? '', slot)) {
        at([...path, 'families', PLAIN_LOOK], `nothing for ${slot} of the body ${body}`);
      }
    }
    for (const [look, { asset, low }] of Object.entries(families)) {
      const here = [...path, 'families', look];
      needs([...here, 'asset'], asset, 'model');
      const plainLook = look === PLAIN_LOOK;
      if ((low.cloth === undefined) !== plainLook || (low.trim === undefined) !== plainLook) {
        at(
          [...here, 'low'],
          `cloth and trim: every family but "${PLAIN_LOOK}", and that one never`,
        );
      }
      if (files[asset]?.pieces?.head && low.head === undefined) {
        at([...here, 'low'], 'the family has something for the head, so it needs the colour head');
      }
    }
  }
  for (const [itemId, classId] of Object.entries(value.drawn_by)) {
    const item = items.get(itemId)?.value;
    if (!item) at(['drawn_by', itemId], `unknown item "${itemId}"`);
    else if (!own(own(value.classes, classId)?.families, item.look ?? '')) {
      at(['drawn_by', itemId], `${classId} has no family "${item.look ?? ''}"`);
    }
  }

  const wearers = [...classes.keys()].filter((id) => Object.hasOwn(value.classes, id));
  const models = new Map<string, string>();
  for (const [itemId, { value: item, source: file }] of [...items].sort()) {
    // A class without a wardrobe wears the outfit of its class; what only it can use needs nothing here.
    if (item.classes && !item.classes.some((id) => wearers.includes(id))) continue;
    if (isHeld(item)) {
      // P2: the same model in another colour is another thing.
      const model = item.visual === undefined ? '' : `${item.visual} ${item.dye ?? ''}`.trim();
      const other = models.get(model);
      if (item.visual === undefined) {
        issues.push(issueAt(file, ['visual'], 'a thing held in the hand needs a model'));
      } else if (other !== undefined) {
        issues.push(issueAt(file, ['visual'], `${item.visual} is already the model of ${other}`));
      } else models.set(model, itemId);
    }
    if (!wearsArmour(item)) continue;
    if (item.look === undefined) {
      issues.push(issueAt(file, ['look'], 'armour needs the family it is drawn as'));
      continue;
    }
    for (const classId of wearers) {
      if (item.classes && !item.classes.some((id) => id === classId)) continue;
      const drawn = drawnBy(value, item, classId);
      const slot = WEAR_SLOTS.find((name) => name === item.slot);
      if (!drawn) {
        issues.push(issueAt(file, ['look'], `no class has the family "${item.look}"`));
        break;
      }
      const bodies = slot ? missing(drawn.family.asset, slot) : [];
      if (bodies.length > 0) {
        issues.push(
          issueAt(
            file,
            ['look'],
            `${drawn.family.asset} (${classId}) has nothing for ${slot} of the body ${bodies.join(', ')}`,
          ),
        );
      }
    }
  }

  if (assets) {
    const { value: manifest, source: file } = assets;
    const groups = firstEntryBytes(manifest);
    const [classId, bytes] = [...classes]
      .map(([id, cls]) => [id, startBytes(input, id, cls.value)] as const)
      .reduce((a, b) => (b[1] > a[1] ? b : a), ['no class', 0] as const);
    if (groups + bytes > manifest.budget.first_entry_bytes) {
      issues.push(
        issueAt(
          file,
          ['budget', 'first_entry_bytes'],
          `lobby + world groups ${groups} B with the start clothes and weapons of ${classId} ${bytes} B, budget ${manifest.budget.first_entry_bytes} B`,
        ),
      );
    }
  }
  return issues;
}

function firstEntryBytes(manifest: AssetManifest): number {
  return Object.values(manifest.files)
    .filter(({ group }) => group === 'lobby' || group === 'world')
    .reduce((sum, { bytes }) => sum + bytes, 0);
}

/**
 * Bytes a new character of a class adds to the first entry: its simple clothes, what the starter kit puts on, both with
 * their textures, and the largest haircut cut for a hood or a cap. Files of the two groups are counted there.
 */
export function startBytes(
  { wardrobe, items, assets, gear }: WardrobeCheckInput,
  classId: string,
  { starting_items: kit }: CharacterClass,
): number {
  const files: Readonly<Record<string, AssetFile | undefined>> = assets?.value.files ?? {};
  const wanted = new Set<string>();
  const cls = own(wardrobe.value.classes, classId);
  const plain = own(cls?.families, PLAIN_LOOK);
  if (cls && plain) wanted.add(cls.atlas).add(plain.asset);
  for (const id of kit) {
    const item = items.get(id)?.value;
    const drawn = item && drawnBy(wardrobe.value, item, classId);
    if (drawn) wanted.add(drawn.family.asset).add(drawn.atlas);
    if (item?.visual === undefined) continue;
    wanted.add(item.visual);
    const texture = own(gear, item.visual)?.texture;
    if (texture !== undefined) wanted.add(texture);
  }
  const bytes = [...wanted].reduce((sum, id) => {
    const file = files[id];
    return file && file.group !== 'lobby' && file.group !== 'world' ? sum + file.bytes : sum;
  }, 0);
  const cuts = Object.entries(files).filter(([id]) => /^asset\.hair_\w+_(?:hood|cap)$/.test(id));
  return bytes + (cls ? Math.max(0, ...cuts.map(([, file]) => file?.bytes ?? 0)) : 0);
}
