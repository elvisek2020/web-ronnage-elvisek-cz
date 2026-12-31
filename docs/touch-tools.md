# Nástroje pro dotykové ovládání

Dva místní nástroje, které pouštějí **skutečnou hru** a sahají na ni prsty ([M6.7](milestones/M6.7.md), [client-touch.md](modules/client-touch.md)).
Nejsou součástí CI ani `pnpm check`, nic neinstalují a nemají vlastní závislosti.

|             | `tools/touch-check`                                         | `tools/ipad-sim`                                                       |
| ----------- | ----------------------------------------------------------- | ---------------------------------------------------------------------- |
| Prohlížeč   | Chrome z tohoto počítače, bez okna, s dotykem               | skutečné Safari v simulátoru iPadu, bez okna                           |
| Co dokáže   | rozměry, překryvy, texty, porovnání obrázků, prsty v Chromu | kliknutí a dva prsty tak, jak je dělá Safari, klávesnice, ikona, lišty |
| Co nedokáže | Safari                                                      | rychlost, paměť, zastavení na pozadí, jak to sedí v ruce               |
| Potřebuje   | Google Chrome, `pnpm install`, `pnpm content:build`         | navíc Xcode se simulátorem iOS 26 nebo novějším a `xcodegen` (`brew`)  |
| Jak dlouho  | asi 40 s na jeden rozměr                                    | 2–3 minuty, poprvé navíc minuta stavby                                 |

Oba spouštějí tutéž hru (`tools/touch-check/lab/`): klienta z Vite a skutečný kód serveru s úložištěm v paměti, jen na `127.0.0.1`. Účet
s postavou si vyrobí samy, po skončení nic nezůstane. Databáze ani Docker nejsou potřeba. Porty začínají na 5870 (`--port`).
Řídicí port laboratoře i `hub.mjs` poslouchají jen toho, kdo zná náhodný klíč tohoto spuštění (jinak 403): na `127.0.0.1` dosáhne i cizí stránka otevřená v prohlížeči.
Proto se `server.mjs` pouští jen přes `lab.mjs` a mluví se s ním přes `lab.control`.

## `tools/touch-check`

```bash
node tools/touch-check/check.mjs                              # všechny rozměry a okna, výpis toho, co je špatně
node tools/touch-check/check.mjs --sizes 11,13 --scenes hud,bag --out <složka>
node tools/touch-check/check.mjs --fingers --sizes 13         # ťuknutí, tažení, druhý prst
node tools/touch-check/check.mjs --strict                     # skončí chybou, když něco nesedí
```

- **Rozměry** `13` (1373 × 889), `13-home` (ikona na ploše), `11` (Safari s víc kartami), `11-air`, `mini`. Jen jménem `portrait` (svět na výšku kryje výzva k otočení) a telefony `phone…`. S `--mouse` 1920, 1440, 1280, 1024.
- **Obrazovky před světem** `welcome` (uvítání telefonu, jinde rovnou `entry`), `entry` („Jak chceš hrát?“), `login`, `register`, `title`, `news`, `about`, `title-settings`, `logout`, `lobby`, `delete`, `create`.
- **Host** (G1) `guest-new`, `guest-hud`, `guest-menu`, `guest-lobby`, `guest-title`, `guest-logout`, `guest-form`, `guest-question`, `guest-turned`, `guest-name`:
  jeden skutečný host od „Hrát“ po vlastní jméno, jeden krok po druhém. Laboratoř e-mail neověřuje, takže je hráčem hned.
- **Telefon** (`phone.mjs`): rozměry `phone-tabs`, `phone`, `phone-home`, `phone-small`, `phone-least` (malý iPhone s řadou karet, 280 bodů), `phone-android` a na výšku `phone-upright`, `phone-upright-small` nastaví i obrazovku, prohlížeč a okraje telefonu, jinak by
  hra telefon nepoznala. Jen s nimi jsou scény `phone-drawer`, `-bar`, `-pick`, `-outer-card`, `-chat`, `-chat-write` (nakreslená klávesnice), `-event`, `-notice`, `-target`, `-fight`, `-fight-bar`, `-fight-all`, `-mark`
  (ohlášená rána a vlastní sesílání), `-stones`, `-tide`, `-quest-done`, `-discovery`, `-refused`, `-window-toast`, `-level`, `-dead`. `phone-lost` a `phone-lost-long` ukončí server: jen jmenovitě, s jedním rozměrem a jako poslední.
  Okna: `phone-window-all` (co všechno může přijít, když je okno otevřené), `-shop-toast`, `-talk-done`, `-quests-side`, `-quests-contracts`, `-quests-done`, `-quest-drop`, `-map-list`, `-report`, `-chat-settings`.
  Jen jmenovitě `phone-lamp` (karta u staré lampy), `phone-smith` (potřebuje obsah s probuzenými přezkami), `staff-tab-1` až `-7` a `staff-give`.
  **`--sheets`** v každé scéně telefonu potáhne každý seznam jedním prstem a každé pole ukáže nad nakreslenou klávesnicí (iPhone 288 bodů, změřeno; Android 200, odhad), a vypíše, co se nehnulo nebo není vidět.
  `--fingers` na telefonu zkusí páčku, druhý prst, kameru, karty kruhů a zásuvku.
  Úvodní nabídka (`title`, `guest-title`) má na iPhonu i poznámku o ikoně, jako po první hře. Verze hry není ovládací prvek, ale když leží přes nějaký, nástroj to řekne („by the version“).
