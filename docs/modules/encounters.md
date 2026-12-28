# Modul `encounters`

Kód: `packages/sim/src/modules/encounters/`, na serveru funkce `apps/server/src/features/encounters/`. Rozhodnutí:
[ADR 0090](../adr/0090-private-fights.md), zadání a čísla: [R2 §24–§25](../milestones/R2.md).

## Účel

Souboj, který patří jedné postavě. Kdo na něj má úkol nebo zakázku, zavolá u ohniště svého strážce. Nikdo jiný ho nevidí, netrefí a on netrefí nikoho
jiného, takže na příběh se nečeká a nikdo do něj nikomu nesahá. Modul ví, kdo smí začít, co tvor kdy udělá a čím souboj skončí. Rány, plochy a sesílání
patří dál [`skills`](skills.md) a [`marks`](marks.md), viditelnost [`aoi`](aoi.md), odměna [`quests`](quests.md). Nic se neukládá.

**R3:** souboj s `lends` půjčí postavě první tlačítko té odpovědi od prvního slova do jakéhokoli konce (`lendForTrial`, [branches.md](branches.md)); přebíjení jeho místa běží dál. S `free_after` ho
smí zavolat i ten, kdo tenhle úkol dohrál nebo v něm k tomu souboji došel, kolikrát chce a za nic (karta u lampy nabízí „Zkusit znovu“ právě tomu, kdo se rozhoduje). Oba souboje druhého stínu začínají u staré lampy (`old_lamp`), každý má své id.

**V1 ([V1 §5](../milestones/V1.md)):** souboj s `asleep: true` smí začít jen správa, kdykoli a bez úkolu, bot nikdy. Roli čte server z databáze při každém `encounter_start` (`ZoneEncounters.ask`, úložiště `MODERATION_STORE`) a příkazu přidá `staff: true`; zpráva klienta takové pole nemá. Ostatním odpoví `unknown`, na stejném místě pořadí jako u souboje, který neexistuje. Klient místo kreslí jen
správě (`EncounterGuide.asleep`). Úkol ani zakázka na něj čekat nesmí (`content:check`). `object.model: warm_ground` není věc, jen teplá zem; mají ho všechny sny.

Nový souboj téhož druhu = další `content/encounters/<jméno>.yaml` bez kódu.

## Závislosti

- `dependsOn`: `spatial`, `movement`, `presence`, `vitals`, `combat`, `effects`, `spawn`, `hazards`, `marks`, `skills`, `ai`, `rest`, `travel`, `party` (D1: začátek souboje hned ukončí „Srovnat krok“ a po jeho dobu ho nejde začít). Na něm stojí `quests`.
- Obsah: nepovinná část `encounters` (schéma `packages/content-schema/src/encounters.ts`, křížové kontroly `tools/content-build/src/encounters.ts`). Bez ní
  modul nic nedělá.

## Soukromá entita

Tvor, každá jeho plocha i hořící zem po ní nesou `presence.private {characterIds}`. Plochám a zemi ho dávají `layMark` a `addPatch` samy podle toho, kdo je klade.
**Kdo hledá podle vzdálenosti nebo podle strany, ptá se `mayMeet`** (modul `aoi`). Dnes: `aoi.update`, `combat` (výběr i útok), `skills` (cíl, plošná rána, přeskok,
výkřik, přátelé kolem), `marks` (zásah, poctivá plocha, úkrok), `hazards` (popálení), `ai` (vyhlížení, volání tlupy), na serveru `eventsSeenBy` (`combat_events`).
Cizí tvor pro ostatní **není**: `not_found`, ne „nejde na něj útočit“, aby se jeho id nedalo uhodnout.

## Průběh

1. `encounters.start` u předmětu souboje. Tvor vstane, `prelude_s` nikdo neudeří (nemá stranu, `joinFaction(null, {rising: true})`). Kdo to zkusí, dostane `not_risen`, tedy
   „Ještě chvilku, souboj teprve začíná.“ ([combat](combat.md)). Platí to i v ticku, kdy začne, a po návratu z výpadku, který přišel během vstávání. Při pozdějším výpadku a po konci souboje ne.
2. Tvor **nemá mozek** modulu `ai` (`letGoOf`): netoulá se, nemá vodítko a neléčí se doma. Vede ho systém `encounters.lead`: zbytek tahu → zvláštní dovednost
   fáze (`special`, vlastní hodiny) → další tah v pořadí → obyčejný úder.
3. **Fáze** končí, když jeho zdraví klesne na `until_hp`. Jedna rána jich může ukončit víc, zpátky žádná nejde, i když se vyléčí. Rytmus nové fáze se počítá od
   posledního tahu, takže změna fáze nikdy nedá dvě plochy najednou.
