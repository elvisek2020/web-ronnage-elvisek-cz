/**
 * Client audio manifest (M4.4, docs/milestones/M4.4.md §5, ADR 0013): `content/audio.yaml` maps
 * sound ids to files under `apps/client/public/audio/`. Only the client uses it (baked into the
 * build like the i18n catalog); the server ignores the bundle's `audio` part. The audio files
 * themselves come later (CC0 packs): a missing or undecodable file is silently skipped by the
 * client, so the manifest may name files that do not exist yet.
 */
import { z } from 'zod';
import { Positive, Probability, SkillId } from './common';

/** Music contexts, chosen by screen (title, lobby) or by location and combat in the world. */
export const MUSIC_CONTEXTS = ['title', 'lobby', 'town', 'field', 'combat'] as const;
export type MusicContext = (typeof MUSIC_CONTEXTS)[number];

/** Ambient loops, chosen by location in the world (none on the title screen and in the lobby). */
export const AMBIENT_IDS = ['town', 'field'] as const;
export type AmbientId = (typeof AMBIENT_IDS)[number];

/** One-shot sounds the client can trigger; every one needs a manifest entry. */
export const REQUIRED_SFX_IDS = [
  /** A swing that hit (any visible entity). */
  'hit',
  /** A critical hit. */
  'crit',
  /** A swing that missed. */
  'miss',
  /** A visible entity was killed (`combat_events.killed`). */
  'death',
  /** The own character died (`died`). */
  'player_death',
  /** Own level-up (`level_up`). */
  'level_up',
  'ui_click',
  'ui_hover',
  'menu_open',
  'menu_close',
  /** M6: a trade was committed (never before the `inventory_delta`). */
  'coins',
] as const;
/** Sounds of M6.1 (quests), M4.18 (`burn`: ground that hurts) and R2.1 (fights); the manifest may leave them out (silent). */
export const OPTIONAL_SFX_IDS = [
  'quest_accept',
  'quest_progress',
  'quest_complete',
  'quest_chapter',
  'burn',
  /** R2.1 fights: a mark begins to fill, stones or ash come down, a heavy creature runs past, a cast is broken. */
  'mark_warn',
  'stones_land',
  'ash_land',
  'charge',
  'cast_broken',
  /** R2.1: a shield took all of a blow, and the six new skills. */
  'absorb',
  'shield_knock',
  'hush',
  'sweep',
  'trap_lay',
  'trap_snap',
  'stance',
  'rune_shield',
  /** R2.2: a charge, a last blow, an oath, a jumping spark, a step through the air, singing stones, a bell, a cloud of soot. */
  'rush',
  'finisher',
  'oath',
  'chain',
  'step',
  'choir',
  'bell',
  'smoke',
  /** R2.4: an arch wakes, somebody goes through one, a fire rises, roars and goes out. */
  'gate_wake',
  'gate_open',
  'flame_rise',
  'flame_roar',
  'flame_out',
] as const;
export const SFX_IDS = [...REQUIRED_SFX_IDS, ...OPTIONAL_SFX_IDS] as const;
export type RequiredSfxId = (typeof REQUIRED_SFX_IDS)[number];
export type OptionalSfxId = (typeof OPTIONAL_SFX_IDS)[number];
export type SfxId = (typeof SFX_IDS)[number];

/**
 * M6.3 (docs/milestones/M6.3.md §2.5): location contexts beyond the required ones. The manifest may
 * leave them out; the client then uses `town` (music and ambient). `port` = the town of Kotvín.
 */
export const OPTIONAL_LOCATION_CONTEXTS = ['port'] as const;
export type OptionalLocationContext = (typeof OPTIONAL_LOCATION_CONTEXTS)[number];

/** Mixer buses below master that a one-shot can play on. */
export const SFX_BUSES = ['sfx', 'ui'] as const;
export type SfxBus = (typeof SFX_BUSES)[number];

/** Audio containers the manifest accepts (the browser decides what it can decode). */
export const AUDIO_FILE_EXTENSIONS = ['ogg', 'opus', 'mp3', 'm4a', 'wav', 'webm'] as const;

/**
 * Path relative to `apps/client/public/audio/` (served at `<BASE_URL>audio/<path>`): lower-case
 * snake/kebab segments separated by `/`, no `..`, no leading slash, one of the known extensions.
 */
export const AudioFilePath = z
  .string()
  .regex(
    new RegExp(
      `^(?:[a-z0-9]+(?:[_-][a-z0-9]+)*/)*[a-z0-9]+(?:[_-][a-z0-9]+)*\\.(?:${AUDIO_FILE_EXTENSIONS.join('|')})$`,
    ),
    'must be a relative path like "music/title.ogg" (lower-case, no "..")',
  );

