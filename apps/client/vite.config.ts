import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type {
  ItemCatalog,
  ItemCatalogSource,
  WorldGuide,
  WorldGuideSource,
  ZoneMap,
  ZoneScene,
} from '@ronnage/content-schema';
// The config is bundled by Vite, but workspace packages are loaded by Node at config time (their
// extensionless relative imports do not resolve there), so the pure, type-only-importing guide
// builder is imported by path and bundled into the config.
import { worldGuideOf } from '../../packages/content-schema/src/guide.ts';
import { itemCatalogOf } from '../../packages/content-schema/src/item-catalog.ts';
// M7: same reason (pure, type-only imports): the skill catalog builder.
import { skillCatalogOf } from '../../packages/content-schema/src/skill-catalog.ts';
import type {
  SkillCatalog,
  SkillCatalogSource,
} from '../../packages/content-schema/src/skill-catalog.ts';
// M4.10: same reason (pure, type-only imports): the admin menu catalog builder.
import { adminCatalogOf } from '../../packages/content-schema/src/admin-catalog.ts';
import type {
  AdminCatalog,
  AdminCatalogSource,
} from '../../packages/content-schema/src/admin-catalog.ts';
// R2.3: same reason (pure, type-only imports): the chains of events.
import { eventGuideOf } from '../../packages/content-schema/src/event-guide.ts';
// R2.4: same reason (pure, type-only imports): fights of one character alone.
import { companionGuideOf } from '../../packages/content-schema/src/companion-guide.ts';
import { encounterGuideOf } from '../../packages/content-schema/src/encounter-guide.ts';
// P1: same reason (pure, type-only imports): the tide.
import { tideGuideOf } from '../../packages/content-schema/src/tide-guide.ts';
// R3: same reason (pure, type-only imports): the answers and the buttons they change.
import { branchGuideOf } from '../../packages/content-schema/src/branch-guide.ts';
// M6: same reason (pure, type-only imports): the people of the zones.
import { npcGuideOf } from '../../packages/content-schema/src/npc-guide.ts';
import type { NpcGuide, NpcGuideSource } from '../../packages/content-schema/src/npc-guide.ts';
// M6.5: same reason (pure, type-only imports): the clips of the spoken greetings.
import { mobPeopleOf, mobTenantsOf } from '../../packages/content-schema/src/mob-people.ts';
import { voiceCatalogOf } from '../../packages/content-schema/src/voice-catalog.ts';
import type { VoiceCatalogSource } from '../../packages/content-schema/src/voice-catalog.ts';
import { defineConfig, loadEnv, type Plugin } from 'vite';
// M6.1: `virtual:ronnage-quests` (shared with the Vitest project `client`).
import { withAudioVersions } from './src/audio/versioned.ts';
import { ronnageQuests } from './vite-quests.ts';
// R3: how hard the marks of the creatures strike.
// P3: same reason: the lamps anybody may light and who comes with the tide.
import { shoalGuideOf } from './src/shoals/shoal-guide-build.ts';
import { markBlowsOf } from './src/answers/mark-blows-build.ts';
// M6.2: compact run encoding of the scene and collision modules (pure, type-only imports).
import {
  packRuns,
  packZoneScene,
  type PackedZoneCollision,
  type PackedZoneScene,
} from './src/render/scene-codec.ts';

const repoRoot = new URL('../../', import.meta.url);

const { version } = JSON.parse(readFileSync(new URL('version.json', repoRoot), 'utf8')) as {
  version: string;
};

