/**
 * sim-runner scenario `chain` (R2.3, docs/milestones/R2.md §20.2): „Cizí oheň“ of the real content from the first smoke to what stays
 * after it. Every way through the chain is played by one warden, one mage, three and five, and the ways of the two who are alone
 * once more with a server that falls in every step and in the aftermath (chain-player.ts). P5: then the same with „Velká voda“, which begins and
 * ends with the sea. It is not one simulation but many
 * short ones, so the CLI runs it beside the others (`Scenario` holds exactly one).
 */
import { chainOf, type ContentBundle } from '@ronnage/content-schema';
import { FOREIGN_FIRE, HIGH_WATER, playChain, type ChainPlay, type Orders } from './chain-player';
import { ScenarioError } from './nav';

const WARDEN = 'class.warden';
const MAGE = 'class.rune_mage';

/** A way through the chain: what the players lose on purpose, and where they come. */
export interface ChainWay {
  name: string;
  orders: Orders;
  steps: readonly (readonly [step: string, outcome: 'success' | 'failure'])[];
  aftermath: string | null;
}
export const CHAIN_WAYS: readonly ChainWay[] = [
  {
    name: 'straight',
    orders: {},
    steps: [
      ['smoke', 'success'],
      ['trail', 'success'],
    ],
    aftermath: 'quiet_night',
  },
  {
    name: 'he got away',
    orders: { trail: 'lose' },
    steps: [
      ['smoke', 'success'],
      ['trail', 'failure'],
    ],
    aftermath: null,
  },
  {
    name: 'the longest',
    orders: { smoke: 'lose' },
    steps: [
      ['smoke', 'failure'],
      ['store', 'success'],
      ['trail', 'success'],
    ],
    aftermath: 'quiet_night',
  },
  {
    name: 'he got away from the store',
    orders: { smoke: 'lose', trail: 'lose' },
    steps: [
      ['smoke', 'failure'],
      ['store', 'success'],
      ['trail', 'failure'],
    ],
    aftermath: null,
  },
  {
    name: 'all lost',
    orders: { smoke: 'lose', store: 'lose' },
    steps: [
      ['smoke', 'failure'],
      ['store', 'failure'],
    ],
    aftermath: 'smother',
  },
];

/** P5: „Velká voda“: whoever lights the lamps holds the boat until the sea lifts it, whoever does not follows the track in the sand. */
export const HIGH_WATER_WAYS: readonly ChainWay[] = [
  {
    name: 'straight',
    orders: {},
    steps: [
      ['lamps', 'success'],
      ['stranded', 'success'],
    ],
    aftermath: 'calm_water',
  },
  {
    name: 'the boat is lost',
    orders: { stranded: 'lose' },
    steps: [
      ['lamps', 'success'],
      ['stranded', 'failure'],
    ],
    aftermath: 'murk',
  },
  {
    name: 'the track in the sand',
    orders: { lamps: 'lose' },
    steps: [
      ['lamps', 'failure'],
      ['dragged', 'success'],
    ],
    aftermath: 'calm_water',
  },
  {
    name: 'the sea took the track',
    orders: { lamps: 'lose', dragged: 'lose' },
    steps: [
      ['lamps', 'failure'],
      ['dragged', 'failure'],
    ],
    aftermath: 'murk',
  },
];
/** Hunts: whoever loses one on purpose stays away and has no part in it. */
const HUNTS = ['trail', 'dragged'];

export const CHAIN_PARTIES: Readonly<Record<string, readonly string[]>> = {
  'one warden': [WARDEN],
  'one mage': [MAGE],
  three: [WARDEN, MAGE, WARDEN],
  five: [WARDEN, MAGE, WARDEN, MAGE, WARDEN],
};
/** Level and gear of the shops of whoever plays the scenario: the middle of 15 to 18, the levels the chain is for. */
export const CHAIN_LEVEL = 17;
export const CHAIN_GEAR = 'highland';

