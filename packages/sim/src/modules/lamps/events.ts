declare module '../../core/events' {
  interface SimEvents {
    /** P3: a lamp of the group was lit (again) or went out. */
    'lamps.changed': { zoneId: string; id: string };
  }
}
export {};
