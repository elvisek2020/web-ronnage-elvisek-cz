# ADR 0017: Druhý průchod grafikou – barevná pipeline, prostředí v obsahu, skupina `detail` a plánované assety (M4.3.1)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Navazuje na:** ADR [0013](0013-client-shell-settings-audio.md), [0014](0014-asset-pipeline-licensing.md),
  [0015](0015-character-appearance.md)
- **Specifikace:** [docs/milestones/M4.3.1.md](../milestones/M4.3.1.md)

## Kontext

Po M4.3 hráč (a uživatel) hodnotí grafiku jako slabou: náměstí je rozmazaná šedá skvrna, hradby
ploché hnědé, obloha jednobarevná, světlo ploché bez tónování, štít a hůl drží postava divně,
kanec a brouci jsou procedurální tvary, keř je červený a les stojí 1,5 milionu trojúhelníků.
M4.3.1 je čistě vizuální milník (bez změny simulace, serveru, protokolu a databáze). Potřebuje ale
nové parametry vzhledu (světla, obloha, detail terénu a vody, travní porost), nové soubory
z pipeline assetů a jasné rozdělení práce mezi souběžné autory, kteří nesmí sahat do stejných
souborů. Zároveň platí rozpočet prvního vstupu do světa 5 MB, který M4.3 vyčerpal na 4,65 MB.

## Rozhodnutí

1. **Barevná pipeline:** svět i náhled postavy v lobby kreslí do sRGB výstupu s tónovým
   mapováním (výchozí ACES Filmic, volitelně AgX/Neutral) a expozicí. Tónové mapování platí na
   všech předvolbách kvality (stojí jednu operaci na pixel), `low` zůstává levná jinak: bez
   detailu terénu, shaderové vody, porostu a vzdálených verzí stromů.
2. **Prostředí je obsah, ne kód:** nový soubor `content/visuals/environment.yaml` (schéma
   `EnvironmentVisualsSchema`, `ContentBundle.visuals.environment`) nese světla, oblohu, barvu
   mlhy, detail terénu, shaderovou vodu a travní porost. Je volitelný: bez něj (starší bundle,
   testovací fixtury serveru a simulace) klient vypadá jako v M4.3. Formát bundlu zůstává 6
   (jen volitelná rozšíření), server část `visuals` dál ignoruje.
3. **Kvalita přepíná funkce, obsah určuje čísla:** `RenderQuality` dostává přepínače a vzdálenosti
   (`skyDome`, `shadowSoftness`, `terrainDetail`, `waterDetail`, `groundCoverDensity`,
   `groundCoverDistanceM`, `treeLodDistanceM`, `roofFade`), barvy a intenzity jsou v YAML.
4. **Skupina assetů `detail`:** vylepšení, bez kterých je scéna úplná (porost, vzdálené verze
   stromů, drobné dekorace), se stahují až po skupině `world` a jen na předvolbách, které je
   používají. Do rozpočtu prvního vstupu (`lobby` + `world`) se nepočítají; celkový limit 40 MB
   platí dál.
5. **Plánované položky manifestu (`planned: true`):** designér zapíše do `content/assets.yaml` id,
   druh, skupinu a klipy budoucích souborů dřív, než je pipeline vyrobí. content-build na ně
   dovolí odkazovat, CREDITS je přeskočí, `assets:check` je dovolí jen s `--allow-planned`
   (jinak selže), klient je do
   katalogu nedá, takže odkazy padnou na procedurální nebo dosavadní vzhled. `pnpm assets:build`
   je nahradí skutečnými záznamy; hotový milník žádnou plánovanou položku nemá. Díky tomu mohou
   autoři klienta a pipeline pracovat souběžně proti finálním id.
6. **Hradby a brána jsou procedurální zdivo s texturou** (světové UV, cimbuří, střechy věží),
   ne opakovaný díl Kenney s barevnou paletou, který nejde rozumně přetexturovat. Kenney mříž
   brány a dekorace z balíčků zůstávají modely.
7. **Kanec a brouci z existujících CC0 riggů:** kanec z prasete farmářského balíčku (pipeline
   převede FBX, přidá kly a hřbetní ostny a syntetizuje chybějící klipy chůze a smrti), brouk
   z riggu pavouka (dvě nohy odebrané podle vah kostí, krunýř přidaný jako mesh vázaný na tělo).
   Pradávný kamenokrunýř je stejný model jako brouci, liší se barvou a měřítkem z obsahu moba.
   Procedurální modely zůstávají jako záloha.
8. **Maska tónování oděvu jako atribut vrcholu `_TINT_MASK`** (ne alfa kanál textury, kterou by
   premultiplikace při dekódování poškodila): 1 = látka, tónuje se barvou oděvu silou
   `rules.outfit_tint_strength`, 0 = kůže, kov, výšivka zůstávají.

## Důsledky

- Nové volitelné části schématu a YAML; serverové a simulační fixtury se nemění.
- Hotový milník musí mít nula plánovaných položek; hlídá to `pnpm assets:check` (tedy
  `pnpm check` i CI), které na plánované položce selže. Během souběžné práce autorů je dovolí
  jen výslovně `--allow-planned` (nebo `RONNAGE_ALLOW_PLANNED_ASSETS=1`) s varováním.
- Tónové mapování mění vzhled všech materiálů, i procedurálních na `low`; barvy v YAML se ladí
  s ním.
- Kenney `castle_wall`/`castle_gate` a akvarelová `cobble` textura přestanou být potřeba
  a pipeline je odstraní (uvolní místo v rozpočtu prvního vstupu).
- Další grafické milníky mohou přidávat vylepšení stejným vzorem: parametry do
  `environment.yaml`, přepínač do `RenderQuality`, soubory do skupiny `detail`.

## Poznámka k realizaci (2026-12-21)

- three r187 už nemá `PCFSoftShadowMap` (přepne ho na PCF s varováním). Typ stínové mapy proto
  zůstává `PCFShadowMap` a `shadowSoftness` mění jen poloměr filtru (`soft` = poloměr z YAML,
  `hard` = 1 texel), bez překompilování materiálů.
- Kopule oblohy se kreslí bez tónového mapování (`toneMapped: false`): three míchá mlhu až po
  tónování, takže jen tak horizont přesně navazuje na barvu mlhy.
- Žádná položka `planned` nezůstala; výsledky akceptace jsou v `docs/milestones/M4.3.1.md` §11.
