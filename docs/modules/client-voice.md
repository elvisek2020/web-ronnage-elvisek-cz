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

Mluvit se smí jen pozdrav z `VOICE_GREETINGS` (`voice-catalog.ts`): `first`, `again`, `after`, `road` a od R2.2 `quest` a `ember`. Jiný začátek rozhovoru (`beginner` Báry) je vždy němý.

**Pokřiky tvorů** (R2.2, `voice/shouts.ts`, kdy a čí: [client-render-world.md](client-render-world.md) „Tvorové, kteří jsou lidé“): text `mob_call.<hlas>.<call1…call4|flee>`, klip `asset.voice_<hlas>_<pokřik>`, pravidla v nepovinném bloku `calls`
souboru `content/voices.yaml`, v klientovi `bakedVoiceCatalog()?.calls`. Bez klipu se slova jen ukážou.

**Strážce z Hlásky** (R2.4) mluví v pevných okamžicích souboje (`callOfFight`, [client-encounters.md](client-encounters.md#strážce)): `call1`–`call4` a poslední slova `end`. Pauza ani náhoda pro něj neplatí,
cizí hlas a rozhovor s člověkem ano.

Každý řádek má test ve `voice/greeting-voice.test.ts`, `audio/speech.test.ts` nebo v `testing/app-trace.test.ts` („people speak“).

## Hlášky lidí, když jdeš kolem

Kdo projde kolem člověka, někdy od něj uslyší jednu větu („Šimon si odskočil. Slyšíš tu krásu?“). Je to jen věc klienta, server o ní neví. Má ji 59 lidí
(Blanka, Kunhuta, Lampert a Kašpar zatím ne), 42 z nich dvě a Alžběta tři. Slova `npc_text.<jméno>.pass1` (`content/i18n/cs.passing.yaml`), klip `asset.voice_<jméno>_pass1`, pravidla v bloku `passing` souboru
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

**Nahrané, ale bez okamžiku v klientovi** (29. 12. 2026, 41 řádků; klipy, střihy a slova leží v `_docs/design-2026-12-29/hlasy/`, jen lokálně): večer (11), déšť (3), mlha (1), po vyhrané a prohrané události (7), Popeláři, když postavu ztratí, porazí,
nebo jim uhasí oheň (9), strážce po výhře (1), Kašparova hláška, která patří jen k jeho kameni, a jeho pozdrav `home` (hlasy ho neznají a Alois by ho pak musel mít také), kámen Zpátky (3) a Soumar z Výhně (4). `event_lost` se střetne s pravidlem ticha v kouři.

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

- V paměti zůstává 12 naposled použitých klipů (`keep_clips`, asi 7 MB), starší se zapomenou a příště vezmou z cache prohlížeče.
- Klipy jsou ve skupině `lazy`: vstup do světa na ně nečeká. Nová postava ale stojí 9 m od Rychtáře Matěje, takže se hned po vstupu stáhnou klipy toho, kdo je nejblíž (3 klipy, 118 kB).

## Jak přidat hlas

1. Nahrávka a klip podle [docs/assets.md](../assets.md#hlasy-obyvatel-m65), majitel klip poslechne.
2. Řádek v `content/voices.yaml` pod klíčem pozdravu `npc_text.<jméno>.<first|again|after|road|quest|ember>` (hláška kolemjdoucím `…pass1`), slova jsou jeden nepřerušený kus toho textu.
3. `pnpm content:check`. Řádek bez klipu je jen varování a člověk mlčí, klip bez řádku je chyba. Kód se nemění.

Nahraní jsou všichni: 63 lidí a 172 pozdravů, k tomu pokřiky Popelářů, slova strážce, obou stínů, Bdělých (muž `vigil`, žena `vigil_f`) a Pana domácího. Nový člověk bez nahrávky je v `content:check` jedno souhrnné varování (`unrecordedGreetings`) a shodí `tools/content-build/src/m65.test.ts`,
aby na něj nikdo nezapomněl.

**Pokřiky (R2.2):** `mob_call.<hlas>.<call1–call4|flee>`, klip `asset.voice_<hlas>_<pokřik>`, pravidla `calls` ve `voices.yaml` (do 22 m, pravděpodobnost 0,6, mezera 9 s,
slova 2,6 s). Hlasy jsou `ash_raider_m`, `ash_raider_f` a `ash_master`, od 29. 12. 2026 i `vigil`, `vigil_f`, `landlord`, `shadow_goes` a `shadow_stays`.
Pokřik smí patřit i tvorovi, který není člověk (`appearance.calls`). Bez klipu se jen čtou.
Podle hlasu klient pozná i Bdělé (`isOfBdeli` v `render/figures/mob-person.ts`: únava, odchod do mlhy, žádné zasyčení). Další hlas Bdělých patří do `BDELI_VOICES`.

**Místo:** 313 klipů má 8,35 z 10 MB (`VOICES_MAX_BYTES`), jedna věta stojí asi 27 kB.

Jiný druh hlasu (průvodce kapitolou) může použít `speak`, ale místo je jen jedno: kdo začne, utne předchozího. Kdo to nechce, ptá se nejdřív `speaking`.

## Testy

`audio/speech.test.ts` (jeden hlas, ztlumení, pozdní klip, 13. klip, ztlumeno = nic se nestahuje, nový kontext), `voice/greeting-voice.test.ts` (pravidla s falešnými
hodinami), `voice/passing.test.ts` a `features/passing/feature.test.ts` (hlášky kolemjdoucím), `testing/app-trace.test.ts` (skutečný rozhovor a jeho konce), `tools/content-build/src/m65.test.ts` (katalog nad skutečným obsahem). Prvních 146 klipů
dekóduje Chrome i WebKit (formát hlídá `voices.test.ts`); ve WebKitu zazněl pozdrav po skutečném kliknutí na člověka.