- `LAB_SMTP_PORT=<port>` = laboratoř posílá e-maily do `tools/mail-sink` na 127.0.0.1 a ověření vyžaduje. Tak jde proti ní pustit i E2E
  (`pnpm e2e -- guest --base-url http://127.0.0.1:5870`, `RONNAGE_E2E_MAIL_SINK_URL`).
- **Okna** `hud`, `bag` (`-thing`, `-worn`, `-destroy`), `skills`, `quests`, `map`, `menu`, `settings` (`-audio`, `-interface`, `-controls`, `-camera`), `feedback`,
  `answer` (R3: půjčená odpověď na liště i pod palcem), `staff` (karta správce) a `lesson` (záložka „Odpověď“ u Alžběty; postava pak má nejvyšší úroveň) a `companion` (rámeček a nabídka Toníka; `companion-food` = letí bochník a rámeček říká „Jen kouká“), všechny jen jmenovitě přes `--scenes`, `answer-deep` (půjčená šestka), `skills-answer` (karta odpovědi v knize), `lesson-open` a `lesson-all` (P6, s `--open-ranks 6`), `talk`, `offer`, `shop` (`-sale`), `chest` (`-thing`, `-gold`), `stone`, `fame`, `finds` (police v Brodci), `map-stone`, `quests-task`. Družina (D1) má `party`, `party-steps`, `party-signs`, `party-menu`, `party-target`, `party-sheet`, `party-card`, `party-window`, `party-alone`, `party-offer` a `party-map`, jen jmenovitě
  a jen nad obsahem, kde je vzhůru (`balance.party.enabled: true`, jako v repu): kamarády řekne klientovi laboratoř sama (`lab.tell(zpráva, obsah)`), druhý hráč není potřeba. Nové okno = řádek v tabulce `WORLD` (`check.mjs`); kam nejde dojít, tam postavu
  přenese `goTo` (`lab.move`).
- **„Uživatelé“ ve správě hry (U1):** `accounts-list`, `accounts-one`, `accounts-bag`, `accounts-shared`, `accounts-search`, `accounts-guests`, jen jmenovitě a všechny v tomhle pořadí (jedna navazuje na druhou).
  Postava patří adminovi a lidé jsou vymyšlení (`lab/people.mjs`, vždy tytéž, `lab.people(id)`); jeden z nich se tváří, že je ve hře.
- **Tři dovednosti pod palcem:** `thumb` a `thumb-card`, `-card-2`, `-card-3` (podržená), `-tonik`, `-all` (Toník, dva přátelé mimo hru a pruh události), `-party`, `-stone`, `-talk`, `-bag`, `-answer`, `-answer-go`, jen jmenovitě; postava má od začátku sedm sledovaných
  úkolů (`lab.tracked(id, počet)`). `--level 23` = jiná úroveň postavy než 8.
- Boti: server laboratoře má i jejich plán (`lab.bots`), služba `apps/bots` se k němu připojí, když dostane `LAB_BOTS_TOKEN` (vnitřní rozhraní na portu + 3).
  `lab.settle(tvor, [[x, z, směr], …])` přemístí nejbližší tvory jednoho druhu i s domovem, `lab.creatures(tvor, místo)` je vypíše, `lab.clear({x, z, radius, to, stay})` pošle z okolí pryč ostatní, `wears` v `lab.prepare` = co má postava na sobě.
  `lab.staff(id, 'admin')` = admin místo GM. `lab.bugReports.all()` = co přišlo přes „Zpětnou vazbu“.
