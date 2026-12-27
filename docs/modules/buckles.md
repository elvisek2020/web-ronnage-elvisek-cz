# Přezky (`buckles`)

Stav: hotové i s oknem ([client-buckles.md](client-buckles.md)), milník [V3](../milestones/V3.md), **v obsahu spí** (`balance.buckles.enabled: false`). Rozhodnutí
[ADR 0097](../adr/0097-a-buckle-belongs-to-the-place.md), batoh a kniha [inventory.md](inventory.md).

## Účel

Kovář Radim překalí přezku na každém ze sedmi míst výstroje. Tři stupně za zlaťáky a žhavá zrnka, vždy se to povede. Přezka patří postavě a místu, takže ji žádný jiný kus nezahodí. Modul jen
prodává stupně; uložené leží v `Inventory.buckles` a do statů je počítá `gearBonusOf`.

## Pravidla, která nesmí nikdo porušit

- **Zaplacené = to, co je.** Zlaťáky a zrnka, které zmizely, jsou v každé chvíli přesně ceny stupňů, které postava má. Hlídají to dvě bouře (viz Testy).
- **Jen přesně další stupeň.** `temperedBuckles` v `@ronnage/shared` je jediné místo, které to říká, volá ho simulace, paměťový repozitář i Drizzle.
- **Přezky jdou vždy s batohem.** `InventorySnapshot.buckles` se čte, mění a znovu načítá pod toutéž revizí. Chybějící pole znamená žádné přezky: kdo skládá `inventory.reload`
  nebo `SpawnPayload.inventory`, předá je dál. `applyInventoryOps` o nich neví a ve výsledku je nemá, kdo ukládá výsledek, nechá ty, které měl.
- **Důvod `temper` patří ke stupni přezky a naopak** a stupeň vždy něco stojí (`buckleInputError`).
- **Bot ani postava pod `min_level` přezku nemají.** Kdo přidá novou cestu ke stupňům, musí odmítnout obojí.
- **Nová výbava se měří se stejnými přezkami na obou stranách,** nebo bez nich (`buckles: undefined`).

## Obsah

| Kde                            | Co                                                                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `balance.buckles.enabled`      | `false` = nikdo je nekalí, nic se neposílá a uložené stupně nic nepřidávají                                                                 |
| `min_level`                    | 20                                                                                                                                          |
| `grain`                        | `item.glowing_grain`; musí se skládat do hromádky                                                                                           |
| `steps`                        | cena stupně na jednom místě: 2 500 a 1, 5 500 a 3, 12 000 a 6                                                                               |
| `bonus.<třída>.<místo>`        | co **každý stupeň přidá** k předchozímu; položek je tolik jako `steps`                                                                      |
| `npc.buckles: true`            | kdo je kalí, dnes jen `npc.smith_radim`                                                                                                     |
| `content/i18n/cs.buckles.yaml` | zrnko, slova Radima (`npc_text.smith_radim.buckles`), slova okna `ui.buckles.*`, odmítnutí `error.buckles.*` (klíče `buckles-i18n-keys.ts`) |

Součty všech sedmi míst po každém stupni (hlídá `tools/content-build/src/buckles.test.ts`):

|                      | Útok (strážce fyzický, mág magický) | Obrana     | Magická obrana | Zdraví       | Mana         |
| -------------------- | ----------------------------------- | ---------- | -------------- | ------------ | ------------ |
| strážce I / II / III | 3 / 6 / 10                          | 4 / 8 / 13 | 2 / 4 / 7      | 14 / 28 / 46 | –            |
| mág I / II / III     | 4 / 8 / 13                          | 2 / 4 / 7  | 3 / 6 / 10     | 8 / 16 / 26  | 10 / 20 / 34 |

`content:check` (`tools/content-build/src/buckles.ts`) hlídá zrnko, třídy, počty stupňů a příznak osoby. **Zapnout je dovolí, jen když je někdo kalí a zrnko dává aspoň jeden úkol,
zakázka, kořist nebo obchod.**

### Jak je probudit (vydání V2 nebo po něm)

1. Zrnka v odměnách snů, 2. `enabled: true`, 3. otočit tři místa v testech, která dnes říkají „spí“: `buckles.test.ts` v content-build a v sim-runner a „nobody can pay with bought grains“
   v `quest-economy.test.ts`. Do databáze ani do kódu serveru a klienta se nesahá.

## Simulace (`packages/sim/src/modules/buckles`)

`dependsOn: ['npc', 'inventory', 'vitals', 'presence', 'progression']`, žádná komponenta ani systém.

`buckles.temper {slot, step, total}` (z `buckle_temper`) jen naplánuje změnu: `currency −zlaťáky` a `remove` zrnek z hromádek v batohu, `buckle: {slot, step}`,
`sourceRef: 'buckle:<místo>:<stupeň>'`. Za automatickým sbíráním počká (`registerDeferrable`). Pořadí odmítnutí (`BUCKLES_ERRORS`):

