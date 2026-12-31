/**
 * The 3D view: zone terrain and props (or the placeholder scenery), player figures, the move
 * marker and a camera that follows the own character. Fed by the app from server messages and
 * state callbacks; holds no game rules. The own character follows the server paths at once
 * (`SelfMotion`, no straight-line prediction, ADR 0012), everybody else ~120 ms in the past
 * (interpolation buffers).
 * M4.6 (ADR 0022): keyboard steering is predicted (`SelfMotion` mode `steer` with the zone's
 * collision grid) and reconciled with `steer_ack`; a per-frame hook lets the app poll the keys
 * before the figure moves; the camera eases behind a figure steered forward (`camera-follow.ts`).
 */
import type {
  ConBandRules,
  FxMoment,
  NpcGuideEntry,
  WorldGuideWaystone,
  ZoneScene,
} from '@ronnage/content-schema';
import type { CombatEventMessage, EffectsMessage } from '@ronnage/protocol';
import type { CollisionGrid, SteerAckSample, SteerReconcileResult } from '@ronnage/shared';
import { Color, Frustum, Matrix4, Raycaster, Sphere, Vector2, Vector3, type Camera } from 'three';
import type { Translate } from '../i18n/translator';
import { bakedItemCatalog } from '../inventory/item-catalog';
import { rarityColor } from '../inventory/loot-model';
import type { LootSnapshot, MobSnapshot, PlayerSnapshot } from '../net';
import { bakedSkillCatalog } from '../skills/catalog';
import { FALLBACK_CLASS_COLOR, safeColor } from '../util/color';
import { inPicture, type CoverRect, type TabCandidate, type TabView } from '../util/tab-target';
import {
  lastTakesClick,
  pickEntity,
  pickHit,
  plateOverPerson,
  preferObjectHit,
  touchHit,
  type PickCandidate,
} from '../util/targeting';
import type { QuestObjectRef } from '../quests/contracts';
import { bakedNpcGuide, npcsOfZone } from '../npc/npc-guide';
import { bakedWorldGuide, zoneGuideOf } from '../world-guide';
import {
  CAMERA_FOLLOW_RATE as YAW_FOLLOW_RATE,
  CameraFollow,
  type CameraFollowIntent,
} from './camera-follow';
import { CameraRig, TARGET_FOLLOW_RATE } from './camera-rig';
import { arrivalViewAt } from './arrival-view';
import { ChatBubbles } from './chat-bubbles';
import { setSharedTextureMaxPx } from './assets/asset-registry';
import { renderCatalog } from './assets/catalog';
import type { FloatingKind } from './combat-fx';
import { CHARACTER_CULL_CENTER_Y, CHARACTER_CULL_RADIUS } from './figures/culling';
import {
  assignAnimationLod,
  assignShadowCasters,
  shadowFigureLimit,
  type LodEntry,
} from './figures/figure-lod';
import { ExpectedBodies } from './expected-bodies';
import { FloatingTexts } from './floating-text';
import { ActionEffects } from './fx';
import { LABEL_PRIORITY } from './label-layout';
import { LootFigures } from './loot';
import { lootMarkerQuality } from './loot-beams';
import { MobFigures, type Foe } from './mobs';
import { MoveMarker } from './move-marker';
import {
  NameplateDeclutter,
  type BubbleRef,
  type LabelOccluder,
  type NameplateRef,
} from './nameplate-declutter';
import { NpcFigures, type NpcGate } from './npcs';
import { PersonHover } from './person-hover';
import { PICK_IDS } from './pick-ids';
import { PlayerFigures, SELF_RING_M } from './players';
import { QuestObjects } from './quest-objects';
import { SelectionRing } from './selection';
import { DEFAULT_RENDER_QUALITY, type RenderQuality } from './render-quality';
import { sameRenderQuality, startRenderer, type RenderView } from './renderer';
import { SelfGaze } from './self-gaze';
import { SelfMotion } from './self-motion';
import { Townsfolk } from './townsfolk';
import { WaystoneLabels } from './waystone-labels';
import { setWorldCover } from './world-cover';
import { WorldLayers, type CreateLayer, type WorldLayer } from './world-layer';
import { SelfPlace, WorldReadiness, type ReadinessOutcome } from './world-readiness';
import { createWorldScene, type WorldScene, type ZoneLayout } from './world-scene';
import { SEE_POINTS } from './world/see-through';

/** How often the animation level of detail is re-assigned (s). */
const LOD_INTERVAL_S = 0.25;
/** M4.15: props this close must have their final look before the loading screen goes away (m). */
const READY_PROPS_M = 60;
/** The stone a character calls stands this near (m). */
const CALLED_STONE_M = 8;
const NO_WAYSTONES: readonly WorldGuideWaystone[] = [];
/** M6: reach of the talk key in a build without the people guide (nobody is there then). */
const NO_PROMPT_M = 0;

/** Render statistics exposed for measurements (M4.3 §7.11). */
export interface RenderDebugStats {
  readonly info: RenderView['info'];
  /** Player and mob figures in the scene. */
  figures: number;
  /** GLB figures whose mixer runs every frame. */
  animated: number;
  /** Figures drawn with a GLB model. */
  models: number;
  /** The view itself (debug console experiments: `showSwing`, `upsertMob`, `applyQuality`). */
  readonly view: WorldView;
}

declare global {
  var __ronnageRender: RenderDebugStats | undefined;
}

/** Debug stats only with `?debug=render` or in the Vite dev server. */
export function renderDebugEnabled(search: string, dev: boolean): boolean {
  return (
    dev || new URLSearchParams(search).getAll('debug').some((v) => v.split(',').includes('render'))
  );
}

/** Source of the Q/E camera rotation direction (+1, -1 or 0), read every frame. */
export type YawInput = () => number;

/** M4.6: called at the start of every frame (before the own figure moves) with the frame time. */
export type FrameHook = (dtS: number) => void;

