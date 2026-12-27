/**
 * M6.1 (docs/milestones/M6.1.md §9.1, docs/modules/client-quests.md): the own quest log joined with the
 * catalog, the bag, the level and the class. Everything about availability, marks and progress comes
 * from the pure functions of `@ronnage/shared` `quests.ts`, the same ones the server uses. No DOM, no
 * timers. Views are computed on demand and kept until the next change, never per frame.
 *
 * The log can close in the middle of play (quick return, a hand-in whose answer got lost): `quest_log`
 * with `available: false` carries empty lists that mean nothing. Then `who()` is null and every view
 * is empty, but the tracked quests stay, and `known` still tells what the windows drew last.
 */
import { isContractId, type QuestCatalog } from '@ronnage/content-schema';
import type {
  QuestCompletedMessage,
  QuestEntry,
  QuestLogMessage,
  QuestUpdateMessage,
  RareSightingMessage,
} from '@ronnage/protocol';
import {
  acceptedTodayOf,
  isReady,
  nextMainQuest,
  npcMark,
  objectiveState,
  questAvailability,
  questTaskOf,
  runningMark,
  type QuestNpcMark,
  type QuestProgress,
  type QuestTask,
  type QuestWho,
} from '@ronnage/shared';
import type { InventoryModel } from '../inventory/inventory-model';
import type { GroundPoint } from '../npc/contracts';
import type {
  OpenQuestObject,
  QuestHuntView,
  QuestLead,
  QuestStore,
  QuestTarget,
} from './contracts';
import {
  targetOfGiver,
  targetOfTask,
  tidalGoals,
  withEvents,
  withTide,
  withWalkers,
  type EventPlaceOf,
  type UnderWater,
} from './quest-target';
import type { QuestWords } from './quest-text';
import { trackedOrder, type QuestTracking } from './quest-tracking';

export interface QuestLogStoreOptions {
  words: QuestWords;
  classId: string;
  bag: Pick<InventoryModel, 'entries' | 'loaded' | 'subscribe'>;
  tracking: QuestTracking;
  level: number;
  now?: () => number;
  /** M4.18: drawn place of an entity in sight; a sighting is up to 5 s old. */
  creatureAt?: (entity: number) => GroundPoint | null;
}

interface Log {
  day: string;
  resetAtMs: number;
  active: Map<string, QuestProgress>;
  /** In the order of completion. */
  done: Set<string>;
  doneToday: Set<string>;
}

/** One goal of a quest as tracker, window and dialogue show it. */
export interface GoalView {
  id: string;
  text: string;
  have: number;
  need: number;
  done: boolean;
  /** Belongs to a stage that has not come yet. */
  later: boolean;
  /** M4.18: the goal waits for a rare creature: how far that is, or that it is here. */
  hunt?: {
    readonly kills: number;
    readonly after: number;
    readonly here: boolean;
    /** It was called and comes within seconds. */
    readonly coming?: true;
  };
  /** P3: every place that is left lies dry now: they open with the flood. */
  opensWithFlood?: true;
}

/** Id of the hand-in among the `steps` (objective ids are single letters). */
export const HAND_IN = 'hand_in';

interface Views {
  who: QuestWho | null;
  ready: ReadonlySet<string>;
  objects: readonly OpenQuestObject[] | null;
  mobs: ReadonlySet<string> | null;
  tracked: readonly string[] | null;
  leads: readonly QuestLead[] | null;
  marks: Map<string, QuestNpcMark | null>;
}

const progressOf = ({ stage, counts, points = {}, hunt, period }: QuestEntry): QuestProgress => ({
  stage,
  counts,
  points,
  ...(hunt ? { hunt } : {}),
  period,
});

const sameCounts = (a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): boolean =>
  a.size === b.size && [...a].every(([id, qty]) => b.get(id) === qty);

