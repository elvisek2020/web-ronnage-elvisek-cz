/**
 * Shape checks of the M4 progression messages (`progress`, `stats`, `xp_gain`, `level_up`). The
 * server is trusted, but a malformed message must never crash the client or poison the HUD.
 */
import type {
  AttributesView,
  LevelUpMessage,
  ProgressMessage,
  StatsMessage,
  XpGainMessage,
} from '@ronnage/protocol';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isLevel = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 1;
const isEntityId = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

/** Attribute keys in display order (labels `ui.stats.attr.<key>`). */
export const ATTRIBUTE_KEYS = [
  'str',
  'dex',
  'con',
  'int',
  'wis',
  'will',
] as const satisfies readonly (keyof AttributesView)[];

export function toProgress(value: unknown): ProgressMessage | null {
  if (!isRecord(value)) return null;
  const { level, xp, xpToNext, sp } = value;
  if (!isLevel(level) || !isCount(xp) || !isCount(xpToNext) || !isCount(sp)) return null;
  return { level, xp, xpToNext, sp };
}

function toAttributes(value: unknown): AttributesView | null {
  if (!isRecord(value)) return null;
  const attributes = {} as AttributesView;
  for (const key of ATTRIBUTE_KEYS) {
    const raw = value[key];
    if (!isCount(raw)) return null;
    attributes[key] = raw;
  }
  return attributes;
}

const STAT_NUMBERS = [
  'maxHp',
  'maxMp',
  'patk',
  'pdef',
  'matk',
  'mdef',
  'atkSpeed',
  'critChance',
  'attackRange',
] as const satisfies readonly (keyof StatsMessage)[];

export function toStats(value: unknown): StatsMessage | null {
  if (!isRecord(value) || !isLevel(value.level)) return null;
  const attributes = toAttributes(value.attributes);
  if (!attributes) return null;
  const numbers = {} as Record<(typeof STAT_NUMBERS)[number], number>;
  for (const key of STAT_NUMBERS) {
    const raw = value[key];
    if (!isCount(raw)) return null;
    numbers[key] = raw;
  }
  // A chance above 1 would render as more than 100 %.
  return {
    level: value.level,
    attributes,
    ...numbers,
    critChance: Math.min(numbers.critChance, 1),
  };
}

export function toXpGain(value: unknown): XpGainMessage | null {
  if (!isRecord(value)) return null;
  const { xp, sp, source } = value;
  if (!isCount(xp) || !isCount(sp)) return null;
  return { xp, sp, source: isEntityId(source) ? source : null };
}

export function toLevelUp(value: unknown): LevelUpMessage | null {
  if (!isRecord(value) || !isLevel(value.level)) return null;
  return { level: value.level };
}
