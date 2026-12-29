# Modul `presence`

Kód: `packages/sim/src/modules/presence/`. Rozhodnutí: [ADR 0006](../adr/0006-zone-presence.md),
[ADR 0007](../adr/0007-map-movement-aoi.md), specifikace: [M1 §5.2](../milestones/M1.md),
[M2 §5.2](../milestones/M2.md), [M3 §5.2](../milestones/M3.md) (uložené HP/MP),
[M4 §5.1](../milestones/M4.md) (uložená úroveň, XP a SP).

## Účel

Hráčské postavy vstupují do zóny a odcházejí z ní: vytvoří entitu s komponentami `Player`,
`Position` a `InZone` a ohlásí to událostmi, ze kterých server staví projekci stavu a ukládá pozici.
Neřeší autentizaci, duplicitní přihlášení, reconnect ani ukládání do DB. To vše dělá adaptér
`ZoneRoom` na serveru (sim nemá I/O).

## Závislosti

- `dependsOn`: `['spatial']` (komponenty `spatial.position`, `spatial.in_zone` a funkce
  `isInsideZone`, `zoneSpawnPosition`, `navGridFor`, `isWalkable`, importované jen přes
  `modules/spatial/index.ts`).
- Obsah (`contentSchemas`): `zones` (rozměry a spawn point zóny) a `classes` (ověření `classId`).
  Navigační mřížku z `content.maps` čte `spatial` (`navGridFor`).

## Veřejné rozhraní (`index.ts`)

| Export                                            | Popis                                                                                                             |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `presenceModule`                                  | Definice modulu pro `modules/registry.ts`.                                                                        |
| `Player`                                          | Komponenta i typ `{ characterId, name, classId }`.                                                                |
| `PRESENCE_COMMANDS`                               | Typy příkazů: `presence.spawn`, `presence.despawn`.                                                               |
| `PRESENCE_ERRORS`                                 | Kódy `reason`: `forbidden`, `invalid_payload`, `unknown_zone`, `unknown_class`, `already_present`, `not_present`. |
| `SpawnPayload`, `DespawnPayload`, `DespawnReason` | Typy payloadů; `DespawnReason` = `'leave' \| 'kicked' \| 'shutdown'`.                                             |
| `findPlayerEntity(world, characterId)`            | Entita přítomné postavy, nebo `undefined` (prochází `world.query(Player)`, jen čte).                              |

## Komponenty

| Komponenta (`defineComponent`) | Pole                                                     | Popis                                                                                                                                                                                                                                                         |
| ------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `presence.player`              | `characterId: string`, `name: string`, `classId: string` | Hráčská postava v zóně. Na jedno `characterId` připadá nejvýš jedna entita. `characterId` je uuid z DB (stálé mezi sezeními), id entity stálé není.                                                                                                           |
| `presence.private`             | `characterIds: string[]`                                 | (R2.4) entita, která je tu jen pro tyto postavy (vlastní strážce a jeho plochy). Ptej se vždy přes `mayMeet` modulu `aoi`. Dává ji `encounters` tvorovi, `marks` a `hazards` ji převezmou na plochu a hořící zem ([ADR 0090](../adr/0090-private-fights.md)). |

Entita hráče má navíc `spatial.position` a `spatial.in_zone` `{ zoneId }` (vlastní je modul
`spatial`). Modul `aoi` jí při `presence.player_entered` přidá `aoi.observer`.

## Příkazy

Oba příkazy jsou **systémové**: posílá je jen serverový adaptér s `actor = null`, klient je
poslat nemůže (žádná C→S zpráva v `@ronnage/protocol`).

| Typ příkazu        | Payload                                                                                                                                                                                               | Zdroj                                                               | Chyby (`reason`), v pořadí kontrol                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `presence.spawn`   | `{ characterId, name, classId, zoneId, position: { x, z, heading } \| null, vitals?: { hp, mp } \| null, progress?: { level, xp, sp } \| null, inventory?: { revision, currency, items[] } \| null }` | `ZoneRoom` po úspěšném `onJoin` (ověřený token, postava patří účtu) | `forbidden` → `invalid_payload` → `unknown_zone` → `unknown_class` → `already_present` |
| `presence.despawn` | `{ characterId, reason: 'leave' \| 'kicked' \| 'shutdown' }`                                                                                                                                          | `ZoneRoom` v `onLeave`, po vypršení reconnect okna a v `onDispose`  | `forbidden` → `invalid_payload` → `not_present`                                        |

