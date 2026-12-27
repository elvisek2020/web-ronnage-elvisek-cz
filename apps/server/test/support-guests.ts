/** G1 (ADR 0098): a small `content.guests` for tests of the server; the real one is content/guests.yaml. */
import type { GuestsContent } from '@ronnage/content-schema';

export const TEST_GUESTS: GuestsContent = {
  names: { prefix: 'Host', adjectives: ['Tichý', 'Ranní', 'Rudý'], nouns: ['Rys', 'Kos', 'Dub'] },
  kept_max: 5,
  idle_s: 900,
  novice_keep_days: 3,
  ledger: { burst: 20, per_s: 0.1 },
};