/** The parts of the content bundle the client build reads (validated by content-build). */
interface ClientBundleView {
  i18n?: { cs?: unknown };
  /** Client audio manifest (M4.4), validated by content-build; absent without content/audio.yaml. */
  audio?: unknown;
  zones?: Record<string, { map?: unknown }>;
  maps?: Record<string, ZoneMap>;
  /** M4.3 parts, validated by content-build (shapes: @ronnage/content-schema). */
  appearance?: unknown;
  assets?: {
    files?: Record<
      string,
      {
        file: string;
        sha256: string;
        kind: string;
        bytes: number;
        group: string;
        clips?: string[];
        /** M4.3.1 designer placeholder without a file: left out of the catalog. */
        planned?: boolean;
      }
    >;
  };
  visuals?: unknown;
  classes?: Record<string, { appearance?: unknown }>;
  /**
   * M4.5: `balance.ui.con_bands` (world guide); M5: `inventory`, `currency`, rarity colours;
   * M7: `balance.skills` (skill catalog).
   */
  balance?: {
    ui?: unknown;
    inventory?: unknown;
    skills?: unknown;
    buckles?: { enabled?: boolean };
    party?: { enabled?: boolean };
  };
  /** M5: item templates (item catalog). */
  items?: Record<string, unknown>;
  /** M7: skills (content/skills/*.yaml), validated by content-build. */
  skills?: Record<string, unknown>;
  /** R2.2: creatures (content/mobs/*.yaml); only what the people among them look like goes into the build. */
  mobs?: Record<string, unknown>;
  /** M6: people (content/npcs/*.yaml), validated by content-build. */
  npcs?: Record<string, unknown>;
  /** M4.6: first-steps guide (content/tutorial.yaml), validated by content-build. */
  tutorial?: unknown;
  /** M4.7: optional part (content/moderation.yaml); the client only reads the masking lists. */
  moderation?: {
    filter?: { leet?: unknown; profanity?: unknown; allow?: unknown };
    gm?: { context_mute_minutes?: number };
  };
  /** M5.1: optional events part (content/events.yaml), validated by content-build. */
  events?: unknown;
  /** R2.4: optional private fights and sets of clothes, validated by content-build. */
  encounters?: unknown;
  sets?: unknown;
  /** R3: optional branches (content/branches.yaml), validated by content-build. */
  branches?: unknown;
  /** M6.5: optional spoken greetings (content/voices.yaml), validated by content-build. */
  voices?: unknown;
}

/**
 * M4.10 (docs/milestones/M4.10.md §8.5): what the admin menu needs from content (invasion ids and
 * names, the XP factor cap), baked in as `__ADMIN_CATALOG__` (shape `AdminCatalog`). Every client
 * gets it (nothing secret; players never see the panel and the server re-checks every command).
 */
function adminCatalogOfBundle(bundle: ClientBundleView): AdminCatalog {
  return adminCatalogOf(bundle as unknown as AdminCatalogSource);
}

/** M4.7: the client's masking part of the chat filter (`ChatMaskFilter` of @ronnage/shared). */
function chatMaskFilterOfBundle(bundle: ClientBundleView): unknown {
  const filter = bundle.moderation?.filter;
  return filter ? { leet: filter.leet, profanity: filter.profanity, allow: filter.allow } : null;
}

/**
 * M4.5 (docs/milestones/M4.5.md §5.4): zone areas + difficulty bands baked in as
 * `__WORLD_GUIDE__` (shape `WorldGuide` of @ronnage/content-schema, built by `worldGuideOf`).
 * Null when the bundle predates M4.5 (no `balance.ui`); the client then shows no area banner and
 * neutral nameplates.
 */
function worldGuideOfBundle(bundle: ClientBundleView): WorldGuide | null {
  if (!bundle.zones || typeof bundle.balance?.ui !== 'object' || bundle.balance.ui === null) {
    return null;
  }
  // content-build validated the bundle (ZoneSchema areas, UiRulesSchema).
  return worldGuideOf(bundle as unknown as WorldGuideSource);
}

/**
 * M5 (docs/milestones/M5.md §5.4): item names, icons, slots, stats and rules plus rarity colours,
 * currency texts and bag size baked in as `__ITEM_CATALOG__` (shape `ItemCatalog` of
 * @ronnage/content-schema, built by `itemCatalogOf`). Null when the bundle predates M5.
 */
function itemCatalogOfBundle(bundle: ClientBundleView): ItemCatalog | null {
  const ui = bundle.balance?.ui as { rarity_colors?: unknown } | undefined;
  if (!bundle.items || !bundle.balance?.inventory || !ui?.rarity_colors) return null;
  // content-build validated the bundle (ItemSchema, BalanceSchema).
  return itemCatalogOf(bundle as unknown as ItemCatalogSource);
}

