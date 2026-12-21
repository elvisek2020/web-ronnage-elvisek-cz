import { Box3, Mesh, Vector3, type Object3D } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { crossingScene, tinyScene } from './scene-fixture';
import { groupProps } from './props';
import {
  BOARD_LENGTH_M,
  BOARD_SPACING_M,
  POLE_HEIGHT_M,
  TOP_BOARD_Y_M,
  boardDirection,
  buildSignposts,
  fitLabelFontPx,
  layoutSignposts,
} from './signposts';

const scene = crossingScene();

describe('layoutSignposts', () => {
  it('groups boards at the same x/z onto one pole, stacked top-down in prop order', () => {
    const poles = layoutSignposts(scene.props);
    expect(poles).toHaveLength(2);
    const [west, east] = poles;
    expect(west).toMatchObject({ x: 0.5, z: 2.5, scale: 1, poleHeight: POLE_HEIGHT_M });
    expect(west?.boards.map((b) => [b.propIndex, b.labelKey])).toEqual([
      [0, 'sign.to_hollow'],
      [2, 'sign.to_town'],
      [3, 'sign.to_honey_meadow'],
    ]);
    expect(west?.boards.map((b) => b.y)).toEqual([
      TOP_BOARD_Y_M,
      TOP_BOARD_Y_M - BOARD_SPACING_M,
      TOP_BOARD_Y_M - 2 * BOARD_SPACING_M,
    ]);
    expect(east?.boards.map((b) => b.labelKey)).toEqual(['sign.to_town']);
    // Every board hangs below the top of its pole.
    for (const pole of poles) {
      for (const board of pole.boards) expect(board.y).toBeLessThan(pole.poleHeight);
    }
  });

  it('keeps poles further apart than the tolerance separate and skips other models', () => {
    const props = [
      { model: 'signpost' as const, x: 1, z: 1, rot: 0, scale: 1, label_key: 'sign.a' },
      { model: 'signpost' as const, x: 1.02, z: 1, rot: 0, scale: 1, label_key: 'sign.b' },
      { model: 'bush' as const, x: 1, z: 1, rot: 0, scale: 1 },
      { model: 'signpost' as const, x: 1, z: 1, rot: 0, scale: 1 },
    ];
    const poles = layoutSignposts(props);
    expect(poles.map((p) => p.boards.length)).toEqual([1, 1]);
    expect(layoutSignposts(tinyScene().props)).toEqual([]);
  });

  it('never lets many boards reach into the grass and scales with the prop', () => {
    const props = Array.from({ length: 12 }, (_, i) => ({
      model: 'signpost' as const,
      x: 0,
      z: 0,
      rot: i,
      scale: 1.5,
      label_key: 'sign.to_town',
    }));
    const [pole] = layoutSignposts(props);
    expect(pole?.poleHeight).toBeCloseTo(POLE_HEIGHT_M * 1.5);
    expect(pole?.boards[0]?.y).toBeCloseTo(TOP_BOARD_Y_M * 1.5);
    expect(Math.min(...(pole?.boards.map((b) => b.y) ?? []))).toBeGreaterThanOrEqual(0.5 * 1.5);
  });

  it('points along rot with the map heading convention (x = sin, z = cos)', () => {
    expect(boardDirection(0).x).toBeCloseTo(0);
    expect(boardDirection(0).z).toBeCloseTo(1);
    expect(boardDirection(Math.PI / 2).x).toBeCloseTo(1);
    expect(boardDirection(Math.PI / 2).z).toBeCloseTo(0);
    expect(boardDirection(-Math.PI / 2).x).toBeCloseTo(-1);
  });
});

describe('fitLabelFontPx', () => {
  // Fake measure: every character is 0.55 em wide.
  const measureOf = (text: string) => (px: number) => text.length * px * 0.55;

  it('uses the largest size that fits and shrinks long labels', () => {
    const short = fitLabelFontPx(measureOf('Do města'), 476);
    const long = fitLabelFontPx(measureOf('Ke Skalnatému svahu'), 476);
    expect(short).toBe(60);
    expect(long).toBeLessThan(short);
    expect(measureOf('Ke Skalnatému svahu')(long)).toBeLessThanOrEqual(476);
  });

  it('never goes below the minimum', () => {
    expect(fitLabelFontPx(() => 10_000, 476, 60, 22)).toBe(22);
  });
});

