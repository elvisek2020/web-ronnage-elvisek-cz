# Mapy zón (Tiled)

Mapa zóny je soubor ve formátu [Tiled](https://www.mapeditor.org/) JSON (`.tmj`) ve složce
`content/maps/`. Soubor `content/maps/<jméno>.tmj` má id `map.<jméno>` a zóna ho odkazuje polem
`map:` (např. `content/zones/greenhollow.yaml` → `map: map.greenhollow`). Rozhodnutí a důvody:
[ADR 0007](adr/0007-map-movement-aoi.md), technická specifikace: [M2 §4](milestones/M2.md).

Jediná mapa v MVP je **Zelená úžlabina** (`zone.greenhollow`, 256 × 256 m): opevněné městečko s
tržištěm a východní bránou, potok s mostem a (od M4.2) brodem, začátečnická Medová louka severně
od městečka, lesní úžlabina s mýtinou (SV), kamenitý svah (JV) a západní louka s ohradou. U brány
a na rozcestích stojí ukazatele cest.

## Jak mapa vzniká

```bash
npx --yes pnpm@12.30.1 map:generate          # tools/map-gen → content/maps/greenhollow.tmj + terrain.png + collision.png
npx --yes pnpm@12.30.1 content:check         # import mapy + kontroly zóny
npx --yes pnpm@12.30.1 content:build         # zkompilovaná mapa v content/dist/content.bundle.json
```

- Generátor (`tools/map-gen`) je **deterministický**: stejný seed dá bajtově stejné soubory (vlastní
  PRNG, vlastní kodér deflate, žádné stahování assetů). Výchozí seed je `20261221`, jiný se zadá
  `pnpm map:generate -- --seed 7`, jiná cílová složka `-- --out <složka>`.
- Pevné rozvržení (město, domy, most, brod, cesty, oblasti mobů, ukazatele, body pro E2E) je v
  `tools/map-gen/src/layout.ts` a odpovídá tabulce v M2 §4.4 a M4.2 §5 (viz „Rozvržení M4.2“
  níže). Náhodně (podle seedu) se rozmisťují jen stromy, kameny a keře.
- Výstup se commituje. CI mapu vygeneruje znovu a selže, pokud se liší od commitnuté.

> **Pozor: `pnpm map:generate` přepíše ruční úpravy.** Kdo mapu upraví v Tiled, musí buď přestat
> generátor spouštět (a vypnout kontrolu v CI), nebo úpravu přenést do generátoru. Doporučený
> postup je drobné změny dělat v generátoru (`layout.ts`, `index.ts`) a v Tiled mapu jen prohlížet.

## Úprava v Tiled

1. Otevřete `content/maps/greenhollow.tmj` v Tiled 1.10 nebo novějším. Obrázky tilesetů
   (`terrain.png`, `collision.png`) leží vedle mapy, jsou to jen barevné čtverce pro editor.
2. Upravte vrstvy podle konvencí níže a uložte (formát JSON, vrstvy klidně Base64 + zlib, jak je
   generátor zapisuje; import zvládne i CSV a gzip, **ne** zstd).
3. Spusťte `pnpm content:check`. Chyby hlásí soubor a místo, např.
   `maps/greenhollow.tmj @ objects.412: unknown prop model "tower"`.
4. `pnpm content:build`, restart serveru a nový build klienta (scénu dostává klient při buildu).

## Souřadnice a mřížka

- Jedna dlaždice = jedna navigační buňka **0,5 × 0,5 m** (vlastnost mapy `cell_size_m` musí být
  `0.5`). Zóna 256 × 256 m má 512 × 512 dlaždic. Počet dlaždic musí být sudý (zóny mají celé metry).
- Dlaždice má v editoru 16 × 16 px, tedy **32 px = 1 m**. Metry = pixely / 16 × 0,5.
- Osa x roste na východ (Tiled x), osa z na jih (Tiled y). Buňka (sloupec c, řádek r) pokrývá
  x ∈ [c·0,5; (c+1)·0,5), z ∈ [r·0,5; (r+1)·0,5).
- Klient dostává povrch převzorkovaný na 1 m: buňka (c, r) přebírá typ dlaždice (2c, 2r).

## Vrstvy (názvy přesně, každá právě jednou)

| Vrstva      | Typ        | Obsah                                                                                      |
| ----------- | ---------- | ------------------------------------------------------------------------------------------ |
| `ground`    | dlaždicová | typ povrchu, **každá buňka vyplněná** dlaždicí z tilesetu `terrain`                        |
| `collision` | dlaždicová | **jakákoli** dlaždice = neprůchozí buňka (používá se jediná dlaždice tilesetu `collision`) |
| `spawns`    | objektová  | body třídy `player_spawn` (aspoň jeden); spawn point zóny musí ležet do 0,5 m od některého |
| `areas`     | objektová  | obdélníky třídy `mob_area`, jméno unikátní v `snake_case`, bez rotace, celé uvnitř mapy    |
| `props`     | objektová  | dekorace: body (nebo osově zarovnané obdélníky) třídy = id modelu, viz níže                |

Jiné vrstvy (skupiny, obrázkové vrstvy, pomocné vrstvy s jiným jménem) import ignoruje.

Třída objektu je pole _Class_ (Tiled 1.10 ji ukládá jako `type`, Tiled 1.9 jako `class`; obojí
funguje).

### Tileset `terrain`

Vložený (embedded) tileset, jedna dlaždice na typ povrchu. Typ určuje **vlastnost dlaždice
`ground`**, ne pořadí dlaždic: `grass` (tráva), `forest` (lesní půda), `dirt` (hlína, cesty),
`cobble` (dlažba), `water` (voda), `rock` (skála), `bridge` (most), `ford` (brod, M4.2). Typy se
přidávají jen na konec (id dlaždice = pořadí). Externí tilesety (`.tsx`) import odmítne.

### Kolize

- Neprůchozí je jen to, co je namalované ve vrstvě `collision`. **Props jsou čistě vizuální**:
  nový dům nebo kámen přidaný v Tiled je potřeba „domalovat“ i do kolizní vrstvy.
- **Voda musí být vždy neprůchozí.** Přechod přes vodu je povrch `bridge` (most) nebo `ford`
  (brod), oba průchozí – import hlásí `water cell not blocked`.
- **Brod musí být průchozí** (M4.2): dlaždice `ford` v kolizní vrstvě import hlásí jako
  `ford cell blocked`. Brod je mělký přechod, klient ho kreslí jinak než hlubokou vodu (světlé dno
  těsně pod hladinou); chodí se jím stejnou rychlostí jako po souši.
- Okraj mapy (1 m) je neprůchozí, aby nikdo nestál na hraně zóny.

### Props (vrstva `props`)

Třída objektu je id modelu: `tree_pine`, `tree_oak`, `bush`, `rock_small`, `rock_large`, `house`,
`wall`, `gate`, `fence`, `well`, `bridge`, `stall`, `signpost` (M4.2), `ruin_tower` (M4.3). Vlastní vlastnosti
(číselné jsou typu float a volitelné, `label_key` je string):

| Vlastnost      | Význam                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------ |
| `rotation_deg` | otočení ve stupních po směru hodinových ručiček, jak ho vidíte v Tiled (výchozí 0)                     |
| `scale`        | zvětšení modelu (výchozí 1)                                                                            |
| `width_m`      | délka / šířka v metrech podél lokální osy x (před otočením)                                            |
| `depth_m`      | hloubka v metrech podél lokální osy z (před otočením)                                                  |
| `height_m`     | výška v metrech                                                                                        |
| `label_key`    | jen `signpost`, tam povinný: i18n klíč textu tabule, např. `sign.to_town` (musí být v každém katalogu) |

**Ukazatel cest (`signpost`, M4.2):** jeden objekt = jedna směrová tabule. Tabule se stejnou
pozicí (do 0,01 m) sdílí jeden sloup a skládají se shora dolů v pořadí objektů ve vrstvě. Tabule
míří ve směru otočení (`rotation_deg`; generátor zapisuje `-atan2(dx, dz)·180/π` k cílovému bodu,
klient bere směr `(sin rot, cos rot)`). Text se kreslí z katalogu (`t(label_key)`) na obě strany
tabule. Ukazatel nemá kolizi (tenký sloup, jen vizuál); generátor kolem sloupu nechává 1,5 m bez
stromů a kamenů. Import odmítne ukazatel bez `label_key`, `label_key` jiného typu než string, klíč
mimo tvar `tečkovaný.snake_case` i `label_key` na jiném modelu.

**Rozpadlá věž (`ruin_tower`, M4.3):** zřícenina strážní věže, bod se středem věže a vlastnostmi
`width_m` = `depth_m` = 6, `height_m` = 7. Klient ji na kvalitě střední a vysoká kreslí modelem
`variants[0]` z `content/visuals/world.yaml` (`fit: footprint`, roztažený na půdorys), na nízké
procedurálně. Generátor ji staví jednou na západní okraj Skalnatého svahu (`RUIN_TOWER` v
`tools/map-gen/src/layout.ts`, střed (156, 206)), mimo střed oblasti minibosse i mimo cesty;
povrch pod ní a 1,5 m kolem je skála a místo musí být volné, jinak generátor skončí chybou.

- **Bod**: pozice = střed modelu. Takto se zapisují stromy, kameny, keře, studna, rozpadlá věž a „čárové“ modely
  `wall`, `fence`, `gate` (`width_m` = délka, `depth_m` = tloušťka, svislé úseky `rotation_deg: 90`).
- **Obdélník** (bez rotace): střed obdélníku = pozice, jeho rozměry dávají `width_m` a `depth_m`
  (vlastnosti je mohou přebít). Takto jsou zapsané domy, stánky a most. Otočený objekt v Tiled
  import odmítne – použijte vlastnost `rotation_deg`.

Rozměry kolizí, které generátor maluje (klient k nim velikost modelů přizpůsobuje):

| Model                                 | Kolize                                                           |
| ------------------------------------- | ---------------------------------------------------------------- |
| `tree_*`                              | kmen 2 × 2 buňky (1 × 1 m) kolem pozice stromu (pozice na 0,5 m) |
| `rock_large`                          | kruh o poloměru 1,5 m × `scale`                                  |
| `rock_small`                          | kruh o poloměru 0,5 m × `scale`                                  |
| `well`                                | kruh o poloměru 1,25 m (`width_m` = `depth_m` = 2,5)             |
| `ruin_tower` (M4.3)                   | kruh o poloměru 2,6 m (`RUIN_TOWER_BLOCK_RADIUS_M`)              |
| `house`, `stall`, `bridge` (průchozí) | celý obdélník                                                    |
| `wall`, `fence`, `gate` (průchozí)    | pás buněk pod modelem (zeď 1 m, plot 0,5 m)                      |
| `bush`, `signpost`                    | žádná (jen vizuál)                                               |

## Co hlídá `content:check`

- schéma souboru (Zod, `tools/content-build/src/maps/tiled-schema.ts`), chybějící nebo zdvojené
  vrstvy, velikost vrstev, `cell_size_m`, externí tilesety, neznámé gid / typy povrchu, prázdné
  buňky povrchu, neblokovanou vodu, zablokovaný brod, neznámé modely props, `label_key`
  ukazatelů (povinný, jen u `signpost`, existuje v každém katalogu), chybné oblasti a spawny;
- vazbu zóna → mapa: mapa existuje a má stejné rozměry jako `size` zóny;
- spawn point zóny je průchozí a do 0,5 m od objektu `player_spawn`;
- pozice NPC a středy spawnů mobů jsou průchozí;
- z spawn pointu se (4-okolí) dá dojít do každé oblasti `mob_area` (zachytí třeba chybějící most);
- rozměr zóny ≤ 1024 m (rozsah kvantovaných pozic v protokolu) a
  `balance.movement.max_waypoints` ≤ 64 (limit zprávy `path`);
- (M4.5) každá pojmenovaná oblast zóny (`areas`) obsahuje aspoň jednu průchozí buňku a první
  oblast druhu `town` obsahuje spawn point zóny.

## Rozvržení M4.2

Specifikace: [M4.2 §5](milestones/M4.2.md). Souřadnice v metrech (x na východ, z na jih).

| Prvek         | Kde                                                                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Medová louka  | oblast mobů `honey_meadow` x 64–102, z 62–90 (střed (83, 76)), severně od městečka a západně od potoka; bez stromů a kamenů (vyhrazená z náhodného rozmístění), 5 pevných keřů |
| Brod          | `FORD` = x 111–117, z 92–98 přes celou šířku potoka (střed potoka tu je x ≈ 114, voda 112–116), povrch `ford`, průchozí; okolí 3 m bez stromů                                  |
| Severní cesta | hlína jako ostatní cesty: (100, 136) → (104, 112) → (106, 95) → (120, 95) → (142, 86) → (166, 72) – od brány kolem louky, přes brod a okrajem lesa na západ `hollow_meadow`    |
| Ukazatel S1   | (103,5; 131,5) za branou: Medová louka a Ke Kotlině přes brod → (104, 112), Ke Kotlině a Ke Skalnatému svahu → most (122,5; 136), Do města → brána (96, 136)                   |
| Ukazatel S2   | (101,5; 97) roh louky: Medová louka → (83, 76), Ke Kotlině přes brod → (120, 95), Do města → (100, 136)                                                                        |
| Ukazatel S3   | (123; 99) za brodem: Ke Kotlině → (142, 86), Medová louka a Do města → (106, 95)                                                                                               |
| Ukazatel S4   | (146,5; 131,5) u rozcestí za mostem: Ke Kotlině → (160, 100), Ke Skalnatému svahu → (165, 180), Do města → most (122,5; 136)                                                   |

Pěšky (5 m/s, nejkratší cesta, jak ji plánuje server): spawn → střed louky asi 97 m (asi 20 s),
střed louky → západ `hollow_meadow` (166, 72) přes brod asi 93 m (asi 19 s; přes most by to bylo
o víc než 20 m dál), spawn → (166, 72) asi 141 m (asi 28 s, nejkratší cesta vede přes most a pole
za ním; brod zkracuje cestu z louky). Testy: `tools/map-gen/src/routes.test.ts`.

## Rozvržení M4.3

Specifikace: [M4.3 §8](milestones/M4.3.md). Jediná změna mapy je rozpadlá věž `ruin_tower` na
(156, 206) na Skalnatém svahu (6 × 6 × 7 m, kolize kruh 2,6 m); povrchy, oblasti, ukazatele
a cesty zůstávají. Jak se který model kreslí (varianty, textury domů, dekorace stánků, tónování
hradeb a brány), určuje `content/visuals/world.yaml` (sémantika v M4.3 §8.3); mapa jen umisťuje.

## Oblasti zóny (M4.5)

Specifikace: [M4.5 §5.3](milestones/M4.5.md). Pojmenované oblasti pro nápis při vstupu, popisky
na mapě, popisek pod minimapou a značku městečka na kompasu nejsou v Tiled mapě, ale v YAML zóny
(`content/zones/<zóna>.yaml`, seznam `areas`). Jsou to osově zarovnané obdélníky v metrech
(`rect: {x, z, width, depth}`, `x`/`z` = severozápadní roh, celý obdélník uvnitř zóny):

```yaml
areas:
  - id: honey_meadow # snake_case, v zóně jedinečné
    name_key: area.greenhollow.honey_meadow # název v content/i18n/cs.yaml
    kind: wild # town | wild | landmark
    level_range: { min: 1, max: 2 } # nepovinné, u town zakázané
    rect: { x: 54, z: 52, width: 54, depth: 46 }
```

- Oblasti se smí překrývat. Platí **první** oblast v pořadí seznamu, která bod obsahuje
  (`areaAt` v `@ronnage/shared`), proto malé orientační body (`landmark`: brod, most, věž) patří
  před velké oblasti kolem nich. Bod mimo všechny oblasti (cesty mezi nimi, východní břeh) patří
  zóně: žádný nápis, pod minimapou název zóny.
- `town` je bezpečné městečko (nápis „Bezpečné místo“, značka na kompasu a mapě ve středu první
  town oblasti), `wild` je krajina s doporučenou úrovní, `landmark` orientační bod.
- Oblasti mobů z Tiled (`mob_area`, kde se rodí moby) jsou něco jiného: pojmenované oblasti
  hratelnost nemění, slouží jen k orientaci. Obdélník oblasti může být větší než oblast mobů.
- Greenhollow: Městečko Lipovec (`town`, 24–96 × 100–172), Brod přes potok, Most přes potok,
  Rozpadlá věž (úroveň 4–6), Medová louka (1–2), Kotlina (2–4), Skalnatý svah (4–6) a Západní
  pastviny. Klient dostane oblasti při buildu (Vite define `__WORLD_GUIDE__`), server je nepoužívá.
- Hlídá je schéma (jedinečné `id`, obdélník uvnitř zóny, `level_range` jen mimo town) a
  `content:check` proti mapě (průchozí buňka v každé oblasti, spawn v první town oblasti).

## Pevné body, na které spoléhají testy

E2E testy (`pnpm e2e -- m2`, `play`) a obsah zóny počítají s těmito místy – při úpravě mapy je
zachovejte:

- spawn (60, 140) na tržišti, body (64, 140), (104, 136), NPC bylinkářky (52, 128) a střed spawnu
  kňourů (190, 62) jsou průchozí;
- (M4.2) střed Medové louky (83, 76) a body brodu (106, 95), (114, 95), (120, 95) jsou průchozí
  a úsečka (106, 95) → (120, 95) vede jen průchozími buňkami (přes brod);
- (M4.2) most a brod jsou jediné přechody potoka (bez obou je východní břeh nedosažitelný);
- (M4.2, scénář `play`) ze spawnu (60, 140) do (20, 140) za západní hradbou vede nejkratší cesta
  dlouhá 160–200 m (asi 174 m, částečná cesta), z (28, 140) do (10, 140) přes 200 m (asi 209 m,
  `detour`);
- střed domu H1 (36, 111) je neprůchozí a do 2 m od něj není průchozí buňka; bod (36,1; 115,8) je
  neprůchozí a nejbližší průchozí střed buňky je (36,25; 116,25);
- úsečky (60, 140) → (104, 136) a (36,25; 116,25) → (104, 136) vedou jen průchozími buňkami;
- (M4.5, scénář `nav`) ze středu Medové louky (83, 76) do (40,6; 33,6) 60 m na severozápad vede
  cesta asi 60 m („klik do minimapy“).

Generátor tyto body kontroluje sám a testy `tools/map-gen` je ověřují pro výchozí i jiný seed
(délky cest jen pro výchozí seed, `src/routes.test.ts`).
