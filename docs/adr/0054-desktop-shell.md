# ADR 0054: Aplikace pro macOS a Windows – tenký obal nad živou hrou v Electronu

- **Stav:** přijato
- **Datum:** 2026-12-23
- **Navazuje na:** ADR [0003](0003-deployment-topology.md) (jeden veřejný vstup),
  [0005](0005-auth-sessions.md) (relace v cookie), [0013](0013-client-shell-settings-audio.md) (zvuk po
  gestu), [0014](0014-asset-pipeline.md) (assety a licence)
- **Popis a návody:** [docs/modules/desktop.md](../modules/desktop.md), kód: `desktop/`

## Kontext

RonnAge je hra v prohlížeči a zůstane jí. Samostatná aplikace má přinést vlastní ikonu a okno, celou
obrazovku, klávesy bez kolizí s prohlížečem (`Cmd+W` nezavře hru uprostřed boje) a zvuk bez prvního
kliknutí. Vlastník ji navíc chce používat vedle Safari jako **druhé jádro** (Chromium) pro testování.
Nová verze hry nesmí vyžadovat novou aplikaci a vývoj hry se kvůli ní nesmí měnit.

## Zvažované možnosti

| Možnost                         | Pro                                                                   | Proti                                                                                                             |
| ------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **Electron**                    | stejné Chromium na obou systémech, plná kontrola kláves, oken a zvuku | velká aplikace (stažení kolem 110 MB), bezpečnostní opravy Chromia jen s novou verzí aplikace                     |
| **Tauri**                       | malá aplikace, jádro aktualizuje systém                               | na macOS používá WKWebView, tedy **totéž jádro jako Safari**: druhé jádro by nepřibylo; další jazyk (Rust) v repu |
| **Instalace webu z prohlížeče** | nic se nestaví, manifest webu už existuje                             | klávesy, zvuk a chybové stránky dál řídí prohlížeč; v Safari opět WebKit                                          |

## Rozhodnutí

1. **Electron jako obal, hra se nepřibaluje.** Jedno okno otevírá `https://ronnage.elvisek.cz`. Server
   ani protokol se nemění, klient jen nabízí aplikaci ke stažení (bod 7). Instalace webu z prohlížeče
   zůstává možná vedle toho.
2. **Vlastní složka `desktop/` mimo pnpm workspace**, s vlastním `package.json` a `package-lock.json` (npm).
   Závislosti jsou jen `electron` a `electron-builder` v přesných verzích, za běhu žádné. Kořenový
   ESLint a Prettier složku kontrolují bez výjimek.
3. **Žádný preload a žádné IPC.** Stránka neví, že běží v aplikaci, a nemá co zneužít. Aplikace ze hry jen
   **čte** dva atributy (`data-testid="hud-menu-button"`, `data-sound`) v izolovaném světě skriptů.
   Když je hra jednou přejmenuje, přijdeme jen o otázku před ukončením a o zvuk bez kliknutí; hlídá to
   test `app.test.js`. Třetí čtená věc je, jestli program hry vůbec něco vykreslil (prvek v `#hud`,
   jakékoli `button` nebo `canvas`). **To musí platit i v budoucích verzích hry**, jinak by ji aplikace
   po 45 s načítala znovu.
4. **Vlastní stránky místo chyb Chromia.** Před každým otevřením hry se aplikace potichu zeptá, jestli hra
   odpovídá. Výpadek, údržba (502–504), špatný certifikát i pád vykreslování ukážou českou stránku
   ve vzhledu hry a aplikace se vrací sama (2 až 30 s, po třech pádech během dvou minut jen tlačítkem).
   Totéž, když stránka přijde, ale její program ne (chyba skriptu, nebo nic do 45 s).
   Výpadek herního serveru při otevřené hře řeší dál hra sama.
5. **Zvuk od začátku.** Samotné `autoplayPolicy` nestačí, hra čeká na důvěryhodné gesto (ADR 0013). Když
   hra hlásí `data-sound="waiting"`, pošle jí okno klávesu `F24`, kterou nikdo nemá a hra ji nezná.
   Ztlumený zvuk zůstane ztlumený.
6. **Celá obrazovka je dvojí:** okna (nabídka, `F11`, obnova po startu) a stránky (`requestFullscreen`
   budoucího nastavení hry). `F11` nejde přes stránku schválně: v celé obrazovce stránky `Esc` končí
   celou obrazovku, a ve hře patří nabídkám. Vypnutí ze stránky proto ukončí i celou obrazovku okna. Co
   z toho plyne pro hru, je v popisu modulu.

7. **Stahuje se z našeho serveru** (`/download/`), ne z GitHubu: hráč dostane jednu adresu hry, repo zůstane
   soukromé a tlačítko na úvodní obrazovce ukazuje jen to, co server opravdu má. Balíčky jsou ve
   vlastním malém image a vlastní **volitelné** službě `downloads` za nginx klienta: nová verze aplikace
   nesahá na hru, nové vydání hry nepřenáší 350 MB navíc a bez služby hra běží beze změny.
   Do image klienta balíčky nepatří a úložiště mimo server by bylo další místo ke správě.
8. **Staví GitHub, jen na povel** (ručně nebo značkou `desktop-v*`) a jen z `main`, protože minuty macOS jsou
   drahé. Každá verze se vydá jednou, soubory s verzí ve jménu jsou neměnné; když registr neřekne jasně, že
   verze ještě není, běh skončí.
