/**
 * M6.2 photo mode URL contract (docs/milestones/M6.2.md §11.10). FINAL CONTRACT (designer); the
 * photo mode itself (boot without network, free camera, readiness flag) is W4's
 * (render/photo/photo-mode.ts), the capture procedure is in M6.2.md §17.
 *
 *   /?debug=photo&view=<name>[&x=&z=&look=&tilt=&dist=&h=&fov=&time=&weather=&quality=&hud=&ui=
 *     &discover=&figure=&freeze=]
 *
 * - `debug=photo` (also inside a comma list, like `debug=render,photo`) turns it on in dev AND
 *   production builds: it boots straight into the zone scene of `zone.greenhollow` without login
 *   or server (the map is part of the build anyway), no entities except the optional figure.
 * - `view` = a preset of ./views.ts; every other parameter overrides the preset.
 * - Camera: `x`,`z` = look-at point (m), its height = terrain height + `h` (m, default 1.5);
 *   `look` = direction the camera looks in degrees, heading convention (0 = +z/south,
 *   90 = +x/east, 180 = north, 270 = west); `tilt` = degrees below the horizon the camera looks
 *   down (2–90, 90 = straight down); `dist` = camera distance from the look-at point (1–900 m); `fov` = vertical FOV
 *   (20–90°, default 45). The camera never goes below terrain + 1.5 m.
 * - `time` = time of day 0–1 (0 = midnight, 0.5 = noon); `weather` = a `WEATHER_KINDS` value.
 * - `quality` = low | medium | high (default: stored setting); `hud=0` hides every overlay
 *   (default 0 in photo mode), `hud=1` shows the debug render stats.
 * - `ui=atlas` opens the world atlas over the scene; `discover=all|none` (default all) decides
 *   which waystones/landmarks count as discovered in the atlas and the waystone glow.
 * - `figure=walk|idle|run|sit|none` (default none) puts one character figure at (x, z) facing `look`; with
 *   `sit` it rests on the ground, and so does its `crowd`.
 * - `buckles=3333333` (V3) steps of the seven buckles in the order of `EQUIP_SLOTS`; step 3 glows.
 * - `worn=<head>,<chest>,<legs>,<hands>,<feet>` (M6.5) dresses the figure in five items without the
 *   prefix (`worn=guild_helm,guild_armor,guild_leggings,guild_gloves,guild_boots`); an empty place shows
 *   simple clothes, an empty head the hair. Without `worn` the figure wears the outfit of its class.
 *   `weapon=`, `offhand=` = item ids (absent = nothing in that hand), `class=rune_mage`
 *   and one parameter per slot of the appearance (`body=slender&hair=long&beard=full&skin=&hair_color=
 *   &outfit_color=`). Any of them puts an idle figure there when `figure` is absent.
 *   `turn=<deg>` turns the figure away from the direction of the camera (180 = it shows its face).
 * - `foes=<mob>,<mob>` (R2.2) = creatures that are people (`ash_stoker`, without the prefix) side by side at (x, z), facing the camera.
 * - `crowd=<n>` (M6.5, 0–200) = that many people around the figure in random clothes (the same ones every
 *   time); they walk in circles with `figure=walk|run`.
 * - `hold=1` (M6.3) keeps a walking or running figure on the spot (its animation plays on).
 * - `people=1` (M6) puts the people of the zone into their places; `npc=<name>` (`smith_radim`) does
 *   the same and looks at that person from the front (`look`, `x`, `z` still win), `talk=1` lets it
 *   talk. Somebody who walks (M6.5) is where the hour of `time` puts it and the camera goes along.
 * - `quest=<object>` (M6.1, `wild_thyme`) shows that quest object at all its points and looks at point
 *   `point=<n>` (default 0) from the front (`look`, `x`, `z` still win).
 * - `fires=<x>,<z>;<x>,<z>` (R2.3) = fires of an event that burn since long ago, the first `cold=<n>` of them put out;
 *   `air=calm|smoke` = the air of an aftermath around (x, z).
 * - R2.4, on the top of Černá Hláska and at its foot (`photo-summit.ts`): `portal=asleep|calling|open` = the light in all arches,
 *   `bowl=low|calling|empty|quiet` = the fire bowl, `guardian=stands|rises|kneels|fades` with `heat=<0–1>`, `mark=spark|sweep|beam|
 *   cinder|breath`, `arena=1` = the hem of the arena, `shimmer=1` = light round the figure; `share=<0–1>` holds what goes on.
 * - `tide=<0–1>` (P1) = how high the sea stands over the shoals (0 = low water, the default), `rising=1` = the current runs home, else out,
 *   `wave=<0–1>` = the light on the chain is there (0 = the stone, 1 = the beach), absent = it is dark. `carry=<deg>` = the ring of the four
 *   seconds round the figure, half full, its arrow there (as `look`: 0 = south); `ride=1` = the figure is carried.
 * - P2 to P5 (`photo-shoals.ts`): `cabin=1` = the cabin in the sand, `cabin=<s>` = so long before Pan domácí strikes; `word=calls|fight|over|said` = the stone
 *   Zpátky, with `heat=<0–1>`; `lamps=<n>` = so many of the lamps beside Dvorek burn, `left=<0–1>` of their time; `lights=<0–9>` = the lights over the
 *   sea, `far=1` = the lamp of Pan domácí from afar; `load=1` = the boat west of Brodec with its goods; `relit=1` = the `fires` are lamps, the `cold` ones burn again.
 * - `freeze=1` pins animation time (water, clouds, wind, particles) to 100 s for repeatable shots.
 * - `awaken=<s>` (W4 addition) shows the waystone awakening burst at (x, z), held that many
 *   seconds in (0–3.6; bible §11 shot "probuzení cestovního kamene").
 *
 * When the scene is complete (terrain and props around the camera built, assets of the view
 * loaded or failed to procedural, 30 frames drawn since) photo mode sets
 * `globalThis.__ronnagePhoto = { ready: true, view, frame, calls, triangles, fps, resolutionScale }`.
 * Round 1: fps is measured with the renderer's dynamic resolution on (as in the game);
 * `globalThis.__ronnagePhotoFullRes()` turns it off for a full-resolution screenshot.
 */
