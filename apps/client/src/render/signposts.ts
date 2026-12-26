/**
 * Signposts of a zone scene (M4.2): a wooden pole with arrow-shaped boards, each pointing along
 * its prop's `rot` (direction `(sin rot, cos rot)` in x/z) with the translated `label_key` on both
 * faces. Map props of model `signpost` are one board each; boards at the same x/z (within
 * `SAME_POLE_EPS_M`) share one pole and stack top-down in prop order. Visual only (no collision;
 * the server's grid decides walkability). Procedural primitives and canvas text, no assets.
 *
 * The layout (grouping, board heights, label font fitting) is pure and unit-tested; the canvas
 * drawing is skipped where there is no DOM (tests), leaving plain boards.
 */
import type { MapProp, ZoneScene } from '@ronnage/content-schema';
import {
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshLambertMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Shape,
  type BufferGeometry,
} from 'three';
import { standStill } from './scene-matrices';

/** Props closer than this (m) on both axes stand on the same pole. */
export const SAME_POLE_EPS_M = 0.01;
/** Pole height at scale 1 (m). */
export const POLE_HEIGHT_M = 2.4;
const POLE_RADIUS_M = 0.07;
/** Centre height of the top board at scale 1 (m). */
export const TOP_BOARD_Y_M = 2.12;
/** Vertical distance between stacked boards at scale 1 (m). */
export const BOARD_SPACING_M = 0.3;
/** Lowest board centre (m): many boards never reach into the grass. */
const MIN_BOARD_Y_M = 0.5;
/** Board size at scale 1 (m): length from the pole to the arrow tip, height, thickness. */
export const BOARD_LENGTH_M = 1.3;
const BOARD_HEIGHT_M = 0.26;
const BOARD_THICKNESS_M = 0.05;
const ARROW_TIP_M = 0.22;
/** Label canvas size (px); its aspect matches the label area of a board. */
export const LABEL_CANVAS = { width: 512, height: 96 } as const;
const LABEL_MAX_FONT_PX = 60;
const LABEL_MIN_FONT_PX = 22;
const LABEL_PADDING_PX = 18;
const LABEL_FONT = (px: number) => `600 ${px}px system-ui, "Segoe UI", sans-serif`;

const COLORS = {
  pole: 0x5e4630,
  board: 0x9a7448,
  labelBackground: '#c9a674',
  labelText: '#2f2114',
} as const;

/** One board on a pole: which prop, its label key, facing and centre height above the pole base. */
export interface SignBoard {
  propIndex: number;
  labelKey: string;
  rot: number;
  y: number;
}

/** One pole with its boards (top-down). */
export interface SignpostLayout {
  x: number;
  z: number;
  scale: number;
  poleHeight: number;
  boards: SignBoard[];
}

/**
 * Groups the `signpost` props of a scene into poles: same x/z (±`SAME_POLE_EPS_M`) share a pole
 * at the first prop's position and scale, boards stacked from `TOP_BOARD_Y_M` down by
 * `BOARD_SPACING_M` in prop order. Signposts without a label are skipped (content-build rejects
 * them anyway).
 */
export function layoutSignposts(props: readonly MapProp[]): SignpostLayout[] {
  const poles: SignpostLayout[] = [];
  props.forEach((prop, propIndex) => {
    if (prop.model !== 'signpost' || prop.label_key === undefined) return;
    let pole = poles.find(
      (p) =>
        Math.abs(p.x - prop.x) <= SAME_POLE_EPS_M + 1e-9 &&
        Math.abs(p.z - prop.z) <= SAME_POLE_EPS_M + 1e-9,
    );
    if (!pole) {
      pole = { x: prop.x, z: prop.z, scale: prop.scale, poleHeight: 0, boards: [] };
      poles.push(pole);
    }
    pole.boards.push({ propIndex, labelKey: prop.label_key, rot: prop.rot, y: 0 });
  });
  for (const pole of poles) {
    pole.boards.forEach((board, i) => {
      board.y = Math.max(TOP_BOARD_Y_M - i * BOARD_SPACING_M, MIN_BOARD_Y_M) * pole.scale;
    });
    pole.poleHeight = POLE_HEIGHT_M * pole.scale;
  }
  return poles;
}

