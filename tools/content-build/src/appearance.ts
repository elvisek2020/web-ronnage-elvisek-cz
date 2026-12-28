/**
 * M4.3 cross-checks of the customisation catalog (content/appearance.yaml) and the class
 * `appearance` blocks (docs/milestones/M4.3.md §5.1, §5.4).
 */
import type {
  AppearanceCatalog,
  AppearanceOption,
  AssetManifest,
  CharacterClass,
} from '@ronnage/content-schema';
import { encodeAppearance, PROTOCOL_LIMITS } from '@ronnage/protocol';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

export interface AppearanceCheckInput {
  readonly appearance: Loaded<AppearanceCatalog>;
  /** Schema-valid classes by id. */
  readonly classes: ReadonlyMap<string, Loaded<CharacterClass>>;
  /** The licence manifest (undefined when assets.yaml failed to load: skip asset refs). */
  readonly assets: AssetManifest | undefined;
}

/**
 * Rules (§5.4): exactly one `body` slot and it is first; unique slot ids; every slot has options;
 * unique option ids per slot; option fields match the slot kind (body → model; tint → color;
 * part → parts/parts_by_body or nothing); `parts_by_body` and outfit keys are body option ids;
 * every non-deprecated body has parts in every outfit; option `classes` exist; asset refs exist
 * with kind `model`; class `outfit` exists, class `weapon`/`offhand` exist (kind `model`); class
 * `defaults` name every slot with an offered option (not deprecated, allowed for the class); every
 * class has at least one offered option per slot; the longest possible encoded appearance fits
 * `PROTOCOL_LIMITS.maxAppearanceLength`, the slot count `maxAppearanceSlots`.
 */
