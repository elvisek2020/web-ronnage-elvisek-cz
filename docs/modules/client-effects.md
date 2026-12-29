# Efekty akcí (`apps/client`)

> Část klienta, ne modul simulace (pravidla účinků dovedností jsou v [effects.md](effects.md)). Kód: `apps/client/src/render/fx/`,
> `apps/client/src/features/effects/`, vzhled: `content/visuals/effects.yaml` (schéma `packages/content-schema/src/effects.ts`).
> Souvisí s [client-skills.md](client-skills.md), [client-render-world.md](client-render-world.md) a [client-host.md](client-host.md).

## Účel

Ukázat, co se ve hře právě stalo: rána, kouzlo, úkol, cestovní kámen, kořist, smrt a návrat. Přání majitele z 25. 12. 2026: dosavadní
kroužky a kosočtverce vypadaly zastarale, „nemusí to být extra výbuch“. Efekty jen kreslí, co řekl server; nic z nich není pravidlo.

**Společná řeč:** runy, které se samy píší, světlo, které leží na zemi, a pár jisker s vlastním pohybem. Strážce bije ocelí a zemí (teplé
světlo, prach, úlomky, pláty štítu), runový mág píše tyrkysem kamenů a hází oheň. Život je zelený s listy, mráz má krystaly, maják a
slavnost jsou zlaté, nájezd rudý. Nic velkého nestojí před tvorem, světlo zmizí do vteřiny a jmenovky jsou vždy nad plátnem.

## Kdo co dělá

