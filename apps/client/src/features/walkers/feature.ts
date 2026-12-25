/**
 * People who walk (M6.5, ADR 0085, docs/modules/walkers.md): hears from the server how late they are and what time it is, and
 * tells everybody else where they are. The figures and the maps get the same source, so nothing on the screen disagrees.
 */
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { PEOPLE, WORLD_CLOCK } from '../../host/tokens';
import { toWalkers, toWalkerState } from '../../net/walker-messages';
import { bakedNpcGuide } from '../../npc/npc-guide';
import { ServerClock } from '../../npc/server-clock';
import { WalkerStore, walksOf } from '../../npc/walkers';
import { WALKERS } from './public';

export const walkersFeature = defineClientFeature({
  id: 'walkers',
  after: ['npc'],
  create(ctx) {
    const world = ctx.use(WORLD_CLOCK);
    const people = ctx.use(PEOPLE);
    const walks = walksOf(bakedNpcGuide());
    const store = new WalkerStore(walks, () => ctx.clock.worldMs());
    const clock = new ServerClock();
    let heard = false;
    const setClock = () => {
      const now = Date.now();
      clock.check(now, performance.now());
      world.sync(now + clock.offsetAt(now), now);
    };
    const hear = (worldMs: number, anew: boolean) => {
      const now = Date.now();
      clock.check(now, performance.now());
      clock.hear(worldMs, now, anew);
      heard = true;
      setClock();
    };
    ctx.provide(WALKERS, store);
    if (walks.length > 0) {
      people.setWalkers(store);
      ctx.nav.setWalkers(store);
    }
    return {
      messages: {
        walkers: on(toWalkers, (message) => {
          hear(message.worldMs, true);
          store.applyAll(message);
        }),
        walker_state: on(toWalkerState, (message) => {
          hear(message.worldMs, false);
          store.apply(message);
        }),
      },
      // A correction glides in; nobody looks while no frame is drawn.
      frame: () => {
        if (heard) setClock();
      },
      dispose: () => {
        if (walks.length > 0) people.setWalkers(null);
      },
    };
  },
});
