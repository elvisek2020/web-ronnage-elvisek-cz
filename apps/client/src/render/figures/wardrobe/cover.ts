/**
 * M6.5: a long robe over trousers and boots. Nothing of them is drawn above the height the robe covers; the cut
 * end is drawn together on the shin, so a heel that swings up through the cloth shows a closed boot and no hollow
 * tube. Worked out once per piece and height in the rest pose of the body, never on a living figure.
 */
import { MathUtils, Matrix4, type Object3D, Vector3 } from 'three';
import type { Piece } from './piece';

/** The closed end stands this far above the cut (m) … */
const CAP_RISE_M = 0.02;
/** … and keeps this share of its width. */
const CAP_WIDTH = 0.2;

/** A joint of the body in its rest pose, relative to the root of the model. */
function restOf(body: Object3D, joint: string): Matrix4 {
  const node = body.getObjectByName(joint);
  if (!node) throw new Error(`cover: the body has no joint ${joint}`);
  return new Matrix4().copy(body.matrixWorld).invert().multiply(node.matrixWorld);
}

/** `piece` without what lies above `height` (m) under a robe. `body` = the loaded template, in its rest pose. */
export function coveredPiece(piece: Piece, body: Object3D, height: number): Piece {
  const at = (joint: string) => new Vector3().setFromMatrixPosition(restOf(body, joint));
  const left = { knee: at('calf_l'), ankle: at('foot_l') };
  const right = { knee: at('calf_r'), ankle: at('foot_r') };
  // Stored position -> metres of the rest pose; every joint gives the same matrix.
  const toBody = restOf(body, piece.joints[0]!).multiply(piece.inverses[0]!);
  const toPiece = toBody.clone().invert();

  const geometry = piece.geometry.clone();
  const position = geometry.getAttribute('position');
  const index = geometry.index!;
  const point = new Vector3();
  const high = Array.from(
    { length: position.count },
    (_, i) => point.fromBufferAttribute(position, i).applyMatrix4(toBody).y > height,
  );
  const kept: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const corners = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    if (!corners.every((vertex) => high[vertex])) kept.push(...corners);
  }
  geometry.setIndex(kept);
  const axis = new Vector3();
  for (const vertex of new Set(kept)) {
    if (!high[vertex]) continue;
    point.fromBufferAttribute(position, vertex).applyMatrix4(toBody);
    const { knee, ankle } = point.x > 0 === left.knee.x > 0 ? left : right;
    axis.lerpVectors(ankle, knee, (height - ankle.y) / (knee.y - ankle.y));
    point.set(
      MathUtils.lerp(axis.x, point.x, CAP_WIDTH),
      height + CAP_RISE_M,
      MathUtils.lerp(axis.z, point.z, CAP_WIDTH),
    );
    point.applyMatrix4(toPiece);
    position.setXYZ(vertex, point.x, point.y, point.z);
  }
  return { ...piece, geometry };
}
