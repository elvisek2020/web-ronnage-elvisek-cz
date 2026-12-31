/**
 * Test only (M4.20, step R2): the log of the client trace and the stand-ins that write into it: the 3D world, the
 * sound, the figure of the character window and the HTTP API. The world stand-in answers like the real one from what
 * the client told it (who is where, which objects are open, what the key would take), so the branches „somebody is
 * near“ are alive. Whatever is a command is a line; a question is none.
 */
import { OrthographicCamera, Scene, type Mesh, type ShaderMaterial } from 'three';
import type { GameAudio } from '../audio';
import type { LootSnapshot, MobSnapshot, PlayerSnapshot } from '../net';
import type { OpenQuestObject, QuestObjectRef } from '../quests/contracts';
import type { CharacterPreview, CharacterPreviewOptions } from '../render/character-preview';
import type { WorldView } from '../render';
import { PICK_IDS } from '../render/pick-ids';
import type { TotemPlates } from '../render/totem-plates';
import { WorldLayers, type WorldLayer } from '../render/world-layer';
import { qualityProfile } from '../settings/quality';
import type { FakeElement } from '../ui/admin/test-dom';
import { VIEW, classesOf, type TraceElement } from './fake-browser';
import type { NpcGuideEntry, ZoneScene } from '@ronnage/content-schema';
import type { WalkerSource } from '../npc/walkers';
import { ITEMS, NPCS, PEOPLE, SCENE, TOTEMS } from './fake-room';

// --- log ------------------------------------------------------------------------------------------------

/** Metres and shares of the trace are cut to three places: enough to see a change, no noise of the last bit. */
const round = (value: number): number => Math.round(value * 1000) / 1000 || 0;

/** A value in one short line. Big things say only who they are. */
export function show(value: unknown): string {
  if (typeof value === 'number') return Number.isFinite(value) ? String(round(value)) : `${value}`;
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'function') return 'fn';
  if (typeof value !== 'object' || value === null) return String(value);
  if (value instanceof Set) return `{${[...(value as Set<unknown>)].map(show).sort().join(',')}}`;
  if (Array.isArray(value)) return `[${value.map(show).join(',')}]`;
  const fields = value as Readonly<Record<string, unknown>>;
  // A scene, a grid of cells, the zone of `welcome`.
  if ('ground' in fields || 'spawnX' in fields) return `<${String(fields.id)}>`;
  if ('postProcessing' in fields) return `<quality ${String(fields.postProcessing)}>`;
  if ('blocked' in fields) return `<grid ${show(fields.cols)}x${show(fields.rows)}>`;
  return `{${Object.entries(fields)
    .filter(([, entry]) => entry !== undefined)
    .map(([key, entry]) => `${key}:${show(entry)}`)
    .join(',')}}`;
}

export class Trace {
  private readonly lines: string[] = [];
  /** Nothing is written while a scene only gets to its start. */
  muted = false;
  /** `seq` of the newest intent that went out: the answers of the server name it. */
  lastSeq = 0;

  log(line: string): void {
    const seq = /^send .*"seq":(\d+)/u.exec(line)?.[1];
    if (seq !== undefined) this.lastSeq = Number(seq);
    if (!this.muted) this.lines.push(`  ${line}`);
  }
  call(name: string, args: readonly unknown[]): void {
    this.log(`${name}(${args.map(show).join(', ')})`);
  }
  /** What the scene does next. */
  action(text: string): void {
    if (!this.muted) this.lines.push(`> ${text}`);
  }
  scene(title: string): void {
    // A scene never depends on the one before it.
    this.lastSeq = 0;
    this.lines.push(...(this.lines.length > 0 ? [''] : []), `=== ${title}`);
  }
  state(text: string): void {
    if (!this.muted) this.lines.push(`  = ${text}`);
  }
  text(): string {
    return `${this.lines.join('\n')}\n`;
  }
}

/** Every method is a line; `answers` are the parts and answers the caller works with. */
function recorder<T extends object>(trace: Trace, name: string, answers: Partial<T>): T {
  const calls = new Map<string, (...args: unknown[]) => void>();
  return new Proxy(answers, {
    get(target, key) {
      if (typeof key === 'symbol') return undefined;
      if (key in target) return target[key as keyof T];
      // Never a promise: `await world` must not call it.
      if (key === 'then') return undefined;
      let call = calls.get(key);
      if (!call) calls.set(key, (call = (...args) => trace.call(`${name}.${key}`, args)));
      return call;
    },
  }) as T;
}

// --- world ----------------------------------------------------------------------------------------------

interface Spot {
  readonly x: number;
  readonly z: number;
}
const metres = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z);

/** Setters called every frame or every 200 ms with the same thing: only a change is a line. */
const REPEATED = ['setCameraFollow', 'setLabelOccluders', 'setViewShift'] as const;
/** The world is 200 × 200 m; the camera looks straight down on all of it. */
const HALF_M = 100;

