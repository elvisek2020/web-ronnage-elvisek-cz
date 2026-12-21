# Assety hry: pipeline, licence a jak přidat nový asset

Modely, textury, písma a zvuky třetích stran (M4.3, [ADR 0014](adr/0014-asset-pipeline-licensing.md),
[docs/milestones/M4.3.md](milestones/M4.3.md) §4). Smí se doručovat jen díla pod **CC0-1.0**
a **OFL-1.1**; cokoli jiného vyžaduje nový ADR.

## Kde co leží

| Cesta                                      | Obsah                                                                         | Commit |
| ------------------------------------------ | ----------------------------------------------------------------------------- | ------ |
| `assets/vendor/`                           | stažené archivy (zip, volné soubory) + `_evidence/*.txt` (důkazy licence)     | **ne** |
| `tools/asset-pipeline/recipes/packs.yaml`  | balíčky: název, autor, URL, licence, citace, datum, cesta k archivu, důkaz    | ano    |
| `tools/asset-pipeline/recipes/assets.yaml` | recepty: id assetu → doručený soubor a jak vznikne                            | ano    |
| `apps/client/public/game/`                 | vygenerované GLB a WebP (Vite je kopíruje do buildu beze změny)               | ano    |
| `apps/client/public/fonts/`                | podmnožiny písem WOFF2 + texty licence OFL                                    | ano    |
| `apps/client/public/audio/`                | hudba a zvuky z M4.4 (pipeline je jen eviduje)                                | ano    |
| `content/assets.yaml`                      | **generovaný** manifest licencí (balíčky, soubory, SHA-256, velikosti, klipy) | ano    |
| `content/licenses/*.txt`                   | kopie důkazů licence použitých balíčků (s SHA-256 archivů)                    | ano    |
| `apps/client/public/CREDITS.md`            | **generované** titulky (na `/CREDITS.md`, panel „O hře“ ukazuje balíčky)      | ano    |
| `apps/client/src/ui/styles/fonts.css`      | `@font-face` pro písma (rodiny `RonnAge Cinzel`, `RonnAge Alegreya Sans`)     | ano    |

## Příkazy