### `presence.spawn`

1. `actor !== null` → `forbidden`.
2. Tvar payloadu (Zod): `characterId`, `name`, `classId`, `zoneId` neprázdné řetězce;
   `position` je `null`, nebo objekt s číselnými `x`, `z`, `heading` → jinak `invalid_payload`.
   Hodnoty `NaN` a `±Infinity` jsou pořád čísla, payload tedy nekazí, jen se pozice nepoužije
   (viz bod 6). (M3) `vitals` chybí, je `null`, nebo objekt s **konečnými** čísly `hp`, `mp` →
   jinak `invalid_payload`. (M4) Totéž pro `progress`: chybí, `null`, nebo objekt s konečnými
   čísly `level`, `xp`, `sp`. (M5) `inventory` chybí, je `null`, nebo objekt `{ revision: int ≥ 0,
currency: int 0..MAX_SAFE_INTEGER, items: ≤ 256 × { slot, instanceId, itemId: neprázdné
řetězce, qty: int ≥ 1 } }` – jen tvar; klíče míst a id obsahu kontroluje modul `inventory`.
3. `content.zones[zoneId]` neexistuje → `unknown_zone` (zděděné klíče objektu jako `toString` se
   nepočítají).
4. `content.classes[classId]` neexistuje → `unknown_class`.
5. Postava už je přítomná (`findPlayerEntity`) → `already_present`. Duplicitní přihlášení řeší
   adaptér převzetím existující entity, spawn se proto znovu neposílá.
6. Pozice: uložená pozice, pokud není `null`, `isInsideZone(zone, x, z)` **a** (od M2)
   `isWalkable(navGridFor(content, zoneId), x, z)`. Heading se z ní převezme, pokud je konečný,
   jinak `0`. (H1, `saved-place.ts`) Stojí-li tam po úpravě mapy zeď, probudí se postava na nejbližší volné buňce
   do `balance.movement.saved_place_radius_m` (40 m), ale jen na zemi, kam se dojde pěšky od spawnu (`navRegions`), nikdy na ostrově za obloukem. Kdo stál na zemi, probudí se zase na zemi: podlahy mapy (`map.floors`, třeba ochoz nad příkopem)
   přijdou na řadu, až když jiné volné místo v dosahu není. Kdo stál na podlaze, toho se to netýká.
   Ve všech ostatních případech (`null`, mimo zónu, nekonečné souřadnice, nic volného dost blízko nebo obsah bez toho poloměru) se použije
   `zoneSpawnPosition(zone)` s headingem `0`. (M3) Má-li payload `vitals` s `hp <= 0` (postava se
   odhlásila mrtvá), uložená pozice se ignoruje a použije se spawn point: postava se po návratu
   „oživí“ ve městě.
7. `world.createEntity()` (jádro emituje `entity.created`), přidá `Player`, `Position` (vlastní
   kopie, payload se nesdílí) a `InZone { zoneId }`, emituje `presence.player_entered`. (M3)
   Událost dostane pole `vitals: { hp, mp }` jen tehdy, když payload `vitals` měl a `hp > 0`;
   jinak pole chybí (plné HP/MP, rozhoduje modul `vitals`). (M4) Pole `progress: { level, xp, sp }`
   dostane, kdykoli payload `progress` měl (ne `null`), **i u mrtvého save**; hodnoty předá beze
   změny, ořez dělají `vitals` (úroveň pro max. HP/MP) a `progression`. (M5) Pole `inventory`
   (kopie, payload se nesdílí) dostane, kdykoli ho payload měl (ne `null`); `vitals` z něj
   spočítá bonus výstroje, `inventory` z něj sestaví obraz inventáře.

### `presence.despawn`

