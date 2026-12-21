# Mapy zón (Tiled)

Mapa zóny je soubor ve formátu [Tiled](https://www.mapeditor.org/) JSON (`.tmj`) ve složce
`content/maps/`. Soubor `content/maps/<jméno>.tmj` má id `map.<jméno>` a zóna ho odkazuje polem
`map:` (např. `content/zones/greenhollow.yaml` → `map: map.greenhollow`). Rozhodnutí a důvody:
[ADR 0007](adr/0007-map-movement-aoi.md), technická specifikace: [M2 §4](milestones/M2.md).

Jediná mapa v MVP je **Zelená úžlabina** (`zone.greenhollow`, 256 × 256 m): opevněné městečko s
tržištěm a východní bránou, potok s mostem, lesní úžlabina s mýtinou (SV), kamenitý svah (JV) a
západní louka s ohradou.

## Jak mapa vzniká

```bash
npx --yes pnpm@12.30.1 map:generate          # tools/map-gen → content/maps/greenhollow.tmj + terrain.png + collision.png
npx --yes pnpm@12.30.1 content:check         # import mapy + kontroly zóny
npx --yes pnpm@12.30.1 content:build         # zkompilovaná mapa v content/dist/content.bundle.json
```

- Generátor (`tools/map-gen`) je **deterministický**: stejný seed dá bajtově stejné soubory (vlastní
  PRNG, vlastní kodér deflate, žádné stahování assetů). Výchozí seed je `20261221`, jiný se zadá
  `pnpm map:generate -- --seed 7`, jiná cílová složka `-- --out <složka>`.
- Pevné rozvržení (město, domy, most, cesty, oblasti mobů, body pro E2E) je v
  `tools/map-gen/src/layout.ts` a odpovídá tabulce v M2 §4.4. Náhodně (podle seedu) se rozmisťují
  jen stromy, kameny a keře.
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
`cobble` (dlažba), `water` (voda), `rock` (skála), `bridge` (most). Externí tilesety (`.tsx`) import
odmítne.

### Kolize

- Neprůchozí je jen to, co je namalované ve vrstvě `collision`. **Props jsou čistě vizuální**:
  nový dům nebo kámen přidaný v Tiled je potřeba „domalovat“ i do kolizní vrstvy.
- **Voda musí být vždy neprůchozí.** Přechod přes vodu je povrch `bridge` (průchozí) – import hlásí
  `water cell not blocked`.
- Okraj mapy (1 m) je neprůchozí, aby nikdo nestál na hraně zóny.

### Props (vrstva `props`)

Třída objektu je id modelu: `tree_pine`, `tree_oak`, `bush`, `rock_small`, `rock_large`, `house`,
`wall`, `gate`, `fence`, `well`, `bridge`, `stall`. Vlastní vlastnosti (všechny volitelné, typ float):

| Vlastnost      | Význam                                                                             |
| -------------- | ---------------------------------------------------------------------------------- |
| `rotation_deg` | otočení ve stupních po směru hodinových ručiček, jak ho vidíte v Tiled (výchozí 0) |
| `scale`        | zvětšení modelu (výchozí 1)                                                        |
| `width_m`      | délka / šířka v metrech podél lokální osy x (před otočením)                        |
| `depth_m`      | hloubka v metrech podél lokální osy z (před otočením)                              |
| `height_m`     | výška v metrech                                                                    |

- **Bod**: pozice = střed modelu. Takto se zapisují stromy, kameny, keře, studna a „čárové“ modely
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
| `house`, `stall`, `bridge` (průchozí) | celý obdélník                                                    |
| `wall`, `fence`, `gate` (průchozí)    | pás buněk pod modelem (zeď 1 m, plot 0,5 m)                      |
| `bush`                                | žádná (jen vizuál)                                               |

## Co hlídá `content:check`

- schéma souboru (Zod, `tools/content-build/src/maps/tiled-schema.ts`), chybějící nebo zdvojené
  vrstvy, velikost vrstev, `cell_size_m`, externí tilesety, neznámé gid / typy povrchu, prázdné
  buňky povrchu, neblokovanou vodu, neznámé modely props, chybné oblasti a spawny;
- vazbu zóna → mapa: mapa existuje a má stejné rozměry jako `size` zóny;
- spawn point zóny je průchozí a do 0,5 m od objektu `player_spawn`;
- pozice NPC a středy spawnů mobů jsou průchozí;
- z spawn pointu se (4-okolí) dá dojít do každé oblasti `mob_area` (zachytí třeba chybějící most);
- rozměr zóny ≤ 1024 m (rozsah kvantovaných pozic v protokolu) a
  `balance.movement.max_waypoints` ≤ 64 (limit zprávy `path`).

## Pevné body, na které spoléhají testy

E2E test (`pnpm e2e -- m2`) a obsah zóny počítají s těmito místy – při úpravě mapy je zachovejte:

- spawn (60, 140) na tržišti, body (64, 140), (104, 136), NPC bylinkářky (52, 128) a střed spawnu
  kňourů (190, 62) jsou průchozí;
- střed domu H1 (36, 111) je neprůchozí a do 2 m od něj není průchozí buňka; bod (36,1; 115,8) je
  neprůchozí a nejbližší průchozí střed buňky je (36,25; 116,25);
- úsečky (60, 140) → (104, 136) a (36,25; 116,25) → (104, 136) vedou jen průchozími buňkami.

Generátor tyto body kontroluje sám a testy `tools/map-gen` je ověřují pro výchozí i jiný seed.