| `reason`            | Kdy                                                       |
| ------------------- | --------------------------------------------------------- |
| `invalid`           | nesmyslná zpráva, bot                                     |
| `unavailable`       | přezky spí, nebo je třída nemá                            |
| `dead`              | mrtvá postava                                             |
| `no_session`        | nemluví s nikým, kdo přezky kalí (`smithStateOf` z `npc`) |
| `out_of_range`      | dál než `balance.npc.leave_range_m`                       |
| `busy`              | čeká jiná změna hráče                                     |
| `level_too_low`     | pod `min_level` (`level`)                                 |
| `not_next`          | stupeň už má, chybí předchozí, nebo žádný další není      |
| `price_changed`     | `total` není dnešní cena                                  |
| `not_enough_gold`   | `missing` = kolik zlaťáků chybí                           |
| `not_enough_grains` | `missing` = kolik zrnek chybí v batohu                    |
| `failed`            | transakce selhala nebo se ztratila odpověď                |

| Událost                     | Kdo         | Co                                                                        |
| --------------------------- | ----------- | ------------------------------------------------------------------------- |
| `buckles.rejected`          | `buckles`   | přesně jedna na odmítnutý nebo nezdařený příkaz, i na ten, který čekal    |
| `inventory.buckles_changed` | `inventory` | stupně jsou jiné než předtím, potvrzením i novým načtením; staty už platí |

Potvrzení i načtení jdou přes `applyEquipmentChanges`: nový bonus, `refreshStats` (zdraví se nedoplní, jen naroste maximum). Při vstupu je počítá `vitals` rovnou, takže uložené zdraví se
neořízne o to, co přezky přidávají.

## Databáze (migrace `0023_v3_buckles`)

| Co                      | Jak                                                                               |
| ----------------------- | --------------------------------------------------------------------------------- |
| `character_buckle`      | klíč `(character_id, slot)`, `step` 1 až 9, bez řádku = žádná; s postavou zmizí   |
| `item_ledger_reason_ck` | nový důvod `temper`, `NOT VALID`: rostoucí kniha se kvůli němu znovu nekontroluje |

`apply` čte a píše řádek přezky pod zámkem řádku postavy, až po ceně a knize. `load`, `openChests` a `snapshot` (CLI) vrací `buckles` jen postavě, která nějakou má. `inventory show` je vypíše,
`inventory economy` ukazuje důvod `temper` jako odčerpané peníze, `inventory verify` nepotřebuje nic nového (peníze i zrnka jsou obyčejné řádky knihy). Zkouška obnovy záloh tabulku počítá (`ops/backup/restore-test.sh`).

## Server (`apps/server/src/features/buckles`)

`ZoneBuckles` nemá vlastní stav. Zprávy posílá až z `report`, tedy po `inventory_delta` nebo `inventory` téhož kroku. Po ztracené odpovědi jde
`buckle_rejected failed` → `inventory` → `buckles` (jen když se stupně liší). Znovu načíst batoh po `db_error` si říká `rooms/zone-inventory.ts` (`mutation.buckle`);
když se batoh změní právě v kroku, který se o ztracené odpovědi dozví, čtení se zopakuje, jakmile nic nečeká.

- C→S `buckle_temper {slot, step, total}` (1/s a společný `INVENTORY_MUTATION_RATE_LIMIT`).
- S→C (jen vlastník) `buckles {steps}` po každém `self` a při změně, vždy celé; `buckle_rejected {slot | null, reason, i18nKey, params?: {level?, missing?}}`.
- `PlayerState.buckles` (poslední pole, nepovinné): sedm číslic v pořadí `EQUIP_SLOTS` (`encodeBuckles`), chybí nebo `''` = žádná. Vidí ho všichni kolem.
- **Když přezky spí**, neodejde nic z toho a pole ve stavu nevznikne; jen kdo `buckle_temper` pošle i tak, dostane `unavailable`.

Metriky jsou společné: `ronnage_inventory_tx_total{reason="temper"}` a `ronnage_currency_flow_total{direction="out",reason="temper"}`.

## Klient

Záložka „Přezky“ v rozhovoru, stupně v okně Postava a záře na postavě: [client-buckles.md](client-buckles.md).

## Testy

- `packages/shared/src/buckles.test.ts`, `packages/protocol/src/buckles.test.ts`: čistá pravidla, zprávy, text ve stavu.
- `packages/sim/src/modules/buckles/buckles.test.ts` a `buckles-storm.test.ts`: jeden krok, odmítnutí, spánek; libovolné pořadí s chybami, ztracenými odpověďmi, odchody a sbíráním.
- Klient: [client-buckles.md](client-buckles.md#testy).
- `apps/server/test/buckles-storm.test.ts`: totéž přes skutečnou místnost (výpadky, druhé okno, odchod s rozdělaným stupněm, ztracená odpověď a jiná změna batohu v témže kroku); po každém kroku souhlasí databáze, simulace i to, co ví hráč.
- `apps/server/test/inventory-repository-cases.ts` („buckles (V3)“): společné případy paměti a PostgreSQL. `buckle.db.test.ts`: jen s `DATABASE_URL` (ztracená odpověď na `commit`, migrace nad 0022).
- `apps/server/test/zone-trace-buckles.test.ts`: záznam místnosti, i spící.
- `tools/sim-runner/src/buckles.test.ts`: tabulka z návrhu ± 2 body, asi minuta; ceny v `quest-economy.test.ts`.
