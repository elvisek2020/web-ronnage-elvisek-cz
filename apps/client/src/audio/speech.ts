/**
 * Spoken clips (M6.5, ADR 0086, docs/modules/client-voice.md): one voice at a time over music and surroundings that step
 * back. What cannot be heard is neither played nor downloaded.
 */
import type { VoiceRules } from '@ronnage/content-schema';
import type { AudioEngine, Clip } from './engine';

export class Speech {
  private current: Clip | null = null;
  /** Raised by everything that ends a voice, so a clip still loading never starts after it. */
  private generation = 0;
  /** The generation of a clip that is still loading and will be played. */
  private asked = -1;
  /** Audio clock: the voice that was cut off is silent from then on. */
  private silentAtS = 0;
  private wanted: readonly string[] = [];
  /** Decoded clips, the one not used for longest first. */
  private readonly kept = new Set<string>();

  constructor(
    private readonly engine: AudioEngine,
    private readonly rules: VoiceRules,
    private readonly now: () => number,
  ) {}

  /** Clips that may be asked for soon; they replace the ones before. */
  prepare(files: readonly string[]): void {
    this.wanted = files;
    if (this.engine.audible('voice')) for (const file of files) void this.load(file);
  }

  /** The volumes or the state of the sound changed. */
  soundChanged(): void {
    if (this.engine.audible('voice')) this.prepare(this.wanted);
    else this.hush();
  }

  /** Somebody speaks, or is about to. */
  get speaking(): boolean {
    return this.current !== null || this.asked === this.generation;
  }

  /** Cuts off who speaks and plays `file`; false = it was not heard. */
  async speak(file: string): Promise<boolean> {
    this.hush();
    if (!this.engine.audible('voice')) return false;
    const { generation } = this;
    const askedAt = this.now();
    this.asked = generation;
    await this.load(file);
    if (this.asked === generation) this.asked = -1;
    if (generation !== this.generation || this.now() - askedAt > this.rules.max_wait_ms) {
      return false;
    }
    const clip = this.engine.playClip(file, this.rules.volume, this.silentAtS, () => {
      if (this.current === clip) this.quiet();
    });
    if (!clip) return false;
    this.current = clip;
    this.engine.duck(this.rules.duck, this.rules.duck.in_ms / 1000);
    return true;
  }

  /** Whoever speaks, or is about to, stops. True = `speak` had promised a voice, but it had not begun yet. */
  hush(): boolean {
    this.generation += 1;
    if (!this.current) return false;
    // The clock of a held sound stands still: a fade would be heard when it comes back, minutes later.
    const fadeS = this.engine.state === 'running' ? this.rules.fade_ms / 1000 : 0;
    const begun = this.current.stop(fadeS);
    if (begun) this.silentAtS = (this.engine.clock ?? 0) + fadeS;
    this.quiet();
    return !begun;
  }

  /** The engine has a new context: what played is gone with the old one. */
  reset(): void {
    this.generation += 1;
    this.current = null;
    this.silentAtS = 0;
  }

  private quiet(): void {
    this.current = null;
    this.engine.duck({ music: 1, ambient: 1 }, this.rules.duck.out_ms / 1000);
  }

  /** Loads a clip and lets go of the oldest beyond `keep_clips`. */
  private async load(file: string): Promise<void> {
    if (!(await this.engine.load(file))) return;
    this.kept.delete(file);
    this.kept.add(file);
    for (const oldest of this.kept) {
      if (this.kept.size <= this.rules.keep_clips) break;
      this.kept.delete(oldest);
      this.engine.release(oldest);
    }
  }
}
