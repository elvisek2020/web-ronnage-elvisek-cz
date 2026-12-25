/** The action bar (M7, ADR 0032): `ZoneBar` behind the host. */
import type { StoredHotbar } from '../../characters/hotbars';
import { loggableError } from '../../logger';
import { defineServerFeature } from '../../rooms/host/room-host';
import { HOTBAR_STORE, STORES } from '../../rooms/host/tokens';
import { ZoneBar } from './zone-bar';

export const barFeature = defineServerFeature<StoredHotbar>({
  id: 'bar',
  // Before the others: it left the room (R2.1) and keeps its old place, its rows are read first.
  after: ['inventory'],
  stores: [HOTBAR_STORE],
  async load({ stores, log }, { character }) {
    try {
      return await stores.get(HOTBAR_STORE).load(character.id);
    } catch (err) {
      log.error(
        { err: loggableError(err), characterId: character.id },
        'zone join: loading the hotbar failed, using the default bar',
      );
      return null;
    }
  },
  room(ctx) {
    const bar = new ZoneBar(ctx, ctx.use(STORES).get(HOTBAR_STORE));
    return {
      subscribe: () => bar.subscribe(),
      messages: { hotbar_set: (entity, message) => bar.set(entity, message) },
      // A quick rejoin must not read the rows before the last change is in them.
      idle: (characterId) => bar.idle(characterId),
      stageJoin: (characterId, stored) => bar.stageJoin(characterId, stored),
      spawned: (characterId, entity) => bar.spawned(characterId, entity),
      joinState: ({ entity }) => bar.owe(entity),
      ownerState: ({ entity, client }) => bar.sendDue(entity, client),
      left: (_characterId, entity) => bar.left(entity),
      autosave: () => bar.retry(),
      settle: () => bar.settled(),
    };
  },
});
