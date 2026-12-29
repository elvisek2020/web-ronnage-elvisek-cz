# Společník (`companions`)

Stav: **vzhůru** (`balance.companions.enabled: true`; `false` ho uspí a hra je bez něj). Má ho každý, kdo dohrál jeho úkol, i host. Rozhodnutí [ADR 0100](../adr/0100-a-companion-is-nobodys-enemy.md) a [ADR 0104](../adr/0104-one-helper-at-a-time.md) (jídlo), pravidla, kontrakty a kdo co dělá:
[D2](../milestones/D2.md). Co je vidět a co říká, popisuje klient (`features/sidekick`).

## Účel

Toník jde s tím, kdo hraje sám. Nebije a nikdo nebije jeho: mluví, varuje, hodí kamínek po tvorovi a buchtu příteli, přinese jeho kořist a někam odmítne jít. Modul drží, kdo koho má, kde společník stojí a co dělá.
Nic neukládá, hotový je jen úkol `quest.somebody_along`.

## Pravidla, která nesmí nikdo porušit

- **Není `Mob` a není ve stavu místnosti.** Vidí ho jen jeho přítel (`Private`, zprávy `companion_*` jen jemu). Kdo by ho chtěl ukázat ostatním, mění ADR 0100.
- **Nebije, nebere rány a nemá zásluhu.** Léčí jen jídlem a jen podle `helpNow` (níže). Kamínek je `applyEffect` bez zdroje, **není to ochromení** (`halts`), takže nikomu nic neotevře, nevrátí ani nevezme, a nikdy nemíří na silného tvora, soukromý souboj, invazi ani řetěz.
- **Nic nevlastní.** Kořist přítele sebere tatáž transakce jako automatické sbírání; cizí ani volnou nikdy.
- **Ve spánku je hra dnešní**, do posledního řádku záznamů. Ptej se `activeCompanions(content)`, v klientovi `bakedCompanionGuide()`, nikdy `enabled`.
- **Bot společníka nemá** a jeho úkol nebere (`withoutCompanions` v `apps/bots/src/rare.ts`).
- Co říká, vybírá klient. Žádná zpráva nenese text.
- V modulu není náhoda. Tytéž příkazy dají tytéž kroky.

## Příkazy, události, systém

| Příkaz             | Kdo                 | Co                                                                                                                             |
| ------------------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `companions.order` | zpráva `companion`  | `{do: whistle \| wait \| come \| home}`; odmítnutí v pořadí `COMPANIONS_ERRORS`, každé má právě jednu `companions.rejected`    |
| `companions.away`  | jen server (`null`) | `{entity, away}`: spojení přítele vypadlo, nebo je zpátky. Do té doby společník stojí, nic nehází a nenosí a na cestu nedorazí |
| `companions.leave` | jen server (`null`) | `{entity}`: bojové setrvání nebo údržba, je hned pryč                                                                          |

`companions.changed {owner, reason?, lost?}` (zeptej se znovu `companionOf`; `lost` = nedošel, aniž by přítel cestoval), `companions.pebble {owner, entity, target}`, `companions.food {owner, entity, kind: bun | loaf, amount}`, `companions.brought {owner, loot}` (jen když věc opravdu skončila v batohu přítele a sebral ji pomocník; nárok, který selhal, se zapomene s dalším), `companions.rejected`.

Systém `companions.lead` (`pre_update` 14, za `encounters.lead`): vzestupně podle entity přítele. Vidí tedy souboje téhož ticku a `movement.advance` ho v něm už vede.

## Jak jde

- **Vlastní mřížka** (`ground.ts`): kopie mřížky zóny, kde je zavřená žhavá zem, všechno z `refuses` i s `waits_off_m` kolem a ve druhé kopii i stružky, dokud tečou (`seaNowIn(…).flow`). Hledání ji dostane jako `PlanMoveOptions.grid`, takže zavřené je
  pro něj zeď, ne cena, a žádná cesta tudy nevede. Když se stružky rozběhnou, cesta skončí; stojí-li v jedné, přijde pěšky. Mřížky se staví při startu místnosti (`prepareCompanions`), dohromady asi 16 MB.
