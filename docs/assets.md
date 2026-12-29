# Assety hry: pipeline, licence a jak přidat nový asset

Modely, textury, písma a zvuky třetích stran (M4.3, [ADR 0014](adr/0014-asset-pipeline-licensing.md),
[docs/milestones/M4.3.md](milestones/M4.3.md) §4). Smí se doručovat jen díla pod **CC0-1.0**
a **OFL-1.1** (a vlastní díla projektu pod `LicenseRef-RonnAge` a `LicenseRef-RonnAge-NC`); cokoli jiného vyžaduje nový ADR.

## Kde co leží

| Cesta                                        | Obsah                                                                               | Commit |
| -------------------------------------------- | ----------------------------------------------------------------------------------- | ------ |
| `assets/vendor/`                             | stažené archivy (zip, volné soubory) + `_evidence/*.txt` (důkazy licence)           | **ne** |
| `tools/asset-pipeline/recipes/packs.yaml`    | balíčky: název, autor, URL, licence, citace, datum, cesta k archivu, důkaz          | ano    |
| `tools/asset-pipeline/recipes/assets.yaml`   | recepty: id assetu → doručený soubor a jak vznikne                                  | ano    |
| `tools/asset-pipeline/recipes/icons.yaml`    | **generované** recepty malovaných ikon (`pnpm assets:icons`, M4.15)                 | ano    |
| `tools/asset-pipeline/recipes/wardrobe.yaml` | **generované** recepty viditelné výbavy (`pnpm assets:wardrobe`, M6.5)              | ano    |
| `tools/asset-pipeline/recipes/voices.yaml`   | scénář hlasů: nahrávky, slova a střihy, píše se ručně (`pnpm assets:voices`, M6.5)  | ano    |
| `tools/wardrobe/`                            | generátor viditelné výbavy (čistý JavaScript, M6.5)                                 | ano    |
| `apps/client/public/game/`                   | vygenerované GLB a WebP (Vite je kopíruje do buildu beze změny)                     | ano    |
| `apps/client/public/fonts/`                  | podmnožiny písem WOFF2 + texty licence OFL                                          | ano    |
| `apps/client/public/audio/`                  | hudba a zvuky z M4.4 (pipeline je jen eviduje), `voices/` namluvené pozdravy (M6.5) | ano    |
| `content/assets.yaml`                        | **generovaný** manifest licencí (balíčky, soubory, SHA-256, velikosti, klipy)       | ano    |
| `content/licenses/*.txt`                     | kopie důkazů licence použitých balíčků (s SHA-256 archivů)                          | ano    |
| `apps/client/public/CREDITS.md`              | **generované** titulky (na `/CREDITS.md`, panel „O hře“ ukazuje balíčky)            | ano    |
| `apps/client/src/ui/styles/fonts.css`        | `@font-face` pro písma (rodiny `RonnAge Cinzel`, `RonnAge Alegreya Sans`)           | ano    |

## Příkazy

```bash
alias pnpm='npx --yes pnpm@12.30.1'
pnpm assets:build      # jen lokálně, potřebuje assets/vendor; přepíše výstup, manifest, licence, titulky
pnpm assets:build -- --only asset.tree_oak_1,asset.staff   # jen vybrané recepty
pnpm assets:check      # CI (součást pnpm check): soubory ↔ manifest, bez assets/vendor, < 1 s
pnpm assets:credits    # znovu vygeneruje CREDITS.md z content/assets.yaml
pnpm assets:icons -- --from <složka s PNG> --kind item|skill|portrait   # malované obrázky (viz níže), bez assets/vendor
pnpm assets:wardrobe   # jen lokálně: zbroje, štíty, zbraně, hole a vlasy pod kápě (viz níže), asi minuta
pnpm assets:voices     # jen lokálně na macOS: namluvené pozdravy z nahrávek (viz níže), asi 20 s
```

Rozbalování: archivy jsou **nedůvěryhodná data**. Pipeline čte zip přímo (yauzl) do paměti,
nic z něj nespouští, odmítne cesty s `..`, absolutní cesty a zpětná lomítka a přeskočí
`desktop.ini`, `*.url`, `.DS_Store`, `._*` a `__MACOSX/`. Pomocný scratch adresář je mimo repozitář
(`RONNAGE_ASSET_SCRATCH`, výchozí `../.ronnage-asset-scratch`). Nic se nestahuje z internetu.

Build je **deterministický**: stejné archivy a recepty dají bajtově stejné soubory (pevný
`asset.generator`, žádná časová razítka, seřazené vstupy). Druhý běh `pnpm assets:build` nesmí
v `git status` nic změnit.

## Jak přidat asset (krok za krokem)

1. **Stažení jen se souhlasem uživatele.** Archiv ulož do `assets/vendor/<druh>/<slug>/` a do
   `assets/vendor/_evidence/<slug>.txt` zapiš URL stránky, čas, citaci licence a řádek
   `sha256: <hex>  <soubor>` pro každý archiv (u volných souborů pro každý soubor).
2. **Balíček** (jen poprvé) přidej do `tools/asset-pipeline/recipes/packs.yaml`: `title`,
   `author`, `url`, `license` (`CC0-1.0` | `OFL-1.1`, vlastní dílo `LicenseRef-RonnAge` nebo `LicenseRef-RonnAge-NC`), `license_quote`, `downloaded`,
   `evidence` (název souboru důkazu bez `.txt`), `vendor` (zip nebo složka v `assets/vendor/`).
3. **Recept** přidej do `tools/asset-pipeline/recipes/assets.yaml` pod novým id `asset.<snake_case>`:
   `file` (cesta pod `apps/client/public/`, malá písmena), `kind`, `pack`, `group`, `max_bytes`,
   `notes` (co pipeline změnila – objeví se v titulcích) a `process` (viz níže).
4. `pnpm assets:build` → zkontroluj velikosti ve výpisu (`OVER BUDGET` = překročený `max_bytes`).
5. Asset použij v obsahu: `content/visuals/characters.yaml` / `world.yaml`, `content/appearance.yaml`
   nebo třída (`content/classes/*.yaml`). `pnpm content:check` ověří, že id existuje, má správný
   druh a že odkazované klipy jsou v `clips`.
6. `pnpm assets:check && pnpm content:check`, commit výstupu spolu s recepty, `content/assets.yaml`,
   `content/licenses/` a `CREDITS.md`.

Id assetů jsou **kontrakt**: přejmenování nebo odstranění id znamená upravit odkazující YAML ve
stejné změně. Názvy klipů jsou kontrakt stejně.

## Malované ikony předmětů a dovedností (M4.15)

Každý předmět a dovednost má malovanou ikonu 128 × 128 px, kterou klient hledá **podle id** (kód ani
YAML předmětu se nemění). Vektorová ikona z pole `icon` zůstává jako okamžitá náhrada a záloha.

