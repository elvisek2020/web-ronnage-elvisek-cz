/**
 * Adapts shared animation clips to one body (M4.3 §7.4). The Universal Animation Library clips
 * carry translation and scale keys for every joint of the library's mannequin; applied as they
 * are, they would force the mannequin's bone lengths onto the sturdy/slender bodies. So only
 * rotations are kept, plus the hip translation (rescaled by the ratio of the body's hip height to
 * the mannequin's), and tracks of joints the body does not have are dropped (no binding warnings).
 *
 * M4.3.1 (§6.5): the bodies' legs bend a little differently from the mannequin's under the same
 * joint rotations, so the rescaled hip left the feet about 2–3 cm in the ground. Each adapted clip
 * gets a constant vertical hip correction: both skeletons are posed at the clip's first frame and
 * the hip is shifted so the body's lowest foot joint sits where the mannequin's does.
 */
import {
  AnimationClip,
  type Bone,
  type KeyframeTrack,
  Matrix3,
  Matrix4,
  type Object3D,
  PropertyBinding,
  Vector3,
} from 'three';

/** The hip joint of the shared Quaternius humanoid skeleton (carries the bob of walk cycles). */
export const HIP_BONE = 'pelvis';

/** Names of every node under `root` (bones and others). */
export function nodeNamesOf(root: Object3D): Set<string> {
  const names = new Set<string>();
  root.traverse((node) => {
    if (node.name) names.add(node.name);
  });
  return names;
}

/** Rest length of the hip joint's local offset under `root` (0 when there is none). */
export function hipLength(root: Object3D): number {
  const hip = root.getObjectByName(HIP_BONE) as Bone | undefined;
  return hip ? hip.position.length() : 0;
}

/**
 * Pure track filter: keeps quaternion tracks of known nodes and the hip position (values scaled
 * by `hipScale`); drops scale tracks, other positions and unknown nodes.
 */
export function adaptClip(
  clip: AnimationClip,
  nodeNames: ReadonlySet<string>,
  hipScale: number,
): AnimationClip {
  const tracks: KeyframeTrack[] = [];
  const scale = Number.isFinite(hipScale) && hipScale > 0 ? hipScale : 1;
  for (const track of clip.tracks) {
    let parsed: { nodeName: string; propertyName: string };
    try {
      parsed = PropertyBinding.parseTrackName(track.name);
    } catch {
      continue;
    }
    if (!nodeNames.has(parsed.nodeName)) continue;
    if (parsed.propertyName === 'quaternion') {
      tracks.push(track);
    } else if (parsed.propertyName === 'position' && parsed.nodeName === HIP_BONE) {
      const copy = track.clone();
      if (scale !== 1) {
        for (let i = 0; i < copy.values.length; i += 1) {
          copy.values[i] = (copy.values[i] ?? 0) * scale;
        }
      }
      tracks.push(copy);
    }
  }
  return new AnimationClip(clip.name, clip.duration, tracks, clip.blendMode);
}

/** Foot joints of the shared humanoid skeleton whose lowest one stands on the ground. */
export const FOOT_BONES: readonly string[] = ['ball_l', 'ball_r'];
/** Largest grounding correction applied (m): beyond that the clip is not a standing pose. */
export const MAX_GROUNDING_M = 0.08;

/**
 * Height of the lowest foot joint of `root` posed at the first frame of `clip` (quaternion and
 * position tracks of nodes under `root`), or null without foot joints. The pose is restored
 * afterwards (templates are shared).
 */