export class QuestLogStore implements QuestStore {
  readonly words: QuestWords;
  readonly tracking: QuestTracking;
  readonly classId: string;
  /** A running quest can be handed in from now on (not told when the log opens). */
  onReady: (questId: string) => void = () => {};
  private catalogValue: QuestCatalog | null = null;
  private log: Log | null = null;
  private open = false;
  private level: number;
  private bag: ReadonlyMap<string, number> = new Map();
  private bagLoaded = false;
  private views: Views | null = null;
  /** Ready quests of the last notification, null = nothing to compare with. */
  private readyBefore: ReadonlySet<string> | null = null;
  /** M4.18: rare creatures of the own hunts that live now, by template id. */
  private readonly sightings = new Map<string, RareSightingMessage & { at: GroundPoint }>();
  /** M4.18: living rare creatures already announced, by entity: a new log and every move tell them again. */
  private readonly announced = new Set<number>();
  /** M4.18: rare creatures that are on their way (`QuestEntry.coming`), until they come or the next update. */
  private readonly called = new Set<string>();
  /** R2.3: where the step of an event runs now. */
  private eventAt: EventPlaceOf = () => null;
  /** P3: what the sea covers now; without a sea everything `under_water` is shut, as for the server. */
  private isUnder: UnderWater = () => false;
  /** Objects of the catalog the sea opens, and which of their points were open when somebody looked last. */
  private tidal: ReadonlySet<string> = new Set();
  private openByTide = '';
  private readonly listeners = new Set<() => void>();
  private readonly now: () => number;
  private readonly stopBag: () => void;

  constructor(private readonly options: QuestLogStoreOptions) {
    this.words = options.words;
    this.tracking = options.tracking;
    this.classId = options.classId;
    this.level = options.level;
    this.now = options.now ?? (() => performance.now());
    this.stopBag = options.bag.subscribe(() => this.bagChanged());
    this.readBag();
  }

  // --- input ----------------------------------------------------------------------------------------

  /** The catalog chunk has loaded (messages that came before are kept). */
  setCatalog(catalog: QuestCatalog | null): void {
    this.catalogValue =
      catalog &&
      withTide(
        withEvents(withWalkers(catalog, this.words), (eventId) => this.eventAt(eventId)),
        (at) => this.isUnder(at),
      );
    this.tidal = new Set(catalog && tidalGoals(catalog).map(({ object }) => object.id));
    this.readyBefore = null;
    this.changed();
  }

  applyLog(message: QuestLogMessage): void {
    if (!message.available) {
      this.close();
      return;
    }
    this.log = {
      day: message.day,
      resetAtMs: this.now() + message.resetInS * 1000,
      active: new Map(message.active.map((entry) => [entry.questId, progressOf(entry)])),
      done: new Set(message.done),
      doneToday: new Set(message.doneToday),
    };
    this.open = true;
    this.readyBefore = null;
    // Told again after every log.
    this.sightings.clear();
    this.called.clear();
    for (const entry of message.active) this.noteCalled(entry.questId, entry);
    this.tracking.sync([...this.log.active.keys()]);
    this.changed();
  }

  /** The log is not known for the moment (a new room, the server closed it). */
  close(): void {
    if (!this.open) return;
    this.open = false;
    this.readyBefore = null;
    this.changed();
  }

  applyUpdate({ change, questId, entry }: QuestUpdateMessage): void {
    if (!this.log || !this.open) return;
    this.noteCalled(questId, entry);
    if (entry) this.log.active.set(questId, progressOf(entry));
    else this.log.active.delete(questId);
    if (change === 'accepted') {
      this.tracking.add(questId);
      // Something new: the usual order leads again, the story before the side quests.
      if (this.isStory(questId)) this.tracking.pick(null);
    }
    if (!entry) this.tracking.remove(questId);
    this.changed();
  }

  /** M4.18: the rare creature of a hunt came, moved on or is gone. True = announce it (once per creature). */
  applySighting({ mobId, entity, at }: RareSightingMessage): boolean {
    const known = this.sightings.get(mobId);
    const isNews = at !== null && !this.announced.has(entity);
    if (at === null) this.announced.delete(entity);
    else this.announced.add(entity);
    if (at) {
      this.sightings.set(mobId, { mobId, entity, at });
      this.called.delete(mobId);
      if (known?.entity === entity) return isNews; // Only its place: views ask for it every time.
    } else if (known?.entity !== entity) return false;
    else this.sightings.delete(mobId);
    this.changed();
    return isNews;
  }

  /** R2.3: another step of an event runs now, or none: goals that ask for it point there (`features/event-chains`). */
  setEventPlace(placeOf: EventPlaceOf): void {
    this.eventAt = placeOf;
    const asks = [...(this.log?.active.keys() ?? [])].some((questId) =>
      this.task(questId)
        ?.stages.flat()
        .some(({ kind }) => kind === 'event'),
    );
    if (asks) this.changed();
  }

  /** P3: who knows the sea (`features/tide`). */
  setSea(isUnder: UnderWater): void {
    this.isUnder = isUnder;
    this.lookAtSea();
  }