interface PlayedChain {
  readonly chainId: string;
  /** In front of the names of its plays. */
  readonly title: string;
  readonly ways: readonly ChainWay[];
  readonly parties: Readonly<Record<string, readonly string[]>>;
  readonly level: number;
  readonly gear: 'highland' | 'beacon';
  /** Steps the server does not fall in: with a window of the tide the first one waits for the next, longer than the chain does. */
  readonly standsIn: number;
}
const PLAYED: readonly PlayedChain[] = [
  {
    ...{ chainId: FOREIGN_FIRE, title: '', ways: CHAIN_WAYS, parties: CHAIN_PARTIES },
    ...{ level: CHAIN_LEVEL, gear: CHAIN_GEAR, standsIn: 0 },
  },
  {
    ...{ chainId: HIGH_WATER, title: 'high water, ', ways: HIGH_WATER_WAYS },
    parties: { 'one warden': [WARDEN], 'one mage': [MAGE], three: [WARDEN, MAGE, WARDEN] },
    ...{ level: 20, gear: 'beacon', standsIn: 1 },
  },
];

/** What is wrong with a play (empty = it went its way, everybody was paid exactly what he earned). */
export function evaluatePlay(way: ChainWay, party: readonly string[], play: ChainPlay): string[] {
  const problems = [
    ...play.problems,
    ...play.violations.map(
      ({ tick, invariant, message }) => `tick ${tick} [${invariant}] ${message}`,
    ),
  ];
  const went = play.steps.map(({ step, outcome }) => `${step} ${outcome}`).join(', ');
  const wanted = way.steps.map(([step, outcome]) => `${step} ${outcome}`).join(', ');
  if (went !== wanted) problems.push(`went ${went || 'nowhere'} instead of ${wanted}`);
  if (play.aftermath !== way.aftermath) {
    problems.push(`left ${play.aftermath ?? 'nothing'} instead of ${way.aftermath ?? 'nothing'}`);
  }
  for (const [step, outcome] of way.steps) {
    const paid = play.rewards.filter((reward) => reward.step === step);
    // From the lost trail they stayed away: nobody had a part in it.
    const due = HUNTS.includes(step) && outcome === 'failure' ? 0 : party.length;
    if (paid.length !== due) problems.push(`${step}: ${paid.length} rewards for ${due} characters`);
    if (paid.some(({ partial }) => partial !== (outcome === 'failure'))) {
      problems.push(`${step}: a ${outcome} was paid like the other end`);
    }
  }
  return problems;
}

export interface ChainPlaySummary {
  name: string;
  play: ChainPlay;
  problems: string[];
}

/** All plays of the scenario, one after the other. Deterministic for a seed. P5: a chain the content does not have is left out, but not all of them. */
export function* chainPlays(content: ContentBundle, seed: number): Generator<ChainPlaySummary> {
  const known = PLAYED.filter(({ chainId }) => chainOf(content.events, chainId));
  if (known.length === 0) {
    throw new ScenarioError(`the content bundle has no chain ${FOREIGN_FIRE}`);
  }
  for (const chain of known) yield* playsOf(content, seed, chain);
}

function* playsOf(
  content: ContentBundle,
  seed: number,
  { chainId, gear, level, parties, standsIn, title, ways }: PlayedChain,
): Generator<ChainPlaySummary> {
  for (const restarts of [false, true]) {
    for (const [who, party] of Object.entries(parties)) {
      if (restarts && party.length > 1) continue;
      for (const way of ways) {
        const { orders } = way;
        const play = playChain({ content, party, level, gear, seed, orders, restarts, chainId });
        const problems = evaluatePlay(way, party, play);
        // One more life for every step it fell in, and one for what stays afterwards.
        const lives = 1 + way.steps.length - standsIn + (way.aftermath === null ? 0 : 1);
        if (restarts && play.lives !== lives) {
          problems.push(`${play.lives} simulations instead of ${lives}`);
        }
        const name = `${title}${who}, ${way.name}${restarts ? ', the server falls in every step' : ''}`;
        yield { name, play, problems };
      }
    }
  }
}

/** One line of a play for the CLI. */
export function formatChainPlay({ name, play }: ChainPlaySummary): string {
  const steps = play.steps.map(({ step, outcome, seconds, deaths, lowest }) => {
    const died = deaths > 0 ? `, ${deaths} deaths` : '';
    return `${step} ${outcome} ${seconds.toFixed(0)} s (health down to ${(100 * lowest).toFixed(0)} %${died})`;
  });
  const lives = play.lives > 1 ? `, ${play.lives} simulations` : '';
  return `${name}: ${steps.join(' -> ')} -> ${play.aftermath ?? 'pause'}; ${play.rewards.length} rewards, ${play.kills} kills${lives}`;
}
