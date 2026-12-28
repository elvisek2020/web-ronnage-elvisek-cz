/**
 * Checks of people, dialogues and shops (M6, docs/milestones/M6.md §4.2): 1 references, 2 dialogue
 * graph and spoken lines, 3 and 4 places (maps/npc-places.ts; walkable ground itself is checked by
 * maps/zone-checks.ts), 5 stock and prices. The wire limits (rule 6) are bounds of the schemas.
 */
import {
  buyUnitPrice,
  chainOf,
  sellUnitPrice,
  type AppearanceCatalog,
  type Balance,
  type CharacterVisuals,
  type CharacterClass,
  type Dialogue,
  type DialogueCondition,
  type EventsContent,
  type Item,
  type Mob,
  type Npc,
  type NpcLook,
  type Shop,
  type WorldVisuals,
  type Zone,
  type ZoneMap,
} from '@ronnage/content-schema';
import { fitsBody } from '@ronnage/shared';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';
import { checkNpcPlaces } from './maps/npc-places';

/** Longest line an NPC says, in characters (the leaf of the dialogue window, M6-UI.md §8). */
export const MAX_SPOKEN_LINE = 240;

/** Tiers that only drop (ADR 0050): a shop is a sure step, a drop stays a joy. */
export const DROPPED_TIER = /^item\.(?:glade|ridge|ashen)_/;

type Collection<T> = ReadonlyMap<string, Loaded<T>>;

export interface NpcCheckInput {
  npcs: Collection<Npc>;
  dialogues: Collection<Dialogue>;
  shops: Collection<Shop>;
  items: Collection<Item>;
  mobs: Collection<Mob>;
  classes: Collection<CharacterClass>;
  zones: Collection<Zone>;
  maps: ReadonlyMap<string, ZoneMap>;
  /** Undefined when the file itself is broken (reported elsewhere): its checks are skipped. */
  balance: Balance | undefined;
  appearance: AppearanceCatalog | undefined;
  characters: CharacterVisuals | undefined;
  /** M6.3: `arrivals` and `townsfolk` of content/visuals/world.yaml. */
  world?: Loaded<WorldVisuals> | undefined;
  /** Flat i18n catalogs (spoken line length). */
  catalogs: ReadonlyArray<{ catalog: Readonly<Record<string, string>>; file: string }>;
  /** Ids of files that failed to load: references to them are not reported again. */
  invalidIds: ReadonlySet<string>;
  /**
   * M6.1: ids of all quests, for `quest_done`, `quest_open` and `quest_active`. Undefined without quest content or when
   * a quest file is broken: the references are not checked (such a condition never holds).
   */
  quests?: ReadonlySet<string> | undefined;
  /** R2.3: for the condition `event`. */
  events?: EventsContent | undefined;
}

/** Every problem of the M6 content (empty = consistent). */
export function checkNpcs(input: NpcCheckInput): ContentIssue[] {
  return [
    ...checkNpcReferences(input),
    ...checkDialogues(input),
    ...checkPlacements(input),
    ...checkShops(input),
    ...checkTownVisuals(input),
  ];
}

/** Rule 1: all references exist; hand gear has a mount. */
function checkNpcReferences(input: NpcCheckInput): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const requireRef = (
    loaded: Loaded<unknown>,
    path: readonly PropertyKey[],
    collection: 'npcs' | 'dialogues' | 'shops' | 'items',
    id: string | undefined,
  ): void => {
    if (id === undefined || input[collection].has(id) || input.invalidIds.has(id)) return;
    issues.push(issueAt(loaded.source, path, `unknown ${collection} reference "${id}"`));
  };

  for (const loaded of input.shops.values()) {
    loaded.value.stock.forEach((entry, i) =>
      requireRef(loaded, ['stock', i, 'item'], 'items', entry.item),
    );
  }
  for (const loaded of input.zones.values()) {
    loaded.value.npcs.forEach((entry, i) =>
      requireRef(loaded, ['npcs', i, 'npc'], 'npcs', entry.npc),
    );
  }
  for (const loaded of input.npcs.values()) {
    const { dialogue, shop, look } = loaded.value;
    requireRef(loaded, ['dialogue'], 'dialogues', dialogue);
    requireRef(loaded, ['shop'], 'shops', shop);
    checkLook(look, input, (path, message) =>
      issues.push(issueAt(loaded.source, ['look', ...path], message)),
    );
  }
  return issues;
}

