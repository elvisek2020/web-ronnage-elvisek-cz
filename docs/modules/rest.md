# Modul `rest`

Kód: `packages/sim/src/modules/rest/`. Rozhodnutí: [ADR 0025](../adr/0025-mouse-controls-resting.md)
(od M4.9 s dodatkem „nejdřív vstát“), specifikace: [M4.8 §5](../milestones/M4.8.md),
[M4.9 §4](../milestones/M4.9.md).

## Účel

Sezení a odpočinek hráčské postavy. Sedící postava regeneruje HP i MP
`balance.regen.sit_factor`krát rychleji (3×) přes obecný násobič modulu `vitals`
(`setRegenFactor`). Sednout si nejde mrtvý ani v boji. Od M4.9 platí **nejdřív vstát**: sedící
postava je držená na místě (`MoveHold` modulu `movement`, držitel `rest`), takže každý vlastní
pohybový záměr server odmítne (`held`) a postavu nezvedne; vstane jen vlastním `rest.sit {sit:
false}`. Útok na cíl na dosah, použití dovednosti, rána nebo poškození a smrt postavu dál zvednou
ve stejném ticku. Neřeší animaci (klient kreslí procedurální pózu
podle `PlayerState.sitting`), sezení mobů, židle a lavice ani ukládání (po přihlášení postava vždy
stojí).

## Závislosti

- `dependsOn`: `['movement', 'presence', 'vitals', 'combat', 'effects', 'skills']` (M7 přidal
  `effects` a `skills`) – `stopMoving`, `stopSteering`, `setMoveHold` (M4.9)
  a události `movement.started`, `movement.steer_intent` (movement); komponenta `Player`
  (presence); `Health`, `Dead`, `isInCombat`, `setRegenFactor` a události `vitals.damaged`,
  `vitals.died` (vitals); `stopAutoAttack` a události `combat.auto_attack_started`,
  `combat.attack_resolved` (combat); M7: `cancelCast` a události `skills.cast_started`,
  `skills.used`, `skills.hit` (skills), událost `effects.applied` (effects). Vše jen přes
  `index.ts` a `EventBus`. Pořadí rozlišení v registru (M7):
  `… combat, effects, spawn, progression, skills, ai, locomotion, rest`.
- Obsah (`contentSchemas`): `balance.regen` (`sit_factor` 1–10, `out_of_combat_s` přes
  `isInCombat`).

## Veřejné rozhraní (`index.ts`)

| Export                                                    | Popis                                                                                                                |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `restModule`                                              | Definice modulu pro `modules/registry.ts`.                                                                           |
| `Sitting`                                                 | Komponenta `rest.sitting` (mimo modul jen ke čtení).                                                                 |
| `isSitting(world, entity)`                                | `true`, když entita existuje a má `Sitting`.                                                                         |
| `restStateOf(world, entity)`                              | `{ sitting, sinceMs }` hráčské postavy, `null` pro neznámé entity a ne-hráče (moby). Server z něj staví `sit_state`. |
| `REST_COMMANDS`, `REST_ERRORS`                            | Typ příkazu `rest.sit` a kódy `reason`.                                                                              |
| `REST_HOLD`                                               | M4.9: id držitele `'rest'` v množině `MoveHold` modulu `movement` (čte ho invariant `sit_consistent`).               |
| `SitPayload`, `RestState`, `RestError`, `SitChangeReason` | Typy.                                                                                                                |

Interní pomocníci (`standing.ts`, neexportují se): `sitDown(ctx, entity)` a
`standUp(ctx, entity, reason): boolean`.

## Komponenty

| Komponenta (`defineComponent`) | Pole              | Popis                                                                                                                   |
| ------------------------------ | ----------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `rest.sitting`                 | `sinceMs: number` | Přítomná, dokud postava sedí; `sinceMs` = `clock.nowMs` usednutí. Nikdy se neukládá (nová entita po spawnu vždy stojí). |

Násobič regenerace drží `vitals` (`vitals.regen_factor`, zapisuje ho jen `setRegenFactor`); `rest`
ho nastaví na `sit_factor` při usednutí a na 1 (komponenta zmizí) při každém vstání.

M4.9: `sitDown` navíc přidá držitele `REST_HOLD` do komponenty `movement.hold` (`setMoveHold(…,
'rest', true)`) a každé `standUp` ho odebere. Sedící postava tedy vždy má `MoveHold` s `rest`
a stojící nikdy (invariant `sit_consistent`). Jde o množinu, takže kořen (`Immobile` od `effects`)
ani smrt (`Immobile` od `vitals`) se se sezením navzájem neruší.

## Příkazy