```bash
alias pnpm='npx --yes pnpm@12.30.1'
pnpm assets:build      # jen lokálně, potřebuje assets/vendor; přepíše výstup, manifest, licence, titulky
pnpm assets:build -- --only asset.tree_oak_1,asset.staff   # jen vybrané recepty
pnpm assets:check      # CI (součást pnpm check): soubory ↔ manifest, bez assets/vendor, < 1 s
pnpm assets:credits    # znovu vygeneruje CREDITS.md z content/assets.yaml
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
   `author`, `url`, `license` (`CC0-1.0` | `OFL-1.1`), `license_quote`, `downloaded`,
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

## Typy receptů (`process.type`)

| Typ          | Co dělá                                                                                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `body`       | základní tělo: z kůže zůstane hlava a krk (`keep_joints`, trojúhelníky podle vah kloubů), oči (`eyes`), obočí (role `hair`, bez textury, šedá `eyebrow_grey`) |
| `part`       | skinovaná část postavy (vlasy, vous, oblečení): role podle názvu uzlu (`roles`), `exclude`, sloučení podle materiálu, volitelně `body_skin` (kus těla)        |
| `animations` | jen klipy (`clips`) bez meshe na sdílené kostře; převzorkování, rotace jako int16                                                                             |
| `static`     | výbava, příroda, rekvizity (glTF, GLB, OBJ+MTL, FBX): zapečené transformace, `scale`, `rotate_deg`, `height_m`/`length_m`, `origin` po osách                  |
| `creature`   | skinovaný tvor s klipy, zmenšený na `height_m`, jeden mesh (barvy jako vertex colors)                                                                         |
| `assembly`   | několik dílů FBX složených do jednoho statického modelu (zřícená věž)                                                                                         |
| `texture`    | obrázek → WebP (`image.px`, `quality`)                                                                                                                        |
| `existing`   | soubor už je v `apps/client/public/` (zvuky M4.4) – jen se eviduje                                                                                            |
| `font`       | písmo → podmnožina WOFF2 (latinka + čeština), u proměnných písem `axes`                                                                                       |
| `copy`       | kopie bajt po bajtu (licenční texty OFL)                                                                                                                      |

Společná pravidla pro GLB: `dedup`, `prune`, `weld`, `join`, kvantizace `KHR_mesh_quantization`
(pozice 14 bitů, normály 10, UV 12), textury WebP (`EXT_texture_webp`) 256–1024 px, bez normal/ORM
map (klient kreslí Lambertem), bez Draco/meshopt (CSP), metry, +Y nahoru, čelem k +Z. Volitelně:
`simplify` (+ `simplify_error`) zjednoduší síť; `flat_simplify` (+ `flat_error`) pro plošně
stínované modely s modelovanými cihlami (hrubé „sloppy“ zjednodušení, pak plošné normály);
`vertex_colors: true` převede barvy materiálů bez textury do vertex colors a sloučí vše do
jednoho draw callu; `colors` přebarví materiály podle názvu (sRGB hex); `drop_materials` zahodí
primitivy (např. sklo oken).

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
- **Tvorové:** čelem k +Z, výška zapečená (vlk 0,95 m, pavouk 0,6 m, krysa 0,45 m), jeden mesh
  s vertex colors a jedním bílým materiálem (`tint: true` v `characters.yaml` násobí barvu moba).
  Klipy viz `clips` v `content/assets.yaml` (pavouk `Spider_*`, krysa `Rat_*`, vlk podle balíčku).
- **Doručení:** vše pod `/game/` klient načítá s `?v=<prvních 8 znaků SHA-256>`; nginx posílá
  `Cache-Control: public, max-age=31536000, immutable`, `model/gltf-binary` a gzip. Textury jsou
  ve GLB vložené (žádné externí URI).

## Rozpočty

`budget` v `recipes/assets.yaml` (přenáší se do manifestu): všechny doručené soubory ≤ 40 MB,
první vstup (skupiny `lobby` + `world`) ≤ 5 MB; každý soubor má `max_bytes`. Skupina `lazy`
(tvorové, zvuky, licenční texty) se stahuje až podle potřeby. `content:check` i `assets:check`
překročení hlásí jako chybu.

## Co kontroluje `pnpm assets:check`

Soubor v `apps/client/public/{game,audio,fonts}/` bez záznamu v manifestu (Markdown poznámky
jako `audio/CREDITS.md` se ignorují) nebo záznam bez souboru; nesouhlas SHA-256 nebo velikosti;
překročený `max_bytes` a součtové rozpočty; chybějící kopie důkazu nebo důkaz bez SHA-256
archivu; `CREDITS.md` jiný než `renderCredits(manifest)`; skinovaný mesh v GLB druhu `model` bez
`extras.role`. Content-build navíc kontroluje strukturu manifestu a odkazy z `visuals`.

## Rozhodnutí pipeline (M4.3)

- Terén z akvarelových textur VoxelCoreLab: jsou to jemné lazury, proto WebP kvalita 90 (512 px)
  a výběr podle čitelnosti: dlažba `Stone_01` (světle šedá), cesty `Dirt_03` (světle hnědá),
  dno řeky `Dirt_01`, brod `Stone_03`, skály `Stone_04`, tráva `Grass_01`, louka `Grass_02`,
  les `Grass_03`, voda `Water_02`.
- Hraničáři chybí kápě (zakryla by účes); štít je z KayKit (jedna textura místo tří).
- Zřícená věž je složená z dílů `Curve_1`/`Curve_1_Overgrown` a `Bricks` (FBXLoader v Node),
  přebarvená a zjednodušená („sloppy“), 6 m půdorys.
- Pavouk a krysa z FBX (Easy Enemies) se převádějí a animují správně (ověřeno v prohlížeči);
  prase z Farm Animals má jen klipy Jump/Idle, a proto se nedoručuje (kanec zůstává procedurální).