export class WorldView {
  readonly rig = new CameraRig();
  /** The 3D scene (terrain, props, atmosphere); M6.2: public for photo mode and debugging. */
  readonly world: WorldScene;
  private readonly players: PlayerFigures;
  private readonly mobs: MobFigures;
  private readonly expected: ExpectedBodies;
  /** M5: ground drops with their labels (render/loot.ts). */
  private readonly loot: LootFigures;
  /** M4.13: names above the waystones (render/waystone-labels.ts). */
  private readonly waystoneLabels: WaystoneLabels;
  private stones: readonly WorldGuideWaystone[] = NO_WAYSTONES;
  /** M6: the people of the zone (render/npcs.ts); the app talks to them through `npc-world.ts`. */
  readonly npcs: NpcFigures;
  /** M6.1: objects of the running quests; the app drives them through `quest-world.ts`. */
  readonly questObjects: QuestObjects;
  private questSpot: (() => QuestObjectRef | null) | null = null;
  /** M4.20: what the features draw themselves (`addLayer`). */
  private readonly layers: WorldLayers;
  /** M6.3: the market people without names (render/townsfolk.ts). */
  private readonly townsfolk: Townsfolk;
  private readonly npcGuide = bakedNpcGuide();
  /** The people of this zone in the order of their pick ids. */
  private people: readonly NpcGuideEntry[] = [];
  private readonly personHover: PersonHover;
  private npcGate: NpcGate | null = null;
  private readonly floating: FloatingTexts;
  /** Screen-space nameplate declutter (runs between the WebGL render and the CSS2D layer). */
  private readonly declutter = new NameplateDeclutter();
  /** Reused list of the nameplates handed to the declutter every frame. */
  private readonly plateBuffer: NameplateRef[] = [];
  /** Frame time of the current frame (the declutter eases shifts with it). */
  private frameDtS = 0;
  /** Looks of the actions (docs/modules/client-effects.md), null in a build without them. */
  private readonly actions: ActionEffects | null;
  private readonly ring: SelectionRing;
  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private targetId: number | null = null;
  /** M6.3: target and attackers (reused every frame). */
  private readonly foes: Foe[] = [];
  private readonly marker: MoveMarker;
  /** M4.15: `seq` of the newest click on the ground or a map (the marker shows it). */
  private markerSeq: number | null = null;
  private readonly self = new SelfMotion();
  private readonly view: RenderView;
  private readonly selfPosition = new Vector3();
  private readonly lootColor = new Color();
  /** Camera position of the current frame (M4.3.1 `WorldScene.updateView`). */
  private readonly cameraPosition = new Vector3();
  /** Where the camera rests when there is no own figure (spawn point of the zone). */
  private readonly home = new Vector3();
  private readonly classColors = new Map<string, string>();
  private selfId: number | null = null;
  private yawInput: YawInput = () => 0;
  private pitchInput: YawInput = () => 0;
  // M4.6
  private frameHook: FrameHook | null = null;
  private readonly cameraFollow = new CameraFollow();
  private cameraFollowIntent: CameraFollowIntent | null = null;
  private cameraFollowEnabled = true;
  private userRotating: () => boolean = () => false;
  private lodTimerS = 0;
  private readonly frustum = new Frustum();
  private readonly projScreen = new Matrix4();
  private readonly lodSphere = new Sphere(new Vector3(), CHARACTER_CULL_RADIUS);
  private readonly debug: RenderDebugStats | null;
  // M4.15: loading screen, travel veil, jumps to another place.
  private readiness: WorldReadiness | null = null;
  private readyListener: ((outcome: ReadinessOutcome) => void) | null = null;
  private relocatedHook: (() => void) | null = null;
  /** M6.5 */
  private worldMs: (() => number) | null = null;
  private readonly place = new SelfPlace();

  /** Throws when WebGL is unavailable. `quality` (M4.4) is the initial graphics profile. */
  constructor(
    private readonly container: HTMLElement,
    private readonly t: Translate,
    private quality: RenderQuality = DEFAULT_RENDER_QUALITY,
  ) {
    this.world = createWorldScene((key) => t(key));
    // M6.2 (W4): the camera looks at the terrain and never dips below it (H1: floors over it are no hill).
    this.rig.setGround((x, z) => this.world.landAt(x, z));
    this.rig.setFooting((x, z) => this.world.heightAt(x, z));
    this.rig.setWalls(this.world.wallsOnRay); // M4.14: a low view does not end behind a house
    setSharedTextureMaxPx(this.quality.textureMaxPx);
    this.world.setQuality(this.quality);
    this.players = new PlayerFigures(
      this.world.scene,
      (classId) => this.classColors.get(classId) ?? FALLBACK_CLASS_COLOR,
      t,
      { models: this.quality.models },
    );
    this.mobs = new MobFigures(this.world.scene, t, { models: this.quality.models });
    this.loot = new LootFigures(this.world.scene, t, {
      catalog: bakedItemCatalog(),
      // M4.10: beams and marker motion follow the graphics preset.
      quality: lootMarkerQuality(this.quality),
    });
    this.waystoneLabels = new WaystoneLabels(this.world.scene, t);
    this.npcs = new NpcFigures(this.world.scene, t, {
      quality: this.quality,
      promptRangeM: this.npcGuide?.rules.promptRangeM ?? NO_PROMPT_M,
    });
    const calm =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.questObjects = new QuestObjects(this.world.scene, {
      models: this.quality.models,
      reducedMotion: calm,
    });
    this.layers = new WorldLayers({
      scene: this.world.scene,
      t,
      container,
      quality: () => this.quality,
    });
    this.townsfolk = new Townsfolk(this.world.scene, { quality: this.quality });
    this.personHover = new PersonHover(container);
    this.floating = new FloatingTexts(this.world.scene);
    const looks = renderCatalog()?.visuals.effects;
    this.actions = looks
      ? new ActionEffects(
          this.world.scene,
          looks,
          {
            bodyOf: this.fxPositionOf,
            heightAt: (x, z) => this.world.heightAt(x, z),
            headingOf: (id) => this.snapshotOf(id)?.heading ?? 0,
            isCreature: (id) => this.mobs.snapshot(id) !== null,
            shoots: (id) => this.players.shoots(id),
            familyOf: (skillId) => bakedSkillCatalog()?.skills[skillId]?.vfx ?? '',
            castOf: (id) => {
              const { casting = '', castMs = 0 } = this.snapshotOf(id) ?? {};
              return casting === '' ? null : { skillId: casting, castMs };
            },
            playerNear: (x, z, radiusM) => this.players.nearest(x, z, radiusM),
          },
          { calm },
        )
      : null;
    this.actions?.setQuality(this.quality);
    this.ring = new SelectionRing(this.world.scene);
    this.marker = new MoveMarker(this.world.scene);
    this.view = startRenderer(
      container,
      this.world.scene,
      this.rig,
      (dtS) => this.frame(dtS),
      this.quality,
      (camera, width, height) => this.layoutLabels(camera, width, height),
    );
    this.expected = new ExpectedBodies(this.world.scene, {
      make: (templateId) => this.mobs.expectedOf(templateId),
      prepare: (thing) => this.view.prepare(thing),
    });
    const dev = Boolean((import.meta.env as { DEV?: boolean } | undefined)?.DEV);
    this.debug =
      typeof location !== 'undefined' && renderDebugEnabled(location.search, dev)
        ? { info: this.view.info, figures: 0, animated: 0, models: 0, view: this }
        : null;
    if (this.debug) globalThis.__ronnageRender = this.debug;
  }

  get camera(): Camera {
    return this.view.camera;
  }

  // --- M4.20 layers of the features (docs/modules/client-host.md) --------------------------------

  /** Things of a feature in the world, until `removeLayer` (its `dispose`). */
  addLayer<T extends WorldLayer>(create: CreateLayer<T>): T {
    return this.layers.add(create);
  }

  removeLayer(layer: WorldLayer): void {
    this.layers.remove(layer);
  }

  /**
   * Creatures that are people (V1: or dreams) and will come before long, so the picture does not stop when they do (`expected-bodies.ts`). `by` = who says
   * so; an empty list = nobody any more. Only whoever the character is about to see: their clothes are downloaded.
   */
  expectPeople(by: string, templateIds: readonly string[]): void {
    this.expected.expect(by, templateIds);
  }

  /** A window hides the names of people and layers beside it. A talk hides its own (`setTalk`). */
  setPlatesHidden(hidden: boolean): void {
    this.npcs.setPlatesHidden(hidden);
    this.layers.setPlatesHidden(hidden);
  }

  // --- M4.16 „Monitor výkonu“ (ui/perf-monitor) ------------------------------------------------

  setFrameMeter(meter: Parameters<RenderView['setFrameMeter']>[0]): void {
    this.view.setFrameMeter(meter);
  }

  /** Of the last drawn frame, all its passes together. */
  renderStats(): ReturnType<RenderView['renderStats']> {
    return this.view.renderStats();
  }