export interface WorldDouble {
  readonly view: WorldView;
  /** Where the own figure is drawn; null = it is not there. */
  pose: { x: number; z: number; heading: number } | null;
  readonly targetId: number | null;
  /** The picture is complete: the loading screen, a veil or a rejoin goes on. */
  built(): void;
  /** The own figure is drawn somewhere else now (respawn, waystone). */
  jumped(): void;
  /** A click on the name of a drop (its label is an element of the world view). */
  clickDropName(id: number): void;
  /** The time the sky shows (M6.5). */
  skyMs(): number;
  /** Pictures a second of a computer that is too slow (`WorldView.picture`), null = fast enough. */
  slowRate: number | null;
  /** One frame: the hook of the app, then what the plates would show on the key. */
  frame(): void;
  /** Point of the screen above a point of the ground. */
  screen(at: Spot): { clientX: number; clientY: number };
}

export function createWorldDouble(
  trace: Trace,
  residents: readonly NpcGuideEntry[] = PEOPLE,
  scene: ZoneScene = SCENE,
): WorldDouble {
  const players = new Map<number, PlayerSnapshot>();
  const mobs = new Map<number, MobSnapshot>();
  const loot = new Map<number, LootSnapshot>();
  let objects: (QuestObjectRef & { pickId: number })[] = [];
  let selfId: number | null = null;
  let target: number | null = null;
  let hook: Parameters<WorldView['setFrameHook']>[0] = null;
  let skyMs = () => 0;
  let relocated: (() => void) | null = null;
  let lootClick: Parameters<WorldView['setLootClick']>[0] = null;
  let gate: Parameters<WorldView['setNpcGate']>[0] = null;
  let questSpot: Parameters<WorldView['setQuestSpot']>[0] = null;
  let waiting: ((outcome: 'complete' | 'timeout') => void) | null = null;
  let talkingTo: string | null = null;
  let vista = false;
  let prompts = '';
  let marks = '';
  let fires = '';
  let finds = '';
  let turning = '0 0 false';
  const input: { yaw?: () => number; pitch?: () => number; rotating?: () => boolean } = {};
  const repeated = new Map<string, string>();

  const camera = new OrthographicCamera(-HALF_M, HALF_M, HALF_M, -HALF_M, 1, 200);
  camera.up.set(0, 0, -1);
  camera.position.set(HALF_M, 100, HALF_M);
  camera.lookAt(HALF_M, 0, HALF_M);
  camera.updateMatrixWorld(true);

  /** A snapshot in full the first time, then what changed. */
  const last = new Map<string, Readonly<Record<string, unknown>>>();
  const upsert = <T extends { readonly id: number }>(
    kind: string,
    into: Map<number, T>,
    entry: T,
  ) => {
    const next = entry as unknown as Readonly<Record<string, unknown>>;
    const key = `${kind}${entry.id}`;
    const before = last.get(key);
    const over = Object.fromEntries(
      Object.entries(next).filter(([name, value]) => before?.[name] !== value),
    );
    into.set(entry.id, entry);
    last.set(key, next);
    trace.log(`world.upsert ${kind} ${entry.id} ${show(over)}`);
  };
  const remove = (kind: string, from: Map<number, unknown>, id: number) => {
    from.delete(id);
    last.delete(`${kind}${id}`);
    trace.log(`world.remove ${kind} ${id}`);
  };
  const finish = (outcome: 'complete' | 'timeout') => {
    const done = waiting;
    waiting = null;
    done?.(outcome);
  };
  const nearestObject = (at: Spot, radius: number): QuestObjectRef | null => {
    let best: QuestObjectRef | null = null;
    for (const { objectId, index, x, z } of objects) {
      if (metres({ x, z }, at) <= (best ? metres(best, at) : radius))
        best = { objectId, index, x, z };
    }
    return best;
  };

  /** M6.5: like the real figures, whoever walks is where the feature says. */
  let walkers: WalkerSource | null = null;
  const residentsNow = () =>
    residents.map(({ id, x, z }) => ({ id, ...(walkers?.placeOf(id) ?? { x, z }) }));
  const people = recorder<WorldView['npcs']>(trace, 'people', {
    setWalkers(source) {
      walkers = source;
      trace.log(`people.setWalkers(${source ? 'source' : 'null'})`);
    },
    promptRangeM: NPCS.rules.promptRangeM,
    ids: () => residents.map(({ id }) => id),
    idAt: (index) => (index === null ? null : (residents[index]?.id ?? null)),
    positionOf: (id) => residentsNow().find((entry) => entry.id === id) ?? null,
    maySay: () => true,
    nearest: (x, z, radius) =>
      residentsNow()
        .filter((entry) => metres(entry, { x, z }) <= radius)
        .sort((a, b) => metres(a, { x, z }) - metres(b, { x, z }))[0]?.id ?? null,
  });
  const questObjects = recorder<WorldView['questObjects']>(trace, 'objects', {
    setObjects(open: readonly OpenQuestObject[]) {
      objects = open.flatMap(({ objectId, points }) =>
        points.map(({ x, z, index }) => ({
          objectId,
          index,
          x,
          z,
          pickId: PICK_IDS.questObject.id(index),
        })),
      );
      trace.log(
        `objects.setObjects(${open.map(({ objectId, points }) => `${objectId} ${points.map(({ index }) => index).join('+')}`).join(', ')})`,
      );
    },
    nearest: nearestObject,
    nearestOf: (objectId, at) => {
      const ref = at && nearestObject(at, Number.POSITIVE_INFINITY);
      return ref?.objectId === objectId ? ref : null;
    },
    refOf: (id) => {
      const found = objects.find(({ pickId }) => pickId === id);
      return found
        ? { objectId: found.objectId, index: found.index, x: found.x, z: found.z }
        : null;
    },
    placeOf: ({ x, z }) => ({ x, z }),
    leave() {
      objects = [];
      trace.log('objects.leave()');
    },
  });
  /**
   * What the features draw is real, only nobody sees it. The posts stand in a scene of their own: in `SCENE` the maps
   * would mark them. The lines keep the words from before M4.20: a layer came or went = its rules are set or gone.
   */
  const ground = new Scene();
  const layers = new WorldLayers({
    scene: ground,
    t: (key) => key,
    container: document.createElement('div'),
    quality: () => qualityProfile('low'),
  });
  layers.setScene(
    {
      ...scene,
      props: TOTEMS.map(({ x, z }) => ({ model: 'fame_totem', x, z, rot: 0, scale: 1 })),
    },
    null,
  );
  const added = new Set<WorldLayer>();
  const rig = recorder<WorldView['rig']>(trace, 'rig', {
    currentYaw: 0,
    currentPitch: Math.PI / 4,
    currentDistance: 22,
    get vistaActive() {
      return vista;
    },
    playVista: (...args: unknown[]) => {
      vista = true;
      trace.call('rig.playVista', args);
    },
    endVista: () => {
      vista = false;
      trace.log('rig.endVista()');
    },
    cancelVista: () => {
      vista = false;
      trace.log('rig.cancelVista()');
    },
  });

  const isMine = ({ isProtected, ownerId }: LootSnapshot) => !isProtected || ownerId === selfId;
  const answers: Partial<WorldView> = {
    addLayer(create) {
      const layer = layers.add(create);
      added.add(layer);
      trace.log(`${layer.id}.setRules(rules)`);
      return layer;
    },
    removeLayer(layer) {
      layers.remove(layer);
      added.delete(layer);
      trace.log(`${layer.id}.setRules(null)`);
    },
    setPlatesHidden(hidden) {
      people.setPlatesHidden(hidden);
      layers.setPlatesHidden(hidden);
      for (const { id } of added) trace.call(`${id}.setPlatesHidden`, [hidden]);
    },
    npcs: people,
    questObjects,
    rig,
    // A report of the player says what the sky is like.
    world: {
      atmosphere: {
        state: () => ({ timeOfDay: 0.5, weather: 'clear', biome: 'valley', exposure: 1 }),
      },
    } as unknown as WorldView['world'],
    // P1: what the feature `tide` tells the own figure; the figure itself has tests of its own (render/self-motion*.test.ts).
    motion: recorder<WorldView['motion']>(trace, 'motion', { pending: false }),
    camera,
    readyShare: 0.5,
    readyBuilt: true,
    heightAt: () => 0,
    selfPose: () => double.pose,
    mobSnapshot: (id) => mobs.get(id) ?? null,
    ownDropNear: (x, z) =>
      [...loot.values()].some(
        (entry) => isMine(entry) && metres(entry, { x, z }) <= (ITEMS.loot?.labelRadiusM ?? 6),
      ),
    questKeyFree: () => (gate?.objectKey?.() ?? null) !== null,
    questObjectAtHand: () => (questSpot?.() ?? null) !== null,
    talkBox: () => (talkingTo === null ? null : { left: 600, top: 380, right: 840, bottom: 520 }),
    tabView: () =>
      double.pose && {
        candidates: [...mobs.values()].map(({ id, x, z, dead, targetId }) => ({
          id,
          x,
          z,
          dead,
          attacksMe: targetId === selfId,
          visible: true,
        })),
        view: { self: { x: double.pose.x, z: double.pose.z }, forward: { x: 0, z: -1 } },
      },
    // What stands within a metre of the clicked point, in the order of `WorldView.pick`.
    pick(ndcX, ndcY) {
      const at = { x: HALF_M + ndcX * HALF_M, z: HALF_M - ndcY * HALF_M };
      const hit = <T extends Spot>(all: Iterable<T>) => [...all].find((it) => metres(it, at) <= 1);
      const person = residentsNow().findIndex((entry) => metres(entry, at) <= 1);
      return (
        hit(loot.values())?.id ??
        hit(mobs.values())?.id ??
        hit([...players.values()].filter(({ id }) => id !== selfId))?.id ??
        (person >= 0 ? PICK_IDS.person.id(person) : null) ??
        hit(objects)?.pickId ??
        hit(layers.candidates('object'))?.id ??
        hit(layers.candidates('last'))?.id ??
        null
      );
    },

    setFrameHook: (next) => void (hook = next),
    setYawInput: (next) => void (input.yaw = next),
    setPitchInput: (next) => void (input.pitch = next),
    setUserRotating: (next) => void (input.rotating = next),
    setRelocatedHook: (next) => void (relocated = next),
    setWorldClock: (next) => void (skyMs = next),
    setLootClick(next) {
      lootClick = next;
      trace.call('world.setLootClick', [next]);
    },
    setNpcGate: (next) => void (gate = next),
    setQuestSpot(next) {
      questSpot = next;
      trace.log(`world.setQuestSpot(${next ? 'fn' : 'null'})`);
    },
    setTalk(npcId) {
      talkingTo = npcId;
      layers.setPlatesHidden(npcId !== null);
      trace.call('world.setTalk', [npcId]);
    },
    setTarget(id) {
      target = id;
      trace.call('world.setTarget', [id]);
    },
    setSelf(id) {
      selfId = id;
      trace.call('world.setSelf', [id]);
    },
    // Like the real one a new cover ends the old one.
    cover(maxS) {
      finish('timeout');
      trace.log(`world.cover(${maxS === undefined ? '' : show(maxS)})`);
      return new Promise((resolve) => (waiting = resolve as typeof waiting));
    },
    uncover() {
      trace.log('world.uncover()');
      finish('timeout');
    },
    leave() {
      trace.log('world.leave()');
      finish('timeout');
    },
    upsertPlayer: (entry) => upsert('player', players, entry),
    upsertMob: (entry) => upsert('mob', mobs, entry),
    upsertLoot: (entry) => upsert('drop', loot, entry),
    removePlayer: (id) => remove('player', players, id),
    removeMob: (id) => remove('mob', mobs, id),
    removeLoot: (id) => remove('drop', loot, id),
    clearPlayers() {
      players.clear();
      mobs.clear();
      last.clear();
      layers.leave();
      selfId = null;
      double.pose = null;
      trace.log('world.clearPlayers()');
    },
    clearLoot() {
      loot.clear();
      trace.log('world.clearLoot()');
    },
    playerSnapshot: (id) => players.get(id) ?? null,
    // The real one reads the label of the drop, the guide or the layer.
    nameOf(id) {
      const person = residentsNow()[PICK_IDS.person.indexOf(id) ?? -1];
      const object = objects.find(({ pickId }) => pickId === id);
      return loot.get(id)?.nameKey ?? person?.id ?? object?.objectId ?? layers.nameOf(id);
    },
    ...Object.fromEntries(
      REPEATED.map((name) => [
        name,
        (...args: unknown[]) => {
          const text = args.map(show).join(', ');
          if (repeated.get(name) === text) return;
          repeated.set(name, text);
          trace.log(`world.${name}(${text})`);
        },
      ]),
    ),
    // M6.7: nothing ever takes it.
    picture: {
      resolutionScale: 1,
      strained: false,
      get slowRate() {
        return double.slowRate;
      },
      picturesLost: 0,
      onPictureLost: () => undefined,
    },
  };

  /** R2.1: the marks on the ground as their layer draws them; the filling in quarters. */
  const marksNow = (): string => {
    const found: string[] = [];
    ground.traverse(({ name, ...node }) => {
      if (!name.startsWith('ground-mark:')) return;
      const { uniforms } = (node as unknown as Mesh).material as ShaderMaterial;
      const { uFilled, uShown, uBurns } = uniforms as Record<string, { value: number }>;
      const how = [
        uBurns!.value > 0 && 'burns',
        uFilled!.value > 0 && `${Math.floor(uFilled!.value * 4) * 25} %`,
        uShown!.value > 0 && uShown!.value < 0.5 && 'dim',
      ];
      found.push([name.slice(12), ...how.filter(Boolean)].join(' '));
    });
    return found.join(', ');
  };

  /** R2.3: the fires of an event as their layer draws them. */
  const firesNow = (): string => {
    const found: string[] = [];
    ground.traverse((node) => {
      if (node.name.startsWith('event-fire:')) found.push(node.name.slice(11));
    });
    return found.join(', ');
  };

  /** P1: what the ebb left, and the shelf, as their layer draws them. */
  const findsNow = (): string => {
    const found: string[] = [];
    ground.traverse(({ name, position: { x, z } }) => {
      if (name === 'find:thing') found.push(`a thing at ${x} ${z}`);
      if (name === 'find:shelf') found.push('the shelf');
    });
    return found.sort().join(', ');
  };

  /** What the plates in the world say about the key: who would get it now. */
  const promptsNow = (): string => {
    const at = double.pose;
    const key = at && gate?.enabled() ? gate.promptKey(at) : null;
    const person = at && key !== null ? people.nearest(at.x, at.z, people.promptRangeM) : null;
    const object = questSpot?.() ?? null;
    // Their rules, not the drawn plate: beside a window that one is hidden.
    const totems = [...added].find((layer) => layer.id === 'totems') as TotemPlates | undefined;
    const totem = totems?.rules.atHand() ?? null;
    return [
      person && `${person} ${key}`,
      object && (gate?.objectKey?.() ?? null) !== null && `${object.objectId} ${object.index}`,
      totem && `totem ${totem.index}`,
      totems?.rules.fighting() === true && 'no totem names (fight)',
    ]
      .filter(Boolean)
      .join(' + ');
  };

  const double: WorldDouble = {
    view: recorder<WorldView>(trace, 'world', answers),
    pose: null,
    skyMs: () => skyMs(),
    slowRate: null,
    get targetId() {
      return target;
    },
    built: () => finish('complete'),
    jumped: () => relocated?.(),
    clickDropName: (id) => lootClick?.(id),
    frame() {
      hook?.(0.05);
      const turns = [input.yaw?.() ?? 0, input.pitch?.() ?? 0, input.rotating?.() ?? false].join(
        ' ',
      );
      if (turns !== turning) trace.log(`the camera is turned (yaw, pitch, by the mouse): ${turns}`);
      turning = turns;
      layers.update({
        dtS: 0.05,
        nowMs: performance.now(),
        heightAt: () => 0,
        self: double.pose,
        focus: double.pose ?? { x: 0, z: 0 },
        keyText: () => gate?.objectKey?.() ?? null,
      });
      const marksSeen = marksNow();
      if (marksSeen !== marks) trace.log(`on the ground: ${marksSeen || '-'}`);
      marks = marksSeen;
      const firesSeen = firesNow();
      if (firesSeen !== fires) trace.log(`fires: ${firesSeen || '-'}`);
      fires = firesSeen;
      const findsSeen = findsNow();
      if (findsSeen !== finds) trace.log(`left by the ebb: ${findsSeen || '-'}`);
      finds = findsSeen;
      const now = promptsNow();
      if (now === prompts) return;
      prompts = now;
      trace.log(`key in the world: ${now || '-'}`);
    },
    screen: ({ x, z }) => ({
      clientX: (x / (2 * HALF_M)) * VIEW.width,
      clientY: (z / (2 * HALF_M)) * VIEW.height,
    }),
  };
  return double;
}