4. Plocha, ze které by se nedalo odejít (`no_way_out`), se vynechá a tvor udeří obyčejně. U `at: near` se zkouší až 24 míst: 4 až 9 m od postavy, volná zem,
   **celý bezpečný kruh uvnitř arény**.
   U žáru (`ground.glow`, V1) vybírá hroudy (`clodPlaces`), až osm různých směrů: jen z kůr, ke kterým postava dojde, a celá hrouda uvnitř arény.
5. `hurry`: po `after_s` trvají **pauzy** mezi tahy jen `factor` svého času. Varování se nezkracuje nikdy.
6. Přerušený `special` s `broken`: klekne na `kneel_s` (ochromení) a po tu dobu bere `takes`× tolik (`vitals.setExposed`, i jed). Klekne vždycky (`EffectSpec.sure`, R3), i když ho
   krátce předtím ochromila plocha, kterou někdo udržel štítem.
7. Po celý souboj ani jeden nedostane zdraví zpátky obcházením (`vitals.holdRegen`); lektvary a dovednosti léčí dál, i od druhých.

| Konec       | Kdy                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------ |
| `won`       | tvor padl; `quests` započte cíl `encounter`. Leží jako každé tělo `balance.spawn.corpse_s` |
| `died`      | padla postava. Zkusit to může hned znovu                                                   |
| `left`      | postava je mimo arénu, prošla portálem, cestovala, nebo ji přesunul správce (kamkoli)      |
| `time`      | uplynulo `limit_s` (běží i při výpadku)                                                    |
| `cancelled` | výpadek delší než `absent_s`, odchod uprostřed boje, údržba, vyhazov                       |

Konec nastane hned, plochy, hořící zem i kůry zmizí s ním. **Tvor sám odejde až v příštím ticku** (`endedMs`, i když souboj ukončil příkaz ještě před systémy téhož ticku): server se po kroku ještě ptá, čí byl, a `combat_events` toho kroku by
jinak ukázaly ránu od tvora, který už není. Proto ho nikdy neodstraňuj rovnou.

**Výpadek spojení** (`encounters.away`): tvor přestane a čeká nejvýš `absent_s`. **Mezitím do něj nikdo neudeří** (nemá stranu) a útok i sesílání postavy na něj skončí
(`standBack`), jinak by postava bez spojení bila dál do někoho, kdo se nebrání, a vyplatilo by se síť odpojovat. Po návratu pokračuje, kde byl (časy se posunou o dobu
čekání), útok si hráč spustí sám: do té doby ho před plochami chrání `HazardShelter`.
**Sesílání, které výpadek zastihl, je pryč i s plochou a nevrací se** (platí i pro zlaté přikládání a poslední výdech, jejich hodiny běží dál od jejich začátku). Je to záměr, stejná ochrana jako u každého tvora od R2.1:
nikdo se nesmí vrátit do plochy, která za okamžik udeří. Výhoda z toho není, ploše se dá odejít pěšky a `limit_s` běží i během čekání. Jed, který už v tvorovi je, působí dál. Platí to i pro spojení ztracené dřív, než
server start zpracoval (`mayFight`). Převzetí postavy jiným připojením souboj nepřeruší.

## Komponenty

| Komponenta       | Pole                                                                                                                                                                                | Popis                                                            |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `encounters.run` | `encounterId`, `characterId`, `fighter`, `startedMs`, `preludeEndsMs`, `phase`, `move`, `moveAtMs`, `movedMs`, `specialAtMs`, `turn`, `hurried`, `awaySinceMs`, `result`, `endedMs` | Leží na tvorovi, zanikne s ním. `result` ≠ `null` = už je konec. |

## Příkazy

| Typ příkazu         | Payload                     | Zdroj                        | Chyby (`reason`) v pořadí kontrol                                                                                |
| ------------------- | --------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `encounters.start`  | `{ id, staff?, siblings? }` | `encounter_start {id}` (1/s) | `invalid`, `unknown`, `dead`, `sitting`, `in_combat`, `too_far`, `running`, `not_needed`, `busy`, `account_busy` |
| `encounters.away`   | `{ entity, away }`          | jen server (actor `null`)    | `forbidden`, `invalid`                                                                                           |
| `encounters.cancel` | `{ entity }`                | jen server (actor `null`)    | `forbidden`, `invalid`                                                                                           |