| Typ příkazu | Payload            | Zdroj (C→S)             | Chyby (`reason`), v pořadí kontrol                                       |
| ----------- | ------------------ | ----------------------- | ------------------------------------------------------------------------ |
| `rest.sit`  | `{ sit: boolean }` | `sit {sit}` (2/s, M4.8) | `invalid_actor` → `invalid_payload` → (`sit: true`) `dead` → `in_combat` |

1. `actor` je `null`, entita neexistuje, nemá `Player` (presence) nebo `Health` (vitals) →
   `invalid_actor` (moby si sednout nemohou).
2. Payload není přesně `{ sit: boolean }` (`z.strictObject`, žádná další pole) → `invalid_payload`.
3. `sit: false`: sedí-li postava, vstane s důvodem `command`; `ok` v obou případech (vstání se
   platnému hráči nikdy neodmítá, ani mrtvému).
4. `sit: true` a postava má `Dead` → `dead`.
5. `sit: true` a `isInCombat` (úder daný či schytaný, i minutí, před méně než
   `balance.regen.out_of_combat_s`, 8 s; po zabití posledního soupeře 1,5 s, `vitals.md` „Konec boje“) → `in_combat`. Díky tomu ×3 opravdu platí od okamžiku
   usednutí (v boji se neregeneruje vůbec).
6. `sit: true` a postava už sedí → `ok` bez události (`sinceMs` se nemění).
7. Jinak v tomto pořadí: (M7) běžící sesílání se přeruší (`cancelCast(…, 'moved')`),
   `stopAutoAttack(…, 'command')`, `stopMoving(…, 'halted')`,
   `stopSteering(…, 'superseded')`, pak `Sitting { sinceMs: now }`,
   `setRegenFactor(…, sit_factor)`, (M4.9) `setMoveHold(…, 'rest', true)` a
   `rest.sit_changed { sitting: true, reason: 'command' }`.
   `Sitting` přibude až po zastaveních, takže jejich události postavu nezvednou.

Záměr běhu (`locomotion`) ani vybraný cíl (`combat.target`) se nemění.

## Pravidla vstání (`subscribe`)

Všechny obsluhy jsou synchronní, takže postava vstane ve stejném ticku, ještě před systémy toho
ticku (posun po cestě, krok řízení, údery, regenerace).

| Událost                      | Podmínka                                             | Důvod      |
| ---------------------------- | ---------------------------------------------------- | ---------- |
| `combat.auto_attack_started` | `entity` sedí (útok na cíl na dosah, M4.9)           | `action`   |
| `movement.started`           | `entity` sedí (jen pojistka od M4.9)                 | `action`   |
| `movement.steer_intent`      | `entity` sedí (jen pojistka od M4.9)                 | `action`   |
| `combat.attack_resolved`     | `dst` sedí (zásah i minutí)                          | `attacked` |
| `vitals.damaged`             | `entity` sedí                                        | `attacked` |
| `vitals.died`                | `entity` sedí (pojistka)                             | `died`     |
| `skills.cast_started` (M7)   | `entity` sedí                                        | `action`   |
| `skills.used` (M7)           | `entity` sedí                                        | `action`   |
| `skills.hit` (M7)            | `dst` sedí (zásah i minutí)                          | `attacked` |
| `effects.applied` (M7)       | `entity` sedí, druh `debuff`/`dot`, zdroj ≠ `entity` | `attacked` |

Vstání (`standUp`): odebere `Sitting`, `setRegenFactor(…, 1)`, (M4.9) odebere držitele `rest`
z `MoveHold` a emituje právě jednu `rest.sit_changed { sitting: false, reason }`. Stojící entita =
no-op, takže více událostí v jednom ticku (např. rána: `attack_resolved` i `damaged`) dá jen jednu
změnu s důvodem první z nich. Smrtelná rána tedy
hlásí `attacked` (ze zásahu nebo poškození) a `vitals.died` už nic nedělá; `died` přijde jen
u smrti bez předchozího poškození.

**Nejdřív vstát (M4.9, dodatek ADR 0025):** v M4.8 serverový krok „nejdřív vstaň“ nebyl a vlastní
pohyb postavu zvedl. Od M4.9 je sedící postava držená na místě a vlastní pohybový záměr ji
nezvedne, protože ho `movement` odmítne dřív, než vznikne událost:

