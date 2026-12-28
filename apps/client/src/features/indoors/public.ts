/** H1: what others may know of rooms (docs/modules/client-indoors.md): where the own character is and when it goes through a door. */
import { serviceToken } from '@ronnage/shared';

export interface Indoors {
  /** Name of the room the own character is in (`map.floors[].room`), null = under the sky. */
  room(): string | null;
  /** Called with the new room at every door; returns how to stop. */
  watch(listener: (room: string | null) => void): () => void;
}

export const INDOORS = serviceToken<Indoors>('indoors');
