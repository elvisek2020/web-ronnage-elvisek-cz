/**
 * M6: the people of the world for the app (docs/milestones/M6.md §11, §17): one object between
 * `WorldView` and the dialogue and trade windows. It knows which click and which key mean talking; what
 * talking is (messages, windows) belongs to the conversation.
 */
import type { NpcLayer } from '../npc/contracts';
import { npcPortraitUrl } from '../npc/portraits';
import type { WalkerSource } from '../npc/walkers';
import type { WorldView } from './world-view';
import { PICK_IDS } from './pick-ids';

export interface NpcWorldOptions {
  /** Null without WebGL: nobody is ever picked or near. */
  world: Pick<
    WorldView,
    'npcs' | 'selfPose' | 'ownDropNear' | 'questObjectAtHand' | 'setNpcGate' | 'setTalk'
  > | null;
  /** The player may act in the world: in the world, alive, no modal overlay (map, menu, panels). */
  enabled(): boolean;
  /** A dialogue or trade window is open: no prompt, the key only picks up. */
  windowOpen(): boolean;
  /** Text of the key bound to `pickup` now, '' when unbound. */
  pickupKey(): string;
}

export interface NpcWorld {
  readonly layer: NpcLayer;
  /** The person behind a pick id, null when the id is no person. */
  personOf(entityId: number): string | null;
  /**
   * The person near enough for the key right now, null = nobody, or something of the player's own is nearer: a drop
   * in reach, a quest object at hand (M6.1).
   */
  atHand(): string | null;
  /** The conversation on screen, null = none: talking loop, faces the own character, plates hidden. */
  conversation(npcId: string | null): void;
  /** M6.5: where the people who walk are (feature `walkers`), null = everybody stands. */
  setWalkers(source: WalkerSource | null): void;
  /**
   * R2.3: a thing of another feature the key would use now (a fire, an arch, a bowl): like a quest object it comes before people. Returns
   * how to take it away.
   */
  addThingAtHand(source: () => boolean): () => void;
  /** Leaving the world: no conversation, no walk, no hover. */
  reset(): void;
}

/** What belongs to a person this near is loaded ahead (m): the portrait; the prompt shows from about half of it. */
export const NEAR_M = 14;

/** Nobody anywhere (no WebGL). */
const NOBODY: NpcLayer = {
  pickCandidates: () => [],
  positionOf: () => null,
  nearest: () => null,
  face: () => {},
  gesture: () => {},
  setTalking: () => {},
  setMarker: () => {},
  setTeaches: () => {},
  setWalkingTo: () => {},
  setHovered: () => {},
  setPlatesHidden: () => {},
  say: () => {},
  maySay: () => false,
};

export function attachNpcWorld(options: NpcWorldOptions): NpcWorld {
  const { world } = options;
  const layer: NpcLayer = world?.npcs ?? NOBODY;
  let talkingTo: string | null = null;
  const thingsAtHand = new Set<() => boolean>();
  const thingAtHand = () => [...thingsAtHand].some((source) => source());

  /** The own position when the key means more than picking up: no drop at hand, no window open. */
  const freeAt = () => {
    const self = world?.selfPose();
    if (!world || !self || options.windowOpen() || world.ownDropNear(self.x, self.z)) return null;
    return self;
  };
  /** The person the key talks to now. */
  const listener = (): string | null => {
    const self = freeAt();
    // M6.1: a quest object at hand comes first.
    if (!world || !self || world.questObjectAtHand() || thingAtHand()) return null;
    return world.npcs.nearest(self.x, self.z, world.npcs.promptRangeM);
  };

  /** M6.1: paintings of people near by, asked for before the talk opens. */
  const painted = new Set<string>();
  const loadPortrait = () => {
    const self = world?.selfPose();
    const npcId = self && world?.npcs.nearest(self.x, self.z, NEAR_M);
    if (!npcId || painted.has(npcId)) return;
    painted.add(npcId);
    const url = npcPortraitUrl(npcId);
    if (url !== null && typeof Image === 'function') new Image().src = url;
  };

  world?.setNpcGate({
    enabled: () => options.enabled(),
    promptKey: () => {
      loadPortrait();
      return listener() === null ? null : options.pickupKey();
    },
    objectKey: () => (options.enabled() && freeAt() ? options.pickupKey() : null),
  });

  const conversation = (npcId: string | null) => {
    if (npcId === talkingTo) return;
    if (talkingTo !== null) layer.setTalking(talkingTo, false);
    talkingTo = npcId;
    if (npcId !== null) layer.setTalking(npcId, true);
    layer.setPlatesHidden(npcId !== null);
    world?.setTalk(npcId);
  };

  return {
    layer,
    personOf: (entityId) => world?.npcs.idAt(PICK_IDS.person.indexOf(entityId)) ?? null,
    atHand: () => (options.enabled() ? listener() : null),
    conversation,
    setWalkers: (source) => world?.npcs.setWalkers(source),
    addThingAtHand(source) {
      thingsAtHand.add(source);
      return () => void thingsAtHand.delete(source);
    },
    reset() {
      conversation(null);
      layer.setWalkingTo(null);
      layer.setHovered(null);
    },
  };
}