| Záměr sedící postavy                                        | Výsledek v simu                                                                 | Postava          |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------- | ---------------- |
| `movement.move_to`                                          | `held` (`planMove` krok 2c), žádná cesta ani kredit hledání                     | sedí dál         |
| `movement.steer` s novým `seq` a úhlem                      | `held` (krok 5b), záměr uložen jako ukončený (`immobile`), žádné `steer_intent` | sedí dál         |
| heartbeat odmítnutého záměru (stejné `seq`), záměr bez úhlu | `ok`, nic se nestane (ukončený záměr heartbeat neoživí)                         | sedí dál         |
| `combat.attack` na cíl mimo dosah                           | `held` (`startAutoAttack`), žádný `AutoAttack` ani změna `Target`               | sedí dál         |
| `combat.attack` na cíl na dosah                             | `ok`, `combat.auto_attack_started`, úder ve stejném ticku                       | vstane `action`  |
| `loot.pickup` / `pickup_nearest` mimo `pickup_range_m`      | `held` (`planMove` odmítne přibližovací cestu), žádný `LootApproach`            | sedí dál         |
| `loot.pickup` / `pickup_nearest` na dosah                   | `ok`, drop se zabere                                                            | sedí dál         |
| `skills.use` na nepřítele mimo dosah (M4.16)                | `held`, žádné dojití (`skill_rejected out_of_range` s `error.sit_stand_first`)  | sedí dál         |
| `skills.use` (v dosahu)                                     | `ok`, `skills.cast_started` / `skills.used`                                     | vstane `action`  |
| `combat.target` (jen výběr), `movement.stop`                | `ok`                                                                            | sedí dál         |
| `rest.sit {sit: false}`, pak `move_to` ve stejném ticku     | obojí `ok`, cesta se naplánuje                                                  | vstane `command` |

Dosah útoku je stejný jako v `combat.update` (`attackRange` + `balance.combat.range_tolerance_m`).
Klient se o odmítnutí dozví z dosavadních zpráv s klíčem `error.sit_stand_first` (M4.9 nepřidává
žádný tvar protokolu a vydává se v protokolu v10 společně s M4.10, mapování v
`docs/milestones/M4.9.md` §3). Respawn nepotřebuje nic (smrt sezení i držení už
zrušila), despawn odebere entitu i s komponentami.

**Předměty vsedě (M5, sloučení s M4.8):** pravidla vstání se nemění, předměty žádné nové
nepřidávají. Správa tašky (`inventory.equip`, `unequip`, `move`, `destroy`) ani vypití lektvaru
(`inventory.use`) postavou nehýbe a neútočí, takže jdou vsedě a postava sedí dál (rychlejší
regenerace zůstává a lektvar se k ní přičte). Sebrání kořisti na dosah (`loot.pickup`,
`loot.pickup_nearest`) postavu také nechá sedět; je-li kořist dál, M4.9 sebrání odmítne (`held`,
nejdřív vstát), v M4.8 ji přibližovací cesta zvedla. Posazení během přibližovací cesty ji zastaví
a `loot` cestu k dropu tiše zruší (odběr `rest.sit_changed`), hráč tedy nedostane zavádějící
`loot_rejected out_of_range`.

## Události

