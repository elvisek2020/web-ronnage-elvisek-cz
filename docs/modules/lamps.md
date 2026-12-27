# Modul `lamps` (lampy, které smí rozsvítit každý)

Kód: `packages/sim/src/modules/lamps/`, `apps/server/src/features/lamps/`, `apps/client/src/features/lamps/`, obsah `zone.lamps` (`packages/content-schema/src/lamps.ts`). Zadání: [T2](../milestones/T2.md) §4.5.

> **Stav:** hotové: `quests` lampu rozsvítí (`quest_use`), `ai` se ptá, co tvor vynechá, obraz, popisek a klávesa jsou v klientovi ([client-shoals.md](client-shoals.md#lampy)).

## Účel

Práce pro toho, kdo je na souboj moc slabý. Skupina lamp hoří `burn_s` pro všechny, a dokud hoří celá, tvor z `quiets.mob` nezačne dovednost `quiets.skill`. Dnes jedna skupina: dvě lampy u Dvorku, Pan domácí při nich neotočí vlastní světlo. Nic se
neukládá, po restartu jsou zhasnuté. Modul se neptá, kdo smí, to patří `quests` (`quests/use.ts`): svítí každý od úrovně 1, bez úkolu a i s nepřečteným deníkem, jen ne bot, sedící, mrtvý a kdo je v boji (`in_combat`, jako u ohně události). Rána kanál přeruší.

## API

| Funkce                                    | Odpověď                                                                                                                      |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `isLamp(ctx, objectId)`                   | jestli id patří skupině lamp                                                                                                 |
| `lampToLight(ctx, entity, objectId)`      | `{ point, useMs }` nejbližší zhasnuté na dosah, jinak té, která dohoří první; `'too_far'`; null = v zóně taková skupina není |
| `lightLamp(ctx, zoneId, objectId, point)` | lampa hoří celý čas znovu                                                                                                    |
| `lampsIn(ctx, zoneId)`                    | všechny skupiny a co v nich hoří (zpráva `lamps`)                                                                            |
| `isQuieted(ctx, entity, skillId)`         | tvor teď dovednost vynechá                                                                                                   |

Událost `lamps.changed { zoneId, id }` při rozsvícení i zhasnutí. Systém `lamps.burn` (`pre_update` 9, před `ai.think`).

## Zpráva

S→C `lamps { groups: [{ id, lit: [{ point, leftMs }] }] }` celé zóně při změně a po každém `self`; v zóně bez lamp nepřijde. Od klienta nic nového: `quest_use { objectId: <skupina> }`.

## Kontroly obsahu

`content:check` (`tools/content-build/src/shoals.ts`): id nesmí mít úkol, nález ani řetěz, body jsou dosažitelné pěšky, tvor existuje a dovednost má. Meze `LAMP_LIMITS` se rovnají `LAMP_WIRE_LIMITS`.

## Kdo se ptá

- **`quests.use`**: `isLamp` → `lampToUse` (bot dostane `not_needed`) → kanál `use_s` → `lightLamp`. Pracují-li na téže lampě dva, rozsvítí ji oba, druhý jí jen prodlouží čas.
- **`ai`**: `isQuieted` před každou dovedností moba. Tichá dovednost propadne na další v pořadí, hod na použití dovednosti proběhne vždy, takže se náhoda neposune. Tvora soukromého souboje vede `encounters`, ten se neptá.

## Testy

`lamps.test.ts` (nejbližší zhasnutá, ticho jen při celé skupině, konec hoření), `quests/tide-use.test.ts` (kdo smí), `ai/casting.test.ts` (tvor dovednost vynechá), scéna `tide-visitor` záznamu serveru, `shoals.test.ts`.