- **Za přítelem** (`follow.ts`): vyrazí za `far_m`, zastaví na `near_m`, jen když na něj vidí. Míří tam, kde přítel bude za 0,8 s. Tempo je tempo přítele: těsně za ním pomaleji, dál až × `catch_up`, a když zůstal za `far_m`, běží, i když přítel jde.
- **Hledání je vzácné:** nejvýš jednou za 0,5 s, jen když se cíl pohnul o víc než 2 m, nejvýš 60 m. Třikrát po sobě odmítnuté = `on_foot`. Stojí-li přítel na zavřené zemi, čeká na kraji.
- **Od své lavice vstane hned:** kdo zapíská do 20 m od jeho domova, odkud se k němu dá dojít, vidí ho vyjít odtamtud (`leaveHome`), nálada je rovnou `with`. Jinak `comes` a `late_s`.
- **Objeví se** (`placeBehind`) co nejdál za zády přítele do 20 m, jen na zemi, která s jeho místem souvisí. Není-li kolem nic otevřeného, zkouší to dál a zůstává `comes`.
- **Pěšky** (`on_foot`, za `late_s`) přijde po kameni, oblouku, člunu, přesunu správou, oživení (`movement.teleported` mimo `blink`, `gm.teleported`, `vitals.respawned`), po svezení (počítá se od jeho konce) a když je dál než `lost_m`. Platí to i pro toho, kdo kamenem **odejde** z odmítnuté země.
- **Odmítnutá zem:** `stays_out` stojí, kde byl. Zpátky je, až když je přítel o `far_m` za hranicí, aby chůze po kraji nespouštěla jednu hlášku za druhou. Přijde-li přítel na takovou zem kamenem zdaleka, nebo společník ještě nedorazil, je `stays_out` **bez místa**
  (`companion_body` null) a objeví se, až přítel vyjde.
- **Z plochy na zemi odejde** (`stepAside`): každou, která je nakreslená pro jeho přítele a leží pod ním, si prohlédne jednou, vyjde nejkratší cestou 0,6 m za okraj a stojí venku, dokud trvá. Rána by mu nic neudělala, ale kdo volá „Uhni!“, nesmí v ní sám stát.
- **Místo v zóně** (`max_in_zone`): když jsou všechna obsazená, dostane ho další na úkor toho, jehož přítel nejdéle nic nedělá (stojí, leží, vypadlo mu spojení), nejméně `idle_s`. Teprve když takový není, přijde `full`.
- **Soukromý souboj:** odejde `waits_off_m` od středu arény, když to jde, a nic nedělá.

## S družinou

Dva si vystačí ([ADR 0100](../adr/0100-a-companion-is-nobodys-enemy.md), bod 8). Modul se s každou myšlenkou zeptá svazku ([party.md](party.md)), kolik členů je právě ve hře.

| Co se stane                                      | Toník                                                                                                                                          |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| druhý člen řekne „ano“ (v tomtéž ticku)          | jde domů (`company`), zapískání se odmítne `company`                                                                                           |
| členovi vypadne spojení, dokud se čeká na návrat | zůstává doma, člen je pořád ve hře                                                                                                             |
| člen odejde ze hry, jeho místo ve svazku čeká    | přítel hraje sám a smí zapískat; Toník se nevrátí sám od sebe                                                                                  |
| člen se vrátí                                    | jde zase domů                                                                                                                                  |
| svazek skončí                                    | jde ho zavolat                                                                                                                                 |
| „Srovnat krok“, „Sejít se“                       | jen s někým, kdo je ve hře, takže Toník sedí doma. Poslední vteřiny kroku, když kamarád odešel, i skok kamenem berou stejně jako kdykoli jindy |

## Kamínek (`pebble.ts`) a sbírání

- Přítel pod `below_hp`, tvor na něj útočí (`AutoAttack`), je do `range_m` od společníka, vidí na něj, není silný, soukromý ani z události a neodpočívá od posledního ochromení. **Tvora uprostřed sesílání nechá být:** zastavení sesílání neukončí, kamínek by přišel nazmar.
  Zastaví ho na `stagger_s`: nejde, nebije (`delaySwing`) a nezačne dovednost, ale pro ostatní to **není ochromení**: neotevře dorážecí ránu, nevrátí nikomu přebíjení a po něm smí hned přijít skutečné přerušení. Čas dalšího drží modul podle postavy i po odchodu.
