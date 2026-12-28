# Vlastní souboj v klientovi (`apps/client`, R2.4)

> Souboj, který patří jedné postavě: ohniště na vrcholu Hlásky, strážce, který zůstal, a konec 7. kapitoly. Pravidla drží modul simulace `encounters`, rozhraní
> [R2.md](../milestones/R2.md) §24 a §27.3. Strážce je obyčejný tvor (`MobState`), jeho rány běžné zprávy a plochy na zemi ([client-effects.md](client-effects.md)).

## Účel

Hráč má vidět tři věci: **kam si stoupnout, kdy ho přerušit a jak daleko ještě je do konce.** Ostatní na vrcholu mají vidět, že vedle nich někdo bojuje, i když jeho strážce nevidí.

## Soubory (`apps/client/src/`)

| Oblast         | Soubor                                                                                                                                              |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stav           | `encounters/encounter-store.ts` (`ENCOUNTERS`), `wanted.ts` (`isWanted`: chce ho běžící úkol, `isOver`: už byl propuštěn, `waitsForThings`)         |
| Zapojení       | `features/encounters/feature.ts`                                                                                                                    |
| Pruh           | `ui/encounter-banner-model.ts` (čistý), `encounter-banner.ts`, `styles/encounters.css`                                                              |
| Ohniště, aréna | `render/encounters/{layer,flames,shimmer}.ts`, model `keepers_bowl` v `render/quest-models.ts`                                                      |
| Oheň v těle    | `render/figures/ember-state.ts` (kdo co říká), `ember-body.ts` (shader), `person-mob-figure.ts` (`defeat: fade`)                                    |
| Plochy a sloup | `render/ground-marks/{layer,material,column}.ts` (`arenaOf`)                                                                                        |
| Výkřiky        | `voice/shouts.ts` – `callOfFight`, říká je `features/people`                                                                                        |
| Poslední list  | `ui/quests/completion.ts` (`FINALES`), okamžik `finale` v `quests/moment-queue.ts`                                                                  |
| Texty a čísla  | `cs.summit-ui.yaml` (`ui.encounter.*`, `ui.finale.*`), `effects.yaml` (`skill.kept_*`, `flame_*`, `safe_column`), `characters.yaml` (`people.fade`) |

## Ohniště

Oheň v míse říká stav velikostí: `low` pár jazyků, `calling` vysoký plamen a jmenovka „Podívej se do ohně“, `empty` jen žár (oheň teď chodí po aréně), `quiet` klidný tyrkysový, když byl
strážce propuštěn. Dokud je úkolový deník na chvíli zavřený, nechá si podobu, kterou měl. `F` jen na dosah, klik a ťuknutí postavu nejdřív dovedou (`SpotVisit`), pak odejde `encounter_start {id}` nejvýš jednou za 1,1 s. Táborák mapy na témže místě se nekreslí.

## Strážce

