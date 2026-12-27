/**
 * M4.3 checks of the licence manifest (content/assets.yaml) and the render mapping
 * (content/visuals/*.yaml) – structure and references only, no I/O on shipped files (that is
 * `pnpm assets:check`). docs/milestones/M4.3.md §4.3, §5.3; M4.3.1 additions (planned entries,
 * `detail` group, environment, far variants, animation overrides): docs/milestones/M4.3.1.md §3.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  type AppearanceCatalog,
  ASSET_LICENSES,
  type AssetFile,
  type AssetKind,
  type AssetManifest,
  CHARACTER_CLIPS,
  type ClipRef,
  NPC_CLIPS,
  GROUND_TYPES,
  MOB_MODELS,
  type Visuals,
} from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

export interface AssetCheckInput {
  /** Absolute content dir (evidence files live in `<content>/licenses/`). */
  readonly contentDir: string;
  readonly assets: Loaded<AssetManifest>;
}

/** Kinds that may list animation clips. */
const CLIP_KINDS: readonly AssetKind[] = ['model', 'animations'];

/**
 * Rules (§4.3): every file's `pack` exists; file paths unique; every pack's `evidence` file exists
 * under content/ and contains each of its `archives[].sha256`; only `ASSET_LICENSES`; `clips` only
 * on model/animations; `bytes <= max_bytes`; sums within `budget` (placeholder zeros pass).
 */
export async function checkAssetManifest(input: AssetCheckInput): Promise<ContentIssue[]> {
  const { value: manifest, source } = input.assets;
  const issues: ContentIssue[] = [];
  const licenses: readonly string[] = ASSET_LICENSES;

  for (const [packId, pack] of Object.entries(manifest.packs)) {
    if (!licenses.includes(pack.license)) {
      issues.push(
        issueAt(source, ['packs', packId, 'license'], `licence ${pack.license} is not allowed`),
      );
    }
    let evidence: string | undefined;
    try {
      evidence = await readFile(resolve(input.contentDir, pack.evidence), 'utf8');
    } catch {
      issues.push(
        issueAt(
          source,
          ['packs', packId, 'evidence'],
          `evidence file ${pack.evidence} does not exist`,
        ),
      );
    }
    if (evidence !== undefined) {
      pack.archives.forEach((archive, index) => {
        if (!evidence.includes(archive.sha256)) {
          issues.push(
            issueAt(
              source,
              ['packs', packId, 'archives', index, 'sha256'],
              `sha256 of ${archive.file} is not recorded in ${pack.evidence}`,
            ),
          );
        }
      });
    }
  }

  const paths = new Map<string, string>();
  let total = 0;
  let firstEntry = 0;
  for (const [id, file] of Object.entries(manifest.files)) {
    // A planned entry (M4.3.1 designer placeholder) may name a pack that ships only once the
    // pipeline has built the file (the build adds the pack and its evidence then).
    if (file.planned !== true && !(file.pack in manifest.packs)) {
      issues.push(issueAt(source, ['files', id, 'pack'], `unknown pack ${file.pack}`));
    }
    const previous = paths.get(file.file);
    if (previous !== undefined) {
      issues.push(
        issueAt(source, ['files', id, 'file'], `file ${file.file} is also used by ${previous}`),
      );
    } else {
      paths.set(file.file, id);
    }
    if (file.clips !== undefined && !CLIP_KINDS.includes(file.kind)) {
      issues.push(
        issueAt(source, ['files', id, 'clips'], `clips are only allowed on model/animations`),
      );
    }
    if (file.clips !== undefined && new Set(file.clips).size !== file.clips.length) {
      issues.push(issueAt(source, ['files', id, 'clips'], 'duplicate clip names'));
    }
    if (file.bytes > file.max_bytes) {
      issues.push(
        issueAt(
          source,
          ['files', id, 'bytes'],
          `${file.bytes} B exceeds max_bytes ${file.max_bytes}`,
        ),
      );
    }
    total += file.bytes;
    if (file.group === 'lobby' || file.group === 'world') firstEntry += file.bytes;
  }
  if (total > manifest.budget.total_bytes) {
    issues.push(
      issueAt(
        source,
        ['budget', 'total_bytes'],
        `shipped files total ${total} B, budget ${manifest.budget.total_bytes} B`,
      ),
    );
  }
  if (firstEntry > manifest.budget.first_entry_bytes) {
    issues.push(
      issueAt(
        source,
        ['budget', 'first_entry_bytes'],
        `lobby + world groups total ${firstEntry} B, budget ${manifest.budget.first_entry_bytes} B`,
      ),
    );
  }
  return issues;
}