| Soubor ve složce                 | Asset                      | Doručený soubor                    |
| -------------------------------- | -------------------------- | ---------------------------------- |
| `oak_cudgel.png`, `--kind item`  | `asset.icon_item_<id>`     | `game/icons/item/oak_cudgel.webp`  |
| `_gold.png` (podtržítko), `item` | `asset.icon_ui_<jméno>`    | `game/icons/ui/gold.webp`          |
| `heavy_blow.png`, `--kind skill` | `asset.icon_skill_<id>`    | `game/icons/skill/heavy_blow.webp` |
| `_sit.png` (podtržítko), `skill` | `asset.icon_skill_<jméno>` | `game/icons/skill/sit.webp`        |

`currency.gold` používá `asset.icon_ui_gold`, základní akce `attack_melee`, `attack_cast` a `sit`.

**Přidání ikon** je složka s PNG a jeden příkaz:

1. PNG čtvercové, aspoň 128 px, jméno = id bez předpony (`item.wolf_pelt` → `wolf_pelt.png`). Předměty
   jsou výřezy s průhledným pozadím a okrajem asi 4 px, dovednosti plné čtverce.
2. `pnpm assets:icons -- --from <složka> --kind item`. Příkaz převede obrázky na WebP (kvalita 82,
   průhlednost zůstane, nejvýš 16 kB na ikonu), doplní `recipes/icons.yaml`, `content/assets.yaml`, SHA-256
   zdrojů do důkazu a `CREDITS.md`. Ikony, které ve složce nejsou, zůstanou; stejné id se nahradí. Chybný
   soubor (jméno, rozměr, velikost) = chyba a nic se nezapíše.
3. `pnpm content:check` vypíše **varování** se seznamem předmětů a dovedností bez malované ikony (není to
   chyba, nový obsah smí předběhnout obrázky), pak `pnpm assets:check`.

Zdrojové PNG v repozitáři nejsou. Balíček `ronnage_painted_icons` má v `packs.yaml` `own: true` (vlastní dílo
projektu místo stažení) a licenci `LicenseRef-RonnAge-NC` (práva vyhrazena, jen pro `own: true` a jen pro nekomerční užití, viz „Viditelná výbava“): nemá `vendor`, jeho důkaz `content/licenses/ronnage-painted-icons.txt` se píše
ručně (jen seznam `sha256:` doplňuje příkaz) a `assets:build` ho nekopíruje ani nemaže. V titulcích je
„Vlastní dílo projektu“ a jen počty souborů ve složkách. Recepty jsou `existing`, skupina `lazy`, tedy mimo
první vstup. Stav 29. 12. 2026: 211 ikon, 1,3 MB; sedm kusů výstroje posledního strážce je vyříznutých z jedné malby `set-B-icons.png` (složka `r24`), jedenáct dovedností větví z jedné tabule 4 × 3 (`r3`), svíčka zvlášť (`r3-item`).
Runa a štít devátého hlasu (složka `fb26`) nejsou z generátoru obrázků: jsou to snímky vlastních modelů s naší malbou na povrchu, s tmavým obrysem
a zmenšené na 128 px, takže ikona a věc v ruce jsou táž.
Osmnáct ikon složky `el29` (29. 12. 2026: výzbroj mořské hlídky, mělčinová sada, naplavené dřevo, perla a žhavé zrnko) je z ElevenLabs (placený plán Creator, model GPT Image 2.5
Sunburst), každá zvlášť podle popisu tvaru a barev modelu, rovnou s průhledným pozadím. Id licence zůstává balíčku společné, původ říká důkaz a v titulcích název balíčku
(příkaz umí jen jeden balíček ikon s jednou adresou a datem).
Pět ikon složky `ob29` (29. 12. 2026: čepice, kabát, kalhoty, rukavice a boty základního oblečení) vznikly stejně, když první oblečení dostalo podobu „Hrdina z balady“. Kabát strážce a tunika mága jsou jeden předmět,
proto ikona ukazuje to, co mají společné: vypasovanou látku, světlý lem, opasek a vyhrnuté rukávy. Látka je režná, protože barvu si volí hráč. Kalhoty jsou naopak tmavé, šedohnědé a hladké, bez šněrování
na lýtkách, protože tak je má postava v režném oblečení. Čepice je nízká a měkká s krátkým štítkem, jako na hlavě; dřívější ikona vypadala jako kšiltovka. Jen lněná kápě má ikonu dál původní.
Id předmětů se nemění, jen dvě jména: `quilted_vest` je „Lemovaný kabát“ a `worn_boots` „Rozchozené boty“. `assets:icons` přesune ikony v `content/assets.yaml` za ostatní položky; pořadí nic neznamená,
kvůli čitelnému rozdílu ho jde před commitem vrátit. Bez malované ikony dnes není žádný předmět
(`ITEMS_WITHOUT_ART` je prázdný); z dovedností ji nemají jen ty, které používají tvorové.

**Malované portréty lidí (M6)** jdou stejnou cestou: `pnpm assets:icons -- --from <složka> --kind portrait`, jméno
souboru = id bez předpony (`npc.smith_radim` → `smith_radim.png` → `asset.portrait_smith_radim`,
`game/portraits/smith_radim.webp`), 480 × 640 px nebo větší ve stejném poměru, nejvýš 90 kB. Vlastní balíček
`ronnage_painted_portraits`, taky `own: true` s `LicenseRef-RonnAge-NC` (povrchy oken `ronnage_window_textures` kreslí vlastní skript, ty mají `LicenseRef-RonnAge`). Klient je hledá podle id NPC (`npc/portraits.ts`), bez portrétu ukáže znak role.
Stav: 56 portrétů, 3,6 MB (M6 až M6.5): má ho každý člověk ve světě a hlídá to `m6.test.ts`, nový člověk bez portrétu test shodí.

## Viditelná výbava (M6.5)

Zbroje, štíty, zbraně, hole a runy staví generátor `tools/wardrobe/` a příkaz `pnpm assets:wardrobe` (`tools/asset-pipeline/src/wardrobe.ts`)
zapíše soubory do `game/wear/`, recepty `recipes/wardrobe.yaml`, manifest, SHA-256 použitých maleb do důkazů a `CREDITS.md`. Stejný vstup dá
stejné bajty.

```bash
pnpm assets:wardrobe                                  # potřebuje assets/vendor (dva balíčky CC0) a assets/pilot (malby)
pnpm assets:wardrobe --assets <složka assets>         # archivy z jiného stromu (worktree)
pnpm assets:wardrobe --only asset.shield_guild        # zapíše jen vyjmenované, ostatní nechá
pnpm assets:wardrobe --check                          # jen porovná s tím, co je v repozitáři
```

