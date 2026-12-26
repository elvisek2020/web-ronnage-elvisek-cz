# Hlasy obyvatel (`apps/client`, M6.5)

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
| `features/voices/feature.ts`                      | přípojka na `NPC_TALK`: `onNear` → připravit, `onGreetingRead` → říct, `onEnd` a odchod ze světa → ztišit |
| `audio/speech.ts`                                 | jedno místo pro hlas, ztlumení hudby, co se smí stáhnout a kolik klipů zůstane v paměti                   |
| `audio/engine.ts` (`playClip`, `duck`, `audible`) | sběrnice `voice` a dva uzly, které ztlumí hudbu a okolí                                                   |

Rozhraní zvuku (`GameAudio`): `prepareSpeech(soubory)`, `speak(soubor)` (`Promise<boolean>`, `false` = nebylo slyšet) a `hush()` (`true` = poslední klip ještě nezačal,
čekal, až předchozí dozní).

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

Mluvit se smí jen pozdrav z `VOICE_GREETINGS` (`voice-catalog.ts`): `first`, `again`, `after`, `road` a od R2.2 `quest`, `ember` a `again2` (poslední dva zatím nikdo nemá). Jiný začátek rozhovoru (`beginner` Báry) je vždy němý.

**Pokřiky tvorů** (R2.2, `voice/shouts.ts`, kdy a čí: [client-render-world.md](client-render-world.md) „Tvorové, kteří jsou lidé“): text `mob_call.<hlas>.<call1…call4|flee>`, klip `asset.voice_<hlas>_<pokřik>`, pravidla v nepovinném bloku `calls`
souboru `content/voices.yaml`, v klientovi `bakedVoiceCatalog()?.calls`. Bez klipu se slova jen ukážou.

**Strážce z Hlásky** (R2.4) mluví v pevných okamžicích souboje (`callOfFight`, [client-encounters.md](client-encounters.md#strážce)): `call1`–`call4` a poslední slova `end`. Pauza ani náhoda pro něj neplatí,
cizí hlas a rozhovor s člověkem ano.

Každý řádek má test ve `voice/greeting-voice.test.ts`, `audio/speech.test.ts` nebo v `testing/app-trace.test.ts` („people speak“).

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
2. Řádek v `content/voices.yaml` pod klíčem pozdravu `npc_text.<jméno>.<first|again|after|road|quest|ember|again2>`, slova jsou jeden nepřerušený kus toho textu.
3. `pnpm content:check`. Řádek bez klipu je jen varování a člověk mlčí, klip bez řádku je chyba. Kód se nemění.

Nahraní jsou všichni: 58 lidí, 152 pozdravů, a k tomu deset pokřiků Popelářů (R2.2). Nový člověk bez nahrávky je v `content:check` jedno souhrnné varování (`unrecordedGreetings`) a shodí `tools/content-build/src/m65.test.ts`,
aby na něj nikdo nezapomněl.

**Pokřiky (R2.2):** `mob_call.<hlas>.<call1–call4|flee>`, klip `asset.voice_<hlas>_<pokřik>`, pravidla `calls` ve `voices.yaml` (do 22 m, pravděpodobnost 0,6, mezera 9 s,
slova 2,6 s). Hlasy jsou `ash_raider_m`, `ash_raider_f` a `ash_master`. Bez klipu se jen čtou.

**Místo dochází:** klipy mají 4,90 z 5 MB (`VOICES_MAX_BYTES`). Do R2.4 se vejdou `after` Ignáce a Blanky (asi 55 kB), pětice `ember` a druhé pozdravy (`again2`)
už ne: nejdřív je potřeba zvednout strop (celá hra má 37,7 ze 40 MB) nebo snížit datový tok.

Jiný druh hlasu (průvodce kapitolou, volání na kolemjdoucí) může použít `speak`, ale místo je jen jedno: kdo začne, utne předchozího.

## Testy

`audio/speech.test.ts` (jeden hlas, ztlumení, pozdní klip, 13. klip, ztlumeno = nic se nestahuje, nový kontext), `voice/greeting-voice.test.ts` (pravidla s falešnými
hodinami), `testing/app-trace.test.ts` (skutečný rozhovor a jeho konce), `tools/content-build/src/m65.test.ts` (katalog nad skutečným obsahem). Prvních 146 klipů
dekóduje Chrome i WebKit (formát hlídá `voices.test.ts`); ve WebKitu zazněl pozdrav po skutečném kliknutí na člověka.
