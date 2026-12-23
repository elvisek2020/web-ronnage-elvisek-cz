# Aplikace pro macOS a Windows (`desktop/`)

> Nejde o herní modul simulace ani o část workspace: `desktop/` je samostatný balíček (npm, vlastní
> `package-lock.json`). Rozhodnutí a bezpečnostní model: [ADR 0054](../adr/0054-desktop-shell.md).

## Účel

Okno s vlastní ikonou nad živou hrou `https://ronnage.elvisek.cz` v jádru Chromium. Nová verze hry
novou aplikaci nepotřebuje. Nová aplikace je potřeba jen kvůli Electronu nebo chování okna.

## Soubory

| Soubor                | Obsah                                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------------------------- |
| `src/rules.js`        | co aplikace dovolí: adresa hry, navigace, požadavky, oprávnění, přepínače příkazové řádky (čisté funkce) |
| `src/connection.js`   | kdy otevřít hru, kdy ukázat vlastní stránku a kdy to zkusit znovu; rozpoznání chyb (čisté)               |
| `src/window-state.js` | velikost, místo a celá obrazovka mezi spuštěními (`window-state.json` v profilu)                         |
| `src/menu.js`         | česká nabídka a nabídka pravého tlačítka v textových polích jako šablony                                 |
| `src/page-probe.js`   | co aplikace čte ze stránky hry a kdy probudí zvuk                                                        |
| `src/shell-pages.js`  | vlastní stránky přes schéma `ronnage-shell:` (pevný seznam souborů, CSP); stránka sama je v `src/shell/` |
| `src/diagnostics.js`  | text „Kopírovat diagnostiku“                                                                             |
| `src/guard.js`        | napojení pravidel na session a okna Electronu                                                            |
| `src/main.js`         | start, okno, zavírání, zapojení všeho                                                                    |
| `src/cs.json`         | všechny české texty                                                                                      |
| `config/*.js`         | balení: `mac.js`, `win.js`, `mac-dev.js` (vývojový build), společné `base.js`                            |
| `scripts/icons.js`    | ikony z vlastního emblému; výsledky v `build/` se commitují                                              |
| `smoke/`              | zkouška zabalené aplikace proti jednorázovému serveru                                                    |
| `scripts/release.js`  | kontrola verze a značky, dotaz, zda verze ještě není vydaná, `latest.json` a `SHA256SUMS`                |

## Chování

**Klávesy.** Nabídka nemá zavření okna, běžné načtení stránky ani zvětšení, takže `Cmd`/`Ctrl` + `W`, `R`,
`+`, `-` a `F5` ve hře nic nezpůsobí.

| Akce             | macOS               | Windows                                            |
| ---------------- | ------------------- | -------------------------------------------------- |
| Celá obrazovka   | `Ctrl+Cmd+F`, `F11` | `F11`                                              |
| Načíst hru znovu | `Ctrl+Alt+Cmd+R`    | `Ctrl+Alt+Shift+R`                                 |
| Ukončit          | `Cmd+Q`             | `Alt+F4`                                           |
| Nabídka aplikace | lišta nahoře        | pravé tlačítko na záhlaví okna nebo `Ctrl+Shift+M` |

`F11` na macOS často zabírá systém („Ukázat plochu“), pak platí `Ctrl+Cmd+F`. Na Windows není lišta
nabídky vidět schválně: samotný `Alt` by jí předal klávesnici a hra `Alt` používá.

**Pravé tlačítko** v textovém poli (přihlášení, chat, hlášení chyby) nabídne Vyjmout, Kopírovat, Vložit
a Vybrat vše. Jinde patří hře.

**Celá obrazovka a přepínač ve hře (Nastavení → Grafika, od M4.16, `apps/client/src/ui/fullscreen.ts`).** Po `F11`, z nabídky i po startu
s obnovenou celou obrazovkou je `document.fullscreenElement` prázdný a v aplikaci neplatí ani
`(display-mode: fullscreen)` (změřeno). Přepínač se proto řídí takhle:

- za zapnutou brát celou obrazovku stránky (`document.fullscreenElement !== null`) **nebo** stránku velkou
  jako displej (`innerWidth === screen.width && innerHeight === screen.height`) a sledovat
  `fullscreenchange` i `resize`. Na MacBooku s výřezem nemusí velikost přesně sedět, pak ukáže „vypnuto“;
  první zapnutí a vypnutí to srovná;
