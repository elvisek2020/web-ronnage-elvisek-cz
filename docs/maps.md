# Mapy zón (Tiled)

Mapa zóny je soubor ve formátu [Tiled](https://www.mapeditor.org/) JSON (`.tmj`) ve složce
`content/maps/`. Soubor `content/maps/<jméno>.tmj` má id `map.<jméno>` a zóna ho odkazuje polem
`map:` (např. `content/zones/greenhollow.yaml` → `map: map.greenhollow`). Rozhodnutí a důvody:
[ADR 0007](adr/0007-map-movement-aoi.md), technická specifikace: [M2 §4](milestones/M2.md).

Jediná mapa je **Lipovské pomezí** (`zone.greenhollow`, od P1 **1024 × 2048 m**, id zóny se
nezměnilo; předtím od M6.3 1024 × 1536 m; do M6.2 to byl severní blok 1024 × 1024 m, který je zmrazený). V severozápadním rohu (x 0–256, z 0–256) leží beze změny původní **Zelená úžlabina**:
opevněné městečko s tržištěm a východní bránou, potok s mostem a (od M4.2) brodem, začátečnická
Medová louka severně od městečka, lesní úžlabina s mýtinou (SV), kamenitý svah (JV) a západní louka
s ohradou. Kolem ní je devět nových regionů (úrovně 5–20) s hřbety a průsmyky, třemi řekami,
jezerem, osadami, orientačními body a cestovními kameny, viz [Rozvržení M6.2](#rozvržení-m62)
a bibli světa [docs/world/greenhollow-world.md](world/greenhollow-world.md). Jižně od z 1024 leží od
M6.3 pobřeží s přístavním městem **Kotvín**, viz [Pobřeží M6.3](#pobřeží-m63), a jižně od z 1536 moře s mělčinami, které při odlivu
vysychají, viz [Odlivové mělčiny P1](#odlivové-mělčiny-p1). **2048 m je konec drátu**, zóna už bez nového protokolu neporoste.

## Jak mapa vzniká

```bash
npx --yes pnpm@12.30.1 map:generate          # tools/map-gen → content/maps/greenhollow.tmj, greenhollow.height.png, terrain.png, collision.png, biome.png
npx --yes pnpm@12.30.1 content:check         # import mapy + kontroly zóny
npx --yes pnpm@12.30.1 content:build         # zkompilovaná mapa v content/dist/content.bundle.json
```

- Generátor (`tools/map-gen`) je **deterministický**: stejný seed dá bajtově stejné soubory (vlastní
  PRNG, vlastní kodér deflate, žádné stahování assetů). Výchozí seed je `20261221`, jiný se zadá
  `pnpm map:generate -- --seed 7`, jiná cílová složka `-- --out <složka>`.
- Pevné rozvržení úžlabiny (město, domy, most, brod, cesty, oblasti mobů, ukazatele, body pro E2E)
  je v `tools/map-gen/src/layout.ts` a odpovídá tabulce v M2 §4.4 a M4.2 §5 (viz „Rozvržení M4.2“
  níže). Rozvržení nových regionů (M6.2) je v `tools/map-gen/src/world-layout.ts`, výšky
  v `heights.ts`, malování regionů ve `world.ts`. Náhodně se rozmisťují jen stromy, kameny a keře.
- Výstup se commituje. CI mapu vygeneruje znovu a selže, pokud se liší od commitnuté. Generování
  trvá asi 9 s, `greenhollow.tmj` má asi 2 MB (odsazení jednou mezerou, většinu textu tvoří
  rekvizity) a výškové pole asi 160 kB.
- Mapa je vyladěná na výchozí seed: jiný seed vygeneruje jinou úžlabinu i jiný šum regionů a nemusí
  projít kontrolami světa (generátor pak skončí chybou se seznamem problémů).

> **Pozor: `pnpm map:generate` přepíše ruční úpravy.** Kdo mapu upraví v Tiled, musí buď přestat
> generátor spouštět (a vypnout kontrolu v CI), nebo úpravu přenést do generátoru. Doporučený
> postup je drobné změny dělat v generátoru (`layout.ts`, `index.ts`) a v Tiled mapu jen prohlížet.

## Úprava v Tiled

1. Otevřete `content/maps/greenhollow.tmj` v Tiled 1.10 nebo novějším. Obrázky tilesetů
   (`terrain.png`, `collision.png`, `biome.png`) leží vedle mapy, jsou to jen barevné čtverce pro
   editor. Výškové pole (`greenhollow.height.png`) Tiled nezobrazí.
2. Upravte vrstvy podle konvencí níže a uložte (formát JSON, vrstvy klidně Base64 + zlib, jak je
   generátor zapisuje; import zvládne i CSV a gzip, **ne** zstd).
3. Spusťte `pnpm content:check`. Chyby hlásí soubor a místo, např.
   `maps/greenhollow.tmj @ objects.412: unknown prop model "tower"`.
4. `pnpm content:build`, restart serveru a nový build klienta (scénu dostává klient při buildu).

## Souřadnice a mřížka

- Jedna dlaždice = jedna navigační buňka **0,5 × 0,5 m** (vlastnost mapy `cell_size_m` musí být
  `0.5`). Zóna 1024 × 2048 m má 2048 × 4096 dlaždic (úžlabina zabírá prvních 512 × 512,
  zmrazený sever prvních 2048 řádků). Počet
  dlaždic musí být sudý (zóny mají celé metry).
- Dlaždice má v editoru 16 × 16 px, tedy **32 px = 1 m**. Metry = pixely / 16 × 0,5.
- Osa x roste na východ (Tiled x), osa z na jih (Tiled y). Buňka (sloupec c, řádek r) pokrývá
  x ∈ [c·0,5; (c+1)·0,5), z ∈ [r·0,5; (r+1)·0,5).
- Klient dostává povrch převzorkovaný na 1 m: buňka (c, r) přebírá typ dlaždice (2c, 2r).
- (M6.2) Biomy se převzorkují na buňky 8 m (typ dlaždice v severozápadním rohu bloku 16 × 16),
  výškové pole má vzorky po 4 m (257 × 257, vzorek (i, j) leží na x = 4i, z = 4j).

## Vrstvy (názvy přesně, každá právě jednou)

| Vrstva      | Typ        | Obsah                                                                                      |
| ----------- | ---------- | ------------------------------------------------------------------------------------------ |
| `ground`    | dlaždicová | typ povrchu, **každá buňka vyplněná** dlaždicí z tilesetu `terrain`                        |
| `collision` | dlaždicová | **jakákoli** dlaždice = neprůchozí buňka (používá se jediná dlaždice tilesetu `collision`) |
| `spawns`    | objektová  | body třídy `player_spawn` (aspoň jeden); spawn point zóny musí ležet do 0,5 m od některého |
| `areas`     | objektová  | obdélníky třídy `mob_area`, jméno unikátní v `snake_case`, bez rotace, celé uvnitř mapy    |
| `props`     | objektová  | dekorace: body (nebo osově zarovnané obdélníky) třídy = id modelu, viz níže                |
| `biome`     | dlaždicová | (M6.2, nepovinná) region každé buňky z tilesetu `biome` (vlastnost dlaždice `biome`)       |
| `floors`    | objektová  | (H1, nepovinná) podlahy nad zemí: obdélníky třídy `floor`, viz „Podlahy nad zemí“          |

Jiné vrstvy (skupiny, obrázkové vrstvy, pomocné vrstvy s jiným jménem) import ignoruje.

### Výškové pole (M6.2, ADR 0039)

Vedle mapy leží `content/maps/<jméno>.height.png`: 16bitový šedotónový PNG 257 × 257 (vzorky po
4 m), hodnota = round((výška + 100) · 100), tedy rozsah −100 až 555 m s krokem 1 cm. Content-build
ho dekóduje (`readHeightPng`) do `ZoneMap.height`; bez souboru je mapa plochá. Výšky jsou **jen
vizuální**: server ani simulace je nečtou, chůze zůstává na 2D mřížce. Aby pohyb nikdy nevypadal
jako lezení po stěně, platí pravidlo sklonu (M4.17 pro celou zónu, [ADR 0060](adr/0060-walkable-old-land.md)):
rozhoduje **buňka**, volná země je průchozí až do sklonu 0,4 a strmější buňka je neprůchozí a zároveň skála
(`tools/map-gen/src/slope-rule.ts`). Pata hory je naopak otevřená, dokud je její skála plošší než 0,3. Content-build
hlídá společnou horní mez `MAX_WALKABLE_SLOPE` 0,5 na čtverec 4 × 4 m. Úžlabina má výšku přesně 0 (kosmetické zvlnění
přidává klient).

### Podlahy nad zemí (H1, ADR 0102)

Nepovinná vrstva `floors`: hradby, schody a místnosti hradu. Obdélník třídy `floor` má výšku `y_m` (nad mořem); rampa navíc `ramp_axis` (`x` nebo `z`) a `ramp_to_m` (výška na protějším konci), místnost pod střechou `room`.
Kde se podlahy překrývají, platí nejvyšší. **Čte je jen klient** (`map.floors`), průchodnost dál říká jen `collision` a server o výškách neví. Co z toho plyne pro obsah, je v [ADR 0102](adr/0102-floors-over-the-land.md).

`content:check` odmítne podlahu bez průchozí buňky, zemi, která z podlahy trčí, a schod vyšší než 0,75 m mezi sousedními buňkami. Buňka s podlahou se nepočítá do pravidla sklonu (most nad příkopem).

### Biomy (M6.2)

Tileset `biome` má jednu dlaždici na region (`valley`, `glades`, `heath`, `lake`, `marsh`,
`dusk_forest`, `alder_wood`, `highland`, `barrow_vale`, `ash_waste`; jen přidávat na konec).
Biom rozhoduje o předvolbě rozptylu stromů, náladě, částicích a počasí na klientovi a o tónu atlasu;
server ho ignoruje. Generátor hranice regionů zvlní (kolo vzhledu 3: dvě oktávy posunu, ±45 m šumem v měřítku 180 m a ±12 m v měřítku 50 m; dřív jedna oktáva ±26 m), úžlabina je vždy `valley`.

Třída objektu je pole _Class_ (Tiled 1.10 ji ukládá jako `type`, Tiled 1.9 jako `class`; obojí
funguje).

### Tileset `terrain`

Vložený (embedded) tileset, jedna dlaždice na typ povrchu. Typ určuje **vlastnost dlaždice
`ground`**, ne pořadí dlaždic: `grass` (tráva), `forest` (lesní půda), `dirt` (hlína, cesty),
`cobble` (dlažba), `water` (voda), `rock` (skála), `bridge` (most), `ford` (brod, M4.2) a od M6.2
`sand` (písek, pláže, břehy, štěrkové krajnice cest), `mud` (bahno), `heath` (vřes), `boardwalk`
(povalový chodník a mola, průchozí i nad vodou), `ash` (popel), `ember` (žhavá puklina, od M4.17
průchozí) a `snow` (sníh na štítech, vždy neprůchozí). Od P1 `tideflat` (mokrý písek mělčin) a `gully` (stružka), obojí vždy
průchozí: co na nich dělá voda, říká zkompilovaná vrstva `map.tide` ([tide.md](modules/tide.md)), ne druh povrchu. Typy se přidávají jen na konec (id
dlaždice = pořadí). Externí tilesety (`.tsx`) import odmítne.

### Kolize

- Neprůchozí je jen to, co je namalované ve vrstvě `collision`. **Props jsou čistě vizuální**:
  nový dům nebo kámen přidaný v Tiled je potřeba „domalovat“ i do kolizní vrstvy.
- **Voda musí být vždy neprůchozí.** Přechod přes vodu je povrch `bridge` (most) nebo `ford`
  (brod), oba průchozí – import hlásí `water cell not blocked`.
- **Brod musí být průchozí** (M4.2): dlaždice `ford` v kolizní vrstvě import hlásí jako
  `ford cell blocked`. Brod je mělký přechod, klient ho kreslí jinak než hlubokou vodu (světlé dno
  těsně pod hladinou); chodí se jím stejnou rychlostí jako po souši.
- (M6.2) Povrch `snow` musí být neprůchozí (`snow cell not blocked`; `ember` do M4.17 taky), `boardwalk` průchozí (`boardwalk cell blocked`).
- **Co je nedosažitelné, to generátor zavře.** Začíná se na místech `FLOOD_STARTS` (`tools/map-gen/src/flood-starts.ts`): bod vstupu a konce portálů (R2.4).
  Test je drží shodné s `floodStartsOf` skutečné zóny.
- Okraj mapy je neprůchozí, aby nikdo nestál na hraně zóny: úžlabina má na severu a na západě 1 m okraj
  (na východě a na jihu země pokračuje), nové regiony 5–30 m široký skalní lem se zátokami, na který navazuje horský prstenec klienta.

### Props (vrstva `props`)

Třída objektu je id modelu: `tree_pine`, `tree_oak`, `bush`, `rock_small`, `rock_large`, `house`,
`wall`, `gate`, `fence`, `well`, `bridge`, `stall`, `signpost` (M4.2), `ruin_tower` (M4.3) a od M6.2
`waystone`, `tree_giant`, `tree_dead`, `tree_twisted`, `tree_birch`, `reeds`, `ruin_arch`,
`ruin_wall`, `ruin_column`, `statue_stag`, `standing_stone`, `dock`, `fortress_tower`,
`fortress_wall`, `palisade`, `campfire`, `tent`, `waterfall`. Mimo zónu smí stát jen `waterfall`
(vodopády na pozadí; jinak import hlásí `prop outside the zone`). Vodopád stojí tam, odkud se měří jeho výška, útes za ním a potok k jeho hraně
si najde klient ([client-render-world.md](modules/client-render-world.md#vodopády-z-hor)). Vlastní vlastnosti
(číselné jsou typu float a volitelné, `label_key` je string):

| Vlastnost      | Význam                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `rotation_deg` | otočení ve stupních po směru hodinových ručiček, jak ho vidíte v Tiled (výchozí 0)                                                                                                                                                                                                                                                                                                                                                               |
| `scale`        | zvětšení modelu (výchozí 1)                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `width_m`      | délka / šířka v metrech podél lokální osy x (před otočením)                                                                                                                                                                                                                                                                                                                                                                                      |
| `depth_m`      | hloubka v metrech podél lokální osy z (před otočením)                                                                                                                                                                                                                                                                                                                                                                                            |
| `height_m`     | výška v metrech                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `label_key`    | jen `signpost`, tam povinný: i18n klíč textu tabule, např. `sign.to_town` (musí být v každém katalogu)                                                                                                                                                                                                                                                                                                                                           |
| `style`        | (M6.3) vzhled městské rekvizity podle `PROP_STYLES_OF`; povinný u `town_house`, `shop_sign`, `boat`, `garden_bed`, `clutter`, volitelný podle `OPTIONAL_PROP_STYLES_OF`: `bridge` `stone_base` (kamenný most), `hedge` `stone_base` (zahradní zídka), `waystone` `stone_base` (kámen na stupních), `dock` a `quay_wall` `timber` (prkenné molo), `clothes_line` `pennants` (praporky přes ulici), `wagon` `flowers` a `handcart`, jinde zakázaný |
| `storeys`      | (M6.3) jen `town_house`, tam povinný: počet podlaží 1–3 (int)                                                                                                                                                                                                                                                                                                                                                                                    |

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

### Totemy síně slávy

**Totem (`fame_totem`, [ADR 0065](adr/0065-hall-of-fame.md)):** vyřezávaný sloup síně slávy, bod bez rozměrů (kreslí se 3,7 m vysoký), `rotation_deg` = kam se dívá
jeho čelo. V každé osadě (`areas` druhu `town`) stojí právě jeden. Generátor je staví **úplně nakonec** (`FAME_TOTEMS` v `tools/map-gen/src/totems.ts`), takže se nepohne žádná jiná
rekvizita, buňka ani náhoda; zavře jen 2 × 2 buňky pod sloupem v obou plátnech starého kraje a skončí chybou, když kolem není 1,8 m volné a dosažitelné země.

| Osada          | Místo       | Osada       | Místo       |
| -------------- | ----------- | ----------- | ----------- |
| Lipovec        | (74, 143)   | Olšiny      | (73, 807)   |
| Rákosná        | (397, 401)  | Kotvín      | (513, 1296) |
| Sedlo          | (798, 418)  | Solničky    | (173, 1239) |
| Tábor u Hlásky | (833, 745)  | Podmajáčí   | (790, 1364) |
| Smolná huť     | (474, 122)  | Rákosná jih | (474, 594)  |
| Brodec (P1)    | (457, 1665) |             |             |

Nová osada = nový řádek; odstupy od lidí, kamenů, bodů oživení, úkolů, cest, ukazatelů a lamp hlídá `totems.test.ts`, ten také ověří, že starý kraj je bez těch čtyř
buněk na totem bajtově stejný jako ve vydání 20261224.0700 (od R2.2 navíc s tábory Popelářů a od R2.4 s otevřeným vrcholem Hlásky; vozy skladu z R2.3 a starou lampu z R3 si test otevře s nimi).

- **Bod**: pozice = střed modelu. Takto se zapisují stromy, kameny, keře, studna, rozpadlá věž a „čárové“ modely
  `wall`, `fence`, `gate` (`width_m` = délka, `depth_m` = tloušťka, svislé úseky `rotation_deg: 90`).
- **Obdélník** (bez rotace): střed obdélníku = pozice, jeho rozměry dávají `width_m` a `depth_m`
  (vlastnosti je mohou přebít). Takto jsou zapsané domy, stánky a most. Otočený objekt v Tiled
  import odmítne – použijte vlastnost `rotation_deg`.

Rozměry kolizí, které generátor maluje (klient k nim velikost modelů přizpůsobuje):

| Model                                                  | Kolize                                                                                 |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `tree_*`                                               | kmen 2 × 2 buňky (1 × 1 m) kolem pozice stromu (pozice na 0,5 m)                       |
| `rock_large`                                           | kruh o poloměru 1,5 m × `scale`                                                        |
| `rock_small`                                           | kruh o poloměru 0,5 m × `scale`                                                        |
| `well`                                                 | kruh o poloměru 1,25 m (`width_m` = `depth_m` = 2,5)                                   |
| `ruin_tower` (M4.3)                                    | kruh o poloměru 2,6 m (`RUIN_TOWER_BLOCK_RADIUS_M`)                                    |
| `house`, `stall`, `bridge` (průchozí)                  | celý obdélník                                                                          |
| `wall`, `fence`, `gate` (průchozí)                     | pás buněk pod modelem (zeď 1 m, plot 0,5 m)                                            |
| `bush`, `signpost`, `lamp_post`                        | žádná (jen vizuál, tenký sloup); jen stará lampa na Hlásce 2 × 2 buňky                 |
| zboží a věci Kotvína (M6.3)                            | co kreslí klient od kolen po hlavu, tabulka `SOLID_FOOTPRINTS` (viz „Co vypadá pevně“) |
| `waystone` (M6.2)                                      | kruh o poloměru 0,6 m; okolí 4 m průchozí (dlažba do 7,5 m)                            |
| `fame_totem`                                           | 2 × 2 buňky (1 × 1 m), kamenná pata pod kolena přesahuje                               |
| `tree_giant`                                           | kruh o poloměru 4 m                                                                    |
| `tree_dead`, `tree_twisted`, `tree_birch`              | kmen 2 × 2 buňky jako ostatní stromy                                                   |
| `ruin_arch` (měřítko s)                                | dva pilíře, kruh 0,6 m · s ve vzdálenosti ±2,4 m · s od středu                         |
| `ruin_wall`, `fortress_wall`, `fortress_tower`, `tent` | celý obdélník půdorysu (zapsaný jako obdélník)                                         |
| `ruin_column`, `standing_stone`                        | kruh o poloměru 0,6 m · `scale`                                                        |
| `statue_stag`                                          | kruh o poloměru 1,2 m                                                                  |
| `campfire`                                             | kruh o poloměru 0,6 m                                                                  |
| `palisade`, `fence`                                    | pás pod úsečkou (palisáda 0,6 m, plot 0,3 m)                                           |
| `dock`, `waterfall`, `reeds`                           | žádná (pod molem je průchozí `boardwalk`, pod vodopádem voda)                          |

**Rozptyl nových regionů (M6.2, ADR 0039):** stromy, keře, kameny a rákosí v nových regionech
nejsou v souboru mapy. Kreslí je klient sdílenou deterministickou funkcí `scatterCell`
(`packages/shared/src/scatter.ts`, buňka 32 m, seed `SCATTER_SEED`) podle biomu (8 m) a povrchu
(1 m) v místě kandidáta; generátor stejnou funkcí zablokuje kmeny (2 × 2 buňky) a kameny (kruh
`radiusM · scale`, nejvýš 1,68 m) a nic jiného. Povrchy bez předvolby (cesty, dlažba, písek, voda,
brody, mola, sníh, pukliny) nedostanou nic, proto mají cesty 1,5 m širokou písčitou krajnici
a cestovní kameny dlážděný kruh 7,5 m. Úžlabina (`valley`) nikdy nic nerozptyluje.

**Hustota lesů (M4.17):** v lese musí být vidět na moby a jít bojovat. Jádra hájů mají obsazenou nejvýš čtvrtinu míst
(`GROVE_FILL` 0,24, kmen od kmene asi 8 m), v oblastech mobů starého kraje zůstane každý strom a kámen jen
s pravděpodobností 0,45 (`SCATTER_THIN`, kopie `WORLD_MOB_AREAS`, a `SCATTER_THIN_CIRCLES`, kopie kruhových spawnů zóny; obojí hlídá test,
nový kruhový spawn tedy patří i tam a mapa se přegeneruje): do 10 m od kohokoli je nejvýš osm kmenů. **Šerý hvozd a Černé olšiny** mají mimo
oblasti mobů (12 m od nich) skupiny stromů s kmeny 5–6 m od sebe a mezi nimi mýtiny (`standDensity`). Hustý po celé ploše je jen západní
okraj olšin (`SCATTER_DENSE`, kmen od kmene asi 5,5 m, dvě mýtiny pro snovačky), i tím se projde. Mýtiny
`SCATTER_CLEARINGS` platí pro celou zónu. **Neprůchozí houštiny už nejsou**: co zavírá zemi, je skála, voda nebo věc.

### Tábory Popelářů a spící oblouk (R2.2)

`tools/map-gen/src/ash-camps.ts` (`ASH_CAMPS`, `SLEEPING_ARCH`), specifikace [R2 §14.2](milestones/R2.md).

| Tábor              | Ohniště     | Dvojice (kruh 1 m)                                       | Co tam stojí                            |
| ------------------ | ----------- | -------------------------------------------------------- | --------------------------------------- |
| Ležení pod Hláskou | (672, 656)  | (678, 662), (678, 650), (666, 662), (666, 650) s mistrem | 3 stany, 2 závětří, dříví, bedny, pytle |
| Jižní ohniště      | (660, 983)  | (662, 990), (665, 978), (653, 981,5)                     | 2 stany, dříví, bedny                   |
| Východní ohniště   | (948, 1004) | (948, 1011), (954, 1000,5), (942, 1000,5)                | 2 stany, dříví, pytle                   |

- **Buňky a povrch** (udusaný popel do 11 m od ohně) se malují v `world.ts` před rozptylem, **rekvizity se zapisují úplně na konec**, až za totemy: žádná starší
  tak nezmění své pořadí, a tedy ani vzhled. Stromy táborům ustoupí přes `SCATTER_CLEARINGS`, kruhy dvojic jsou v `SCATTER_THIN_CIRCLES`.
- **Oblouk** (`ruin_arch`, (707, 600), čelem na západ) stojí na dvou pilířích po 2 × 1 m (16 buněk), mezi nimi a 5 m kolem je volno.
- Dvojice jsou zároveň spawny zóny. `ash-camps.test.ts` hlídá shodu, volno 3,5 m kolem každé dvojice, že se dvojice jednoho tábora nikdy nedostanou na dosah
  volání a že v táboře neroste strom. Co se kde změnilo ve starém kraji, drží `join.test.ts`.

### Vrchol Černé Hlásky (R2.4)

`tools/map-gen/src/watch-top.ts` (`WATCH_TOP`), specifikace [R2 §27.2](milestones/R2.md). Plošina 40 m nad patou, kam **pěšky nikdo nevyjde**: vede na ni jen portál
`hlaska_up` a dolů `hlaska_down` (`zone.portals`, [travel.md](modules/travel.md)).

| Co          | Kde a jak                                                                                                                                                                                                |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| výšky       | `levelWatchTop` v `heights.ts`: do 21 m od (746, 600) jedna výška, do 25 m přechod do starých skal                                                                                                       |
| podlaha     | do 18 m volná (`isWatchFloor`), dál až k hraně rozhoduje pravidlo svahu; dohromady asi 1 000 m², nejdál 20,8 m. Popel, kolem ohniště a od oblouku k věži dlažba                                          |
| ohniště     | rekvizita `campfire` (746, 603), zavřené buňky do 0,8 m; vzhled mu dává klient (mísa má poloměr 1,1 m, proto zavřené místo menší být nemůže: postava by stála v ní), úkol v něm má předmět `hlaska_bowl` |
| oblouk zpět | `ruin_arch` (746, 618,5) na jižní hraně, kudy je vidět Kotel, Velký oblouk a moře                                                                                                                        |
| věž a zdi   | `fortress_tower` se posunula na (746, 586), dvě zdi k okraji; v seznamu rekvizit zůstaly na svých místech                                                                                                |
| lampa (R3)  | `lamp_post` (733,5, 600,5), dva metry od lavičky: u ní začínají oba souboje zkoušky. Jediná lampa v zóně, která je zavřená (2 × 2 buňky), protože se u ní stojí                                          |
| ostatní     | čtyři sloupy, dříví u věže, lavička nad jezerem, pět kamenů: vše na okraji, aby měly plochy strážce volnou zem                                                                                           |

- Povrch a buňky se malují v `world.ts` před rozptylem, nové rekvizity se zapisují úplně na konec (za sklad tábora).
- **Odkud se zaplavuje:** generátor zavírá, co nikdo nedosáhne (`blockPockets`). Začíná proto ze spawnu i z konců portálů (`FLOOD_STARTS` ve `flood-starts.ts`), shodu
  s obsahem hlídá `flood-starts.test.ts`. Kdo se ptá „dojde se tam pěšky?“, začíná dál jen ze spawnu.
- Stádo pod útesem (tři krunýři, čtyři tuři) se posunulo z (782, 614) na (794, 629). Tvor se od domova toulá 6 m, a i tak zůstane 19 m od hrany, tedy dál, než mág shora dosáhne (18,5 m). Tam, kde žilo, vyrostl jeden strom.
- `watch-top.test.ts` vrchol zase zavře, ten strom pokácí a dostane otisky R2.3: nic jiného se ve starém kraji nezměnilo. R3 přidalo jen lampu: s jejími čtyřmi buňkami otevřenými
  vyjde otisk R2.4.

### Sklad v táboře U Hlásky (R2.3)

`tools/map-gen/src/camp-store.ts` (`CAMP_STORE`): vůz, ruční vozík, bedny a pytle za západní bránou, severně od průchodu. Je to „sklad“ kroku `store` řetězu
[Cizí oheň](milestones/R2.md) a stojí tam pořád. Staví se jako totemy úplně nakonec, zavře jen 39 buněk pod sebou (`SOLID_FOOTPRINTS`) a skončí chybou na zavřené
zemi; odstup od lidí, zastávek chodců, cest a brány hlídá `camp-store.test.ts`. **Ohně řetězu v mapě nejsou:** kreslí je klient z obsahu, jen když krok běží, a jejich místa
(volná země bez prasklin, dosažitelná pěšky) hlídají `content:check` a `chain.test.ts` v `tools/sim-runner`.

## Co hlídá `content:check`

- schéma souboru (Zod, `tools/content-build/src/maps/tiled-schema.ts`), chybějící nebo zdvojené
  vrstvy, velikost vrstev, `cell_size_m`, externí tilesety, neznámé gid / typy povrchu, prázdné
  buňky povrchu, neblokovanou vodu, zablokovaný brod, neznámé modely props, `label_key`
  ukazatelů (povinný, jen u `signpost`, existuje v každém katalogu), chybné oblasti a spawny;
- vazbu zóna → mapa: mapa existuje a má stejné rozměry jako `size` zóny;
- spawn point zóny je průchozí a do 0,5 m od objektu `player_spawn`;
- pozice NPC a středy spawnů mobů jsou průchozí;
- (M6, `tools/content-build/src/maps/npc-places.ts`) kolem každého člověka je volno (12 z 16 bodů na
  kružnici 1,5 m), je dosažitelný ze spawnu, stojí aspoň 4,5 m od cestovního kamene, 3 m od spawnu
  a bodů oživení a 4 m od jiného člověka; obchodník stojí v oblasti `town` nebo do 10 m od kamene, kdo
  neprodává, smí i jinam, když je aspoň 30 m od dosahu agresivních mobů; každá oblast `town` a každý
  kámen má člověka do 40 m;
- z spawn pointu se (4-okolí) dá dojít do každé oblasti `mob_area` (zachytí třeba chybějící most);
- rozměr zóny ≤ 2048 m (rozsah kvantovaných pozic v protokolu) a
  `balance.movement.max_waypoints` ≤ 64 (limit zprávy `path`);
- (M4.5) každá pojmenovaná oblast zóny (`areas`) obsahuje aspoň jednu průchozí buňku a první
  oblast druhu `town` obsahuje spawn point zóny;
- (M6.2, `checkWorldRules` v `tools/content-build/src/maps/world-checks.ts`) pravidlo sklonu
  výškového pole; ke každému cestovnímu kameni stojí prop `waystone` do 1 m, okolí 4 m je průchozí
  a kámen je dosažitelný ze spawnu (a zóna s kameny má `balance.world`); body oživení jsou průchozí,
  dosažitelné a leží ve své `town` oblasti; oblasti mobů nových regionů (`<region>_<k>`
  a `highland_boss`, `barrow_boss`, `ash_boss`, `ash_watch`) leží ve svém regionu, aspoň 20 m od
  osy cesty (žádná hlína, dlažba, most ani povalový chodník blíž než 17,75 m), 40 m od osad a 25 m
  od kamenů; oblast `landmark`/`town` je v seznamu před každou `wild` oblastí, kterou překrývá;
  oblasti s `discover` nebo `vista` mají dosažitelnou průchozí buňku;
- (M4.13, tamtéž) kruhové spawny (`center` + `radius`) v zóně s mapou: střed je dosažitelný ze
  spawnu a aspoň 60 % kruhu tvoří dosažitelné průchozí buňky (část mimo mapu se počítá jako
  neprůchozí). Okraj kruhu mírumilovných mobů je aspoň 4 m od osady a 10 m od cestovního kamene
  a bodu oživení, u agresivních aspoň 25 m od obojího a 80 m od městečka se spawnem zóny. Součet
  `count` všech spawnů zóny (a jeden za každé doupě) je nejvýš 1 720 (T2; M6.4 1 490, M4.18 1 200, M6.3 760); kolik by se jich vešlo po zrychlení ticku, říká [ADR 0101](adr/0101-the-same-object-means-no-change.md). Okraj kruhu agresivních mobů je aspoň 18 m
  od každé cesty (pravidlo 9). Stejná pravidla platí pro doupě vzácného moba (`rare.lair`, `docs/modules/spawn.md`);
- (M6.2) mimo zónu smí stát jen `waterfall`; výškové pole má rozměr mapy (vzorky na rozích buněk).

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
  pastviny (1–3 od M4.13). Klient dostane oblasti při buildu (Vite define `__WORLD_GUIDE__`), server je nepoužívá.
- Hlídá je schéma (jedinečné `id`, obdélník uvnitř zóny, `level_range` jen mimo town) a
  `content:check` proti mapě (průchozí buňka v každé oblasti, spawn v první town oblasti).

## Rozvržení M6.2

Specifikace: [M6.2 §3](milestones/M6.2.md), bible [§3–§7](world/greenhollow-world.md), konstanty
v `tools/map-gen/src/world-layout.ts`. Souřadnice v metrech.

**Úžlabina (x 0–256, z 0–256)** se kreslí původním postupem bajtově stejně (test proti
`tools/map-gen/src/fixtures/valley-window.json`) až na pět výjimek: otevřený východní a jižní okraj
(do ADR 0094 jen v průsmycích; potok tu dál teče jako voda), hliněné prodloužení cest
k průsmykům (křižovatka (150, 136) → (256, 136), mýtina (190, 60) → (256, 64), od brány po západním
břehu potoka → (108, 256)), které jen ubírají stromy a kameny (19 kusů), a cestovní kámen na tržišti
(70, 128) s novými tabulemi u S4 a v průsmycích. Od M6.4 je čtvrtá zavřené zábradlí mostu
(116–129, 133–139), od 20261224.1400 pátou totem síně slávy (74, 143). Jinak se žádná buňka úžlabiny nezablokovala kromě kruhu kamene.

| Prvek              | Kde                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Regiony (biomy)    | paseky 272–560 × 0–272, návrší 0–300 × 272–450, jezero 300–700 × 272–620, blata 0–340 × 450–760, hvozd 576–1024 × 0–300, olšiny 0–340 × 760–1024, skály 700–1024 × 300–640, mohyly 340–640 × 620–1024, pustina 640–1024 × 640–1024 (kde se obdélníky kryjí, vyhrává pořadí paseky, návrší, blata, hvozd, olšiny, skály, mohyly, pustina, jezero)                                                                                                                         |
| Vrchy a průsmyky   | [vrchy uvnitř starého kraje](#vrchy-uvnitř-starého-kraje) místo tří hřbetů M6.2; průsmyky Lesní průsek (z 56–72) a Lipová brána (z 112–152) na x 256–280, Potoční soutěska (x 96–152) na z 256–280, Smolná brána (z 120–160) na x 552–584                                                                                                                                                                                                                                |
| Masivy             | 880–1008 × 330–450 (uvnitř kotlina kolosa kolem (944, 398) s přístupem od západu a stezkou na Orlí římsu (1000, 350)) a 900–1008 × 490–580, sníh nad 90 m                                                                                                                                                                                                                                                                                                                |
| Řeky               | Lipovka (úžlabina → soutěska → jezero (416, 463)), Bystřina (tůň Bílé stužky (982,5; 470) u paty útesu → odtok s brodem (965, 470) → soutěskou mezi masivy → jezero (626, 460)), Mlžná (výtok (450, 520) → blata → západní okraj (0, 790)); oba břehy leží v úrovni hladiny + 0,15 m a ta po proudu nikdy nestoupá; Mlžná odtéká zářezem v lemu                                                                                                                          |
| Jezero             | elipsa 220 × 160 m se středem (520, 460), hladina −0,9 m, břeh všude přesně −0,75 m, písčitá pláž, průchozí ostrůvek se sochou jelena (540, 456, poloměr 9,5) a Kamenná lávka (brod) k němu od SV břehu se dvěma kameny na každém konci                                                                                                                                                                                                                                  |
| Cesty              | Stará kupecká, Lesní průsek, Lipovská stezka, Blatní hať (povalový chodník přes blata), Olšová stezka (brod přes Mlžnou), Pobřežní, Mohylová a Kotelní (`ROADS`); hlína 4,5 m, do 40 m od osad dlažba, sklon ≤ 0,08 (test ≤ 0,10, u vody ≤ 0,12), každé křížení řeky je most (prop `bridge`)                                                                                                                                                                             |
| Osady              | Rákosná 370–410 × 380–420 (domy, mola), Sedlo 776–808 × 400–432 (věž, hradby), Tábor u Hlásky 814–846 × 724–756 (palisáda, stany), Smolná huť 456–484 × 106–134, Rákosná jih 456–484 × 578–606, Tábor v olšinách 60–84 × 800–824 (`ALDER_CAMP`: stany, vůz, oheň)                                                                                                                                                                                                        |
| Cestovní kameny    | lipovec (70, 128), paseky (470, 140), navrsi (200, 312), rakosna (400, 416), blata (150, 600), hvozd (700, 170), sedlo (800, 440), mohyly (480, 760), hlaska (830, 762), olsiny (76, 812)                                                                                                                                                                                                                                                                                |
| Orientační body    | Kamenný stůl (330, 150) v kruhu stromů a keřů, vyhlídka (270, 300) na pahorku, Utopená kaple (110, 560) v tůni, Obří jedle (760, 80), Poustevníkova sluj (640, 240), Liščí doupě (40, 900), Bílá stužka (vodopád z východního lemu), Kamenný kruh (480, 720), Velký oblouk (560, 860, měřítko 4), Zapomenutá mohyla (560, 980), Černá Hláska (746, 600) na 40m stolové hoře, Pobořená brána (850, 600), Popelný kotel (900, 900) s průchozím žhavým dnem a průrvou od SZ |
| Vodopády na pozadí | Lipový vodopád (120, −20) nad úžlabinou a horní stupeň Bílé stužky (1042, 468)                                                                                                                                                                                                                                                                                                                                                                                           |
| Oblasti mobů       | 38 obdélníků `WORLD_MOB_AREAS` (3–5 na region + bossové oblasti), spawny v `content/zones/greenhollow.yaml`                                                                                                                                                                                                                                                                                                                                                              |

Výšky (`heights.ts`): úrovně regionů (paseky 2–9 m, návrší 3–12, jezero 0–3, blata kolem 0, hvozd
6–20, olšiny 0–6, skály 11–31, mohyly 4–11 s mírnými mohylami, pustina 12–22) se prolínají přes
asi 220 m, ke kraji světa terén mírně stoupá (mimo mokřady), u úžlabiny klesá na 0. Jezero, řeky,
osady, cesty a kameny terén kolem sebe srovnají kuželem se sklonem nejvýš 0,12 (cesty 0,08), pak
přibudou masivy, skalní lem, stolová hora, kráter a nakonec vrchy (v průsmycích nulové). Cesty se do terénu
zařezávají (nikdy nesedí na náspu), takže z úžlabiny vycházejí přesně ve výšce 0.

Kolo ladění vzhledu 1 (22. 12.): obrys masivů je zaoblený obdélník (poloměr rohů 34 m) vzorkovaný
v bodě posunutém šumem (±10 m na 120 m) s hrbolatou patou a 12m sutí, nikdy víc než 8 m za svým
obdélníkem (od ADR 0094 navíc bez rohů a se zátokami). Sdílený rozptyl má masku hájů (`groveDensity`, `@ronnage/shared`): stromy v hájích, mezi nimi
louky. Řeky se do jezera rozšiřují (posledních 36 m až 2,4× širší), podlaha Tábora u Hlásky je popel s hliněným
kruhem u ohně.

**Vody (M4.17, `waters.ts`):** klient kreslí hladinu 0,15 m pod nejnižším břehem, takže nerovný břeh = nerovná voda.
Poslední krok výšek proto ohne hotovou krajinu zpátky k vodě, vždy jen do 26–34 m od břehu:

- jezero: 6 m široký pruh země kolem vody přesně v `LAKE.shore`, za ním svah nejvýš 0,2; dno klesá až 4 m od břehu;
- řeky: jedna úroveň na příčný řez (`HeightResult.rivers`), po proudu nejvýš 0,092 dolů, u jezera přesně jeho břeh;
- tůně (`pools.ts`): každá má jednu úroveň; nejsou u lemu, u řeky, na svahu ani uříznuté podle čáry;
- cesty, které voda ohnula příliš strmě, se znovu srovnají; mola −0,55 m, ostrůvek 0 m, dno lávky −1,2 m.

Kdo přidá vodu, musí jí dát stejný pruh rovného břehu (vzorky pole jsou po 4 m, kratší by hladinu naklonil). Hlídá to
`waters.test.ts` a na straně klienta `render/world/water-level.test.ts`.

**Audit chůze (M4.17):** `north-solid.test.ts` hlídá starý kraj stejně jako `south-solid.test.ts` pobřeží: hranici volné
země tvoří voda, strmá skála nebo věc (nejvýš 40 výjimek z asi 35 000 buněk), 20 000 pokusů jít klávesami rovně smí
nejvýš v 1 % skončit o nic viditelného, lem a stěna kotle zůstávají zavřené a proti vydání 20261223.1230
(`fixtures/north-before-m417.json`) se nic volného nezavřelo, kromě míst, kde teď něco stojí.

Úpravy: souřadnice měňte ve `world-layout.ts` a pak spusťte `pnpm map:generate`; generátor sám
ověří, že osy cest a stezek, kruhy kamenů, body oživení a oblasti mobů jsou dosažitelné, a jinak
skončí seznamem problémů. Průchozí buňky, na které se ze spawnu nedá dojít, generátor zablokuje.
Změna rozvržení mění i `content/zones/greenhollow.yaml` (oblasti, kameny, body oživení), E2E
`world` a trasy sim-runneru.

### Vrchy uvnitř starého kraje

[ADR 0094](adr/0094-hills-round-the-valley.md), `tools/map-gen/src/rim-hills.ts`. Kolem úžlabiny a mezi Jeleními pasekami a Šerým hvozdem stály do vydání 20261226.1030 tři rovné
hřebeny. Teď je tam třináct vrchů (`RIM_HILLS`) tvaru `hill-shape.ts`: východně od úžlabiny Habrový vrch, Lipový kopec (mezi oběma průsmyky), Srnčí vrch, Liščí ostroh
a Vyhlídková hůrka, jižně Vřesová hůrka, Vřesový, Potoční kopec a Pastevní vrch, před hvozdem Jelení vrch, Smolný kopec, Pryskyřičný a Tmavý vrch. Jména jsou jen pro kód.

- **Stěna jen na starém místě:** `OLD_RIDGES` je země, kterou hřebeny zavíraly. Mimo ni `raiseRimHills` každý vrch obrousí na stoupání 0,3 i s terénem pod ním, takže se nikdy nezavře,
  co bylo otevřené. Vyšší vrch tedy nejdřív potřebuje delší hřbet (výška pod 0,19 délky), jinak se ořízne.
- **Stěny drží útočné tvory:** od Skalnatého svahu k liškám (`glades_1`), od pastvin ke zmijím (`heath_1`) a z pasek k vlkům hvozdu se jde průsmykem, ne přímo. Mezera
  ve vrších u jejich lovišť se nesmí otevřít, hlídá to `rim-hills.test.ts` délkou cesty.
- **Klid** mají cesty průsmyků (rovina 9 m od osy), Lipovka a cestovní kameny (`calm`); úžlabina je rovná do posledního metru.
- **Barvy:** tráva úžlabiny vybíhá do vřesu (`valleyGrassAt`) a Šerý hvozd přes hřbety vrchů k pasekám a zpět (`woodEdgeAt`, z 20–300) v jazycích, biomy se nezměnily. Stromy hvozdu
  vycházejí jen na zem, kterou starý hřeben zavíral, na silnici Smolné brány žádné.
- **Tůň Bílé stužky leží tam, kam padá voda** (`RIBBON_POOL`, hlášení z 30. 12. 2026): její východní břeh končí metr před útesem a za `cliff` (x 998) se výšky nemění, jinak by skála před tůní ustoupila
  a voda dopadala zase vedle. Do Bystřiny z ní vede `RIBBON_OUTLET` s brodem `ribbon_ford`, protože za tůní už se projít nedá. Hlídá `ribbon-pool.test.ts`; starou úžlabinu vrací testům `ribbon-testing.ts`.
- **Lem světa** má zátoky (`rimWidth`, nejmíň 5 m skály). Beze změny zůstaly Orlí římsa, Bílá stužka, západ od výtoku Mlžné a východ od z 844 na jih. Tůně blat berou lem bez zátok, voda
  u kraje světa nevznikne. Masivy mají místo obdélníku ovál se zátokami.
- **Co se smí lišit** od vydání 20261226.1030, vyjmenovává `CHANGED_LAND`. Kdo mění starý kraj jinde, aktualizuje i otisky v `rim-hills.test.ts`.

### Místa a brody M4.18

Specifikace: [M4.18 §3, §6](milestones/M4.18.md), konstanty `WORN_PATHS`, `RIVER_FORDS` a `CRATER_CLEAR`.

- **Kamenný stůl:** od kupecké cesty (331, 132) vede vyšlapaná pěšina mezi dvěma kameny (326, 141) a (335, 141) ke stolu, u cesty je
  tabule. Kruh stromů je na sever otevřený 45° na obě strany, deska má 5 m a nohy v jedné řadě, takže se za ní nikdo nezachytí.
- **Vyhlídka nad úžlabinou:** pěšina od cesty (258, 324) k mohylce.
- **Brody** s kamennou dlažbou a dvěma kameny na každém konci: Lipovka (245, 396) a (332, 431), Mlžná (345, 597) a (231, 662). Malují jen
  vodu a břeh, výšky ani koryto nemění.
- **Kotel:** kolem tří bodů `cauldron_heart` nejsou do 3 m praskliny. Horu kolem něj popisuje „Sopka kolem Popelného kotle“.
- `place-walks.test.ts` hlídá, že na každé místo úkolu, objevu a vyhlídky dojde člověk s klávesami ze všech otevřených stran (výjimky
  jsou jmenovitě s důvodem), že řeka nemá otevřené břehy bez přechodu déle než 140 m (Bystřina v soutěsce ne) a že do 2,5 m od
  úkolových předmětů, lidí, kamenů a bodů oživení nic nepálí.
- Kruhy nových skupin mobů jsou v `SCATTER_THIN_CIRCLES`, každý jednou, i když má skupina víc druhů.

## Pobřeží M6.3

Specifikace: [M6.3 §4–§5](milestones/M6.3.md), rozhodnutí: [ADR 0052](adr/0052-zone-grows-south.md),
svět: bible, [kapitola 17](world/greenhollow-world.md). Souřadnice v metrech, z ≥ 1024. Od M6.4 je pobřeží v celé
šířce: Slaniska (x 0–326), Kotvínské luhy (326–750) a Vraní útesy (750–1024), viz [Pobřeží v celé šířce M6.4](#pobřeží-v-celé-šířce-m64).

**Kde co je** (`tools/map-gen/src/`):

| Soubor              | Obsah                                                                                                       |
| ------------------- | ----------------------------------------------------------------------------------------------------------- |
| `south-layout.ts`   | plán krajiny: cesty, řeka, pobřeží, pole, sady, aleje, kopce, skála majáku, oblasti a kruhy mobů, ukazatele |
| `south-town.ts`     | plán města: ulice, domy, hradby, brány, věže, mola, stánky, lodě, body pro postavy a úkoly                  |
| `south-shape.ts`    | přirozené okraje čar plánu: pobřeží, paty hor, vlnění řeky (sdílí je výšky i malíři)                        |
| `south-heights.ts`  | výškové pole 257 × 513 (od P1)                                                                              |
| `south-land.ts`     | malování krajiny, cest, polí a míst za hradbami                                                             |
| `south.ts`          | vstup `extendSouth`, stavby města, orientační body, pravidlo sklonu, rozptyl, kapsy a kontroly              |
| `south-dressing.ts` | drobné rekvizity města: lampy, zahrady, dvorky, přístav, šňůry s prádlem                                    |
| `south-lively.ts`   | ručně rozmístěný život města: zděné dvorky, praporky, náměstí, pracovní místa nábřeží, předmostí            |
| `south-waters.ts`   | balvany a kamenný sráz u Stříbrného pádu, rákos, kameny a lávka u řeky, skály v příboji pod majákem         |
| `south-ring.ts`     | pás u hradeb Kotvína: přístřešky, dříví, vozíky, záhony a stromy u zdi, před nimi volných 4,4 m             |
| `south-meadows.ts`  | ohrada se stohy vlevo od přístavní cesty, pruh mezi řekou a hradbou: keře, pěšina, prádelní místo           |
| `south-solid.ts`    | poslední krok: kolize zboží, zábradlí mostu, brány a pilířů, otevřené podloubí a kovárna                    |

**Starý kraj** (z < 1024) kreslí starý postup na vlastním plátně a výsledek se zkopíruje; pobřeží v něm od M6.4 nezmění ani buňku
(vrchy a cesty mezi oběma kraji patří oběma půlkám, viz níže). Hlídá to `north-frozen.test.ts` (SHA-256) a `join.test.ts`. Když se starý kraj
změní záměrně, přegenerujte mapu a otisk ve stejném commitu a napište to do něj.

| Prvek               | Kde a jak                                                                                                                                                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Kupecká soutěska    | cesta z (466, 766) od Mohyl přes (500, 1024) k Horní bráně (520, 1232), rovnoměrný spád 0,077; dno zářezu je ±7 m od osy, stěny dosáhnou ve 28 m starého hřebene                                                                                                                                                         |
| Kotvín              | hradby 436–616 × 1232–1404 (strana k moři otevřená), rovina přesně 0,4 m, 17 ulic, 85 domů a 11 pojmenovaných budov; Zahrady u Valů 569–605 × 1243–1268, zahrada svatyně 445–473 × 1270–1303                                                                                                                             |
| Přístav             | hrana nábřeží z 1404, mola x 472, 516 a 560 do z 1440: kamenná rampa 8 m, pak prkna (`boardwalk`) ve výšce −0,8 m; metr kamenné paty kolem prken je neprůchozí a stojí na ní hrana z dílů `quay_wall` (`pierWalls`): podél rampy zděná, podél prken dřevěná na pilotách (`timber`), dno je kolem zdí vybagrované na −4 m |
| Moře                | hladina −1,0 m (klient ji čte z břehu, proto je pevnina na břehu −0,85 m), pláž se sklonem 0,11, dno klesá na −6 m; v posledním řádku mapy je souvislá voda x 150–752                                                                                                                                                    |
| Stříbrnice          | pramen v zářezu hřebene (~646, 1041) → Stříbrný pád (640, 1060) z jižní stěny lemu → most u Zářečí (638, 1308) → záliv (646, 1436); pod mostem dno klesá pod hladinu moře, vedle mostovky je koryto až k oběma jeho stěnám                                                                                               |
| Zářečí, statek      | osm domů 654–694 × 1285–1340 se zahradami a sadem; statek (410, 1270) u solné cesty; větrný mlýn (412, 1192) na kopci                                                                                                                                                                                                    |
| Maják Vraní oko     | (712, 1432) na skále 5,2 m vysoké, cesta k němu ≤ 0,085, směrem k moři útes                                                                                                                                                                                                                                              |
| Solná cesta         | od Solné brány (436, 1308) přes (352, 1292) do Solniček (172, 1246), M6.4                                                                                                                                                                                                                                                |
| Okraje zóny         | lem na západě a na východě pokračuje v zátokách a ostrozích až k moři (`SouthShape.rim`), jižní okraj je po celé šířce moře (M6.4)                                                                                                                                                                                       |
| Oblasti a kruhy     | `harbor_vale_1`–`_4` a pět kruhů `SOUTH_SPAWN_CIRCLES` jsou připravené (průchozí aspoň ze 75 %), žije v nich 54 zvířat (bible 17.8)                                                                                                                                                                                      |
| Kámen a bod oživení | `kotvin` (508, 1299) a (514, 1303,5)                                                                                                                                                                                                                                                                                     |

**Pole** (`FIELDS`) mají
pruhy plodin podle `cropAt` (`@ronnage/shared`, stejně je kreslí klient), stohy a vozy na strništi, remízky
(`hedgerows`) a ploty s mezerou (`fences`). **Dlažba** města sahá 2,6 m za obdélník ulice, tedy k soklům průčelí,
za ní je udusaná hlína a trávník jen ve dvorcích.

**Rozptyl stromů** má pro pobřeží presety `harbor_vale` (louka, les, rákos na bahně) a navíc **mýtiny**
`SCATTER_CLEARINGS` v `@ronnage/shared`: obdélníky s rozvlněným okrajem (± 8 m), kde nic neroste,
i když by povrch dovolil (dvorky města, pás před hradbami, výhled ze soutěsky, statek, mlýn, maják a cesta k němu, Stříbrný pád s potokem nad ním).
Generátor i klient volají stejnou `scatterCell`, takže seznam platí pro oba. Stromy na mýtinách jsou
rekvizity mapy (aleje, sady, remízky, zahrady).

**Co vypadá průchozí, je průchozí, a co blokuje, je vidět** (audit chůze klávesami,
[M6.3 §17.3](milestones/M6.3.md)):

- **Země:** hranici volné země tvoří jen voda, skála nebo věc, která na ní stojí. Kdo přidá blokovanou plochu, musí
  jí dát povrch `rock` nebo na ni něco postavit; hlídá to `south-solid.test.ts` nad celým pobřežím.
- **Co vypadá pevně:** dekorace se rozmisťují jako „jen vizuál“ a až `blockSolids` úplně nakonec zablokuje jejich
  půdorys (`SOLID_FOOTPRINTS`, `SOLID_RADII`: sudy, bedny, pytle, vozy, lavice, stohy, jeřáb, bolardy…). Volno zůstává 1,6 m
  kolem lidí a úkolových míst, přede dveřmi a na prknech mol (`boardwalk` musí být průchozí); zboží, které by zavřelo
  dvorek, se zase otevře. Nový `style` s výškou nad kolena přidejte do tabulky. Test
  `apps/client/src/render/town/solid-collision.test.ts` porovná mřížku se skutečnou geometrií klienta.
- **Naopak otevřené** je přístřeší kovárny, podloubí radnice a trávník vedle apsidy svatyně (`openPorches`).
- **Lesy** mají v jádru nejvýš čtvrtinu míst obsazenou, od M4.17 všude (viz Hustota lesů). Sady rostou na mýtinách, mají jen vlastní řady.

**Úpravy:** dům přidejte do `TOWN_HOUSES` s novým id. Náhodné volby se počítají z id domu nebo z polohy,
takže se ostatní domy nezmění. Generátor sám odmítne kapsu nad 1 m² uvnitř hradeb, nedostupný bod
postavy, úkolu, oživení nebo mola a kruh či oblast mobů s malým podílem průchozích buněk. Překryvy
budov, šířku ulic a bran, volné dveře, sklon cest a vzdálenost obchodů od kamene hlídají testy
`south-town.test.ts` a `south-routes.test.ts`.

## Pobřeží v celé šířce M6.4

Specifikace: [M6.4](milestones/M6.4.md), rozhodnutí: [ADR 0080](adr/0080-hills-instead-of-a-rim.md) a [ADR 0081](adr/0081-decks-as-drawn.md).

| Soubor                                         | Obsah                                                                                             |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `hill-shape.ts`                                | tvar jednoho kopce (hřbet a stěna), pro Hraniční vrchy i čedičové stupně                          |
| `border-hills.ts`                              | Hraniční vrchy (`BORDER_HILLS`), jedna funkce výšek pro obě půlky, hranice krajů pobřeží          |
| `join-land.ts`                                 | kde končí staré kraje a začíná pobřeží (`coastRegionAt`), přírodní povrch pobřeží pro obě půlky   |
| `pass-roads.ts`                                | tři cesty mezi vrchy, rozdělené na z 1024: severní půlka patří do `ROADS`, jižní do `SOUTH_ROADS` |
| `decks.ts`                                     | průchozí je nakreslená mostovka uvnitř zábradlí (`settleDecks`)                                   |
| `west-layout.ts`, `west.ts`, `scatter-west.ts` | Slaniska: plán, malování a rozptyl (poslední v `@ronnage/shared`), koryta `west-tides.ts`         |
| `east-layout.ts`, `east.ts`, `scatter-east.ts` | Vraní útesy, stejně rozdělené                                                                     |
| `place-building.ts`, `place-prop.ts`           | dům na plátně a mezi rekvizitami, společné pro Kotvín, Solničky a Podmajáčí                       |

- **Vrchy** (`hill-shape.ts`): každý má mírný hřbet, na který se dá vyjít, a většina jednu rozbitou skalní stěnu, pokaždé jinam obrácenou. Zavírá se jen stěna
  (pravidlo sklonu 0,4). Z čáry z 1024 je otevřených asi 800 m. Pásmo `HILLS_Z` 886–1164, cesty a Stříbrnice mají kolem sebe klid (`passFactor`, `riverFactor`),
  Popelný kotel také (`craterFactor`). Výšky držte pod 16 m na 80 m hřbetu, jinak se hřbet zavře. Průsmyky: Slaná brána (133, 1024), Kupecká soutěska (500, 1024), Popelný průsmyk (831, 1024).
- **Hranice krajů** (`join-land.ts`): jazyky a ostrůvky v pásmu `JOIN_BAND_Z` 932–1160 podle `JOIN_LINE`, kolem skupin tvorů uhýbá (`HOMES`; novou skupinu u hranice tam zapište). `join.test.ts` hlídá rozpětí aspoň
  120 m, žádný vodorovný úsek přes 40 m a žádných 200 m šířky v pásu 30 m. Kapsa, která přesahuje přes z 1024, se zavírá až nad celou zónou (`south.ts blockPockets`).
- **Slaniska** (`west-tides.ts`): blátivá koryta přílivu (`TIDEWAYS`) se brodí, ústí u (150, 1476) je moře, druhé u (285, 1444) je od P1 mokrý písek. Podle vzdálenosti od koryt se kreslí mokrý písek, solná
  krusta a slaná louka, na vrších nad 1,7 m jen písek a tráva. U vraku leží naváté dno (`westBed`). Trup vraku zavírá `WRECK_HULL`, změřený na nakreslené lodi.
- **Vraní útesy**: čtyři čedičové stupně (`BASALT_STEPS`), Libušin tábor (`CLIFF_CAMP`), spálená zem Bouřného tura (`STORM_GROUND`, 18 m bez překážek).
- **Brod přes Stříbrnici** (`STRIBRNICE_FORD`, asi (646, 1186)): mezi vodopádem a mostem Zářečí nebylo 240 m kudy přejít.
- **Starý kraj pokračuje pod pobřežím** (`regionBase`) a ustoupí mu do 116–144 m (`JOIN_M`); dál než 110 m za z 1024 úroveň starých krajů neexistuje, proto od 92 m platí poslední (`OLD_LAND_M`).
- **Kameny:** `solnicky` (180, 1236), `podmajaci` (796, 1350), `utesy` (912, 1242) a u zvěda Víta `rakosna_south` (463, 600). **Vyhlídka na Hřebeni** je na (813, 375) nad Sedlem.
- **Přesun člověka** (M6.5): nejdřív obsah zóny, na pobřeží i `SOUTH_NPC_POINTS`, pak `pnpm map:generate` a pohled na rozdíl mapy. Smí ubýt jen to, co stálo na novém místě.
  Štít obchodu jde za obchodníkem (`south-dressing.ts`, „Shop signs“). Rozestup 8 m a chůzi k obchodníkům do 60 m hlídá `town-people.test.ts`.
- Body lidí, úkolů, oblasti a kruhy zvířat jsou v `west-layout.ts` a `east-layout.ts` a musí se rovnat obsahu (`south-people.test.ts`).

## Sopka kolem Popelného kotle

`tools/map-gen/src/volcano.ts`, úplně poslední krok výšek starého kraje. Z kulaté stěny je rozlomený kužel: jeden vrchol vzadu (asi 70 m nade dnem), hřeben odtud na obě strany
klesá k nízkým ramenům u Kotelní průrvy, ven padá v žebrech a kolem paty leží svah starého popela (až 13 m, do 112 m od středu), po kterém se dá jít.

- **Nikdo se kvůli ní nepohnul.** Co je průchozí a z čeho je zem, se dál rozhoduje na zemi **před** sopkou (`HeightResult.walked`). Povrch, kolize i kraje jsou proto do posledního
  pole stejné jako ve vydání 20261226.1700 (`north-frozen.test.ts`), změnily se jen výšky. Server výšky nezná, takže tvorové, boje, cesty ani uložená místa o sopce nevědí.
- **Tvar za to musí něco dodržet** (`volcano.test.ts`): každý čtverec, na kterém se dá stát, zůstává mírný (do 0,45), silnice, průrva a dno mají staré výšky, na stěně není otevřené pole
  a do 48 m od středu není vnitřní stěna vyšší než dřív, aby kamera na dně měla svoje místo.
- **Větší už být nemůže** bez zavírání země: tvorové žijí od paty jen pár metrů (skupina u (926, 971) už od 64 m). Kdo by chtěl patu posunout, musí je nejdřív přestěhovat.
- Výklenek lávového srdce (`VOLCANO.heart`) a jeho jezírko (`VOLCANO_LOOK.heart` v `@ronnage/shared`) patří k sobě.

## Hrad Strážov (H1)

`tools/map-gen/src/castle-rock.ts` (výšky) a `castle.ts` (buňky), **poslední krok generátoru**, až po sopce. Půdorys je v `packages/shared/src/castle.ts` a čte ho i klient ([client-castle.md](modules/client-castle.md)): kde jsou podlahy, zdi,
příkop, předhradí, zahrada, vyhlídka a cesta. Milník: [H1.md](milestones/H1.md).

- Zasněžený štít nad Pobořenou bránou (až 145 m) je srovnaný na skálu 32 m nad mořem. Východní hory za hradem zůstaly.
- **Příkop** (`CASTLE_MOAT`, místo `moat`): dno 24 m, hladina 25,7 m (`CASTLE.water`), před jižní hradbou a kolem jihozápadní bašty. Půdorys říká jen, kam až smí sahat; co z toho je voda, rozhodne výška: buňka pod hladinou je `water` a zavřená,
  strmý břeh je skála, mírný (západ a dolní konec předhradí) louka až k vodě. Hladina musí zůstat pod nejnižším břehem (25,8 m u (900, 576)).
- **Zahrada** (`CASTLE_GARDEN`) leží od 29. 12. 2026 v předhradí, dřív na dně příkopu. Kdo se odhlásil v té staré, probudí se na nejbližší volné zemi, skoro vždy v předhradí, nikdy na ochozu nad ní (`saved-place.ts`).
- **Cestovní kámen** (`CASTLE_WAYSTONE`, (964, 539)) stojí na nádvoří mezi studnou a věží, na stupních (`style: stone_base`). Zavírá čtyři buňky, 5 m kolem je volno a od každé podlahy nad nádvořím je dál než 8 m, aby ho nikdo nenašel z hradeb ani ze
  schodů věže. Není ve `WAYSTONES` (ty rovnají zemi a drží od sebe stromy), jeho rekvizita je úplně poslední. Že se kromě něj nezměnila ani buňka od vydání 20261229.2300, drží `north-frozen.test.ts`. Boti k němu nechodí ([bots.md](modules/bots.md)).
- **Vyhlídka** (`CASTLE_TERRACE`) stojí na výběžku skály (`SPUR` v `castle-rock.ts`), který pod ní zavírá louku od z 488.
- **Pruh louky mezi hradem a horou** (x 992–1011, z 545–576) nikam nevedl: hora teď sestupuje až k východní hradbě (`FOOT`) a končí skálou napříč předhradím. Sklep (H2) ho nepotřebuje, má být v novém pásu na východě.
- **Všechno kromě hradu je do poslední buňky stejné.** `HeightResult.bare` a `GeneratedMap.bare` drží zemi před hradem; `castle.test.ts` hrad i jeho stromy odebere a dostane otisky vydání 20261228.1200. Starší testy se ptají `beforeCastle`.
- Mění se jen `CASTLE_LAND` (x 894–1012, z 488–604) a povrch pod cestou od brány. Kdo zavře nebo otevře buňku, dělá to řádkem v půdorysu, nikdy ručně.
- **Pravidla** (`castle.test.ts` nad skutečným obsahem): jediná brána, cesta po hradbách 200 až 240 m; nikdo, ani klidný, nežije do 18,5 m od zvýšené podlahy; nic se nedá použít ani oslovit z podlahy o víc než 2,5 m výš nebo níž; do 5 m od cimbuří není volná zem.
- **Lidé a věci úkolů** (Kunhuta v kuchyni, Lampertovo kolo, osm lžic, čtyři ohně, kniha, prapor) jsou jen v obsahu (`content/zones`, `content/quests/castle.yaml`), generátor o nich neví. Leží na místech zkoušených v [H1.md](milestones/H1.md) §4 a kousek od
  nich; kdo je posune, spustí `castle.test.ts` v map-gen (dosah a výšky) i v content-build (slova patří místu). Poslední schod na věž je průchod široký jen metr: projde hráč, ne chodec s trasou (1,2 m).
- Kvůli tomu se přestěhovala čtyři stáda a `highland_2` končí o 4 m dřív. Do hustoty se hrad počítá jako osada (`density.test.ts`).

## Odlivové mělčiny P1

Specifikace: [T1](milestones/T1.md), rozhodnutí: [ADR 0095](adr/0095-the-sea-has-a-clock.md), co dělá voda: [tide.md](modules/tide.md). Dno moře jižně od Slanisek mezi z 1415 a 2030:
14 ha mělčin, 4,5 ha dun a osada Brodec, 1,3 ha stružek a 1 ha hřbetů. **Žádná buňka se s vodou nemění**, příliv jen zdržuje a nese.

| Soubor           | Obsah                                                                                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tide-shape.ts`  | tvar: obrys, zálivy, duny (`TIDE_BANKS`), hřbety, stružky, řetěz a Nádech; `tideShape(seed).at(x, z)` řekne výšku a druh povrchu                                  |
| `tide-layout.ts` | co kde stojí: domy, molo, lodě, trupy, kameny, lidé, konce převozu, místa nálezů a police                                                                         |
| `tide-plan.ts`   | kdo tu žije a co tu leží (T2): kruhy spawnů, body úkolů, druhé místo Kašpara; generátor jen ověří, že je tam volno, a `south-people.test.ts` je porovná s obsahem |
| `vigil-camps.ts` | tři tábory Bdělých na Dlouhé kose (T2), stejný vzor jako tábory Popelářů: dvojice, stany, dřevo, které nikdo nezapálil                                            |
| `tide.ts`        | malíř (`paintTide`, `dressTide`, `openPier`) a výšky (`tideBed`); `TIDE_STANDS` = co je pevné a nemá rekvizitu, protože to kreslí klient z čísel zóny             |

| Povrch  | Druh            | Výška (m)      | Příliv (−0,3)      |
| ------- | --------------- | -------------- | ------------------ |
| duna    | `sand`, `grass` | −0,1 až 2,6    | sucho, ostrov      |
| hřbet   | `sand`          | −0,42          | 12 cm, běží se dál |
| mělčina | `tideflat`      | −0,63 až −0,77 | 40 cm, zdržuje     |
| stružka | `gully`         | −0,93          | 63 cm, nese        |
| Nádech  | `water`         | až −7          | zavřený vždy       |

- **Kreslí se jen tam, kde bylo otevřené moře.** Ze staré mapy se změnilo 1,5 ha moře mezi z 1415 a 1536 a dvanáct buněk pláže pod prvním článkem; `coast-frozen.test.ts` to hlídá otiskem
  z 1024–1536 a `beforeTide` (`solid-testing.ts`) umí moře vrátit, takže `rim-hills.test.ts` dál srovnává celou starou zónu s vydáním 20261226.1030.
- **Čáry stružek a řetězu** stojí v obsahu (`zone.tide`) i v `tide-shape.ts`, `tide.test.ts` je drží stejné. Křivku počítá `smoothLine` a články `chainLinksOf` z `@ronnage/shared`, tedy totéž, co kreslí
  klient. Pevné jsou jen články `stands`: každý druhý článek stojí a z nich každý třetí spadl, jinak by byl řetěz plot (při 565 přechodech klávesami se nesmí vzdát víc než 2 %).
- **Hřbet má přednost před stružkou.** Tři hřbety kříží stružky (u (230, 1760), (356, 1884) a (492, 1738)): běží se po nich i za přílivu a prkno přes ně voda přenese.
- **Výšky jsou po 4 m**, proto má zkompilovaná vrstva `map.tide` jiný okraj než namalovaný povrch (asi desetina `tideflat` je suchá). Kdo mění výšky, spustí `tide.test.ts`.
- **Břeh se na ostro neláme:** duna u kraje mělčin vyběhne jako pláž (`ease(0, 6 + 7 · výška)`), dno Nádechu klesá o 0,27 m na metr (nad dnem strmějším než 0,45 klient vodu nenakreslí). Obrys má tři oktávy šumu a zálivy (`DEEPS`), žádná rovná hrana.
- **Molo Brodce** je jako mola Kotvína: 6 m prken, metr zavřené paty s dřevěnou hranou. Se 4 m klávesami od návsi většina cest minula. Hrany začínají až u vody (x 492), jinak by
  vedle mola vznikl kout pláže, ve kterém se uvázne. Prostředek (z 1656) a konec (x 508) leží na vzorcích výšek.
- **Rekvizity mělčin jsou v mapě poslední** (za vrcholem Hlásky, totem Brodce úplně poslední), takže se žádné starší nezměnilo pořadí. Loď je pevná, jen když leží na písku (`BOAT_SIZES`).
- **Biom `tide_flats`** mají všechny bloky od z 1536 a severněji bloky, kde mělčina převažuje, tedy až k pláži pod Bludicí. Oblast `tide_flats` začíná na z 1536. Nic se tu nerozptyluje.
- **Přesun člověka, kamene nebo konce převozu:** obsah zóny, `tide-layout.ts`, `pnpm map:generate`. **Přesun tvorů a věcí úkolů:** obsah a `tide-plan.ts`, mapa se nezmění; test řekne, co nesedí.
- **Tvorové (T2):** 219 v 49 skupinách a 6 dvojicích, v celé zóně 1 716 (`MAX_ZONE_MOBS` 1 720). Nejvýš 15 % mělčin nemá nikoho do 32 m (`shoal-creatures.test.ts`), proto má mírumilovná skupina 4 a
  poloměr až 12 m. Kdo útočí, má střed skupiny aspoň 27 m od řetězu i stružek, takže podél řetězu projde i postava 4. úrovně bez rány. Mezi Bludicí a první dunou (z pod 1536, ještě Slaniska
  pro úrovně 14–16) žijí krabi ze Slanisek, ne z mělčin.
- **Tábory Bdělých** leží 52 m od sebe a dvojice v táboře 13 m: při prvním návrhu (20 m) stál ten, kdo šel k jedné dvojici zvenku, už v dalším táboře a prohrál dvě rvačky ze tří.
- Generátor běží asi 14 s (i s mělčinami rychleji než před nimi). Vzdálenost k obrysu se ptá pro milion buněk: čáry mají kolem úseků krabice (`trackOf`), a v horkých smyčkách se nesmí vytvářet funkce
  (`tsx` každou pojmenuje a to stálo pět vteřin).

## Pevné body, na které spoléhají testy

E2E testy (`pnpm e2e -- m2`, `play`) a obsah zóny počítají s těmito místy – při úpravě mapy je
zachovejte:

- spawn (60, 140) na tržišti, body (64, 140), (104, 136), místa všech lidí ze `zone.npcs` (M6, třeba
  bylinkářka (54.5, 118)) a střed spawnu kňourů (190, 62) jsou průchozí;
- (M4.2) střed Medové louky (83, 76) a body brodu (106, 95), (114, 95), (120, 95) jsou průchozí
  a úsečka (106, 95) → (120, 95) vede jen průchozími buňkami (přes brod);
- (M4.2) most a brod jsou jediné přechody potoka uvnitř úžlabiny (bez obou je východní břeh
  z úžlabiny nedosažitelný; od M6.2 se na něj dá dojít oklikou přes průsmyky a návrší);
- (M4.2, scénář `play`) ze spawnu (60, 140) do (20, 140) za západní hradbou vede nejkratší cesta
  dlouhá 160–200 m (asi 174 m, částečná cesta), z (28, 140) do (10, 140) přes 200 m (asi 209 m,
  `detour`);
- střed domu H1 (36, 111) je neprůchozí a do 2 m od něj není průchozí buňka; bod (36,1; 115,8) je
  neprůchozí a nejbližší průchozí střed buňky je (36,25; 116,25);
- úsečky (60, 140) → (104, 136) a (36,25; 116,25) → (104, 136) vedou jen průchozími buňkami;
- (M4.5, scénář `nav`) ze středu Medové louky (83, 76) do (40,6; 33,6) 60 m na severozápad vede
  cesta asi 60 m („klik do minimapy“).

(M4.13) Na místech z tohoto seznamu a na cestách teď můžou stát mírumilovní mobové. Neblokují pohyb
a sami neútočí, scénáře E2E ale mají cíl vybírat podle šablony, ne jako nejbližšího moba.

Generátor tyto body kontroluje sám a testy `tools/map-gen` je ověřují pro výchozí seed (od M6.2
jen pro něj, `src/index.test.ts`, délky cest `src/routes.test.ts`).

## Kruhové spawny M4.13

Specifikace: [M4.13 §3](milestones/M4.13.md). Mapa se nemění (`pnpm map:generate` nechá
`content/maps/` beze změny): nové moby přidává jen YAML zóny jako kruhy.

```yaml
spawns:
  - { mob: mob.linden_roe, count: 3, center: { x: 13, z: 119 }, radius: 6 }
```

- **Kdy kruh a kdy `mob_area`:** kruh je na doplnění krajiny pár mírumilovnými moby bez zásahu do
  mapy. Loviště s agresivními moby, vzácným mobem nebo bosem patří do obdélníku `mob_area`
  v Tiled, který má přísnější odstupy od cest.
- **Úžlabina:** 29 kruhů, 78 mobů úrovní 1–4 kolem městečka, podél cesty brána → rozcestí → Lipová
  brána, u potoka, na Západních pastvinách a na jihu úžlabiny. Medová louka zůstává beze změny.
- **Regiony:** 60 kruhů, 162 mobů v dosud prázdných 64m polích mimo cesty. Agresivních je jen 14
  (2 na kruh).

| Místo                                    | Mobů před M4.13 | Mobů od M4.13 |
| ---------------------------------------- | --------------- | ------------- |
| Do 30 / 60 / 100 m od hradeb             | 8 / 12 / 21     | 42 / 69 / 90  |
| 30 m od východní brány                   | 0               | 6             |
| 30 m od jižní / západní / severní hradby | 0 / 0 / 5       | 8 / 8 / 10    |
| 30 m od rozcestí (150, 136)              | 0               | 10            |
| Cesta brána → rozcestí, do 25 m          | 0               | 5–9           |
| Cesta rozcestí → Lipová brána, do 25 m   | 0               | 3–10          |
| Prázdná průchozí pole 64 m (z 237)       | 106             | 35            |
| Celá zóna                                | 325             | 565           |

Čísla hlídá `tools/sim-runner/src/density.test.ts` (skutečný obsah, 5 seedů): aspoň 5 mobů do 30 m
od každé strany městečka a od rozcestí, aspoň 35 v pásu 40 m kolem hradeb, mob u každého bodu
prvních cest, žádný agresivní mob do 40 m od městečka a nejvýš 40 prázdných polí. Nejbližší kruhy
stojí tak, aby u hradeb, u brány i na rozcestí byla ve výchozím pohledu (1280 × 720) obvykle vidět
aspoň dvě zvířata.
