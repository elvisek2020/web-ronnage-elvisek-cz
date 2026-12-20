import {
  AmbientLight,
  BoxGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  DodecahedronGeometry,
  Fog,
  Group,
  HemisphereLight,
  Mesh,
  MeshLambertMaterial,
  Scene,
  type BufferGeometry,
  type Material,
} from 'three';

const SKY = 0x9cc3d9;
const GROUND_RADIUS = 120;

const materials = {
  ground: new MeshLambertMaterial({ color: 0x6f8f4e, flatShading: true }),
  path: new MeshLambertMaterial({ color: 0xa08a63, flatShading: true }),
  bark: new MeshLambertMaterial({ color: 0x6b4a2f, flatShading: true }),
  leaves: new MeshLambertMaterial({ color: 0x3f6b35, flatShading: true }),
  rock: new MeshLambertMaterial({ color: 0x8a8d91, flatShading: true }),
  stone: new MeshLambertMaterial({ color: 0xc9c2b2, flatShading: true }),
  crate: new MeshLambertMaterial({ color: 0x9b7442, flatShading: true }),
};

function mesh(geometry: BufferGeometry, material: Material, x: number, y: number, z: number): Mesh {
  const m = new Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function tree(x: number, z: number, scale: number): Group {
  const group = new Group();
  group.add(mesh(new CylinderGeometry(0.25, 0.35, 1.6, 6), materials.bark, 0, 0.8, 0));
  group.add(mesh(new ConeGeometry(1.4, 2.6, 7), materials.leaves, 0, 2.6, 0));
  group.add(mesh(new ConeGeometry(1.0, 2.0, 7), materials.leaves, 0, 3.7, 0));
  group.position.set(x, 0, z);
  group.scale.setScalar(scale);
  return group;
}

/** Spawn-point ring of standing stones: the visual centre of the placeholder zone. */
function stoneCircle(radius: number, count: number): Group {
  const group = new Group();
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2;
    const stone = mesh(
      new BoxGeometry(0.6, 1.8, 0.4),
      materials.stone,
      Math.cos(angle) * radius,
      0.9,
      Math.sin(angle) * radius,
    );
    stone.rotation.y = -angle;
    group.add(stone);
  }
  return group;
}

// Hand-placed so the scene is identical on every load (no gameplay meaning).
const TREES: ReadonlyArray<readonly [x: number, z: number, scale: number]> = [
  [-12, -8, 1.2],
  [-15, -2, 1],
  [-10, 6, 1.4],
  [-18, 9, 1.1],
  [9, -14, 1.3],
  [14, -9, 1],
  [18, -3, 1.2],
  [12, 11, 1.5],
  [6, 16, 1],
  [-5, 17, 1.2],
  [-20, -15, 1.4],
  [22, 14, 1.3],
  [0, -20, 1.1],
  [-24, 3, 1.5],
  [25, -12, 1.2],
];
const ROCKS: ReadonlyArray<readonly [x: number, z: number, size: number]> = [
  [-6, -11, 1.1],
  [7, 7, 0.8],
  [-9, 1, 0.6],
  [11, -4, 1.3],
  [3, -9, 0.7],
  [-3, 10, 0.9],
];
const CRATES: ReadonlyArray<readonly [x: number, y: number, z: number]> = [
  [5, 0.45, 3],
  [6, 0.45, 3.1],
  [5.5, 1.35, 3.05],
];

/** Low-poly placeholder zone: meadow, path, trees, rocks, a stone circle and a few crates. */
export function createWorldScene(): Scene {
  const scene = new Scene();
  scene.background = new Color(SKY);
  scene.fog = new Fog(SKY, 45, 110);

  scene.add(new HemisphereLight(0xdfefff, 0x4a5a33, 1.2));
  scene.add(new AmbientLight(0xffffff, 0.25));
  const sun = new DirectionalLight(0xfff1d6, 2.2);
  sun.position.set(20, 35, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -35, right: 35, top: 35, bottom: -35, far: 100 });
  scene.add(sun);

  const ground = new Mesh(new CircleGeometry(GROUND_RADIUS, 48), materials.ground);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const path = new Mesh(new BoxGeometry(2.4, 0.04, 60), materials.path);
  path.position.set(0, 0.02, 15);
  path.receiveShadow = true;
  scene.add(path);

  scene.add(stoneCircle(4, 8));
  for (const [x, z, scale] of TREES) scene.add(tree(x, z, scale));
  for (const [x, z, size] of ROCKS) {
    scene.add(mesh(new DodecahedronGeometry(size, 0), materials.rock, x, size * 0.6, z));
  }
  for (const [x, y, z] of CRATES) {
    scene.add(mesh(new BoxGeometry(0.9, 0.9, 0.9), materials.crate, x, y, z));
  }

  return scene;
}