- **Je připravený, než ho kdo zavolá** (`WorldView.expectPeople`, [client-render-world.md](client-render-world.md#bez-zaseknutí-26-12-2026)): jakmile úkol chce ohniště a postava je do 90 m od něj, tedy ještě pod
  obloukem, vyrobí se jeho tělo mimo obraz. U ohniště, které volá, leží do 12 m i lem arény, jen bez plamenů. Po konci se zapomene.

- **Vstává z ohně** 2,6 s od nohou nahoru, nejdřív na kolenou. Kdo se vrátí do svého souboje, najde ho stát: co přijde hned po `self`, není novinka.
- **Žhne podle fáze** (`heat` 0, ½, 1): prasklin přibývá, jsou světlejší a dýchají rychleji. Kolem něj stoupají prameny ohně, aby byl k nalezení i mezi plochami.
- **Přerušené přiložení** ho srazí na kolena, dokud platí ochromení (`effects` se `stagger`; bez nich 3 s). Na `low`, kde animace nejsou, se sníží jako sedící postava.
- **Konec:** poklekne, řekne „Už neunesu dříví.“, zhasne od nohou nahoru a zbude jedna tyrkysová jiskra. Teprve s ní přijde oznámení, aby nezakrylo jeho slova. Nikde nestojí, že by
  někdo umřel; rámeček cíle říká „Zhasl jako oheň“. Po zhasnutí na jeho místě není na co kliknout.
- **Do té doby je ohniště prázdné** a Eliášovy věci do něj vložit nejde (`holdBowl`, čte ho `quest-objects.ts`): jmenovka „Vlož Eliášovy věci do ohniště“ by jinak stála přes jeho poslední slova,
  protože často klečí hned vedle.
- **Pod ním svítí zem** (nesené světlo `registerCarriedLight`, od soumraku do úsvitu), s každou fází víc.
- **Výkřiky mají svůj okamžik**, nerozhoduje náhoda ani pauza: začátek „Kdo je tam dole?“, 2. fáze „Ještě jedno poleno.“, poslední „Zůstaň. Je tu teplo.“, zrychlení a přerušení „Nesmí zhasnout.“.
  Poslední slova utnou i to předchozí. Kdo se vrátí do svého souboje, první otázku podruhé neuslyší.

## Kam si stoupnout

- Plochy vlastního strážce končí na okraji arény, i když jejich dosah je větší: mimo ni nikoho nezraní a po skále by se rozlévaly nesmyslně.
- **Poslední výdech:** na jediném bezpečném místě stojí sloup klidného světla, vidět je přes celou arénu, na každé kvalitě stejný. Pruhy po zemi běží směrem k němu. Bezpečné místo je jediné
  bez pruhů, takže platí i v odstínech šedi (ověřeno na obrázcích pro protanopii, deuteranopii, tritanopii i úplnou barvoslepost).
- Okraj arény lemují nízké plameny, které vyrostou tam, kde se k nim postava blíží: za nimi souboj končí (`left`). S fázemi jsou vyšší a teplejší, a když strážce vstane, změní fázi nebo zrychlí,
  vyšlehnou na chvíli kolem dokola (`setArena(id, heat, news)`).

## Pruh

Stojí na místě pruhu událostí (`EVENT_BANNER_PLACE`, atribut `data-encounter`), ty se do konce souboje schovají a hned po něm zase ukážou. Místo pod ním má stejnou výšku, rámeček cíle se proto
nehne. Fáze říkají tři body: plný = za ním, hořící = teď, prázdný = čeká. Pod nimi je vždy jen **jedna** věta, v tomhle pořadí: „Vstává z ohně…“ → „Přeruš ho!“ (běží jeho zlaté sesílání) →
čas v poslední minutě → oheň zesílil → co v téhle fázi pomáhá. Čtečka dostane každou změnu zvlášť, sekundy poslední minuty ne.
Slova strážce, který stojí daleko na severu, se pod pruh posunou (`downFrom` v `render/shout-bubbles.ts`), nikdy nejsou napůl za ním.

## Ostatní bojující

Koho server vyjmenuje v `encounter_fighters`, kolem toho stoupají tyrkysové prameny a u nohou má kruh. Všichni dohromady jedno volání, nikdo = nic.

## Světlo na vrcholu

Vzduch `summit` (`Atmosphere.setAir`) dá aréně od soumraku do úsvitu teplé světlo, aby byly plochy čitelné; končí 8 m za jejím okrajem, výhled do kraje zůstává. Souboj s ním hraje dál:

- `guardian`: dokud vlastní souboj běží, nebe se nad arénou zavírá, s každou fází víc (`strength` 0,45 až 1), i v poledne. Vidí to jen ten, kdo bojuje.
- `released`: kdo strážce propustil, má nahoře nejčistší vzduch v kraji. Zakázka oheň zase rozhoří, po ní se vyčistí znovu.
- **Maják nad arénou** hoří oranžově, dokud on přikládá, a znovu vzplane tyrkysově, až je ohniště klidné (`setBeacon`; po každé změně deníku ho rozsvěcí i `quest-world.ts`, proto se to
  říká znovu). Kamera létá nahoře hned vedle věže, proto jeho záře do 30 m od ní slábne a zblízka zmizí (`BEACON_GLOW_FROM_M`), jinak ležela přes celý obraz.

## Chvíle, kdy je konec

Souboj nekončí poslední ranou, ale tím, co přijde po ní. Dokud běžící úkol chce do ohniště něco vložit (`waitsForThings`), má mísa po strážci jen žár (`empty`). Teprve pak se před očima
postavy utiší: tyrkysový sloup ohně (`EncounterStage.release`, 6 s), lem vyšlehne tyrkysově, runy, zvuk oblouku, maják a čistý vzduch, a k tomu věta „Hrnek praskl…“ (i v deníku). Kamera se na 8,5 s skloní k ohništi a odpoví všechny kameny kraje (`QUEST_MOMENTS.hlaska_bowl` v `render/quest-world.ts`), kterákoli klávesa pohled vrátí.
Po zakázce, kde se nic nevkládá, přijde totéž bez věty hned s jiskrou. Kdo se vrátí později, najde klid bez oslavy.

## Konec 7. kapitoly

Odevzdáním se rozhovor s Ignácem zavře (`endTalk`): věnec i list tak stojí nad světem, ne nad řádky zakázek, a kdo ho osloví znovu, uslyší nová slova. Bez otevřeného okna je list velký.

Po věnci za `quest.last_ember` přijde na 11 s **poslední list Eliáše** („Kdo přikládal“). Pruh „Kapitola dokončena“ tahle kapitola už nikdy neukáže: kdo ji dohrál v R2.2, viděl ho, a klient neví kdo.
Další příběh s vlastním koncem = řádek ve `FINALES` a čtyři texty.

## Výpadek a pořadí

Každé `self` stav zapomene, server běžící souboj řekne znovu: `EncounterStore` ho do 2,5 s hlásí jako `told`, ne jako `began`. Plochy přijdou **před** ním, proto je vrstva ploch položí
ještě jednou, jakmile arénu zná; bez toho by poslední výdech po výpadku neměl sloup. Funkce stojí **před** `fights`, `people` a `strikes`, protože se ptají jí; sama se na `FIGHTS` ptá až za běhu světa.

## Souboje u staré lampy (R3.2)

`object.model: old_lamp` není ohniště: mísu ani klik tu nemá, kartu vlastní funkce `lamp` a slova, lem i zvuky jsou jiné ([client-answers.md](client-answers.md#karta-u-staré-lampy-r32)).

## Kajuta a kámen (P3, P4)

O jaký souboj jde, říká jen `fightKindOf` z `object.model`: `fire`, `shadow`, `cabin`, nebo `stone`. Podle toho se liší předmět, první slova pruhu, chvíle fází i oznámení o výhře; stav, kroky i klávesa jsou společné. Kámen je v zóně pořád,
proto ho vrstva souboje nekreslí, jen říká jeho kruhům, jak mají svítit, a cíli dá pruh se jménem „Hlas“ (`CombatHud.setTargetBarName`). Podrobnosti [client-shoals.md](client-shoals.md).

## Sen (V1)

`object.model: warm_ground` je teplá země (`render/encounters/warm-ground.ts`): popraskaná, dýchá s horou (`uVolcanoBreath`) a stoupá z ní tenký kouř. Bez okraje a bez pohybu, aby nevypadala jako země, která pálí. Druh souboje `dream`, slova `DREAM_FIGHT_KEYS`
(`cs.dreams-ui.yaml`), odmítnutí `error.encounter_<důvod>.warm_ground`.

- **Místo, které spí (`EncounterGuide.asleep`), vidí jen správa.** Funkce si čte `chat_status` (jen když v obsahu něco spí), `isStaffRole` rozhoduje místo deníku. Bez role není co vidět, na co kliknout ani co stisknout; ztráta role místo hned
  sebere. O tom, kdo smí začít, rozhoduje server. V2 smaže `asleep` a pak platí deník jako u ohniště: `low` u teplé země dnes znamená „není tu nic“, tehdy bude potřebovat vlastní podobu.
- Během souboje teplo zmizí: vstalo. Žhnoucí praskliny pod kůrou by jinak říkaly, že taje.
- **Tělo** (`figures/dream-figure.ts`) je obyčejný tvor (`CreatureFigure`) z černé škváry se žárem ve spárách (shader strážce, `uEmberGrain` = spáry stejně široké jako u člověka). Na hřbetě nese věc, o které sen je; čí, říká `DREAMS` v `figures/mob-dream.ts`, sen
  bez řádku nenese nic. Vstává od nohou nahoru, usmířený nepadá: sklopí hlavu, zhasne od nohou a věc zůstane ležet na zemi. Rámeček cíle říká „Spí dál“.
- Tělo se chystá předem (`MobFigures.expectedOf`) z modelu a barvy v `DREAMS`; že sedí s obsahem, hlídá `dream-figure.test.ts`.
- Lem arény je ohnivý jako u strážce, ne tyrkysový: tyrkys znamená bezpečí. Pruh říká v první fázi pravidlo („Kam to udeří, tam je pak bezpečno“), ve druhé, kdy přejít na další kůru: až ta pod nohama praskne potřetí (`CRACK_STEPS`). Slova a kresba musí mluvit o téže chvíli, kdo přejde při prvním prasknutí, stojí na konci žáru bez kůry.
- Kůry, žár a slovo „Na kůru!“ jsou v [client-effects.md](client-effects.md#kůra-hrouda-a-žár-v1).

## Zkoušky (HN, PV1)

„Nikdo“ a „Naslouchač“ ([HN-PV1.md](../milestones/HN-PV1.md) §11, [ADR 0103](../adr/0103-a-skin-that-opens.md)). Souboj, pruh i konec dál drží funkce `encounters` (druhy `armour` a `stag`), **pravidla pro ruce** funkce `features/trials`, která jde za jejím stavem
(`OwnEncounter.rules`, `ENCOUNTERS.happened`). Obě spí, takže místo, jmenovku, `F` i klik má jen správa; dokud jeden souboj běží, z druhého místa není vidět nic (stojí na témže vrcholu).

| Co                                 | Kde (`apps/client/src/`)                                                                                               |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| stav pravidel a co se právě stalo  | `encounters/encounter-store.ts` (`TrialNow`, `happened`), kdo je kdo `encounters/trial-mobs.ts`                        |
| ticho, provazy, slova              | `features/trials/{feature,record,rope-visit}.ts`, `ui/trials/{silence,banner}.ts`, `silence.css`, `input/hands-off.ts` |
| těla                               | `render/figures/{tin-suit,stone-stag,skin-state}.ts`, na svém místě `render/trials/statue.ts`                          |
| lustry, provazy, kruhy, halapartny | `render/trials/{layer,things,ring,motion}.ts`                                                                          |

- **Ticho („Ruce pryč.“).** Kolem celého obrazu se za dvě vteřiny zavře kamenný rám a s ním ztichne hudba (`GameAudio.setSilence`); dokud jelen poslouchá, stojí, a horní linka ukazuje, jak dlouho ještě. Kdo je hlučný, tomu se linka hned rozláme na kusy.
  Rám je část stránky, takže je na každé kvalitě stejný a zvuk nepotřebuje; horní polovinu žádný palec nezakryje. Začíná o jednu změřenou cestu tam a zpět dřív (`FIGHTS.roundTripMs`), končí, až to řekne server.
- **Ruce sundá klient sám:** o tutéž dobu dřív pustí držené klávesy i páčku (`STEERING.release`, `worldStick.release`). Klávesy, které zůstaly držené, platí po tichu zase, páčka musí dosednout znovu. Zvednout z kláves další prst je tiché, hluk je až **nový** směr (`handsOff`).
  Ťuknutí na zem v tichu se pošle jako vždy: je to hluk, který hráč udělal. Ťuknutí na jelena, „Útok“ a lektvar hluk nejsou.
- **Slova mizí:** „Ruce pryč.“ stojí v prvních třech tichách postavy pod jejíma nohama (nahoře se má dívat na jelena), jen dokud ticho přichází a první okamžik poslechu. Slovo o tom, jak ticho dopadlo, zmizí, jakmile leží další plocha. Věta „Proběhni pod lustrem a zatáhni“ stojí na pruhu v prvních třech soubojích,
  **ve kterých lustr aspoň jednou zasáhl** (jiný nic nenaučil a nepočítá se), a v každém jen do prvního zásahu, „Do prázdného plechu se buší dlouho.“ jednou (`ronnage.hands.v1`, `ronnage.lamp.v1`, `ronnage.tin.v1`, `.<id postavy>`).
  „Zatáhni!“ se ukáže, až když Nikdo byl aspoň jednou mimo všechny kruhy, tedy když ho pod lustr někdo dovedl. „Provaz ti vyklouzl z rukou“ jen tomu, kdo táhl nebo stojí u provazu.
  Čtvrtý souboj je beze slov schválně: to je zkouška, kterou má majitel udělat. Pravidlo jelena stojí na pruhu, dokud v tomhle souboji poprvé nepraskne.
- **Po souboji čte správa v Deníku,** co přerušilo které ticho: páčka nebo klávesy, ťuknutí, dovednost.
- **Provaz** je věc jako lampa: jedno ťuknutí odkudkoli, nebo jedno `F` ze 7 m, odkud je vidět jeho jmenovka (v boji jediná věc, ke které klávesa postavu odvede: souboj to chce). Postava doběhne a zatáhne sama; u provazu, který ještě není po ruce nebo klouže, počká (`RopeVisit`). Tah je vlastní záměr s číslem (`intents.start('approach')`, `quest_use {seq}`), pod kterým pak pokračuje útok; **`stop` před ním nikdy neposílej.** U provazu, který teď zatáhnout nejde, je `F` jen otázka bez čísla.
- **Nikdy nevolej hráče do rány:** nad provazem, přes který leží ohlášená plocha (`marks.warningAt`), není jmenovka, tlačítko ani `F`, a dokud jsou venku halapartny, říká pruh jen „Doprostřed! Dál od provazů“.
- **Tvora vybere klient sám** (`AIM.select`), jakmile vstane a nic živého vybrané není: je tu jediný nepřítel a „Nejdřív vyber cíl“ stálo první příležitosti. Jeho jméno a zdraví nese **pruh souboje** a panel cíle je zatím pryč (`CombatHud.setTargetElsewhere`): stál by přes lustr, prostřední kruh i přes něj samého.
- **Kruh pod lustrem není útok** a nesmí tak vypadat: studeně bílý, přerušovaný, čtyři šipky míří dovnitř a stojí. Když pod ním stojí Nikdo, čára se spojí a šipky se sevřou: teď. Dokud lustr jede nahoru, je z kruhu jen tolik, kolik je z cesty hotovo.
  Provaz, za který teď vzít nejde, visí výš, než je ruka. Stožár stojí stranou cesty od provazu k lustru, mimo každý kruh (nohy za provazem křížily postavu právě ve chvíli tahu); je jen obraz, projde se jím. Padající lustr se zhoupne na hlavu toho, kdo v kruhu stojí.
- **Halapartny** vyrostou podél čáry, zakloní se a v okamžiku rány leží; plocha se plní od zdi na obě strany, ne podél ní (`GroundMarksOptions.fromWall`).
- **Nikdo** je obyčejná oblečená postava bez hlavy a vlasů (`CharacterLook.headless`, rodina `highland`) s vlastní přilbicí. Ta v poslední fázi spadne a zůstane ležet, kde dopadla; pod ní je tma. **Jelen** je tělo tvora `stag` s povrchem z kamene; dokud poslouchá, zvedne hlavu, svítí bledým obrysem a jinak se na něm nepohne nic. Trochu vlastního světla má pořád (`uStoneOwn`), v noci by na kameni nebyl vidět.
- **Otevřená kůže svítí spárami** tyrkysově u obou (`skin-state.ts`), poslední vteřiny bliká, a spodní hrana pruhu ukazuje, kolik zbývá. Dovětek: tyrkysová tu neznamená bezpečí, ale „teď“.
- **Tři lahvičky** na pruhu jsou lektvary, které v tomhle souboji ještě jdou vypít. Nedají se splést s fázemi, prázdná má jen obrys.
- Pohledem `trial=` v [režimu fotografie](client-photo-mode.md).

## Cena

Zkoušky během souboje: stožáry 1, každý lustr 5 (kolo, jeho lano, provaz, madlo, kruh), halapartny 1, dokud stojí; mimo souboj jen tělo na svém místě a jen správě. Ohniště i teplá země 2 volání, během souboje a při utišení + 1 lem, + 1 prameny kolem strážce, + 1 sloup při posledním výdechu, ostatní bojující + 1. Bez souborů obrázků, jediný nový model je klip pokleku (45 kB).
Zvuky `gate_wake`, `gate_open`, `flame_rise`, `flame_roar`, `flame_out` (105 kB) jsou `late`, stáhnou se až po vstupu.

## Testy

`features/encounters/feature.test.ts` (předstírané zprávy), `encounters/*.test.ts`, `ui/encounter-banner{,-model}.test.ts`, `render/encounters/layer.test.ts`, `render/figures/{ember-state,person-mob-figure}.test.ts`,
`render/ground-marks/layer.test.ts`, `voice/shouts.test.ts`, celý souboj v záznamu `client-summit`, obě zkoušky v `client-trials` (`features/trials/*.test.ts`, `ui/trials/*.test.ts`, `render/trials/motion.test.ts`). Pohledem: `guardian=`, `mark=`, `bowl=`, `arena=`, `shimmer=` v [režimu fotografie](client-photo-mode.md).
