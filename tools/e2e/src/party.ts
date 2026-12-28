/** Pure helpers of the scenario `party` (D1, ADR 0099): fresh identities, places and the last word of the server about a bond. Unit tests: party.test.ts. */
import { randomBytes, randomInt } from 'node:crypto';
import type {
  PartyCalledMessage,
  PartyInvitedMessage,
  PartyListMessage,
  PartyLootMessage,
  PartyMember,
  PartyRejectedMessage,
  PartyStateMessage,
} from '@ronnage/protocol';
import type { E2ePlayer } from './config';

/** Every message of „Družina“ in arrival order; `ZoneClient.party`. */
export interface PartyLog {
  states: PartyStateMessage[];
  cards: PartyInvitedMessage[];
  lists: PartyListMessage[];
  calls: PartyCalledMessage[];
  loot: PartyLootMessage[];
  refusals: PartyRejectedMessage[];
}
export const freshPartyLog = (): PartyLog => ({
  states: [],
  cards: [],
  lists: [],
  calls: [],
  loot: [],
  refusals: [],
});

/** How many messages of any kind it holds: nobody outside a bond ever gets one unasked. */
export const heardOf = (log: PartyLog): number =>
  Object.values(log).reduce<number>((sum, { length }: readonly unknown[]) => sum + length, 0);

/** = `PLAY_POINTS.meadow`; not imported, `zone.ts` imports this file. */
const MEADOW = { x: 83, z: 76 };

export const PARTY_CONTENT = {
  /** The stone everybody knows, x and z of content/zones/greenhollow.yaml. */
  stone: { id: 'lipovec', x: 70, z: 128 },
  /** `balance.party.meet.channel_s`. */
  channelS: 8,
  levels: { strong: 6, weak: 2 },
  places: {
    strong: MEADOW,
    weak: { x: MEADOW.x + 2, z: MEADOW.z },
    /** In sight of both. */
    stranger: { x: MEADOW.x, z: MEADOW.z + 6 },
  },
} as const;

/** Limits (ms unless noted). */
export const PARTY_LIMITS = {
  budget: 240_000,
  /** Between two requests of one kind: the room takes one a second. */
  pace: 1_100,
  /** One creature, both strike it. */
  fight: 60_000,
  /** Creatures to try until both had a hand in one: a strong blow may end it before the other one struck. */
  maxKills: 6,
  /** How long to make sure that somebody hears nothing. */
  silence: 3_000,
} as const;

/** Three fresh identities on the reserved `.test` domain: two friends and somebody who stands beside them. */
export function freshPartyPlayers(random: (n: number) => number = randomInt): {
  strong: E2ePlayer;
  weak: E2ePlayer;
  stranger: E2ePlayer;
} {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const tag = randomBytes(6).toString('hex');
  const player = (label: string, name: string, classId: string): E2ePlayer => {
    let suffix = '';
    for (let i = 0; i < 8; i++) suffix += letters[random(letters.length)];
    return {
      label,
      email: `e2e-party-${label.toLowerCase()}-${tag}@ronnage.test`,
      characterName: `${name}${suffix}`,
      classId,
    };
  };
  return {
    strong: player('A', 'Parta', 'class.warden'),
    weak: player('B', 'Kumpan', 'class.rune_mage'),
    stranger: player('C', 'Cizinec', 'class.warden'),
  };
}

/** The bond as a client knows it now, null = none. */
export const bondOf = ({ states }: PartyLog): PartyStateMessage | null => {
  const last = states.at(-1);
  return last?.own ? last : null;
};

/** The one member of that name, undefined = he is not in it. */
export const memberNamed = (log: PartyLog, name: string): PartyMember | undefined =>
  bondOf(log)?.members.find((member) => member.name === name);