  /** What the device says about the picture: its scale now, whether that is enough (fingers: `strained`), how often and when it was lost. */
  get picture(): Pick<
    RenderView,
    'resolutionScale' | 'strained' | 'slowRate' | 'picturesLost' | 'onPictureLost'
  > {
    return this.view;
  }

  /** Class tints from `GET /api/meta` (set before figures appear). */
  setClassColors(classes: ReadonlyArray<{ id: string; color: string }>): void {
    for (const { id, color } of classes) this.classColors.set(id, safeColor(color));
  }

  /** ↑/↓ tilt direction each frame (-1, +1 or 0), same shape as the yaw input. */
  setPitchInput(input: YawInput): void {
    this.pitchInput = input;
  }

  setYawInput(input: YawInput): void {
    this.yawInput = input;
  }

  /** Fallback walking speed of the own figure (`welcome.playerSpeedMps`). */
  setPlayerSpeed(mps: number): void {
    this.self.setSpeed(mps);
  }

  // --- M4.6 steering and camera follow -------------------------------------------------------

  /** Runs `hook` at the start of every frame (the app polls the movement keys there). */
  setFrameHook(hook: FrameHook | null): void {
    this.frameHook = hook;
  }

  /** Server tick rate (`welcome.tickRateHz`): the steering prediction steps once per tick. */
  setTickRate(hz: number): void {
    if (Number.isFinite(hz) && hz > 0) this.self.setTickMs(1000 / hz);
  }

  /** Collision grid of the current zone (null until loaded: steering is then not predicted). */
  setCollisionGrid(grid: CollisionGrid | null): void {
    this.self.setCollisionGrid(grid);
    // M6.2: the scene fills blocked slopes with decorative trees.
    this.world.setCollisionGrid(grid);
    this.npcs.setCollisionGrid(grid);
  }

  // --- M6.2 world (docs/milestones/M6.2.md §10) ------------------------------------------------

  /** The one surface height of the client (terrain or water) at a world point. */
  heightAt(x: number, z: number): number {
    return this.world.heightAt(x, z);
  }

  // --- M4.15 loading (docs/milestones/M4.15.md §5) ---------------------------------------------

  /**
   * The loading screen or the veil covers the world: nothing is drawn while the scene around the
   * own character is built. Resolves when it is complete, its shaders are compiled and frames were
   * drawn (`ready`), or `maxS` after the own character is known (`timeout`); from then on the world
   * draws again. A later `cover` or `uncover` ends the wait too (`timeout`).
   */
  cover(maxS?: number): Promise<ReadinessOutcome> {
    this.uncover();
    const readiness = new WorldReadiness(maxS);
    this.readiness = readiness;
    setWorldCover('build');
    return new Promise((resolve) => {
      this.readyListener = resolve;
    });
  }

  /** The player sees the world (again), whatever state it is in. */
  uncover(): void {
    this.finishCover('timeout');
  }

  /** Finished share of the covered scene (0–1); 1 when nothing covers it. */
  get readyShare(): number {
    return this.readiness?.share ?? 1;
  }

  /** The covered scene is built: only shaders and the first frames are left. */
  get readyBuilt(): boolean {
    return this.readiness === null || this.readiness.phase !== 'build';
  }

  /**
   * Called before the frame is drawn in which the own character stands more than `RELOCATE_M` from
   * where it stood (respawn, waystone, GM teleport): the app may `cover` the world right there.
   */
  setRelocatedHook(hook: (() => void) | null): void {
    this.relocatedHook = hook;
  }

  /** M6.5: the time the day and the weather follow (`WorldContext.clock`), without it the clock of the computer. */
  setWorldClock(worldMs: () => number): void {
    this.worldMs = worldMs;
  }

  /** Where the scene is built before the own position is known (the town, from the world guide). */
  setHome(x: number, z: number): void {
    if (this.place.known) return;
    this.home.set(x, 0, z);
    this.rig.target.copy(this.home);
  }

  /** The visit is over: the next one starts at its own place. */
  leave(): void {
    this.uncover();
    this.place.forget();
  }

  private finishCover(outcome: ReadinessOutcome): void {
    this.readiness = null;
    setWorldCover('none');
    const listener = this.readyListener;
    this.readyListener = null;
    listener?.(outcome);
  }

  /** End of a covered frame's update: is the scene complete? */
  private trackReadiness(dtS: number, hasSelf: boolean, x: number, z: number): void {
    const readiness = this.readiness;
    if (!readiness) return;
    const before = readiness.phase;
    const phase = readiness.frame({
      dtS,
      placed: hasSelf && this.world.settled,
      pieces: this.world.pendingWork(),
      files:
        this.world.loadingNear(x, z, READY_PROPS_M) +
        this.npcs.loadingNear(x, z, READY_PROPS_M) +
        this.questObjects.loadingNear(x, z, READY_PROPS_M) +
        this.layers.loadingNear(x, z, READY_PROPS_M) +
        this.townsfolk.loadingNear(x, z, READY_PROPS_M),
      figure: this.players.selfBodyShown(),
    });
    if (before === 'build' && phase === 'compile') {
      const compiled = () => readiness.compiled();
      this.view.compile().then(compiled, compiled);
    }
    if (phase === 'draw') setWorldCover('draw');
  }

  /** Terrain tiles and vegetation sectors still to build around the focus (photo readiness). */
  pendingWork(): number {
    return this.world.pendingWork();
  }

  /**
   * M6.2 (§12.2, W5 → W3): the awakening of a waystone the own character just discovered: its
   * light beam turns turquoise and flares up wide and bright for a few seconds (bloom on `high`).
   * W4 may add more through the atmosphere.
   */
  playWaystoneAwakening(waystoneId: string): void {
    this.world.playWaystoneAwakening(waystoneId);
    const stone = this.stones.find(({ id }) => id === waystoneId);
    if (stone) this.actions?.atPlace('awaken', stone.x, stone.z);
  }

  /** The own character calls a stone (`castMs` = the whole call), null = it is over, however it ended. */
  setTravelling(castMs: number | null): void {
    if (this.selfId === null) return;
    const at = this.players.position(this.selfId);
    const stone =
      at && this.stones.find(({ x, z }) => Math.hypot(x - at.x, z - at.z) <= CALLED_STONE_M);
    this.actions?.travelling(this.selfId, castMs, stone ?? null);
  }

  /**
   * M6.2 (§10.4): positions of the discovered waystones (W5 from `discoveries` and the world
   * guide): their light beams turn turquoise; null = all (the default).
   */
  setDiscoveredWaystones(points: ReadonlyArray<{ x: number; z: number }> | null): void {
    this.world.setDiscoveredWaystones(points);
  }

  /**
   * M6.2: the discovered waystones by id (`discoveries`, resolved through the world guide): the
   * light beams and (M4.13) the labels above the stones.
   */
  setDiscoveredWaystoneIds(ids: ReadonlySet<string>): void {
    this.world.setDiscoveredWaystoneIds(ids);
    this.waystoneLabels.setDiscovered(ids);
  }

  /** P1: the own figure between two words of the server, for a feature that slows it or carries it along (`features/tide/motion.ts`). */
  get motion(): SelfMotion {
    return this.self;
  }

  /** A new steering intent was sent (`steer {angle, seq}`; heartbeats are not reported). */
  steerIntent(seq: number, angle: number | null, speedMps: number): void {
    this.marker.hide();
    this.self.steer(seq, angle, speedMps);
  }