describe('buildSignposts', () => {
  const boardsOf = (root: Object3D) =>
    root.children.filter((child) => child.name.startsWith('signpost:board:'));

  it('builds one pole per group and one arrow board per prop pointing along its rot', () => {
    const signposts = buildSignposts(
      scene,
      (key) => key,
      () => 0.1,
    );
    const posts = signposts.group.children;
    expect(posts).toHaveLength(2);
    const west = posts[0]!;
    expect(west.position.x).toBeCloseTo(0.5);
    expect(west.position.z).toBeCloseTo(2.5);
    expect(west.position.y).toBeCloseTo(0.05);
    const boards = boardsOf(west);
    expect(boards.map((b) => b.name)).toEqual([
      'signpost:board:sign.to_hollow',
      'signpost:board:sign.to_town',
      'signpost:board:sign.to_honey_meadow',
    ]);
    // The first board points east (+x): its far end (arrow tip) lies east of the pole.
    signposts.group.updateMatrixWorld(true);
    const tip = new Box3().setFromObject(boards[0]!);
    expect(tip.max.x).toBeGreaterThan(0.5 + BOARD_LENGTH_M * 0.9);
    expect(tip.min.x).toBeGreaterThan(0.5);
    expect(tip.max.z - tip.min.z).toBeLessThan(0.1);
    // The second points north (-z).
    const north = new Box3().setFromObject(boards[1]!);
    expect(north.min.z).toBeLessThan(2.5 - BOARD_LENGTH_M * 0.9);
    // Without a DOM there are no canvas labels, only boards.
    const names: string[] = [];
    signposts.group.traverse((node) => {
      if (node instanceof Mesh) names.push(node.name);
    });
    expect(names).not.toContain('signpost:label');
    const box = new Box3().setFromObject(signposts.group);
    expect(box.max.y).toBeLessThan(POLE_HEIGHT_M + 0.3);
    expect(box.getSize(new Vector3()).y).toBeGreaterThan(POLE_HEIGHT_M - 0.1);
    signposts.dispose();
    expect(signposts.group.parent).toBeNull();
  });

  describe('with a canvas', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('labels both faces of every board with the translated text, readable from both sides', () => {
      const drawn: string[] = [];
      const context = {
        font: '',
        fillStyle: '',
        textAlign: '',
        textBaseline: '',
        fillRect: vi.fn(),
        measureText: (text: string) => ({ width: text.length * 20 }),
        fillText: (text: string) => drawn.push(text),
      };
      vi.stubGlobal('document', {
        createElement: () => ({ width: 0, height: 0, getContext: () => context }),
      });
      const signposts = buildSignposts(scene, (key) => `T:${key}`);
      // One canvas per distinct label, shared by both faces and repeated boards.
      expect(drawn).toEqual(['T:sign.to_hollow', 'T:sign.to_town', 'T:sign.to_honey_meadow']);
      const board = boardsOf(signposts.group.children[0]!)[0]!;
      const labels = board.children.filter((child) => child.name === 'signpost:label');
      expect(labels).toHaveLength(2);
      // Opposite faces (±x in board space), each turned so its text runs left to right for a
      // viewer in front of it (never mirrored).
      const normals = labels.map((label) => new Vector3(0, 0, 1).applyEuler(label.rotation));
      expect(normals[0]!.x).toBeCloseTo(1);
      expect(normals[1]!.x).toBeCloseTo(-1);
      for (const label of labels) {
        const normal = new Vector3(0, 0, 1).applyEuler(label.rotation);
        const textRight = new Vector3(1, 0, 0).applyEuler(label.rotation);
        const viewerRight = normal
          .clone()
          .negate()
          .cross(new Vector3(0, 1, 0));
        expect(textRight.dot(viewerRight)).toBeCloseTo(1);
        expect(Math.sign(label.position.x)).toBe(Math.sign(normal.x));
      }
      signposts.dispose();
    });

    it('falls back to plain boards when the canvas has no 2D context', () => {
      vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) });
      const signposts = buildSignposts(scene, (key) => key);
      const board = boardsOf(signposts.group.children[0]!)[0]!;
      expect(board.children.filter((child) => child.name === 'signpost:label')).toHaveLength(0);
      signposts.dispose();
    });
  });

  it('has nothing to draw on a map without signposts', () => {
    const signposts = buildSignposts(tinyScene(), (key) => key);
    expect(signposts.group.children).toHaveLength(0);
    signposts.dispose();
  });

  it('is skipped by the generic prop builder', () => {
    const { instanced, single } = groupProps(scene.props);
    expect(Object.fromEntries(instanced)).toEqual({ tree_pine: [1] });
    expect(single).toEqual([]);
  });
});