9. **Klient smí vědět, že běží v aplikaci,** jen podle User-Agentu, a jen kvůli nabídce: v aplikaci nic ke
   stažení, nanejvýš upozornění na novou verzi. Hra se jinak v aplikaci chová stejně.

### Bezpečnostní model

Hrozba je hlavně podvržený nebo napadený obsah v okně, které vypadá jako aplikace, a únik přihlášení.

- `sandbox`, `contextIsolation`, `webSecurity` zapnuté, `nodeIntegration` a `<webview>` vypnuté, vývojářské
  nástroje v ostrém buildu vypnuté.
- **Adresa je zapečená.** Ostrý build nečte proměnné `RONNAGE_DESKTOP_*` a s jakýmkoli neznámým
  argumentem na příkazové řádce skončí (kód 2). Chromium by jinak poslechlo třeba
  `--host-resolver-rules`, `--proxy-server`, `--ignore-certificate-errors` nebo
  `--remote-debugging-port`. Platí **seznam povolených** argumentů (co přidává sám macOS a instalátor
  Windows), ne seznam zakázaných: Chromium před přepínačem ořezává mezery a každý systém má jinou sadu
  bílých znaků.
- Vývojový build se pozná jen podle `ronnage.channel` zapečeného v balíčku a smí jen na adresy tohoto
  počítače. `app.isPackaged` se nepoužívá, dívá se jen na jméno spustitelného souboru.
- Z proměnných, které čte samo Chromium, ostrý build maže `SSLKEYLOGFILE` (zapisovalo by klíče
  šifrovaných spojení do souboru). `NODE_OPTIONS` a `ELECTRON_RUN_AS_NODE` vypínají pojistky.
- Okno smí jen na původ hry. Nová okna nevznikají, cizí odkazy jdou do systémového prohlížeče a jen
  `https` bez jména a hesla. Požadavky (i WebSocket) mimo původ hry se ruší.
- WebRTC těmito pravidly neprochází a hra ho nemá. Aplikace mu bere UDP
  (`disable_non_proxied_udp`), spojení přes TCP zůstává možné. Zneužít by ho mohl jen skript uvnitř stránky
  hry, kterému brání její CSP; direktivu `webrtc 'block'` toto Chromium nezná (vyzkoušeno).
- Oprávnění: jen celá obrazovka, zámek kláves (`keyboardLock`, aby si hra v celé obrazovce mohla nechat
  `Esc`) a zápis do schránky. Vše ostatní včetně zámku ukazatele, který hra nepoužívá, je zakázané.
  Stahování a klientské certifikáty také.
- Certifikáty ověřuje Chromium bez výjimek.
- Vlastní stránky jdou přes schéma `ronnage-shell:` z pevného seznamu souborů s vlastní CSP, nikdy `file://`.
- Pojistky (fuses): bez `RunAsNode`, `NODE_OPTIONS` a `--inspect`, kód jen z `app.asar` s kontrolou
  otisku, bez výsad `file://`.
- **Šifrování cookies:** na Windows zapnuté (klíč je vázaný na účet Windows). Na macOS zatím vypnuté: klíč
  v klíčence patří jednomu podpisu a podpis ad hoc se mění s každým buildem, takže by systém po každé
  aktualizaci chtěl heslo a odmítnutí by znamenalo ztrátu přihlášení. Zapnout spolu s Developer ID;
  opačný přechod by úložiště znehodnotil.
- Žádná telemetrie a žádná automatická aktualizace. Diagnostika se jen kopíruje do schránky a nenese
  účet, postavu, e-mail ani cesty v počítači.

### Co model neřeší

Kdo už v počítači spouští programy pod stejným uživatelem, dostane se k profilu i do procesu aplikace
(podpis ad hoc nemá hardened runtime). Stejně na tom je běžný prohlížeč bez hlavního hesla.

## Důsledky

- **Electron je potřeba udržovat.** Opravy Chromia se k hráči dostanou jen novou verzí aplikace. Obsah je
  jen naše hra přes TLS, takže riziko je menší než u prohlížeče, ale aplikaci je dobré přestavět aspoň
  s každou novou hlavní verzí Electronu a po vážné chybě Chromia hned.
- **O nové verzi aplikace řekne úvodní obrazovka hry,** ne aplikace: porovná verzi z User-Agentu
  (`RonnAge/1.0.0`) s `/download/latest.json` a odkaz otevře systémový prohlížeč. Aktualizátor není,
  instaluje hráč. Aplikace samotná se kvůli tomu neměnila.
- `SHA256SUMS` leží na stejném serveru jako balíčky: odhalí poškozené stažení, ne
  napadený server. To umí až podpis.
- Bez podpisu systém při prvním spuštění varuje, postup je v popisu modulu. Podpis (Apple Developer ID
  s notarizací, certifikát pro Windows) je samostatné rozhodnutí s ročními náklady. Na Windows 11 se
  zapnutou funkcí Smart App Control se nepodepsaná aplikace nemusí spustit vůbec, výjimka tam není.
- Kopie loga, pozadí a písem v `desktop/src/shell/assets/` pocházejí z `apps/client/public/` (záznamy
  a licence v `content/assets.yaml` a `content/licenses/`), licence písem jsou v balíčku.
- Neřešíme: iPhone, iPad a Android, automatické aktualizace, více oken, Linux.
