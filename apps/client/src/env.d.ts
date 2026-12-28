// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- a top-level import would turn this global declaration file into a module.
type RonnageAudioManifest = import('@ronnage/content-schema').AudioManifest;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageRenderCatalog = import('./render/assets/catalog').RenderCatalog;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageWorldGuide = import('@ronnage/content-schema').WorldGuide;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageTutorial = import('@ronnage/content-schema').Tutorial;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageSkillCatalog = import('@ronnage/content-schema').SkillCatalog;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageChatFilter = import('@ronnage/shared').ChatMaskFilter;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageItemCatalog = import('@ronnage/content-schema').ItemCatalog;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageAdminCatalog = import('@ronnage/content-schema').AdminCatalog;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageEventChainGuide = import('@ronnage/content-schema').EventChainGuide;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageEncounterGuide = import('@ronnage/content-schema').EncounterGuide;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageTideGuide = import('@ronnage/content-schema').TideGuide;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageShoalGuide = import('./shoals/shoal-guide-build').ShoalGuide;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageBuckleRules = import('@ronnage/content-schema').BuckleRules;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnagePartyRules = import('@ronnage/content-schema').PartyRules;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageCompanionGuide = import('@ronnage/content-schema').CompanionGuide;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageGearSet = import('@ronnage/content-schema').GearSet;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageBranchGuide = import('@ronnage/content-schema').BranchGuide;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageMarkBlows = import('./answers/mark-blows-build').MarkBlows;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageNpcGuide = import('@ronnage/content-schema').NpcGuide;
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- see above.
type RonnageVoiceCatalog = import('@ronnage/content-schema').VoiceCatalog;

/** Injected by Vite `define` from /version.json (CalVer RRRRMMDD.HHMM). */
declare const __APP_VERSION__: string;

/**
 * M6 (docs/milestones/M6.md §8.1): first 16 hex digits of the SHA-256 of the content bundle this
 * client was built from; sent as the join option `contentHash` (net/connection.ts).
 */
declare const __CONTENT_HASH__: string;

/**
 * Injected by Vite `define` from the content bundle (`bundle.i18n.cs`): flat map of dotted
 * i18n key -> ICU MessageFormat string.
 */
declare const __I18N_CATALOG_CS__: Readonly<Record<string, string>>;

/**
 * Injected by Vite `define` from the content bundle (`bundle.audio`, content/audio.yaml, M4.4);
 * null when the bundle has no audio part. Read it through `audio/manifest.ts`.
 */
declare const __AUDIO_MANIFEST__: RonnageAudioManifest | null;

/**
 * Injected by Vite `define` from the content bundle (M4.3: assets, appearance, class visuals,
 * render mapping); null for a bundle without them. Read it through `render/assets/catalog.ts`.
 */
declare const __RENDER_CATALOG__: RonnageRenderCatalog | null;

/**
 * M4.5: zone areas and difficulty bands from the content bundle (`worldGuideOf`, vite.config.ts);
 * null for a bundle without them. Read it through `world-guide.ts` (`bakedWorldGuide`).
 */
declare const __WORLD_GUIDE__: RonnageWorldGuide | null;

/**
 * M7: the skill catalog from the content bundle (`skillCatalogOf`, vite.config.ts); null for a
 * bundle without skills. Read it through `skills/catalog.ts` (`bakedSkillCatalog`).
 */
declare const __SKILL_CATALOG__: RonnageSkillCatalog | null;

/**
 * M4.6: the first-steps guide from the content bundle (content/tutorial.yaml); null for a bundle
 * without it. Read it through `ui/tutorial` (`bakedTutorial`).
 */
declare const __TUTORIAL__: RonnageTutorial | null;

/**
 * M4.7: the masking part of the chat filter (`leet`, `profanity`, `allow` of
 * `bundle.moderation.filter`, content/moderation.yaml; never `blocked` or `links`) for the
 * optional profanity masking; null for a bundle without the part. Read it through
 * `chat/chat-filter.ts` (`bakedChatFilter`).
 */
declare const __CHAT_FILTER__: RonnageChatFilter | null;

/**
 * M4.7: minutes of the GM quick mute in the chat name context menu
 * (`bundle.moderation.gm.context_mute_minutes`); null for a bundle without the part. Read it
 * through `chat/chat-filter.ts` (`bakedContextMuteMinutes`).
 */
declare const __GM_CONTEXT_MUTE_MINUTES__: number | null;

/**
 * M5: the item catalog from the content bundle (`itemCatalogOf`, vite.config.ts); null for a
 * bundle without items/inventory rules. Read it through `inventory/item-catalog.ts`
 * (`bakedItemCatalog`).
 */