  /** P3: the sea goes on by itself and tells nobody: asked a few times a second, everybody hears of it when a wanted place opened or shut. */
  lookAtSea(): void {
    if (this.tidal.size === 0) return;
    const { objects = [] } = this.catalogValue ?? {};
    const wanted = new Set(
      [...(this.who()?.active.keys() ?? [])].flatMap((questId) =>
        this.openObjectives(questId).flatMap((one) =>
          one.kind === 'use' && this.tidal.has(one.object) ? [one.object] : [],
        ),
      ),
    );
    const now = objects
      .filter(({ id }) => wanted.has(id))
      .map(({ id, points }) => `${id}:${points.map((at) => (this.isUnder(at) ? 1 : 0)).join('')}`)
      .join();
    if (now === this.openByTide) return;
    this.openByTide = now;
    this.changed();
  }

  /** Also for a quest the open log already lists as done (XP paid after a return). */
  applyCompleted({ questId, period }: QuestCompletedMessage): void {
    this.tracking.remove(questId);
    if (this.log && this.open) {
      this.log.active.delete(questId);
      if (!isContractId(questId)) this.log.done.add(questId);
      else if (period === this.log.day) this.log.doneToday.add(questId);
    }
    this.changed();
  }

  setLevel(level: number): void {
    if (level === this.level) return;
    this.level = level;
    this.changed();
  }

  destroy(): void {
    this.stopBag();
    this.listeners.clear();
  }

  // --- tracking -------------------------------------------------------------------------------------

  /** False = `MAX_TRACKED` are tracked already. */
  setTracked(questId: string, on: boolean): boolean {
    const done = on ? this.tracking.add(questId) : (this.tracking.remove(questId), true);
    if (done) this.changed();
    return done;
  }

  /** The maps point at this tracked quest. */
  trackFirst(questId: string): void {
    this.tracking.pick(questId);
    this.changed();
  }

  setFolded(folded: boolean): void {
    this.tracking.setFolded(folded);
    this.changed();
  }

  // --- views ----------------------------------------------------------------------------------------

  get catalog(): QuestCatalog | null {
    return this.catalogValue;
  }

  /** The log is open and the catalog is there. */
  get available(): boolean {
    return this.who() !== null;
  }

  /** When today's contracts change (`now()` clock), null = not known. */
  get resetAtMs(): number | null {
    return this.log?.resetAtMs ?? null;
  }

  who(): QuestWho | null {
    return this.view().who;
  }

  readonly bagCount = (itemId: string): number => this.bag.get(itemId) ?? 0;

  /** R2.4: what the character wears now; the words about a set of clothes count with it. */
  wornItems(): string[] {
    return [...this.options.bag.entries()].flatMap(({ slot, itemId }) =>
      slot.startsWith('equip:') ? [itemId] : [],
    );
  }

  isDone(questId: string): boolean {
    return this.who()?.done.has(questId) === true;
  }

  isReady(questId: string): boolean {
    return this.view().ready.has(questId);
  }

  get readyCount(): number {
    return this.view().ready.size;
  }

  task(questId: string): QuestTask | null {
    return this.catalogValue && questTaskOf(this.catalogValue, questId);
  }

  progress(questId: string): QuestProgress | null {
    return this.who()?.active.get(questId) ?? null;
  }

  /** Goals of a quest: all stages with the later ones marked, or the current stage alone. */
  goals(questId: string, all = true): GoalView[] {
    const task = this.task(questId);
    if (!task) return [];
    const progress = this.progress(questId);
    const stage = progress?.stage ?? 0;
    return task.stages.flatMap((objectives, index) =>
      !all && index !== stage
        ? []
        : objectives.map((objective) => ({
            id: objective.id,
            text: this.words.objective(questId, objective),
            ...objectiveState(objective, progress ?? { counts: {} }, this.bagCount),
            // Nothing of a quest that does not run is done, whatever the bag holds.
            ...(progress ? {} : { have: 0, done: false }),
            ...(index < stage ? { done: true } : {}),
            later: index > stage,
            ...(index === stage ? this.huntOf(questId, objective.id) : {}),
            ...(index === stage && this.waitsForFlood(questId, objective.id)
              ? { opensWithFlood: true as const }
              : {}),
          })),
    );
  }

  /**
   * What is left to do from the first goal to the reward: the goals, and the hand-in as the last step
   * when somebody else than the giver takes the quest.
   */
  steps(questId: string): GoalView[] {
    const task = this.task(questId);
    const goals = this.goals(questId);
    if (!task || task.turnIn === task.giver) return goals;
    const text = this.words.goTo(task);
    return [...goals, { id: HAND_IN, text, have: 0, need: 1, done: false, later: true }];
  }