import {
  AFTERMATH_LOOKS,
  CHAIN_LIMITS,
  WEATHER_KINDS,
  type AftermathLook,
  type WeatherKind,
} from '@ronnage/content-schema';
import { decodeBuckles, encodeBuckles, encodeWorn, WORN_SLOTS } from '@ronnage/protocol';
import type { RenderQuality } from '../render-quality';
import { photoModeRequested } from './photo-flag';
import { PHOTO_DREAM_THINGS, type PhotoDream } from './photo-dream';
import { PHOTO_TRIAL_THINGS, type PhotoTrial } from './photo-trial';
import { PHOTO_WORDS, type PhotoShoals } from './photo-shoals';
import type { PhotoSummit } from './photo-summit';
import type { PhotoTide } from './photo-tide';
import { PHOTO_ZONE_SIZE_M, PHOTO_VIEWS, type PhotoView } from './views';

export type PhotoQuality = 'low' | 'medium' | 'high';
const FIGURES = ['walk', 'idle', 'run', 'sit', 'none'] as const;
export type PhotoFigure = (typeof FIGURES)[number];

/** Appearance slots with a parameter of their own (content/appearance.yaml). */
const APPEARANCE_PARAMS = ['body', 'skin', 'hair', 'hair_color', 'beard', 'outfit_color'] as const;
const MAX_CROWD = 200;

/** M6.5: who the figure is and what it wears. */
export interface PhotoPerson {
  /** `class.warden`; null = the first class of the catalog. */
  classId: string | null;
  /** Encoded selection (`body=slender;hair=long`), the class defaults for the rest. */
  appearance: string;
  /** What it wears (`encodeWorn`), '' = nothing; null = not said, the outfit of the class. */
  worn: string | null;
  /** Item ids, '' = nothing in that hand. */
  weapon: string;
  offhand: string;
  /** V3: steps of its buckles (`encodeBuckles`, `buckles=3333333`); absent = none. */
  buckles?: string;
}

