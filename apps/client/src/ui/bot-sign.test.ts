/** M4.19 (D11): everybody can tell a bot of the server: name plate and target frame. */
import { Scene } from 'three';
import { beforeEach, expect, it, vi } from 'vitest';
import type { PlayerSnapshot } from '../net';
import type { AssetRegistry } from '../render/assets/asset-registry';
import { PlayerFigures } from '../render/players';
import type { NameplateRef } from '../render/nameplate-declutter';
import {
  byClass,
  byTestId,
  findAll,
  installFakeDocument,
  type FakeElement,
} from './admin/test-dom';
import { createCombatHud } from './combat-hud';

const t = (key: string) => key;
beforeEach(installFakeDocument);

const player = (id: number, over: Partial<PlayerSnapshot> = {}): PlayerSnapshot => ({
  id,
  name: `P${id}`,
  classId: 'class.warden',
  x: 0,
  z: 0,
  heading: 0,
  moving: false,
  level: 3,
  hpPct: 100,
  dead: false,
  sitting: false,
  appearance: '',
  weapon: '',
  offhand: '',
  casting: '',
  castMs: 0,
  targetId: 0,
  ...over,
});

it('only the name plate of a bot has the sign', () => {
  const registry = {
    model: () => Promise.reject(new Error('none')),
    peekModel: () => null,
  } as unknown as AssetRegistry;
  const figures = new PlayerFigures(new Scene(), () => '#888888', t, {
    registry,
    catalog: null,
    itemCatalog: null,
    models: false,
  });
  figures.upsert(player(1), 0);
  figures.upsert(player(2, { bot: true }), 0);
  const plates: NameplateRef[] = [];
  figures.collectNameplates(plates);
  const signs = plates.map(
    ({ element }) => findAll(element as unknown as FakeElement, byClass('bot-sign')).length,
  );
  expect(signs).toEqual([0, 1]);
  // Clicks: the bots are asked for apart, after everything else.
  expect([...figures.pickCandidates()].map(({ id }) => id)).toEqual([1]);
  expect([...figures.pickCandidates('bots')].map(({ id }) => id)).toEqual([2]);
});

it('the target frame says „Pocestný“ for a bot and nothing for a player', () => {
  vi.stubGlobal('requestAnimationFrame', undefined);
  const hud = createCombatHud({ t, attack() {}, respawn() {}, toggleSit() {} });
  const target = hud.elements[2] as unknown as FakeElement;
  const info = {
    name: 'Vlypryka',
    level: 3,
    hpPct: 100,
    dead: false,
    kind: 'player' as const,
    con: null,
    aggressive: false,
    targetOf: null,
  };
  const shown = () => !findAll(target, byTestId('target-bot'))[0]?.isHiddenDeep;
  hud.setTarget({ ...info, bot: true });
  expect(shown()).toBe(true);
  expect(target.textContent).toContain('ui.bots.name');
  hud.setTarget(info);
  expect(shown()).toBe(false);
  vi.unstubAllGlobals();
});
