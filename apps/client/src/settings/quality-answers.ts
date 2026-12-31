/**
 * The qualities nobody asks this device about any more: they were offered a way out of (`ui/quality-offer`, `ui/touch/slow-offer.ts`), or the
 * player chose them himself. Of the device, not of the account, like the quality.
 */
import { QUALITY_PRESETS, type QualityPreset } from './settings-schema';
import type { SettingsStorage, SettingsStore } from './settings-store';

/** Presets with commas. */
export const SLOW_OFFER_KEY = 'ronnage.slow.v1';

export function answeredQualities(storage: SettingsStorage | null): ReadonlySet<QualityPreset> {
  let stored: readonly string[] = [];
  try {
    stored = storage?.getItem(SLOW_OFFER_KEY)?.split(',') ?? [];
  } catch {
    // A closed storage remembers nothing.
  }
  return new Set(QUALITY_PRESETS.filter((one) => stored.includes(one)));
}

export function answerQualities(
  storage: SettingsStorage | null,
  more: Iterable<QualityPreset>,
): void {
  try {
    const all = new Set([...answeredQualities(storage), ...more]);
    storage?.setItem(SLOW_OFFER_KEY, [...all].join(','));
  } catch {
    // A full or closed storage: then it is once per visit.
  }
}

/** The button of the offer changes the quality now, not the player's own choice. */
let byOffer = false;

export function takeOfferedQuality(settings: SettingsStore, quality: QualityPreset): void {
  const now = settings.get();
  byOffer = true;
  try {
    settings.set({ ...now, graphics: { ...now.graphics, quality } });
  } finally {
    byOffer = false;
  }
}

/**
 * The store of this page, which also remembers every quality the player chooses, wherever he does (title screen, settings): it is not
 * questioned. `first` = what the device started on, `fingers` = a tablet keeps being asked about its own choice too.
 */
export function rememberChosenQuality(
  store: SettingsStore,
  storage: SettingsStorage | null,
  { first, fingers }: { readonly first: QualityPreset; readonly fingers: () => boolean },
): SettingsStore {
  const quality = () => store.get().graphics.quality;
  const chosen = () => {
    if (!fingers()) answerQualities(storage, [quality()]);
  };
  /** Runs what may change the quality in this tab; another tab remembers its own. */
  const watch = (change: () => void) => {
    const before = quality();
    change();
    if (!byOffer && quality() !== before) chosen();
  };
  // Chosen before anybody wrote that down: neither the first one nor what a button lowered it to.
  const answered = answeredQualities(storage);
  const known = QUALITY_PRESETS.slice(QUALITY_PRESETS.indexOf(quality()));
  if (quality() !== first && !known.some((one) => answered.has(one))) chosen();
  return {
    ...store,
    set: (next) => watch(() => store.set(next)),
    reset: () => watch(() => store.reset()),
  };
}