  markOf(npcId: string): QuestNpcMark | null {
    const { who, marks } = this.view();
    if (!who || !this.catalogValue) return null;
    const known = marks.get(npcId);
    if (known !== undefined) return known;
    const mark = npcMark(npcId, this.catalogValue, who, this.bagCount);
    marks.set(npcId, mark);
    return mark;
  }

  /** In the order on screen (`trackedOrder`). */
  tracked(): readonly string[] {
    const view = this.view();
    return (view.tracked ??= trackedOrder(
      this.tracking.tracked,
      this.tracking.picked,
      (id) => view.ready.has(id),
      (id) => this.isStory(id),
    ));
  }

  leads(): readonly QuestLead[] {
    const view = this.view();
    return (view.leads ??= this.computeLeads());
  }

  targetOf(questId: string, from: GroundPoint): QuestTarget | null {
    const task = this.task(questId);
    const progress = this.progress(questId);
    if (!task || !progress || !this.catalogValue) return null;
    return targetOfTask(
      task,
      progress,
      this.bagCount,
      from,
      this.catalogValue,
      this.words,
      (objectiveId) => {
        const hunt = this.catalogValue?.hunts?.[questId]?.[objectiveId];
        const at = hunt && this.placeOf(hunt.mobId);
        return at ? { ...at, name: this.words.mob(hunt.mobId) } : null;
      },
    );
  }

  hunts(): readonly QuestHuntView[] {
    const { hunts = {} } = this.catalogValue ?? {};
    return [...(this.who()?.active ?? [])].flatMap(([questId, progress]) =>
      this.openObjectives(questId).flatMap(({ id }): QuestHuntView[] => {
        const hunt = hunts[questId]?.[id];
        if (!hunt) return [];
        const { mobId, after } = hunt;
        const kills = Math.min(progress.hunt?.[id] ?? 0, after);
        const name = this.words.mob(mobId);
        return [{ questId, objectiveId: id, mobId, name, kills, after, at: this.placeOf(mobId) }];
      }),
    );
  }

  openObjects(): readonly OpenQuestObject[] {
    const view = this.view();
    return (view.objects ??= this.computeObjects());
  }

  wantedMobs(): ReadonlySet<string> {
    const view = this.view();
    return (view.mobs ??= new Set(
      this.tracked().flatMap((questId) =>
        this.openObjectives(questId).flatMap((objective) =>
          objective.kind === 'kill' ? objective.mobs : [],
        ),
      ),
    ));
  }

  /** First running quest that still collects this item, null = none. */
  questNeeding(itemId: string): string | null {
    for (const questId of this.who()?.active.keys() ?? []) {
      const task = this.task(questId);
      const stages = task?.stages.slice(this.progress(questId)?.stage ?? 0) ?? [];
      const needs = stages
        .flat()
        .some((objective) => objective.kind === 'deliver' && objective.item === itemId);
      if (needs) return questId;
    }
    return null;
  }

