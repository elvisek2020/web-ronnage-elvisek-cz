import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { SHOT_GLIDE_S } from './shots';
import { StageCamera } from './stage-camera';

const page = { width: 1440, height: 900 };
const box = { x: 380, y: 60, width: 640, height: 600 };

function stage() {
  const camera = new PerspectiveCamera(30, 1, 0.1, 50);
  const own = new StageCamera(camera);
  own.setHead(1.55);
  own.resize(page.width, page.height, box);
  /** Where a point of the figure is on the page (px). */
  const onPage = (x: number, y: number) => {
    const at = new Vector3(x, y, 0).project(camera);
    return { x: ((at.x + 1) / 2) * page.width, y: ((1 - at.y) / 2) * page.height };
  };
  return { own, camera, onPage };
}

describe('camera of the lobby', () => {
  it('composes the whole figure for the free place between the panels', () => {
    const { own, onPage } = stage();
    own.step(null);
    const [feet, crown] = [onPage(0, 0), onPage(0, 1.8)];
    expect(feet.x).toBeCloseTo(box.x + box.width / 2, 0);
    expect(crown.y).toBeGreaterThan(box.y);
    expect(feet.y).toBeLessThan(box.y + box.height);
    // The figure takes most of the place.
    expect((feet.y - crown.y) / box.height).toBeGreaterThan(0.65);
  });

  it('keeps the feet on the painted stone when the place is tall and narrow', () => {
    const { own, onPage } = stage();
    own.step(null);
    const wide = (onPage(0, 0).y - box.y) / box.height;
    // An iPad held upright.
    const tall = { ...box, width: 300 };
    own.resize(page.width, page.height, tall);
    own.step(null);
    const feet = onPage(0, 0);
    expect((feet.y - tall.y) / tall.height).toBeCloseTo(wide, 2);
    expect(onPage(0.7, 1).x).toBeLessThan(tall.x + tall.width);
  });

  it('glides to the face in its time and back, and says when it is there', () => {
    const { own, onPage } = stage();
    own.step(null);
    expect(own.still).toBe(true);
    own.look('face', false);
    expect(own.still).toBe(false);
    let last = own.share;
    for (let t = 0; t < SHOT_GLIDE_S + 0.05; t += 1 / 60) {
      own.step(1 / 60);
      expect(own.share).toBeGreaterThanOrEqual(last);
      expect(own.share - last).toBeLessThan(0.05);
      last = own.share;
    }
    expect(own.share).toBe(1);
    expect(own.still).toBe(true);
    const eyes = onPage(0, 1.64);
    expect(eyes.y).toBeGreaterThan(box.y + box.height * 0.3);
    expect(eyes.y).toBeLessThan(box.y + box.height * 0.5);
    own.look('whole', false);
    own.step(SHOT_GLIDE_S);
    expect(own.share).toBe(0);
  });

  it('is there at once without a loop and never wanders then', () => {
    const { own, camera } = stage();
    own.look('face', true);
    own.step(null);
    expect(own.share).toBe(1);
    expect(camera.position.x).toBeCloseTo(0);
  });

  it('wanders only a little', () => {
    const { own, camera } = stage();
    for (let t = 0; t < 30; t += 1 / 30) {
      own.step(1 / 30);
      expect(Math.abs(Math.atan2(camera.position.x, camera.position.z))).toBeLessThan(0.07);
    }
  });
});
