/**
 * R2.3: what the client needs of the chains of events, baked in as `__EVENT_GUIDE__` (apps/client/vite.config.ts). Where things
 * are and how they look; how many creatures come and what a step pays stays on the server. Pure, type-only imports, no I/O
 * (vite.config.ts imports it by path like guide.ts).
 */
import type { AftermathLook, ChainStepKind, EventChain, EventObject } from './event-chains';
import type { EventsContent } from './events';
import type { TideMoment } from './tide';

/** One step as the client draws it: words, place and the object; never how many come and what it pays. */
export interface EventStepGuide {
  id: string;
  kind: ChainStepKind;
  nameKey: string;
  place: { x: number; z: number; radius: number };
  /** `hunt`: name of the target is `<target>.name`. */
  target?: string;
  object?: EventObject;
  /** P5 `douse`: its points went out and are lit again, instead of put out. */
  lights?: true;
  /** P5: the sea ends it at this moment of the tide (`untilMomentMs` of @ronnage/shared). */
  until?: TideMoment;
}
export interface EventAftermathGuide {
  id: string;
  nameKey: string;
  look: AftermathLook;
  places: { x: number; z: number; radius: number }[];
  /** P5: the sea announces itself so much sooner (ms) while it lasts. */
  warningMoreMs?: number;
}
export interface EventChainGuide {
  id: string;
  nameKey: string;
  zone: string;
  /** From here on one has a part in it (`helpers_from`, else `min_level`): banner, marks, things to use. */
  minLevel: number;
  steps: EventStepGuide[];
  aftermaths: EventAftermathGuide[];
}

const circleOf = ({ center, radius }: EventChain['steps'][string]['place']) => ({
  ...center,
  radius,
});

/** The chains of the content for the client build (`__EVENT_GUIDE__`); empty without any. */
export function eventGuideOf(events: Pick<EventsContent, 'chains'> | undefined): EventChainGuide[] {
  return (events?.chains ?? []).map((chain) => ({
    id: chain.id,
    nameKey: chain.name_key,
    zone: chain.zone,
    minLevel: chain.helpers_from ?? chain.min_level,
    steps: Object.entries(chain.steps).map(([id, step]) => ({
      id,
      kind: step.kind,
      nameKey: step.name_key,
      place: circleOf(step.place),
      ...(step.kind === 'hunt' && { target: step.target }),
      ...(step.kind === 'douse' && { object: step.object }),
      ...(step.kind === 'douse' && step.lights && { lights: step.lights }),
      ...(step.until && { until: step.until }),
    })),
    aftermaths: Object.entries(chain.aftermaths).map(([id, aftermath]) => ({
      id,
      nameKey: aftermath.name_key,
      look: aftermath.look,
      places: aftermath.places.map(circleOf),
      ...(aftermath.warning_more_s !== undefined && {
        warningMoreMs: aftermath.warning_more_s * 1000,
      }),
    })),
  }));
}
