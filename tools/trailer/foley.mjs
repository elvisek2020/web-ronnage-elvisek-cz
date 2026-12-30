// What one hears of a fight: the sounds the game itself plays (content/audio.yaml), at the moments `play.mjs` wrote down.
import { existsSync, readFileSync } from 'node:fs';

const content = () =>
  JSON.parse(
    readFileSync(new URL('../../content/dist/content.bundle.json', import.meta.url), 'utf8'),
  );
let rules;

/** Same sound again within this time (s) = one sound: a sweep hits four, one hears it once. */
const ONCE_S = 0.06;

/** Names of the sounds of one event, as in the game. */
export function namesOf({ type, event, own }, skills) {
  const of = skills[event.skillId] ?? {};
  switch (type) {
    case 'combat.attack_resolved':
      return [
        event.miss ? 'miss' : event.crit ? 'crit' : 'hit',
        ...(event.killed ? ['death'] : []),
      ];
    case 'skills.hit':
      return event.miss
        ? ['miss']
        : [of.hit ?? (event.crit ? 'crit' : 'hit'), ...(event.killed ? ['death'] : [])];
    case 'skills.cast_started':
      return event.entity === own || !of.lay ? [] : [of.lay];
    case 'skills.cast_ended':
      if (event.result === 'interrupted') return event.entity === own ? [] : ['cast_broken'];
      return of.land && event.entity !== own ? [of.land] : [];
    case 'skills.used':
      return of.gain ? [of.gain] : [];
    default:
      return [];
  }
}

/** The sounds of a clip of the film; none for a flight. */
export function soundsOf({ file, from, at, seconds }, gain) {
  const notes = file.replace(/\.mov$/u, '.json');
  if (!existsSync(notes)) return [];
  const { events = [] } = JSON.parse(readFileSync(notes, 'utf8'));
  rules ??= content().audio;
  const last = new Map();
  const sounds = [];
  for (const entry of events) {
    const inClip = entry.at - from;
    // A blow just before the cut would only leave its tail.
    if (inClip < -0.05 || inClip >= seconds) continue;
    for (const name of namesOf(entry, rules.skills ?? {})) {
      const rule = rules.sfx[name];
      if (!rule || inClip - (last.get(name) ?? -1) < ONCE_S) continue;
      last.set(name, inClip);
      sounds.push({
        ...{ file: rule.files[sounds.length % rule.files.length], at: at + Math.max(0, inClip) },
        ...{ gain: gain + 20 * Math.log10(rule.volume), rate: rule.rate ?? 1 },
      });
    }
  }
  return sounds;
}