export function checkAppearance(input: AppearanceCheckInput): ContentIssue[] {
  const { appearance, classes, assets } = input;
  const catalog = appearance.value;
  const source = appearance.source;
  const issues: ContentIssue[] = [];
  const at = (path: readonly PropertyKey[], message: string) =>
    issues.push(issueAt(source, path, message));

  /** An asset reference must exist in the manifest and be a model (skipped without a manifest). */
  const checkAssetRef = (
    file: Loaded<unknown>['source'],
    path: readonly PropertyKey[],
    assetId: string,
  ) => {
    if (!assets) return;
    const entry = Object.hasOwn(assets.files, assetId)
      ? assets.files[assetId as keyof AssetManifest['files']]
      : undefined;
    if (!entry) {
      issues.push(issueAt(file, path, `unknown asset "${assetId}" (not in assets.yaml)`));
    } else if (entry.kind !== 'model') {
      issues.push(
        issueAt(file, path, `asset "${assetId}" must be of kind "model", not "${entry.kind}"`),
      );
    }
  };

  // --- Slots -----------------------------------------------------------------------------------
  if (catalog.slots.length > PROTOCOL_LIMITS.maxAppearanceSlots) {
    at(
      ['slots'],
      `at most ${PROTOCOL_LIMITS.maxAppearanceSlots} slots fit the protocol (has ${catalog.slots.length})`,
    );
  }
  const bodySlots = catalog.slots.filter((slot) => slot.kind === 'body');
  if (bodySlots.length !== 1) {
    at(['slots'], `exactly one slot of kind "body" is required (found ${bodySlots.length})`);
  } else if (catalog.slots[0]?.kind !== 'body') {
    at(['slots', 0], 'the "body" slot must be the first slot');
  }
  const slotIds = new Set<string>();
  catalog.slots.forEach((slot, index) => {
    if (slotIds.has(slot.id)) at(['slots', index, 'id'], `duplicate slot id "${slot.id}"`);
    slotIds.add(slot.id);
  });
  for (const slotId of Object.keys(catalog.options)) {
    if (!slotIds.has(slotId)) at(['options', slotId], `options for unknown slot "${slotId}"`);
  }

  const bodySlot = bodySlots[0];
  const bodyOptions = bodySlot ? (catalog.options[bodySlot.id] ?? []) : [];
  const bodyIds = new Set(bodyOptions.map((option) => option.id));
  const liveBodyIds = bodyOptions.filter((option) => !option.deprecated).map((option) => option.id);

  const checkBodyKeys = (
    path: readonly PropertyKey[],
    partsByBody: Readonly<Record<string, readonly string[]>>,
  ) => {
    for (const [bodyId, parts] of Object.entries(partsByBody)) {
      if (!bodyIds.has(bodyId)) {
        at([...path, bodyId], `"${bodyId}" is not an option of the body slot`);
      }
      parts.forEach((assetId, index) => {
        checkAssetRef(source, [...path, bodyId, index], assetId);
      });
    }
  };

  // --- Options -----------------------------------------------------------------------------------
  for (const slot of catalog.slots) {
    const options: readonly AppearanceOption[] = catalog.options[slot.id] ?? [];
    if (options.length === 0) {
      at(['options', slot.id], `slot "${slot.id}" has no options`);
      continue;
    }
    const optionIds = new Set<string>();
    options.forEach((option, index) => {
      const path = ['options', slot.id, index];
      if (optionIds.has(option.id)) {
        at([...path, 'id'], `duplicate option id "${option.id}" in slot "${slot.id}"`);
      }
      optionIds.add(option.id);

      const hasParts = option.parts !== undefined || option.parts_by_body !== undefined;
      if (slot.kind === 'body') {
        if (option.model === undefined) at(path, 'a body option needs a "model"');
        if (hasParts) at(path, 'a body option has no "parts"/"parts_by_body"');
        if (option.color !== undefined) at([...path, 'color'], 'a body option has no "color"');
      } else if (slot.kind === 'tint') {
        if (option.color === undefined) at(path, 'a tint option needs a "color"');
        if (option.model !== undefined) at([...path, 'model'], 'a tint option has no "model"');
        if (hasParts) at(path, 'a tint option has no "parts"/"parts_by_body"');
      } else {
        if (option.model !== undefined) at([...path, 'model'], 'a part option has no "model"');
        if (option.color !== undefined) at([...path, 'color'], 'a part option has no "color"');
      }
      if (option.model !== undefined) checkAssetRef(source, [...path, 'model'], option.model);
      option.parts?.forEach((assetId, partIndex) => {
        checkAssetRef(source, [...path, 'parts', partIndex], assetId);
      });
      if (option.parts_by_body) checkBodyKeys([...path, 'parts_by_body'], option.parts_by_body);
      if (option.bodies !== undefined && slot.kind === 'body') {
        at([...path, 'bodies'], 'a body option has no "bodies"');
      }
      option.bodies?.forEach((bodyId, bodyIndex) => {
        if (!bodyIds.has(bodyId)) {
          at([...path, 'bodies', bodyIndex], `"${bodyId}" is not an option of the body slot`);
        }
      });
      option.classes?.forEach((classId, classIndex) => {
        if (!classes.has(classId)) {
          at([...path, 'classes', classIndex], `unknown class "${classId}"`);
        }
      });
    });
  }

  // --- Outfits -----------------------------------------------------------------------------------
  for (const [outfitId, outfit] of Object.entries(catalog.outfits)) {
    const path = ['outfits', outfitId, 'parts_by_body'];
    checkBodyKeys(path, outfit.parts_by_body);
    for (const bodyId of liveBodyIds) {
      if (!outfit.parts_by_body[bodyId]) {
        at(path, `outfit "${outfitId}" has no parts for body "${bodyId}"`);
      }
    }
  }

  // --- Classes -----------------------------------------------------------------------------------
  const sortedClasses = [...classes.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [classId, loaded] of sortedClasses) {
    const look = loaded.value.appearance;
    const file = loaded.source;
    const classAt = (path: readonly PropertyKey[], message: string) =>
      issues.push(issueAt(file, ['appearance', ...path], message));

    if (!Object.hasOwn(catalog.outfits, look.outfit)) {
      classAt(['outfit'], `unknown outfit "${look.outfit}" (not in appearance.yaml outfits)`);
    }
    if (look.weapon !== undefined) checkAssetRef(file, ['appearance', 'weapon'], look.weapon);
    if (look.offhand !== undefined) checkAssetRef(file, ['appearance', 'offhand'], look.offhand);

    const offered = (option: AppearanceOption) =>
      !option.deprecated &&
      (option.classes === undefined || option.classes.some((allowed) => allowed === classId));
    for (const slotId of Object.keys(look.defaults)) {
      if (!slotIds.has(slotId)) classAt(['defaults', slotId], `unknown slot "${slotId}"`);
    }
    for (const slot of catalog.slots) {
      const options = catalog.options[slot.id] ?? [];
      if (options.length > 0 && !options.some(offered)) {
        classAt(['defaults'], `class "${classId}" has no offered option in slot "${slot.id}"`);
      }
      const chosen = look.defaults[slot.id];
      if (chosen === undefined) {
        classAt(['defaults'], `default for slot "${slot.id}" is missing`);
        continue;
      }
      const option = options.find((candidate) => candidate.id === chosen);
      if (!option) {
        classAt(['defaults', slot.id], `unknown option "${chosen}" of slot "${slot.id}"`);
      } else if (option.deprecated) {
        classAt(['defaults', slot.id], `option "${chosen}" of slot "${slot.id}" is deprecated`);
      } else if (!offered(option)) {
        classAt(
          ['defaults', slot.id],
          `option "${chosen}" of slot "${slot.id}" is not allowed for class "${classId}"`,
        );
      }
    }
  }

  // --- Wire size ---------------------------------------------------------------------------------
  const encoded = longestEncodedAppearance(catalog);
  if (encoded.length > PROTOCOL_LIMITS.maxAppearanceLength) {
    at(
      ['slots'],
      `the longest encoded appearance has ${encoded.length} characters, the protocol allows ${PROTOCOL_LIMITS.maxAppearanceLength}`,
    );
  }

  return issues;
}

/** Longest `PlayerState.appearance` string the catalog can produce (for tests and docs). */
export function longestEncodedAppearance(catalog: AppearanceCatalog): string {
  const longest: Record<string, string> = {};
  for (const slot of catalog.slots) {
    for (const option of catalog.options[slot.id] ?? []) {
      if (option.id.length > (longest[slot.id]?.length ?? -1)) longest[slot.id] = option.id;
    }
  }
  return encodeAppearance(
    longest,
    catalog.slots.map((slot) => slot.id),
  );
}
