/**
 * The shipped models and the built content for unit tests: GLB files read from `public/`, without their pictures
 * (Vitest has no image decoder). Imported by tests only; needs `pnpm content:build` for the catalogs.
 */
import { existsSync, readFileSync } from 'node:fs';
import {
  itemCatalogOf,
  type ContentBundle,
  type ItemCatalog,
  type ItemCatalogSource,
  type MobPerson,
} from '@ronnage/content-schema';
import { encodeWorn } from '@ronnage/protocol';
import { planStarterKit } from '@ronnage/shared';
import { Texture } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  createAssetRegistry,
  type AssetRegistry,
  type AssetRegistryInternals,
  type ParsedModel,
} from '../../assets/asset-registry';
import type { RenderCatalog } from '../../assets/catalog';

const PUBLIC_URL = new URL('../../../../public/', import.meta.url);
const BUNDLE_URL = new URL('../../../../../../content/dist/content.bundle.json', import.meta.url);

/** The built content is there (`describe.skipIf(!hasContent)`). */
export const hasContent = existsSync(BUNDLE_URL);

type Json = Record<string, unknown> & {
  materials?: { normalTexture?: unknown; pbrMetallicRoughness?: { baseColorTexture?: unknown } }[];
};

/** Parses a shipped GLB (`game/wear/mage/plain.glb`) without its pictures. */
export async function shippedModel(file: string): Promise<ParsedModel> {
  const bytes = readFileSync(new URL(file, PUBLIC_URL));
  const jsonLength = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.toString('utf8', 20, 20 + jsonLength)) as Json;
  delete json.images;
  delete json.textures;
  for (const material of json.materials ?? []) {
    delete material.normalTexture;
    delete material.pbrMetallicRoughness?.baseColorTexture;
  }
  // Same length, so the offsets of the binary part stay.
  const text = Buffer.from(JSON.stringify(json).padEnd(jsonLength, ' '));
  const glb = Buffer.concat([bytes.subarray(0, 20), text, bytes.subarray(20 + jsonLength)]);
  const buffer = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
  const { scene, animations } = await new GLTFLoader().parseAsync(buffer, '');
  return { scene, animations };
}

/** The catalogs the build would bake in (the parts of them figures use). */
export function shippedCatalogs(): { render: RenderCatalog; items: ItemCatalog } {
  const bundle = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as ItemCatalogSource & {
    assets: { files: Record<string, { sha256: string; planned?: boolean }> };
    appearance: RenderCatalog['appearance'];
    classes: Record<string, { appearance: RenderCatalog['classes'][string] }>;
    visuals: RenderCatalog['visuals'];
  };
  const files = Object.entries(bundle.assets.files).filter(([, file]) => file.planned !== true);
  const render = {
    assets: Object.fromEntries(
      files.map(([id, file]) => [id, { ...file, v: file.sha256.slice(0, 8) }]),
    ),
    appearance: bundle.appearance,
    classes: Object.fromEntries(
      Object.entries(bundle.classes).map(([id, { appearance }]) => [id, appearance]),
    ),
    visuals: bundle.visuals,
  } as unknown as RenderCatalog;
  return { render, items: itemCatalogOf(bundle) };
}

/** Every creature of the built content that is a person, and the band it calls (`ai.pack_call.band`). */
export function shippedMobPeople(): { id: string; band?: string; person: MobPerson }[] {
  const { mobs } = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as ContentBundle;
  return Object.entries(mobs).flatMap(
    ([
      id,
      {
        ai,
        appearance: { person },
      },
    ]) => (person ? [{ id, band: ai.pack_call?.band, person }] : []),
  );
}

export interface StarterGear {
  readonly weapon: string;
  readonly offhand: string;
  readonly worn: string;
}

/** What a new character of every class has on, planned the way the server plans it (`CharacterSummary.gear`). */
export function starterGear(): Record<string, StarterGear> {
  const { classes, items } = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as ContentBundle;
  const rules = { bagSlots: 40, maxStack: 999 };
  return Object.fromEntries(
    Object.entries(classes).map(([id, { starting_items: starting }]) => {
      const kit = planStarterKit(starting, items, id, rules);
      const itemIn = (slot: string) => kit.find((op) => op.slot === `equip:${slot}`)?.itemId ?? '';
      return [
        id,
        {
          weapon: itemIn('right_hand'),
          offhand: itemIn('left_hand'),
          worn: encodeWorn({
            head: itemIn('head'),
            chest: itemIn('chest'),
            legs: itemIn('legs'),
            hands: itemIn('hands'),
            feet: itemIn('feet'),
          }),
        },
      ];
    }),
  );
}

export interface ShippedRegistry extends AssetRegistry {
  /** Asset files asked for so far, without the version. */
  readonly requests: string[];
}

/** A real registry over the shipped files; `missing` = files that cannot be loaded. */
export function shippedRegistry(
  catalog: RenderCatalog,
  missing: readonly string[] = [],
): ShippedRegistry {
  const requests: string[] = [];
  const fileOf = (url: string): string => {
    const file = url.replace(/^\/|\?.*$/g, '');
    requests.push(file);
    if (missing.includes(file)) throw new Error(`no ${file}`);
    return file;
  };
  const options: AssetRegistryInternals = {
    catalog,
    loadModel: async (url) => shippedModel(fileOf(url)),
    loadTexture: async (url) => {
      fileOf(url);
      return Promise.resolve(new Texture());
    },
    warn: () => {},
  };
  return Object.assign(createAssetRegistry(options), { requests });
}