  /** The speed of the current steering intent changed (run lockout). */
  steerSpeed(speedMps: number): void {
    this.self.steerSpeed(speedMps);
  }

  /** A `steer_ack` for the own character (reconciliation); null when not steering. */
  steerAck(ack: SteerAckSample): SteerReconcileResult | null {
    return this.self.steerAck(ack);
  }

  /** What the camera follows (steering heading and forward keys), null when not steering. */
  setCameraFollow(follow: CameraFollowIntent | null): void {
    this.cameraFollowIntent = follow;
  }

  /** Setting `camera.autoFollow`. */
  setCameraFollowEnabled(enabled: boolean): void {
    this.cameraFollowEnabled = enabled;
  }

  /** Whether the player turns the camera now (drag, Q/E): user rotation always wins. */
  setUserRotating(source: () => boolean): void {
    this.userRotating = source;
  }

  placeZone(zone: ZoneLayout): void {
    this.world.placeZone(zone);
    this.stones =
      zone.id === undefined
        ? NO_WAYSTONES
        : (zoneGuideOf(bakedWorldGuide(), zone.id).waystones ?? NO_WAYSTONES);
    this.waystoneLabels.setStones(this.stones);
    this.people = npcsOfZone(this.npcGuide, zone.id ?? '');
    this.npcs.setPeople(this.people);
    // M4.15: a reconnection keeps the camera where the character stood.
    if (this.place.known) return;
    this.home.set(zone.spawnX, 0, zone.spawnZ);
    // Jump instead of gliding across the whole zone from the previous camera position.
    this.rig.target.copy(this.home);
  }

  /**
   * The zone's map (terrain + props) or null for the flat placeholder; M6.2 `collision` = the map's
   * collision grid (walkable ground keeps its exact height, `WorldScene.setZoneScene`).
   */
  setZoneScene(scene: ZoneScene | null, collision?: CollisionGrid | null): void {
    this.world.setZoneScene(scene, collision);
    this.townsfolk.setProps(scene?.props ?? []);
    this.layers.setScene(scene, collision ?? null);
  }

  upsertPlayer(player: PlayerSnapshot): void {
    const wasDead = this.players.snapshot(player.id)?.dead;
    this.players.upsert(player, performance.now());
    if (player.id === this.selfId) this.self.authoritative(player);
    if (wasDead === undefined || wasDead === player.dead) return;
    if (player.dead) this.actions?.died(player.id, false);
    else if (player.id === this.selfId) this.actions?.arrived(player.id, true);
    else this.actions?.moment('revive', player.id);
  }

  removePlayer(id: number): void {
    this.players.remove(id);
    this.actions?.forget(id);
    if (id === this.selfId) this.forgetSelf();
  }

  upsertMob(mob: MobSnapshot): void {
    const before = this.mobs.snapshot(mob.id);
    this.mobs.upsert(mob, performance.now());
    if (before === null && mob.eventMob && !mob.dead) {
      this.actions?.atPlace('raider_comes', mob.x, mob.z);
    }
    if (before?.dead === false && mob.dead) this.actions?.died(mob.id, true);
  }

  removeMob(id: number): void {
    this.mobs.remove(id);
    this.actions?.forget(id);
  }

  // --- M5 ground loot (docs/milestones/M5.md §10.1) -------------------------------------------

  upsertLoot(loot: LootSnapshot): void {
    if (!this.loot.has(loot.id)) this.actions?.dropped(loot.x, loot.z, this.colorOf(loot));
    this.loot.upsert(loot);
  }

  removeLoot(id: number): void {
    const loot = this.loot.snapshot(id);
    // One whose time is over goes to nobody.
    const expired = this.loot.expired(id);
    this.loot.remove(id);
    if (loot && !expired) this.actions?.taken(loot.x, loot.z, this.colorOf(loot));
  }

  private colorOf({ rarity }: LootSnapshot): Color {
    return this.lootColor.set(rarityColor(bakedItemCatalog(), rarity));
  }

  clearLoot(): void {
    this.loot.clear();
  }

  /** A click on a loot label calls `handler` (the app: pick it up). */
  setLootClick(handler: ((id: number) => void) | null): void {
    this.loot.setLabelClick(handler);
  }

  /**
   * M5: only the drop under a point in normalised device coordinates (-1..1), or null. The M4.8
   * click handlers use `pick`, which already includes drops.
   */
  lootIdAt(ndcX: number, ndcY: number): number | null {
    this.raycaster.setFromCamera(this.ndc.set(ndcX, ndcY), this.view.camera);
    const { origin, direction } = this.raycaster.ray;
    return pickEntity(origin, direction, this.loot.pickCandidates());
  }

  /** Latest snapshot of a visible mob. */
  mobSnapshot(id: number): MobSnapshot | null {
    return this.mobs.snapshot(id);
  }

  /** Latest snapshot of a visible player. */
  playerSnapshot(id: number): PlayerSnapshot | null {
    return this.players.snapshot(id);
  }

  /** The selected entity (ring under it, HP bar on a mob's nameplate). */
  setTarget(id: number | null): void {
    this.targetId = id;
    this.mobs.setSelected(id);
  }

  /**
   * Entity under a point in normalised device coordinates (-1..1): mobs, other players and (M5
   * §10.6) ground drops, or null (then the click goes to the ground). A drop wins when it is
   * nearer along the ray or the creature in front of it is a corpse (`preferLootHit`, M6.1 `preferObjectHit`). Only drops
   * the own character may pick up count: another player's protected drop would only earn a
   * `not_owner` rejection, so a click on it walks to the ground (or hits the creature) behind it.
   *
   * M6.7: `reachPx` = least radius of a thing on the screen, for a finger (`FINGER_REACH_PX`, docs/modules/client-touch.md):
   * of the living creatures under it the nearest one on the screen, and where nothing is, what is near; 0 = a mouse.
   */
  pick(ndcX: number, ndcY: number, reachPx = 0): number | null {
    this.raycaster.setFromCamera(this.ndc.set(ndcX, ndcY), this.view.camera);
    const { origin, direction } = this.raycaster.ray;
    const mobs = [...this.mobs.pickCandidates()];
    const entity = pickHit(origin, direction, [
      ...mobs,
      ...this.players.pickCandidates(),
      ...this.npcs.pickCandidates(),
    ]);
    const loot = pickHit(origin, direction, this.loot.pickCandidates({ mineOnly: true }));
    // M6.1: objects of quests, and the things of features that stand like them.
    const object = pickHit(origin, direction, [
      ...this.questObjects.pickCandidates(),
      ...this.layers.candidates('object'),
    ]);
    const isCorpse = (id: number) => this.mobs.snapshot(id)?.dead === true;
    const isPlayer = (id: number) => this.players.snapshot(id) !== null;
    const hit = plateOverPerson(
      preferObjectHit(object, entity, loot, isCorpse, isPlayer),
      (id) => PICK_IDS.person.indexOf(id) !== null,
      () => this.layers.plateAt('object', ...this.clientPoint(ndcX, ndcY)),
    );
    if (reachPx > 0 && hit !== null && this.mobs.snapshot(hit)?.dead === false) {
      const under = mobs.filter((mob) => !isCorpse(mob.id) && pickHit(origin, direction, [mob]));
      return touchHit(under, this.screenPoint(ndcX, ndcY), this.onPage) ?? hit;
    }
    // What only stands there (a totem) counts only where nothing of the game is, itself or its plate.
    const last = pickHit(origin, direction, this.layers.candidates('last'));
    if (last && lastTakesClick(last, hit, entity, isCorpse, isPlayer)) return last.id;
    // M6: the plates of the people stand over the canvas; one counts where nothing else is hit.
    // M4.19: a bot of the server comes last, it never takes a click meant for what is behind or beside it.
    return (
      hit ??
      this.plateUnder(ndcX, ndcY) ??
      last?.id ??
      this.layers.plateAt('last', ...this.clientPoint(ndcX, ndcY)) ??
      (reachPx > 0 ? this.pickNear(ndcX, ndcY, reachPx) : null) ??
      pickEntity(origin, direction, this.players.pickCandidates('bots'))
    );
  }