// --- sound, figure, API -----------------------------------------------------------------------------------

/** `listeners`: who wants to hear about the state of the sound; a world that was left must be gone from it. */
export function createAudioDouble(trace: Trace, listeners: Set<unknown>): GameAudio {
  // P1: the feature `tide` says five times a second how loud the surf is: only a change is a line.
  let surf = 'null';
  return recorder<GameAudio>(trace, 'audio', {
    setSurf(level) {
      if (show(level) === surf) return;
      trace.call('audio.setSurf', [level]);
      surf = show(level);
    },
    state: 'running',
    speaking: false,
    onStateChange: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    combatEvents: (message, selfId) =>
      trace.log(`audio.combatEvents(${message.events.length} events, self ${show(selfId)})`),
  });
}

export function createPreviewDouble(
  trace: Trace,
  { framing = 'lobby' }: CharacterPreviewOptions,
): CharacterPreview {
  trace.log(`figure ${framing} created`);
  return recorder<CharacterPreview>(trace, `figure.${framing}`, {});
}

interface KeptSection {
  readonly section: string;
  readonly format: number;
  readonly ageMs: number;
  readonly data: unknown;
}

/** `fetch` of the page: what the client asked, answered from `answers` (`GET /api/meta`). */
export class ApiDouble {
  /** Next answers of a route instead of the usual one; `null` = the server cannot be reached. */
  readonly once = new Map<string, ({ status: number; body?: unknown } | null)[]>();
  /** Settings of the account: with a list it keeps what comes and answers with it; null = it knows nothing. */
  kept: KeptSection[] | null = null;
  /** Every request, also those of a part of the scene that is not written down. */
  readonly asked: string[] = [];