  /** M4.18: pieces of this item all running quests together still take (the sale list keeps them back). */
  piecesNeeded(itemId: string): number {
    let pieces = 0;
    for (const questId of this.who()?.active.keys() ?? []) {
      const stages = this.task(questId)?.stages.slice(this.progress(questId)?.stage ?? 0) ?? [];
      for (const objective of stages.flat()) {
        if (objective.kind === 'deliver' && objective.item === itemId) pieces += objective.count;
      }
    }
    return pieces;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // --- inside ---------------------------------------------------------------------------------------

  /** Of an open goal that waits for a rare creature. */
  private huntOf(questId: string, objectiveId: string): Pick<GoalView, 'hunt'> {
    const hunt = this.hunts().find(
      (one) => one.questId === questId && one.objectiveId === objectiveId,
    );
    if (!hunt) return {};
    const { kills, after, at, mobId } = hunt;
    const coming = at === null && this.called.has(mobId);
    return { hunt: { kills, after, here: at !== null, ...(coming && { coming }) } };
  }

  /** P3: an open goal whose places are all shut. */
  private waitsForFlood(questId: string, objectiveId: string): boolean {
    const goal = this.openObjects().find(
      (one) => one.questId === questId && one.objectiveId === objectiveId,
    );
    return goal !== undefined && this.tidal.has(goal.objectId) && goal.points.length === 0;
  }

  private noteCalled(questId: string, entry: QuestUpdateMessage['entry']): void {
    for (const { mobId } of Object.values(this.catalogValue?.hunts?.[questId] ?? {})) {
      if (entry?.coming) this.called.add(mobId);
      else this.called.delete(mobId);
    }
  }

  /** M4.18: a rare creature that lives now: drawn where it is in sight, else where it was seen last. */
  private placeOf(mobId: string): GroundPoint | null {
    const seen = this.sightings.get(mobId);
    if (!seen) return null;
    const { x, z } = this.options.creatureAt?.(seen.entity) ?? seen.at;
    return { x, z };
  }

  private isStory(questId: string): boolean {
    return this.task(questId)?.kind === 'main';
  }

  private openObjectives(questId: string) {
    const progress = this.progress(questId);
    return (this.task(questId)?.stages[progress?.stage ?? 0] ?? []).filter(
      (objective) => progress !== null && !objectiveState(objective, progress, this.bagCount).done,
    );
  }

  private computeLeads(): QuestLead[] {
    const running = (questId: string): QuestLead[] => {
      const task = this.task(questId);
      if (!task || !this.progress(questId)) return [];
      const kind = runningMark(task.kind, this.isReady(questId));
      return [{ questId, kind, target: (from) => this.targetOf(questId, from) }];
    };
    const tracked = this.tracked().flatMap(running);
    const who = this.who();
    if (tracked.length > 0 || !who || !this.catalogValue) return tracked;
    const next = nextMainQuest(this.catalogValue, who);
    const task = next && this.task(next.id);
    if (!next || !task) return [];
    switch (questAvailability(next, who, this.catalogValue.rules)) {
      case 'active':
        return running(next.id);
      case 'available':
        // Asked every time: the giver may be on the road (M6.5).
        return [
          { questId: next.id, kind: 'main', target: (at) => targetOfGiver(task, at, this.words) },
        ];
      default:
        return [];
    }
  }

  private computeObjects(): OpenQuestObject[] {
    return [...(this.who()?.active.keys() ?? [])].flatMap((questId) =>
      this.openObjectives(questId).flatMap((objective): OpenQuestObject[] => {
        if (objective.kind !== 'use') return [];
        const object = this.catalogValue?.objects.find(({ id }) => id === objective.object);
        if (!object) return [];
        const used = this.progress(questId)?.points[objective.id] ?? [];
        return [
          {
            questId,
            objectiveId: objective.id,
            objectId: object.id,
            model: object.model,
            label: this.words.objective(questId, objective),
            points: object.points.flatMap(({ x, z }, index) =>
              used.includes(index) || (object.under_water && !this.isUnder({ x, z }))
                ? []
                : [{ x, z, index }],
            ),
          },
        ];
      }),
    );
  }

  private view(): Views {
    if (this.views) return this.views;
    const { log, catalogValue } = this;
    let who: QuestWho | null = null;
    const ready = new Set<string>();
    if (log && this.open && catalogValue) {
      const { day, active, done, doneToday } = log;
      who = {
        level: this.level,
        classId: this.classId,
        done: new Set(done),
        active: new Map(active),
        day,
        doneToday: new Set(doneToday),
        acceptedToday: acceptedTodayOf(log),
      };
      for (const [id, progress] of active) {
        const task = questTaskOf(catalogValue, id);
        if (task && isReady(task, progress, this.bagCount)) ready.add(id);
      }
    }
    this.views = {
      who,
      ready,
      objects: null,
      mobs: null,
      tracked: null,
      leads: null,
      marks: new Map(),
    };
    return this.views;
  }

  private readBag(): boolean {
    const counts = new Map<string, number>();
    for (const { slot, itemId, qty } of this.options.bag.entries()) {
      if (slot.startsWith('bag:')) counts.set(itemId, (counts.get(itemId) ?? 0) + qty);
    }
    const { loaded } = this.options.bag;
    const same = loaded === this.bagLoaded && sameCounts(counts, this.bag);
    if (loaded !== this.bagLoaded) this.readyBefore = null;
    this.bagLoaded = loaded;
    if (!same) this.bag = counts;
    return !same;
  }

  private bagChanged(): void {
    if (this.readBag()) this.changed();
  }

  private changed(): void {
    this.views = null;
    const { ready, who } = this.view();
    const before = this.readyBefore;
    // Without the bag nobody knows whether the goods are there: compare from the next change on.
    this.readyBefore = who && this.bagLoaded ? ready : null;
    const fresh = before ? [...ready].filter((id) => !before.has(id)) : [];
    // What can be handed in comes first: the maps point at it, too.
    if (this.tracking.picked !== null && fresh.some((id) => this.tracking.has(id))) {
      this.tracking.pick(null);
      this.views = null;
    }
    for (const listener of this.listeners) listener();
    for (const id of fresh) this.onReady(id);
  }
}
