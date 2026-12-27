import { expect, it } from 'vitest';
import { FIND_SHAPES } from '../../render/finds/shapes';
import { FIND_DRAWINGS } from './drawings';

it('every thing of the shelf has a drawing for the card (and `render/finds` holds the shapes against the content)', () => {
  expect(Object.keys(FIND_DRAWINGS).sort()).toEqual(Object.keys(FIND_SHAPES).sort());
});
