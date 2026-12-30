# Natáčení traileru (`tools/trailer`)

Místní nástroje pro záběry do videa. Nejsou součástí CI ani hry, hráč o nich neví. Na macOS potřebují jen Google Chrome a `swiftc` z Xcode,
nic neinstalují. Točí se vždy proti hře na tomto počítači, nikdy proti ostrému serveru. Výstup patří mimo git do `_docs/trailer/zabery/`.

| Nástroj     | Co dělá                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------- |
| `fly.mjs`   | průlet kamerou světem z [režimu fotografie](modules/client-photo-mode.md), snímek po snímku |
| `scout.mjs` | hledání záběru: několik poloh kamery na jednom listu, než vznikne dráha                     |
| `play.mjs`  | záběr skutečné hry i s rozhraním, postavu vedou klávesy podle skriptu                       |
| `cut.mjs`   | střih: záběry, titulky, hlas, hudba a zvuky ze hry v jednom filmu                           |
| `share.mjs` | obrázek, který ukáže sdílený odkaz (`og:image`)                                             |

```bash
node tools/trailer/fly.mjs --out <složka> --shots 7            # --draft = rychlý malý koncept
node tools/trailer/scout.mjs --out <složka> --view lake_sunset '{"x":505,"z":455,"look":270,"dist":118}' '{"tilt":3}'
node tools/trailer/play.mjs --out <složka> --scene 12 --takes 3 # --look = šest obrázků místo filmu
node tools/trailer/cut.mjs --film tools/trailer/film.json --shots <záběry> --voices <hlasy> --out <film.mp4> --mbit 20
node tools/trailer/share.mjs --film <záběry>/8.mov --at 2.5
```

Před prvním během `pnpm install` a `pnpm content:build`. Z každého záběru vznikne `<číslo>.mov` (ProRes 422 HQ, 1920 × 1080, 60 snímků, beze zvuku),
malý `-nahled.mp4` a list `-list.jpg`. Na jednom počítači smí běžet jen jeden Chrome, viz `CHROME_LOCK` v [touch-tools.md](touch-tools.md).

## Průlety

- Dráhy jsou v `shots.json`: předvolba (`view`), délka (`seconds`) a přesah na obou stranách (`handle`), v něm se kamera rozjíždí a zastavuje, `time` = hodina
  na začátku a na konci, `params` = další parametry režimu fotografie. Klíče dráhy (`keys`) mají `x`, `z`, `h` (výška nad zemí v tom místě), `look`, `tilt`,
  `dist`, `fov`; co klíč vynechá, zůstává. Mezi klíči vede hladká křivka (`path.mjs`), výška se mezi nimi nehoupe podle terénu.
- Nepovinně: `tide` = výška moře na začátku a na konci (0 až 1), `lit: true` = maják na Hlásce hoří tyrkysově, `awake` = které kameny už jsou vzhůru a
  `awaken: {id, after}` = kámen se probudí tolik vteřin po začátku záběru. Runy u věže jsou předmět úkolu (`quest=tower_rune` v `params`).
- **Čas drží nástroj:** `clock.js` se vloží před stránku a každý snímek posune hodiny stránky přesně o 1/60 s. Voda, mraky, vítr i lidé proto běží
  správně, i když kreslení trvá libovolně dlouho. Než začne film, kamera projede celou dráhu nanečisto a u každého snímku se čeká, až je krajina hotová.
- Kameru bere stránka z `globalThis.__ronnagePhotoDrive` (`render/photo/photo-drive.ts`), které existuje jen v režimu fotografie.
- Kreslí se kvalitou „Vysoká“ s plnou podrobností i v dálce a s víc světly naráz (`FILM` ve `stage.mjs`), jinak by za letu naskakovaly stromy a přehazovaly se
  lampy. Kde se kousek obrazu přesto změní skokem, `fly.mjs` vypíše.
- `--sharp 2` kreslí ve dvojnásobku a zmenší. Pozor: vzdálené hory pak ukážou drobnou kresbu sněhu, kterou v běžném rozlišení nikdo nevidí.