/**
 * M7 (docs/milestones/M7.md §9.1): the skill catalog baked in as `__SKILL_CATALOG__` (shape
 * `SkillCatalog` of @ronnage/content-schema, built by `skillCatalogOf`): names, icons, numbers for
 * the tooltips and the skill book, class skill lists, GCD and hotbar size. Null when the bundle
 * predates M7 (no `skills` / `balance.skills`); the client then shows the M4.8.1 bar.
 */
function skillCatalogOfBundle(bundle: ClientBundleView): SkillCatalog | null {
  if (!bundle.skills || typeof bundle.balance?.skills !== 'object' || !bundle.balance.skills) {
    return null;
  }
  // content-build validated the bundle (SkillSchema, ClassSchema.skills, SkillRulesSchema).
  return skillCatalogOf(bundle as unknown as SkillCatalogSource);
}

/**
 * M6 (docs/milestones/M6.md §4.1): the people of every zone, conversation distances and shop limits
 * baked in as `__NPC_GUIDE__` (shape `NpcGuide` of @ronnage/content-schema, built by `npcGuideOf`).
 * Null when the bundle predates M6.
 */
function npcGuideOfBundle(bundle: ClientBundleView): NpcGuide | null {
  if (!bundle.npcs || !bundle.zones || !bundle.appearance) return null;
  // content-build validated the bundle (NpcSchema, ZoneSchema, BalanceSchema).
  return npcGuideOf(bundle as unknown as NpcGuideSource);
}

/**
 * M4.3 (docs/milestones/M4.3.md §7.1): the client's render catalog, baked into the build as
 * `__RENDER_CATALOG__` (shape: `RenderCatalog` in src/render/assets/catalog.ts). Asset files are
 * served from `public/` (`<BASE_URL><file>?v=<sha8>`); the version query busts the immutable cache.
 * Null when the bundle predates M4.3.
 */
function renderCatalogOf(bundle: ClientBundleView): unknown {
  if (!bundle.assets || !bundle.appearance || !bundle.visuals) return null;
  const files = bundle.assets.files ?? {};
  // Planned entries (M4.3.1 placeholders) have no file: the client treats them as unknown ids
  // and keeps the procedural / M4.3 look for whatever references them.
  const assets = Object.fromEntries(
    Object.entries(files)
      .filter(([, entry]) => entry.planned !== true)
      .map(([id, entry]) => [
        id,
        {
          file: entry.file,
          v: entry.sha256.slice(0, 8),
          kind: entry.kind,
          bytes: entry.bytes,
          group: entry.group,
          ...(entry.clips ? { clips: entry.clips } : {}),
        },
      ]),
  );
  const classes = Object.fromEntries(
    Object.entries(bundle.classes ?? {}).map(([id, entry]) => [id, entry.appearance]),
  );
  return {
    assets,
    appearance: bundle.appearance,
    classes,
    visuals: bundle.visuals,
    // R2.2 (content-build validated the bundle, MobSchema).
    people: mobPeopleOf((bundle.mobs ?? {}) as Parameters<typeof mobPeopleOf>[0]),
    // P2.
    tenants: mobTenantsOf((bundle.mobs ?? {}) as Parameters<typeof mobTenantsOf>[0]),
  };
}

function bundlePathOf(env: Record<string, string>): string {
  return (
    env.RONNAGE_CONTENT_BUNDLE ??
    fileURLToPath(new URL('content/dist/content.bundle.json', repoRoot))
  );
}

function readBundleBytes(bundlePath: string): Buffer {
  try {
    return readFileSync(bundlePath);
  } catch {
    throw new Error(`Content bundle not found at ${bundlePath}. Run \`pnpm content:build\` first.`);
  }
}

function readBundle(bundlePath: string): ClientBundleView {
  return JSON.parse(readBundleBytes(bundlePath).toString('utf8')) as ClientBundleView;
}

/**
 * M6 (docs/milestones/M6.md §8.1): the join option `contentHash`, first 16 hex digits of the SHA-256
 * of the bytes of the bundle (the server computes the same in apps/server/src/content.ts).
 */
