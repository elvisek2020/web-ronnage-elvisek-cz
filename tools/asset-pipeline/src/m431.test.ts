/** M4.3.1 pipeline additions (docs/milestones/M4.3.1.md §3.5): deterministic, no vendor files. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Document, type Node } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { plannedEntry, PLANNED_SHA256 } from './build';
import { dropSmallPieces, limitTriangles, mirrorTriangles, sampleBilinear } from './cover';
import {
  coneGeometry,
  shellGeometry,
  synthesizeDeath,
  synthesizeWalk,
  type QuadrupedRig,
} from './creature-extras';
import { buildFarTree, crownBlobs, crownCones, icosphere, kmeans, trunkTube } from './far-tree';
import { createIO, parseGlb, writeGlb } from './gltf-io';
import { gradePixels, rgbaToPng } from './image';
import { PUBLIC_DIR } from './paths';
import { assemblyPlacements } from './processors';
import { ProcessSchema, recipeSources } from './recipes';
import { addTintMask, isCloth, rgbToHsv, vertexClothMask } from './tint-mask';

describe('planned recipes', () => {
  it('parse, list their sources and become a zero-byte planned manifest entry', () => {
    const process = ProcessSchema.parse({
      type: 'planned',
      sources: ['FBX/Pig.fbx'],
      clips: ['Walk', 'Idle'],
    });
    expect(recipeSources(process)).toEqual(['FBX/Pig.fbx']);
    const entry = plannedEntry(
      {
        file: 'game/creatures/boar.glb',
        kind: 'model',
        pack: 'quaternius_farm_animals',
        sources: ['FBX/Pig.fbx'],
        max_bytes: 400000,
        group: 'lazy',
      },
      process.type === 'planned' ? process.clips : undefined,
    );
    expect(entry).toMatchObject({
      sha256: PLANNED_SHA256,
      bytes: 0,
      planned: true,
      clips: ['Idle', 'Walk'],
    });
    expect(PLANNED_SHA256).toMatch(/^0{64}$/);
  });
});

describe('image grading', () => {
  it('desaturates and moves the mean colour to the target', () => {
    const data = new Uint8Array([200, 40, 40, 255, 100, 20, 20, 255, 0, 0, 0, 0]);
    gradePixels(data, { saturation: 0, meanColor: [100, 120, 60] });
    // Opaque pixels are grey × gain: their mean becomes the target (the transparent one is ignored).
    expect((data[0]! + data[4]!) / 2).toBeCloseTo(100, -0.5);
    expect((data[1]! + data[5]!) / 2).toBeCloseTo(120, -0.5);
    expect((data[2]! + data[6]!) / 2).toBeCloseTo(60, -0.5);
  });
});

describe('ground cover helpers', () => {
  it('samples textures bilinearly with wrapping', () => {
    const px = { data: new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]), width: 2, height: 1 };
    expect(sampleBilinear(px, 0.25, 0.5)[0]).toBeCloseTo(255);
    expect(sampleBilinear(px, 0.75, 0.5)[2]).toBeCloseTo(255);
  });

  it('keeps the largest pieces that fit the cap', () => {
    // Two separate triangles: a big one and a small one.
    const positions = new Float32Array([0, 0, 0, 4, 0, 0, 0, 4, 0, 10, 0, 0, 11, 0, 0, 10, 1, 0]);
    const tris = new Uint32Array([3, 4, 5, 0, 1, 2]);
    expect([...dropSmallPieces(tris, positions, 1)]).toEqual([0, 1, 2]);
  });

  it('caps triangles deterministically and mirrors winding', async () => {
    const build = () => {
      const doc = new Document();
      const buffer = doc.createBuffer();
      const sphere = icosphere(2);
      const prim = doc
        .createPrimitive()
        .setAttribute(
          'POSITION',
          doc
            .createAccessor()
            .setType('VEC3')
            .setArray(new Float32Array(sphere.positions.flat()))
            .setBuffer(buffer),
        )
        .setIndices(
          doc.createAccessor().setArray(new Uint16Array(sphere.indices)).setBuffer(buffer),
        );
      doc.createScene().addChild(doc.createNode('s').setMesh(doc.createMesh().addPrimitive(prim)));
      return { doc, prim };
    };
    const a = build();
    const b = build();
    expect(await limitTriangles(a.prim, 64)).toBeLessThanOrEqual(64);
    await limitTriangles(b.prim, 64);
    expect([...(a.prim.getIndices()?.getArray() ?? [])]).toEqual([
      ...(b.prim.getIndices()?.getArray() ?? []),
    ]);
    const before = a.prim.getIndices()?.getCount() ?? 0;
    mirrorTriangles(a.doc);
    expect(a.prim.getIndices()?.getCount()).toBe(before * 2);
    const i = a.prim.getIndices();
    expect([i?.getScalar(before), i?.getScalar(before + 1), i?.getScalar(before + 2)]).toEqual([
      i?.getScalar(0),
      i?.getScalar(2),
      i?.getScalar(1),
    ]);
  });
});

describe('far trees', () => {
  const leaves: [number, number, number][] = [];
  for (let i = 0; i < 60; i++) {
    const a = i * 0.7;
    leaves.push([Math.cos(a) * (1 + (i % 3)), 4 + (i % 5) * 0.4, Math.sin(a) * (1 + (i % 2))]);
  }

  it('k-means is deterministic and covers every point', () => {
    const a = kmeans(leaves, 4);
    const b = kmeans(leaves, 4);
    expect(a).toEqual(b);
    expect(a.centers).toHaveLength(4);
    expect(new Set(a.assignment).size).toBe(4);
  });

  it('builds blobs, cones and a trunk within the triangle budget', () => {
    const options = {
      crowns: 5,
      detail: 1,
      radiusScale: 1.7,
      lumpiness: 0.08,
      color: [0.1, 0.2, 0.05] as [number, number, number],
      undersideDarken: 0.15,
    };
    const blobs = crownBlobs(leaves, options);
    expect(blobs.indices.length / 3).toBe(5 * 80);
    expect(crownBlobs(leaves, options)).toEqual(blobs);
    const cones = crownCones(leaves, { ...options, crowns: 4 });
    expect(cones.indices.length / 3).toBe(4 * 8 * 2);
    const bark: [number, number, number][] = [
      [0.2, 0, 0],
      [-0.2, 0, 0.1],
      [0.1, 2, 0],
      [-0.1, 3, 0.1],
    ];
    const trunk = trunkTube(bark, 3, 6, [0.1, 0.05, 0.02]);
    expect(trunk.indices.length / 3).toBe(6 * 2 * 2);
    expect(Math.min(...trunk.positions.filter((_, i) => i % 3 === 1))).toBe(0);
  });

  it('replaces a tiny tree by its far variant, byte-identical on a second run', async () => {
    const tree = () => {
      const doc = new Document();
      const buffer = doc.createBuffer();
      const prim = (points: number[], name: string) =>
        doc
          .createPrimitive()
          .setAttribute(
            'POSITION',
            doc
              .createAccessor()
              .setType('VEC3')
              .setArray(new Float32Array(points))
              .setBuffer(buffer),
          )
          .setIndices(
            doc
              .createAccessor()
              .setArray(new Uint16Array([...Array(points.length / 3).keys()]))
              .setBuffer(buffer),
          )
          .setMaterial(doc.createMaterial(name).setBaseColorFactor([0.2, 0.5, 0.1, 1]));
      const mesh = doc
        .createMesh('Tree')
        .addPrimitive(prim([0.2, 0, 0, -0.2, 0, 0, 0, 3, 0], 'Bark'))
        .addPrimitive(prim(leaves.slice(0, 30).flat(), 'Leaves'));
      doc.createScene().addChild(doc.createNode('Tree').setMesh(mesh));
      return doc;
    };
    const run = async () => {
      const doc = tree();
      await buildFarTree(doc, {
        leafMaterial: /Leaves/,
        trunkSides: 6,
        shape: 'blobs',
        crowns: 3,
        detail: 1,
        radiusScale: 1.7,
        lumpiness: 0.08,
        undersideDarken: 0.15,
        leafTone: 0.75,
        barkTone: 0.8,
      });
      return writeGlb(doc);
    };
    const a = await run();
    const b = await run();
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    const doc = await createIO().readBinary(a);
    const nodes = doc
      .getRoot()
      .listNodes()
      .filter((n) => n.getMesh());
    expect(nodes.map((n) => n.getName())).toEqual(['Tree']);
    const prims = nodes[0]?.getMesh()?.listPrimitives() ?? [];
    expect(prims).toHaveLength(1);
    expect(prims[0]?.getAttribute('COLOR_0')).not.toBeNull();
    expect((prims[0]?.getIndices()?.getCount() ?? 0) / 3).toBeLessThanOrEqual(500);
  });
});

describe('creature kitbash', () => {
  it('builds a ridged shell blended between two joints and closed cones', () => {
    const shell = shellGeometry({
      center: [0, 1, 1],
      radii: [1, 1.5, 0.8],
      up: 'z',
      forward: 'y',
      segments: 12,
      rings: 4,
      ridge: 0.2,
      color: [0.7, 0.7, 0.7],
      seamDarken: 0.4,
      joints: [3, 4],
      blend: [0, 2],
    });
    expect(shell.indices.length / 3).toBe(12 * 4 * 2);
    // Front vertices belong to joint 3, back ones to joint 4.
    const weights = shell.skinning.filter((_, i) => i % 3 === 2);
    expect(Math.max(...weights)).toBe(1);
    expect(Math.min(...weights)).toBe(0);
    const zs = shell.positions.filter((_, i) => i % 3 === 2);
    expect(Math.min(...zs)).toBeCloseTo(1);
    const cones = coneGeometry([
      { base: [0, 0, 0], tip: [0, 0, 1], radius: 0.1, sides: 5, color: [1, 1, 1], joint: 2 },
    ]);
    expect(cones.indices.length / 3).toBe(10);
    expect(new Set(cones.skinning.filter((_, i) => i % 3 === 0))).toEqual(new Set([2]));
  });

  function rig(): { doc: Document; rig: QuadrupedRig; foot: Node } {
    const doc = new Document();
    doc.createBuffer();
    const root = doc.createNode('root');
    const body = doc.createNode('Body').setTranslation([0, 0.5, 0]);
    const head = doc.createNode('Head').setTranslation([0, 0.1, 0.5]);
    const leg = doc.createNode('UpLeg').setTranslation([0.2, 0, 0.3]);
    const low = doc.createNode('LowLeg').setTranslation([0, -0.25, 0]);
    const foot = doc.createNode('Foot').setTranslation([0.2, 0, 0.3]);
    root.addChild(body).addChild(foot);
    body.addChild(head).addChild(leg);
    leg.addChild(low);
    doc.createScene().addChild(root);
    return {
      doc,
      foot,
      rig: {
        body,
        head,
        legs: [{ joint: leg, phase: 0 }],
        followers: [{ joint: foot, parent: low }],
      },
    };
  }

  it('synthesises walk and death clips deterministically, feet follow the legs', async () => {
    const run = async () => {
      const r = rig();
      synthesizeWalk(r.doc, 'Walk', r.rig, {
        durationS: 1,
        keys: 8,
        swingDeg: 25,
        bobM: 0.02,
        nodDeg: 4,
      });
      synthesizeDeath(r.doc, 'Death', r.rig, {
        durationS: 1.2,
        keys: 6,
        rollDeg: 90,
        sinkM: 0.2,
        relaxDeg: 20,
      });
      return { bytes: await writeGlb(r.doc), doc: r.doc, foot: r.foot };
    };
    const a = await run();
    const b = await run();
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
    const clips = a.doc.getRoot().listAnimations();
    expect(clips.map((c) => c.getName())).toEqual(['Walk', 'Death']);
    const walk = clips[0];
    const footTrack = walk
      ?.listChannels()
      .find((c) => c.getTargetNode() === a.foot && c.getTargetPath() === 'translation');
    const values = footTrack?.getSampler()?.getOutput()?.getArray();
    expect(values).toBeDefined();
    // A quarter period in, the leg has swung forward: the foot moved along +Z.
    const z0 = values?.[2] ?? 0;
    const zQuarter = values?.[2 * 3 + 2] ?? 0;
    expect(zQuarter).not.toBeCloseTo(z0, 3);
    // Death ends lying on the side: the body translation sank by 0.2 m.
    const death = clips[1];
    const bodyT = death
      ?.listChannels()
      .find((c) => c.getTargetNode()?.getName() === 'Body' && c.getTargetPath() === 'translation')
      ?.getSampler()
      ?.getOutput()
      ?.getArray();
    expect(bodyT?.[bodyT.length - 2]).toBeCloseTo(0.3, 4);
  });
});

describe('town well assembly placements', () => {
  it('rings place count × courses pieces with staggered courses', () => {
    const placements = assemblyPlacements({
      pieces: [{ source: 'roof.gltf', position: [0, 2, 0], rotation_deg: [0, 0, 0], scale: 1 }],
      rings: [
        {
          sources: ['a.gltf', 'b.gltf'],
          center: [0, 0, 0],
          radius: 1,
          count: 4,
          courses: 2,
          course_height: 0.2,
          stagger: true,
          scale: 1,
        },
      ],
    });
    expect(placements).toHaveLength(9);
    expect(placements.slice(1).map((p) => p.source)).toEqual([
      'a.gltf',
      'b.gltf',
      'a.gltf',
      'b.gltf',
      'a.gltf',
      'b.gltf',
      'a.gltf',
      'b.gltf',
    ]);
    // First ring piece at angle 0 → x = radius; the second course is turned by half a step.
    expect(placements[1]?.matrix[12]).toBeCloseTo(1);
    expect(placements[5]?.matrix[13]).toBeCloseTo(0.2);
    expect(placements[5]?.matrix[12]).toBeCloseTo(Math.cos(Math.PI / 4));
  });
});

describe('outfit tint mask', () => {
  it('classifies cloth by HSV and votes per vertex', () => {
    expect(rgbToHsv(0, 255, 0)[0]).toBeCloseTo(120);
    const green = [{ hue: [60, 170], sat: [0.18, 1], val: [0.06, 1] }] as const;
    expect(isCloth(40, 120, 30, green)).toBe(true);
    expect(isCloth(120, 70, 30, green)).toBe(false);
    // Two triangles sharing an edge: left on cloth (u < 0.5), right on leather.
    const uvs = new Float32Array([0, 0, 0.4, 0, 0, 1, 0.6, 0, 1, 0, 1, 1]);
    const mask = vertexClothMask(uvs, [0, 1, 2, 3, 4, 5], 6, (u) => u < 0.5);
    expect([...mask]).toEqual([1, 1, 1, 0, 0, 0]);
  });

  it('adds a float _TINT_MASK and lifts cloth texels', async () => {
    const size = 8;
    const rgba = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        rgba.set(x < size / 2 ? [20, 60, 15, 255] : [120, 70, 30, 255], (y * size + x) * 4);
      }
    }
    const doc = new Document();
    const buffer = doc.createBuffer();
    const texture = doc
      .createTexture('t')
      .setImage(await rgbaToPng(rgba, size, size))
      .setMimeType('image/png');
    const prim = doc
      .createPrimitive()
      .setAttribute(
        'POSITION',
        doc.createAccessor().setType('VEC3').setArray(new Float32Array(9)).setBuffer(buffer),
      )
      .setAttribute(
        'TEXCOORD_0',
        doc
          .createAccessor()
          .setType('VEC2')
          .setArray(new Float32Array([0.1, 0.1, 0.2, 0.9, 0.3, 0.5]))
          .setBuffer(buffer),
      )
      .setIndices(
        doc
          .createAccessor()
          .setArray(new Uint16Array([0, 1, 2]))
          .setBuffer(buffer),
      )
      .setMaterial(doc.createMaterial('cloth').setBaseColorTexture(texture));
    const shares = await addTintMask(
      doc,
      [prim],
      [{ hue: [60, 170], sat: [0.18, 1], val: [0.06, 1], lift_mean: 120 }],
    );
    expect(shares).toEqual([1]);
    const mask = prim.getAttribute('_TINT_MASK');
    expect(mask?.getComponentType()).toBe(5126);
    expect(mask?.getNormalized()).toBe(false);
    expect([...(mask?.getArray() ?? [])]).toEqual([1, 1, 1]);
  });

  it('ships the mask on every outfit GLB as a plain float (built files)', async () => {
    for (const name of ['ranger_sturdy', 'ranger_slender', 'peasant_sturdy', 'peasant_slender']) {
      const bytes = new Uint8Array(
        await readFile(join(PUBLIC_DIR, `game/characters/outfit_${name}.glb`)),
      );
      const { json } = parseGlb(bytes) as {
        json: {
          meshes: { primitives: { attributes: Record<string, number> }[] }[];
          accessors: { componentType: number; normalized?: boolean }[];
        };
      };
      const masks = json.meshes
        .flatMap((m) => m.primitives)
        .map((p) => p.attributes._TINT_MASK)
        .filter((index): index is number => index !== undefined);
      expect(masks.length, name).toBeGreaterThan(0);
      for (const index of masks) {
        expect(json.accessors[index]?.componentType).toBe(5126);
        expect(json.accessors[index]?.normalized ?? false).toBe(false);
      }
    }
  });
});