/** Clothes, face and hand gear of a person (or a townsman) are there. */
function checkLook(
  look: NpcLook,
  { appearance, characters }: Pick<NpcCheckInput, 'appearance' | 'characters'>,
  report: (path: PropertyKey[], message: string) => void,
): void {
  if (appearance) {
    if (!Object.hasOwn(appearance.outfits, look.outfit)) {
      report(['outfit'], `unknown outfit "${look.outfit}"`);
    }
    for (const [slot, option] of Object.entries(look.appearance)) {
      const path = ['appearance', slot];
      const options = Object.hasOwn(appearance.options, slot) ? appearance.options[slot] : [];
      if (!appearance.slots.some((entry) => entry.id === slot)) {
        report(path, `unknown appearance slot "${slot}"`);
        continue;
      }
      const found = options?.find((entry) => entry.id === option);
      if (!found) report(path, `unknown option "${option}" of slot "${slot}"`);
      else if (!fitsBody(found, look.appearance.body)) {
        report(path, `"${option}" does not go with the body "${look.appearance.body}"`);
      }
    }
  }
  if (!characters) return;
  for (const hand of ['weapon', 'offhand'] as const) {
    const asset = look[hand];
    if (asset !== undefined && !Object.hasOwn(characters.gear, asset)) {
      report([hand], `"${asset}" has no gear mount in visuals/characters.yaml`);
    }
  }
}

/** M6.3: the views after an arrival belong to waystones, the townsfolk is dressed and has partners. */
function checkTownVisuals(input: NpcCheckInput): ContentIssue[] {
  const { world, zones } = input;
  if (!world) return [];
  const issues: ContentIssue[] = [];
  const at = (path: PropertyKey[], message: string) =>
    issues.push(issueAt(world.source, path, message));
  const stones = new Set(
    [...zones.values()].flatMap(({ value }) => (value.waystones ?? []).map(({ id }) => id)),
  );
  for (const id of Object.keys(world.value.arrivals ?? {})) {
    if (!stones.has(id)) at(['arrivals', id], `unknown waystone "${id}"`);
  }
  const folk = world.value.townsfolk ?? [];
  folk.forEach(({ id, look, talks_to: partner }, i) => {
    if (folk.findIndex((other) => other.id === id) !== i) {
      at(['townsfolk', i, 'id'], `duplicate id "${id}"`);
    }
    checkLook(look, input, (path, message) => at(['townsfolk', i, 'look', ...path], message));
    if (partner !== undefined && (partner === id || !folk.some((other) => other.id === partner))) {
      at(['townsfolk', i, 'talks_to'], `unknown townsman "${partner}"`);
    }
  });
  return issues;
}

/**
 * Rule 1 for a condition: its references exist and some character can meet it. Reports `[path below the condition, message]`.
 */
function checkCondition(
  when: DialogueCondition | undefined,
  input: NpcCheckInput,
  report: (path: PropertyKey[], message: string) => void,
): void {
  if (!when) return;
  const { class: classId, level_min: min, level_max: max } = when;
  if (classId !== undefined && !input.classes.has(classId) && !input.invalidIds.has(classId)) {
    report(['class'], `unknown classes reference "${classId}"`);
  }
  for (const field of ['quest_done', 'quest_open', 'quest_active'] as const) {
    const quest = when[field];
    if (quest !== undefined && input.quests && !input.quests.has(quest)) {
      report([field], `unknown quest reference "${quest}"`);
    }
  }
  if (when.event) {
    // R2.3.
    const { id, step, aftermath } = when.event;
    const chain = chainOf(input.events, id);
    if (!chain) report(['event', 'id'], `unknown chain of events "${id}"`);
    else if (step !== undefined && !Object.hasOwn(chain.steps, step)) {
      report(['event', 'step'], `"${id}" has no step "${step}"`);
    } else if (aftermath !== undefined && !Object.hasOwn(chain.aftermaths, aftermath)) {
      report(['event', 'aftermath'], `"${id}" has no aftermath "${aftermath}"`);
    }
  }
  if (min !== undefined && max !== undefined && min > max) {
    report(['level_min'], `level_min ${min} is above level_max ${max}: never true`);
  }
  const cap = input.balance?.xp_curve.max_level;
  if (min !== undefined && cap !== undefined && min > cap) {
    report(['level_min'], `level_min ${min} is above the level cap ${cap}: never true`);
  }
}