  /** What a finger meant that hit nothing. A corpse and what only stands there come after everything one can use, as in `pick`. */
  private pickNear(ndcX: number, ndcY: number, reachPx: number): number | null {
    const finger = this.screenPoint(ndcX, ndcY);
    const near = (all: Iterable<PickCandidate>) => touchHit(all, finger, this.onPage, reachPx);
    const mobs = [...this.mobs.pickCandidates()];
    const isCorpse = ({ id }: PickCandidate) => this.mobs.snapshot(id)?.dead === true;
    return (
      near([
        ...mobs.filter((mob) => !isCorpse(mob)),
        ...this.players.pickCandidates(),
        ...this.npcs.pickCandidates(),
        ...this.loot.pickCandidates({ mineOnly: true }),
        ...this.questObjects.pickCandidates(),
        ...this.layers.candidates('object'),
      ]) ?? near([...this.layers.candidates('last'), ...mobs.filter(isCorpse)])
    );
  }

  /** Normalised device coordinates → px of the 3D view. */
  private screenPoint(ndcX: number, ndcY: number): { x: number; y: number } {
    const { width, height } = this.container.getBoundingClientRect();
    return { x: ((ndcX + 1) / 2) * width, y: ((1 - ndcY) / 2) * height };
  }

  /** Where a point of the world is drawn (px of the 3D view), null = behind the camera; bound once. */
  private readonly onPage = ({ x, y, z }: { x: number; y: number; z: number }) => {
    const at = this.projected.set(x, y, z).project(this.view.camera);
    return at.z <= 1 ? this.screenPoint(at.x, at.y) : null;
  };

  /** M6.7: the name of a thing one can use (`pick`), null = it has none here (creatures and players say their own). */
  nameOf(id: number): string | null {
    const person = PICK_IDS.person.indexOf(id);
    const entry = person === null ? undefined : this.people[person];
    if (entry) return this.t(entry.nameKey);
    return this.loot.nameOf(id) ?? this.questObjects.nameOf(id) ?? this.layers.nameOf(id);
  }

  private clientPoint(ndcX: number, ndcY: number): readonly [x: number, y: number] {
    const box = this.container.getBoundingClientRect();
    return [box.left + ((ndcX + 1) / 2) * box.width, box.top + ((1 - ndcY) / 2) * box.height];
  }

  /** The person or object (M6.1) whose plate is at a point in normalised device coordinates. */
  private plateUnder(ndcX: number, ndcY: number): number | null {
    const [x, y] = this.clientPoint(ndcX, ndcY);
    return (
      this.npcs.pickIdOf(this.npcs.plateAt(x, y)) ??
      this.questObjects.plateAt(x, y) ??
      this.layers.plateAt('object', x, y)
    );
  }

  // --- M6 people (docs/milestones/M6.md §11) ---------------------------------------------------

  /** What the game allows around the people (prompt, hover); set by `attachNpcWorld`. */
  setNpcGate(gate: NpcGate | null): void {
    this.npcGate = gate;
    this.npcs.setGate(gate);
  }

  /** M6.7: every drop shows its label, as while `Alt` is held. */
  setAllDropLabels(shown: boolean): void {
    this.loot.setAltHeld(shown);
  }

  /** A drop the own character may take lies near a point (it wins over talking, key `G`). */
  ownDropNear(x: number, z: number): boolean {
    return this.loot.hasMineNear(x, z);
  }

  private updateHover(): void {
    const at = this.personHover.due();
    if (at === null) return;
    const hit =
      at === 'none' || this.npcGate?.enabled() !== true ? null : this.pick(at.ndcX, at.ndcY);
    // Everything that can be used has an id below zero (`PICK_IDS`); creatures and players do not light up.
    const thing = hit !== null && hit < 0 ? hit : null;
    this.npcs.setHovered(this.npcs.idAt(thing === null ? null : PICK_IDS.person.indexOf(thing)));
    this.questObjects.setHovered(thing);
    this.layers.setHovered(thing);
    this.personHover.show(thing !== null);
  }

  /**
   * M4.16: what Tab chooses from (`util/tab-target.ts`), seen through the camera of the last frame;
   * `covers` = the HUD rectangles now. Null without the own character.
   */
  tabView(covers: readonly CoverRect[]): { candidates: TabCandidate[]; view: TabView } | null {
    if (!this.players.selfPosition(this.selfPosition)) return null;
    const { camera } = this.view;
    const { clientWidth, clientHeight } = this.container;
    const at = new Vector3();
    const inView = (x: number, y: number, z: number) =>
      inPicture(at.set(x, y, z).project(camera), clientWidth, clientHeight, covers);
    const candidates = [
      ...this.mobs.tabCandidates(this.selfId, inView, this.players.huntedByFriends()),
    ];
    camera.getWorldDirection(at).setY(0);
    // Straight down (90°): the top of the picture is „forward“.
    if (at.lengthSq() < 1e-6) at.set(0, 1, 0).transformDirection(camera.matrixWorld).setY(0);
    at.normalize();
    const { x, z } = this.selfPosition;
    return { candidates, view: { self: { x, z }, forward: { x: at.x, z: at.z } } };
  }

  /**
   * One visible swing: the attacker plays its attack/cast clip (procedural: lunge), the victim
   * flashes and plays its hit clip (unless it missed).
   */
  showSwing(src: number, dst: number, miss: boolean): void {
    const now = performance.now();
    if (!this.mobs.attack(src, now)) this.players.attack(src, now);
    const landsMs = now + (this.actions?.swing(src, dst, miss) ?? 0) * 1000;
    if (miss) return;
    if (!this.mobs.hit(dst, now, landsMs)) this.players.hit(dst, now, landsMs);
  }

  /** Floats an already translated text above an entity (no-op when it is not visible). */
  showFloatingText(entityId: number, text: string, kind: FloatingKind): void {
    const at = this.mobs.position(entityId) ?? this.players.position(entityId);
    if (!at) return;
    this.floating.spawn(entityId, at.x, at.y + at.top + 0.3, at.z, text, kind, performance.now());
  }

  /** A visible player reached a new level (M4). */
  showLevelUp(entityId: number): void {
    this.actions?.levelUp(entityId);
  }

  // --- M6.1 quests (docs/milestones/M6.1.md §9.6) ----------------------------------------------

  /** Which object the key would use now (`quest-world.ts`), null = quests are off. */
  setQuestSpot(source: (() => QuestObjectRef | null) | null): void {
    this.questSpot = source;
  }

  /** The key may use an object now: no own drop at hand, no window, alive. */
  questKeyFree(): boolean {
    return (this.npcGate?.objectKey?.() ?? null) !== null;
  }

  /** The key uses a quest object now, so it talks to nobody. */
  questObjectAtHand(): boolean {
    return (this.questSpot?.() ?? null) !== null;
  }