/** Unit direction a board points to (heading convention of the map: x = sin, z = cos). */
export function boardDirection(rot: number): { x: number; z: number } {
  return { x: Math.sin(rot), z: Math.cos(rot) };
}

/**
 * Largest font size (px) in [min, max] whose text fits `maxWidth`, given a measuring function
 * (canvas `measureText` in the app). Falls back to the minimum when even that does not fit (the
 * text is then squeezed by the caller).
 */
export function fitLabelFontPx(
  measure: (fontPx: number) => number,
  maxWidth: number,
  maxPx = LABEL_MAX_FONT_PX,
  minPx = LABEL_MIN_FONT_PX,
): number {
  for (let px = maxPx; px > minPx; px -= 2) {
    if (measure(px) <= maxWidth) return px;
  }
  return minPx;
}

/** Translates an i18n key (the app's translator). */
export type LabelText = (key: string) => string;

/** Draws a label on a canvas texture, or null where there is no DOM/canvas (tests, workers). */
function labelTexture(text: string): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = LABEL_CANVAS.width;
  canvas.height = LABEL_CANVAS.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = COLORS.labelBackground;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const maxWidth = canvas.width - LABEL_PADDING_PX * 2;
  const px = fitLabelFontPx((size) => {
    ctx.font = LABEL_FONT(size);
    return ctx.measureText(text).width;
  }, maxWidth);
  ctx.font = LABEL_FONT(px);
  ctx.fillStyle = COLORS.labelText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + px * 0.04, maxWidth);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/**
 * Arrow board in local space: from the pole surface along +Z to the tip, centred on y = 0 and
 * x = 0 (thickness along x).
 */
function boardGeometry(): BufferGeometry {
  const start = POLE_RADIUS_M;
  const end = start + BOARD_LENGTH_M;
  const h = BOARD_HEIGHT_M / 2;
  // Shape in (u, v) = (along the arrow, up).
  const shape = new Shape();
  shape.moveTo(start, -h);
  shape.lineTo(end - ARROW_TIP_M, -h);
  shape.lineTo(end, 0);
  shape.lineTo(end - ARROW_TIP_M, h);
  shape.lineTo(start, h);
  shape.closePath();
  const geometry = new ExtrudeGeometry(shape, { depth: BOARD_THICKNESS_M, bevelEnabled: false });
  // Extrusion runs along +w; centre it, then turn (u, v, w) into (z, y, -x).
  geometry.translate(0, 0, -BOARD_THICKNESS_M / 2);
  geometry.rotateY(-Math.PI / 2);
  return geometry;
}

/** Label quad covering the straight part of a board (PlaneGeometry: text along +u). */
function labelGeometry(): BufferGeometry {
  const length = BOARD_LENGTH_M - ARROW_TIP_M - 0.08;
  const height = length * (LABEL_CANVAS.height / LABEL_CANVAS.width);
  return new PlaneGeometry(length, Math.min(height, BOARD_HEIGHT_M - 0.03));
}

/** Centre of the label area along the board (local z). */
const LABEL_CENTER_Z = POLE_RADIUS_M + (BOARD_LENGTH_M - ARROW_TIP_M) / 2;

export interface Signposts {
  readonly group: Group;
  /**
   * M6.2 (§10.7): once per frame with the camera position; posts farther than
   * `SIGNPOST_VIEW_M` are hidden (their boards are unreadable there, and the 1 km world has
   * dozens of them: each post is several draw calls).
   */
  update(camera: { x: number; z: number }): void;
  dispose(): void;
}

/** Signposts are drawn up to this distance from the camera (m). */
export const SIGNPOST_VIEW_M = 110;

