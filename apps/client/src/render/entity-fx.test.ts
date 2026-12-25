import { Color, Group, MeshBasicMaterial, MeshLambertMaterial, MeshStandardMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { FADE_S, FALL_S, FLASH_S, LUNGE_S } from './combat-fx';
import { EntityFx } from './entity-fx';

describe('EntityFx', () => {
  it('flashes any emissive material and restores its own emissive colour', () => {
    const lambert = new MeshLambertMaterial();
    const standard = new MeshStandardMaterial({ emissive: 0x220000 });
    const basic = new MeshBasicMaterial();
    const fx = new EntityFx(new Group(), [lambert, standard, basic], false);
    fx.flash(0);
    fx.apply(0);
    expect(lambert.emissive.r).toBeGreaterThan(0.2);
    const own = new Color(0x220000).r;
    expect(standard.emissive.r).toBeGreaterThan(own + 0.2);
    const atOnce = lambert.emissive.r;
    fx.apply(FLASH_S * 500);
    // It goes out, and it is warm: never a white silhouette.
    expect(lambert.emissive.r).toBeLessThan(atOnce);
    expect(lambert.emissive.b).toBeLessThan(lambert.emissive.r);
    fx.apply(FLASH_S * 1000 + 1);
    expect(lambert.emissive.getHex()).toBe(0);
    expect(standard.emissive.getHex()).toBe(0x220000);
  });

  it('lunges and rolls the procedural body, but not with motion off', () => {
    const body = new Group();
    const fx = new EntityFx(body, [], { fade: false });
    fx.lunge(0);
    fx.apply((LUNGE_S * 1000) / 2);
    expect(body.position.z).toBeGreaterThan(0);
    fx.setDead(true, 0);
    fx.apply(FALL_S * 1000);
    expect(body.rotation.z).toBeCloseTo(Math.PI / 2);

    const glb = new Group();
    const still = new EntityFx(glb, [], { fade: false, motion: false });
    still.lunge(0);
    still.setDead(true, 0);
    still.apply(FALL_S * 1000);
    expect(glb.position.z).toBe(0);
    expect(glb.rotation.z).toBe(0);
  });

  it('fades corpses and restores the original transparency on respawn', () => {
    const opaque = new MeshLambertMaterial();
    const glass = new MeshLambertMaterial({ transparent: true, opacity: 0.5 });
    const fx = new EntityFx(new Group(), [opaque, glass], { fade: true, motion: false });
    fx.setDead(true, 0);
    fx.apply((FALL_S + FADE_S / 2) * 1000);
    expect(opaque.transparent).toBe(true);
    expect(opaque.opacity).toBeCloseTo(0.5);
    expect(glass.opacity).toBeCloseTo(0.25);
    fx.setDead(false, 5000);
    expect(opaque.transparent).toBe(false);
    expect(opaque.opacity).toBe(1);
    expect(glass.transparent).toBe(true);
    expect(glass.opacity).toBe(0.5);
  });

  it('starts the fall at a carried-over time (model swapped in while dead)', () => {
    const fx = new EntityFx(new Group(), [], true);
    fx.setDead(true, 9000, 1000);
    expect(fx.deadSinceMs).toBe(1000);
    expect(fx.dead).toBe(true);
  });
});