`not_needed` = žádný běžící úkol ani zakázka nemá otevřený cíl `encounter` (říká to `quests` přes `registerEncounterNeed`), a vždy bot serveru. S `free_after` (R3) stačí mít dohraný ten úkol, nebo v něm k souboji dojít. `busy` = bojuje už
`max_running` postav. `account_busy` = bojují už dvě jiné postavy téhož účtu (`ENCOUNTER_LIMITS.maxPerAccount`, přes všechny souboje dohromady): jinak by jeden člověk
držel všech osm míst příběhového souboje a ostatní by kapitolu nedohráli. Simulace účty nezná, `siblings` spočítá server při každém startu (bojující i ty, kdo o začátek
právě žádají).

## Události

| Událost              | Payload                                                              | Kdo poslouchá                                         |
| -------------------- | -------------------------------------------------------------------- | ----------------------------------------------------- |
| `encounters.started` | `{entity, mob, encounterId}`                                         | server (`encounter_state`, metrika)                   |
| `encounters.changed` | `{entity, mob, encounterId, phase}` (další fáze, nebo začal spěchat) | server (`encounter_state`)                            |
| `encounters.ended`   | `{entity, mob, encounterId, characterId, result, phase, ms}`         | `quests` (jen `won`), server; pro souboj právě jednou |

Sám poslouchá `vitals.died`, `movement.teleported` (kromě `blink`), `gm.teleported`, `presence.player_left` a `skills.cast_ended` (přerušení).

## Systémy

| Systém            | Fáze         | Pořadí | Co dělá                                                               |
| ----------------- | ------------ | ------ | --------------------------------------------------------------------- |
| `encounters.lead` | `pre_update` | 12     | jeden tick každého souboje; tam, kde za ostatní myslí `ai.think` (10) |

Náhoda: místo bezpečného kruhu má vlastní proud (seed, tick, id tvora). Rány házejí ze společného jako všechny ostatní.

## Server (`features/encounters/`)

- Vlastníkovi `encounter_state` na začátku, s každou fází, když začne spěchat, na konci a po každém `self`, dokud souboj běží. `encounter_rejected` na každý odmítnutý start.
- Ostatním na dohled `encounter_fighters {entities}`: celý seznam těch, kdo bojují s něčím, co klient nevidí, při změně a po každém `self` (prázdný ne). Nikdy s čím.
- `release`: `drop` → čeká, `linger` a `drain` → `cancelled`.
- Popálení od soukromé země (`hazards.burned {private}`) jde jen vlastníkovi. `PlayerState.targetId` bojujícího ostatní vidí dál jako holé číslo; nic jim neřekne.
- Metriky: `ronnage_encounters_started_total{encounter}`, `ronnage_encounters_ended_total{encounter,result}`, `ronnage_encounter_won_seconds{encounter}`.

Kdo přidá zprávu nebo pole stavu, které mluví o tvorovi, ráně nebo ploše, spustí `apps/server/test/private.test.ts`.

## Boti

Bot serveru strážce nikdy nezavolá a žádný portál ho nepustí, ať má v deníku cokoli. V aréně ani v `max_running` proto nikdy není.

## Data a balanc

`content/encounters/kept_flame.yaml`, tvor `mob.kept_flame`, dovednosti `skill.kept_*`. Rána plochy bere **podíl nejvyššího zdraví** (`damage.hp_share`), stejná chyba tak
stojí každou třídu stejně; dvě po sobě nikdy nezabijí z plného zdraví.

Čísla jsou změřená na skutečném vrcholu po spojení větví (`guardianFight`, 200 soubojů na pole, úroveň 20, výbava `beacon`, 5 velkých lektvarů, zpoždění 200 ms a 600 ms na
rozmyšlenou). `guardian.test.ts` drží pásma na padesáti:

| Opustí ploch       | všechny |  4 z 5  |  65 %   | 2 z 5  |
| ------------------ | :-----: | :-----: | :-----: | :----: |
| strážný vyhraje    |  100 %  |  98 %   |  62 %   |  6 %   |
| runový mág vyhraje |  100 %  |  100 %  |  84 %   |  20 %  |
| délka (s)          | 113/178 | 114/184 | 108/182 | 91/151 |

Tahle tabulka platí od 27. 12. (4 500 života, padesát soubojů na pole). Předtím měl 5 300 a majitel hry chtěl, aby vydržel míň (hlášení 57431180); při 65 % ploch tehdy vyhrál strážný 46 % a mág 55 %.
Následující tabulka je ještě s původním zdravím, dnes jsou všechna její čísla lepší.

Slabší výbava a méně lektvarů, totéž měření (výbava `ashen` vychází stejně jako `beacon`):