- zapínat přes `document.documentElement.requestFullscreen()` a hned potom zavolat
  `navigator.keyboard?.lock(['Escape'])`, jinak `Esc` místo zavření okna hry ukončí celou obrazovku
  (aplikace to dovoluje, Safari tohle rozhraní nemá);
- vypínat přes `document.exitFullscreen()`. Když `fullscreenElement` chybí (celá obrazovka okna), v aplikaci
  stačí nejdřív `requestFullscreen()` a pak `exitFullscreen()`: aplikace tím ukončí i celou obrazovku okna.
  V běžném prohlížeči to nejde. Nápověda pod přepínačem pak jmenuje klávesu systému: na macOS `Ctrl+Cmd+F`,
  jinde `F11`. O `Esc` mluví, jen když je na celé obrazovce stránka sama.

**Zavření.** Když je postava ve světě, aplikace se zeptá. Zavírá se běžnou cestou, takže se hra se serverem
rozloučí a postava nečeká 20 s na obnovení spojení. Na načtení hry znovu se ptá také. Při vypínání počítače
se neptá (30 s; když vypnutí něco zruší, otázka zase platí).

**Přihlášení** drží v trvalém profilu. Cookie se mění při každém použití, proto se zapisuje na disk hned
po změně; přežije i násilné ukončení. Odkazy z e-mailů (ověření, nové heslo) otevírá běžný prohlížeč.

**Vlastní stránky:** bez internetu, server nenalezen, údržba (502–504), server neodpovídá, špatný certifikát,
pád, opakované pády. Nové pokusy po 2, 3, 5, 8, 13, 20 a pak 30 s (± 20 %). „Zkusit znovu“ hned ukáže
„Zkouším…“ a po neúspěchu to napíše. „Server neodpovídá“ se ukáže i tehdy, když stránka hry přijde, ale
její program se nenačte (chyba 400 a vyšší) nebo se do 45 s nerozběhne (`ERR_GAME_NOT_STARTED`).

**Hlášení problému:** Nápověda → Kopírovat diagnostiku a vložit do „Nahlásit chybu“ ve hře. Když hra
v aplikaci nejde spustit, stejný formulář je ve hře otevřené v prohlížeči.

**Kde jsou data:** macOS `~/Library/Application Support/RonnAge`, Windows `%APPDATA%\RonnAge`. Odinstalace je
nechává; smazání složky = odhlášení a výchozí nastavení.

## Vedle Safari

- Aplikace má **vlastní přihlášení**. Po něm s účtem přijde ze Safari (a zpátky) ovládání, kamera, zobrazení, chat,
  průvodce, sledované úkoly, špendlíky i prozkoumaná mapa ([client-account-settings.md](client-account-settings.md),
  od M4.16). V každém zařízení zvlášť zůstává grafika, zvuk, velikost rozhraní, celá obrazovka a monitor výkonu.
- Stejná postava v obou najednou nejde: novější vstup odpojí starší a ten se sám nevrátí. Dvě různé
  postavy, i jednoho účtu, spolu ve světě být můžou.
- Verze jádra je v nabídce RonnAge → O aplikaci (Windows: Nápověda).

## První spuštění bez podpisu

Aplikace zatím nemá placený podpis, systém proto varuje. Obecnou ochranu počítače **nevypínej**, stačí
výjimka pro tuhle jednu aplikaci.

**macOS** (Apple čipy `arm64`, starší Intel `x64`; macOS 13 a novější)

1. Otevři `.dmg` a přetáhni RonnAge do složky Aplikace.
2. Spusť ji. macOS napíše, že ji nemůže ověřit. Okno zavři tlačítkem Hotovo, **ne** „Přesunout do Koše“.
3. Do hodiny otevři Nastavení systému → Soukromí a zabezpečení → dole v části Zabezpečení klikni na **Přesto
   otevřít** a potvrď to heslem.

Příště už se spouští normálně. Po každé nové verzi se postup opakuje. Kdo umí Terminál, může místo kroků
2 a 3 odebrat značku staženého souboru jen téhle aplikaci:
`xattr -dr com.apple.quarantine /Applications/RonnAge.app`. Značku dává stažení z webu, AirDrop i příloha
zprávy. Aplikace zkopírovaná přímo na Macu, kde vznikla, ji nemá a otevře se rovnou.