| Soubory `game/wear/`            | Assety                                                                                                 | Co to je                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| `warden/`, `mage/` (22)         | `asset.wear_<třída>_<rodina>`                                                                          | sada jedné rodiny, obě těla v jednom souboru                                        |
| `folk/` (1)                     | `asset.wear_folk_<rodina>`                                                                             | oblečení lidí z krajiny, skupina `region`, atlas třídy                              |
| `<třída>.webp` (2)              | `asset.tex_wear_<třída>`                                                                               | atlas 2048 px, alfa = povrch (0,6 mat, výš lesk, níž záře)                          |
| `shields/` (12)                 | `asset.shield_<rodina>` (`plain` = `buckler`), `asset.shield_stoneshell`, `_ninth_voice`, `_sea_watch` | štíty s atlasem strážce; krunýřový, devátého hlasu a mořské hlídky s atlasem zbraní |
| `weapons/`, `staffs/` (13 + 24) | `asset.weapon_<předmět>`, `asset.<předmět>` u holí a run                                               | textury `asset.tex_wear_weapons` a `asset.tex_wear_staffs`, 1024 px                 |
| `hair/` (10)                    | `asset.hair_<účes>_hood`, `asset.hair_<účes>_cap`                                                      | účes sestřižený pod kápi a pod čepici, bez textury: jmenuje `paint` svého účesu     |

- **`folk/workday.glb`** (`asset.wear_folk_workday`, 211 kB, 29. 12. 2026) je bývalé první oblečení strážce: prošívaná vesta, šátek přes ramena, vlněné kalhoty, rukavice a obnošené boty. Nosí ho jen lidé z krajiny
  (`person.simple` v `content/mobs`), hráč nikdy, proto je ve skupině `region` jako staré oděvy a do rozpočtu `wear` se nepočítá. Barvy jsou pevné, na hlavu nic nemá. Kreslí se z atlasu strážce; textura
  `peasant` v něm už není, kalhoty a boty proto mají látku a kůži z buněk `cloth` a `leather` (`kit.vendor(…, { bare: true })` a `remap`).
- Skupina `wear` se stahuje jen pro lidi, kteří jsou opravdu vidět, a nikdy do zásoby (`lazy` a `region` ano). Do prvního vstupu se nepočítá.
- Manifest u sady říká, které sloty kreslí a pro která těla (`pieces`), aby `content:check` nemusel otvírat soubory. Píše ho pipeline z `extras`, `assets:check` ho porovná.
- Staré čtyři oděvy, obušek, kulatý štít a hůl zůstaly jen lidem ve světě, proto jsou ve skupině `region`.
- `extras` uzlu sady: `role` (`armour` = atlas třídy, `skin` = holá kůže), `slot`, `body`, rozsahy trojúhelníků `[první index, počet, …]`
  `omit` (ukazuje je jen druhé tělo), `mirror` (levá půlka, pravou dodělá klient), `dye` (látka v barvě hráče) a `bare` (kůže, která z kusu vykukuje: prsty rukavic; obojí jen rodina `plain`), `laid` (kápě složená na zádech, viz níže), dál
  `hair` (`none`, `hood`, `cap`; bez něj celý účes), `beard: false` a `cover` (v metrech: nad ním se nohavice a boty nekreslí). Pořadí v
  klientovi: označit `dye` → tvar těla → `omit` → `mirror`, protože všechny rozsahy platí pro index v souboru.