/** A looping track (music or ambient). */
export const AudioLoopSchema = z.strictObject({
  file: AudioFilePath,
  /** Gain of this track before the bus volumes (0–1). */
  volume: Probability,
});
export type AudioLoop = z.output<typeof AudioLoopSchema>;

/** A one-shot sound; one of `files` is picked at random on every play (variation). */
export const SfxSchema = z.strictObject({
  files: z.array(AudioFilePath).min(1).max(8),
  volume: Probability,
  bus: z.enum(SFX_BUSES),
  /** M4.18: speed and pitch of the file (1 = as recorded), so one recording serves two purposes. */
  rate: z.number().min(0.25).max(4).optional(),
  /** R2.1: fetched some seconds after the entry into the world (`rules.late_load_s`), never on the first screen. */
  late: z.boolean().optional(),
});
export type SfxEntry = z.output<typeof SfxSchema>;

/** R2.1: sounds of one skill; a part without one keeps the ordinary sound (`hit`) or stays silent. */
export const SkillSoundsSchema = z.strictObject({
  /** Instead of `hit`, once for everybody it hits. */
  hit: z.enum(SFX_IDS).optional(),
  /** Its mark or trap appears (R2.2: a creature begins to cast what lays none), and strikes (or that cast is over, a step ends). */
  lay: z.enum(SFX_IDS).optional(),
  land: z.enum(SFX_IDS).optional(),
  /** Its shield closes round the own character (R2.2: or another good effect begins on it). */
  gain: z.enum(SFX_IDS).optional(),
});
export type SkillSounds = z.output<typeof SkillSoundsSchema>;
export type SkillSoundPart = keyof SkillSounds;

/** Mixing and selection rules (seconds and metres; no numbers in client code). */
export const AudioRulesSchema = z.strictObject({
  /** Crossfade between two music contexts. */
  crossfade_s: Positive,
  /** Combat music stays this long after the last own attack or hit. */
  combat_linger_s: Positive,
  /** Positional one-shots play at full volume up to this distance from the listener. */
  sfx_ref_distance_m: Positive,
  /** ...fade linearly to silence at this distance; farther ones are not played. */
  sfx_max_distance_m: Positive,
  /** At most this many simultaneous voices of one sfx id (a busy tick must not blast). */
  max_voices_per_sfx: z.number().int().min(1).max(16),
  /** Hysteresis: leaving the town needs this many metres beyond its bounds. */
  town_padding_m: Positive,
  /** Town = circle of this radius around the zone spawn when the map has no town walls. */
  town_fallback_radius_m: Positive,
  /** R2.1: so long after the entry into a zone the `late` sounds are fetched. */
  late_load_s: Positive.default(6),
});
export type AudioRules = z.output<typeof AudioRulesSchema>;

export const AudioManifestSchema = z
  .strictObject({
    rules: AudioRulesSchema,
    music: z.strictObject({
      ...(Object.fromEntries(MUSIC_CONTEXTS.map((id) => [id, AudioLoopSchema])) as Record<
        MusicContext,
        typeof AudioLoopSchema
      >),
      port: AudioLoopSchema.optional(),
    }),
    ambient: z.strictObject({
      ...(Object.fromEntries(AMBIENT_IDS.map((id) => [id, AudioLoopSchema])) as Record<
        AmbientId,
        typeof AudioLoopSchema
      >),
      port: AudioLoopSchema.optional(),
    }),
    sfx: z.strictObject({
      ...(Object.fromEntries(REQUIRED_SFX_IDS.map((id) => [id, SfxSchema])) as Record<
        RequiredSfxId,
        typeof SfxSchema
      >),
      ...(Object.fromEntries(OPTIONAL_SFX_IDS.map((id) => [id, SfxSchema.optional()])) as Record<
        OptionalSfxId,
        z.ZodOptional<typeof SfxSchema>
      >),
    }),
    /** R2.1: what single skills sound like. */
    skills: z.record(SkillId, SkillSoundsSchema).optional(),
  })
  .superRefine((manifest, ctx) => {
    if (manifest.rules.sfx_max_distance_m <= manifest.rules.sfx_ref_distance_m) {
      ctx.addIssue({
        code: 'custom',
        path: ['rules', 'sfx_max_distance_m'],
        message: 'must be greater than sfx_ref_distance_m',
      });
    }
    for (const [skill, sounds] of Object.entries(manifest.skills ?? {})) {
      for (const [part, id] of Object.entries(sounds)) {
        if (manifest.sfx[id]) continue;
        ctx.addIssue({
          code: 'custom',
          path: ['skills', skill, part],
          message: `the sound ${id} has no entry in sfx`,
        });
      }
    }
  });
export type AudioManifest = z.output<typeof AudioManifestSchema>;
