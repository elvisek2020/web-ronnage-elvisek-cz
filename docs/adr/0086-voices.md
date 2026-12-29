# ADR 0086: Namluvené pozdravy obyvatel a licence nekomerčního díla

- Stav: přijato (M6.5, 24. 12. 2026)
- Souvisí: [ADR 0014](0014-asset-pipeline-licensing.md) (licence a pipeline), [0013](0013-client-shell-settings-audio.md) (zvuk), [0049](0049-npcs-dialogue.md) (rozhovory), [docs/assets.md](../assets.md#hlasy-obyvatel-m65)

## Kontext

Lidé ve světě mají jen psané texty. Majitel projektu chtěl, aby mluvili, zkusil hlas Vesny a 24. 12. 2026 schválil 99 pozdravů 42 lidí. Nahrávky vznikly
v modelu Eleven v4 přes službu OpenArt. Její podmínky (bod 4.1) si na výstup nedělají nárok, komerční užití ale dovolují až od tarifu Plus; projekt má Starter.
Totéž platí pro malované ikony, portréty a povrchy výbavy, které do té doby nesly jen „vlastní dílo, práva vyhrazena“.

## Rozhodnutí

1. **Mluví se jen pozdrav** (`first`, `again`, `after`, od 25. 12. 2026 i `road`), jedna nahrávka na textový klíč, předem vyrobená. Za hry se nic negeneruje ani neposílá ven.
2. **Namluvená slova jsou jeden nepřerušený kus textu, který je na obrazovce**, nikdy jiná slova. Psaný text je tak titulek, hlas a text si nemůžou
   odporovat a po změně textu se zastaralá nahrávka najde sama: hlídá to test pipeline nad `recipes/voices.yaml` a `content:check` nad `content/voices.yaml`.
   Na koncové znaménko se nehledí, tři pozdravy končí uprostřed věty. Chybějící nahrávka není chyba, člověk prostě mlčí.
3. **Klip je přesně ten výřez, který majitel slyšel a schválil.** Střihy (v ms) drží `tools/asset-pipeline/recipes/voices.yaml`. Nástroj je jen srovná na
   stejnou hlasitost jedním násobkem a zakóduje: žádný limiter, ozvěna ani úprava barvy.
4. **Hlasitost −22,5 LUFS** (jeden kanál, z obou reproduktorů je slyšet jako −19,5), špička nejvýš −1,5 dBTP. Návrh počítal s −16 LUFS: na to by se
   93 z 99 klipů musely stlačit špičky a schválený zvuk by se změnil. Hudbu pod hlasem klient ztlumí, takže hlas vyniká i tak. Klip, kterému by špička i tak
   přelezla, je tišší přesně o to, co potřebuje, nejvýš o 1 dB (dodatek 25. 12.).
5. **AAC-LC v `.m4a`, mono, 44,1 kHz, 64 kbit/s, jediný formát.** Přehraje ho každý prohlížeč včetně Safari; Ogg Opus umí `decodeAudioData` v Safari až od
   verze 18.4 a druhý formát by jen zdvojil soubory. Kóduje `afconvert`, který je v každém macOS; měření hlasitosti (ITU-R BS.1770), pauzy a střih jsou vlastní
   výpočet (`pcm.ts`). Čas, který kodér do souboru zapisuje, nástroj nuluje, aby stejný vstup dal stejné bajty. ffmpeg ani jiná závislost není potřeba, CI
   jen porovnává otisky.
6. **Nové id licence `LicenseRef-RonnAge-NC`** = vlastní dílo vyrobené službou, která dovoluje jen nekomerční užití; jen s `own: true`, nikdy CC0. Mají ho hlasy,
   malované ikony, portréty, výbava a zbraně. Povrchy oken kreslí vlastní skript, zůstává jim `LicenseRef-RonnAge`.
7. **Hlasy jsou umělé a hra to řekne.** Vznikly z hotových hlasů knihovny služby; projekt žádný hlas neklonoval a o napodobení skutečného člověka nežádal. Jména použitých
   hlasů, tarif a SHA-256 nahrávek jsou v `content/licenses/ronnage-voices.txt`. Řádek „Hlasy: umělé hlasy Eleven v4 přes OpenArt, žádný skutečný herec“
   je v „O hře“ (`ui.about.authors.voices`).
8. **Pozdrav je přídavek, nikdy překážka** ([client-voice.md](../modules/client-voice.md)). Hraje jen klient, server o něm neví. Jeden hlas naráz, bez fronty; konec rozhovoru ho
   utne, stejný člověk pozdraví nahlas nejdřív za minutu, klip, který nestihne přijít do 400 ms, nezazní. Klipy se stahují, až když je člověk do 14 m, a se
   ztlumenými hlasy vůbec. Hudba a okolí pod hlasem ustoupí vlastními uzly, posuvníky hráče se nehýbají.

## Zvažované možnosti

- **Jiná, kratší slova než v textu:** přirozenější, ale hráč by četl něco jiného, než slyší, a změnu textu by nic nepohlídalo.
- **Hlas generovaný za hry:** cena, zpoždění, data hráčů ven a nikdo by ho předem neslyšel.
- **Nechat `LicenseRef-RonnAge`:** neřekl by, že výstup nejde použít komerčně.

## Dodatek 25. 12. 2026: pozdrav na cestě

Lidé, kteří chodí ([ADR 0085](0085-people-of-the-road-and-the-watch.md)), mají vlastní pozdrav `road` pro setkání mezi dvěma zastávkami. Platí pro něj totéž co pro
ostatní: jeden kus textu na obrazovce, jeden hlas, minuta mezi pozdravy téhož člověka bez ohledu na místo. Seznam pozdravů je na jediném místě
(`VOICE_GREETINGS`), berou ho kontrola obsahu, recept nahrávek i katalog klienta.

## Dodatek 25. 12. 2026: čtrnáct nových lidí

Lidé z cest a stráží mají portrét i hlas: 47 pozdravů (42 a 5 na cestě) stejnými hlasy knihovny jako ostatní, dohromady 146 klipů 56 lidí.

- Majitel je poslechl a schválil 25. 12. 2026, bod 3 platí i pro ně; otisk `APPROVED` v `voices.test.ts` kryje všechny.
- **Špička nad limitem = tišší klip.** Dva nové klipy by při −22,5 LUFS přelezly −1,5 dBTP (o 0,1 a 0,6 dB). Limiter by změnil zvuk a tišší celek kvůli dvěma
  klipům by změnil i 99 schválených. Proto je jen ten klip tišší přesně o to, co špička potřebuje, nejvýš o 1 dB. Větší rozdíl je chyba
  a chce jinou nahrávku.
- Strop všech klipů je 5 MB místo 4 MB.

## Dodatek 26. 12. 2026: hlášky kolemjdoucím a strop 10 MB

Majitel chtěl hlášky „na více postav“. 56 vět z nahrávání 25. 12. (`2026-12-25b`, na stránce k poslechu `again2`) měl schválených, ale nevešly se do 5 MB a rozhovor o ně neuměl požádat.

- **Říkají je lidé tomu, kdo jde kolem** (`pass1`), ne v rozhovoru: k tomu byly psané jako druhý pozdrav a po první větě rozhovoru by nikdy nepřišly na řadu. Bod 2 platí beze
  změny, text je jen celý v bublině nad hlavou místo na listu rozhovoru. Kdy a kdo, rozhoduje klient podle čísel v `content/voices.yaml`.
- **Strop všech klipů je 10 MB místo 5 MB.** Celá hra smí mít 128 MB (rozhodnutí majitele z téhož dne), klipy mají 6,2 MB a zbytek stačí na 80 připravených vět i další kapitolu.
  Vstup do hry se nemění ani o bajt: hlasy jsou `lazy` a hláška se stahuje, až když je rozhodnuto, že zazní.
- Čtyři zvažované cesty: věta pro každého kolem (náměstí Lipovce by mluvilo pořád), slova jen v Deníku (nikdo by nevěděl, kdo to řekl), němé bubliny lidí bez nahrávky
  (vedle mluvících by vypadaly jako chyba) a hlas slábnoucí se vzdáleností (na 6 m rozdíl není slyšet, na iPadu by jen zanikl). Žádná se nepoužila.

## Dodatek 29. 12. 2026: nahrávky přímo z ElevenLabs

Majitel má u ElevenLabs placený tarif Creator a dovolil ho pro hru použít. 124 řádků (22 nahrávek po dvou podáních, dva řádky potřetí) vzniklo tam, stejným modelem Eleven v4; 83 hra uměla přehrát hned, zbylých 41 po doplnění okamžiků v klientovi (24 vět lidí pro chvíli, 17 slov boje; čtyři Soumarova čekají na svého tvora).

- **Jiná licence, stejné schéma:** [placené tarify zahrnují komerční licenci](https://elevenlabs.io/docs/help-center/legal/can-i-publish-the-content-i-generate-on-the-platform.md) a co vzniklo během předplatného, smí se
  tak použít natrvalo (neplatí to pro služby označené jako beta; [seznam modelů](https://elevenlabs.io/docs/overview/models) Eleven v4 tak neoznačuje, čteno 29. 12. 2026). Bod 6 o nich proto neplatí a mají už dřív
  zavedené id `LicenseRef-RonnAge` (vlastní dílo, práva vyhrazena). Manifest dává licenci balíčku, ne souboru, proto druhý balíček `ronnage_voices_own` s vlastním důkazem `ronnage-voices-elevenlabs.txt`. Nové id nevzniklo.
- Starší klipy zůstávají `LicenseRef-RonnAge-NC`, i když je četl týž model: rozhoduje služba a tarif, ne hlas.
- **Bod 3 platí i pro ně:** majitel je poslechl a schválil 29. 12. 2026 večer. Nesou vlastní otisk `OWN_RECORDINGS`, 41 klipů zapojených později má svůj (`OWN_MOMENTS`), starších schválených se to nedotklo.
- **Bod 7 platí i pro ně, jen zní jinak:** řádek v „O hře“ je teď „Hlasy: umělé hlasy Eleven v4 (ElevenLabs, dřívější přes OpenArt), žádný skutečný herec“. Jména hlasů, tarif
  a SHA-256 nových nahrávek jsou v `content/licenses/ronnage-voices-elevenlabs.txt`.
- Dva výkřiky o jednom slově jsou delší, než dovolovalo tempo řeči; výkřik do deseti znaků má vlastní, volnější mez. Pozdravů se to netýká.
- **Věty pro chvíli** (22 z nich: večer, déšť, mlha, po události) nahrazují obyčejnou hlášku kolemjdoucímu a spotřebují její tah, takže se nemluví častěji. Kdy platí, pozná klient z toho, co už ví;
  nová zpráva serveru by byla jen kvůli tomu, kdo se připojí až po nájezdu, a za to nestojí ([client-voice.md](../modules/client-voice.md#věty-pro-chvíli)).

## Důsledky

- **Než hra začne vydělávat,** musí všechno s `LicenseRef-RonnAge-NC` dostat jiný tarif, nebo náhradu; najde to jedno hledání v `content/assets.yaml`. Jestli vyšší
  tarif platí i na starší výstup, podmínky neříkají. Stejného původu jsou i obrázky `art/title.webp` a `art/lobby.webp` (M4.4), které v manifestu nejsou.
- Hlas stojí při výchozích hlasitostech 8–9 dB nad ztlumenou hudbou, v Lipovci s tišší skladbou 14,5 dB (změřeno). Nová hudba = změřit znovu.
- Klipy mají 9,35 MB z 10 (s nahrávkami z 29. 12. 2026), skupina `lazy`: první vstup se nezměnil a nic je nestahuje do zásoby.
- Změna namluvené části textu = nová nahrávka, nebo odebrat řádek z `recipes/voices.yaml` i `content/voices.yaml`.
- Surové nahrávky zůstávají v `assets/vendor/voices/` mimo repozitář. Bez nich nejde klipy vyrobit znovu, stejně jako u ostatních archivů.
- Výchozí hlasy ElevenLabs (mezi nimi Jessica) končí 31. 12. 2026. Pozdější oprava Vesny, Nely, Zory nebo Milady by mohla znamenat jiný hlas pro všechny čtyři, proto je lepší poslechnout 47 nových klipů do té doby.
  Totéž platí pro všech 124 řádků z 29. 12. 2026: i ty čtou hotové hlasy služby. Poslechnout je a případnou opravu nahrát je potřeba do 31. 12. 2026, později už stejný hlas nemusí být k mání.