- Účinek je `untold` ([effects.md](effects.md)): ani přítel ho ve zprávě `effects` nedostane, má `companion_pebble`.
- Sbírání je druhý střed automatického sbírání ([loot.md](loot.md), „Pomocník“). Chodí jen pro to, co přítel sám nedosáhne, leží na otevřené zemi a vejde se do batohu, a jen když přítel stojí a má sbírání zapnuté. Kam se nedostane, to nechá, dokud se přítel nepohne.

## Jídlo (`food.ts`, K1)

Komu, kdy a kolik, rozhoduje čistá `helpNow` v `@ronnage/shared` (`helping.ts`), čísla má `balance.companions.food` (nepovinné; bez něj hází jen kamínky).

| Co      | Vrátí                    | Kdy                           | Nejvýš jednou za |
| ------- | ------------------------ | ----------------------------- | ---------------- |
| buchta  | 8 %                      | pod 80 %, jen proti obyčejným | 10 s             |
| bochník | 30 %, vedle silného 15 % | pod 40 %                      | 60 s             |

- **Jen tomu, kdo něco dělá:** vlastní rána (i minutá), začaté sesílání nebo použitá dovednost v posledních `deed_s` 6 s (`Walk.deedAtMs`). Schytaná rána ani jed se nepočítají.
- **Jen když proti němu něco živého bojuje:** tvor, který na něj útočí, nebo si s ním v posledních 8 s vyměnil ránu (`foesOf` z `vitals`). Je-li mezi nimi jediný silný, platí pravidla silného.
- Jde s ním (`with`), má ho do `range_m` a vidí na něj. Pod kým hoří zem (`burningOn`), ten musí nejdřív ven.
- **Jedna věc naráz:** po každém hodu má vteřinu plnou ruku. Bochník jde první, kamínek za ním.
- **Jen kouká (`Walk.watches`):** vlastní souboj (`encounterStateOf`, `Private`) nebo tvorové události. Drží to až do konce boje, aby mezi dvěma vlnami nezačal házet. Každá změna je `companions.changed` bez důvodu a `CompanionView.watches`.
- Léčení je `applyHeal(…, null)`: ani zásluha, ani prsty družiny, ani body události. Čas dalšího drží modul podle postavy i po odchodu (`CompanionsState.given`), stejně jako kamínek.
- **Další pomocník** (pes) se přidá do `helpers` téže funkce: čekání a strop jsou společné a střídají se.

**Změřeno** (29. 12. 2026, skutečný obsah, skript lovce ve výbavě z obchodu, tři loviště po třech hodinách; ulovených proti témuž lovci bez Toníka, nejhorší až nejlepší loviště):

| Úroveň                          | 6          | 10         | 15         | 20         | 23         |
| ------------------------------- | ---------- | ---------- | ---------- | ---------- | ---------- |
| strážce, ulovených (%)          | 0 až + 1   | − 1 až + 1 | 0 až + 2   | 0 až + 2   | − 1 až 0   |
| mág, ulovených (%)              | + 1 až + 2 | 0 až + 2   | − 5 až + 1 | − 1 až + 1 | − 3 až + 2 |
| strážce, lektvarů za hodinu     | 5 → 4      | 11 → 7     | 11 → 6     | 11 → 4     | 209 → 143  |
| buchet za hodinu, strážce / mág | 58 / 126   | 93 / 167   | 121 / 164  | 131 / 181  | 285 / 183  |