export interface VisualsCheckInput {
  readonly characters: Loaded<Visuals['characters']>;
  readonly world: Loaded<Visuals['world']>;
  /** M4.3.1 content/visuals/environment.yaml (optional file). */
  readonly environment?: Loaded<NonNullable<Visuals['environment']>>;
  /** Undefined when assets.yaml failed to load (skip refs). */
  readonly assets: AssetManifest | undefined;
  /**
   * Schema-valid content classes by id (`animation_overrides` keys must exist); undefined = skip
   * the class check (unit tests of the other rules).
   */
  readonly classes?: ReadonlyMap<string, unknown>;
  /** M6.5: body options of the appearance (`by_body` of a gear mount); undefined = skip the check. */
  readonly bodies?: ReadonlySet<string>;
}

/** Option ids of the slots that choose the body. */
export function bodyOptions(appearance: AppearanceCatalog): ReadonlySet<string> {
  return new Set(
    appearance.slots
      .filter(({ kind }) => kind === 'body')
      .flatMap(({ id }) => (appearance.options[id] ?? []).map((option) => option.id)),
  );
}

/** Creature clips every GLB creature must map. */
const REQUIRED_CREATURE_CLIPS = ['idle', 'walk', 'attack', 'death'] as const;

/**
 * Rules (§5.3): every asset ref exists with the right kind (animations clips → `animations`,
 * creatures/gear/variants/decor → `model`, terrain/water/textures → `texture`); every clip name is
 * listed in the asset's `clips`; every `MOB_MODELS` id has a creature entry, creatures with an
 * asset have `height_m`, `radius_m` and the clips idle/walk/attack/death; every `GROUND_TYPES` id
 * has a terrain layer; `wall` needs `segment_length_m`. M4.3.1: `animation_overrides` like
 * `animations` and keyed by existing classes; `far_variants` are models, one per variant; ground cover assets are models.
 */
