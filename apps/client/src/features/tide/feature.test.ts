import type { ZoneScene } from '@ronnage/content-schema';
import { Scene } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorldContext } from '../../host/context';
import { DEVICE_STORAGE } from '../../host/tokens';
import { packZoneScene, unpackZoneScene } from '../../render/scene-codec';
import { DEFAULT_RENDER_QUALITY } from '../../render/render-quality';
import type { TideLayer } from '../../render/tide';
import { shoalScene, TEST_TIDE_GUIDE, TEST_TIDE_ZONE } from '../../tide/tide-fixture';
import type { TideSource } from '../../tide/tide-now';
import { installFakeDocument } from '../../ui/admin/test-dom';
import { tideFeature } from './feature';
import { clockText, strokeAt, tideWords } from './picture';
import { TIDE } from './public';

afterEach(() => {
  vi.unstubAllGlobals();
});

function make(scene: ZoneScene | null = shoalScene(), store: unknown = null) {
  const state = { worldMs: 0, zoneId: TEST_TIDE_ZONE };
  let tide: TideSource | null = null;
  let layer: TideLayer | null = null;
  const removed: unknown[] = [];
  const said = {
    line: vi.fn<(line: { text: string; hint: string } | null) => void>(),
    surf: vi.fn<(level: number | null) => void>(),
    tone: vi.fn(),
  };
  const part = tideFeature.create({
    audio: { setSurf: said.surf, seaTone: said.tone },
    clock: { worldMs: () => state.worldMs },
    me: {
      get zoneId() {
        return state.zoneId;
      },
      pose: () => ({ x: 50, z: 50 }),
    },
    character: { id: 'c1' },
    find: (token: unknown) => (token === DEVICE_STORAGE ? store : null),
    nav: { setTide: said.line },
    t: (key: string, params?: { time?: string }) => [key, params?.time].filter(Boolean).join(' '),
    provide: (token: unknown, service: TideSource) => void (token === TIDE && (tide = service)),
    world: {
      addLayer(create: (ctx: never) => TideLayer) {
        layer = create({ scene: new Scene(), quality: () => DEFAULT_RENDER_QUALITY } as never);
        layer.setScene(scene);
        return layer;
      },
      removeLayer: (one: unknown) => removed.push(one),
    },
  } as unknown as WorldContext);
  part.zoneChanged?.(null as never);
  return {
    layer: layer as TideLayer | null,
    part,
    removed,
    said,
    state,
    tide: tide as TideSource | null,
  };
}

