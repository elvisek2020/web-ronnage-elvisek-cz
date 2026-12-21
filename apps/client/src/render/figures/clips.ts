/**
 * Adapts shared animation clips to one body (M4.3 §7.4). The Universal Animation Library clips
 * carry translation and scale keys for every joint of the library's mannequin; applied as they
 * are, they would force the mannequin's bone lengths onto the sturdy/slender bodies. So only
 * rotations are kept, plus the hip translation (rescaled by the ratio of the body's hip height to
 * the mannequin's), and tracks of joints the body does not have are dropped (no binding warnings).
 */
import {
  AnimationClip,
  type Bone,
  type KeyframeTrack,
  type Object3D,
  PropertyBinding,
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
    adapted = adaptClip(clip, nodeNamesOf(body), sourceHip > 0 ? bodyHip / sourceHip : 1);
    perBody.set(clip, adapted);
  }
  return adapted;
}
