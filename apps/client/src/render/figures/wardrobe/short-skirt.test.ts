/** M6.5: in a blow and in a run no thigh may come out through a closed skirt; from 17 m it is a dark patch on light cloth. */
import {
  AnimationMixer,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  type Bone,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Raycaster,
  Skeleton,
  SkinnedMesh,
  Vector3,
} from 'three';
import { describe, expect, it } from 'vitest';
import { resolveLook } from '../appearance-render';
import { characterClips } from '../character-clips';
import { loadCharacterAssets } from '../character-figure';
import { bodyRig } from './body-rig';
import type { Piece } from './piece';
import { piecesOfWorn } from './pieces';
import { hasContent, shippedCatalogs, shippedRegistry } from './shipped-fixture';

const WARDEN = 'class.warden';
/** Distance of the rays (m) and how much of a thigh may show on one side (cm²; it was up to 195). */
const STEP_M = 0.02;
const MAX_PATCH_CM2 = 40;
const KNEE_CM2 = 110;

/** A piece as it stands in the pose of the bones. */
function standing({ geometry, joints, inverses }: Piece, bones: ReadonlyMap<string, Bone>): Mesh {
  const mesh = new SkinnedMesh(geometry);
  mesh.bind(
    new Skeleton(
      joints.map((name) => bones.get(name)!),
      [...inverses],
    ),
    new Matrix4(),
  );
  const points = Array.from({ length: geometry.getAttribute('position').count }, (_, i) =>
    mesh.getVertexPosition(i, new Vector3()),
  );
  const shape = new BufferGeometry().setFromPoints(points);
  shape.setIndex(new BufferAttribute(geometry.index!.array, 1));
  return new Mesh(shape, new MeshBasicMaterial({ side: DoubleSide }));
}

/** Area (cm²) at the top of a thigh, looked at from `degrees`, where the trousers lie just outside of the skirt. */
function patchOf(skirt: Mesh, trousers: Mesh, hip: Vector3, knee: Vector3, degrees: number) {
  const turn = (degrees * Math.PI) / 180;
  const view = new Vector3(Math.sin(turn), -0.5, Math.cos(turn)).normalize();
  const across = new Vector3().crossVectors(view, new Vector3(0, 1, 0)).normalize();
  const down = knee.clone().sub(hip).normalize();
  let hits = 0;
  for (let along = 0; along <= 0.18; along += STEP_M) {
    for (let aside = -0.12; aside <= 0.12; aside += STEP_M) {
      const eye = hip.clone().addScaledVector(down, along).addScaledVector(across, aside);
      const ray = new Raycaster(eye.addScaledVector(view, -1), view);
      const leg = ray.intersectObject(trousers)[0]?.distance ?? Infinity;
      const cloth = ray.intersectObject(skirt)[0]?.distance ?? Infinity;
      if (cloth > leg && cloth < leg + 0.06) hits += 1;
    }
  }
  return hits * (STEP_M * 100) ** 2;
}

const { render, items } = hasContent ? shippedCatalogs() : ({} as never);

/** Coat and trousers on a body in moments of a clip: `see` gets both pieces and the place of a joint. */
async function inClip(
  cls: string,
  body: string,
  [chest, legs]: readonly [string, string],
  name: 'attack' | 'run',
  shares: readonly number[],
  see: (skirt: Mesh, trousers: Mesh, at: (joint: string) => Vector3, share: number) => void,
): Promise<void> {
  const pieces = piecesOfWorn(`,${chest},${legs},,`, cls, render.visuals.wardrobe, items);
  const bare = { weapon: null, offhand: null };
  const look = resolveLook(render, cls, '#888888', { body }, bare, pieces);
  const assets = await loadCharacterAssets(look, registry, render);
  const [skirt, trousers] = (['chest', 'legs'] as const).map(
    (slot) => assets.worn!.find(({ piece }) => piece.slot === slot)!.piece,
  ) as [Piece, Piece];
  const { object, bones } = bodyRig(assets.body).build();
  const byName = new Map(bones.map((bone) => [bone.name, bone]));
  const at = (joint: string) => byName.get(joint)!.getWorldPosition(new Vector3());
  const mixer = new AnimationMixer(object);
  const clip = characterClips(look, assets.body, assets.animations, render)[name]!;
  mixer.clipAction(clip).play();
  for (const share of shares) {
    mixer.setTime(share * clip.duration);
    object.updateMatrixWorld(true);
    see(standing(skirt, byName), standing(trousers, byName), at, share);
  }
}
const registry = hasContent ? shippedRegistry(render) : (null as never);

describe.skipIf(!hasContent)('a short skirt in the blow of the warden', () => {
  const COATS = ['quilted_vest', 'ringmail_shirt', 'guild_armor', 'glade_jerkin', 'highland_armor'];
  // The widest trousers, and those with plates on the thigh that a coat of another family has to cover (R2.4).
  const PAIRS = ['wool_trousers', 'keeper_leggings'].flatMap((legs) =>
    COATS.map((chest) => [chest, legs] as const),
  );

  it.each(PAIRS)(
    '%s covers both hips in %s',
    async (chest, legs) => {
      // The knee plate of the raised leg comes out before the open front of this coat, in plates of `beacon` too.
      const knee = chest === 'highland_armor' && legs === 'keeper_leggings';
      for (const body of ['sturdy', 'slender']) {
        await inClip(
          WARDEN,
          body,
          [chest, legs],
          'attack',
          [0.6, 0.75],
          (over, under, at, share) => {
            for (const side of ['l', 'r']) {
              for (let degrees = 0; degrees < 360; degrees += 45) {
                const patch = patchOf(
                  over,
                  under,
                  at(`thigh_${side}`),
                  at(`calf_${side}`),
                  degrees,
                );
                const most = knee && side === 'r' && degrees === 45 ? KNEE_CM2 : MAX_PATCH_CM2;
                expect(patch, `${body} ${share} ${side} ${degrees}`).toBeLessThan(most);
              }
            }
          },
        );
      }
    },
    30_000,
  );
});

describe.skipIf(!hasContent)('a short skirt in a run', () => {
  /** What the camera behind a runner sees, and whoever comes the other way. */
  const SIDES = { behind: 180, ahead: 0 } as const;
  /** The last number: how much may show (cm²). With trousers as thick as the build of the skirt it was up to 52, 108, 84, 24 and 156. */
  const COATS: [string, string, string, keyof typeof SIDES, number][] = [
    [WARDEN, 'quilted_vest', 'wool_trousers', 'behind', 25],
    // These two show their thighs through the pleat and under the cloak, too.
    [WARDEN, 'guild_armor', 'guild_leggings', 'behind', 60],
    [WARDEN, 'highland_armor', 'highland_leggings', 'behind', 80],
    [WARDEN, 'glade_jerkin', 'glade_leggings', 'behind', 25],
    ['class.rune_mage', 'rune_stitched_robe', 'wool_trousers', 'ahead', 25],
  ];
  const MOMENTS = Array.from({ length: 12 }, (_, i) => i / 12);
  it.each(COATS)(
    '%s: %s covers the legs in %s, seen from %s',
    async (cls, chest, legs, from, most) => {
      for (const body of ['sturdy', 'slender']) {
        await inClip(cls, body, [chest, legs], 'run', MOMENTS, (over, under, at, share) => {
          // The other leg does the same half a cycle later.
          const patch = patchOf(over, under, at('thigh_r'), at('calf_r'), SIDES[from]);
          expect(patch, `${body} ${share}`).toBeLessThan(most);
        });
      }
    },
    60_000,
  );
});