  constructor(
    private readonly trace: Trace,
    /** The usual answers; a scene may change one for good. */
    readonly answers: Record<string, unknown>,
  ) {}

  readonly fetch = (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = input.replace(/^https?:\/\/[^/]+/u, '');
    const route = `${init.method ?? 'GET'} ${url.replace(/\?.*$/u, '')}`;
    const sent: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    // Of the settings of the account only which part goes out (the fog of the map is long), and the short ones whole.
    const { sections } = (sent ?? {}) as { sections?: KeptSection[] };
    const part = ({ section, data }: KeptSection) =>
      section === 'audio' || section === 'display' ? `${section} ${show(data)}` : section;
    const what = sections ? sections.map(part).join(', ') : show(sent);
    const body = sent === undefined ? '' : ` ${what}`;
    this.asked.push(`${init.method ?? 'GET'} ${url}${body}`);
    this.trace.log(`http ${this.asked.at(-1)}`);
    const special = this.once.get(route)?.shift();
    if (special === null) return Promise.reject(new TypeError('unreachable'));
    const known = Object.hasOwn(this.answers, route);
    const status = special?.status ?? (known ? 200 : 404);
    const answer = special ? special.body : (this.settings(url, sections) ?? this.answers[route]);
    return Promise.resolve({
      ok: status < 300,
      status,
      json: () => Promise.resolve(answer),
      text: () => Promise.resolve(JSON.stringify(answer)),
    } as Response);
  };