export function checkVisuals(input: VisualsCheckInput): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const { characters, world, assets } = input;
  const ch = characters.value;
  const wo = world.value;

  /** Reference check; returns the asset's clips when the reference is valid. */
  const ref = (
    loaded: Loaded<unknown>,
    path: readonly PropertyKey[],
    assetId: string,
    kind: AssetKind,
  ): readonly string[] | undefined => {
    if (!assets) return undefined;
    const files: Readonly<Record<string, AssetFile | undefined>> = assets.files;
    const file = files[assetId];
    if (!file) {
      issues.push(issueAt(loaded.source, path, `unknown asset ${assetId}`));
      return undefined;
    }
    if (file.kind !== kind) {
      issues.push(
        issueAt(loaded.source, path, `asset ${assetId} is a ${file.kind}, expected ${kind}`),
      );
      return undefined;
    }
    return file.clips ?? [];
  };
  const clip = (
    loaded: Loaded<unknown>,
    path: readonly PropertyKey[],
    assetId: string,
    clips: readonly string[] | undefined,
    name: string,
  ): void => {
    if (clips && !clips.includes(name)) {
      issues.push(issueAt(loaded.source, path, `clip ${name} is not in ${assetId}`));
    }
  };

  // Characters.
  for (const logical of [...CHARACTER_CLIPS, ...NPC_CLIPS]) {
    const entry = ch.animations[logical];
    if (!entry) continue; // M6: the NPC clips are optional.
    const clips = ref(characters, ['animations', logical, 'asset'], entry.asset, 'animations');
    clip(characters, ['animations', logical, 'clip'], entry.asset, clips, entry.clip);
  }
  for (const [assetId, mount] of Object.entries(ch.gear)) {
    ref(characters, ['gear', assetId], assetId, 'model');
    if (mount?.texture) ref(characters, ['gear', assetId, 'texture'], mount.texture, 'texture');
    for (const body of Object.keys(mount?.by_body ?? {})) {
      if (input.bodies && !input.bodies.has(body)) {
        issues.push(
          issueAt(characters.source, ['gear', assetId, 'by_body', body], `unknown body ${body}`),
        );
      }
    }
  }
  for (const model of MOB_MODELS) {
    // P4: the client draws the stone itself, there is no model to name.
    if (model === 'stone') continue;
    const creature = ch.creatures[model];
    if (!creature) {
      issues.push(issueAt(characters.source, ['creatures'], `missing creature entry ${model}`));
      continue;
    }
    if (creature.asset === undefined) {
      if (creature.clips !== undefined) {
        issues.push(
          issueAt(characters.source, ['creatures', model, 'clips'], 'clips need an asset'),
        );
      }
      continue;
    }
    const clips = ref(characters, ['creatures', model, 'asset'], creature.asset, 'model');
    if (creature.height_m === undefined) {
      issues.push(
        issueAt(characters.source, ['creatures', model], 'a creature with an asset needs height_m'),
      );
    }
    if (creature.radius_m === undefined) {
      issues.push(
        issueAt(characters.source, ['creatures', model], 'a creature with an asset needs radius_m'),
      );
    }
    const mapped = creature.clips ?? {};
    for (const logical of REQUIRED_CREATURE_CLIPS) {
      if (mapped[logical] === undefined) {
        issues.push(
          issueAt(
            characters.source,
            ['creatures', model, 'clips'],
            `a creature with an asset needs the clip ${logical}`,
          ),
        );
      }
    }
    for (const [logical, name] of Object.entries(mapped)) {
      clip(characters, ['creatures', model, 'clips', logical], creature.asset, clips, name);
    }
  }

  // World.
  for (const ground of GROUND_TYPES) {
    const layer = wo.terrain.layers[ground];
    if (layer === undefined) {
      issues.push(issueAt(world.source, ['terrain', 'layers'], `missing terrain layer ${ground}`));
    } else {
      ref(world, ['terrain', 'layers', ground], layer, 'texture');
    }
  }
  ref(world, ['terrain', 'outer'], wo.terrain.outer, 'texture');
  ref(world, ['water', 'texture'], wo.water.texture, 'texture');
  for (const [model, prop] of Object.entries(wo.props)) {
    if (!prop) continue;
    prop.variants?.forEach((assetId, index) => {
      ref(world, ['props', model, 'variants', index], assetId, 'model');
    });
    prop.decor?.forEach((assetId, index) => {
      ref(world, ['props', model, 'decor', index], assetId, 'model');
    });
    for (const [key, assetId] of Object.entries(prop.textures ?? {})) {
      ref(world, ['props', model, 'textures', key], assetId, 'texture');
    }
    if (model === 'wall' && prop.variants !== undefined && prop.segment_length_m === undefined) {
      issues.push(issueAt(world.source, ['props', model], 'wall needs segment_length_m'));
    }
    if (prop.far_variants !== undefined) {
      prop.far_variants.forEach((assetId, index) => {
        ref(world, ['props', model, 'far_variants', index], assetId, 'model');
      });
      if (prop.variants === undefined || prop.variants.length !== prop.far_variants.length) {
        issues.push(
          issueAt(
            world.source,
            ['props', model, 'far_variants'],
            'far_variants needs one entry per variant',
          ),
        );
      }
    }
  }

  // M4.3.1 class clip overrides (a misspelled class id would be ignored by the client silently).
  for (const [classId, overrides] of Object.entries(ch.animation_overrides ?? {})) {
    if (input.classes && !input.classes.has(classId)) {
      issues.push(
        issueAt(characters.source, ['animation_overrides', classId], `unknown class "${classId}"`),
      );
    }
    for (const [logical, entry] of Object.entries(overrides)) {
      if (!entry) continue;
      const path = ['animation_overrides', classId, logical];
      const clips = ref(characters, [...path, 'asset'], entry.asset, 'animations');
      clip(characters, [...path, 'clip'], entry.asset, clips, entry.clip);
    }
  }

  // R2.2: clips of creatures that are people.
  const { people } = ch;
  if (people) {
    const played = (path: readonly PropertyKey[], entry: ClipRef | undefined): void => {
      if (!entry) return;
      const at = ['people', ...path];
      const clips = ref(characters, [...at, 'asset'], entry.asset, 'animations');
      clip(characters, [...at, 'clip'], entry.asset, clips, entry.clip);
    };
    for (const [assetId, entry] of Object.entries(people.attacks)) {
      if (!Object.hasOwn(ch.gear, assetId)) {
        const at = ['people', 'attacks', assetId];
        issues.push(issueAt(characters.source, at, `${assetId} has no gear mount`));
      }
      played(['attacks', assetId], entry);
    }
    played(['cast'], people.cast);
    for (const [skillId, { cast, strike }] of Object.entries(people.skills)) {
      played(['skills', skillId, 'cast'], cast);
      played(['skills', skillId, 'strike'], strike);
    }
    const { flight } = people;
    played(['flight', 'tear'], flight.tear);
    played(['flight', 'run'], flight.run);
    if (flight.scarf_s > flight.tear_s + flight.run_s || flight.smoke_s > flight.run_s) {
      const at = ['people', 'flight'];
      issues.push(issueAt(characters.source, at, 'the scarf and the smoke belong into the run'));
    }
    played(['fade', 'kneel'], people.fade?.kneel); // R2.4
  }

  // M4.3.1 environment.
  const environment = input.environment;
  if (environment) {
    for (const [ground, layers] of Object.entries(environment.value.ground_cover.layers)) {
      layers?.forEach((layer, index) => {
        ref(environment, ['ground_cover', 'layers', ground, index, 'asset'], layer.asset, 'model');
        if (layer.scale[0] > layer.scale[1]) {
          issues.push(
            issueAt(
              environment.source,
              ['ground_cover', 'layers', ground, index, 'scale'],
              'scale must be [min, max]',
            ),
          );
        }
      });
    }
  }
  return issues;
}