export function lowestFootAtStart(root: Object3D, clip: AnimationClip): number | null {
  const saved: (() => void)[] = [];
  for (const track of clip.tracks) {
    let parsed: { nodeName: string; propertyName: string };
    try {
      parsed = PropertyBinding.parseTrackName(track.name);
    } catch {
      continue;
    }
    const node = root.getObjectByName(parsed.nodeName);
    if (!node) continue;
    if (parsed.propertyName === 'quaternion' && track.values.length >= 4) {
      const previous = node.quaternion.clone();
      node.quaternion.fromArray(track.values, 0);
      saved.push(() => node.quaternion.copy(previous));
    } else if (parsed.propertyName === 'position' && track.values.length >= 3) {
      const previous = node.position.clone();
      node.position.fromArray(track.values, 0);
      saved.push(() => node.position.copy(previous));
    }
  }
  root.updateMatrixWorld(true);
  let lowest: number | null = null;
  const point = new Vector3();
  for (const name of FOOT_BONES) {
    const foot = root.getObjectByName(name);
    if (!foot) continue;
    const y = point.setFromMatrixPosition(foot.matrixWorld).y;
    lowest = lowest === null ? y : Math.min(lowest, y);
  }
  for (const restore of saved.reverse()) restore();
  root.updateMatrixWorld(true);
  return lowest;
}

/**
 * The hip translation track shifted by `liftM` along world up (expressed in the hip's parent
 * space of `body`, so a rotated or scaled armature root works). Pure on the clip (returns a copy).
 */
export function liftHip(clip: AnimationClip, body: Object3D, liftM: number): AnimationClip {
  const hip = body.getObjectByName(HIP_BONE);
  if (!hip?.parent || liftM === 0 || !Number.isFinite(liftM)) return clip;
  body.updateMatrixWorld(true);
  const toParent = new Matrix3().setFromMatrix4(
    new Matrix4().copy(hip.parent.matrixWorld).invert(),
  );
  const offset = new Vector3(0, liftM, 0).applyMatrix3(toParent);
  const tracks = clip.tracks.map((track) => {
    if (track.name !== `${HIP_BONE}.position`) return track;
    const copy = track.clone();
    for (let i = 0; i + 2 < copy.values.length; i += 3) {
      copy.values[i] = (copy.values[i] ?? 0) + offset.x;
      copy.values[i + 1] = (copy.values[i + 1] ?? 0) + offset.y;
      copy.values[i + 2] = (copy.values[i + 2] ?? 0) + offset.z;
    }
    return copy;
  });
  return new AnimationClip(clip.name, clip.duration, tracks, clip.blendMode);
}

/**
 * Vertical hip correction (m) that puts the body's lowest foot at the mannequin's height at the
 * clip's first frame; 0 when either has no feet or the correction exceeds MAX_GROUNDING_M.
 */
export function groundingOffset(
  body: Object3D,
  bodyClip: AnimationClip,
  source: Object3D,
  sourceClip: AnimationClip,
): number {
  const bodyFoot = lowestFootAtStart(body, bodyClip);
  const sourceFoot = lowestFootAtStart(source, sourceClip);
  if (bodyFoot === null || sourceFoot === null) return 0;
  const offset = sourceFoot - bodyFoot;
  return Math.abs(offset) <= MAX_GROUNDING_M ? offset : 0;
}

const cache = new WeakMap<Object3D, Map<AnimationClip, AnimationClip>>();

/**
 * The clip adapted to a body template (`body` = the body model's template scene, `source` = the
 * animation asset's template with the mannequin joints), cached per body and clip.
 */
export function clipForBody(body: Object3D, source: Object3D, clip: AnimationClip): AnimationClip {
  let perBody = cache.get(body);
  if (!perBody) {
    perBody = new Map();
    cache.set(body, perBody);
  }
  let adapted = perBody.get(clip);
  if (!adapted) {
    const bodyHip = hipLength(body);
    const sourceHip = hipLength(source);
    const scaled = adaptClip(clip, nodeNamesOf(body), sourceHip > 0 ? bodyHip / sourceHip : 1);
    const reference = adaptClip(clip, nodeNamesOf(source), 1);
    adapted = liftHip(scaled, body, groundingOffset(body, scaled, source, reference));
    perBody.set(clip, adapted);
  }
  return adapted;
}