describe('the sea on this client (P1)', () => {
  it('a content without a tide makes nothing', () => {
    const { layer, part, tide } = make();
    expect([layer, tide]).toEqual([null, null]);
    expect(Object.keys(part)).toEqual(['messages']);
  });

  it('knows from the clock and the packed scene when and where the water slows', () => {
    vi.stubGlobal('__TIDE_GUIDE__', TEST_TIDE_GUIDE);
    const { state, tide } = make(unpackZoneScene(packZoneScene(shoalScene())));
    const step = (x: number, level = 4) => tide!.wadeStepAt(x, 50, level, 5);
    expect(tide!.now()).toMatchObject({ phase: 'ebb', flow: 0 });
    expect(tide!.levelAt(50, 50)).toBe(-1);
    expect([step(50), step(30), step(10)]).toEqual([null, null, null]);
    state.worldMs = 1_080_000;
    expect(tide!.now()).toMatchObject({ phase: 'flood', flow: 1 });
    expect(tide!.levelAt(50, 50)).toBeCloseTo(-0.3);
    expect([step(50), step(30), step(10)]).toEqual([5, 5, null]);
    expect([step(50, 21), step(50, 22), step(50, 23)]).toEqual([6, 7.2, null]);
    expect(tide!.gullies.map(({ id }) => id)).toEqual(['middle']);
  });

  it('another zone has no tide, also when its scene comes later', () => {
    vi.stubGlobal('__TIDE_GUIDE__', TEST_TIDE_GUIDE);
    const { layer, part, state, tide } = make(null);
    expect([tide!.ground, tide!.levelAt(50, 50)]).toEqual([null, null]);
    expect(tide!.now()).not.toBeNull();
    layer!.setScene(shoalScene());
    expect(tide!.ground).not.toBeNull();
    state.zoneId = 'zone.elsewhere';
    part.zoneChanged?.(null as never);
    expect([tide!.zone, tide!.now(), tide!.ground]).toEqual([null, null, null]);
  });

  it('says what the sea does under the minimap, and lets the surf follow the water', () => {
    vi.stubGlobal('__TIDE_GUIDE__', TEST_TIDE_GUIDE);
    const { part, said, state } = make();
    const at = (seconds: number) => {
      state.worldMs = seconds * 1000;
      part.frame?.(seconds * 1000);
      return [said.line.mock.lastCall![0]?.text, said.surf.mock.lastCall![0]];
    };
    const hint = 'ui.tide.hint';
    expect(at(10)).toEqual(['ui.tide.ebb 12:20', 0.45]);
    expect(said.line.mock.lastCall![0]?.hint).toBe(hint);
    expect(at(700)[0]).toBe('ui.tide.warning 0:50');
    expect(at(800)[0]).toMatch(/^ui\.tide\.rising/);
    const [flood, loud] = at(1080);
    expect(flood).toMatch(/^ui\.tide\.flood/);
    expect(loud).toBeCloseTo(1.7);
    expect(at(1300)[0]).toMatch(/^ui\.tide\.falling/);
    // Looked at five times a second, not with every picture.
    const looks = said.line.mock.calls.length;
    part.frame?.(1_300_050);
    expect(said.line).toHaveBeenCalledTimes(looks);
    state.zoneId = 'zone.elsewhere';
    part.zoneChanged?.(null as never);
    expect([said.line.mock.lastCall, said.surf.mock.lastCall]).toEqual([[null], [null]]);
  });

  it('the words, the clock and the strokes of the bell', () => {
    expect([200_000, 59_001, 1, 0].map(clockText)).toEqual(['3:20', '1:00', '0:01', '0:00']);
    expect(tideWords({ phase: 'ebb', warning: true })).toBe('ui.tide.warning');
    expect(tideWords({ phase: 'ebb', warning: false })).toBe('ui.tide.ebb');
    expect([0, 649, 650, 3300, 60_000].map(strokeAt)).toEqual([0, 0, 1, 2, 6]);
  });

  it('a quick return clears the ring, and a wait that still runs is shown again', () => {
    vi.stubGlobal('__TIDE_GUIDE__', TEST_TIDE_GUIDE);
    installFakeDocument();
    const { layer, part } = make();
    const rings = vi.spyOn(layer!, 'carry');
    const isWaiting = () => rings.mock.lastCall![0] !== null;
    const { handle } = part.messages!.tide_carry!;
    handle({ carry: { remainingMs: 4000, dir: 1 } });
    expect(isWaiting()).toBe(true);
    // The message that it is over got lost; the server says nothing when nothing takes the character.
    part.selfReady!();
    expect(isWaiting()).toBe(false);
    handle({ carry: { remainingMs: 1500, dir: 1 } });
    expect(isWaiting()).toBe(true);
  });

  it('says in words what the ring means three times, once in every wait', () => {
    vi.stubGlobal('__TIDE_GUIDE__', TEST_TIDE_GUIDE);
    const kept = new Map<string, string>();
    installFakeDocument();
    const { part } = make(shoalScene(), {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    });
    const { handle } = part.messages!.tide_carry!;
    const said = () => kept.get('ronnage.tide-carry.v1.c1');
    for (const count of ['1', '2', '3', '3']) {
      handle({ carry: { remainingMs: 4000, dir: 1 } });
      expect(said()).toBe(count);
      // Two bends.
      handle({ carry: { remainingMs: 2500, dir: 1.5 } });
      handle({ carry: { remainingMs: 900, dir: 2 } });
      expect(said()).toBe(count);
      handle({ carry: null });
    }
  });

  it('takes its message and its layer away again', () => {
    vi.stubGlobal('__TIDE_GUIDE__', TEST_TIDE_GUIDE);
    const { layer, part, removed } = make();
    const route = part.messages!.tide_carry!;
    expect(route.parse({ carry: { remainingMs: 4000, dir: 1 } })).toEqual({
      carry: { remainingMs: 4000, dir: 1 },
    });
    expect(() => route.handle({ carry: null })).not.toThrow();
    part.dispose?.();
    expect(removed).toEqual([layer]);
  });
});
