/** The stance of the lobby, measured on the shipped models: feet stay, the head finds you, a staff stands on the ground. */
import { Box3, type Object3D, Vector3 } from 'three';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installFakeDocument } from '../../ui/admin/test-dom';
import { setWorldCover } from '../world-cover';
import { equippedGearOf, resolveLook } from './appearance-render';
import { CharacterFigure } from './character-figure';
import { dressCacheOf } from './wardrobe/dress-cache';
import { piecesOfWorn } from './wardrobe/pieces';
import {
  hasContent,
  shippedCatalogs,
  shippedRegistry,
  type ShippedRegistry,
} from './wardrobe/shipped-fixture';

const IDLE = { walkedM: 0, moving: false, full: true };

describe.skipIf(!hasContent)('somebody who stands in front of you', () => {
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

  async function stands(classId: string, body: string, weapon: string, offhand: string) {
    installFakeDocument();
    setWorldCover('build');
    const look = resolveLook(
      render,
      classId,
      '#888888',
      { body },
      equippedGearOf(weapon, offhand, items),
      piecesOfWorn('', classId, render.visuals.wardrobe, items),
    );
    const figure = new CharacterFigure(look, {
      registry,
      catalog: render,
      models: true,
      showWeapon: true,
    });
    await vi.waitFor(() => expect(figure.modelShown).toBe(true));
    const bone = (name: string): Object3D => figure.root.getObjectByName(name)!;
    const place = (name: string) => bone(name).getWorldPosition(new Vector3());
    /** Where the face points (rad round the figure). */
    const facing = () => {
      const ahead = new Vector3(0, 0, 1).transformDirection(bone('eye_l').matrixWorld);
      return Math.atan2(ahead.x, ahead.z);
    };
    const run = (seconds: number, yaw: number) => {
      figure.setViewer(yaw, false);
      for (let t = 0; t < seconds; t += 1 / 30) figure.update(1 / 30, t * 1000, IDLE);
      figure.root.updateMatrixWorld(true);
    };
    return { figure, place, facing, run, bone };
  }

  const people = [
    ['class.warden', 'sturdy', 'item.oak_cudgel', 'item.wooden_buckler'],
    ['class.warden', 'slender', 'item.oak_cudgel', 'item.wooden_buckler'],
    ['class.rune_mage', 'sturdy', 'item.apprentice_staff', ''],
    ['class.rune_mage', 'slender', 'item.apprentice_staff', ''],
  ] as const;

  it.each(people)(
    '%s (%s) keeps the feet on the ground and in place',
    async (classId, body, weapon, offhand) => {
      const { figure, place, run } = await stands(classId, body, weapon, offhand);
      run(0.1, 0);
      const [left, right] = [place('foot_l'), place('foot_r')];
      for (const yaw of [0.6, -0.6, 0]) {
        run(2.5, yaw);
        expect(place('foot_l').distanceTo(left)).toBeLessThan(0.004);
        expect(place('foot_r').distanceTo(right)).toBeLessThan(0.004);
      }
      // As high over the ground as the model was built.
      expect(left.y).toBeCloseTo(right.y, 2);
      expect(left.y).toBeGreaterThan(0.05);
      expect(left.y).toBeLessThan(0.1);
      figure.dispose();
    },
  );

  it('looks at you from both sides and not over the shoulder', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.9);
    const { figure, facing, run } = await stands(...people[0]);
    for (const yaw of [0.7, -0.7]) {
      run(3, yaw);
      expect(facing()).toBeCloseTo(yaw, 1);
    }
    run(3, Math.PI);
    // Ahead, or at one of the places it glances at by itself.
    expect(Math.abs(facing())).toBeLessThan(0.5);
    figure.dispose();
    vi.restoreAllMocks();
  });

  it('lets club and shield sink while somebody looks at the face, and lets the staff slip down through the hand', async () => {
    const [warden, mage] = [people[0], people[2]];
    const { figure, place } = await stands(...warden);
    const heights = (near: number, one: CharacterFigure) => {
      one.setViewer(0, true, near);
      one.update(0, 0, IDLE);
      one.root.updateMatrixWorld(true);
      return [place('hand_l').y, place('hand_r').y, place('upperarm_r').y] as const;
    };
    const [left, right] = heights(0, figure);
    const [leftNear, rightNear, shoulder] = heights(1, figure);
    expect(right - rightNear).toBeGreaterThan(0.15);
    expect(left - leftNear).toBeGreaterThan(0.02);
    expect(shoulder - rightNear).toBeGreaterThan(0.4);
    figure.dispose();
    const old = await stands(...mage);
    const hand = () => old.place('hand_r').y;
    old.figure.setViewer(0, true, 0);
    old.figure.update(0, 0, IDLE);
    old.figure.root.updateMatrixWorld(true);
    const before = hand();
    const head = () =>
      new Box3().setFromObject(
        old.bone('hand_r').children.find(({ userData }) => userData.held === true)!,
      ).max.y;
    const high = head();
    old.figure.setViewer(0, true, 1);
    old.figure.update(0, 0, IDLE);
    old.figure.root.updateMatrixWorld(true);
    expect(before - hand()).toBeGreaterThan(0.1);
    // Its head stands behind no title and before no face.
    expect(high).toBeGreaterThan(1.8);
    expect(head()).toBeLessThan(1.2);
    old.figure.dispose();
  });

  it('stands the staff on the ground', async () => {
    for (const [classId, body, weapon, offhand] of people.slice(2)) {
      const { figure, bone, run } = await stands(classId, body, weapon, offhand);
      run(0.5, 0);
      const staff = bone('hand_r').children.find(({ userData }) => userData.held === true)!;
      const { min } = new Box3().setFromObject(staff, true);
      expect(Math.abs(min.y)).toBeLessThan(0.03);
      figure.dispose();
    }
  });
});
