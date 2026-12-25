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

| Soubor                               | Co v něm je                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `content/visuals/effects.yaml`       | všechna čísla: palety, podoby (`looks`), rodiny dovedností, dovednosti, okamžiky, velikost zásob |
| `render/fx/action-effects.ts`        | `ActionEffects`: co se stalo → která podoba se zahraje. Jediné místo, které ví něco o hře        |
| `render/fx/fx-stage.ts`              | `FxStage`: knihovna, `play`, `fly`, `begin`/`end`, `zone`                                        |
| `render/fx/looks.ts`                 | podoby připravené k hraní, výběr podle dovednosti a rodiny, délka letu                           |
| `render/fx/{marks,motes,ribbons}.ts` | tři shadery: značky na zemi, částice, stuhy; každý je jedno kreslicí volání                      |
| `render/fx/pool.ts`                  | `FxPool`: místa v jedné vyrovnávací paměti, zapisuje se jen při začátku, pohyb počítá shader     |
| `render/fx/runes.ts`                 | šestnáct vlastních znaků jako pole vzdáleností, textura vzniká v kódu                            |
| `render/soft-ring.ts`                | tenké světlo místo plochého kruhu: vlastní postava, cíl, kořist, cíl cesty                       |
| `render/atmosphere/night-lights.ts`  | `FLASH_LIGHTS`: dvě lampy noci půjčené na chvíli efektům                                         |
| `features/effects/feature.ts`        | co jádro světu neříká: kdo koho čím udeřil, které účinky začaly, jak jde úkol                    |

## Podoba (`looks`)

Podoba = paleta (`light`, `deep`, `matter`) a 1–8 vrstev:

- `mark` – na zemi: `flash`, `runes`, `plates`, `wave`, `cracks`, `frost`, `web`, `swirl`. Leží na terénu podle sítě 5 × 5 výšek.
- `motes` – částice: `glow`, `spark`, `rune`, `smoke`, `chip`, `leaf`, `glint`, `shell`. `way: in` = sbíhají se do středu, `follow` = jdou s tělem.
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

- **Pořadí:** `host.hear('combat_events')` běží před kreslením ran v `app.ts`, takže `ActionEffects` ví, čím kdo udeřil, dřív, než přijde `showSwing`.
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
- **Nový okamžik:** jméno do `FX_MOMENTS`, řádek v `moments`, volání `world.showOwnMoment(…)` nebo `showMomentAt(…)` z funkce.
- **Oznámený útok na zemi (R2):** `FxStage.zone(tvar, místo, barvy, teď, za jak dlouho se naplní)`; tvary `circle`, `cone`, `line`, `ring`. Plní se od
  zdroje, má pruhy a světlý okraj, nehýbe se a kreslí se i na `low`. Zatím ho nic nevolá.
- **Nové kreslení** (další `draw`): větev ve shaderu a jméno v poli `FX_MARKS`, `FX_MOTES` nebo `FX_RIBBONS`; pořadí v poli je číslo větve.
- Světlo samo na světlé dlažbě zmizí: písmo na zemi má proto pod sebou slabý stín (`dark`). Částice musí skončit dřív než její čtverec.
- GLSL: `smoothstep` jen s rostoucími mezemi (opačné jsou podle normy nedefinované), pokles piš `1.0 - smoothstep(…)`.

## Testy

`render/fx/pool.test.ts`, `fx-stage.test.ts` (tři volání, tisíc efektů nic nenechá, skrytá karta, kvalita, omezený pohyb, lampy, uvolnění),
`action-effects.test.ts` (co se kdy zahraje), `features/effects/feature.test.ts`, `tools/content-build/src/effects.test.ts` (nad skutečným YAML).