- Moře (P1): `WORLD_CLOCK_OFFSET_S` v prostředí nástroje posune čas světa, takže se na vodu nečeká (jeden příliv má 1 488 s).
- `--class class.rune_mage` = jiné povolání postavy.
- `--open-ranks 6` = obsah stromu s otevřenými hodnostmi odpovědi, i když v něm spí (P6). Rozměry `full-13`, `full-11`, `full-mini` (1373 × 922, 1194 × 834, 1133 × 744) jen jmenovitě přes `--sizes`.
- `RONNAGE_CONTENT_BUNDLE=<soubor>` = jiný obsah pro server i klienta laboratoře, třeba s něčím, co v repu ještě spí.
- U každého vypíše ovládací prvky, které prstu nedají 44 × 44 px (měří se skutečné místo, ne kresba), prvky mimo stránku, zakryté prvky
  a texty, které mluví o klávese nebo myši. Co už o rozměru řekl, neopakuje, jen spočítá.
- `--safe 20` okraj, který si iPad dole nechává; Chrome sám žádný nemá, proto se do stránky ve světě vloží (0 = bez něj).
- `--ui-scale 1.3` velikost rozhraní, `--quality medium` kvalita, `--tree <složka>` hra z jiného stromu.
- Na jednom počítači smí běžet jen jeden Chrome naráz: kdo pracuje ve víc stromech, dá všem stejnou složku zámku v `CHROME_LOCK`.

**Důkaz, že se počítač nezměnil:** tytéž obrázky z původního stromu a z nového, bod po bodu. `--still` schová svět a mapy a zastaví pohyb.

```bash
node tools/touch-check/check.mjs --mouse --still --tree <původní strom> --out <a>
node tools/touch-check/check.mjs --mouse --still --out <b>
node tools/touch-check/compare.mjs <a> <b>
```

Okno `first-steps` pustí průvodce znovu z Nastavení a ukáže jeho kartu s prvním krokem.

Popisky atlasu (`map`) se občas rozmístí jinak i dvakrát v témže stromu. Když se liší, pusť oba stromy znovu.

## `tools/ipad-sim`

```bash
node tools/ipad-sim/check.mjs --pad 11 --out <složka>         # 13, 11 nebo mini; --upright = na výšku
```

Vypíše, co udělaly dva prsty na světě a na chatu, prst, který leží, slot pod druhým prstem a psaní do chatu. Čte to člověk, odpovědi se s dráhami
mění. Vlastní zkoušku napiš nad `startPad` (`pad.mjs`): `open`, `tap`, `tapOn`, `fingers`, `type`, `js`, `picture`, `system` (prvek systému podle nápisu).

**Jak to funguje:** `UITests/Driver.m` je test XCUITest, který nic netestuje. Bere si příkazy z `hub.mjs` a hraje je jako události XCTest, protože jen ty umějí
víc prstů s vlastními časy. Do stránky vloží Vite `probe.js`, který hlásí události a spouští, na co se Mac zeptá. Projekt pro Xcode vyrábí
`xcodegen` do `~/Library/Caches/ronnage-ipad-sim`.

**Pasti:**

- Simulátor se na konci vždy vypne. Po násilném ukončení ho vypne `xcrun simctl shutdown all`.
- Druhý prst, který začne později, dostane od XCTest na začátku ještě jeden dotyk dlouhý 0 ms. Hra ho pozná a nic za něj nestiskne
  (`second-finger.ts`), do té doby se přepínač stránek lišty pod druhým prstem obrátil dvakrát.
- `timeStamp` dotyku někdy neplatí: i skutečné ťuknutí dostalo pro začátek a konec tentýž čas, stránka o nich přitom slyšela 80 až 100 ms po sobě.
- Schování klávesnice jejím tlačítkem zapne simulátoru natrvalo automatické schovávání a dál se ukazuje jen malá lišta (kolem 70 px). `pad.mjs` ho při každém
  startu vypne. Kdo klávesnici schová uprostřed zkoušky, dostane lištu až do dalšího startu.
- Když se zvedne první prst dřív než druhý, XCTest jejich čísla (`pointerId`) prohodí. Zkouška, která na tom stojí
  (palec pustí páčku, druhá ruka drží dál), z toho nesmí soudit nic o hře. Na skutečném skle to nikdo neviděl.
- Postava ve světě stojí dřív, než zmizí načítací obrazovka, a ta prsty vezme. První tah dvěma prsty pak kamerou „někdy“ neotočil (při první návštěvě vždy). `check.mjs` proto čeká, až je uprostřed stránky plátno;
  vlastní zkouška ať dělá totéž.
- Dvě karty se stejnou adresou odpovídají obě, proto má každá otevřená stránka v adrese vlastní značku.
- Události XCTest nemají veřejnou hlavičku. Když je nový Xcode přejmenuje, mění se jen `Driver.m`.