export interface PhotoParams {
  /** Name of the preset used (`custom` without `view`). */
  view: string;
  x: number;
  z: number;
  h: number;
  look: number;
  tilt: number;
  dist: number;
  fov: number;
  time: number;
  weather: WeatherKind;
  quality: PhotoQuality | null;
  hud: boolean;
  ui: 'atlas' | null;
  discover: 'all' | 'none';
  figure: PhotoFigure;
  /** M6.5: the figure's class, look, clothes and weapons. */
  person: PhotoPerson;
  /** M6.5: turn of the figure against the direction of the camera (degrees). */
  turn: number;
  /** M6.5: number of people around the figure. */
  crowd: number;
  /** R2.2: ids of creatures that are people. */
  foes: readonly string[];
  /** M6.3: the figure walks on the spot (`hold=1` or the preset). */
  hold: boolean;
  freeze: boolean;
  /** M6: the people of the zone stand in their places. */
  people: boolean;
  /** M6: id of the person the camera looks at (`npc.smith_radim`), null = none. */
  npc: string | null;
  /** M6: that person talks. */
  talk: boolean;
  /** M6.1: id of the quest object the camera looks at and which of its points, null = none. */
  quest: { objectId: string; point: number } | null;
  /** R2.3: fires of an event (`fires=801,655;806,660`), the first `cold` of them put out. */
  fires: readonly { readonly x: number; readonly z: number; readonly burns: boolean }[];
  /** P5: they are lamps. */
  relit: boolean;
  /** P2 to P5; null = nothing of it is asked for. */
  shoals: PhotoShoals | null;
  /** R2.3: the air of an aftermath around the point the camera looks at (`air=calm`, `air=smoke`), null = as always. */
  air: AftermathLook | null;
  /** R2.4: arches, bowl, guardian, marks; null = none of them is asked for. */
  summit: PhotoSummit | null;
  /** V1: crusts, clods, the glow and the body of a dream; null = none of them is asked for. */
  dream: PhotoDream | null;
  /** HN, PV1: the two trials on the top of Hláska; null = nothing of them is asked for. */
  trial: PhotoTrial | null;
  /** P1: the hour of the sea. */
  tide: PhotoTide;
  /** P5: the boat west of Brodec is loaded. */
  load: boolean;
  /** P1: heading of the ring round the figure (radians), null = none, and whether a current carries it. */
  carry: number | null;
  ride: boolean;
  /** Seconds into the waystone awakening burst to show at (x, z); null = none. */
  awaken: number | null;
  /**
   * Round 4: `fixedres=1` keeps the drawing buffer at full resolution from the start (dynamic
   * resolution off), so the measured fps is honest (`docs/milestones/M6.2.md` §18.6).
   */
  fixedRes: boolean;
}

/** Global readiness flag the capture script polls. */
export interface PhotoReadiness {
  ready: boolean;
  view: string;
  frame: number;
  calls: number;
  triangles: number;
  fps: number;
  /** Round 1: drawing-buffer scale of the renderer's dynamic resolution (1 = full). */
  resolutionScale: number;
}

declare global {
  var __ronnagePhoto: PhotoReadiness | undefined;
  /** Round 1: switches the dynamic resolution off for the final shot (capture script). */
  var __ronnagePhotoFullRes: (() => void) | undefined;
}

export { photoModeRequested } from './photo-flag';

const DEFAULT_VIEW: PhotoView = PHOTO_VIEWS.lipovec_noon;