- **Vzhled schválil majitel.** Jeho podobu drží `tools/wardrobe/approved.json` (SHA-256) a test `wardrobe.test.ts`; ten také hlídá, že žádný
  účes nevyčnívá z kápě ani čepice o víc než 1 mm. Změna vzhledu = nové schválení a nové otisky. Otisky `guild`, `ridge`, `ringmail` strážce a
  `plain` mága se změnily v kroku Z5: přibyla látka pod pláty a na lýtkách, kterou bylo vidět skrz ([client-armour.md](modules/client-armour.md#známé-vady-zblízka)).
- **Nový kus do ruky bez nové malby** (štít a runa devátého hlasu, 26. 12. 2026): model si bere výřezy (`cells.js`) jiných kusů téhož atlasu. Atlas a všechny ostatní soubory
  zůstanou na bajt stejné, takže se nemusí znovu schvalovat; ze kterých maleb výřezy jsou, říká `BORROWS` a `SHIELDS` v `build.js`. Tyto dva kusy majitel ještě neviděl,
  proto v `approved.json` nejsou.
- **Prosté oblečení obou tříd majitel schválil** (28. 12. 2026): strážce má šátek přes ramena a sukni, která se vzadu nevtahuje, mág límec až ke krku, celé rukávy, užší kalhoty a rukavice bez
  prstů. Nové otisky jsou čtyři: `warden/plain.glb`, `mage/plain.glb` a oba atlasy `warden.webp` a `mage.webp`; v atlasech
  se změnila jen výplň míst, na která žádný trojúhelník nesahá (`atlas.js`), malba je táž (pod ostatními sadami jen šum komprese). Skupina `wear` byla těsně pod rozpočtem 8,4 MB.
- **První oblečení podruhé, „Hrdina z balady“** (29. 12. 2026, směr B): majiteli připadaly postavy tlusté a prosil o hezčí. Strážce má kabátec ušitý na tělo v barvě hráče,
  široký opasek v pase, vyhrnuté rukávy, krátký plášť přes levé rameno a boty s ohrnutým lemem; mág tuniku zavinutou přes prsa, vyšívanou šerpu, dva kratší šosy vpředu a dva dlouhé vzadu, pláštík se složenou kápí
  a svítící runu na sponě. V atlasech jsou jen buňky, které jiné sady nepoužívají: strážce `tailor` (švy, stehy a tkaný vzor půlky kabátce, na místě textury `peasant`), mág
  `tunic` a `sash`; `weave` je jen okno do `tunic` bez švů (`within`), aby šlo opakovat po velkých plochách. Trup je **jedna vrstva** (`fitted` v `clothes/warden/helpers.js`), takže nemá co prolézat.
  `hair/long_cap.glb` a `long_hood.glb` se změnily jen zaokrouhlením. Rozpočet skupiny `wear` je 8,5 MB (dnes 8,43).
  Majitel si tenhle vzhled 29. 12. vybral celý („Celé B“); po výběru se opravily jen vady (viz [client-armour.md](modules/client-armour.md#známé-vady-zblízka)). Tím je nahrazené schválení prostého oblečení z 28. 12.
  V `approved.json` jsou proto nové otisky právě čtyř souborů: `warden/plain.glb`, `mage/plain.glb`, `warden.webp` a `mage.webp`. Všechny ostatní rodiny, štíty, zbraně a hole mají otisky beze změny
  a v atlasech se pod nimi liší jen šum komprese (porovnáno na trojúhelnících každé sady s vydáním 20261229.1900: průměr do 2,1 stupně z 255).
- **Výzbroj mořské hlídky** (T2, 26. 12. 2026) stejnou cestou: `weapons/sea-watch.js` (lodní kladka se čtyřmi háky kotvy, poklop s okénkem) a `staffs/sea-watch.js` (bidlo s plovákem, plovák
  v síti). Mokré dřevo je obušek a hůl devátého hlasu ztmavené odstínem, sklo koule hřebenové runy v tyrkysové. Úchyty jsou ty od devátého hlasu. I ony čekají na majitele. Rozpočet skupiny
  `wear` je kvůli nim 8,4 MB, štít smí mít 42 kB.
- Generátor je záměrně čistý JavaScript bez typů a bez vlastního `package.json` (balíčky bere z `tools/asset-pipeline`): jeho důkazem jsou stejné
  bajty. Čísla `clothes/idle-*.json` jsou změřený klidový postoj obou těl, `BEND` v `staffs/build.js` patří k úchytům holí.
- **Licence:** část povrchů je z vlastních maleb na předplatném OpenArt Starter, které podle poznámky majitele dovoluje jen nekomerční užití. Proto
  mají balíčky `ronnage_wardrobe`, `ronnage_weapons`, malované ikony, portréty i hlasy id `LicenseRef-RonnAge-NC`: pro hru zdarma v pořádku; než začne
  vydělávat, potřebují jiné předplatné nebo náhradu ([ADR 0086](adr/0086-voices.md)). V atlasech tříd je i přebarvená textura balíčku `quaternius_outfits_fantasy` (CC0), říkají to `notes` a důkaz. Vlasy jsou jen sestřižené modely CC0 a zůstávají `CC0-1.0`.

## Hlasy obyvatel (M6.5)

Pozdravy 63 lidí, pokřiky a hlášky kolemjdoucím (dnes 354 klipů) stříhá z nahrávek `pnpm assets:voices` (`tools/asset-pipeline/src/voices.ts`, výpočty se zvukem `pcm.ts`). Důvody drží
[ADR 0086](adr/0086-voices.md).

```bash
pnpm assets:voices                                    # nahrávky z assets/vendor/voices → klipy, manifest, důkaz, titulky
pnpm assets:voices --from <složka voices>             # nahrávky z jiného stromu (worktree)
pnpm assets:voices --check                            # nic nezapíše: vyrobí klipy a porovná je s repozitářem
pnpm assets:voices --probe <nahrávka.mp3>             # pauzy v nahrávce a návrh střihů pro její řádky
```

| Co                                                   | Kde                                                                                           |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| surová nahrávka `<datum>/<nahrávka>.mp3`             | `assets/vendor/voices/`, nikdy v gitu; nepřejmenovat, nemazat, nepřepsat                      |
| hlas, pokyny, slova a střihy                         | `tools/asset-pipeline/recipes/voices.yaml`                                                    |
| klip `<jméno>_<first\|again\|…\|pass1\|evening>.m4a` | `apps/client/public/audio/voices/`, asset `asset.voice_<jméno>_<pozdrav>`                     |
| co a kdy klient přehraje                             | `content/voices.yaml` (klíč textu → stejná slova), [client-voice.md](modules/client-voice.md) |
| původ, jména hlasů, SHA-256 nahrávek                 | `content/licenses/ronnage-voices.txt`, od 29. 12. 2026 `ronnage-voices-elevenlabs.txt`        |

- **Slova jsou jeden kus textu `npc_text.<jméno>.<pozdrav>`.** Když se text změní, spadne test `voices.test.ts` i příkaz a řeknou který. Pak buď nová nahrávka, nebo řádek odebrat.
- **CI klip neposlechne, jen pozná, že je jiný:** `voices.test.ts` drží otisky všech klipů (`APPROVED`, `CHAPTER_7`, `LAST_EMBER`, `PASSING`) a porovná délku a formát každého s jeho střihem. Který se liší,
  řekne `--check`. Po nové, poslechnuté nahrávce otisk přepiš (test ho vypíše).
- **Střihy v `cut` schválil majitel poslechem (99 klipů 24. 12., 47 klipů lidí z cest a stráží a třetí nahrávání `2026-12-25b` 25. 12.), neposouvat.** Na stránce k poslechu se hlášky kolemjdoucím (`pass1`) jmenují `again2`. Klip je ten výřez × jedno číslo: −22,5 LUFS (jeden kanál) a nejvýš −1,5 dBTP, kraje 10 ms do ticha.
- Klip, kterému by špička přelezla −1,5 dBTP, příkaz **ztiší přesně o to, co špička potřebuje, nejvýš o 1 dB** (`VOICE_QUIETER_DB`), nikdy ji nestlačí; víc = chyba, chce to jinou nahrávku.
  Dnes dva: `soldier_jaros.again` o 0,6 dB, `guard_milada.again` o 0,1 dB.
- AAC-LC 64 kbit/s, mono, 44,1 kHz; do 80 kB na klip, do 10 MB dohromady (`VOICES_MAX_BYTES`, dnes 9,35 MB; do 26. 12. 2026 to bylo 5 MB), skupina `lazy`.
- **Prázdné místo jde pryč (R2.4):** `afconvert` nechává v souboru blok `free` pro editory, průměrně 2,7 kB. `withoutFree` (`codec.ts`) ho vyjme a posune tabulku míst zvuku (`stco`).
  Zvuk (`mdat`) zůstal u všech 162 starších klipů **bajt po bajtu stejný**, drží to otisk `HEARD` spočítaný ze souborů, které majitel schválil. Ušetřilo to 431 928 B, limit ani bitrate se nezměnily.
- **Dva balíčky podle licence** (ADR 0086, dodatek 29. 12. 2026): nahrávka přes OpenArt patří do `ronnage_voices` (`LicenseRef-RonnAge-NC`), nahrávka přímo z ElevenLabs na placeném tarifu
  má v receptu `pack: ronnage_voices_own` (`LicenseRef-RonnAge`) a vlastní důkaz. Nikdy je nemíchej v jednom záznamu.
- **Klipy z 29. 12. 2026 majitel poslechl a schválil** týž den večer: otisky `OWN_RECORDINGS` (83) a `OWN_MOMENTS` (41 zapojených později: věty lidí pro chvíli a slova boje), nepřepisovat. Nová nahrávka znamená nový poslech.
- Příkaz odmítne řádek bez střihu, klip delší než 7 s nebo mimo 8,5–22 znaků za sekundu (špatný střih; výkřik do deseti znaků, „Nájem!“, smí být až na 6), špatnou hlasitost po zakódování a jinou nahrávku pod stejným
  jménem. Dokud neprojde všechno, nezapíše nic. Klip, který zní stejně, nechá beze změny.
- `afconvert` běží s prázdným prostředím a pevnými jmény souborů: délka proměnných prostředí měnila zaokrouhlení kodéru a `--check` pak hlásil jiné klipy, i když se nic nezměnilo.
- Klient si sám ztlumí hudbu a klip hraje tak, jak je (`rules.volume` 1). Po změně hlasitosti klipů nebo hudby změř poměr znovu ([client-voice.md](modules/client-voice.md#hlasitost)).
- `content:check` vypíše řádky `content/voices.yaml` bez klipu jako jedno varování (ten člověk mlčí), klip bez řádku odmítne. Lidi, kteří nahraní nejsou, shrne do dalšího (dnes nikdo).

**Další nahrávka:** jeden hlas = jedna nahrávka, řádky oddělené prázdným řádkem. Soubor do `assets/vendor/voices/<datum>/`, do `voices.yaml` záznam bez `cut`, `--probe` navrhne
střihy, zapsat je, spustit příkaz a **dát klipy poslechnout majiteli**: špatný přízvuk žádný test nepozná. **První slovo nahrávky model občas čte anglicky** („ch“ v „potichu“ jako „č“, u dvou řádků z 29. 12. v obou podáních): pomůže dát před řádek ještě jednu českou větu a odstřihnout ji. Jméno nového hlasu doplnit do důkazu.

## Typy receptů (`process.type`)

| Typ             | Co dělá                                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `body`          | základní tělo: z kůže zůstane hlava a krk (`keep_joints`, trojúhelníky podle vah kloubů), oči (`eyes`), obočí (role `hair`, bez textury, šedá `eyebrow_grey`)                   |
| `part`          | skinovaná část postavy (vlasy, vous, oblečení): role podle názvu uzlu (`roles`), `exclude`, sloučení podle materiálu, volitelně `body_skin` (kus těla) a `paint` (cizí obrázky) |
| `paint`         | dva obrázky (barva a reliéf), které sdílí víc modelů; model o jednom trojúhelníku, protože jinak by je nic neneslo                                                              |
| `animations`    | jen klipy (`clips`) bez meshe na sdílené kostře; převzorkování, rotace jako int16                                                                                               |
| `static`        | výbava, příroda, rekvizity (glTF, GLB, OBJ+MTL, FBX): zapečené transformace, `scale`, `rotate_deg`, `height_m`/`length_m`, `origin` po osách                                    |
| `creature`      | skinovaný tvor s klipy, zmenšený na `height_m`, jeden mesh (barvy jako vertex colors); od M4.3.1 i přestavba (`rename_clips`, `drop_joints`, `shell`, `cones`, `synthesize`)    |
| `assembly`      | několik dílů FBX složených do jednoho statického modelu (zřícená věž)                                                                                                           |
| `assembly_gltf` | (M4.3.1) díly glTF jednoho balíčku (`pieces`, kruhy `rings`) složené do jednoho texturovaného modelu, textury v jednom atlasu (studna)                                          |
| `far_tree`      | (M4.3.1) vzdálená verze stromu: koruna z elipsoidů podle k-means listů (`shape: blobs`) nebo z kuželů (`cones`), kmen jako zúžená trubka, vertex colors                         |
| `planned`       | (M4.3.1) plánovaný soubor bez dat: záznam manifestu `planned: true`, 0 B, nulové SHA-256, žádný soubor                                                                          |
| `texture`       | obrázek → WebP (`image.px`, `quality`)                                                                                                                                          |
| `existing`      | soubor už je v `apps/client/public/` (zvuky M4.4, ikony M4.15, výbava M6.5) – jen se eviduje                                                                                    |
| `sound`         | (R2.1) krátký zvuk složený z kusů nahrávek balíčků (`src/sounds.ts`, viz „Zvuky boje“); jen macOS                                                                               |
| `font`          | písmo → podmnožina WOFF2 (latinka + čeština), u proměnných písem `axes`                                                                                                         |
| `copy`          | kopie bajt po bajtu (licenční texty OFL)                                                                                                                                        |

Společná pravidla pro GLB: `dedup`, `prune`, `weld`, `join`, kvantizace `KHR_mesh_quantization`
(pozice 14 bitů, normály 10, UV 12), textury WebP (`EXT_texture_webp`) 256–1024 px, bez normal/ORM
map (klient kreslí Lambertem; výjimka jsou hlavy a vlasy, níž), bez Draco/meshopt (CSP), metry, +Y nahoru, čelem k +Z. Volitelně:
`simplify` (+ `simplify_error`) zjednoduší síť; `flat_simplify` (+ `flat_error`) pro plošně
stínované modely s modelovanými cihlami (hrubé „sloppy“ zjednodušení, pak plošné normály);
`vertex_colors: true` převede barvy materiálů bez textury do vertex colors a sloučí vše do
jednoho draw callu; `colors` přebarví materiály podle názvu (sRGB hex); `drop_materials` zahodí
primitivy (např. sklo oken).

**Hlavy a vlasy zblízka** (`fine`, `src/fine-picture.ts`, 28. 12. 2026):

- Malba kůže se nešedí, dělí se vlastní průměrnou barvou: rty, tváře a uši zůstanou, a přesto se do ní dá vynásobit kterákoli pleť. K ní patří reliéf balíčku (normálová mapa).
- Z mapy kůže se bere jen výřez s obličejem (`crop`), dvakrát jemnější. Krk a šíje leží v mapě jinde, proto mají vedle obličeje vlastní místo v poloviční hustotě
  (`patches`). **Bod UV, který nemá místo, build odmítne:** první verze ho nechala být, obrázek se opakoval a žena měla na šíji ústa.
- Účesy nenesou obrázky v každém souboru. Jejich materiál jmenuje `paint` (`asset.hair_paint_1` krátké vlasy a vous, `asset.hair_paint_2` dlouhé a drdoly) a klient je při načtení půjčí
  (`asset-registry.ts`); totéž platí pro střihy pod kápi a čepici.
- **Obličej se dokresluje na kůži samu** (`face`, `src/face.ts`): víčka se pootevřou, obočí a linka řas jsou nové tenké plátky, které sledují skutečnou kůži a skutečný okraj víčka.
  Obočí balíčku jsou silné desky se zubatým koncem, řasy visely nad víčkem nebo vězely v hlavě. `mouth` zvedá koutky úst.
- **Vlasy a vous nekončí řezem** (`hairline`, `src/hairline.ts`): skořápky balíčku se noří do hlavy a vidět byla cikcaková čára průniku. Teď končí na kůži, kde bylo vidět, že končí, a alfa
  jejich barvy říká, kolik je z nich ještě vlas (0 = kůže). Totéž mají obočí a řasy. Přechod kreslí klient (`head-fade.ts`). Vlasy visí na týchž kloubech jako kůže pod nimi (hlava a krk), jinak by šíje při sklonění hlavy vykoukla. Dlouhé vlasy a drdoly visí volně, ty ho nemají.
- **Holá hlava** (`fine.scalp`): balíček má každou hlavu namalovanou vyholenou, chladnější a s tvrdou hranou na čele a na šíji. Hrana je rozetřená přes několik centimetrů a odstín zeslabený.
- Obyvatelé (`*_lite`) mají touž barvu kůže v poloviční velikosti a bez reliéfu, aby vedle hráčů nešedli.

Doplňky M4.3.1 (ADR 0017, `docs/milestones/M4.3.1.md` §3):

- **Textury:** `tileable: true` zmenšuje s přesahem přes okraj (dlaždice bez švu), `saturation`
  a `mean_color` (sRGB hex) přebarví obrázek na cílový průměr (kamenné zdivo do teplé šedé, červené
  listí keře `bush_1` do zelené).
- **Drobné modely a porost** (`static`): `bake_texture` vzorkuje texturu ve vrcholech do vertex
  colors a texturu zahodí (`vertex_shade` určuje, jak moc ztmaví původní vertex colors, `bake_color`
  přebarví výsledek na průměr); `atlas` ořízne použité části textur a složí je do jedné (jeden
  materiál); `alpha_cutoff`; `max_triangles` je tvrdý strop (zjednodušení, při nutnosti
  ponechání největších kusů, např. listů); `two_sided` zdvojí trojúhelníky s opačným pořadím
  (tráva s normálami nahoru je pak osvětlená z obou stran) a materiál je jednostranný;
  `simplify_materials` zjednoduší jen primitivy daného materiálu (kůra stromů: −60 % trojúhelníků
  blízkého stromu); `width_m` škáluje podle šířky (mříž brány 1 m).
- **Pravidlo porostu:** model `asset.cover_*` má jeden materiál, nejvýš 64 trojúhelníků (květiny
  96, muchomůrky 120 – jsou vzácné), alfa test 0,5, počátek uprostřed podstavy, skutečná velikost
  (tráva 0,3–0,35 m). Skupina `detail`.
- **Vzdálené stromy:** stejný počátek, měřítko a jméno uzlu jako blízký strom (klient je zamění na
  místě), ≤ 500 trojúhelníků (duby ~420, borovice ~90), bez textury, jeden materiál.
- **Maska tónování oděvu** (`part`, `tint_mask`): atribut vrcholu `_TINT_MASK` (float 0/1, nikdy
  kvantizovaný) na meshích s rolí `outfit`. Vrchol je látka, když většina jeho trojúhelníků má
  v těžišti UV texel podle pravidel HSV (`cloth: [{ hue, sat, val, lift_mean?, y? }]`); `y`
  omezí pravidlo na výšku v bind póze (boty zůstanou kůží), `lift_mean` zesvětlí texely látky
  (odstín zůstane), aby barva oděvu byla čistá. Hraničář: zelená látka; selské oblečení: krémová
  košile a tmavá hnědá látka nad botami.
- **Přestavba tvorů** (`creature`): `drop_joints` zahodí trojúhelníky ovládané danými klouby (brouk
  bez prostředních zadních nohou pavouka), `shell` přidá krunýř (půlelipsoid s hřbetem a tmavším
  švem, váhy plynule mezi dvěma klouby), `cones` kužely (kly kance na hlavě, hřbetní ostny
  přichycené k povrchu hřbetu `snap`, kloub `auto` podle nejbližšího vrcholu). Souřadnice jsou
  v prostoru meshe zdroje (u FBX balíčků osa Z nahoru). `synthesize` vytvoří klipy z klíčových
  snímků na existujících kostech: chůze (nohy po diagonálních párech ±25°, pohup těla 2 cm, kývání
  hlavy ±4°, smyčka 1 s) a smrt (převalení o 90° kolem podélné osy, klesnutí k zemi, uvolnění
  nohou, 1,2 s, poslední snímek drží). IK cíle mimo řetězec nohou (kopyta prasete) se posouvají
  s nohou přes dopřednou kinematiku (`followers`).
- **Plánované položky:** recept `type: planned` (`sources`, volitelně `clips`) drží id, na které
  už odkazuje YAML, dokud soubor neexistuje; `assets:check` na něm selže (dovolí ho jen
  `--allow-planned` nebo `RONNAGE_ALLOW_PLANNED_ASSETS=1` s varováním), klient ho nedostane do
  katalogu. Hotový milník nemá žádnou.

## Kontrakty pro klienta (W3/W4)

- **Role meshů:** každý uzel s meshem v GLB postav, výbavy a tvorů má `extras.role`
  (`skin`, `eyes`, `hair`, `outfit`, `gear`; three.js `userData.role`, totéž v `mesh.extras`
  a `material.extras`). Klient tónuje podle role, nikdy podle názvu. Tvorové mají roli `skin`.
  `assets:check` selže, když skinovaný mesh roli nemá.
- **Kostra:** těla, vlasy, vousy, oblečení a animace sdílejí 65kloubovou kostru Quaternius (stejná
  jména kloubů). Části se na kostru těla přepojují **podle jména kosti, ale s vlastními
  inverzními bind maticemi**: `mesh.bind(new Skeleton(bonesOfBodyByName, mesh.skeleton.boneInverses))`.
  Bind pózy částí se od těla liší (až o 0,35 v maticích), s maticemi těla by se oblečení posunulo.
- **Oblečení** může nést druhý skin (`body_skin`, uzel `body_skin`, role `skin`): kus základního
  těla, který oblečení nechává odkrytý (předloktí a ruce u selského oblečení postavy „mohutná“,
  dekolt u „štíhlé“), navázaný na stejné klouby. Holé paže hraničáře jsou mesh s rolí `skin`
  a vlastním materiálem `skin_plain` (šedá 222, tj. průměr neutralizované kůže hlavy).
- **Kůže a vlasy** mají odbarvené textury (průměrný jas 222, resp. 200): barva z
  `content/appearance.yaml` se do materiálu násobí a dá výsledný tón.
- **Animace:** jen in-place klipy (pozici řídí server). Translace jen u `root` a `pelvis`, u
  smyček (`*_Loop`) bez driftu v x/z. Kanály, které po celý klip drží klidovou pózu kosti, jsou
  vynechané (mixer pro ně nechá klidovou pózu těla); výjimkou jsou klouby s jinou klidovou
  rotací než u těl (`keep_rest_channels`: Head, neck_01, spine_03, klíční kosti, chodidla,
  palce). Rotace jsou normalizované int16 (glTF core, GLTFLoader je podporuje).
- **Výbava:** počátek v místě úchopu. Palcát (`asset.weapon_cudgel`) 0,8 m, násada podél +Y;
  hůl (`asset.staff`) 1,7 m s úchopem KayKit; štít (`asset.shield_round`) ⌀ 0,62 m, počátek
  uprostřed zadní strany, líc k +Z. Jemné posuny patří do `content/visuals/characters.yaml` (`gear`).
- **Tvorové:** čelem k +Z, výška zapečená (vlk 0,95 m, kanec 0,9 m, pavouk 0,6 m, brouk 0,55 m,
  krysa 0,45 m), jeden mesh s vertex colors a jedním bílým materiálem (`tint: true`
  v `characters.yaml` násobí barvu moba, i kly a ostny). Klipy viz `clips` v `content/assets.yaml`
  (pavouk `Spider_*`, brouk `Beetle_*`, krysa `Rat_*`, kanec `Attack/Death/Idle/Walk`, vlk podle
  balíčku).
- **Oděv (M4.3.1):** meshe s rolí `outfit` nesou `_TINT_MASK` (GLTFLoader: `geometry.attributes._tint_mask`),
  1 = látka (tónuje se barvou oděvu silou `rules.outfit_tint_strength`), 0 = kůže, kov, přezky.
- **Stavby a dekorace (M4.3.1):** studna (`asset.town_well`) ~1,6 × 2,2 m, výška 2,24 m, počátek
  uprostřed podstavy; mříž brány (`asset.gate_portcullis`) 1 m široká (osa X), 1,05 m vysoká,
  počátek dole uprostřed, tmavé železo bez textury; prapor (`asset.banner`) visí z vodorovné
  žerdi podél +X, počátek na konci žerdi u zdi nahoře (x min, y max), modrá látka; lucerna
  (`asset.lantern_wall`) 0,7 m, počátek u zdi (z min) dole; vědro, sud s jablky a bedna s
  ovocem: počátek uprostřed podstavy. Textury dlažby (`asset.tex_paving`, 1024 px) a zdiva
  (`asset.tex_stone_wall`, 512 px) jsou bezešvé dlaždice.
- **Doručení:** vše pod `/game/` klient načítá s `?v=<prvních 8 znaků SHA-256>`; nginx posílá
  `Cache-Control: public, max-age=31536000, immutable`, `model/gltf-binary` a gzip. Textury jsou
  ve GLB vložené (žádné externí URI). Zvuky pod `/audio/` dostávají `?v=` při buildu (`apps/client/src/audio/versioned.ts`)
  a mají stejnou hlavičku; bez `?v=` se na ně prohlížeč pokaždé zeptá.

## Klipy boje lidí (R2.2)

`asset.anim_fight_1` (Quaternius UAL 1: póza sesílání, sprint) a `asset.anim_fight_2` (UAL 2: kladivo, rozběh za štítem, hod, volání, ruka u šátku), dohromady 167 kB, skupina `lazy`,
z týchž archivů jako klipy hráčů. Volba `cut: { <klip>: [od, do] }` procesu `animations` nechá z klipu jen kus (s) a posune ho na začátek: z komba kladivem je to poslední rána.

## Zvuky boje (R2.1, R2.2)

R2.2 přidalo osm zvuků (rozběh, poslední rána, slib, jiskra, skok, kameny, zvon, kouř), 93 kB, stejným postupem.

Třináct krátkých zvuků `asset.sfx_*` (ohlášený útok, kameny, popel, trysk, past, štít, přerušení a nové dovednosti), dohromady 129 kB, skupina `lazy`. Jen z balíčků, které už hra má:
rubberduck, artisticdude, starninjas (CC0). Staví je proces `sound`, vlastní výpočty nad `pcm.ts`, čte a píše `afconvert` (`src/codec.ts`), takže tentýž recept dá tytéž bajty.

- **Vrstva** = kus souboru (`cut` v ms), `rate` (rychlost i výška), `reverse`, `gain_db`, `at_ms` (kdy začne), `fade_ms` (náběh a dojezd), `below_hz` a `above_hz`. Soubor jiného balíčku má
  předponu `<balíček>:`.
- Celek se zesílí jedním činitelem na `lufs`, ale jen kam pustí špička (`peak_db`); nic se nestlačuje, krátké křupnutí proto zůstane tišší.
- Jen některé: `pnpm assets:build -- --only asset.sfx_sweep`. V pracovním stromu bez balíčků stačí na tu chvíli odkaz `assets/vendor`.
- Poslechnout je musí člověk: měření řekne hlasitost a délku, ne jestli zvuk sedí.

## Zvuky tvorů

153 krátkých klipů `asset.mob_<druh>_<okamžik>_<číslo>` (`audio/creatures/`, dohromady 1,2 MB, skupina `lazy`). Kdy a jak hrají: [client-creatures.md](modules/client-creatures.md).
Předpis je `tools/asset-pipeline/recipes/creatures.yaml`, píše se ručně: `<druh>.<okamžik>` je seznam klipů a klip je seznam vrstev téhož procesu `sound` jako u zvuků boje.
Id a jméno souboru plynou z místa. Vyrobí je `pnpm assets:build` (jen macOS). Vlastník je schválil 27. 12. 2026, jejich otisk drží `APPROVED` v `creatures.test.ts`: jiný klip se nejdřív poslechne, pak se mění otisk.

- **Zdroje:** 33 klipů jen z balíčků CC0 (rubberduck, artisticdude): pavouci, brouci a pár vrčení. 120 klipů má v sobě kus vlastních nahrávek `ronnage_creatures`: vlk, liška, kanec, býk,
  jelen, laň, žába, had, sršeň a hlodavec. Balíčky taková zvířata nemají, jejich „zvířecí“ zvuky dělají většinou lidská ústa.
- **Vlastní nahrávky** (13 souborů, 97 kreditů, OpenArt „Text to Sound Effect“) leží v `assets/vendor/audio/ronnage-creatures/<datum>/`, nikdy v gitu; nepřejmenovat, nemazat. Vlastní balíček
  s `recordings` v `packs.yaml` smí mít recept `sound` a build ověří SHA-256 každé použité nahrávky proti důkazu `content/licenses/ronnage-creatures.txt`.
  Licence `LicenseRef-RonnAge-NC` jako u ikon a hlasů. Klip s kouskem vlastní nahrávky je celý vlastní dílo, o ostatních vrstvách mluví jeho `sources`.
- **Hlasitost** −20 LUFS a špička nejvýš −1,5 dBTP. Nejtišší obyčejná rána má −19,4 LUFS a hraje s hlasitostí 0,8, hlasy s nižší: rána je vždy hlasitější. Krátká křupnutí (pavouk, brouk)
  zůstala o 2 až 6 dB tišší, protože se špička nestlačuje.
- **Malý reproduktor:** hlasy jelena a býka leží nízko, iPad by z nich zahrál málo. Jejich vrstvy proto mají `above_hz`.
- `lean: true` vyjme prázdné místo kodéru jako u hlasů, na klip asi 2,7 kB.
- Druh se změní úpravou předpisu a `pnpm assets:build -- --only asset.mob_fox_notice_1,…`; nové číslo klipu patří i do `content/audio.yaml`. **Pak ho musí někdo poslechnout.**

## Rozpočty

`budget` v `recipes/assets.yaml` (přenáší se do manifestu): všechny doručené soubory ≤ 128 MB (do 26. 12. 2026 40 MB, rozhodnutí vlastníka),
první vstup (skupiny `lobby` + `world`) ≤ 5 MB, `content:check` k nim přičítá startovní oblečení a zbraně nejdražší třídy (M6.5:
2 883 952 + 1 009 030 B, 28. 12. 2026); každý soubor má `max_bytes`. Skupina `detail`
(M4.3.1: porost, vzdálené stromy, drobné dekorace) se stahuje po vstupu do světa jen na
předvolbách, které ji používají, a do prvního vstupu se nepočítá. Skupina `lazy` (tvorové, zvuky,
licenční texty) se stahuje až podle potřeby. `content:check` i `assets:check`
překročení hlásí jako chybu.

## Co kontroluje `pnpm assets:check`

Soubor v `apps/client/public/{game,audio,fonts}/` bez záznamu v manifestu (Markdown poznámky
jako `audio/CREDITS.md` se ignorují) nebo záznam bez souboru; nesouhlas SHA-256 nebo velikosti;
překročený `max_bytes` a součtové rozpočty; chybějící kopie důkazu nebo důkaz bez SHA-256
archivu; `CREDITS.md` jiný než `renderCredits(manifest)`; skinovaný mesh v GLB druhu `model` bez
`extras.role`; plánovaná položka (`planned: true`) bez `--allow-planned`. Content-build navíc kontroluje strukturu manifestu a odkazy z `visuals`.

## Rozhodnutí pipeline (M4.3)

- Terén z akvarelových textur VoxelCoreLab: jsou to jemné lazury, proto WebP kvalita 90 (512 px)
  a výběr podle čitelnosti: dlažba `Stone_01` (světle šedá), cesty `Dirt_03` (světle hnědá),
  dno řeky `Dirt_01`, brod `Stone_03`, skály `Stone_04`, tráva `Grass_01`, louka `Grass_02`,
  les `Grass_03`, voda `Water_02`.
- Hraničáři chybí kápě (zakryla by účes); štít je z KayKit (jedna textura místo tří).
- Zřícená věž je složená z dílů `Curve_1`/`Curve_1_Overgrown` a `Bricks` (FBXLoader v Node),
  přebarvená a zjednodušená („sloppy“), 6 m půdorys.
- Pavouk a krysa z FBX (Easy Enemies) se převádějí a animují správně (ověřeno v prohlížeči).

## Rozhodnutí pipeline (M4.3.1)

- Dlažba náměstí je `T_UnevenBrick` z Medieval Village (bezešvá, 1024 px, 36 kB), zdivo hradeb
  `T_Brick` přebarvené do teplé šedé; akvarelová `cobble` a Kenney `castle_wall`/`castle_gate`
  vypadly (hradby jsou procedurální zdivo klienta).
- Červený keř byl `bush_1` (textura `Leaves_TwistedTree_C` je podzimní červená), ne `bush_2`;
  `bush_1` má listí přebarvené na zelenou, `bush_2` (kvetoucí) zůstal.
- Jetel (`asset.cover_clover`) je `Plant_7` (nízká růžice s fialovými lístky): `Clover_1` jsou
  při velikosti porostu jen stonky.
- Kanec z prasete Farm Animals: Jump → Attack, chůze a smrt syntetizované; brouk z pavouka
  (6 nohou, krunýř). Pradávný kamenokrunýř je brouk × 2,2 (barva a měřítko z obsahu moba).
- Blízké stromy mají kůru zjednodušenou na 30 % (svařené podle pozice): les má o ~60 %
  méně trojúhelníků a první vstup klesl o ~650 kB.
- Maska oděvu stojí 4 B na vrchol (glTF zarovnává atributy na 4 B, uint8 by nebyl menší).

## Rozhodnutí pipeline (M6)

- Vše nové je ve skupině `region` nebo `lazy`, první vstup se nezměnil (4,26 MB).
- **Klipy lidí** `asset.anim_npc_1` (mluvení, gesto) a `asset.anim_npc_2` (založené ruce, lucerna, kývnutí)
  z týchž knihoven a s týmiž pravidly jako `anim_ual1` / `anim_ual2`.
- **Výbava do ruky** z Medieval Weapons (sekera, meč, válečné kladivo, oštěp, dva štíty) jako palcát: OBJ,
  barvy ve vrcholech, počátek v místě úchopu. Kladivo má 86 kB (rozpočet 90 kB): plošné stínování se
  zjednodušit nedá, rozdělení vrcholů ho naopak zvětší. `asset.staff_walk` je násada oštěpu bez hrotu,
  počátek **u paty** (stojí na zemi vedle ruky). `asset.staff_rune` je hůl KayKit přebarvená volbou
  `palette` (static, s `bake_texture`): každý vrchol dostane barvu `to` podle nejbližšího odstínu `from`
  a svůj jas si nechá.
- **`*_lite`** (hlavy a dlouhé vlasy, asi třetina trojúhelníků, textury 256 a 128 px): jen pro lidi světa,
  klient je najde podle přípony. Hráč se v lobby a v okně postavy kreslí plnými modely.
- **Pracoviště** `asset.kit_*` z Fantasy Props: textury do barev vrcholů, aby šly sloučit do jednoho meshe.
- **Povrchy oken** `asset.ui_iron_plate`, `ui_leaf_paper`, `ui_leaf_edge`: vlastní šum s pevným semínkem
  (balíček `ronnage_window_textures`), klient je předá CSS přes `assetUrl`.
- **Mince** `asset.ui_coins_1–3`: OGG převedené na AAC (`afconvert`), Safari je přehraje vždy.
- **Žádný zvuk se nedoručuje jako OGG** (hlídá `shell.test.ts` v `tools/e2e`). Ptáci, rány, kritická rána, smrt, nová úroveň a zvuky rozhraní zůstávaly do 27. 12. 2026 původními
  OGG: Safari v simulátoru iPadu je nedekódovalo a WebKit na macOS z každého ztratí prvních 128 vzorků, takže `hover` byl úplně tichý a `click` o 17 dB slabší. Dnes jsou AAC ze stejných
  předloh, bez zesílení, délka stejná, hlasitost do 0,2 dB (ptáci 128 kbit/s, tři rány 160, ostatní 192).
  **OGG k převodu nikdy nečti přes `afconvert`**, dělá tutéž chybu: dekóduj ho `libvorbisfile` do WAV s plovoucí čárkou (rány mají špičky nad 0 dB), do AAC ho převede `afconvert`
  a pak ještě `withoutTimes` a `withoutFree` z `codec.ts`. Smyčka ptáků šev nemá: soubor říká, kolik vzorků je náběh kodéru, a prohlížeče ho odříznou (v Chromu i WebKitu přesně 1 473 036 vzorků), oba konce jsou tiché.
- **Úkoly (M6.1)** `asset.ui_quest_{accept,progress,complete,chapter}` (87 kB): znělky Kenney (CC0) složené přes
  sebe s krátkým dozvukem, AAC. `jingles_STEEL07` z návrhu nepoužívej: půltóny klesá a zní jako prohra.
