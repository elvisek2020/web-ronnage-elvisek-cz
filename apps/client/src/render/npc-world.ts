/**
 * M6: the people of the world for the app (docs/milestones/M6.md §11, §17): one object between
 * `WorldView` and the dialogue and trade windows. It knows which click and which key mean talking; what
 * talking is (messages, windows) stays with the app.
 */
import type { ClickedEntity } from '../input/click-intent';
import { npcIndexOfPickId, type NpcLayer } from '../npc/contracts';
import { npcPortraitUrl } from '../npc/portraits';
import type { WorldView } from './world-view';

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
  /** Sends `npc_interact` (left click, right click and the key all end here). */
  talk(npcId: string): void;
  /** Sends `loot_pickup_nearest`. */
  pickup(): void;
  /** Text of the key bound to `pickup` now, '' when unbound. */
  pickupKey(): string;
}

export interface NpcWorld {
  readonly layer: NpcLayer;
  /** The person behind a pick id, null when the id is no person. */
  classify(entityId: number): ClickedEntity | null;
  /** True = the id was a person and `talk` was called. */
  interact(entityId: number): boolean;
  /**
   * Key `G`: an own drop in reach is picked up, else the nearest person in prompt range is talked
   * to (M6.1: the app asks for a quest object at hand before it), else the server looks for a drop farther away.
   */
  /** `otherwise` (M6.1): asked before the plain pickup when no person is at hand; true = it did something. */
  pickupOrTalk(otherwise?: () => boolean): void;
  /** A person is near enough for the key right now (and nothing of the player's own is nearer). */
  personAtHand(): boolean;
  /** The conversation on screen, null = none: talking loop, faces the own character, plates hidden. */
  conversation(npcId: string | null): void;
  /** Leaving the world: no conversation, no walk, no hover. */
  reset(): void;
}

/** The portrait of a person this near is loaded ahead (m); the prompt shows from about half of it. */
const PORTRAIT_AHEAD_M = 14;

/** Nobody anywhere (no WebGL). */
const NOBODY: NpcLayer = {
  pickCandidates: () => [],
  positionOf: () => null,
  nearest: () => null,
  face: () => {},
  gesture: () => {},
  setTalking: () => {},
  setMarker: () => {},
  setWalkingTo: () => {},
  setHovered: () => {},
  setPlatesHidden: () => {},
};

export function attachNpcWorld(options: NpcWorldOptions): NpcWorld {
  const { world } = options;
  const layer: NpcLayer = world?.npcs ?? NOBODY;
  let talkingTo: string | null = null;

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
    if (!world || !self || world.questObjectAtHand()) return null;
    return world.npcs.nearest(self.x, self.z, world.npcs.promptRangeM);
  };

  /** M6.1: paintings of people near by, asked for before the talk opens. */
  const painted = new Set<string>();
  const loadPortrait = () => {
    const self = world?.selfPose();
    const npcId = self && world?.npcs.nearest(self.x, self.z, PORTRAIT_AHEAD_M);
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

  const idOf = (entityId: number) => world?.npcs.idAt(npcIndexOfPickId(entityId)) ?? null;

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
    classify: (entityId) =>
      idOf(entityId) === null ? null : { id: entityId, kind: 'npc', dead: false },
    interact(entityId) {
      const npcId = idOf(entityId);
      if (npcId === null) return false;
      options.talk(npcId);
      return true;
    },
    pickupOrTalk(otherwise) {
      const npcId = options.enabled() ? listener() : null;
      if (npcId !== null) options.talk(npcId);
      else if (otherwise?.() !== true) options.pickup();
    },
    personAtHand: () => options.enabled() && listener() !== null,
    conversation,
    reset() {
      conversation(null);
      layer.setWalkingTo(null);
      layer.setHovered(null);
    },
  };
}
