/**
 * M6: the people of the world for the app (docs/milestones/M6.md §11, §17): one object between
 * `WorldView` and the dialogue and trade windows. It knows which click and which key mean talking; what
 * talking is (messages, windows) stays with the app.
 */
import type { ClickedEntity } from '../input/click-intent';
import { npcIndexOfPickId, type NpcLayer } from '../npc/contracts';
import type { WorldView } from './world-view';

export interface NpcWorldOptions {
  /** Null without WebGL: nobody is ever picked or near. */
  world: Pick<WorldView, 'npcs' | 'selfPose' | 'ownDropNear' | 'setNpcGate' | 'setTalk'> | null;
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
   * to, else the server looks for a drop farther away.
   */
  pickupOrTalk(): void;
  /** The conversation on screen, null = none: talking loop, faces the own character, plates hidden. */
  conversation(npcId: string | null): void;
  /** Leaving the world: no conversation, no walk, no hover. */
  reset(): void;
}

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

  /** The person the key talks to now: nobody while a drop lies nearer to hand or a window is open. */
  const listener = (): string | null => {
    const self = world?.selfPose();
    if (!world || !self || options.windowOpen() || world.ownDropNear(self.x, self.z)) return null;
    return world.npcs.nearest(self.x, self.z, world.npcs.promptRangeM);
  };

  world?.setNpcGate({
    enabled: () => options.enabled(),
    promptKey: () => (listener() === null ? null : options.pickupKey()),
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
    pickupOrTalk() {
      const npcId = options.enabled() ? listener() : null;
      if (npcId === null) options.pickup();
      else options.talk(npcId);
    },
    conversation,
    reset() {
      conversation(null);
      layer.setWalkingTo(null);
      layer.setHovered(null);
    },
  };
}
