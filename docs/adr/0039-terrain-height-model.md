# ADR 0039: Výškový model terénu a sdílený rozptyl stromů (M6.2)

- **Stav:** přijato (implementováno v M6.2, paralelní stavba W1–W5; sloučeno s M4.9 a M4.10, čeká na vydání)
- **Datum:** 2026-12-22
- **Navazuje na:** ADR [0007](0007-map-movement-aoi.md), [0014](0014-asset-pipeline-licensing.md),
  [0017](0017-environment-look-v2.md), [0022](0022-wasd-steering.md), [0038](0038-world-scale-coordinates.md)
- **Specifikace:** [docs/milestones/M6.2.md](../milestones/M6.2.md) §3.3–§3.7, §10

## Kontext

Otevřený svět bez reliéfu vypadá jako plocha. Server je ale 2D (x, z; A\* na mřížce 0,5 m,
celočíselný krok řízení sdílený s klientem, ADR 0022) a 3D pohyb by znamenal přepsat pohyb,
kolize, predikci i protokol. Uložit každý strom do mapy by tmj nafouklo na desítky MB.

## Rozhodnutí

1. **Výškové pole jen pro vzhled.** map-gen zapisuje `content/maps/greenhollow.height.png`
   (16bitový šedotónový PNG, 257 × 257 vzorků po 4 m, hodnota `(výška + 100 m) · 100`),
   content-build ho dává do `ZoneMap.height` (base64 uint16). Server a simulace ho ignorují.
   Klient z něj staví terén a jediná funkce `heightFieldAt` (`@ronnage/content-schema`) určuje
   výšku postav, mobů, kořisti, rekvizit, popisků, značek i kamery.
2. **Sklon řeší map-gen:** průchozí buňka smí mít sklon nejvýš 15 % na 4 m
   (`MAX_WALKABLE_SLOPE`), strmější je automaticky neprůchozí skála (útes). 2D pohyb tak nikdy
   nevypadá jako lezení po stěně. Okno staré úžlabiny zůstává na y ≈ 0 (kosmetické zvlnění),
   drama nesou neprůchozí masivy, hřbety a horský prstenec za okrajem světa (jen klient, šum bez
   dat).
3. **Kliknutí se trefuje do terénu** (paprsek proti výškovému poli), ne do roviny y = 0.
4. **Biomy:** nová dlaždicová vrstva `biome` v tmj (10 regionů, `BIOMES`), content-build ji
   zmenší na buňky 8 m (`ZoneMap.biome`). Klient podle ní volí rozptyl, náladu a částice.
5. **Sdílený rozptyl** `packages/shared/src/scatter.ts`: jedna deterministická funkce (jen
   celočíselný hash a `+ − × ÷`, žádné `Math.sin` ani `Math.random`) pro buňku 32 m. map-gen podle
   ní blokuje kmeny v navigaci, klient podle ní kreslí stromy. Na strom se nic neukládá. Stará
   úžlabina si nechává rekvizity v tmj (biom `valley` se nerozptyluje).
6. **Nové povrchy** (`sand`, `mud`, `heath`, `boardwalk`, `ash`, `ember`, `snow`) se kreslí
   tónovanými existujícími texturami, žádné nové soubory textur.

## Důsledky

- Formát obsahu 11 (`height`, `biome`, povrchy, rekvizity). Mapa a výšky se dál generují
  deterministicky a CI hlídá shodu (`pnpm map:generate && git diff --exit-code -- content/maps`).
- Testy klienta, které počítají s kliknutím do y = 0, se upraví.
- Výšky nejsou autoritativní: kdyby se klient a server lišily, rozhoduje 2D mřížka.
- Zamítnuto: 3D pohyb na serveru (příliš velká změna), výšková mřížka 2 m s útesy shodnými
  s kolizí (mění kolizi staré úžlabiny), stromy uložené jako rekvizity (velikost tmj).

## Dodatek: skalní reliéf klienta (kolo vzhledu 2, 22. 12. 2026)