**Windows** (10 a 11, 64 bitů)

1. Spusť `RonnAge-…-setup.exe`. Instaluje se jen pro tvůj účet, bez práv správce.
2. Když se ukáže „Systém Windows ochránil váš počítač“, klikni na **Další informace** → **Přesto spustit**.
3. Když Windows 11 napíše, že aplikaci zablokovala funkce **Smart App Control** (Inteligentní řízení
   aplikací), a tlačítko „Přesto spustit“ chybí, ochranu **nevypínej** a hraj v prohlížeči. Výjimku pro jednu
   aplikaci Windows neumí, pomůže až podepsaná aplikace.

Názvy tlačítek odpovídají nápovědě Applu a Microsoftu z prosince 2026; nejkratší podobu ukazuje okno
ke stažení (`content/i18n/cs.desktop.yaml`), měň obojí.

Bez instalace: rozbal `RonnAge-…-win-x64.zip` (na serveru není, vzniká jen `npm run pack:win`) a spusť
`RonnAge.exe`. Lišta nabídky není vidět, proto k odkazu
na stažení napiš i `F11` (celá obrazovka) a `Ctrl+Shift+M` (nabídka). Úplně první start je
nechá 3 s na úvodní stránce aplikace.

**Novější verze přes starší:** ukonči RonnAge, na Macu nahraď aplikaci ve složce Aplikace, na Windows spusť nový
instalátor. Přihlášení i nastavení zůstanou, varování systému se objeví znovu.

## Ke stažení ze serveru hry

Hráč stahuje z `https://ronnage.elvisek.cz/download/`, ne z GitHubu. Cesta balíčků:

```text
.github/workflows/desktop.yml → image …-downloads:<verze aplikace> → služba `downloads` → nginx klienta → /download/
```

| Část                        | Kde                                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------ |
| image s balíčky             | `ops/downloads/` (nginx bez práv roota; jen tři balíčky, `latest.json` a `SHA256SUMS`)           |
| služba                      | `downloads` v compose, profil `downloads`, síť `ronnage_downloads` jen s klientem                |
| veřejná cesta a limity      | `location /download/` v `apps/client/nginx/server.conf`, zóny v `nginx.conf`                     |
| nabídka v klientovi         | `apps/client/src/desktop/` (soubor, systém), `apps/client/src/ui/desktop-app/` (tlačítko a okno) |
| texty                       | `content/i18n/cs.desktop.yaml`, povinné klíče `tools/content-build/src/desktop-i18n-keys.ts`     |
| společný tvar `latest.json` | `desktop/test/latest.example.json`: testuje se jím skript i klient                               |

- **Nginx.** Jméno služby se hledá až při požadavku, takže bez ní klient normálně nastartuje a všechno pod
  `/download/` je obyčejné 404, nikdy úvodní stránka hry. Do služby nejde cookie ani token.
- **Limity:** 3 stahování najednou z jedné adresy, 12 celkem (další dostane 429), každé nejvýš 3 MB/s. Celkem
  tedy nejvýš asi 36 MB/s (290 Mb/s). Když je linka serveru slabší, sniž `limit_rate` nebo číslo 12. Přerušené stahování naváže (ranges).
- **Cache:** balíčky rok (`immutable`, verze je ve jménu), `latest.json` a `SHA256SUMS` se ověřují vždy.
- **`/download/`** (i bez lomítka) přesměruje na `/#download`: úvodní obrazovka s otevřeným oknem. Tohle je
  adresa k rozeslání. Kde okno otevřít nejde, řekne to jednou řádek pod nabídkou: na telefonu, tabletu a Linuxu, že
  aplikace je jen pro Mac a Windows (adresa `/#download` v prohlížeči zůstane, aby šla poslat dál), na Macu
  a Windows bez platného `latest.json`, že aplikace teď ke stažení není. Při běžné návštěvě se neukáže nikdy.
- **Úvodní obrazovka** při každém zobrazení na pozadí přečte `/download/latest.json` (limit 4 s, kontrola
  Zodem). Když chybí nebo nesedí, nic se neukáže a hráč o ničem neví; v konzoli prohlížeče zůstane jen 404.
  Tlačítko „Stáhnout aplikaci“ vypadá jako ostatní tlačítka nabídky a stojí o jedno prázdné místo níž. Vidí ho
  jen Mac a Windows 10/11, ne telefony, tablety a Linux.
