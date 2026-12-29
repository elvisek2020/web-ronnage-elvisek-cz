import { BugReportViewSchema, bugReportViewPath } from '@ronnage/protocol';
import { TokenMap } from '@ronnage/shared';
import { MathUtils } from 'three';
import { describe, expect, it } from 'vitest';
import { TIDE } from '../features/tide/public';
import type { PlayerSnapshot } from '../net';
import { CameraRig, yawOfLookHeading } from '../render/camera-rig';
import { parsePhotoParams } from '../render/photo/photo-params';
import type { TideSource } from '../tide/tide-now';
import { reportContextOf, type ReportedPicture, type ReportedWorld } from './report-view';

const graphics = { quality: 'medium', saveBattery: false } as const;

function visit(changes: Partial<ReportedWorld> = {}): ReportedWorld {
  return {
    character: { id: 'c1' },
    zoneId: 'zone.greenhollow',
    selfId: 1,
    players: new Map([
      [1, { x: 919.4, z: 540.1, heading: -Math.PI / 2 } as PlayerSnapshot],
      [2, { name: 'Bořivoj' } as PlayerSnapshot],
    ]),
    mobs: new Map([[5, { templateId: 'mob.ash_stoker' }]]),
    targetId: 5,
    host: { windows: { openIds: () => ['skills'] } },
    services: new TokenMap(),
    ...changes,
  };
}

function picture(look = 135, tilt = 40, dist = 22): ReportedPicture {
  const rig = new CameraRig();
  rig.setView(look, tilt, dist);
  return {
    rig,
    world: {
      atmosphere: {
        state: () => ({ timeOfDay: 0.93333, weather: 'rain', biome: 'valley', exposure: 1 }),
      },
    },
    heightAt: () => 12.3456,
  };
}

describe('what a report says of the place', () => {
  it('is the camera, the figure, the sky and the page, in numbers and ids the wire takes', () => {
    const { position, view } = reportContextOf(visit(), picture(), { graphics });
    expect(position).toEqual({ x: 919.4, z: 540.1 });
    expect(view).toEqual({
      camera: { look: 135, tilt: 40, dist: 22 },
      heading: 270,
      floorM: 12.35,
      time: 0.9333,
      weather: 'rain',
      quality: 'medium',
      touch: false,
      windows: ['skills'],
      target: 'mob.ash_stoker',
    });
    expect(BugReportViewSchema.safeParse(view).success).toBe(true);
  });

  it('says how the sea stands where there is a tide, and never who else was selected', () => {
    const services = new TokenMap();
    const now = () => ({ share: 0.12345, phase: 'rising' });
    services.set(TIDE, { now } as unknown as TideSource);
    const { view } = reportContextOf(visit({ services, targetId: 2 }), picture(), { graphics });
    expect(view?.tide).toEqual({ share: 0.123, rising: true });
    expect(view).not.toHaveProperty('target');
  });

  it('has no view without a picture or before the character is there', () => {
    expect(reportContextOf(visit(), null, { graphics })).toMatchObject({ view: null });
    expect(reportContextOf(visit({ selfId: null }), picture(), { graphics })).toEqual({
      characterId: 'c1',
      zoneId: 'zone.greenhollow',
      position: null,
      view: null,
    });
  });

  it.each([0, 45.5, 181, 359.9])('the photo mode looks the same way (%s°)', (look) => {
    const seen = picture(look, 33.3, 17.25);
    const { position, view } = reportContextOf(visit(), seen, { graphics });
    const path = bugReportViewPath(position, view, 'class.rune_mage');
    const params = parsePhotoParams((path ?? '').slice(1));
    expect(params).toMatchObject({
      ...{ view: 'custom', x: 919.4, z: 540.1, h: 0, tilt: 33.3, dist: 17.25, time: 0.9333 },
      ...{ weather: 'rain', quality: 'medium', figure: 'idle', people: true, ui: null },
      person: { classId: 'class.rune_mage' },
    });
    expect(yawOfLookHeading(params!.look)).toBeCloseTo(seen.rig.currentYaw, 5);
    const faces = MathUtils.euclideanModulo(params!.look + params!.turn, 360);
    expect(faces).toBeCloseTo(270, 5);
  });
});