  private settings(url: string, sent?: KeptSection[]): { sections: KeptSection[] } | undefined {
    if (this.kept === null || url !== '/api/settings') return undefined;
    if (!sent) return { sections: this.kept };
    const names = sent.map(({ section }) => section);
    this.kept = [...this.kept.filter(({ section }) => !names.includes(section)), ...sent];
    return { sections: sent };
  }
}

// --- HUD ------------------------------------------------------------------------------------------------

/** The large windows and what lies above the screen, by the class of their element. */
const WINDOWS = [
  ['character', 'character-window'],
  ['skills', 'hud__skills'],
  ['quests', 'quest-window'],
  ['dialogue', 'npc-dialogue'],
  ['shop', 'shop-window'],
  // M6.5: in the frame of the shop, so both are named.
  ['chest', 'chest-window'],
  ['fame', 'fame-window'],
  // D1
  ['party', 'party-window'],
  ['map', 'overlay--fullscreen'],
  ['menu', 'overlay--menu'],
  ['panel', 'overlay--center'],
  ['side panel', 'overlay--side'],
] as const;

type Shown = (className: string) => FakeElement | undefined;
export const words = (node: FakeElement | undefined): string => {
  const parts: string[] = [];
  const walk = (at: FakeElement) => {
    if (at.hidden) return;
    if (at.children.length === 0 && at.textContent) parts.push(at.textContent);
    for (const child of at.children) walk(child);
  };
  if (node) walk(node);
  return parts.join(' ').replace(/\s+/gu, ' ').trim();
};

