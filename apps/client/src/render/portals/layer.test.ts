import type { Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { TEST_PORTALS } from '../../encounters/summit-fixture';
import { portalsNow, type PortalLook } from '../../portals/portal-look';
import { nightLightSources } from '../atmosphere/night-lights';
import { layerContext, pass, picksOf, stubPlates } from '../layer-test-kit';
import { PICK_IDS } from '../pick-ids';
import { PORTAL_LABEL_M, PortalGates } from './index';

stubPlates();

const UP = TEST_PORTALS[0]!;
const all = (look: PortalLook) =>
  portalsNow(TEST_PORTALS, null).map((portal) => ({ ...portal, look }));

function make() {
  const state = { hand: null as number | null, quiet: false };
  const context = layerContext();
  const layer = new PortalGates(context, {
    label: ({ look, nameKey }) => (look === 'asleep' ? 'asleep' : nameKey),
    atHand: () => state.hand,
    going: () => null,
    quiet: () => state.quiet,
    calm: false,
  });
  const drawn = () => {
    let meshes = 0;
    context.scene.traverseVisible((node) => void (meshes += (node as Mesh).isMesh ? 1 : 0));
    return meshes;
  };
  const plate = () => {
    const out: unknown[] = [];
    layer.collectPlates(out as never);
    return out.length;
  };
  return { layer, state, drawn, plate };
}

describe('the arches (R2.4)', () => {
  it('asleep one is stone: nothing is drawn, nothing can be clicked, one line from nearby', () => {
    const { drawn, layer, plate } = make();
    layer.setPortals(all('asleep'), true);
    pass(layer, 1, { x: UP.x - 12, z: UP.z });
    expect(drawn()).toBe(0);
    expect(picksOf(layer)).toEqual([]);
    expect(plate()).toBe(0);
    pass(layer, 0.1, { x: UP.x - 5, z: UP.z });
    expect(plate()).toBe(1);
    layer.dispose();
  });

  it('awake ones are one draw call together, light the night and take a click', () => {
    const lights = nightLightSources().size;
    const { drawn, layer, plate, state } = make();
    layer.setPortals(all('calling'), true);
    pass(layer, 0.1, { x: UP.x - PORTAL_LABEL_M + 1, z: UP.z });
    expect(drawn()).toBe(1);
    expect(picksOf(layer)).toEqual([PICK_IDS.portal.id(0), PICK_IDS.portal.id(1)]);
    expect(nightLightSources().size).toBe(lights + 2);
    expect(plate()).toBe(1);
    // Neither words in a fight nor while the plates are hidden.
    state.quiet = true;
    pass(layer, 0.1, UP);
    expect(plate()).toBe(0);
    layer.dispose();
    expect(nightLightSources().size).toBe(lights);
  });

  it('is not there where no portal is', () => {
    const { drawn, layer } = make();
    layer.setPortals([], true);
    pass(layer, 0.2, UP);
    expect(drawn()).toBe(0);
    layer.setPortals(all('open'), true);
    pass(layer, 0.2, { x: 1000, z: 1000 });
    expect(drawn()).toBe(0);
    layer.dispose();
  });
});
