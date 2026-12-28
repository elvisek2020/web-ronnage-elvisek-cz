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

Nový souboj téhož druhu = další `content/encounters/<jméno>.yaml` bez kódu, nejvýš 16 (`ENCOUNTER_LIMITS.maxEncounters`, tolik má klient id).

**HN, PV1 ([ADR 0103](../adr/0103-a-skin-that-opens.md), [spec](../milestones/HN-PV1.md)):** souboj smí mít vlastní pravidla, viz [Kůže, ticho, provazy](#kůže-ticho-provazy-hn-pv1). Souboj bez nich se nezměnil ani o událost.

## Závislosti

- `dependsOn`: `spatial`, `movement`, `presence`, `vitals`, `combat`, `effects`, `spawn`, `hazards`, `marks`, `skills`, `ai`, `rest`, `travel`, `progression` a `inventory` (HN, PV1: úroveň volajícího, lektvary), `party` (D1: začátek souboje hned ukončí „Srovnat krok“ a po jeho dobu ho nejde začít). Na něm stojí `quests`.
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
7. Po celý souboj ani jeden nedostane zdraví zpátky obcházením (`vitals.holdRegen`); lektvary a dovednosti léčí dál, i od druhých. **Výjimka je souboj, který lektvary počítá** (`draughts`): ten bojuje postava sama, viz „Kůže, ticho, provazy“.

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
nikdo se nesmí vrátit do plochy, která za okamžik udeří. **Výhodu z toho má, kdo umí spadnout přesně před každým dopadem:** plocha i vlna po hlučném tichu jsou pryč. Skript tak vyhrál strážce Hlásky ve dvaceti soubojích z dvaceti bez jediného uhnutí (14 až 20 výpadků po 1,5 s) a obě zkoušky také. Rukou to nikdo nedělá, brzda (konec souboje po několika výpadcích) je rozhodnutí majitele. `limit_s` běží i během čekání. Jed, který už v tvorovi je, působí dál. Platí to i pro spojení ztracené dřív, než
server start zpracoval (`mayFight`). Převzetí postavy jiným připojením souboj nepřeruší.

## Komponenty

| Komponenta       | Pole                                                                                                                                                                                                                                                   | Popis                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| `encounters.run` | `encounterId`, `characterId`, `fighter`, `startedMs`, `preludeEndsMs`, `phase`, `move`, `moveAtMs`, `movedMs`, `specialAtMs`, `turn`, `hurried`, `openUntilMs`, `silence`, `drops`, `slipsUntilMs`, `drunk`, `seq`, `awaySinceMs`, `result`, `endedMs` | Leží na tvorovi, zanikne s ním. `result` ≠ `null` = už je konec. |

## Příkazy

| Typ příkazu         | Payload                     | Zdroj                        | Chyby (`reason`) v pořadí kontrol                                                                                           |
| ------------------- | --------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `encounters.start`  | `{ id, staff?, siblings? }` | `encounter_start {id}` (1/s) | `invalid`, `unknown`, `dead`, `sitting`, `in_combat`, `too_far`, `too_low`, `running`, `not_needed`, `busy`, `account_busy` |
| `encounters.away`   | `{ entity, away }`          | jen server (actor `null`)    | `forbidden`, `invalid`                                                                                                      |
| `encounters.cancel` | `{ entity }`                | jen server (actor `null`)    | `forbidden`, `invalid`                                                                                                      |

`not_needed` = žádný běžící úkol ani zakázka nemá otevřený cíl `encounter` (říká to `quests` přes `registerEncounterNeed`), a vždy bot serveru. S `free_after` (R3) stačí mít dohraný ten úkol, nebo v něm k souboji dojít. `busy` = bojuje už
`max_running` postav. `account_busy` = bojují už dvě jiné postavy téhož účtu (`ENCOUNTER_LIMITS.maxPerAccount`, přes všechny souboje dohromady): jinak by jeden člověk
držel všech osm míst příběhového souboje a ostatní by kapitolu nedohráli. Simulace účty nezná, `siblings` spočítá server při každém startu (bojující i ty, kdo o začátek
právě žádají).

## Události

| Událost              | Payload                                                                  | Kdo poslouchá                                                                  |
| -------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `encounters.started` | `{entity, mob, encounterId}`                                             | server (`encounter_state`, metrika)                                            |
| `encounters.changed` | `{entity, mob, encounterId, phase}` (další fáze, nebo začal spěchat)     | server (`encounter_state`)                                                     |
| `encounters.told`    | `{entity, mob, encounterId, news}` (HN, PV1: co se stalo uprostřed fáze) | server (`encounter_state` s `news`), `quests` (`slipped` ukončí tah za provaz) |
| `encounters.ended`   | `{entity, mob, encounterId, characterId, result, phase, ms}`             | `quests` (jen `won`), server; pro souboj právě jednou                          |

Kvůli kůži, tichu a provazům poslouchá i `marks.ended`, `inventory.item_used` a `skills.{cast_started, cast_ended, approach_started, used}`. Sám poslouchá `vitals.died`, `movement.teleported` (kromě `blink`), `gm.teleported`, `presence.player_left` a `skills.cast_ended` (přerušení).

## Systémy

| Systém            | Fáze         | Pořadí | Co dělá                                                               |
| ----------------- | ------------ | ------ | --------------------------------------------------------------------- |
| `encounters.lead` | `pre_update` | 12     | jeden tick každého souboje; tam, kde za ostatní myslí `ai.think` (10) |

Náhoda: místo bezpečného kruhu má vlastní proud (seed, tick, id tvora). Rány házejí ze společného jako všechny ostatní.

## Server (`features/encounters/`)

- Vlastníkovi `encounter_state` na začátku, s každou fází, s každou novinkou (`news`), když začne spěchat, na konci a po každém `self`, dokud souboj běží. `encounter_rejected` na každý odmítnutý start.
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

## Kůže, ticho, provazy (HN, PV1)

Šest sloves v obsahu souboje, každé nepovinné; příklad a pole na drátě: [HN-PV1 §3 a §4](../milestones/HN-PV1.md). Kód `skin.ts`, `hush.ts`, `drops.ts`.

| Pole                                                       | Co dělá                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `skin {takes, opened}`                                     | projde jen `takes` každé rány, i jedu (`registerDamageFactor`). Otevřít ji umí ticho, ve kterém byl hráč tichý, a věc, která na tvora spadne: klekne (`kneel_s`), co sesílal, je pryč, a `opened.s` bere `opened.takes`. S `shuts_on_mark` ji každá plocha, která hráče zasáhne, hned zavře |
| `special.hush {fade_s, listen_s, forgive_s, rest_s, wave}` | `fade_s` tichne, `listen_s` tvor poslouchá. Od začátku stojí a nebije. Kdo byl tichý, otevře kůži, kdo ne, toho zasáhne `wave` a tvor pak `rest_s` nezačne žádný tah: hráč má čas přečíst si proč                                                                                           |
| `special.skill` s `from`                                   | plocha vyjde z těchto míst naráz (`strikeFrom` v [skills](skills.md)), bez sesílání. Tvor chodí a bije dál, ale jinou plochu ani ticho do dopadu nezačne. Kdo stojí ve dvou, dostane jednu ránu. Když by jednu nešlo opustit, vynechají se všechny                                          |
| `drops`                                                    | věci na provazech. Tah je `quest_use` s id provazu ([quests](quests.md)), po něm věc `fall_s` padá; stojí-li pod ní tvor (`r`), otevře se kůže a `skill` mu vezme podíl zdraví. Za `again_s` visí zase. Plocha, která hráče zasáhne, vezme provazy z rukou na `slips_s`                     |
| `draughts`                                                 | tolik lektvarů smí v souboji dolů, jakýchkoli. Další odmítne `inventory.use` (`draughts_spent`, `registerUseGate`) a zůstane v batohu. **A pomoc druhých nedorazí**, viz níž                                                                                                                |
| `level: caller`, `levels`                                  | úroveň, zdraví, útok a obrany z řádku úrovně toho, kdo začal; ostatní je ze šablony. Pod prvním řádkem `too_low`                                                                                                                                                                            |

**Co je hluk** (jen dokud `listensMs + forgive_s < teď < endsMs`, první hluk platí): vlastní cesta z kliknutí (`tap`), držená klávesa nebo páčka (`stick`), nová dovednost, i ta, za kterou by se teprve šlo (`skill`). Není to lektvar, jed, sesílání začaté dřív, útok ani ťuknutí na tvora.
`encounters.lead` běží po příkazech ticku a před pohybem, takže:

- chůzi, která tu už byla nebo přišla během odpuštění, zastaví dřív, než udělá krok; chůzi ke kořisti nebo k člověku zastavuje pořád a nikdy ji nepočítá. Rozběh (`dash`) a proud nechá;
- útok a chůze na dosah dovednosti čekají (`registerAttackHold` v [combat](combat.md)) a po tichu pokračují samy, i když byl hráč hlučný.

**Sám proti počítaným lektvarům** (`registerLoneGate`, dotaz `mayHelp` ve [vitals](vitals.md)): léčení, štít, posila, mana ani očista od jiné postavy k bojujícímu nedojde. Kdo na něj míří, dostane `fights_alone` (na drátě `invalid_target` s klíčem `error.target_fights_alone`),
plošná píseň nebo světlo ho jen vynechá. Mág, který jen léčil, by jinak byl tolik lektvarů, kolik je potřeba, a obě zkoušky vyhrál i ten, kdo ani jednou neuhnul. Ostatních šesti soubojů hry se to netýká.

**Po tahu za provaz bije postava dál** (`fightOn`), když má tvora pořád vybraného, ale **sama nikdy nevejde do plochy, která se ještě plní**: na dosah udeří hned, jinak počká jako po každém úkroku (`attackOnceClear` ve [skills](skills.md)). Cesta, která z toho vznikne, má číslo toho `quest_use` (`seq`),
takže platí i po převzetí jinou stránkou a po odmítnutém kliknutí.

**Výpadek spojení:** ticho a plochy ze zdí zmizí a nic po nich nepřijde, otevřená kůže, provazy i věc, která zrovna padá, počkají.

**„Nikdo“ (HN, spí):** obsah `content/{encounters,mobs}/nobody.yaml` a `skills/nobody_*.yaml`, texty `cs.nobody.yaml`, čísla a jejich důvody [HN-PV1 §9](../milestones/HN-PV1.md). Jestli je to dobrý souboj, říká na každé úrovni 16 až 23 `nobody.test.ts` v `tools/sim-runner`
(vyhrává jen ten, kdo uhýbá **a** tahá za provazy): měň obsah, ne pásma. Halapartny ze zdí hlídá `marks-fair.test.ts` z rohů sálu i odjinud; kdo změní jejich hloubku, sál nebo arénu, spustí ho.

**„Naslouchač“ (PV1, spí):** obsah `content/{encounters,mobs}/listener.yaml` a `skills/stag_*.yaml`, texty `cs.listener.yaml`, čísla a jejich důvody [HN-PV1 §10](../milestones/HN-PV1.md). Na každé úrovni 8 až 23 ho hlídá `listener.test.ts` v `tools/sim-runner`
(vyhrává jen ten, kdo uhýbá **a** v tichu dá ruce pryč), i to, že při odezvě do 300 ms není hlučný nikdo, kdo pustil včas. **Mága měř dvakrát, i s lektvary many:** se třemi se uzdraví skoro ze všeho a bez zkoušky vyhraje i ten, kdo neuhne ani jednou. Pomáhá na to jeho magická obrana a délka souboje, ne menší počet lektvarů.

Kdo přidá do souboje další pravidlo: stav do `encounters.run`, pohled do `encounterStateOf`, novinku do `SIM_ENCOUNTER_NEWS` i `ENCOUNTER_NEWS` a případ do `trials.test.ts`.

## Testy

- `trials.test.ts` (HN, PV1: všech šest sloves ve vymyšleném souboji `withTestTrial`), `tools/content-build/src/trials.test.ts` (oba skutečné souboje jako soubory nad skutečnou mapou a každé pravidlo kontroly jednou porušené), záznamy `server-trial`, `server-trial-away`, invariant `encounter_rules`.

Oba souboje mělčin (P3, P4) drží v tajnosti `apps/server/test/private-shoals.test.ts` se skutečnými tvory a dovednostmi: každá rána každé fáze, výhra a soused, který neuslyší nic. Obě zkoušky (HN, PV1) jsou tam také, s provazem v každé fázi, tichem a halapartnami. Přidáš-li další souboj, přidej ho do `PLACES`.

- `crust.test.ts` (V1: kůry, žár, hroudy a spící souboj ve vymyšleném snu `withTestDream`).
- `encounters.test.ts` (pořadí kontrol, fáze, tah, přerušení, dech, spěch, všechny konce, výpadek), `aoi/private.test.ts` (kdo koho najde), `travel.test.ts` (portály).
- `apps/server/test/private.test.ts` (druhý klient přes skutečné sokety nezjistí nic), `encounters-room.test.ts` (konec ve stejném kroku jako rána, výpadek ve špatnou
  chvíli, chyby databáze u odměny, údržba), záznamy `server-summit`, `server-summit-away`.
- `tools/sim-runner`: `guardian.test.ts`, invarianty `private_has_encounter`, `private_unseen`, `encounter_bounded` (`encounter-invariants.ts`).
- Testovací souboj a portály pro všechny balíčky: `withTestEncounter`, `withTestPortals` (`@ronnage/sim/testing`).
