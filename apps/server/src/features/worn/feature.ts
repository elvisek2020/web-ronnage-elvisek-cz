/** What others see a character wear (M6.5, ADR 0084): `ZoneWorn` behind the host. */
import { defineServerFeature } from '../../rooms/host/room-host';
import { ZoneWorn } from './zone-worn';

export const wornFeature = defineServerFeature({
  id: 'worn',
  after: ['inventory', 'hazards'],
  room(ctx) {
    const worn = new ZoneWorn(ctx);
    return {
      messages: { set_look: (entity, look) => worn.setLook(entity, look) },
      subscribe: () => worn.subscribe(),
      left: (_characterId, entity) => worn.left(entity),
    };
  },
});
