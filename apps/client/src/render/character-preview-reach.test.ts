/**
 * M4.14, M6.5: nothing of a character leaves its canvas in the lobby and the character window. Measured on the shipped models,
 * not on numbers written down once: every weapon, staff, shield and focus with both bodies, over the idle clip.
 */
import { Mesh, PerspectiveCamera, SkinnedMesh, Vector3 } from 'three';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installFakeDocument } from '../ui/admin/test-dom';
import { placeWindowCamera, PREVIEW_FOV_DEG, PREVIEW_POSES } from './character-preview';
import { StageCamera } from './preview-stage/stage-camera';
import { equippedGearOf, resolveLook } from './figures/appearance-render';
import { CharacterFigure } from './figures/character-figure';
import { dressCacheOf } from './figures/wardrobe/dress-cache';
import { piecesOfWorn } from './figures/wardrobe/pieces';
import {
  hasContent,
  shippedCatalogs,
  shippedRegistry,
  type ShippedRegistry,
} from './figures/wardrobe/shipped-fixture';
import { setWorldCover } from './world-cover';

/** Every so many vertices of the body: its outline is dense enough. */
const BODY_STEP = 7;
const CLIP_TIMES = [0, 0.5, 1, 1.5, 2];
const UP = new Vector3(0, 1, 0);

describe.skipIf(!hasContent)('the figure inside its canvas', () => {
  const { render, items } = hasContent ? shippedCatalogs() : ({} as never);
  let registry: ShippedRegistry;

  beforeAll(() => {
    registry = shippedRegistry(render);
    dressCacheOf(registry);
  });
  afterEach(() => {
    delete (globalThis as { document?: unknown }).document;
    setWorldCover('none');
  });

  /** The outermost points of the figure (m, feet at 0, facing +Z), 24 directions around it in slices of 10 cm. */
  async function reachOf(
    classId: string,
    body: string,
    weapon: string,
    offhand: string,
    slim: boolean,
  ) {
    installFakeDocument();
    setWorldCover('build');
    const family =
      /^item\.(guild|ashen|beacon|highland|ridge|lakeside)_/.exec(weapon)?.[1] ??
      // R2.4: the best weapons go with the last set, and nobody else wears a lighthouse on the head.
      (weapon.startsWith('item.ninth_voice_') ? 'keeper' : undefined);
    const suffix = classId === 'class.warden' ? ['helm', 'armor'] : ['cowl', 'robe'];
    const worn = family ? `${family}_${suffix[0]},${family}_${suffix[1]},,,` : '';
    const look = resolveLook(
      render,
      classId,
      '#888888',
      { body },
      equippedGearOf(weapon, offhand, items),
      piecesOfWorn(worn, classId, render.visuals.wardrobe, items),
    );
    const figure = new CharacterFigure(look, {
      registry,
      catalog: render,
      models: true,
      showWeapon: true,
      slim,
    });
    await vi.waitFor(() => expect(figure.modelShown).toBe(true));
    const outer = new Map<string, Vector3>();
    const at = new Vector3();
    for (const time of CLIP_TIMES) {
      figure.update(time === 0 ? 0 : 0.5, time * 1000, { walkedM: 0, moving: false, full: true });
      figure.root.updateMatrixWorld(true);
      figure.root.children[1]!.traverse((node) => {
        if (!(node instanceof Mesh)) return;
        const mesh = node as Mesh;
        const { count } = mesh.geometry.getAttribute('position');
        const step = mesh instanceof SkinnedMesh ? BODY_STEP : 1;
        for (let i = 0; i < count; i += step) {
          mesh.getVertexPosition(i, at).applyMatrix4(mesh.matrixWorld);
          const angle = Math.round((Math.atan2(at.x, at.z) / (2 * Math.PI)) * 24);
          const key = `${angle}:${Math.round(at.y * 10)}`;
          const known = outer.get(key);
          if (!known || Math.hypot(known.x, known.z) < Math.hypot(at.x, at.z)) {
            outer.set(key, at.clone());
          }
        }
      });
    }
    figure.dispose();
    return { points: [...outer.values()], pose: PREVIEW_POSES[look.attackClip] };
  }

  const held = (slot: 'right_hand' | 'left_hand', classId: string) =>
    Object.values(items?.items ?? {})
      .filter((item) => item.slot === slot && item.classes?.includes(classId))
      .map(({ id }) => id);
  const cases = ['class.warden', 'class.rune_mage'].flatMap((classId) => {
    const others = held('left_hand', classId);
    return held('right_hand', classId).flatMap((weapon, i) =>
      ['sturdy', 'slender'].map((body) => ({
        classId,
        body,
        weapon,
        offhand: others[i % others.length] ?? '',
      })),
    );
  });

  it('is asked about every weapon there is', () => {
    expect(cases).toHaveLength(48 + 8); // P2, P3: eight things in another colour
  });

  it.each(cases)('$weapon with $offhand ($body)', async ({ classId, body, weapon, offhand }) => {
    const reaches = {
      window: await reachOf(classId, body, weapon, offhand, true),
      lobby: await reachOf(classId, body, weapon, offhand, false),
    };
    // The canvas of the window at place 48, 36 and 32, and the lobby stage at 1024 and 1280 px.
    for (const [place, width, height] of [
      ['window', 187, 355],
      ['window', 141, 267],
      ['window', 125, 237],
      ['lobby', 420, 560],
      ['lobby', 640, 560],
    ] as const) {
      const { points, pose } = reaches[place];
      const camera = new PerspectiveCamera(PREVIEW_FOV_DEG, 1, 0.1, 50);
      if (place === 'window') placeWindowCamera(camera, width, height, pose.middleX);
      else {
        const stage = new StageCamera(camera);
        stage.resize(width, height, { x: 0, y: 0, width, height });
        stage.step(null);
      }
      camera.updateMatrixWorld();
      const edge = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity };
      for (const point of points) {
        const at = point.clone().applyAxisAngle(UP, pose.yaw).project(camera);
        edge.left = Math.min(edge.left, at.x);
        edge.right = Math.max(edge.right, at.x);
        edge.bottom = Math.min(edge.bottom, at.y);
        edge.top = Math.max(edge.top, at.y);
      }
      const said = `${place} ${width} × ${height}: ${JSON.stringify(edge)}`;
      expect(edge.left, said).toBeGreaterThan(-1);
      expect(edge.right, said).toBeLessThan(1);
      expect(edge.bottom, said).toBeGreaterThan(-1);
      expect(edge.top, said).toBeLessThan(1);
    }
  });
});