  /** Creatures of these templates carry the lozenge of a tracked quest. */
  setWantedMobs(templates: ReadonlySet<string>): void {
    this.mobs.setWanted(templates);
  }

  /** A banner stands over the own character (discovery, finished quest): no name under it. */
  setOwnPlateHidden(hidden: boolean): void {
    this.players.setOwnPlateHidden(hidden);
  }

  /** M6.5: the player does not want to see the helmet or hood of the own character. */
  setOwnHeadHidden(hidden: boolean): void {
    this.players.setOwnHeadHidden(hidden);
  }

  /**
   * The own character works on a quest object: a glow around it for the time of the channel. It looks
   * at the object (`at`) until it walks away or the server turns it (a cast, a blow, a talk).
   */
  setUsing(on: boolean, at: { x: number; z: number } | null = null): void {
    this.gaze.work(on ? at : null);
    if (this.selfId !== null) this.actions?.using(this.selfId, on);
  }

  /** The own figure looks at what it reads (null = done, the look stays) until it walks away or is turned. */
  lookAt(at: { x: number; z: number } | null): void {
    this.gaze.work(at);
  }

  /** The beacon of the watch: turquoise once the character has lit it. */
  setBeacon(lit: boolean): void {
    this.world.setBeacon(lit);
  }

  /** All waystones answer: their beams rise and are seen from afar for a few seconds. */
  callStones(): void {
    this.world.callStones();
  }

  /** A completed quest at the own character; a level-up of the same moment follows. */
  celebrate(): void {
    if (this.selfId !== null) this.actions?.questDone(this.selfId);
  }

  // --- looks of the actions (docs/modules/client-effects.md) ------------------------------------

  /** The blows of one `combat_events`, before `showSwing` and `showSkillImpact` are told of each. */
  showStrikes(events: readonly CombatEventMessage[]): void {
    this.actions?.strikes(events);
  }

  /** Effects of the own character or the target: what began shines up, what lasts keeps a quiet sign. */
  showEffects(message: EffectsMessage): void {
    this.actions?.effects(message);
  }

  /** A moment of the own character. */
  showOwnMoment(moment: FxMoment): void {
    if (this.selfId !== null) this.actions?.moment(moment, this.selfId);
  }

  /** A moment at a place without a body (a chest opens). */
  showMomentAt(moment: FxMoment, x: number, z: number, heading = 0): void {
    this.actions?.atPlace(moment, x, z, heading);
  }

  /** M7: an entity casts (VFX family of the skill), null ends it. */
  setCasting(entityId: number, vfx: string | null): void {
    this.actions?.cast(entityId, vfx);
  }

  /** A skill hits or heals a visible entity. */
  showSkillImpact(entityId: number, vfx: string): void {
    this.actions?.impact(entityId, vfx);
  }

  /** M4.18: the ground burns a visible character. */
  showBurn(entityId: number): void {
    this.actions?.moment('burn', entityId);
  }

  /** An entity (own character, target) is rooted or free again. */
  setRooted(entityId: number, rooted: boolean): void {
    this.actions?.rooted(entityId, rooted);
  }

  // --- M4.7 chat bubbles (docs/milestones/M4.7.md §10.6): created on first use. ---------------
  private chatBubbles: ChatBubbles | null = null;
  private chatBubblesEnabled = true;
  private talkingTo: string | null = null;
  /** M6.1: the own figure looks at the quest object it works on. */
  private readonly gaze = new SelfGaze();
  private readonly projected = new Vector3();

  /** M4.7: speech bubble above a visible player (Okolí; the text is already masked). */
  showChatBubble(entityId: number, text: string): void {
    if (!this.chatBubblesEnabled || !this.players.position(entityId)) return;
    this.chatBubbles ??= new ChatBubbles(this.world.scene);
    this.chatBubbles.show(entityId, text, performance.now());
  }

  /** M4.7: chat setting "Bubliny nad hlavami"; off removes the visible bubbles. */
  setChatBubbles(enabled: boolean): void {
    this.chatBubblesEnabled = enabled;
    this.chatBubbles?.setEnabled(enabled);
  }

  /**
   * M4.5: drawn position and heading of the own figure (heading as in the state:
   * `atan2(dx, dz)`, 0 = facing +z = south), null before `self`.
   */
  selfPose(): { x: number; z: number; heading: number } | null {
    if (this.selfId === null || !this.self.known) return null;
    const { x, z, heading } = this.self.pose;
    return { x, z, heading };
  }

  /** D1: the friends of the bond in sight: entity -> colour of their frame. */
  setFriends(friends: ReadonlyMap<number, string>): void {
    this.players.setFriends(friends);
  }

  /** M4.5: own level and difficulty bands for the mob nameplate colours. */
  setViewerLevel(level: number, bands: ConBandRules | null): void {
    this.mobs.setViewerLevel(level, bands);
  }

  setSelf(id: number | null): void {
    // `self` is repeated after a reconnection: keep the motion state for the same entity.
    if (id === this.selfId) return;
    this.selfId = id;
    this.players.setSelf(id);
    this.loot.setSelf(id);
    this.forgetSelf();
    const snapshot = id === null ? null : this.players.snapshot(id);
    if (snapshot) this.self.authoritative(snapshot);
  }

  /**
   * A `move_to` with `seq` was sent: show the marker at once; the figure starts the new route only
   * when its server `path` arrives (it never guesses a straight line through obstacles).
   */
  moveIntent(x: number, z: number, seq: number): void {
    this.markerSeq = seq;
    this.marker.show(x, z, this.world.heightAt(x, z));
    this.self.intend(seq);
  }

  /**
   * The server's path for `seq`; false (ignored) unless it answers the newest intent. A partial
   * path (long detour, ADR 0012) ends short of the target: the marker stays at the clicked point.
   * M4.15: `destination` = the end of a long walk (`path.route`); default the last point.
   */
  followPath(
    points: readonly number[],
    speed: number,
    seq: number,
    partial = false,
    destination: { x: number; z: number } | null = null,
  ): boolean {
    if (!this.self.follow(points, speed, seq)) return false;
    if (seq !== this.markerSeq) {
      // The approach to a mob or a drop: it replaced the walk the marker belonged to.
      this.marker.hide();
      return true;
    }
    if (partial) return true;
    // Show where the character really goes (the server may have snapped the target).
    const x = destination?.x ?? points.at(-2);
    const z = destination?.z ?? points.at(-1);
    if (x !== undefined && z !== undefined && this.marker.visible) {
      this.marker.moveTo(x, z, this.world.heightAt(x, z));
    }
    return true;
  }

  /**
   * M4.15 (ADR 0048): the next leg of the long walk `seq` (`path {extended}`): the figure goes on
   * without a stop. The marker comes back when it was lost on the way (the figure had to jump);
   * a newer intent that waits for its answer keeps its own marker.
   */
  extendPath(
    points: readonly number[],
    speed: number,
    seq: number,
    destination: { x: number; z: number } | null,
  ): boolean {
    if (!this.self.extend(points, speed, seq)) return false;
    if (destination) this.showDestination(destination.x, destination.z);
    return true;
  }

  /**
   * M4.15: the end of the walk under way: `route_ended` (now the end of the running leg), the next
   * leg, a refused newer click (the walk before it goes on). A click that still waits for its
   * answer keeps its own marker.
   */
  showDestination(x: number, z: number): void {
    if (this.clickPending || this.self.mode !== 'follow') return;
    const y = this.world.heightAt(x, z);
    if (this.marker.visible) this.marker.moveTo(x, z, y);
    else this.marker.show(x, z, y);
  }