function contentHashOf(bundlePath: string): string {
  return createHash('sha256').update(readBundleBytes(bundlePath)).digest('hex').slice(0, 16);
}

/**
 * M6: emits `/content-hash.txt` (the hash and a newline) into the build, so E2E and the deploy
 * check can compare the client image with the server before players come back.
 */
function ronnageContentHash(hash: string): Plugin {
  return {
    name: 'ronnage-content-hash',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'content-hash.txt', source: `${hash}\n` });
    },
  };
}

/**
 * The client localises with the catalog compiled into the content bundle (`pnpm content:build`).
 * Only the i18n part is baked into the build; mob/item data stays on the server.
 */
function czechCatalogOf(bundle: ClientBundleView, bundlePath: string): Record<string, string> {
  const catalog = bundle.i18n?.cs;
  if (
    typeof catalog !== 'object' ||
    catalog === null ||
    !Object.values(catalog).every((value) => typeof value === 'string')
  ) {
    throw new Error(`Content bundle ${bundlePath} has no valid i18n.cs catalog.`);
  }
  return catalog as Record<string, string>;
}

/**
 * zone id -> scene (the zone's compiled map without the navigation grid). Zones without a map
 * are left out; the client draws its flat fallback ground for them. M6.2 (docs/milestones/M6.2.md
 * §10.1): the ground and biome run arrays travel as base64 varints (`packZoneScene`, decoded by
 * `render/zone-scenes.ts`), the height field is already base64.
 */
function zoneScenesOf(bundle: ClientBundleView): Record<string, PackedZoneScene> {
  const scenes: Record<string, PackedZoneScene> = {};
  const maps = bundle.maps ?? {};
  for (const [zoneId, zone] of Object.entries(bundle.zones ?? {}).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    if (typeof zone.map !== 'string') continue;
    const map = maps[zone.map];
    if (!map) throw new Error(`Zone ${zoneId} references unknown map ${zone.map}.`);
    // The client never receives the walkability grid (the server decides where one can walk).
    const { nav: _nav, ...scene } = map;
    scenes[zoneId] = packZoneScene(scene satisfies ZoneScene);
  }
  return scenes;
}

/**
 * M4.6 (ADR 0022 §5, docs/milestones/M4.6.md §7.3): zone id -> collision grid of the zone's map as
 * RLE runs (`ZoneMap.nav`). The client predicts keyboard steering with it (`collisionGridFromRuns`
 * of @ronnage/shared). This supersedes ADR 0007 §4 ("the client never receives the walkability
 * grid"): the map is public anyway. M6.2 (§10.1): the runs travel as base64 varints and each entry
 * names its map, so the world scene can find the grid of a scene (fill of blocked slopes, `zone-collision.ts`).
 */
function zoneCollisionsOf(bundle: ClientBundleView): Record<string, PackedZoneCollision> {
  const grids: Record<string, PackedZoneCollision> = {};
  const maps = bundle.maps ?? {};
  for (const [zoneId, zone] of Object.entries(bundle.zones ?? {}).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    if (typeof zone.map !== 'string') continue;
    const map = maps[zone.map];
    if (!map) throw new Error(`Zone ${zoneId} references unknown map ${zone.map}.`);
    grids[zoneId] = {
      mapId: map.id,
      cols: map.nav.cols,
      rows: map.nav.rows,
      cellSize: map.nav.cell_size_m,
      blockedRuns: packRuns(map.nav.blocked_runs),
    };
  }
  return grids;
}

const ZONE_COLLISION_ID = 'virtual:ronnage-zone-collision';
const RESOLVED_ZONE_COLLISION_ID = `\0${ZONE_COLLISION_ID}`;

/** Serves `virtual:ronnage-zone-collision` (`export default { [zoneId]: PackedZoneCollision }`), own chunk. */
function ronnageZoneCollision(bundlePath: string): Plugin {
  return {
    name: 'ronnage-zone-collision',
    resolveId(id) {
      return id === ZONE_COLLISION_ID ? RESOLVED_ZONE_COLLISION_ID : null;
    },
    load(id) {
      if (id !== RESOLVED_ZONE_COLLISION_ID) return null;
      this.addWatchFile(bundlePath);
      const grids = zoneCollisionsOf(readBundle(bundlePath));
      return `export default JSON.parse(${JSON.stringify(JSON.stringify(grids))});\n`;
    },
  };
}