/** Every place of the action bar: its key, what lies there, how many, and why it cannot be used now. */
export const barWords = (slots: readonly FakeElement[]): string =>
  slots
    .map((slot) => {
      const has = (name: string) => classesOf(slot).has(`action-slot--${name}`);
      const of = (name: string) => words(slot.children.find((node) => classesOf(node).has(name)));
      const count = of('action-slot__count');
      return [
        `${of('action-slot__key')}:`,
        (slot.getAttribute('aria-label') ?? '').replace(/\.name$/u, ''),
        count && `x${count}`,
        ...['locked', 'cooldown', 'gcd', 'no-mana', 'approach', 'waits', 'calls', 'flash'].filter(
          has,
        ),
        // R3: the points of a button that counts runes.
        ...slot.children
          .map((node) => node.getAttribute('data-points'))
          .filter((points) => points !== null)
          .map((points) => `points ${points}`),
        slot.getAttribute('aria-disabled') === 'true' && 'off',
      ]
        .filter(Boolean)
        .join(' ');
    })
    .join(' | ');

/** Pieces of the HUD whose change is a line: the area and what it says. Countdowns are left out. */
/** D1: a text or a button; in brackets = it cannot be used now. */
const buttonWords = (node: FakeElement): string =>
  node.getAttribute('aria-disabled') === 'true' ? `(${words(node)})` : words(node);
/** D1: what a frame says: to a reader, on the page, and by its look. */
const frameWords = (node: FakeElement): string => {
  const looks = ['is-low', 'is-gone', 'is-in-step'].filter((name) => classesOf(node).has(name));
  const said = node.querySelector<FakeElement>('.party-frame__body')?.getAttribute('aria-label');
  return [`${said}:`, words(node), ...looks].join(' ');
};

const PIECES: Readonly<
  Record<string, (shown: Shown, all: (name: string) => FakeElement[]) => string>