  /**
   * M4.5: a re-timed path (walk/run switch, ADR 0016) under the `seq` of the path being followed;
   * accepted even while a newer intent waits for its answer. The move marker stays where it is.
   */
  retimePath(points: readonly number[], speed: number, seq: number): boolean {
    return this.self.retime(points, speed, seq);
  }

  /** The server refused intent `seq`; false (ignored) unless it is the newest one. */
  rejectMove(seq: number): boolean {
    if (!this.self.reject(seq)) return false;
    this.marker.hide();
    return true;
  }

  /**
   * An `attack` or a pickup with `seq` was sent: follow its approach path when it comes (no
   * prediction). M4.15: the marker of a walk under way stays until the server ends that walk (the
   * intent may be refused, or need no step at all).
   */
  expectPath(seq: number): void {
    this.self.expect(seq);
  }

  /** A click on the ground or a map still waits for its answer (its marker is on the ground). */
  private get clickPending(): boolean {
    return this.self.pending && this.self.latestSeq === this.markerSeq;
  }

  /** A `stop` with `seq` was sent. */
  stopMove(seq: number): void {
    this.self.stop(seq);
    this.marker.hide();
  }

  /** Removes every figure (leaving the world or losing the room). */
  clearPlayers(): void {
    this.players.clear();
    this.mobs.clear();
    this.expected.clear();
    this.loot.clear();
    this.waystoneLabels.hide();
    this.npcs.leave();
    this.questObjects.leave();
    this.layers.leave();
    this.setTalk(null);
    this.floating.clear();
    this.chatBubbles?.clear();
    this.actions?.clear();
    this.declutter.reset();
    this.setTarget(null);
    this.selfId = null;
    this.forgetSelf();
    this.cameraFollowIntent = null;
    this.cameraFollow.reset();
    this.rig.cancelVista();
    this.setViewShift({ x: 0, y: 0 }, true);
  }

  /**
   * Graphics quality (M4.4 §4.3): renderer + scene (fog, sun shadow map). Applies at once except
   * canvas antialiasing (`usesCanvasAntialias`, next page load). M4.3: figures swap between GLB
   * models and the procedural look (`models`), the texture limit applies to textures loaded from
   * now on, the animation LOD is re-assigned, and the world scene gets the rest (terrain, props,
   * water, vegetation).
   */
  applyQuality(quality: RenderQuality): void {
    if (sameRenderQuality(this.quality, quality)) return;
    this.quality = quality;
    setSharedTextureMaxPx(quality.textureMaxPx);
    this.view.setQuality(quality);
    this.players.setModels(quality.models);
    this.mobs.setModels(quality.models);
    this.expected.again();
    this.npcs.setQuality(quality);
    this.questObjects.setModels(quality.models);
    this.layers.applyQuality(quality);
    this.townsfolk.setQuality(quality);
    this.actions?.setQuality(quality);
    this.loot.setQuality(lootMarkerQuality(quality));
    this.lodTimerS = LOD_INTERVAL_S;
    this.world.setQuality(quality);
  }

  /** Draw frames only while the world is visible (M4.4 §3.6): false pauses the render loop. */
  setRendering(enabled: boolean): void {
    this.view.setPaused(!enabled);
  }

  dispose(): void {
    this.view.dispose();
    this.players.clear();
    this.mobs.clear();
    this.expected.clear();
    this.loot.dispose();
    this.waystoneLabels.dispose();
    this.npcs.clear();
    this.questObjects.dispose();
    this.layers.dispose();
    this.townsfolk.clear();
    this.personHover.dispose();
    this.actions?.dispose();
    if (globalThis.__ronnageRender === this.debug) globalThis.__ronnageRender = undefined;
  }