/**
 * Builds every signpost of `scene` standing on `heightAt`. Boards read correctly from both sides:
 * each face has its own label quad turned so its text runs left to right for a viewer in front.
 */
export function buildSignposts(
  scene: ZoneScene,
  label: LabelText,
  heightAt: (x: number, z: number) => number = () => 0,
): Signposts {
  const group = new Group();
  group.name = `signposts:${scene.id}`;
  const layout = layoutSignposts(scene.props);
  const disposables: Array<{ dispose(): void }> = [];
  const posts: Group[] = [];
  if (layout.length > 0) {
    const pole = new CylinderGeometry(POLE_RADIUS_M, POLE_RADIUS_M * 1.15, 1, 6).translate(
      0,
      0.5,
      0,
    );
    const cap = new BoxGeometry(POLE_RADIUS_M * 2.6, 0.06, POLE_RADIUS_M * 2.6);
    const board = boardGeometry();
    const face = labelGeometry();
    const poleMaterial = new MeshLambertMaterial({ color: COLORS.pole, flatShading: true });
    const boardMaterial = new MeshLambertMaterial({ color: COLORS.board, flatShading: true });
    disposables.push(pole, cap, board, face, poleMaterial, boardMaterial);
    const labelMaterials = new Map<string, MeshLambertMaterial | null>();
    const labelMaterial = (key: string) => {
      if (!labelMaterials.has(key)) {
        const texture = labelTexture(label(key));
        // A little self-lit so the label stays readable on the face away from the sun.
        const material = texture
          ? new MeshLambertMaterial({
              map: texture,
              emissive: 0xffffff,
              emissiveMap: texture,
              emissiveIntensity: 0.35,
            })
          : null;
        if (texture && material) disposables.push(texture, material);
        labelMaterials.set(key, material);
      }
      return labelMaterials.get(key) ?? null;
    };

    for (const post of layout) {
      const root = new Group();
      root.name = 'signpost';
      root.position.set(post.x, heightAt(post.x, post.z) - 0.05, post.z);
      const poleMesh = new Mesh(pole, poleMaterial);
      poleMesh.scale.set(post.scale, post.poleHeight, post.scale);
      poleMesh.castShadow = true;
      const capMesh = new Mesh(cap, poleMaterial);
      capMesh.position.y = post.poleHeight + 0.03 * post.scale;
      capMesh.scale.setScalar(post.scale);
      root.add(poleMesh, capMesh);
      for (const spec of post.boards) {
        const arm = new Group();
        arm.name = `signpost:board:${spec.labelKey}`;
        arm.position.y = spec.y;
        arm.rotation.y = spec.rot;
        arm.scale.setScalar(post.scale);
        const boardMesh = new Mesh(board, boardMaterial);
        boardMesh.castShadow = true;
        arm.add(boardMesh);
        const material = labelMaterial(spec.labelKey);
        if (material) {
          // +x face: turned +90° its text runs along -z, left to right for a viewer at +x;
          // -x face: turned -90°, text along +z for a viewer at -x. Never mirrored.
          for (const side of [1, -1] as const) {
            const quad = new Mesh(face, material);
            quad.name = 'signpost:label';
            quad.rotation.y = (side * Math.PI) / 2;
            quad.position.set(side * (BOARD_THICKNESS_M / 2 + 0.002), 0, LABEL_CENTER_Z);
            arm.add(quad);
          }
        }
        root.add(arm);
      }
      standStill(root);
      group.add(root);
      posts.push(root);
    }
  }

  return {
    group,
    update(camera) {
      const limit = SIGNPOST_VIEW_M * SIGNPOST_VIEW_M;
      for (const post of posts) {
        const dx = post.position.x - camera.x;
        const dz = post.position.z - camera.z;
        post.visible = dx * dx + dz * dz <= limit;
      }
    },
    dispose() {
      for (const item of disposables) item.dispose();
      group.removeFromParent();
    },
  };
}