> = {
  screen: (_, all) =>
    all('screen')
      .map((node) => node.className)
      .join(' '),
  message: (shown) =>
    ['panel__message', 'form__error', 'title__notice', 'lobby__notices']
      .map((name) => words(shown(name)))
      .filter(Boolean)
      .join(' | '),
  toast: (shown) => words(shown('hud__toast')),
  notice: (shown) => words(shown('hud__notice')),
  loading: (shown) => {
    if (shown('world-loading__entry')) return `entry ${words(shown('world-loading__slow'))}`.trim();
    return shown('world-loading__area') ? 'veil' : '';
  },
  death: (shown) => words(shown('death__text')),
  // D2: his frame, and what he says while nobody sees him.
  companion: (shown) =>
    [words(shown('companion-frame__words')), words(shown('companion-said'))]
      .filter(Boolean)
      .join(' | '),
  target: (shown) => words(shown('hud__target')),
  maintenance: (shown) =>
    [
      shown('maintenance-banner') && `banner ${words(shown('maintenance-banner__title'))}`,
      shown('maintenance-screen') && 'screen',
    ]
      .filter(Boolean)
      .join(' + '),
  event: (shown) =>
    ['event-banner__label', 'event-banner__title', 'event-banner__note', 'xpbar__boost']
      .map((name) => words(shown(name)))
      .filter(Boolean)
      .join(' | '),
  // D1: the frames of the friends, the line beside them, the open menu, the card, the way in.
  party: (_, all) => all('party-frame').map(frameWords).join(' | '),
  'party line': (shown) => words(shown('party-note')),
  'party menu': (shown) => {
    const buttons: string[] = [];
    const walk = (node: FakeElement) => {
      if (node.children.length > 0) node.children.forEach(walk);
      else if (words(node)) buttons.push(buttonWords(node));
    };
    const menu = shown('party-menu');
    if (menu) walk(menu);
    return buttons.join(' · ');
  },
  'party card': (shown) => words(shown('party-card')),
  'party entry': (_, all) =>
    all('party-entry')
      .map((node) => node.dataset.state)
      .filter((state) => state !== 'alone')
      .join(''),
  'party window': (shown) => words(shown('party-window__body')),
  // R2.3: the step of a chain beside a raid, what to do, and the flame on the compass.
  'event beside it': (_, all) => all('event-banner__title').slice(1).map(words).join(' | '),
  'event asks': (_, all) =>
    all('event-banner--chain')
      .map((node) =>
        words(node.children.find((part) => classesOf(part).has('event-banner__status'))),
      )
      .join('')
      .replace(/ · ui\.events\.banner_time_left.*$/u, ''),
  'event on the compass': (shown) =>
    (shown('nav-compass__marker--event') as TraceElement | undefined)?.title ?? '',
  // P1: what the ebb left for him.
  find: (shown) => words(shown('find-card')),
  'find on the compass': (shown) =>
    (shown('nav-compass__marker--find') as TraceElement | undefined)?.title ?? '',
  // R2.4: the own private fight.
  encounter: (shown) => words(shown('encounter-banner')),
  // Only of an arch: the channel of a waystone has its line under `travel`.
  'way through': (shown) => {
    const label = words(shown('travel-channel__label'));
    return label.startsWith('ui.portal.') ? label : '';
  },
  reward: (shown) => words(shown('event-reward')),
  hazard: (shown) =>
    [
      shown('effect-icon--hazard') && 'chip',
      shown('hazard-edge')?.classList.contains('is-on') && 'edge',
      words(shown('hazard-spoken')),
    ]
      .filter(Boolean)
      .join(' + '),
  'note on the map': (shown) => words(shown('world-atlas__notice')),
  travel: (shown, all) =>
    [
      shown('travel-panel') &&
        `panel ${words(shown('travel-panel__title'))}: ${all('travel-panel__name').map(words).join(', ')}`,
      shown('travel-channel') && 'channel',
    ]
      .filter(Boolean)
      .join(' + '),
  discovery: (shown) => words(shown('discovery-toast')),
  area: (shown) => words(shown('nav-banner--visible')),
  tracker: (shown) => words(shown('quest-tracker')),
  moment: (shown) => words(shown('quest-complete') ?? shown('finale')),
  gained: (_, all) => all('loot-toast').map(words).join(' | '),
  'in a window': (shown) =>
    [
      shown('deal-paper--sale') && 'sale list',
      shown('is-ask') && 'question of the shop',
      shown('jr-foot__ask') && 'question of the quests',
    ]
      .filter(Boolean)
      .join(' + '),
  'in the hand': (_, all) =>
    all('drag-source--lifted')
      .map((node) => node.getAttribute('data-slot') ?? '?')
      .join(' '),
  scrim: (shown) =>
    shown('rl-scrim')
      ?.className.split(' ')
      .filter((name) => name.startsWith('is-'))
      .join(' ') ?? '',
  chat: (shown) =>
    shown('chat')
      ?.className.split(' ')
      .filter((name) => name === 'chat--covered')
      .join(' ') ?? '',
  guide: (shown) => words(shown('tutorial-panel__heading')),
  status: (shown) => {
    const box = shown('hud__info');
    // Switched off it is hidden only from the eye.
    return `${words(box)}${box?.classList.contains('hud__info--off') ? ' (off)' : ''}`;
  },
  run: (shown) => words(shown('hud__run')),
  'attack and sit': (_, all) =>
    all('basics__button')
      .filter((node) => classesOf(node).has('basics__button--active'))
      .map((node) => (node.getAttribute('data-testid') ?? '').replace('basic-', ''))
      .join(' '),
  'room left of a window': (shown) => {
    const screen = shown('screen--world') as TraceElement | undefined;
    const raised = shown('hud__character-slot--raised') ? ' raised' : '';
    return `${screen?.style.getPropertyValue('--character-window-left') ?? ''}${raised}`;
  },
  monitor: (shown) => (shown('perf') ? 'on' : ''),
  // Only staff has them: which are on, `off` = none.
  super: (_, all) => {
    const switches = all('super-switch');
    const on = switches.filter((node) => node.getAttribute('aria-pressed') === 'true');
    const names = on.map((node) => (node.getAttribute('data-testid') ?? '').slice(10)).join(' ');
    return switches.length > 0 ? names || 'off' : '';
  },
  buttons: (_, all) =>
    all('hud-menu__button--open')
      .map((node) => (node.getAttribute('data-testid') ?? '').replace('hud-menu-', ''))
      .join(' '),
  // M6.7: only for fingers.
  'under the right thumb': (_, all) =>
    all('round')
      .filter((node) => !classesOf(node).has('is-off'))
      .map((node) => `${words(node)}${classesOf(node).has('is-on') ? ' (runs)' : ''}`)
      .join(', '),
  'under the left thumb': (_, all) =>
    all('stance__button')
      .filter((node) => !classesOf(node).has('is-off'))
      .map((node) => node.getAttribute('aria-label'))
      .join(', '),
  'line of the chat': (shown) => (shown('chat--line') ? 'alone' : ''),
  // R2.1: an interrupt that would break something now.
  'its moment': (_, all) =>
    all('action-slot--calls')
      .map((node) => (node.getAttribute('aria-label') ?? '').replace(/\.name$/u, ''))
      .join(', '),
};