  /** Nearest GLB figures animate every frame, the rest at 10 Hz (M4.3 §7.6). */
  private assignLod(): void {
    const { x, z } = this.rig.target;
    const camera = this.view.camera;
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(
      this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    const entries: LodEntry[] = [];
    for (const entry of [...this.players.lodCandidates(x, z), ...this.mobs.lodCandidates(x, z)]) {
      this.lodSphere.center.set(entry.x, entry.y + CHARACTER_CULL_CENTER_Y, entry.z);
      entry.visible = this.frustum.intersectsSphere(this.lodSphere);
      entries.push(entry);
    }
    assignAnimationLod(
      entries,
      this.quality.maxAnimatedFigures,
      this.quality.animationLodDistanceM,
    );
    assignShadowCasters(entries, shadowFigureLimit(this.quality.maxAnimatedFigures));
    this.npcs.assignLod({ x, z }, this.onScreen, this.quality.shadows);
    this.townsfolk.assignLod({ x, z }, this.onScreen, this.quality.shadows);
    if (this.debug) {
      const players = this.players.stats();
      const mobs = this.mobs.stats();
      const people = this.npcs.stats();
      this.debug.figures = players.figures + mobs.figures + people.figures;
      this.debug.animated = players.animated + mobs.animated;
      this.debug.models = players.models + mobs.models + people.models;
    }
  }

  /** A body at `y` (its middle) is inside the view of the last `assignLod`. */
  private readonly onScreen = (x: number, y: number, z: number): boolean => {
    this.lodSphere.center.set(x, y, z);
    return this.frustum.intersectsSphere(this.lodSphere);
  };

  /**
   * M4.11 polish: the HUD rectangles world labels fade under (label-layer px; the app refreshes
   * them a few times a second from ui/hud-occluders.ts).
   */
  setLabelOccluders(rects: readonly LabelOccluder[]): void {
    this.declutter.setOccluders(rects);
  }

  /** M4.14: the picture to the left and up (px), so a HUD window does not cover the own character. */
  setViewShift(shift: { readonly x: number; readonly y: number }, now = false): void {
    this.view.setViewShift(shift, now);
  }

  /**
   * M6: the conversation on screen, null = none: no nameplates, a faint own ring, the camera a step
   * closer.
   */
  setTalk(npcId: string | null): void {
    this.talkingTo = npcId;
    if (npcId !== null) this.self.settle();
    this.players.setQuiet(npcId !== null);
    this.questObjects.setPlatesHidden(npcId !== null);
    this.layers.setPlatesHidden(npcId !== null);
    this.rig.setCloseUp(npcId !== null);
  }

  /**
   * M6: the page rectangle (CSS px) around the two who talk, from the feet to above the heads, as it
   * would be without the running view shift; null while nobody talks.
   */
  talkBox(): { left: number; top: number; right: number; bottom: number } | null {
    const partner = this.talkingTo === null ? null : this.npcs.positionOf(this.talkingTo);
    const self = this.selfPose();
    if (!partner || !self) return null;
    const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (const { x, z } of [self, partner]) {
      const ground = this.world.heightAt(x, z);
      for (const height of [0, CHARACTER_CULL_CENTER_Y * 2]) {
        const at = this.view.unshifted(this.projected.set(x, ground + height, z));
        if (!at) return null;
        box.left = Math.min(box.left, at.x);
        box.right = Math.max(box.right, at.x);
        box.top = Math.min(box.top, at.y);
        box.bottom = Math.max(box.bottom, at.y);
      }
    }
    return box;
  }

  private forgetSelf(): void {
    const { known } = this.place;
    if (known) this.home.set(known.x, 0, known.z);
    this.self.clear();
    this.marker.hide();
    this.gaze.clear();
  }

  /**
   * Moves overlapping nameplates (and the speech bubbles above them) up in screen space; the own
   * nameplate and then the current target keep their place (label-layout.ts).
   */
  private layoutLabels(camera: Camera, width: number, height: number): void {
    // M4.15: runs right after a drawn frame; the last one behind the cover opens the world.
    if (this.readiness?.drew() === 'done') this.finishCover(this.readiness.outcome);
    const plates = this.plateBuffer;
    plates.length = 0;
    this.players.collectNameplates(plates);
    this.mobs.collectNameplates(plates);
    this.loot.collectLabels(plates);
    this.waystoneLabels.collectLabels(plates);
    this.npcs.collectPlates(plates);
    this.questObjects.collectPlates(plates);
    this.layers.collectPlates(plates);
    const own = this.selfId === null ? null : this.players.position(this.selfId);
    this.declutter.setOwnFigure(
      own && { x: own.x, y: own.y, z: own.z, heightM: own.top, ringM: SELF_RING_M },
    );
    this.declutter.update(
      camera,
      width,
      height,
      this.frameDtS,
      performance.now(),
      plates,
      this.labelPriorityOf,
      this.bubbleOf,
    );
    // Keep no references to removed figures until the next frame.
    plates.length = 0;
  }

  /** Label priority (own nameplate, then the target); bound once, called per label and frame. */
  private readonly labelPriorityOf = (id: number): number =>
    id === this.selfId
      ? LABEL_PRIORITY.self
      : id === this.targetId
        ? LABEL_PRIORITY.target
        : LABEL_PRIORITY.other;

  /** M6.1: text of the key when a quest object is at hand (bound once). */
  private readonly objectKey = (ref: QuestObjectRef): string | null => {
    const at = this.questSpot?.();
    if (at?.objectId !== ref.objectId || at.index !== ref.index) return null;
    return this.npcGate?.objectKey?.() ?? null;
  };

  /** Text of the key for a thing of a layer (bound once). */
  private readonly keyText = (): string | null => this.npcGate?.objectKey?.() ?? null;

  /** M7: drawn position of a visible mob or player (bound once). */
  private readonly fxPositionOf = (id: number) =>
    this.mobs.position(id) ?? this.players.position(id);

  private snapshotOf(id: number): PlayerSnapshot | MobSnapshot | null {
    return this.mobs.snapshot(id) ?? this.players.snapshot(id);
  }

  private readonly bubbleOf = (id: number): BubbleRef | null =>
    this.chatBubbles?.anchorOf(id) ?? null;

  /**
   * M6.3 (docs/milestones/M6.3.md §7): the own character appears at a stone with an arrival view (trip,
   * respawn, entry): the camera shows the place, not the wall behind it. Never against the player's hand.
   */
  private wakeCamera(): void {
    const steered =
      this.userRotating() ||
      this.yawInput() !== 0 ||
      this.pitchInput() !== 0 ||
      this.self.mode === 'steer';
    const view = steered
      ? null
      : arrivalViewAt(
          renderCatalog()?.visuals.world.arrivals,
          this.stones,
          this.selfPosition.x,
          this.selfPosition.z,
        );
    if (view) this.rig.setView(view.look_deg, view.tilt_deg, view.distance_m);
  }

  private frame(dtS: number): void {
    this.frameDtS = dtS;
    this.frameHook?.(dtS);
    this.rig.rotateByKeys(this.yawInput(), dtS);
    this.rig.tiltByKeys(this.pitchInput(), dtS);
    // M4.6: ease behind a figure steered forward (never while the player turns the camera).
    const followYaw = this.cameraFollow.update({
      dtS,
      enabled: this.cameraFollowEnabled && this.self.mode === 'steer',
      follow: this.cameraFollowIntent,
      userRotating: this.userRotating(),
      currentYaw: this.rig.currentYaw,
    });
    if (followYaw !== null) this.rig.followYaw(followYaw, dtS, YAW_FOLLOW_RATE);
    const selfPose = this.self.known ? this.gaze.apply(this.self.update(dtS), dtS) : null;
    const now = performance.now();
    const heightAt = (x: number, z: number) => this.world.heightAt(x, z);
    this.players.update(dtS, now, selfPose, heightAt);
    const hasSelf = this.players.selfPosition(this.selfPosition);
    // M4.15: before the camera moves there and before anything is drawn.
    if (hasSelf) {
      const entered = this.place.known === null;
      const moved = this.place.moveTo(this.selfPosition.x, this.selfPosition.z);
      if (entered || moved) this.wakeCamera();
      if (moved && this.selfId !== null) this.actions?.arrived(this.selfId, false);
      if (moved && this.readiness === null) this.relocatedHook?.();
    }
    this.mobs.update(dtS, now, heightAt, hasSelf ? this.selfPosition : null);
    this.expected.update();
    this.loot.update(dtS, heightAt, hasSelf ? this.selfPosition : null);
    this.waystoneLabels.update(heightAt, hasSelf ? this.selfPosition : null);
    this.npcs.update(
      dtS,
      now,
      heightAt,
      hasSelf ? this.selfPosition : this.home,
      hasSelf ? this.selfPosition : null,
      this.rig.currentYaw,
    );
    this.questObjects.update(
      dtS,
      now,
      heightAt,
      hasSelf ? this.selfPosition : null,
      this.objectKey,
    );
    this.layers.update({
      dtS,
      nowMs: now,
      heightAt,
      self: hasSelf ? this.selfPosition : null,
      focus: hasSelf ? this.selfPosition : this.home,
      keyText: this.keyText,
    });
    this.townsfolk.update(
      dtS,
      now,
      heightAt,
      hasSelf ? this.selfPosition : this.home,
      hasSelf ? this.selfPosition : null,
      this.view.camera.position,
    );
    this.updateHover();
    this.lodTimerS += dtS;
    if (this.lodTimerS >= LOD_INTERVAL_S) {
      this.lodTimerS = 0;
      this.assignLod();
    }
    this.floating.update(now);
    this.chatBubbles?.update(now, (id) => this.players.position(id));
    this.actions?.update(now, this.readiness !== null);
    const target = this.targetId;
    const mobAt = target === null ? null : this.mobs.position(target);
    const at = mobAt ?? (target === null ? null : this.players.position(target));
    this.ring.place(at, mobAt ? 'mob' : 'player', dtS, at ? heightAt(at.x, at.z) : 0);
    // Arrived, stopped or gave up (no answer): the target marker has done its job.
    if (this.marker.visible && this.self.mode === 'idle' && !this.clickPending) this.marker.hide();
    this.marker.update(dtS);

    const focus = this.players.selfPosition(this.selfPosition) ? this.selfPosition : this.home;
    this.rig.followTarget(focus, dtS, TARGET_FOLLOW_RATE);
    this.world.focus(this.rig.target.x, this.rig.target.z);
    // M4.3.1: sky, ground cover, tree LOD and roof fade follow the camera and the own figure.
    // M6.3: trees in front of the target and of attackers give way too, not only of the character.
    this.mobs.collectFoes(this.selfId, this.targetId, SEE_POINTS - 1, this.foes);
    const camera = this.rig.position(this.cameraPosition);
    this.world.updateView(camera, focus, this.foes, dtS, this.worldMs?.());
    this.trackReadiness(dtS, hasSelf, focus.x, focus.z);
  }
}