| Soubor                               | Co v něm je                                                                                                    |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `content/visuals/effects.yaml`       | všechna čísla: palety, podoby (`looks`), rodiny dovedností, dovednosti, okamžiky, velikost zásob               |
| `render/fx/action-effects.ts`        | `ActionEffects`: co se stalo → která podoba se zahraje. Jediné místo, které ví něco o hře                      |
| `render/fx/fx-stage.ts`              | `FxStage`: knihovna, `play`, `fly`, `begin`/`end`, `zone`                                                      |
| `render/fx/looks.ts`                 | podoby připravené k hraní, výběr podle dovednosti a rodiny, délka letu                                         |
| `render/fx/{marks,motes,ribbons}.ts` | tři shadery: značky na zemi, částice, stuhy; každý je jedno kreslicí volání                                    |
| `render/fx/pool.ts`                  | `FxPool`: místa v jedné vyrovnávací paměti, zapisuje se jen při začátku, pohyb počítá shader                   |
| `render/ground-marks/`               | ohlášené útoky, pasti a žhavá místa na zemi: vlastní vrstva, jeden mesh na plochu ([níž](#plochy-na-zemi-r21)) |
| `render/fx/runes.ts`                 | šestnáct vlastních znaků jako pole vzdáleností, textura vzniká v kódu                                          |
| `render/soft-ring.ts`                | tenké světlo místo plochého kruhu: vlastní postava, cíl, kořist, cíl cesty                                     |
| `render/atmosphere/night-lights.ts`  | `FLASH_LIGHTS`: dvě lampy noci půjčené na chvíli efektům                                                       |
| `features/effects/feature.ts`        | co jádro světu neříká: kdo koho čím udeřil, které účinky začaly, jak jde úkol                                  |

## Podoba (`looks`)

Podoba = paleta (`light`, `deep`, `matter`) a 1–8 vrstev:

- `mark` – na zemi: `flash`, `runes`, `plates`, `wave`, `cracks`, `frost`, `web`, `swirl`. Leží na terénu podle sítě 5 × 5 výšek.
- `motes` – částice: `glow`, `spark`, `rune`, `smoke`, `chip`, `leaf`, `glint`, `shell`, `bread`. `way: in` = sbíhají se do středu, `follow` = jdou s tělem.
  `way: across` = letí k druhému tělu podoby, která letí, obloukem podle `gravity`, a dopadne přesně na konci letu.
  `way: along` = rodí se podél čáry před sebou (`spread_m` od–do, `aside_m` do stran, `along_mps` jak rychle po ní běží).
- `ribbon` – stuha: `slash` (oblouk zbraně, drápy), `bolt` (let k cíli), `helix` (stoupá kolem těla), `pillar` (sloup světla).
- `light` – skutečné světlo, půjčené z lamp noci.

`solid` říká, jak moc vrstva zakrývá, co je za ní: čisté světlo (0) se na světlé trávě ztratí, barva drží až s krytím kolem 0,4. `rich: true` se na
`low` nekreslí. Podoba, která trvá (sesílání, cestování, účinek), drží vrstvy s `hold` a opakuje ty s `every_s`; `write_s: cast` se píše
přesně po dobu sesílání. Metry platí pro člověka, větší tělo má efekt větší (0,65–2,2×).

`pnpm content:check` hlídá, že každé jméno někam vede, že žádná podoba nezbývá a že jedna nezabere víc než čtvrtinu zásoby částic.

## Co kdy hraje

| Děj                        | Kdo to řekne                                                            | Podoba                                                               |
| -------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------- |
| obyčejná rána              | `showStrikes` (funkce `effects`), pak `showSwing`                       | `strike` + `hit`/`crit`; tvor `claws`; mág vždy `bolt` + `bolt_hit`  |
| dovednost                  | `showStrikes`, `showSwing`, `showSkillImpact`                           | `release` u toho, kdo ji použil, `fly`, `hit`, `heal`                |
| jed a léčení v čase        | `showStrikes` (`periodic`)                                              | `tick`                                                               |
| sesílání                   | `setCasting` (délka ze stavu postavy)                                   | `cast`                                                               |
| účinek začal a trvá        | zpráva `effects` → `showEffects`                                        | `gain` (jen `buff` a `hot`, rána má svůj obraz už od zásahu), `aura` |
| pavučina                   | `setRooted`                                                             | `rooted`                                                             |
| práce na předmětu úkolu    | `setUsing`                                                              | `using`                                                              |
| úkol přijatý, krok, počet  | zpráva `quest_update` → `showOwnMoment`                                 | `quest_accepted`, `quest_step`, `quest_count`                        |
| úkol hotový, úroveň        | `celebrate`, `showLevelUp`                                              | `quest_done` a `quest_done_second`; úroveň z téhož úkolu až po nich  |
| cestovní kámen             | `travel_state` → `setTravelling`; skok postavy; `playWaystoneAwakening` | `travel` + `travel_stone`, `arrive`, `awaken`                        |
| smrt a návrat              | změna `dead` ve stavu                                                   | `mob_death`, `player_death`, `revive`                                |
| kořist                     | `upsertLoot`, `removeLoot`                                              | `drop` (jen co právě padlo), `pickup` a `picked` v barvě vzácnosti   |
| truhla správce             | otevřené okno → `showMomentAt`                                          | `chest_open`                                                         |
| nájezdník přišel, popálení | nový tvor s `eventMob`; `showBurn`                                      | `raider_comes`, `burn`                                               |

| plocha na zemi udeří (R2.1) | `ground_mark_end` `landed` → `showMomentAt('skill.…')` | `land` dovednosti na místě plochy, i když v ní nikdo nestál |
| štít vzal ránu | `showStrikes` (`absorbed`) | `absorbed`, u každého v dohledu |
| rána skáče dál (R2.2) | víc událostí téže dovednosti v pořadí řetězu | `hop` od jednoho zasaženého k dalšímu, každý až po tom před ním |
| skok vzduchem (R2.2) | `blinked` → `showMomentAt` | `blink_out` tam, odkud zmizel, `blink_in` tam, kde stojí |
| poražený utekl (R2.2) | změna `dead`, `Body.smoke` | `smoke_out` tam, kam doběhl, místo `mob_death` |
| pravidlo za tlačítkem odpovědi (P6) | připsané k ráně a účinku (`answers/rule-signs.ts`) | `hop`, `tick`, `land` té dovednosti, tabulka v [client-answers.md](client-answers.md#pravidla-za-tlačítky-p6) |
| tvor dosesílal bez plochy (R2.2) | funkce `fights`, když to nikdo nepřerušil | `land` u něj (zvon, dech kouře) |

- **Cizí účinky** server říká jen o vybraném cíli. Funkce `effects` proto znamení bývalého cíle zhasne hned, jak hráč vybere někoho jiného nebo nikoho,
  a opožděný seznam bývalého cíle zahodí: konec jeho účinku by už nikdo neřekl.
- **Štít (R2.1)** server neposílá mezi účinky. Funkce `effects` ho k vlastním účinkům přidá sama (`FIGHTS.shield()`), takže má `gain` a `aura` jako
  každé jiné posílení. Rána, kterou vzal celou, se kreslí jako minutá: tělo se nerozsvítí, svítí jen štít.
- **Jeden rozmach, víc zasažených** (Rozmach): `release` hraje jednou, směrem do středu všech, které zasáhl.
- **`gain` u rány v čase (R2.2):** jed a oslabení začínají ranou, která je způsobila. Dovednost, která nikoho neudeří (Dusivý kouř), si v `skills` napíše vlastní `gain` a ten se zahraje.
- **Lidé mezi tvory (R2.2):** `Body.fightsWith` říká, že mají zbraň (`strike`), nebo házejí žhavé uhlíky (`foe_bolt`, `foe_bolt_hit`); drápy (`claws`) jen ostatní tvorové.
- **Zpátky do ruky (P6):** co má `hop` a rodinu `physical`, letí od posledního zasaženého zpět k tomu, kdo to hodil. Zasažený až skokem má menší vzhled `tick`, když ho dovednost má.
- **Pořadí:** rány kreslí funkce `strikes`, poslední z těch, které slyší `combat_events`, takže `ActionEffects` ví, čím kdo udeřil, dřív, než přijde `showSwing`.
- **Kdo střílí:** rozhoduje třída (`attack_anim: cast`, `PlayerFigures.shoots`), nikdy vzdálenost: mág vedle tvora nemá čím seknout a strážce, který
  dobíhá prchajícího, nemá čím střelit. Dovednost letí, kdykoli má `fly`.
- **Kdy rána dopadne:** `flight.contact_s` po začátku rozmachu (tehdy je zbraň v klipu před postavou, oblouky v YAML na to mají `delay_s`), střela
  po doletu (nejvýš `max_s`, zblízka také nejméně `contact_s`). Tělo se rozsvítí ve stejnou chvíli. Čísla
  a životy nečekají, let je na to dost krátký.
- **Záblesk těla** je teplé světlo, které hned slábne (`flashLevel`), ne bílá silueta.
- Smrt ukončí všechno, co na těle trvá (`died` → `forget`). Kořist, které vypršel čas, zmizí bez letu do něčí ruky (`LootFigures.expired`).
- Příjezd a oživení čekají, až svět nic nekryje. Kdo ožije jinde, vidí jen oživení.
- Kruhy jiných hráčů při okamžité dovednosti na sebe (Železná kůže) nejsou vidět: server je posílá jen o vlastní postavě a cíli.

## Cena

- Jeden efekt i sto efektů = nejvýš **tři kreslicí volání**, bez efektů žádné (`mesh.visible = false`, `update` skončí na první podmínce).
- Za hry nic nevzniká ani nezaniká: místa se při plné zásobě berou tomu, co končí nejdřív. Do karty jde jen změněný kus paměti.
- Shadery se přeloží za načítací obrazovkou (`RenderView.compile` projde i skryté meshe), počet světel se nemění, takže
  v boji se nic nepřekládá (změřeno). Totéž platí pro značky kořisti: `LootFigures` drží jeden neviditelný pár na zahřátí.
- Šum shaderů (`fxHash` v `fx/shared.ts`) se po 289 buňkách opakuje. Čas po něm běží celé hodiny a bez opakování by 32 bitů na zlomek nestačilo: plameny by ztuhly.
- Skutečná světla nejvýš dvě naráz a jen tam, kde má kvalita lampy (`nightLightPool`); nahradí nejvzdálenější lampy.
- Skrytá karta: zprávy chodí dál, efekty se jen přepisují a po návratu jsou dávno u konce.

| Kvalita          | Co se kreslí                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------- |
| `low`            | vrstvy bez `rich`, `few_motes` (35 %) částic, žádná světla                                                |
| `medium`, `high` | všechno; za post-processingem je světlo o trochu silnější (`GAIN`)                                        |
| omezený pohyb    | jako `medium`, ale 35 % částic, bez vln, spirál, otáčení a světelných záblesků (`prefers-reduced-motion`) |

### Měření

Boj deseti postav s deseti tvory (rány, sesílání, dovednosti), `medium`, 1180 × 820 px, dynamické rozlišení vypnuté, Mac mini M4, konec každého
snímku vynucený čtením z karty. Čas kolísá podle toho, co počítač dělá vedle, proto se běhy střídaly.

|                                      | Dřív          | Teď           |
| ------------------------------------ | ------------- | ------------- |
| snímek, průměr (čtyři běhy střídavě) | 6,3 až 6,6 ms | 6,4 až 6,6 ms |
| kreslicí volání, nejvíc / průměr     | 265 / 248     | 240 / 240     |
| výpočet efektů na snímek (25 na 25)  | –             | 0,02 ms       |
| nové překlady shaderů během boje     | 0             | 0             |

Boj 25 na 25 má 385 volání dřív a 337 teď; rozdíl v čase se v něm od kolísání nedá odlišit. Po 1500 efektech nezůstane obsazené žádné místo a počet
světel je stejný. Vyzkoušeno také: ztracený kontext WebGL, přepnutí kvality uprostřed sesílání, deset minut zpráv ve skryté kartě a odchod ze světa.

Na skutečném iPadu se neměřilo. Kolik stojí jednotlivé podoby na stránce jeho velikosti a proč se na tabletu nic nevypíná, je
v [client-touch.md](client-touch.md#rychlost) („Rychlost“).

## Jak přidat

- **Nová dovednost:** nic, hraje podobu své rodiny (`vfx`). Vlastní vzhled = řádek ve `skills` a případně nová podoba. Test hlídá, že každá
  dovednost obsahu svůj řádek má.
- **Kamínek společníka** (D2) nemá okamžik ani dovednost: podoby jmenuje nepovinné `pebble {fly, hit}` a hází ho vrstva, která není entitou (`render/fx/pebble.ts`, `throwThing(scene, …)`). Stejně letí i **buchta a bochník** (K1, nepovinné `food {bun, loaf}`).
- **Nový okamžik:** jméno do `FX_MOMENTS`, řádek v `moments`, volání `world.showOwnMoment(…)` nebo `showMomentAt(…)` z funkce.
- **Nový ohlášený útok:** plochu nakreslí vrstva sama podle tvaru; dovednost potřebuje jen `cast` (co se děje kolem tvora), `land` (co přijde, přes celou plochu)
  a malý `hit` (kdo v ní stál), v `content/audio.yaml` řádek ve `skills`.
- **Nové kreslení** (další `draw`): větev ve shaderu a jméno v poli `FX_MARKS`, `FX_MOTES` nebo `FX_RIBBONS`; pořadí v poli je číslo větve.
- Světlo samo na světlé dlažbě zmizí: písmo na zemi má proto pod sebou slabý stín (`dark`). Částice musí skončit dřív než její čtverec.
- Obláček (`smoke`) k zemi řídne podle výšky (`vHigh`), jinak by ho země uťala rovnou čarou.
- GLSL: `smoothstep` jen s rostoucími mezemi (opačné jsou podle normy nedefinované), pokles piš `1.0 - smoothstep(…)`.

## Plochy na zemi (R2.1)

`render/ground-marks/` ([R2 §6](../milestones/R2.md)): `layer.ts` (co tam leží a dohasíná), `net.ts` (síť po terénu), `material.ts` (vzhled), čísla `ground`
v `effects.yaml`. Na zemi leží po bodech asi 0,7 m od sebe, síť 5 × 5 výšek ostatních značek by čtrnáctimetrovou čáru v kopci zakopala.

**Jediné pravidlo: svítící okraj = ještě to platí.** Co udeřilo nebo bylo přerušeno, okraj nemá.

| Co leží na zemi                                  | Jak se pozná bez barvy                                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| ohlášený útok                                    | po okraji běží světlo, pruhy jdou ven (u čáry šipky), čelo výplně za sebou nechává žár, poslední pětina tepe              |
| – stojím v něm                                   | okraj se rozšíří a tepe (`danger_s`, s omezeným pohybem jen svítí); prvních pět ploch postavy navíc „Uhni!“ nad lištou    |
| – kruh s volným středem                          | klidná tyrkysová čára kolem místa, kam rána nedosáhne                                                                     |
| – jediné bezpečné místo vlastního souboje (R2.4) | sloup klidného světla vysoký 9 m (`ground.safe_column`), pruhy běží k němu a na okraji arény plocha končí (`arenaOf`)     |
| světlo pro přátele (R3, `ground.friends`)        | měkký okraj, nejjasnější u nohou, žádná čára, pruhy ani čelo; teplá bílá (`palettes.lantern`), vždy pod útoky             |
| past                                             | runový kruh, který se píše, dokud není natažená; pak otevřené čelisti a pomalý dech. Když sklapne, čelisti se zavřou      |
| žhavé místo                                      | uhlíky v tmavé kůře jako v kotli, nic se nehýbe ven                                                                       |
| přijde ze zdi (HN, `fromWall`)                   | čára se plní od svého středu na obě strany a pruhy jsou zuby, ne šipky podél ní; stojí na ní halapartny (`render/trials`) |
| udeří znovu (R2.2)                               | jako ohlášený útok v barvě třídy, čelo výplně obejde celou plochu mezi dvěma ranami; při každé ráně `land` dovednosti     |
| udeřilo                                          | záblesk přes celou plochu a 0,7 s spálená země, k tomu `land` dovednosti                                                  |
| přerušené, vypršelo                              | rozpadne se, nebo zhasne                                                                                                  |

- Oranžová = nepřítel, barva třídy = hráč. Třída, jejíž odstín je blíž než `apart_deg` k oranžové (strážce), má náhradní barvu `player`.
- Jedna plocha = jedno kreslicí volání, dohasínání je tentýž mesh. Na `low` je to stejné. Jen kreslí: kdo byl zasažený, říká server.
- **Plocha, která udeří víckrát (R2.2, druh `pulse`):** první úder je `landed` ohlášené plochy, pak přijde nová s `pulses`. Kdy udeří, ví klient z `nextInMs` a `everyMs` (`strikesOf`), poslední
  úder ukáže nejpozději s `over`. Co se stalo při skryté kartě, nedohání. Nikoho nevolá pryč, není to varování.
- Mrtvou postavu okraj z plochy nevolá. Co udeřilo, když byla karta skrytá, po návratu už nezazáří.
- **Změřeno** (1373 × 889, `medium`, Mac mini M4, deset bojujících, šest ploch naráz včetně kruhu 12 m): 6 volání, asi 0,2 ms grafiky za všechny (desetkrát
  přes sebe, aby to bylo vidět), 0,015 ms výpočtu na snímek.

### Kůra, hrouda a žár (V1)

„Kam to udeří, tam je pak bezpečno.“ ([V1](../milestones/V1.md) §7, [ADR 0096](../adr/0096-the-blow-makes-the-ground-safe.md)). Vrstva `GroundMarksLayer` je dává dvěma vlastním kresbám, ostatní plochy o nich nevědí.

| Co           | Soubor      | Jak se pozná bez barvy                                                                                                             |
| ------------ | ----------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| kůra         | `crusts.ts` | jediná plocha, která má výšku: tmavá deska z kamenných ker se studeným okrajem, stojí a nehýbe se. Svítí na ni slunce, vrhá stín   |
| kůra taje    | `crusts.ts` | praskne ve třech krocích (`crackStep`): vlasové pukliny, mezery se žárem, volné kry; pokaždé klesne a z okraje ubude               |
| hrouda       | `crusts.ts` | tatáž deska, která padá (0,45 s): malá, převrací se a **okraj dostane, až leží**. Co letí a svítí, by vypadalo jako rána           |
| žár se blíží | `flood.ts`  | břeh světla se plíží od kraje a zavírá se kolem **všech kůr**, dorazí k nim přesně ve chvíli úderu. Tmavá zem je, kde je ještě čas |
| žár          | `flood.ts`  | svítí všechno kromě kůr, nejjasnější tam, kde se jich dotýká. Když padá, vrací se k okraji                                         |

- **Nic bezpečného nikdy nehoří:** po ráně, která nechala kůru, zůstane jen záblesk 0,16 s (`CRUSTED_MS`), ne spálená zem; teplá země snu během souboje zmizí.
- Kreslené místo kůry nikde nepřesahuje to, které soudí server. Kdo na ní stojí, stojí na desce (`raised.ts`: `raisedAt` pro `players.ts` a `mobs.ts`), jinak by mu zakryla nohy a kruh.
- Rána, která padá na kůru, leží nad ní celá (`OVER_CRUSTS_M`) a říká „Uhni!“ jako vždy.
- Žár je jedna síť přes arénu a jedno volání, nejdál 20 m kolem postavy (`AROUND_M`). Kůra je jedno volání a jeden stín, nejvýš jich leží sedm (`MAX_CRUSTS` 8 v shaderu žáru). Na `low` chybí jen jemné
  čáry. Žádné nové světlo; oba materiály mají `mustBeSeen` a kreslí se jednou za clonou.
- Barvy jsou z `ground.safe` a `ground.patch`, rozměry desky a časy v souborech samých: patří k tvaru, který hlídá `layer.test.ts`.
- **„Na kůru!“** (`FightWords` v `fights/dodge-word.ts`, `ronnage.crust.v1.<id postavy>`) platí pro první tři žáry postavy, i když pod ní kůra dojde uprostřed žáru. Žár nikdy neříká „Uhni!“, kdo stojí na kůře,
  neslyší nic, a rána pod nohama má přednost. Štít, který vezme celou ránu, slovo nezakryje: žár trvá déle než on.
- Praskliny jsou slyšet (`step`, `shield_knock`, `stones_land`), hrouda při dopadu (`stones_land`). Klient tání **nepočítá**, jen kreslí, co řekl server (`crust.carriesMs`).

## Mělčiny (P2 až P5)

Voda není oheň: `word_*` je studená zeleň a bílá pěna, `vigil_*` bledé světlo lampy a sůl, sudy se rozpadnou na prkna, klepeto hází písek. Všechno jsou jen řádky `effects.yaml` a `audio.yaml`, zůstávají tři volání. Obraz kraje [client-shoals.md](client-shoals.md).

## Zkoušky (HN, PV1)

Prázdná zbroj hází jiskry a prach (`tin_*`, paleta `tin`), kamenný jelen úlomky (`stag_*`, paleta `hollow`), oheň nemá nikde ani jeden. Dopad lustru (`skill.nobody_lamp` `land`) hraje i tehdy, když pod ním nikdo není, vlna rámusu (`skill.stag_wave` `land`) z místa jelena přes celou arénu.
Kruh pod lustrem není plocha útoku a kreslí ho `render/trials/ring.ts` pod všemi plochami.

## Testy

`render/ground-marks/layer.test.ts` (síť drží celý tvar, okraj pod nohama, past, dohasínání, barva strážce, kůra, hrouda a břeh žáru), `fights/*.test.ts`, scény `client-fights` a `client-dream`. Pohledem `dream=` v [režimu fotografie](client-photo-mode.md).

`render/fx/pool.test.ts`, `fx-stage.test.ts` (tři volání, tisíc efektů nic nenechá, skrytá karta, kvalita, omezený pohyb, lampy, uvolnění),
`action-effects.test.ts` (co se kdy zahraje), `features/effects/feature.test.ts`, `tools/content-build/src/effects.test.ts` (nad skutečným YAML).
