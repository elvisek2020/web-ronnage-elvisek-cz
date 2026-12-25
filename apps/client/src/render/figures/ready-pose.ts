/**
 * M6.5: the warden of the lobby and the character window shows the weapon. On top of the running idle clip the right arm
 * keeps a pose of its own (three bones), so the weapon stands beside the head with its painted side to the viewer
 * instead of pointing into the camera. The world keeps the plain clip.
 */
import type { ReadyPose } from '@ronnage/content-schema';
import { type Object3D, Quaternion } from 'three';

/** Construct it for an assembled character; `apply` after every mixer update, like `SitPoseApplier`. */
export class ReadyPoseApplier {
  private readonly bones: readonly { bone: Object3D; turn: Quaternion }[];

  constructor(object: Object3D, pose: ReadyPose) {
    this.bones = Object.entries(pose).flatMap(([name, turn]) => {
      const bone = object.getObjectByName(name);
      return bone ? [{ bone, turn: new Quaternion(...turn).normalize() }] : [];
    });
  }

  apply(): void {
    for (const { bone, turn } of this.bones) bone.quaternion.copy(turn);
  }
}