- **Okno „Stáhnout aplikaci“** je schválně jednoduché (rozhodnutí uživatele): řádek s velikostí a tlačítkem pro
  každý balíček a verze aplikace, všechna tlačítka stejně velká. První je systém hráče, u Macu Apple čip, pak Intel (Safari čip neprozradí).
  Jak otevřít nepodepsanou aplikaci, řekne jedna věta až po kliknutí na „Stáhnout“. Součty jsou jen v `SHA256SUMS`.
- **V aplikaci** (User-Agent `RonnAge/<verze>`) se nic ke stažení nenabízí. Když je na serveru novější verze,
  je pod nabídkou „Je nová verze aplikace …“. Odkaz míří na `/#download` do nového okna a to aplikace
  vždycky předá systémovému prohlížeči; pravidla v `rules.js` a `guard.js` se kvůli tomu neměnila. „O hře“
  ukazuje verzi aplikace.

### Vydání

1. Zvyš `version` v `desktop/package.json` (tvar `x.y.z`) a změnu dostaň do `main`. Jedna verze se vydává jen
   jednou: hráči i mezilehlé cache drží soubory rok, proto workflow existující verzi odmítne. Ptá se registru na
   začátku a znovu těsně před odesláním image; když registr neodpoví jasně, běh skončí chybou a stačí ho spustit
   znovu.
2. GitHub → Actions → **Build Desktop App** → Run workflow, nebo značka `desktop-v<verze>` (musí sedět
   s `package.json`). Obojí jen nad commitem, který už je v `main`, jinak první krok skončí chybou. Běžný push nic
   nestaví a značka nespouští CI hry.
3. Workflow po řadě: testy a verze (Linux), instalátor Windows včetně zkušebního spuštění, balíčky macOS (jeden
   běh pro oba čipy), image pro `linux/amd64` a `linux/arm64`. Souhrn běhu napíše, co patří do `.env`.
4. Na serveru změň `RONNAGE_DOWNLOADS_TAG` a obnov jen službu `downloads` (README, „Před nasazením aplikace ke
   stažení“). Hry se to nedotkne.

**Cena jednoho běhu** (soukromé repo, ceník z 23. 12. 2026: Linux 0,006, Windows 0,010, macOS 0,062 USD za
začatou minutu). Časy jsou odhad, workflow ještě neběželo; oba čipy se na Macu mini M4 balí 26 s:

| Část           | Odhad   | USD           |
| -------------- | ------- | ------------- |
| macOS          | 4–6 min | 0,25–0,37     |
| Windows        | 6–9 min | 0,06–0,09     |
| Linux (2 joby) | 3–5 min | 0,02–0,03     |
| **celkem**     |         | **0,33–0,49** |

Odečítá se z měsíčního kreditu účtu (Free 12 USD). Nejhorší případ podle časových limitů jobů je asi 1,30 USD.
Chyba na Linuxu nebo Windows se pozná dřív, než se rozběhne macOS. Úložiště image je v GHCR zatím zdarma,
mezivýsledky (asi 350 MB) se po dni mažou. Jejich úložiště GitHub počítá po hodinách za celý měsíc: jeden běh
spotřebuje asi 8 GB-hodin, tarif Free jich má 360 (500 MB × 720 h, společně s ostatními artefakty účtu). Kdyby nahrání
přesto odmítl kvůli úložišti, smaž artefakty starších běhů (Actions → běh → Artifacts) nebo počkej na nový měsíc.

### Zkouška na vlastním počítači

```bash
node desktop/scripts/release.js manifest /cesta/k/balickum     # jen tři soubory jedné verze
RONNAGE_DOWNLOADS_FILES=/cesta/k/balickum docker compose --profile downloads up -d --build
pnpm e2e -- entrypoint                                         # bod 7: rozsahy, typy, cache, 404
```

## Vývoj a balení

Projekt leží ve složce synchronizované přes iCloud. Ta rozbíjí podpisy a symbolické odkazy aplikací, proto se
instaluje, spouští a balí **jen v kopii mimo iCloud**; v repu nikdy nezůstává `node_modules` ani výstup:

```bash
rsync -a --delete --exclude node_modules --exclude 'dist*' desktop/ /cesta/mimo/icloud/desktop/
cd /cesta/mimo/icloud/desktop && npm ci --ignore-scripts
npm test             # node --test, bez obrazovky a bez Electronu
npm start            # nezabaleno; RONNAGE_DESKTOP_URL=http://127.0.0.1:8080 = místní server
npm run pack:mac     # dmg + zip pro arm64 a x64 do dist/
npm run pack:win     # instalátor + zip; jde i na Macu
npm run release:mac  # jen dmg pro oba čipy; to, co staví GitHub (release:win = jen instalátor)
```

- Na Macu nastav při balení pro Windows `USE_SYSTEM_WINE=true`: Wine potřeba není a electron-builder si ho
  pak ani v nouzi nestáhne.
- Před každým sestavením spusť `npm audit`. K 23. 12. 2026 hlásí 10 balíčků (5 vážných, 5 středních), všechny
  pod `electron-builder` (`tar`, `plist`, `minimatch`, `semver`). Týkají se jen počítače, který balí, do
  aplikace se žádný balíček nedostane. Verze násilím nezvedej, počkej na nový electron-builder.
- `npm start` je vývojový build díky `ronnage.channel` v `package.json`; ostrý ho přepisuje v `config/base.js`.
- Nová verze aplikace = `version` v `desktop/package.json` (vlastní číslo, nesouvisí s verzí hry).
- Verze Electronu a electron-builderu jsou přesné. Před změnou přečti
  [breaking changes](https://www.electronjs.org/docs/latest/breaking-changes) a spusť zkoušku v běhu.

Vývojový build (`npm start` nebo `npm run pack:mac-dev`) má titulek „RonnAge (vývoj)“, vlastní profil
`RonnAge Dev` a jen on zná proměnné `RONNAGE_DESKTOP_URL` (adresa tohoto počítače), `RONNAGE_DESKTOP_PROFILE`
(jiná složka profilu) a `RONNAGE_DESKTOP_INACTIVE=1` (okno nevezme klávesnici). Nikomu ho nedávej.

## Testy

- `test/*.test.js`: adresa hry, přepínače, navigace, požadavky, oprávnění, pokusy o návrat, pády, soubor
  stavu okna, nabídka (žádné nebezpečné klávesy), soubory a CSP vlastních stránek, texty pro každý důvod,
  atributy, které aplikace čte z klienta.
- **Zkouška v běhu** `smoke/run.js` (proměnné jsou v hlavičce): řídí zabalený vývojový build přes inspektor
  hlavního procesu. Projde úvod, přihlášení, svět, chat s kopírováním, klávesy, celou obrazovku,
  pravé tlačítko, bezpečnostní pravidla, otázku při zavření, výpadek serveru, webu a sítě, stránku bez
  programu, pád, druhý start a odmítnutý certifikát. Okno přitom zůstává v pozadí, takže
  nabídku Upravit (`Cmd+C`, `Cmd+V`) je potřeba vyzkoušet rukou. Jen proti jednorázovému serveru
  s testovacím účtem, **nikdy proti produkci**.
- `release.test.js`: verze a značka, odpovědi registru, `latest.json`, odmítnutí neúplného souboru, spouštěče
  a pořadí kontrol workflow, odkaz na novou verzi. Testy běží i v CI hry (nepotřebují žádný balíček).
- Workflow `desktop.yml` aplikaci pro Windows po sestavení spustí, zavře a zkusí zakázané přepínače.

## Naměřeno (1.0.0, Mac mini M4, 23. 12. 2026)

| Co                                        | Hodnota                       |
| ----------------------------------------- | ----------------------------- |
| Úplně první start nové kopie do úvodu hry | 3,2–4,0 s                     |
| Další starty do úvodu hry (produkce)      | 0,6–1,3 s                     |
| Paměť (součet procesů) na úvodu           | 0,5–0,7 GB                    |
| Paměť ve světě                            | 0,9–1,5 GB                    |
| Stažení macOS `arm64` (dmg / zip)         | 118 / 114 MB, na disku 250 MB |
| Stažení macOS `x64` (dmg / zip)           | 125 / 121 MB, na disku 257 MB |
| Windows instalátor / zip                  | 103 / 142 MB, na disku 312 MB |

Součet pracovních sad počítá sdílenou paměť Chromia vícekrát, skutečná spotřeba je nižší.