- **Bouřný tur** (20, 22 a 23, 60 soubojů na políčko, dva lektvary): sám 0 až 3 % výher, s Toníkem totéž. Jeden až tři dunoví býci: výhra vždy, i bez něj, a stejně dlouho.
- **Pan domácí** (otevřený svět, 40 soubojů na políčko): kdo uhýbá ze čtyř ploch z pěti, vyhraje v nejlepší sadě vždy tak i tak. Strážce ve výstroji z obchodu, který uhne jen ze dvou třetin, na 20. úrovni 50krát ze sta místo 32krát, na 23. 68krát místo 57krát.
- **Odložená postava:** kdo jen stojí, padne za tutéž dobu a nedostane nic. Strážce, který stojí a sám vrací rány, na 20. úrovni častěji přežije hodinu (7krát z 9 místo jednou), ale uloví za ni nejvýš osm tvorů i na nejlepším místě loviště: vracejí se jinam.

## Server (`apps/server/src/features/companions`)

`ZoneCompanions`: `companion_state` nejvýš jednou za krok (poslední důvod), za ním `companion_pebble`, `companion_food` a `companion_brought` (vždy až po `inventory_delta`), na konci kroku `companion_body` (centimetry a setiny radiánu), jen když se změnilo. Po každém `self` obojí znovu; `own: null` jen tam. `quest_log` se čte až po `self`, proto přijde první
`home` o krok později. `companions.away` a `companions.leave` se zařadí každému, kdo společníka mít smí, i když sedí doma: zapískání může čekat ve frontě před nimi. Metriky `metrics/companions.ts`, řada „Společník (D2)“ v Grafaně. Hodně `ronnage_companion_lost_total` = někde uvázne.

## Obsah

| Kde                                                | Co                                                                                                                                 |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `balance.companions`                               | čísla: vzdálenosti, kamínek, jídlo, sbírání, mluvení; `enabled` je jediný vypínač                                                  |
| `content/companions/tonik.yaml`                    | člověk, rozhovor, domov, úkol, kam nechodí (`refuses`) a hlášky (`lines`)                                                          |
| `content/i18n/cs.tonik.yaml`, `tonik-i18n-keys.ts` | všechny jeho texty; hláška má klíč `companion_line.tonik.<id>` a nejvýš 90 znaků                                                   |
| `tools/content-build/src/companions.ts`            | `wakeCompanions` (vzhůru: části souboru přijdou na konec lidí, rozhovorů, zóny a úkolů) a `checkCompanions` (kontrola i ve spánku) |

**Nová hláška** = řádek v `lines` a text. Vzhůru jich musí být aspoň sto, z toho šedesát pro kterékoli místo (`on: any`), jinak ho `content:check` neprobudí.
Před 7. kapitolou jen „u ohně“, slovo Popeláři mu nepatří (`when: {quest_done: …}`).

## Kdo se ho ptá

| Funkce                                | K čemu                                                                                                                                                                    |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `companionOf(world, characterId)`     | pohled, i když sedí doma; null = nikdo                                                                                                                                    |
| `companionsOut(world)`                | všichni na cestě, `entity` null = není vidět                                                                                                                              |
| `registerCompany(world, has)`         | háček družiny, zapojuje ho vlastní `subscribe` modulu: s druhým členem ve hře jde domů (níže)                                                                             |
| `registerElsewhere` (`npc`)           | pro svého přítele nesedí doma, dokud je na cestě; otevřený rozhovor s ním zapískání zavře                                                                                 |
| `withCompanionsAwake` (`sim/testing`) | obsah s probuzeným společníkem i bez sta hlášek, pro testy a `sim:run -- --companions <n>`; vzhůru už je, tak jen změní pravidla; `withTestCompanion` ho dá do zkušebního |

## Testy

`companions.test.ts` v modulu (příkazy, cesta, kamínek, jídlo, sbírání), `helping.test.ts` v `@ronnage/shared` (kdo pomáhá), v `tools/sim-runner` `companion.test.ts` (tisíc náhodných cest po skutečné mapě a mělčiny s tekoucími stružkami) , `companion-gate.test.ts` (co je jeho pomoc za hodinu lovu na 6 až 23, nejvýš + 15 %) a `companion-food.test.ts` (odložená postava, Bouřný tur, dva kamarádi), na serveru
`companion-private.test.ts` (druhý klient se nedozví nic) a záznamy `server-companion*`, v content-build `companions.test.ts`, v klientovi `friend-column.test.ts` a testy `sidekick`.