## Skutečná hra

- Hru pouští laboratoř z [touch-tools.md](touch-tools.md): skutečný klient, skutečný kód serveru, úložiště v paměti. Scény jsou v `scenes.mjs`: kdo hraje, co má na
  sobě, kde stojí tvorové (`lab.settle` jim dá i nový domov), odkud se kamera dívá a které klávesy kdy.
- **Hra se točí poloviční rychlostí** (`slow.js` zpomalí hodiny stránky i serveru, `--rate 1` = naplno) a film běží normálně. Chrome totiž při záznamu
  v plné rychlosti asi 8 % snímků nestihl. Zpomalená hra kreslí jen snímky, které film potřebuje (`slow.js`), takže na každý je dvakrát víc času. Pravidla ani čísla hry se tím nemění.
- Obraz bere prohlížeč z vlastní karty (`getDisplayMedia`) a balí ho grafická karta; film skládá `video.swift`, protože soubor z `MediaRecorder` macOS nepřečte.
- `<záběr>.json` nese měření: `missing` = snímky filmu bez nového obrazu (film na 1/60 s stojí), `left` = vynechané snímky hry, `missedByGame` = kolik jich
  hra nenakreslila. Všechno má být 0.
- Snímky se vybírají podle pořadí a rytmu hry (`onBeat`, `choose`), ne podle hodin prohlížeče: ty se chvějí o pár milisekund a běh by se cukal.
- Hra, ve které se nic neděje, kreslí jen polovinu snímků (`features/calm`), proto film začíná čtvrt vteřiny po první klávese.
- Hodinu a počasí dne hledá `sky.mjs`: posune hodiny světa tak, aby nad daným krajem bylo celou dobu, co má být.
- Tři postavy naráz jsou i na poloviční rychlost moc, scéna 17 se točí s `--rate 0.25`.

## Na výšku

`--tall` u `fly.mjs` i `play.mjs` natočí totéž na 1080 × 1920, není to výřez ze širokého filmu. Průlet dostane širší objektiv, nebo vlastní dráhu (`tall`
v `shots.json`), scéna si smí změnit kameru (`tall` ve `scenes.mjs`). Rozhraní hry se nekreslí, na telefonu by bylo nečitelné.

## Střih

- Film je jeden soubor: `film.json` (16 : 9) a `film-vyska.json` (na výšku). Časy v `clips`, `words`, `voices`, `music` a `sounds` jsou vteřiny filmu. Klip má `from`
  (odkud v záběru) a `to` (kdy ve filmu končí), `fade` ho prolne s předchozím; ten předchozí proto musí mít za svým koncem ještě stejně dlouhý kus, jinak střih skončí chybou.
- Druhy slov (`titles.mjs`): `words` (titulek, `high: true` nad lištou hry), `friend` (Toník), `title`, `end` (logo a adresa). Písma a logo jsou z hry.
- **Souboje stříhej na hudbu:** `music/battle.m4a` má takt 2,284 s, první začíná v 0,052 s a naplno se rozjede v 9,188 s (pátý takt).
- Rány a kouzla nikdo ručně nepřikládá: `foley.mjs` je přečte z `<záběr>.json` (`events`) a zvuk vybere podle `content/audio.yaml` jako hra. `foley` ve filmu = jejich hlasitost.
- `sound.py` (potřebuje `numpy`) zvuk smíchá, pod hlasem ztiší hudbu i zvuky a celek srovná na −14 LUFS se špičkou do −1 dBTP. Vypíše i `voice_over_rest_db`: o kolik je hlas
  v pásmu řeči nad vším ostatním, u celé vteřiny řeči má být aspoň 6.
- `--friend <jméno>` vymění hlas Toníka (soubor `tonik/<jméno>.wav` ve složce hlasů). Hlasy ani hotové filmy v repu nejsou. Malá kopie do telefonu = `--light --mbit 3` (HEVC), `.mov` místo `.mp4` = film bez ztráty kvality (asi 4 GB).
- Během natáčení neměň nic v `apps/client`: Vite by stránku načetl znovu uprostřed záběru.