declare const __ITEM_CATALOG__: RonnageItemCatalog | null;

/**
 * M4.10: what the admin menu „Správa hry“ needs from content (`adminCatalogOf`, vite.config.ts):
 * invasion ids and names, the XP factor cap. Read it through `admin/admin-catalog.ts`
 * (`bakedAdminCatalog`).
 */
declare const __ADMIN_CATALOG__: RonnageAdminCatalog | null;

/**
 * R2.3: the chains of events (`eventGuideOf`, vite.config.ts): steps with their place, words and object, aftermaths. Read it
 * through `events/event-guide.ts` (`bakedEventGuide`).
 */
declare const __EVENT_GUIDE__: RonnageEventChainGuide[];

/**
 * R2.4: private fights (`encounterGuideOf`, vite.config.ts): places, names and phases. Read it through
 * `encounters/encounter-guide.ts` (`bakedEncounterGuide`).
 */
declare const __ENCOUNTER_GUIDE__: RonnageEncounterGuide[];

/**
 * P1: the tide of the zones and what its water does (`tideGuideOf`, vite.config.ts); null without one. Read it through
 * `tide/tide-now.ts` (`bakedTideGuide`).
 */
declare const __TIDE_GUIDE__: RonnageTideGuide | null;

/** P3: lamps and tidal creatures by zone (`shoalGuideOf`, vite.config.ts). Read it through `shoals/shoal-guide.ts` (`bakedShoalGuide`). */
declare const __SHOAL_GUIDE__: RonnageShoalGuide;

/** R2.4: sets of clothes (`bundle.sets`, content/sets.yaml). Read it through `inventory/gear-sets.ts` (`bakedGearSets`). */
declare const __GEAR_SETS__: RonnageGearSet[];

/** V3: prices and numbers of the buckles, null while they are asleep. Read it through `buckles/buckle-rules.ts` (`bakedBuckleRules`). */
declare const __BUCKLE_RULES__: RonnageBuckleRules | null;

/** D1: the numbers of „Družina“, null while it is asleep. Read it through `party/party-rules.ts` (`bakedPartyRules`). */
declare const __PARTY_RULES__: RonnagePartyRules | null;

/** D2: who may go along and what he says (`companionGuideOf`, vite.config.ts), null while companions sleep. Read it through `companions/companion-guide.ts`. */
declare const __COMPANION_GUIDE__: RonnageCompanionGuide | null;

/**
 * R3: the two answers of every class and the buttons they change (`branchGuideOf`, vite.config.ts); null without content/branches.yaml. Read it
 * through `answers/branch-guide.ts` (`bakedBranchGuide`).
 */
declare const __BRANCH_GUIDE__: RonnageBranchGuide | null;

/** R3: how hard the marks of the creatures strike (`markBlowsOf`, vite.config.ts). Read it through `answers/mark-blows.ts` (`bakedMarkBlows`). */
declare const __MARK_BLOWS__: RonnageMarkBlows;

/**
 * M6: people of every zone, conversation distances and shop limits (`npcGuideOf`, vite.config.ts);
 * null for a bundle without them. Read it through `npc/npc-guide.ts` (`bakedNpcGuide`).
 */
declare const __NPC_GUIDE__: RonnageNpcGuide | null;

/**
 * M6.5: clips of the spoken greetings (`voiceCatalogOf`, vite.config.ts); null when nobody speaks. Read it through
 * `voice/catalog.ts` (`bakedVoiceCatalog`).
 */
declare const __VOICE_CATALOG__: RonnageVoiceCatalog | null;

/**
 * Zone scenes compiled from the content bundle by the `ronnageZoneScenes()` Vite plugin
 * (zone id -> map without the navigation grid). Import it dynamically (own chunk). M6.2: the run
 * arrays are packed (`render/scene-codec.ts`); read it through `render/zone-scenes.ts`.
 */
declare module 'virtual:ronnage-zone-scenes' {
  import type { PackedZoneScene } from './render/scene-codec';

  const scenes: Readonly<Record<string, PackedZoneScene>>;
  export default scenes;
}

/**
 * M4.6 (ADR 0022): collision grids of the zones' maps, compiled from the content bundle by the
 * `ronnageZoneCollision()` Vite plugin (zone id -> grid). Import it dynamically (own chunk) and read
 * it through `render/zone-collision.ts`. M6.2: the blocked runs are packed (`scene-codec.ts`) and
 * every entry names its map.
 */
declare module 'virtual:ronnage-zone-collision' {
  import type { PackedZoneCollision } from './render/scene-codec';

  const grids: Readonly<Record<string, PackedZoneCollision>>;
  export default grids;
}
