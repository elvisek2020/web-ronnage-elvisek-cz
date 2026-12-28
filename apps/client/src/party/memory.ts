/**
 * D1b: with whom this character was together, kept on this device, because a restart of the server ends every bond (docs/milestones/D1.md §4.6). Two who name
 * each other within ten minutes are together again without a card. Real time (`Date.now()`): it outlives the page.
 */
import { PARTY_WIRE_LIMITS } from '@ronnage/protocol';
import { z } from 'zod';

const RecordSchema = z.object({
  names: z
    .array(z.string().min(1).max(64))
    .min(1)
    .max(PARTY_WIRE_LIMITS.maxMembers - 1),
  at: z.number(),
});

/** So often the time of a running bond is written down (ms). */
const KEEP_EVERY_MS = 60_000;

export class PartyMemory {
  private readonly key: string;
  private written = '';
  private writtenAtMs = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null,
    characterId: string,
    private readonly rememberMs: number,
  ) {
    this.key = `ronnage.party.v1.${characterId}`;
  }

  /** While together; cheap, writes only a change and once a minute. */
  keep(names: readonly string[], now: number): void {
    if (names.length === 0) return;
    const known = names.join('\n');
    if (known === this.written && now - this.writtenAtMs < KEEP_EVERY_MS) return;
    this.written = known;
    this.writtenAtMs = now;
    this.write(JSON.stringify({ names, at: now }));
  }

  /** The bond ended by the will of somebody: nobody is asked for again. */
  forget(): void {
    if (this.read() === null) return;
    this.written = '';
    this.write('null');
  }

  /** The names to ask for again, null = none, or it is too long ago. */
  recall(now: number): readonly string[] | null {
    const record = this.read();
    return record && Math.abs(now - record.at) <= this.rememberMs ? record.names : null;
  }

  private read(): z.output<typeof RecordSchema> | null {
    try {
      const text = this.storage?.getItem(this.key);
      return text ? (RecordSchema.safeParse(JSON.parse(text)).data ?? null) : null;
    } catch {
      return null;
    }
  }

  private write(text: string): void {
    try {
      this.storage?.setItem(this.key, text);
    } catch {
      // A full or closed storage: they invite each other again.
    }
  }
}
