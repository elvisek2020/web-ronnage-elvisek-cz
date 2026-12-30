// Prints how many seconds the clock of the world has to be ahead, so that a place has this hour and this weather for the
// next few minutes, and the sea where it should be. Started by `play.mjs` through tsx:
//   node tools/trailer/sky.mjs <tree> <hour 0-1> <weather> <biome> [ebb|rising|flood|falling]
import { readFileSync } from 'node:fs';

const [tree, hour, weather, biome, sea] = process.argv.slice(2);
const { timeOfDayAt, weatherAt } = await import(
  `${tree}/apps/client/src/render/atmosphere/world-time.ts`
);
const { BIOMES } = await import(`${tree}/packages/content-schema/src/world.ts`);
const { tideAt } = await import(`${tree}/packages/shared/src/tide.ts`);
const { visuals, zones } = JSON.parse(
  readFileSync(`${tree}/content/dist/content.bundle.json`, 'utf8'),
);
const { day_length_s, time_offset_s, moods, weather: rules } = visuals.atmosphere;
/** The weather holds from before the scene until after it (s). */
const HOLDS = [-120, 0, 120, 240, 360];
const start = Date.now() / 1000;
const clock = zones['zone.greenhollow'].tide;
/** The phase lasts from now until after the scene. */
const hasSea = (second) =>
  !sea || [0, 60, 150].every((more) => tideAt(clock, (second + more) * 1000).phase === sea);
const isRight = (second) =>
  hasSea(second) &&
  HOLDS.every(
    (more) =>
      weatherAt((second + more) * 1000, rules, BIOMES.indexOf(biome), moods[biome].weather) ===
      weather,
  );
const now = timeOfDayAt(start * 1000, day_length_s, time_offset_s);
let ahead = ((((Number(hour) - now) % 1) + 1) % 1) * day_length_s;
for (let day = 0; !isRight(start + ahead); day++, ahead += day_length_s)
  if (day > 5000) throw new Error(`there is never ${weather} at ${hour} in ${biome}`);
process.stdout.write(String(Math.round(ahead)));