1. `actor !== null` → `forbidden`.
2. Tvar payloadu (Zod): neprázdné `characterId`, `reason` z `leave` / `kicked` / `shutdown` →
   jinak `invalid_payload`.
3. Postava není přítomná → `not_present`.
4. Přečte `Position`, emituje `presence.player_left` s poslední pozicí, **teprve potom**
   `world.destroyEntity(entity)` (jádro emituje `entity.destroyed`). Posluchači `player_left`
   tedy ještě vidí všechny komponenty entity.

## Události

| Událost (`SimEvents`)     | Payload                                                                                 | Kdo ji emituje            | Kdo poslouchá                                                                                                                                                                                                                                        |
| ------------------------- | --------------------------------------------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `presence.player_entered` | `{ entity, characterId, name, classId, x, z, heading, vitals?, progress?, inventory? }` | příkaz `presence.spawn`   | `ZoneRoom` (projekce `ZoneState.players`, zpráva `self`), metriky, modul `aoi` (přidá `AoiObserver`), modul `vitals` (HP/MP, bojové staty, frakce, M5 bonus výstroje), modul `progression` (úroveň, XP, SP), modul `inventory` (M5, obraz inventáře) |
| `presence.player_left`    | `{ entity, characterId, x, z, heading, reason }`                                        | příkaz `presence.despawn` | `ZoneRoom` (odebrání z projekce, uložení pozice přes `CharacterRepository`)                                                                                                                                                                          |

Pořadí v rámci jednoho příkazu: `entity.created` → `presence.player_entered`, resp.
`presence.player_left` → `entity.destroyed`. Události vznikají jen v obsluze příkazů, tedy na
začátku ticku v pořadí fronty (FIFO). Změna payloadu = nová událost (nová verze).

## Systémy

Žádné. Pohyb (modul `movement`, M2) zapisuje do `spatial.position` a adaptér ji každý tick
promítá do stavu.

## Data a balanc

- Zóny: `content/zones/*.yaml` (`size`, `spawn_point`), třídy: `content/classes/*.yaml`.
- Žádné herní konstanty ani hráčské texty. Kódy chyb mapuje server na protokolové chyby
  a i18n klíče.

## Rozhodnutí implementace (M1)

- **Nekonečná pozice není chybný payload.** Kontrakt `SpawnPayload` říká, že pozice mimo zónu
  nebo s nekonečnými souřadnicemi se nahradí spawn pointem. Proto Zod v kroku 2 kontroluje jen
  typ `number` a nekonečné hodnoty řeší až `isInsideZone`. Chybný typ (např. řetězec) je
  `invalid_payload`.
- **Nekonečný heading** u jinak platné uložené pozice se nahradí `0`, souřadnice zůstanou.
  Do stavu se tak nikdy nedostane `NaN`.
- **`invalid_payload` i u `despawn`** (neznámý `reason`, prázdné `characterId`). Specifikace
  M1 ho u despawnu výslovně neuvádí, kód je ale v `PRESENCE_ERRORS` a chrání persistenci před
  nesmyslným důvodem.
- **`findPlayerEntity` prochází všechny hráče** (O(n)). Pro desítky hráčů to stačí; volá se jen
  při spawnu a despawnu, index podle `characterId` zatím není potřeba.
- **Průchodnost uložené pozice (M2)** se kontroluje přes navigační mřížku zóny. Zóna bez mapy je
  celá průchozí, chování M1 se tedy pro testovací zóny nemění.

## Rozhodnutí implementace (M3)

- **Volitelné pole `vitals`** v payloadu i v události je aditivní (ADR 0009 §8): existující
  posluchači se nemění, bez `vitals` je událost stejná jako v M2.
- **Mrtvý save** (`hp <= 0`) presence neopravuje sama (žádné HP nezná), jen vynechá `vitals`
  a pozici; plné HP/MP pak nastaví `vitals`. Ořez do rozsahu `1..maxHp` / `0..maxMp` dělá
  `vitals`.

## Rozhodnutí implementace (M4)

- **Volitelné pole `progress`** (aditivní jako `vitals`). Na rozdíl od `vitals` se předává i u
  postavy uložené mrtvé: úroveň se smrtí neztrácí (postih za smrt je v M4 0).
