/**
 * Which creature is heard, and which is not (docs/modules/client-creatures.md). Pure: time, chance and the playing are given. A wish waits
 * a moment for a free voice and is forgotten then, so nothing piles up behind a hidden page.
 */
import type { CreatureKind, CreatureSounds } from '@ronnage/content-schema';
import { distanceGain, pickVariant } from './sfx';
import type { FileSound, Point2 } from './types';

export type CreatureCall = 'notice' | 'hurt' | 'fall' | 'calm';

/** A creature as far as its voice goes. */
export interface Speaker {
  readonly id: number;
  readonly kind: CreatureKind;
  readonly scale: number;
  readonly strong: boolean;
}

interface Wish {
  readonly call: CreatureCall;
  readonly who: Speaker;
  readonly at: Point2;
  /** It is about the own character. */
  readonly own: boolean;
  readonly atMs: number;
}

export interface CreatureVoicesOptions {
  readonly sounds: CreatureSounds;
  /** No voice is louder: the volume of the ordinary hit. */
  readonly loudest: number;
  readonly random: () => number;
  /** How long it lasts (ms), null = it was not heard. */
  readonly play: (file: string, at: Point2, sound: FileSound) => number | null;
}

/** What matters more is heard first. */
const WEIGHT: Readonly<Record<CreatureCall, number>> = { fall: 3, notice: 2, hurt: 1, calm: 0 };

const between = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export class CreatureVoices {
  private wishes: Wish[] = [];
  /** When each voice that is heard ends, and whose it is. */
  private heard: { readonly id: number; readonly own: boolean; readonly endsMs: number }[] = [];
  /** `<kind> <call>` → when it was heard last, `<id> <call>` in the map of the creature. */
  private readonly kinds = new Map<string, number>();
  private readonly creatures = new Map<number, Map<CreatureCall, number>>();
  /** `<kind> <moment>` → its last clip. */
  private readonly last = new Map<string, string>();

  constructor(private readonly options: CreatureVoicesOptions) {}

  wish(call: CreatureCall, who: Speaker, at: Point2, own: boolean, nowMs: number): void {
    const { random, sounds } = this.options;
    if (random() >= sounds.rules[call].chance) return;
    this.wishes = this.wishes.filter((wish) => !this.late(wish, nowMs));
    // Whoever is beaten has nothing else to say.
    if (call === 'fall') this.wishes = this.wishes.filter((wish) => wish.who.id !== who.id);
    this.wishes.push({ call, who, at: { x: at.x, z: at.z }, own, atMs: nowMs });
  }

  /** Every frame: plays what may be heard now. */
  step(nowMs: number, listener: Point2 | null): void {
    if (this.wishes.length === 0) return;
    const { rules } = this.options.sounds;
    this.heard = this.heard.filter(({ endsMs }) => endsMs > nowMs);
    const near = this.wishes.flatMap((wish) => {
      if (!listener || this.late(wish, nowMs)) return [];
      const metres = Math.hypot(wish.at.x - listener.x, wish.at.z - listener.z);
      const gain = distanceGain(metres, {
        sfx_ref_distance_m: rules.ref_m,
        sfx_max_distance_m: this.reach(wish),
      });
      return gain === null ? [] : [{ wish, gain }];
    });
    const rank = ({ call, own, who }: Wish) => (who.strong ? 8 : 0) + (own ? 4 : 0) + WEIGHT[call];
    near.sort((a, b) => rank(b.wish) - rank(a.wish) || b.gain - a.gain);
    this.wishes = near.flatMap(({ wish }) => (this.tried(wish, nowMs) ? [] : [wish]));
  }

  /** The creature is out of sight. */
  gone(id: number): void {
    this.creatures.delete(id);
  }

  forget(): void {
    this.wishes = [];
    this.creatures.clear();
  }

  private late({ atMs, call }: Wish, nowMs: number): boolean {
    return nowMs - atMs > this.options.sounds.rules[call].late_ms;
  }

  private reach({ own, call }: Wish): number {
    const { max_m, others_max_m } = this.options.sounds.rules;
    return own || call === 'calm' ? max_m : others_max_m;
  }

  /** False = not yet, it waits. */
  private tried(wish: Wish, nowMs: number): boolean {
    const { at, call, who } = wish;
    const { play, sounds } = this.options;
    const { rules } = sounds;
    const { again_s, kind_gap_ms } = rules[call];
    const mine = this.creatures.get(who.id);
    if (nowMs - (mine?.get(call) ?? -Infinity) < again_s * 1000) return true;
    // One throat, one voice; only the last one breaks into another.
    if (call !== 'fall' && this.heard.some(({ id }) => id === who.id)) return false;
    const kindKey = `${who.kind} ${call}`;
    if (!who.strong && nowMs - (this.kinds.get(kindKey) ?? -Infinity) < kind_gap_ms) return false;
    const most = rules.max_voices + (who.strong ? rules.strong_voices : 0);
    if (this.heard.length >= most) return false;
    // The fights of the others leave a place for the own one.
    const own = wish.own || call === 'calm';
    if (!own && this.heard.filter((voice) => !voice.own).length >= rules.others_voices)
      return false;

    const files = this.filesOf(call, who);
    const file = this.chosen(files.key, files.list);
    const lastsMs = play(file, at, {
      volume: this.volumeOf(wish),
      rate: this.rateOf(who, files.deep),
      refM: rules.ref_m,
      maxM: this.reach(wish),
    });
    if (lastsMs === null) return true;
    this.last.set(files.key, file);
    this.kinds.set(kindKey, nowMs);
    this.creatures.set(who.id, (mine ?? new Map<CreatureCall, number>()).set(call, nowMs));
    this.heard.push({ id: who.id, own, endsMs: nowMs + lastsMs });
    return true;
  }

  private filesOf(call: CreatureCall, { kind, strong }: Speaker) {
    const kinds = this.options.sounds.kinds[kind];
    const own = !strong ? undefined : { notice: kinds.strong_notice, fall: kinds.strong_fall };
    const deep = call === 'notice' || call === 'fall' ? own?.[call] : undefined;
    return {
      key: `${kind} ${deep ? 'strong_' : ''}${call}`,
      list: deep ?? kinds[call],
      deep: deep !== undefined,
    };
  }

  /** Any of them but the one heard last. */
  private chosen(key: string, files: readonly string[]): string {
    const last = this.last.get(key);
    return pickVariant(
      files.filter((file) => file !== last),
      this.options.random,
    );
  }

  private rateOf({ scale }: Speaker, deep: boolean): number {
    const { random, sounds } = this.options;
    const { by_scale, max, min, spread, strong_scale } = sounds.rules.pitch;
    const size = deep ? scale / strong_scale : scale;
    return between(size ** -by_scale * (1 + (2 * random() - 1) * spread), min, max);
  }

  private volumeOf({ call, own, who }: Wish): number {
    const { loudest, sounds } = this.options;
    const { others_volume, volume_by_scale } = sounds.rules;
    const full = Math.min(loudest, sounds.rules[call].volume * who.scale ** volume_by_scale);
    return own || call === 'calm' ? full : full * others_volume;
  }
}