- Výškové pole po 4 m kreslilo hory a útesy jako hladké hliněné kužele. Klient proto na **strmé,
  neprůchozí** zemi výšku přetváří (`apps/client/src/render/world/rock-relief.ts`): přesné
  pokřivení domény (pole se čte v bodě `p + váha · warp(p)`, 12 m + 4 m) a římsy po 9 m
  (smoothstep stupeň, podíl 0,7, římsy nakloněné šumem). Váha = sklon surového pole (0,72–1,15)
  dvakrát rozmazaný, pak vynulovaný do 5–12 m od vody, brodů, cest a písku, 6–18 m od okraje zóny
  a 16–34 m od vodopádů, takže břehy, cesty a šev s horským prstencem mají přesně dosavadní výšky.
- Jediná výška klienta je dál `surface = max(ground, hladina)`, jen `fieldAt` teď obsahuje reliéf
  (`rawFieldAt` je bilineární pole, `rockAt` váha). Na reliéfu stojí terén, voda, rozptyl,
  postavy, kamera i výběr bodu.
- Server ani simulace o tom nevědí: rozhoduje 2D mřížka. Mapa ani kolize se nemění.
- **Oprava z revize (po kole 4):** rozmazaná váha dřív přetékala z útesů na průchozí trávu a les
  u jejich paty (až 34 m nad surovým polem, i v okně staré úžlabiny), takže postavy stály na
  skalní stěně, kterou server bere jako rovinu. `reliefWeights` teď dostává kolizní mřížku
  klienta: všechny čtyři rohy 4m čtverce pole, ve kterém leží aspoň jedna průchozí buňka, mají
  váhu 0 a váha naběhne až 2–12 m po neprůchozí zemi (`WALK_CLEAR_M`). Průchozí země má tedy
  přesně surovou výšku pole (test nad skutečnou mapou `relief-walkable.test.ts`, tolerance 0,3 m,
  skutečně 0). Scéna se staví až s mřížkou (`WorldScene.setZoneScene(scene, collision)`); když se
  mřížka nenačte, terén reliéf nemá vůbec.

## Dodatek: pobřeží a audit chůze (M6.3, 23. 12. 2026)

- Pravidlo „čtverec 4 × 4 m se sklonem nad 15 % je celý neprůchozí“ nechávalo na mírných svazích zelené, ale
  neprůchozí čtverce. U řeky a v lesích pobřeží to dělalo neviditelné zdi: z 40 000 pokusů jít klávesami rovně skončilo
  18 000 o překážku a pětina z nich o nic viditelného.
- Na pobřeží (z ≥ 1024) proto rozhoduje **buňka**: volná země se zavře jen tam, kde je spojitý sklon (s rozedraným
  okrajem) nad 0,4, a taková buňka je zároveň `rock`. Neprůchozí tedy znamená skálu, vodu nebo věc, která tam stojí.
- `MAX_WALKABLE_SLOPE` je teď společná **horní mez** 0,5 na čtverec (kontroluje ji content-build: nic, co vypadá jako
  lezení po stěně). Kraje M6.2 mají v generátoru dál svých 0,15 (`SLOPE_LIMIT`), hlídá je test `index.test.ts`; stejný
  problém tam na mírných svazích zůstává a dá se opravit stejně, jen to změní zmrazenou mapu.
- Kraj volné země v horách ukončuje 3–5 m vysoká skalní mez (`scarp` v `south-heights.ts`), ne čára v lese.

## Dodatek: stejné pravidlo pro starý kraj (M4.17, 23. 12. 2026)

- Přísnější pravidlo severu (0,15 na čtverec, `SLOPE_LIMIT`) skončilo: celá zóna používá pravidlo buňky z pobřeží
  (`tools/map-gen/src/slope-rule.ts`). Důvody, vody a lesy popisuje [ADR 0060](0060-walkable-old-land.md).
- Hladina jezera není −2 m, ale −0,9 m: pevnina kolem vody teď leží přesně na jedné úrovni.
