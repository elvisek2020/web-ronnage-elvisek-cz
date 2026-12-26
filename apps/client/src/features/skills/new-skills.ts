/**
 * New skills of a level (M7) and those the server put on the bar by itself (R2.1): what the player is told, and the light on
 * their places for a while. A skill behind the first ones of its class comes to the bar a moment after it is learned, so it
 * waits for its place and is told once, with it.
 */
import { FIRST_SKILLS } from '@ronnage/shared';
import type { WorldContext } from '../../host/context';
import type { QuestGuide } from '../../host/tokens';
import { buttonOf, classSkillIds, type FormOf } from '../../skills/catalog';
import type { Arrival, SkillClientState } from '../../skills/skill-state';
import { placeText, type BarKeys } from '../../ui/hotbar-pages';
import { AREA_BANNER_FADE_MS } from '../../ui/nav/area-tracker';

/** The place of a new skill comes within this time (ms), or not at all. */
const PLACE_WAIT_MS = 1500;
/** The notice names a place: longer than a refusal (ms). */
const NOTICE_MS = 6000;
/** The name of the area comes this long (ms) after the world at most, and stands where the notice does. */
const AREA_COMES_MS = 500;
/** The light on the place (ms); a use ends it. */
const LIGHT_MS = 12_000;

export interface NewSkills {
  /** Every frame. */
  check(): void;
  learned(ids: readonly string[]): void;
  arrived(list: readonly Arrival[]): void;
  /** It was used: the player has found it. */
  used(skillId: string): void;
  /** Another room, or the end of the visit. */
  forget(): void;
}

export function createNewSkills(
  { hud, notice, ready, t }: Pick<WorldContext, 'hud' | 'notice' | 'ready' | 't'>,
  state: SkillClientState,
  quests: Pick<QuestGuide, 'afterMoment'>,
  keys: () => BarKeys,
  formOf: FormOf,
): NewSkills {
  /** Those the server puts on the bar once they are known; the ones before them lie there from the start. */
  const later: ReadonlySet<string> = new Set(
    classSkillIds(state.catalog, state.classId).slice(FIRST_SKILLS),
  );
  /** Learned, and nobody has said yet where they lie. */
  const waiting = new Set<string>();
  /** On the bar, by their place. */
  const placed = new Map<string, number>();
  /** What the next notice tells; several notices at once would leave only the last one to read. */
  let news: string[] = [];
  /** Its turn at the top of the screen has come. */
  let due = false;
  let shownUntil = Number.NEGATIVE_INFINITY;
  /** Since when nothing lies over the world, null = something does. */
  let openSince: number | null = null;
  /** The name of an area was there last. */
  let areaSeen = Number.NEGATIVE_INFINITY;
  let lit: readonly string[] = [];
  let giveUp: ReturnType<typeof setTimeout> | null = null;
  let dark: ReturnType<typeof setTimeout> | null = null;
  const stop = (timer: ReturnType<typeof setTimeout> | null) => {
    if (timer !== null) clearTimeout(timer);
  };
  const nameOf = (id: string) => {
    const entry = buttonOf(state.catalog, id, formOf);
    return entry ? t(entry.nameKey) : id;
  };
  const light = (ids: readonly string[]) => {
    stop(dark);
    dark = ids.length > 0 ? setTimeout(() => light([]), LIGHT_MS) : null;
    if (ids.length === 0 && lit.length === 0) return;
    lit = ids;
    hud.combat.setSkillContext({ fresh: lit });
  };

  /** Every frame: behind the loading screen, under the notice before it or the name of an area, nobody would read it. */
  const check = () => {
    const now = performance.now();
    openSince = ready() ? (openSince ?? now) : null;
    if (!due || openSince === null || now < shownUntil || now - openSince < AREA_COMES_MS) return;
    if (hud.element.querySelector('.nav-banner--visible') !== null) areaSeen = now;
    if (now - areaSeen <= AREA_BANNER_FADE_MS) return;
    shownUntil = now + NOTICE_MS;
    const homes = news.filter((id) => placed.has(id));
    const homeless = news.filter((id) => !placed.has(id));
    // The bar got full in between: that is the next notice.
    news = homes.length > 0 ? homeless : [];
    due = news.length > 0;
    if (homes.length > 0) {
      const list = homes.map((id) => {
        const where = placeText(t, placed.get(id) ?? 0, keys());
        return t('ui.skillbar.arrived_one', { name: nameOf(id), where });
      });
      const params = { count: list.length, list: list.join(', ') };
      hud.showNotice('ui.skillbar.arrived', params, NOTICE_MS);
      light(homes);
    } else if (homeless.length > 0) {
      const names = homeless.map(nameOf).join(', ');
      // With room on the bar the server could not store it: it tries again by itself.
      if (state.hotbar.includes(null)) notice('ui.skills.learned', { name: names });
      else hud.showNotice('ui.skillbar.no_room', { count: homeless.length, names }, NOTICE_MS);
    }
  };
  /** M6.1: a level from a finished quest: after the wreath, not under it. */
  const queue = (ids: readonly string[]) => {
    if (ids.length === 0) return;
    const first = news.length === 0;
    news.push(...ids);
    if (!first) return;
    quests.afterMoment(() => {
      due = news.length > 0;
      check();
    });
  };

  return {
    check,
    learned(ids) {
      for (const id of ids) {
        if (!later.has(id)) {
          const name = nameOf(id);
          quests.afterMoment(() => notice('ui.skills.learned', { name }));
        } else if (!placed.has(id)) waiting.add(id);
      }
      if (waiting.size === 0) return;
      stop(giveUp);
      giveUp = setTimeout(() => {
        for (const id of waiting) {
          // The player had put it there himself, before he knew it.
          const own = state.hotbar.findIndex((held) => held?.type === 'skill' && held.id === id);
          if (own >= 0) placed.set(id, own);
        }
        queue([...waiting]);
        waiting.clear();
      }, PLACE_WAIT_MS);
    },
    arrived(list) {
      const mine = list.filter(({ skillId }) => later.has(skillId));
      for (const { skillId, place } of mine) {
        waiting.delete(skillId);
        placed.set(skillId, place);
      }
      queue(mine.map(({ skillId }) => skillId));
    },
    used(skillId) {
      if (lit.includes(skillId)) light(lit.filter((id) => id !== skillId));
    },
    forget() {
      stop(giveUp);
      waiting.clear();
      news = [];
      due = false;
      light([]);
    },
  };
}