- Presence úroveň neořezává (nezná `max_level`); validuje jen konečná čísla.

## Rozhodnutí implementace (M5)

- **Volitelné pole `inventory`** (aditivní; `SpawnInventory` = `InventorySnapshot` z
  `@ronnage/shared`). Server ho načte z DB (InventoryService, včetně jednorázové startovní sady)
  před spawnem. Presence kontroluje jen tvar a strop 256 položek (taška max. 100 + výstroj),
  slot klíče a id předmětů nechává na modulu `inventory` (pravdou je DB, neznámá místa se drží).

## Přítomnost v zóně a mazání postav (M4.11, ADR 0042)

Modul `presence` se nemění; mazání postav je jen věc serveru. Server ale odvozuje „postava je ve
světě“ ze stejného životního cyklu: `ZoneRoom.isCharacterPresent(characterId)` je pravda, dokud
existuje vazba postavy (od spawnu přes hraní, setrvání po odchodu v boji a čekání na obnovení
spojení) nebo dokud běží zařazený `presence.despawn` (`pendingDespawns`, do `player_left`).
`CharacterDeletionGate` (`apps/server/src/characters/presence-gate.ts`, v paměti procesu jako
`CharacterSaveBarrier`) se na to ptá synchronně pod zámky DB při `DELETE /api/characters/:id`:
přítomná postava → 409 `character_online`, jinak značka „maže se“ ve stejném kroku. `onAuth`
a `onJoin` (před `welcome`, tedy před `presence.spawn`) pak vstup smazané nebo právě mazané
postavy odmítnou 4005, takže smazaná postava se už nikdy nespawnuje a nic dalšího neuloží.

## Testy

- `packages/sim/src/modules/presence/presence.test.ts` (seed 42, malá testovací zóna 100 × 80
  a třída v testu přes `createTestContent`):
  - spawn na uložené pozici (heading zachován, i přesně na okraji zóny), záloha na spawn point
    pro `null`, pozici mimo zónu, zápornou, `NaN` a `Infinity`; nekonečný heading → `0`;
    pozice se nesdílí s payloadem;
  - `unknown_zone`, `unknown_class` (i zděděné klíče, zóna se kontroluje před třídou),
    `already_present` (ve stejném i dalším ticku), dvě různé postavy, `forbidden` (před kontrolou
    payloadu), `invalid_payload` pro chybné tvary a pořadí kontrol;
  - despawn emituje `player_left` s poslední pozicí **před** `entity.destroyed` a posluchač ještě
    vidí komponenty; všechny tři důvody; `not_present`; `forbidden`; `invalid_payload`;
    spawn + despawn v jednom ticku; despawn a nový spawn téže postavy (nové id entity);
  - determinismus: stejný log příkazů ⇒ shodné reporty a stejné události;
  - M2: zóna s ručně kreslenou mapou (`createTestMap`): uložená pozice na průchozí buňce se
    použije, na blokované buňce → spawn point s headingem 0; `InZone` se přidá všem hráčům a zmizí
    s entitou;
  - M3: uložené `vitals` s `hp > 0` → uložená pozice a `vitals` v události; `hp` 0 i záporné →
    spawn point a událost bez `vitals`; `vitals: null` jako bez pole; `NaN`, nekonečno, řetězec
    nebo chybějící `mp` → `invalid_payload` bez entity;
  - M4: `progress` se předá beze změny (i zlomky), i u mrtvého save (bez `vitals`); chybějící
    a `null` → událost bez pole; `NaN`, nekonečno, řetězec nebo chybějící `sp` → `invalid_payload`;
  - M5: platný `inventory` se zkopíruje do události (pozdější změna payloadu se neprojeví),
    chybějící a `null` → událost bez pole; záporná revize, zlomkové peníze, prázdný slot,
    `qty` 0 a 257 položek → `invalid_payload`.
- `packages/sim/src/modules/registry.test.ts`: pořadí modulů (od M5 končí `progression`,
  `inventory`, `loot`) při libovolném pořadí v seznamu, tabulka fází systémů a headless běh se
  všemi moduly.
