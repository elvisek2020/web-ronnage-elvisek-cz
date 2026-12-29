/** Pure helpers of the scenario `companion` (D2, ADR 0100): places, limits and what the server said about the own companion. Unit tests: companion.test.ts. */
import { randomBytes, randomInt } from 'node:crypto';
import type {
  CompanionBodyMessage,
  CompanionFoodMessage,
  CompanionPebbleMessage,
  CompanionRejectedMessage,
  CompanionStateMessage,
} from '@ronnage/protocol';
import type { E2ePlayer } from './config';

/** Every message about the companion in arrival order; `ZoneClient.companion`. */
export interface CompanionLog {
  states: CompanionStateMessage[];
  bodies: CompanionBodyMessage[];
  pebbles: CompanionPebbleMessage[];
  foods: CompanionFoodMessage[];
  brought: number;
  refusals: CompanionRejectedMessage[];
}
export const freshCompanionLog = (): CompanionLog => ({
  states: [],
  bodies: [],
  pebbles: [],
  foods: [],
  brought: 0,
  refusals: [],
});

/** Whether anything but „you have nobody“ came: whoever has not finished his quest hears nothing else. */
export const hasHeard = ({
  states,
  bodies,
  pebbles,
  foods,
  brought,
  refusals,
}: CompanionLog): boolean =>
  states.some(({ own }) => own !== null) ||
  bodies.some(({ body }) => body !== null) ||
  pebbles.length + foods.length + refusals.length + brought > 0;

/** Checked against the YAML by companion.test.ts. */
export const COMPANION_CONTENT = {
  id: 'companion.tonik',
  tonik: { id: 'npc.runaway_tonik', x: 59, z: 125 },
  hedvika: { id: 'npc.innkeeper_hedvika', x: 66, z: 118.5 },
  quest: 'quest.somebody_along',
  /** In „Medová louka“ (54 to 108, 52 to 98), and the way there from the square. */
  meadow: { x: 88, z: 90 },
  level: 2,
  /** `follow.near_m`, `far_m` and `late_s` of `balance.companions`. */
  farM: 5,
  lateS: 12,
  /** The camp of `refuses` around (662, 990): 20 m from it he does not go along, from `outside` on he does. */
  camp: { refusal: 'camp', level: 20, x: 648, z: 1004, outside: { x: 648, z: 1026 } },
  /** From the meadow over the ford into the middle of the wolves (`QUEST_CONTENT.wolves`). */
  wolves: [
    { x: 114, z: 95 },
    { x: 190, z: 62 },
  ],
  /** A stone far away; the scenario writes into the database that A knows it. */
  stone: { id: 'kotvin', x: 508, z: 1299 },
} as const;

/** Limits (ms). */
export const COMPANION_LIMITS = {
  budget: 420_000,
  /** `companion` once a second. */
  pace: 1_100,
  /** From the whistle until he stands beside his friend: `late_s` and the way from where he turns up. */
  comes: 25_000,
  /** Until wolves have brought somebody of level 2 below 40 %. */
  beaten: 60_000,
  /** So long the room knows better than the database where somebody left (`RECENT_LEAVE_TTL_MS`). */
  forgotten: 32_000,
} as const;

/** Whoever plays when the server takes no guests, and the friend who joins the bond. */
export function freshCompanionPlayers(random: (n: number) => number = randomInt): {
  alone: E2ePlayer;
  friend: E2ePlayer;
} {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const tag = randomBytes(6).toString('hex');
  const player = (label: string, name: string): E2ePlayer => {
    let suffix = '';
    for (let i = 0; i < 7; i++) suffix += letters[random(letters.length)];
    return {
      label,
      email: `e2e-companion-${label.toLowerCase()}-${tag}@ronnage.test`,
      characterName: `${name}${suffix}`,
      classId: 'class.warden',
    };
  };
  return { alone: player('A', 'Samota'), friend: player('B', 'Kumpan') };
}
