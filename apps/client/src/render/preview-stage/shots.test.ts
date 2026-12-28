import { expect, it } from 'vitest';
import { glide, shotForChange } from './shots';

const look = {
  body: 'sturdy',
  skin: 'fair',
  hair: 'short',
  hair_color: 'black',
  beard: 'full',
  outfit_color: 'natural',
};

it('goes to the face for what is chosen on the face, to the whole figure for the rest', () => {
  for (const change of [
    { hair: 'long' },
    { skin: 'deep' },
    { beard: 'none' },
    { hair_color: 'white', beard: 'none' },
  ])
    expect(shotForChange(look, { ...look, ...change }, 'whole')).toBe('face');
  for (const change of [
    { outfit_color: 'red' },
    { body: 'slender' },
    { hair: 'long', outfit_color: 'red' },
  ])
    expect(shotForChange(look, { ...look, ...change }, 'face')).toBe('whole');
  // Somebody new, and nothing new.
  expect(shotForChange(null, look, 'face')).toBe('whole');
  expect(shotForChange(look, { ...look }, 'face')).toBe('face');
});

it('starts and ends softly', () => {
  expect([-1, 0, 0.5, 1, 2].map(glide)).toEqual([0, 0, 0.5, 1, 1]);
  expect(glide(0.1)).toBeLessThan(0.01);
});
