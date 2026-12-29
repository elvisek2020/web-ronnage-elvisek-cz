/**
 * M4.16 (ADR 0056, docs/milestones/M4.16.md §A): settings that follow the player instead of the
 * browser. `GET /api/settings` returns every stored section, `PUT /api/settings` stores the ones that
 * changed on this device; both Bearer. The newest change of a section wins, the map fog is merged.
 *
 * The server keeps `data` as it came (an object up to a size): the clients own its shape and check it
 * when they read it, so a newer client may store a newer `format` through an older server. A section
 * with a newer `format` is never replaced by an older one.
 *
 * FINAL CONTRACT (designer).
 */
import { z } from 'zod';

/** Sections of the account; the numbers are the byte limits of their JSON. */
export const ACCOUNT_SETTINGS_SECTIONS = {
  /** Key bindings, running, click attack, automatic pickup. */
  controls: 6 * 1024,
  camera: 512,
  /** What is shown: status box, compass, minimap, its rotation and zoom. */
  view: 512,
  /** Font size, bubbles, filter, sticky channel, collapsed panel. */
  chat: 512,
  /** Volume and mute of the five channels. A section of its own: clients without it go on as before. */
  audio: 512,
  /** Interface size and the performance monitor. */
  display: 256,
} as const;
export type AccountSettingsSection = keyof typeof ACCOUNT_SETTINGS_SECTIONS;

/** Sections of one character (the maps by zone: `{zones: {<zoneId>: …}}`). */
export const CHARACTER_SETTINGS_SECTIONS = {
  /** Progress of the first-steps guide. */
  tutorial: 2 * 1024,
  /** Pinned quests (`ronnage.quests.v1.*`). */
  tracking: 1024,
  /** Skills the player put under the right thumb of a touch screen (`ronnage.thumb.v1.*`). */
  thumb: 1024,
  /** Map pins. */
  pins: 1024,
  /** Explored fog: base64 bit sets, see `mergeFogData` of @ronnage/shared. */
  fog: 12 * 1024,
} as const;
export type CharacterSettingsSection = keyof typeof CHARACTER_SETTINGS_SECTIONS;

export type SettingsSectionName = AccountSettingsSection | CharacterSettingsSection;

export const ACCOUNT_SETTINGS_LIMITS = {
  /** JSON body of `PUT` (nginx allows 32 kB); the client splits a bigger change. */
  bodyLimitBytes: 24 * 1024,
  /** Most sections in one `PUT`. */
  maxSections: 16,
  maxFormat: 1000,
  /** A change older than this counts as this old (10 years: „unknown when“). */
  maxAgeMs: 10 * 365 * 24 * 3600 * 1000,
} as const;

const AccountSection = z.enum(
  Object.keys(ACCOUNT_SETTINGS_SECTIONS) as [AccountSettingsSection, ...AccountSettingsSection[]],
);
const CharacterSection = z.enum(
  Object.keys(CHARACTER_SETTINGS_SECTIONS) as [
    CharacterSettingsSection,
    ...CharacterSettingsSection[],
  ],
);
const Data = z.record(z.string(), z.unknown());
const Format = z.number().int().min(1).max(ACCOUNT_SETTINGS_LIMITS.maxFormat);

/** One changed section. */
const change = {
  /** Version of the shape of `data`, counted per section by the clients. */
  format: Format,
  /**
   * How long ago the player made the change, by the device's own clock (`Date.now() − changedAt`): so
   * a wrong clock of a device does not matter. The server turns it into its own time.
   */
  ageMs: z.number().int().min(0).max(ACCOUNT_SETTINGS_LIMITS.maxAgeMs),
  data: Data,
};
export const SettingsChangeSchema = z.union([
  z.strictObject({ section: AccountSection, ...change }),
  z.strictObject({ section: CharacterSection, characterId: z.uuid(), ...change }),
]);
export type SettingsChange = z.output<typeof SettingsChangeSchema>;

/** `PUT /api/settings`. A section over its byte limit → `400 invalid_request`. */
export const PutAccountSettingsRequestSchema = z.strictObject({
  sections: z.array(SettingsChangeSchema).min(1).max(ACCOUNT_SETTINGS_LIMITS.maxSections),
});
export type PutAccountSettingsRequest = z.output<typeof PutAccountSettingsRequestSchema>;

/** One stored section. */
export const StoredSettingsSectionSchema = z.object({
  /** An unknown name (a newer server) is ignored by the client. */
  section: z.string(),
  /** Only for the sections of a character. */
  characterId: z.uuid().optional(),
  format: Format,
  /** How long ago (ms) the stored change was made, at the moment of the answer. */
  ageMs: z.number().int().min(0),
  data: Data,
});
export type StoredSettingsSection = z.output<typeof StoredSettingsSectionSchema>;

/**
 * 200 of both methods. `GET`: everything stored for the account and its living characters. `PUT`: what
 * is stored now for each section of the request (the winner, or the merged fog); a section of a
 * character that is not (any more) one of the account is left out.
 */
export const AccountSettingsResponseSchema = z.object({
  sections: z.array(StoredSettingsSectionSchema),
});
export type AccountSettingsResponse = z.output<typeof AccountSettingsResponseSchema>;

export function isCharacterSection(section: string): section is CharacterSettingsSection {
  return Object.hasOwn(CHARACTER_SETTINGS_SECTIONS, section);
}