function num(raw: string | null, min: number, max: number, fallback: number): number {
  if (raw === null || raw.trim() === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback;
}

/** `guild_helm` → `item.guild_helm`; anything that is no id counts as empty. */
function idOf(kind: string, raw: string): string {
  return /^[a-z0-9_]{1,60}$/.test(raw) ? `${kind}.${raw}` : '';
}

/** M6.5: the person of the figure. */
function personOf(params: URLSearchParams): PhotoPerson {
  const slots = APPEARANCE_PARAMS.flatMap((slot) => {
    const option = params.get(slot);
    return option !== null && /^[a-z0-9_]{1,32}$/.test(option) ? [`${slot}=${option}`] : [];
  });
  const worn = params.get('worn')?.split(',') ?? null;
  const buckles = encodeBuckles(decodeBuckles(params.get('buckles') ?? ''));
  return {
    classId: idOf('class', params.get('class') ?? '') || null,
    appearance: slots.join(';'),
    worn:
      worn &&
      encodeWorn(
        Object.fromEntries(WORN_SLOTS.map((slot, i) => [slot, idOf('item', worn[i] ?? '')])),
      ),
    weapon: idOf('item', params.get('weapon') ?? ''),
    offhand: idOf('item', params.get('offhand') ?? ''),
    ...(buckles === '' ? {} : { buckles }),
  };
}

/** The URL says who the figure is, so it wants to see one. */
function describesPerson(params: URLSearchParams): boolean {
  return ['class', 'worn', 'weapon', 'offhand', 'crowd', 'buckles', ...APPEARANCE_PARAMS].some(
    (name) => params.has(name),
  );
}

function firesOf(params: URLSearchParams): PhotoParams['fires'] {
  const cold = num(params.get('cold'), 0, CHAIN_LIMITS.maxPoints, 0);
  return (params.get('fires') ?? '')
    .split(';')
    .slice(0, CHAIN_LIMITS.maxPoints)
    .flatMap((at, index) => {
      const [x, z] = at.split(',').map(Number);
      return at !== '' && Number.isFinite(x) && Number.isFinite(z)
        ? [{ x: x!, z: z!, burns: index >= cold }]
        : [];
    });
}

const SUMMIT_PARAMS = ['portal', 'bowl', 'guardian', 'mark', 'arena', 'shimmer'] as const;

/** R2.4. */
function summitOf(params: URLSearchParams): PhotoSummit | null {
  if (!SUMMIT_PARAMS.some((name) => params.has(name))) return null;
  const one = <T extends string>(name: string, known: readonly T[]): T | null =>
    known.find((value) => value === params.get(name)) ?? null;
  return {
    portal: one('portal', ['asleep', 'calling', 'open']),
    bowl: one('bowl', ['low', 'calling', 'empty', 'quiet']),
    guardian: one('guardian', ['stands', 'rises', 'kneels', 'fades']),
    mark: one('mark', ['spark', 'sweep', 'beam', 'cinder', 'breath']),
    share: num(params.get('share'), 0, 1, 1),
    heat: num(params.get('heat'), 0, 1, 0),
    arena: params.get('arena') === '1',
    shimmer: params.get('shimmer') === '1',
  };
}

/** V1: `dream=crusts,mark&share=0.4`. */
function dreamOf(params: URLSearchParams): PhotoDream | null {
  const asked = (params.get('dream') ?? '').split(',');
  const things = new Set(PHOTO_DREAM_THINGS.filter((thing) => asked.includes(thing)));
  return things.size === 0 ? null : { things, share: num(params.get('share'), 0, 1, 1) };
}

/** HN, PV1: `trial=armour,open,lamps&share=0.4`. */
function trialOf(params: URLSearchParams): PhotoTrial | null {
  const asked = (params.get('trial') ?? '').split(',');
  const things = new Set(PHOTO_TRIAL_THINGS.filter((thing) => asked.includes(thing)));
  return things.size === 0 ? null : { things, share: num(params.get('share'), 0, 1, 1) };
}

const SHOAL_PARAMS = ['cabin', 'word', 'lamps', 'lights', 'far'] as const;

/** P2 to P5. */
function shoalsOf(given: URLSearchParams, preset: PhotoView): PhotoShoals | null {
  const params = new URLSearchParams(preset.shoals);
  for (const [name, value] of given) params.set(name, value);
  if (!SHOAL_PARAMS.some((name) => params.has(name))) return null;
  const cabin = params.get('cabin');
  return {
    cabinS: cabin === null ? null : cabin === '1' ? Infinity : num(cabin, 0, 4, 4),
    word: PHOTO_WORDS.find((word) => word === params.get('word')) ?? null,
    heat: num(params.get('heat'), 0, 1, 0),
    lamps: params.has('lamps') ? Math.round(num(params.get('lamps'), 0, 8, 0)) : null,
    left: num(params.get('left'), 0, 1, 1),
    lights: Math.round(num(params.get('lights'), 0, 9, 0)),
    far: params.get('far') === '1',
  };
}

/** P1. */
function tideOf(params: URLSearchParams, preset: PhotoView): PhotoTide {
  const wave = num(params.get('wave'), 0, 1, preset.wave ?? -1);
  return {
    share: num(params.get('tide'), 0, 1, preset.tide ?? 0),
    wave: wave < 0 ? null : wave,
    rising: params.has('rising') ? params.get('rising') === '1' : (preset.rising ?? false),
  };
}

/** Parses the photo parameters (null when photo mode is off). Unknown values fall back. Pure. */
export function parsePhotoParams(search: string): PhotoParams | null {
  if (!photoModeRequested(search)) return null;
  const params = new URLSearchParams(search);
  const name = params.get('view');
  const preset: PhotoView =
    name !== null && Object.hasOwn(PHOTO_VIEWS, name)
      ? PHOTO_VIEWS[name as keyof typeof PHOTO_VIEWS]
      : DEFAULT_VIEW;
  const weatherRaw = params.get('weather');
  const qualityRaw = params.get('quality');
  const figureRaw = params.get('figure');
  const personRaw = params.get('npc');
  const person =
    personRaw !== null && /^[a-z0-9_]{1,60}$/.test(personRaw) ? `npc.${personRaw}` : null;
  const quest = params.get('quest');
  return {
    view: name !== null && Object.hasOwn(PHOTO_VIEWS, name) ? name : 'custom',
    x: num(params.get('x'), 0, PHOTO_ZONE_SIZE_M.width, preset.x),
    z: num(params.get('z'), 0, PHOTO_ZONE_SIZE_M.depth, preset.z),
    h: num(params.get('h'), -50, 300, preset.h ?? 1.5),
    look: num(params.get('look'), -360, 720, preset.look),
    tilt: num(params.get('tilt'), 2, 90, preset.tilt),
    dist: num(params.get('dist'), 1, 900, preset.dist),
    fov: num(params.get('fov'), 20, 90, preset.fov ?? 45),
    time: num(params.get('time'), 0, 1, preset.time),
    weather: (WEATHER_KINDS as readonly string[]).includes(weatherRaw ?? '')
      ? (weatherRaw as WeatherKind)
      : (preset.weather ?? 'clear'),
    quality:
      qualityRaw === 'low' || qualityRaw === 'medium' || qualityRaw === 'high' ? qualityRaw : null,
    hud: params.get('hud') === '1',
    ui: params.get('ui') === 'atlas' || preset.ui === 'atlas' ? 'atlas' : null,
    discover: params.get('discover') === 'none' ? 'none' : 'all',
    figure:
      FIGURES.find((name) => name === figureRaw) ??
      preset.figure ??
      (describesPerson(params) ? 'idle' : 'none'),
    person: personOf(params),
    turn: num(params.get('turn'), -360, 720, 0),
    crowd: Math.round(num(params.get('crowd'), 0, MAX_CROWD, 0)),
    foes: (params.get('foes') ?? preset.foes ?? '')
      .split(',')
      .filter((name) => /^[a-z0-9_]+$/.test(name))
      .map((name) => `mob.${name}`),
    hold: params.has('hold') ? params.get('hold') === '1' : (preset.hold ?? false),
    people: params.get('people') === '1' || person !== null,
    npc: person,
    talk: params.get('talk') === '1',
    quest:
      quest !== null && /^[a-z0-9_]{1,32}$/.test(quest)
        ? { objectId: quest, point: Math.round(num(params.get('point'), 0, 7, 0)) }
        : null,
    fires: firesOf(params),
    relit: params.get('relit') === '1',
    shoals: shoalsOf(params, preset),
    air: AFTERMATH_LOOKS.find((look) => look === (params.get('air') ?? preset.air)) ?? null,
    summit: summitOf(params),
    dream: dreamOf(params),
    trial: trialOf(params),
    tide: tideOf(params, preset),
    load: params.get('load') === '1',
    carry: params.has('carry') ? (num(params.get('carry'), -360, 360, 0) * Math.PI) / 180 : null,
    ride: params.get('ride') === '1',
    freeze: params.get('freeze') === '1',
    awaken: params.get('awaken') === null ? null : num(params.get('awaken'), 0, 3.6, 1.2),
    fixedRes: params.get('fixedres') === '1',
  };
}

/**
 * Round 1 tuning aid: `qset=field:value,field:value` overrides single `RenderQuality` fields of
 * the preset (numbers, `true`/`false` or strings), e.g. `qset=shadowMapSize:1024,particleBudget:0`
 * to measure what a feature costs. Photo mode only (a debug tool, never in the game).
 */
export function applyQualityOverrides(base: RenderQuality, search: string): RenderQuality {
  const raw = new URLSearchParams(search).get('qset');
  if (!raw) return base;
  const out: Record<string, unknown> = { ...base };
  for (const pair of raw.split(',')) {
    const [key, value] = pair.split(':');
    if (!key || value === undefined || !(key in base)) continue;
    const current = (base as unknown as Record<string, unknown>)[key];
    if (typeof current === 'number') {
      const number = Number(value);
      if (Number.isFinite(number)) out[key] = number;
    } else if (typeof current === 'boolean') out[key] = value === 'true';
    else out[key] = value;
  }
  return out as unknown as RenderQuality;
}