const ZONE_SCENES_ID = 'virtual:ronnage-zone-scenes';
const RESOLVED_ZONE_SCENES_ID = `\0${ZONE_SCENES_ID}`;

/**
 * Serves `virtual:ronnage-zone-scenes` (`export default { [zoneId]: PackedZoneScene }`) from the content
 * bundle (ADR 0007 §4). The client imports it dynamically, so it becomes its own hashed chunk.
 */
function ronnageZoneScenes(bundlePath: string): Plugin {
  return {
    name: 'ronnage-zone-scenes',
    resolveId(id) {
      return id === ZONE_SCENES_ID ? RESOLVED_ZONE_SCENES_ID : null;
    },
    load(id) {
      if (id !== RESOLVED_ZONE_SCENES_ID) return null;
      // Re-read on every load so `pnpm content:build` during `vite dev` is picked up on reload.
      this.addWatchFile(bundlePath);
      const scenes = zoneScenesOf(readBundle(bundlePath));
      // JSON.parse of a string literal parses faster than an equivalent object literal.
      return `export default JSON.parse(${JSON.stringify(JSON.stringify(scenes))});\n`;
    },
  };
}

export default defineConfig(({ mode }) => {
  // RONNAGE_* from the shell or the repo-root .env (shared with docker compose and `pnpm dev`).
  // Config-only: nothing from here reaches client code except the `define`s below.
  const env = loadEnv(mode, fileURLToPath(repoRoot), 'RONNAGE_');
  // Same topology as production nginx: /ws/* -> server (prefix stripped, websockets),
  // /api/* -> server (path kept), /health -> server.
  const serverUrl = env.RONNAGE_SERVER_URL ?? 'http://127.0.0.1:2567';
  const bundlePath = bundlePathOf(env);
  const bundle = readBundle(bundlePath);
  const contentHash = contentHashOf(bundlePath);
  const shipped = Object.values(
    (bundle.assets as { files?: Record<string, { file: string; sha256?: string }> } | undefined)
      ?.files ?? {},
  );

  return {
    plugins: [
      ronnageZoneScenes(bundlePath),
      ronnageZoneCollision(bundlePath),
      ronnageQuests(bundlePath), // M6.1
      ronnageContentHash(contentHash),
    ],
    define: {
      __APP_VERSION__: JSON.stringify(version),
      // M6: join option `contentHash` (net/connection.ts).
      __CONTENT_HASH__: JSON.stringify(contentHash),
      __I18N_CATALOG_CS__: JSON.stringify(czechCatalogOf(bundle, bundlePath)),
      __AUDIO_MANIFEST__: JSON.stringify(withAudioVersions(bundle.audio ?? null, shipped)),
      __RENDER_CATALOG__: JSON.stringify(renderCatalogOf(bundle)),
      __WORLD_GUIDE__: JSON.stringify(worldGuideOfBundle(bundle)),
      // M5: item catalog (inventory panel, tooltips, loot labels).
      __ITEM_CATALOG__: JSON.stringify(itemCatalogOfBundle(bundle)),
      // M7: skill catalog (skill book, action bar, tooltips, effect icons).
      __SKILL_CATALOG__: JSON.stringify(skillCatalogOfBundle(bundle)),
      // M4.6: the first-steps guide (null for a bundle without it).
      __TUTORIAL__: JSON.stringify(bundle.tutorial ?? null),
      // M4.7: only the masking lists (`chat/chat-filter.ts`); `blocked` and `links` stay on the
      // server, so the build never ships the list of refused words (ChatMaskFilter).
      __CHAT_FILTER__: JSON.stringify(chatMaskFilterOfBundle(bundle)),
      __GM_CONTEXT_MUTE_MINUTES__: JSON.stringify(
        bundle.moderation?.gm?.context_mute_minutes ?? null,
      ),
      // M4.10: the admin menu (invasions, XP factor cap).
      __ADMIN_CATALOG__: JSON.stringify(adminCatalogOfBundle(bundle)),
      // R2.3: chains of events: steps, their places and objects, aftermaths ([] without any).
      __EVENT_GUIDE__: JSON.stringify(
        eventGuideOf(bundle.events as Parameters<typeof eventGuideOf>[0]),
      ),
      // R2.4: private fights and sets of clothes ([] without any).
      __ENCOUNTER_GUIDE__: JSON.stringify(
        encounterGuideOf(bundle.encounters as Parameters<typeof encounterGuideOf>[0]),
      ),
      // P1: the tide (null without one).
      __TIDE_GUIDE__: JSON.stringify(
        tideGuideOf(bundle as unknown as Parameters<typeof tideGuideOf>[0]),
      ),
      // P3: lamps and tidal creatures of the zones ({} without any).
      __SHOAL_GUIDE__: JSON.stringify(
        shoalGuideOf(bundle as unknown as Parameters<typeof shoalGuideOf>[0]),
      ),
      // V3: prices and numbers of the buckles, null while they are asleep (`activeBuckles` of @ronnage/shared cannot be loaded here).
      __BUCKLE_RULES__: JSON.stringify(
        bundle.balance?.buckles?.enabled ? bundle.balance.buckles : null,
      ),
      // D1: the numbers of „Družina“, null while it is asleep (`activeParty` of @ronnage/shared cannot be loaded here).
      __PARTY_RULES__: JSON.stringify(bundle.balance?.party?.enabled ? bundle.balance.party : null),
      // D2: who may go along and what he says, null while companions sleep.
      __COMPANION_GUIDE__: JSON.stringify(
        companionGuideOf(bundle as unknown as Parameters<typeof companionGuideOf>[0]),
      ),
      __GEAR_SETS__: JSON.stringify(bundle.sets ?? []),
      // R3: the answers of every class and the buttons they change (null without any).
      __BRANCH_GUIDE__: JSON.stringify(
        branchGuideOf(bundle.branches as Parameters<typeof branchGuideOf>[0]),
      ),
      __MARK_BLOWS__: JSON.stringify(
        markBlowsOf(bundle as unknown as Parameters<typeof markBlowsOf>[0]),
      ),
      // M6: people of the zones (figures, plates, maps, trade window limits).
      __NPC_GUIDE__: JSON.stringify(npcGuideOfBundle(bundle)),
      // M6.5: clips of the spoken greetings, null = nobody speaks.
      __VOICE_CATALOG__: JSON.stringify(
        withAudioVersions(voiceCatalogOf(bundle as unknown as VoiceCatalogSource), shipped),
      ),
    },
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      proxy: {
        '/ws': {
          target: serverUrl,
          ws: true,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/ws/, ''),
        },
        // HTTP API (auth, characters): forwarded unchanged; the server mounts it at /api.
        '/api': { target: serverUrl, changeOrigin: true },
        '/health': { target: serverUrl, changeOrigin: true },
      },
    },
    preview: {
      host: '127.0.0.1',
      port: 4173,
      strictPort: true,
    },
    build: {
      outDir: 'dist',
      // Source maps would publish the client source through the public entrypoint.
      sourcemap: false,
      // three.js alone is ~680 kB minified; it gets its own long-cacheable chunk. The app chunk
      // is ~630 kB since M4.5 (minimap, zone map, key bindings), ~700 kB with P1/M4.3.1; M4.6 adds
      // steering prediction and the first-steps guide (the collision grid is its own chunk), M4.7
      // the chat UI and the baked chat filter word lists; M5 the inventory panel, ground loot and
      // the baked item catalog; M4.8/M7 the action bar, the skill book, cast bars, effect rows and
      // the baked skill catalog (~920 kB with M5 + M7).
      chunkSizeWarningLimit: 1000,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'three', test: /node_modules[\\/]three[\\/]/ },
              // M6.3: the renderer passed 1 MB with the coast. The town kit and the landscape are
              // chunks of their own (loaded together, cached apart).
              { name: 'town', test: /src[\\/]render[\\/]town[\\/]/ },
              { name: 'landscape', test: /src[\\/]render[\\/](?:world|atmosphere)[\\/]/ },
            ],
          },
        },
      },
    },
  };
});
