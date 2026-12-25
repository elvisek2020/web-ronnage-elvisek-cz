/** M6.5 (ADR 0084): the trace of the zone room, clothes that others see (see zone-trace.test.ts). */
import type { ContentBundle } from '@ronnage/content-schema';
import { INV_ITEM_TEMPLATES, INV_ITEMS } from './support-room';
import { CAP, withCap } from './support-worn';
import { scene } from './support-trace';
import { BETWEEN, TRACE_CONTENT } from './support-trace-world';

const VEST = 'item.test_vest';

/** The world of the traces with a cap on the head and a vest in the bag. */
function withClothes(content: ContentBundle): ContentBundle {
  const { [INV_ITEMS.buckler]: buckler } = INV_ITEM_TEMPLATES;
  // From level 2 on: the starter kit leaves it in the bag.
  const vest = {
    ...buckler!,
    id: VEST,
    name_key: `${VEST}.name`,
    slot: 'chest',
    req_level: 2,
  } as const;
  return withCap({ ...content, items: { ...content.items, [VEST]: vest } }, [VEST]);
}

scene(
  'clothes',
  'seen from the first state on, changed, hidden on the head and shown again; the wish ends with the entity',
  async (t) => {
    const alfa = t.character('Alfa', { ...BETWEEN, level: 2 });
    let a = await t.join(alfa);
    await t.step(2);
    await t.join(t.character('Beta', { x: 54, z: 53 }));
    await t.step(3);
    t.say(a, 'item_equip', { instanceId: t.item(a, VEST) });
    await t.step(3);
    t.say(a, 'set_look', { hideHead: true });
    await t.step();
    // Said again after every `self`: nothing changes. Taking the hidden cap off is nobody's business either.
    t.say(a, 'set_look', { hideHead: true });
    t.say(a, 'item_unequip', { slot: 'head' });
    await t.step(3);
    t.say(a, 'item_equip', { instanceId: t.item(a, CAP) });
    await t.step(3);
    // A connection that comes back and another window find the character as it was.
    await t.drop(a);
    await t.back(a);
    await t.step(2);
    a = await t.join(alfa);
    await t.step(2);
    t.say(a, 'set_look', { hideHead: false });
    await t.step();
    t.say(a, 'set_look', { hideHead: true });
    await t.step();
    // The bag of the room is behind the database: what is read anew is also seen anew.
    const vest = { instanceId: t.item(a, VEST), from: 'equip:chest', to: 'bag:9' };
    await t.inventory.apply({
      characterId: alfa.id,
      reason: 'unequip',
      expectedRevision: 4,
      ops: [{ op: 'move', ...vest }],
    });
    t.say(a, 'item_unequip', { slot: 'right_hand' });
    await t.step(4);
    // A new life: the server knows no wish yet.
    await t.leave(a);
    await t.step(2);
    await t.join(alfa);
    await t.step(3);
  },
  { deps: { content: withClothes(TRACE_CONTENT) } },
);
