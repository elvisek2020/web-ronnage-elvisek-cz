/** How points of a person in its rest pose are stored: 16-bit steps in one cube for everybody, 0.04 mm a step. */
import { Matrix4 } from 'three';

/** Half the size of the cube and the height of its middle (m). */
const CUBE_HALF_M = 1.3;
const CUBE_CENTER_Y_M = 0.95;
/** Steps from the middle to a side. */
export const DRESS_STEPS = 32767;

/** Stored position -> metres of the rest pose; the bind matrix of every mesh drawn with a dress. */
export const DRESS_BIND = new Matrix4()
  .makeScale(CUBE_HALF_M, CUBE_HALF_M, CUBE_HALF_M)
  .setPosition(0, CUBE_CENTER_Y_M, 0);