| Událost (`SimEvents`) | Payload                       | Kdo ji emituje                               | Kdo poslouchá                                                                                                                                        |
| --------------------- | ----------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rest.sit_changed`    | `{ entity, sitting, reason }` | příkaz `rest.sit`, odběry vstání (`standUp`) | server (`sit_state` vlastníkovi s `reason`, projekce `PlayerState.sitting`, metriky), sim-runner (statistika), `loot` (posazení zruší cestu k dropu) |

Událost přichází přesně jednou na změnu, až po zápisu `Sitting` a násobiče regenerace. Důvody
(`SitChangeReason`): `command` (vlastní `rest.sit`), `action` (vlastní útok na dosah nebo
dovednost; od M4.9 už ne pohyb),
`attacked` (rána, i minutí, nebo poškození), `died` (smrt bez předchozího poškození).

## Systémy

Žádné. Regeneraci násobí systém `vitals.regen` (`regenPerTick(max, sazba, tickMs,
regenFactorOf(entity))`, viz [vitals](vitals.md)).

## Data a balanc

- `content/balance.yaml`, sekce `regen`: `sit_factor: 3` (schéma 1–10, povinné od formátu obsahu
  9), `out_of_combat_s` (bojové okno pro odmítnutí `in_combat`).
- Vzorec `regenPerTick` v `packages/shared/src/formulas.ts`.
- Hráčské texty (`error.sit_dead`, `error.sit_in_combat`, blok `ui.rest`) mapuje server a klient.

## Testy

`packages/sim/src/modules/rest/rest.test.ts` (seed 42, otevřená testovací zóna, třída 1000 HP /
500 MP, mob sestavený ručně z komponent, `contextOf(sim)` pro volání API mezi kroky):

- regenerace: stojící +20 HP / +10 MP za sekundu, sedící přesně +60 / +30, po vstání zase
  +20 / +10; `sit_factor` z obsahu (×2 → +40 / +20); sedící na maximu zůstává sedět;
- pořadí kontrol: `invalid_actor` (`null`, neznámá entita, holá entita, mob i se špatným
  payloadem), `invalid_payload` (špatný typ, chybějící pole, `null`, pole navíc), `dead` před
  `in_combat` a vstání mrtvého `ok`, `in_combat` po zásahu i minutí a přesná hranice okna (poslední
  tick v okně odmítnut, další přijat), idempotentní sednutí a vstání bez událostí, `restStateOf`
  a `isSitting` pro moby a neznámé entity;
- sednutí zastaví cestu (`movement.stopped halted` před `rest.sit_changed`), řízení
  (`steer_ended superseded`) i auto-útok s přiblížením (`auto_attack_stopped command`);
- každý řádek tabulky vstání s důvodem, právě jednou a s násobičem zpět na 1. M4.9: `move_to`
  vsedě → `held` bez cesty, události i změny násobiče; `sit false` a `move_to` ve stejném ticku →
  vstane `command` (nikdy `action`) a jde; odmítnutý `move_to` (mimo zónu, příliš daleko) nechá
  sedět; heartbeat a záměr bez úhlu nechají sedět, nový záměr s úhlem → `held`, uložený jako
  ukončený (`immobile`), 12 heartbeatů nic nezmění, po vstání jde až nové `seq`; útok mimo dosah →
  `held` (žádný `AutoAttack` ani `Target`), hranice dosahu `attackRange + range_tolerance_m`,
  výběr cíle vsedě projde; útok na dosah zvedne (`action`), držení zmizí a úder padne v tom ticku;
  úder moba (`attacked` před poškozením, pak `in_combat`), minutí, cizí rána
  nezvedne, poškození bez úderu, samotné `vitals.died`, smrtelná rána (jen `attacked`) a respawn
  (stojí, násobič 1), `movement.stop` nechá sedět;
- M4.9 „nejdřív vstát“: sednutí přidá držitele `rest`, vstání ho odebere; poškození zvedne
  (`attacked`) a další `move_to` projde; smrt vsedě nechá jen `Immobile` od `vitals` a respawn
  zase chodí; zakořeněná postava (`Immobile` od `effects`), která si sedne a vstane, zůstane
  zakořeněná a konec kořene vsedě držení nezruší; opakované `move_to` a nové záměry řízení vsedě
  postavou nepohnou.

`packages/sim/src/modules/rest/rest-items.test.ts` (M4.8 × M5, svět M5 s `rest`): vsedě projde
nasazení, sundání, přesun i zničení předmětu a vypití lektvaru bez vstání (násobič regenerace
zůstává), sebrání kořisti na dosah postavu nechá sedět, sebrání s přiblížením (M4.9) odmítne
`held` (`loot.pickup` i `pickup_nearest`, žádný `LootApproach`, postava sedí) a po `sit false` stejné
sebrání postavu dovede (vstání `command`), posazení během přibližovací cesty cestu tiše zruší (žádné
`loot.pickup_failed`, drop zůstane na zemi).

Násobič ve `vitals.regen` a meze `setRegenFactor` testuje `vitals.test.ts`, vzorec
`regenPerTick` `packages/shared/src/formulas.test.ts`.

Množinu `MoveHold`, kroky 2c a 5b a vztah k `Immobile` testuje `movement/hold.test.ts`.

Invariant pro `tools/sim-runner`: `sit_consistent` (ve všech scénářích) – žádná entita nemá
`Sitting` spolu s `Dead`, `MovePath` ani aktivním `Steer`; od M4.9 navíc sedící entita má
`MoveHold` s držitelem `rest` a držitel `rest` bez `Sitting` je chyba (osiřelé držení). Scénář
`walkers` posílá `rest.sit` deterministickým 10 % chodců (index mod 10 = 5) při každém příchodu do
cíle, `combat` 10 % chodců, kteří nebojují (index mod 10 = 4); od M4.9 chodec před dalším
`move_to` ve stejném ticku pošle `rest.sit {sit: false}`. Souhrn CLI vypisuje
`sits N: accepted A, rejected (…), stood up (…), moveHeld H`; `moveHeld` (pohyb chodce odmítnutý
jako `held`) musí být 0, jinak běh selže.

## M7 (ADR 0031)

Použití dovednosti (začátek sesílání nebo okamžité provedení) postavu zvedne s `action`, zásah
dovedností (i minutí) a nasazené oslabení či dot od někoho jiného s `attacked`. Usednutí během
sesílání sesílání přeruší (`moved`) ještě před zastavením útoku a cesty. Buff regenerace se
skládá se sezením násobením (`setRegenFactor` se zdroji `rest` a `effects`: 3 × 1,5 = 4,5).
Testy: `skills/skills.test.ts` (vstání po použití dovednosti a po zásahu, usednutí přeruší
sesílání), `effects/effects.test.ts` (buff regenerace × sezení).