/** Reads the HUD after every action of a scene. */
export class HudReader {
  private readonly before = new Map<string, string>();
  private lines = 0;
  private named = '';

  constructor(
    private readonly trace: Trace,
    private readonly root: TraceElement,
    private readonly world: Pick<WorldDouble, 'targetId'>,
    /** Words painted on the canvases since the last look. */
    private readonly drawn: Set<string>,
  ) {}

  /** Everything visible by its classes, in document order. */
  private visible(): Map<string, FakeElement[]> {
    const found = new Map<string, FakeElement[]>();
    const walk = (node: FakeElement) => {
      // The row of the own effects is hidden while empty; the chip of burning ground shows it by CSS.
      if (node.hidden && !classesOf(node).has('effect-row--self')) return;
      for (const name of classesOf(node)) {
        const list = found.get(name);
        if (list) list.push(node);
        else found.set(name, [node]);
      }
      for (const child of node.children) walk(child);
    };
    walk(this.root);
    return found;
  }

  read(): void {
    const found = this.visible();
    const all = (name: string) => found.get(name) ?? [];
    for (const [piece, say] of Object.entries(PIECES)) {
      const now = say((name) => all(name)[0], all);
      if (now === (this.before.get(piece) ?? '')) continue;
      this.before.set(piece, now);
      this.trace.log(`hud ${piece}: ${now || '-'}`);
    }
    // Characters named on the atlas of staff (`Player9`, `Bot10`).
    const named = [...this.drawn].filter((word) => /^(?:Player|Bot)\d+$/u.test(word)).sort();
    this.drawn.clear();
    if (named.join(' ') !== this.named) {
      this.named = named.join(' ');
      this.trace.log(`hud characters on the atlas: ${this.named || '-'}`);
    }
    // New lines of the open chat tab.
    const lines = all('chat__line').map(words);
    if (lines.length < this.lines) this.lines = 0;
    for (const line of lines.slice(this.lines)) this.trace.log(`chat: ${line}`);
    this.lines = lines.length;
    const open = WINDOWS.flatMap(([name, className]) => {
      const nodes = all(className);
      if (!name.endsWith('panel')) return nodes.length > 0 ? [name] : [];
      return nodes.map((node) => {
        const dialog = node.children.find((child) => child.getAttribute('role') === 'dialog');
        return `${name} ${dialog?.getAttribute('aria-label') ?? ''}`;
      });
    });
    this.trace.state(`windows: ${open.join(', ') || '-'}; target: ${this.world.targetId ?? '-'}`);
  }
}