/** Rule 2: no dead ends, no unreachable nodes, the shop row first and only where there is a shop. */
function checkDialogues(input: NpcCheckInput): ContentIssue[] {
  const issues: ContentIssue[] = [];
  for (const { value, source } of input.dialogues.values()) {
    const at = (path: PropertyKey[], message: string) =>
      issues.push(issueAt(source, path, message));
    const { nodes, start } = value;
    const known = (node: string) => Object.hasOwn(nodes, node);

    start.forEach((entry, i) => {
      const last = i === start.length - 1;
      checkCondition(entry.when, input, (path, message) =>
        at(['start', i, 'when', ...path], message),
      );
      if (!known(entry.node)) at(['start', i, 'node'], `unknown node "${entry.node}"`);
      if (last && entry.when) {
        at(['start', i, 'when'], 'the last start entry must not have a condition');
      } else if (!last && !entry.when) {
        at(['start', i], 'without a condition the start entries after it can never win');
      }
    });

    for (const [id, node] of Object.entries(nodes)) {
      const seen = new Set<string>();
      node.options.forEach((option, i) => {
        const path = ['nodes', id, 'options', i];
        if (seen.has(option.id)) at([...path, 'id'], `duplicate option id "${option.id}"`);
        seen.add(option.id);
        checkCondition(option.when, input, (below, message) =>
          at([...path, 'when', ...below], message),
        );
        if (option.kind === 'goto' && !known(option.node)) {
          at([...path, 'node'], `unknown node "${option.node}"`);
        }
        if (option.kind === 'shop' && i > 0) at(path, 'the shop option must be the first one');
      });
      if (!node.options.some((option) => option.kind === 'end' && !option.when)) {
        at(['nodes', id, 'options'], `node "${id}" needs an end option without a condition`);
      }
      for (const { catalog, file } of input.catalogs) {
        const length = [...(catalog[node.text_key] ?? '')].length;
        if (length > MAX_SPOKEN_LINE) {
          at(
            ['nodes', id, 'text_key'],
            `"${node.text_key}" has ${length} characters in ${file} (max ${MAX_SPOKEN_LINE})`,
          );
        }
      }
    }

    const reached = new Set(start.map((entry) => entry.node).filter(known));
    for (const id of reached) {
      for (const option of nodes[id]?.options ?? []) {
        if (option.kind === 'goto' && known(option.node)) reached.add(option.node);
      }
    }
    for (const id of Object.keys(nodes)) {
      if (!reached.has(id)) at(['nodes', id], `node "${id}" can never be reached`);
    }
  }

  for (const { value, source } of input.npcs.values()) {
    const dialogue = input.dialogues.get(value.dialogue)?.value;
    if (!dialogue) continue;
    const trades = Object.values(dialogue.nodes).some((node) =>
      node.options.some((option) => option.kind === 'shop'),
    );
    if (trades && value.shop === undefined) {
      issues.push(
        issueAt(source, ['dialogue'], `${dialogue.id} has a shop option, but the NPC has no shop`),
      );
    } else if (!trades && value.shop !== undefined) {
      issues.push(issueAt(source, ['shop'], `no option of ${dialogue.id} opens the shop`));
    }
  }
  return issues;
}

/** Rules 3 and 4: everybody stands in exactly one good place, nobody is missing in a settlement. */
function checkPlacements(input: NpcCheckInput): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const placed = new Set<string>();
  for (const { value: zone, source } of input.zones.values()) {
    zone.npcs.forEach(({ npc, when }, i) => {
      // P4: before and after a quest somebody may stand in two places, for each player in one of them.
      const others = zone.npcs.slice(0, i).filter((other) => other.npc === npc);
      // Which quests they are, and in which order, `checkShoals` looks.
      const isOtherwise = (other: (typeof others)[number]) =>
        when !== undefined &&
        other.when !== undefined &&
        (when.quest_done === undefined) !== (other.when.quest_done === undefined);
      const isTwice = placed.has(npc) && !(others.length === 1 && others.every(isOtherwise));
      if (isTwice) issues.push(issueAt(source, ['npcs', i, 'npc'], `${npc} stands twice`));
      placed.add(npc);
    });
    const map = zone.map === undefined ? undefined : input.maps.get(zone.map);
    // A map of another size has no matching coordinates (reported by checkZoneAgainstMap).
    if (map && (map.width_m !== zone.size.width || map.depth_m !== zone.size.depth)) continue;
    const problems = checkNpcPlaces({
      zone,
      map,
      mobs: input.mobs,
      sells: (id) => input.npcs.get(id)?.value.shop !== undefined,
    });
    for (const { path, message } of problems) issues.push(issueAt(source, path, message));
  }
  for (const { value, source } of input.npcs.values()) {
    if (!placed.has(value.id)) {
      issues.push(issueAt(source, ['id'], `${value.id} is not placed in any zone`));
    }
  }
  return issues;
}

/** Rule 5: what a shop may sell, and no profit from buying and selling back. */
function checkShops(input: NpcCheckInput): ContentIssue[] {
  const issues: ContentIssue[] = [];
  for (const { value: shop, source } of input.shops.values()) {
    const stocked = new Set<string>();
    shop.stock.forEach((entry, i) => {
      const at = (message: string) => issues.push(issueAt(source, ['stock', i, 'item'], message));
      if (stocked.has(entry.item)) at(`duplicate stock entry "${entry.item}"`);
      stocked.add(entry.item);
      const item = input.items.get(entry.item)?.value;
      if (!item) return;
      if (item.type === 'material') at(`${item.id} is a material and must not be for sale`);
      if (DROPPED_TIER.test(item.id)) at(`${item.id} belongs to a tier that only drops`);
      if (item.rarity === 'epic') at(`${item.id} is epic and must not be for sale`);
      if (!input.balance) return;
      const buy = buyUnitPrice(item, shop);
      const sell = sellUnitPrice(item, input.balance.shop);
      if (item.price === 0 || buy <= 2 * sell) {
        at(`${item.id} costs ${buy} and sells for ${sell}: must cost more than twice as much`);
      }
    });
  }
  return issues;
}
