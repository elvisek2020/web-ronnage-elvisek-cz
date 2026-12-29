# Hlasy obyvatel (`apps/client`, M6.5)

> Pozdravy v rozhovoru, pokřiky v boji a [hlášky lidí, když jdeš kolem](#hlášky-lidí-když-jdeš-kolem).

> Část klienta, ne modul simulace: server o hlasech neví. Kód: `apps/client/src/audio/speech.ts`, `apps/client/src/voice/`,
> `apps/client/src/features/voices/feature.ts`. Rozhodnutí: [ADR 0086](../adr/0086-voices.md). Jak klipy vznikají: [docs/assets.md](../assets.md#hlasy-obyvatel-m65).

## Účel

Když začne rozhovor, člověk svůj pozdrav řekne nahlas. Mluví se jen kus textu, který je na obrazovce, takže psaný text je titulek. Bez klipu, bez zvuku
i bez spojení je hra stejná jako dřív.

| Soubor                                            | Co dělá                                                                                                   |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `content/voices.yaml`                             | pravidla (`rules`) a namluvená slova (`lines`), nepovinná část bundlu `voices`                            |
| `voiceCatalogOf` (`@ronnage/content-schema`)      | při buildu: člověk → klíč textu → klip, jen klipy z manifestu; Vite define `__VOICE_CATALOG__`            |
| `voice/catalog.ts`                                | `bakedVoiceCatalog()`, `null` = nikdo nemluví                                                             |
| `voice/greeting-voice.ts`                         | kdy se pozdrav řekne (čistá třída, hodiny a zvuk dostane)                                                 |
| `voice/passing.ts`, `features/passing/feature.ts` | hlášky lidí, když postava jde kolem                                                                       |
| `voice/occasions.ts`                              | [věty pro chvíli](#věty-pro-chvíli): kdy je která pravda (čistá funkce)                                   |
| `voice/shouts.ts`, `features/people/feature.ts`   | pokřiky a [slova vedle boje](#slova-vedle-boje)                                                           |
| `features/voices/feature.ts`                      | přípojka na `NPC_TALK`: `onNear` → připravit, `onGreetingRead` → říct, `onEnd` a odchod ze světa → ztišit |
| `audio/speech.ts`                                 | jedno místo pro hlas, ztlumení hudby, co se smí stáhnout a kolik klipů zůstane v paměti                   |
| `audio/engine.ts` (`playClip`, `duck`, `audible`) | sběrnice `voice` a dva uzly, které ztlumí hudbu a okolí                                                   |

Rozhraní zvuku (`GameAudio`): `prepareSpeech(soubory)`, `speak(soubor)` (`Promise<boolean>`, `false` = nebylo slyšet) a `hush()` (`true` = poslední klip ještě nezačal,
čekal, až předchozí dozní). `speaking` = někdo mluví nebo za okamžik začne: kdo není tak důležitý, mlčí.

## Kdy se pozdrav ozve

| Situace                                                             | Chování                                                                                                               |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| postava je do 14 m od člověka (nejbližší, `NEAR_M` jako u portrétů) | stáhnou se jeho 2–4 klipy (46–155 kB), nic jiného předem; kdo chodí, toho místo se bere živé                          |
| začne rozhovor a jeho první text má klip                            | klip zazní jednou                                                                                                     |
| člověk má nejdřív co říct k úkolu (cíl „promluv“ s vlastními slovy) | mlčí, dokud stojí jeho stránka; po „Dál“ je na listu celý pozdrav a teprve teď zazní (`onGreetingRead`, R2.2)         |
| člověk na cestě mezi zastávkami ([walkers.md](walkers.md))          | jeho pozdrav `road`, jinak platí všechno stejně; minuta běží společně s pozdravy na zastávce                          |
| další uzel, návrat na pozdrav, stránka úkolu, obchod                | nic nového, rozběhnutý pozdrav dozní                                                                                  |
| stejný člověk do 60 s od posledního slyšeného pozdravu (`repeat_s`) | mlčí                                                                                                                  |
| jiný člověk, zatímco někdo mluví                                    | první za 250 ms utichne, **pak** začne druhý; nikdy dva naráz, nikdy fronta                                           |
| rychlé proklikání několika lidí                                     | koho hráč opustil dřív, než začal mluvit (první ještě doznívá), ten nezazní ani na okamžik a nepočítá se za slyšeného |
| `Esc`, ×, „Měj se“, jiné okno, odchod od člověka                    | hlas za 250 ms utichne                                                                                                |
| zásah, smrt, `self`, jiná místnost, údržba, odchod ze světa         | totéž (všechny konce hlásí `onEnd`, odchod uklízí funkce sama)                                                        |
| klik rovnou na truhlu                                               | mlčí: takový rozhovor nemá `onGreeting`                                                                               |
| „Hlasy“ nebo celý zvuk ztlumené či na 0                             | nehraje **a nic se nestahuje**; po zapnutí se stáhne, kdo je zrovna blízko                                            |
| prohlížeč zvuk drží, chybí Web Audio, soubor nebo spojení           | ticho, za slyšený se nepočítá; chybějící soubor se žádá jednou, selhané stažení po 30 s                               |
| prohlížeč zvuk zadrží uprostřed pozdravu (hovor, spánek)            | hlas skončí hned, po návratu zvuku se nedopoví nic; hudba je zpátky v plné síle                                       |
| klip nestihne přijít do 400 ms (`max_wait_ms`)                      | nezazní: pozdě je horší než nic; příště už je připravený                                                              |

Mluvit se smí jen pozdrav z `VOICE_GREETINGS` (`voice-catalog.ts`): `first`, `again`, `after`, `road`, od R2.2 `quest` a `ember` a od 29. 12. 2026 `home` (Kašpar po svém příběhu, vedle Aloise; Aloisovo `home` nahrané není, je němé). Jiný začátek rozhovoru (`beginner` Báry) je vždy němý.

**Pokřiky tvorů** (R2.2, `voice/shouts.ts`, kdy a čí: [client-render-world.md](client-render-world.md) „Tvorové, kteří jsou lidé“): text `mob_call.<hlas>.<call1…call4|flee>`, klip `asset.voice_<hlas>_<pokřik>`, pravidla v nepovinném bloku `calls`
souboru `content/voices.yaml`, v klientovi `bakedVoiceCatalog()?.calls`. Bez klipu se slova jen ukážou.

**Strážce z Hlásky** (R2.4) mluví v pevných okamžicích souboje (`callOfFight`, [client-encounters.md](client-encounters.md#strážce)): `call1`–`call4` a poslední slova `end`. Pauza ani náhoda pro něj neplatí,
cizí hlas a rozhovor s člověkem ano. Kdo v jeho souboji padne, uslyší vteřinu po ráně `won` („Odpočiň si. Já počkám.“) z místa, kde stál, protože on sám hned zmizí.

### Slova vedle boje

Celé věty, které má deset Popelářů (tři hlasy) k okamžikům kolem boje. Klient je pozná z toho, co stejně dostává, server o nich neví. Čísla drží `voices.calls.moments`
v `content/voices.yaml`, pravidla `Shouts.beside`, okamžiky `features/people`.

| Slovo    | Kdy                                                                                                                                                                                       | Šance |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `lost`   | měl postavu za cíl (`targetId`) a 1,2 s už nemá nikoho; nikdo jiný ji za cíl nemá a postava žije                                                                                          | 0,5   |
| `won`    | zpráva `died` jmenuje jeho, 1,2 s po ráně a jen dokud postava leží; stejná zpráva po obnovení spojení se nepočítá                                                                         | 1     |
| `doused` | vlastní postava dohasila oheň řetězu (`quest_use_state` s `done`, `EVENT_WORK.doused`), rozsvícená lampa „Velké vody“ ne. Křičí nejbližší živý, často hlídač vedlejšího ohně (26 až 33 m) | 0,8   |

- **Zřídka a nikdy dva naráz:** mluví jen nejbližší, po větě dvě minuty (`pause_s`) žádná další, ať je čí chce, a nikdy přes pokřik jiného. Jiný hlas (rozhovor, kolemjdoucí) neutne, pak se věta jen čte.
- **Nepřekryje varování:** `lost` čeká, až po postavě nikdo nejde, a `doused` je němé, když postava stojí v ploše, která zraní (`FIGHTS.inDanger`). Zvuky útoků se pod hlasem netlumí.
- **Slyšet do 34 m**, ne do 22 m jako pokřik: kdo se vzdá, je už daleko. Změřeno nad skutečnými tábory (`tools/sim-runner/src/lost-sight.test.ts`): 30 útěků, vzdali se všichni, 18 až 40 m od postavy, 29 z nich do 34 m.
- Slova stojí 4 s. Bublina toho, kdo postavu porazil, vyjede nad okno „zemřela“ uprostřed stránky (`upFrom` v `render/shout-bubbles.ts`).

### Tvor souboje, který není člověk

`appearance.calls` umí i okamžiky soukromého souboje, zapsané v obsahu: `phases` (slovo začátku každé fáze, první se soubojem; dál mlčí), `cast` (slovo dovednosti), `end` (po výhře) a `used`
(odpověď, když postava použije předmět úkolu, `SEEN`). Kdo má `phases`, nikdy nekřičí náhodou.

- **Kámen Zpátky** (`mob.word_stone`): „Zpátky.“ na začátku prvních dvou fází, v poslední třetině hlasitější „Zpátky!“ přesně tehdy, když začíná zalévat celou arénu, takže je to samo varování.
  Když ho postava v `quest.second_word` naučí druhé slovo, vteřinu nato ho zopakuje: „Pojď.“ Stojí to v bublině nad kamenem, moře přijde potichu až potom.
- **Soumar** (`mob_call.pack_donkey`, Výheň) ve hře ještě není. Slova i klipy jsou hotové a `content:check` je bez tvora snese (`AWAITED_VOICES`). Až dostane `mob.pack_donkey` svoje `calls` s `phases` a `end`,
  promluví bez další změny kódu; od té chvíle musí mít v obsahu všechna čtyři.

Každý řádek má test ve `voice/greeting-voice.test.ts`, `audio/speech.test.ts` nebo v `testing/app-trace.test.ts` („people speak“).

## Hlášky lidí, když jdeš kolem

Kdo projde kolem člověka, někdy od něj uslyší jednu větu („Šimon si odskočil. Slyšíš tu krásu?“). Je to jen věc klienta, server o ní neví. Má ji 61 lidí
(Kunhuta a Lampert zatím ne; Blanka jen večerní), 42 z nich dvě a Alžběta tři. Slova `npc_text.<jméno>.pass1` (`content/i18n/cs.passing.yaml`), klip `asset.voice_<jméno>_pass1`, pravidla v bloku `passing` souboru
`content/voices.yaml`. Další větu (`pass2`, `pass3`) stačí nahrát a zapsat, kód se nemění; kdo má víc vět, řekne vždy tu, kterou hráč slyšel nejdávněji.

| Pravidlo                                                                | Číslo (`passing`)                      |
| ----------------------------------------------------------------------- | -------------------------------------- |
| postava se **vlastním pohybem** dostane k nejbližšímu člověku do        | `radius_m` 6 m, `radius_of` stráže 9 m |
| jestli promluví, se rozhodne jednou za příchod; znovu až po odchodu nad | `again_m` 14 m                         |
| šance, u stráží (`role: guard`) větší                                   | `chance` 0,5, `chance_of` 0,9          |
| mezi dvěma hláškami kohokoli                                            | `gap_s` 25 s                           |
| týž člověk znovu / tatáž slova znovu                                    | `person_s` 10 / `words_s` 30 min       |
| ticho po boji, rozhovoru, poplachu a okně                               | `calm_s` 12 s                          |
| jak dlouho slova stojí nad hlavou                                       | `show_s` 4,5 s                         |

- **Stráž volá z kraje cesty:** Šimon a Dobromila stojí u Horní brány 6,5 m od středu silnice, se 6 m by tomu, kdo jí proběhne, neřekli nic nikdy. Hlídá `passing-walks.test.ts`.
- **V kouři se nežertuje:** dokud trvá dozvuk prohraného řetězu (`look: smoke`), lidé v jeho místě mlčí. „Dneska nikdo nehořel“ by tam znělo jako výsměch.
  Smí tam zaznít jen věta `event_lost`, která je právě pro tu chvíli.
- **Mlčí se** v boji a ve vlastním souboji, po smrti, v rozhovoru, s velkým oknem (`windows.largeOpen`) nebo překryvem, když někdo mluví (`audio.speaking`),
  během invaze a řetězu událostí (nikdo nevtipkuje, když hoří sklad), a když k tomu člověku postava zrovna jde mluvit. Kdo stojí nebo sedí, neuslyší nic, ani když
  kolem projde chodec. Přesun kamenem není chůze. Promeškaná hláška se nedohání.
- **Společně s Toníkem** ([client-companions.md](client-companions.md)): kdy nikdo nežertuje, říká jedno `createHush` a čí slova právě stojí `SMALL_TALK` (`features/passing/public.ts`). Dokud stojí jeho bublina, kolemjdoucí mlčí, a naopak.
- **Jeden hlas:** začátek rozhovoru hlášku utne, pokřik v boji také. Sama nikoho neutne.
- **Slova jsou vždy i v bublině**, i se ztlumenými „Hlasy“: kdo neslyší, o větu nepřijde. Bublina je **část jmenovky** člověka (`NpcPlate.say`), takže jí společné rozmístění
  udělá místo: nezakryje jméno souseda, pod HUD ani pod tlačítka pro prsty se nedostane a ťuknutí jí projde na zem. Jmenovka toho, kdo mluví, má přednost před mlčícími
  (`slide.speaks`). Promluví jen ten, čí jmenovka je zrovna vidět (`maySay`), hlas odnikud tedy nezazní.
- **Stahuje se jen to, co zazní:** o tom, jestli člověk promluví, se rozhodne už na 14 m a teprve pak se žádá jeho klip (16 až 36 kB).
- Vypínač „Hlášky lidí, když jdeš kolem“ je v Nastavení → Zvuk (`interface.passingWords`, výchozí zapnuto, patří k účtu v části `view`). Posuvník „Hlasy“ platí i pro ně.

**Aby se z náměstí nestala voliéra** (`voice/passing-walks.test.ts`: skutečná mapa, lidé, chodci podle jízdního řádu, cesty po kolizní mřížce, běh 9 m/s, 60 hodů kostkou;
každý se počítá za viditelného, hra je tedy spíš tišší). Dva naráz nikdy, tatáž slova dvakrát v žádné z procházek. S druhými větami (29. 12. 2026) vychází stejně,
protože týž člověk mluví znovu až po 10 minutách místo po pěti; s pěti by jich Lipovec řekl až deset. Tabulku vypíše
`PASSING_REPORT=1 pnpm vitest run --project client passing-walks`.

| Procházka                                  | Trvá  | Hlášek (nejméně–nejvýš) | Za minutu | Nejdelší ticho |
| ------------------------------------------ | ----- | ----------------------- | --------- | -------------- |
| napříč Lipovcem                            | 11 s  | 1,0 (1–1)               | jedna     | 9 s            |
| 10 minut pochůzek mezi šesti lidmi Lipovce | 600 s | 6,0 (5–7)               | 0,6       | 7 min          |
| k Nele a deset minut u ní                  | 603 s | 0,5 (0–1)               | 0,04      | 10 min         |
| Kotvínem od Horní brány do přístavu        | 23 s  | 1,0 (1–1)               | jedna     | 21 s           |
| po silnici z Lipovce do Kotvína            | 155 s | 3,2 (2–4)               | 1,2       | 2,5 min        |

### Věty pro chvíli

Někdo má navíc větu, která je pravda jen někdy (29. 12. 2026, 22 vět). Řekne ji **místo** obyčejné, nikdy navíc. Klient všechno potřebné už ví, server o tom nic neposílá.

| Konec klíče (co je dřív, má přednost) | Kdy platí                                                                                                                                 | Kdo                                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `event_won`, `event_lost`             | nájezd: 30 min od konce, který klient viděl (`event_state` `success`, `failure`); „Cizí oheň“: dokud trvá jeho dozvuk (`event_aftermath`) | Matěj (nájezd); Ignác, Drahomíra, Oldřich, Alžběta (Cizí oheň, prohraný jen Drahomíra) |
| `rain`                                | u postavy právě prší                                                                                                                      | Vesna, Radim, Salomena                                                                 |
| `fog`                                 | u postavy je mlha                                                                                                                         | Otylie                                                                                 |
| `evening`                             | 18:00 až 5:00 světa (`passing.evening`)                                                                                                   | Hedvika, Hynek, Havel, Hanuš, Matouš, Judita, Ondra, Prokop, Blažena, Libuše, Blanka   |

- **Mluví se tak často jako dřív.** Věta pro chvíli spotřebuje tah obyčejné: kdo všechny své obyčejné řekl za posledních 30 minut, mlčí, i když se mezitím setmělo nebo začalo pršet.
- **Událost nečeká:** `event_won` a `event_lost` si příští tah smějí vzít předem, nejvýš jeden. Obyčejná věta pak čeká, jako by zazněla ve chvíli, kdy na ni byla řada, takže za delší dobu vyjde hlášek stejně.
  Jinak by Drahomíra, která před bojem řekla svou jedinou větu, mlčela o prohraném skladu skoro celý dozvuk. Odstup téhož člověka (10 minut), pauza, ticho po poplachu i kostka platí dál.
- Kostka, odstupy i ticho jsou společné. `passing-walks.test.ts` to drží na skutečné mapě: tytéž cesty se stejnou kostkou dají tytéž lidi v týchž vteřinách, liší se jen slova. Nově promluví jen Blanka
  (obyčejnou větu nemá, její večerní zazní nejvýš jednou za 30 minut) a Kašpar u kamene.
- **Podmínky navíc** drží `passing.when` v `content/voices.yaml` (událost a její konec, `quest_done`, `quest_open`), `content:check` odmítne událost, konec i úkol, který neexistuje.
- **Komu řetěz nepatří, ten o něm neslyší:** pod úrovní řetězu (`minLevel` průvodce, tedy `helpers_from`, jinak `min_level`) věta o „Cizím ohni“ nikdy nezazní, stejně jako není vidět jeho pruh. Nájezd na Lipovec úroveň nemá.
- **Nic předčasně:** Blanka mluví večer až po úkolu `quest.what_they_burn` (7. kapitola), Kašpar má větu jen ke kameni (`pass1`, do `quest.second_word`, stejně jako jeho první místo v zóně).
  Vedle Aloise kolemjdoucím mlčí: „Spal jsem do oběda“ je začátek jeho pozdravu `home` a zazní až v něm, jinak by ji hráč četl dvakrát po sobě.
- **Déšť je ten, který hráč vidí:** na kvalitě „Nízká“ kapky nejsou, a věta o dešti proto také ne. Ani pod střechou (`INDOORS`) neprší a není mlha.
- **Kdo u konce nájezdu nebyl, neví o něm:** server ho později neříká. Ukončený správou nebo údržbou není výhra ani prohra. Výpadek spojení paměť nesmaže, nové načtení stránky ano.
- Večer trvá 46 % času, mlha v Blatech asi třetinu, déšť v Lipovci a u Salomeny kolem 10 % (týden počítaný v témže testu).

## Hlasitost

- Graf: `master ← voice`, `master ← ztlumení ← music`, `master ← ztlumení ← ambient`. Uzly ztlumení jsou zvlášť, protože sběrnici řídí její posuvník.
- Když někdo mluví, jde hudba na 0,5 a okolí na 0,7 (náběh 150 ms, návrat 600 ms). Efekty se netlumí.
- Posuvník „Hlasy“ je v Nastavení → Zvuk (kanál `voice`, výchozí 85 %, patří k účtu).
- **Změřeno 25. 12. 2026** ve skutečném `GameAudio` nad `OfflineAudioContext` při výchozích hlasitostech (LUFS z obou reproduktorů, hudba s okolím celou délkou skladby):

  | Kde              | Hlas  | Ztlumená hudba a okolí | Rozdíl  |
  | ---------------- | ----- | ---------------------- | ------- |
  | pole             | −26,2 | −34,5                  | 8 dB    |
  | přístav (Kotvín) | −26,2 | −35,0                  | 9 dB    |
  | bojová hudba     | −26,2 | −35,4                  | 9 dB    |
  | město (Lipovec)  | −26,2 | −40,7                  | 14,5 dB |

  Proto `rules.volume: 1`: ztišení by v Kotvíně a v poli stáhlo hlas pod 8 dB. Lipovec má tišší skladbu, hlas je tam o to zřetelnější. Po výměně hudby změř znovu.

- **Nic se neořízne** (změřeno znovu se všemi 146 klipy): špička směsi je −8,0 dBTP, a i se všemi posuvníky na 100 % a osmi nejhlasitějšími klipy −0,3 dBTP.

## Paměť a stahování

- V paměti zůstává 24 naposled použitých klipů (`keep_clips`, v průměru asi 13 MB), starší se zapomenou a příště vezmou z cache prohlížeče.
- **Pokřiky se připravují pro všechny hlasy v okolí najednou** (`ready` v `features/people`), znovu až po tom, co zmizí poslední s tím hlasem. Tábor Popelářů má tři hlasy a 22 klipů (39 s, asi 7,5 MB),
  musí se vejít celý: jinak by se hlasy celý boj navzájem vytlačovaly a stahovaly dokola. Hlídají `features/people/moments.test.ts` a `voice-moments.test.ts` v content-build; kdo přidá Popelářům slovo, zvedne i `keep_clips`.
- Klipy jsou ve skupině `lazy`: vstup do světa na ně nečeká. Nová postava ale stojí 9 m od Rychtáře Matěje, takže se hned po vstupu stáhnou klipy toho, kdo je nejblíž (3 klipy, 118 kB).

## Jak přidat hlas

1. Nahrávka a klip podle [docs/assets.md](../assets.md#hlasy-obyvatel-m65), majitel klip poslechne.
2. Řádek v `content/voices.yaml` pod klíčem pozdravu `npc_text.<jméno>.<first|again|after|road|quest|ember|home>` (hláška kolemjdoucím `…pass1`, věta pro chvíli `…evening` a další z `VOICE_OCCASIONS`), slova jsou jeden nepřerušený kus toho textu.
3. `pnpm content:check`. Řádek bez klipu je jen varování a člověk mlčí, klip bez řádku je chyba. Kód se nemění.

Nahraní jsou všichni: 63 lidí a 173 pozdravů (jediný chybějící je Aloisovo `home`), k tomu pokřiky Popelářů, slova strážce, obou stínů, Bdělých (muž `vigil`, žena `vigil_f`), Pana domácího a kamene Zpátky. Nový člověk bez nahrávky je v `content:check` jedno souhrnné varování (`unrecordedGreetings`) a shodí `tools/content-build/src/m65.test.ts`,
aby na něj nikdo nezapomněl.

**Pokřiky (R2.2):** `mob_call.<hlas>.<call1–call4|flee>`, klip `asset.voice_<hlas>_<pokřik>`, pravidla `calls` ve `voices.yaml` (do 22 m, pravděpodobnost 0,6, mezera 9 s,
slova 2,6 s). Hlasy jsou `ash_raider_m`, `ash_raider_f` a `ash_master`, od 29. 12. 2026 i `vigil`, `vigil_f`, `landlord`, `shadow_goes` a `shadow_stays`.
Pokřik smí patřit i tvorovi, který není člověk (`appearance.calls`). Bez klipu se jen čtou.
Podle hlasu klient pozná i Bdělé (`isOfBdeli` v `render/figures/mob-person.ts`: únava, odchod do mlhy, žádné zasyčení). Další hlas Bdělých patří do `BDELI_VOICES`.

**Místo:** 354 klipů má 9,35 z 10 MB (`VOICES_MAX_BYTES`), jedna věta stojí asi 27 kB.

Jiný druh hlasu (průvodce kapitolou) může použít `speak`, ale místo je jen jedno: kdo začne, utne předchozího. Kdo to nechce, ptá se nejdřív `speaking`.

## Testy

`audio/speech.test.ts` (jeden hlas, ztlumení, pozdní klip, 13. klip, ztlumeno = nic se nestahuje, nový kontext), `voice/greeting-voice.test.ts` (pravidla s falešnými
hodinami), `voice/passing.test.ts`, `voice/occasions.test.ts` a `features/passing/feature.test.ts` (hlášky kolemjdoucím a věty pro chvíli), `voice/shouts.test.ts` a
`features/people/{feature,moments}.test.ts` (pokřiky, slova vedle boje, kámen, Soumar), `tools/content-build/src/voice-moments.test.ts` (kdo co má ve skutečném obsahu), `testing/app-trace.test.ts` (skutečný rozhovor a jeho konce), `tools/content-build/src/m65.test.ts` (katalog nad skutečným obsahem). Prvních 146 klipů
dekóduje Chrome i WebKit (formát hlídá `voices.test.ts`); ve WebKitu zazněl pozdrav po skutečném kliknutí na člověka.