| Výbava, lektvary | strážný: všechny | strážný: 4 z 5 | mág: všechny | mág: 4 z 5 |
| ---------------- | :--------------: | :------------: | :----------: | :--------: |
| `highland`, 5    |      100 %       |      67 %      |    100 %     |    86 %    |
| `ridge`, 5       |      100 %       |      48 %      |    100 %     |    74 %    |
| `beacon`, 3      |      100 %       |      30 %      |    100 %     |    72 %    |
| `highland`, 3    |       92 %       |       –        |    100 %     |     –      |
| `beacon`, 0      |       0 %        |       –        |    100 %     |     –      |

Kdo opustí všechny, toho ve 2 400 soubojích nezasáhla ani jedna. Strážnému přesto berou zdraví obyčejné rány: tři lektvary mu stačí, jen když opustí všechny plochy, proto Ignác radí
**pět**. Mág, který drží odstup, žádný nepotřebuje. Když se čísla rozejdou s pásmy testu, mění se obsah, nikdy pásma.

**Druhý stín** (R3, `shadow_goes.yaml` půjčuje `stay`, `shadow_stays.yaml` `go`): zrcadlo, ne zkouška. `second-shadow.test.ts` chce 95 % výher, když postava opustí čtyři plochy z pěti (tři lektvary, `beacon` i `highland`),
45 až 150 s a tlačítko použité aspoň dvakrát. Naměřeno od lampy, 40 soubojů:

| Opustí ploch, lektvary | Hradba      | Lucerna      | Břit        | Blesk       |
| ---------------------- | ----------- | ------------ | ----------- | ----------- |
| 4 z 5, 3               | 100 %, 65 s | 100 %, 107 s | 100 %, 67 s | 100 %, 80 s |
| 4 z 5, 0               | 43 %        | 98 %         | 73 %        | 100 %       |
| 2 z 5, 3               | 90 %        | 100 %        | 100 %       | 100 %       |
| žádnou, 3              | 5 %         | **100 %**    | 43 %        | 33 %        |

Lucerna projde, i když se na zem nepodívá: od lampy má k stínu daleko a její světlo, štít a léčivá runa unesou všechno.

**Sen u Hlásky** (V1, `dream_hlaska.yaml`, spí): denní věc, ne zkouška. Se třemi lektvary vyhraje každý, kdo se na zem aspoň někdy podívá, strážný za 75 s, mág za 110 s; pásma `dreams.test.ts`, tabulka [V1 §9](../milestones/V1.md).

## Tvor, který jen stojí (P4)

`encounter.stands`: kámen na konci řetězu. Vznikne přesně v `spawn.at`, i na zavřené zemi (`spawnMobAt … exact`), a dostane komponentu `movement.planted`.

- **Neudělá krok a nikdy se neotočí:** `planMove` i `dash` odpoví `immobile`, natočení mění jen `turnTo` (`movement`) a ten stojícího vynechá. Nový kód, který tvora otáčí, volá `turnTo`, nikdy nepíše `Position` sám.
- **Není to `Immobile`:** ten znamená „nemůže jednat“ a plochy takového šetří. Kámen bojuje a plocha hráče (past mága) ho zasáhne.
- Plocha `at: self` míří na hráče, i když se kámen neotočí. Rány hráče na něj dosáhnou ze všech stran: útok dojde k jeho okraji (`planApproach` přichytí cíl v zavřené zemi).
- Jeho obyčejná rána má `attack_range` + 0,5 m od **středu**, u skutečného kamene (poloměr 1,3 m) tedy 1,8 m od okraje.

Test `stands.test.ts`.

## Testy

Oba souboje mělčin (P3, P4) drží v tajnosti `apps/server/test/private-shoals.test.ts` se skutečnými tvory a dovednostmi: každá rána každé fáze, výhra a soused, který neuslyší nic. Přidáš-li další souboj, přidej ho do `PLACES`.

- `crust.test.ts` (V1: kůry, žár, hroudy a spící souboj ve vymyšleném snu `withTestDream`).
- `encounters.test.ts` (pořadí kontrol, fáze, tah, přerušení, dech, spěch, všechny konce, výpadek), `aoi/private.test.ts` (kdo koho najde), `travel.test.ts` (portály).
- `apps/server/test/private.test.ts` (druhý klient přes skutečné sokety nezjistí nic), `encounters-room.test.ts` (konec ve stejném kroku jako rána, výpadek ve špatnou
  chvíli, chyby databáze u odměny, údržba), záznamy `server-summit`, `server-summit-away`.
- `tools/sim-runner`: `guardian.test.ts`, invarianty `private_has_encounter`, `private_unseen`, `encounter_bounded` (`encounter-invariants.ts`).
- Testovací souboj a portály pro všechny balíčky: `withTestEncounter`, `withTestPortals` (`@ronnage/sim/testing`).
