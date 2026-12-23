# ADR 0053: Stavebnice města – jedna geometrie na sektor, jeden materiál, barvy mimo textury (M6.3)

- **Stav:** přijato (M6.3, etapa 1 hotová; čeká na sloučení s M6 a M6.1)
- **Datum:** 2026-12-23
- **Navazuje na:** ADR [0014](0014-asset-pipeline-licensing.md),
  [0017](0017-environment-look-v2.md), [0041](0041-render-pipeline-atmosphere.md),
  [0052](0052-zone-grows-south.md)
- **Specifikace:** [docs/milestones/M6.3.md](../milestones/M6.3.md) §6.1 a §16

## Kontext

Kotvín má přes sto domů, devět pojmenovaných staveb, 1 km hradeb a nábřeží. Dům Lipovce je
jedna krabice se čtyřmi materiály a vlastní střechou (kvůli jejímu mizení); sto takových domů by
stálo přes 200 kreslicích volání a vypadalo jako kasárna. Nové soubory assetů ve vydání R1 nejsou.

## Rozhodnutí

1. **Vlastní vrstva `apps/client/src/render/town/`.** Lipovec, Rákosná a model `house` se nemění.
2. **Stavebnice v kódu.** Domy skládá čistá funkce `buildTownBuilding` z dílů (`kit-parts.ts`):
   čtyři styly, jedno až tři patra, podsebití, šest tvarů střech, vikýře, arkýře, pavlače, výklady,
   komíny. Každá volba je hash **polohy** domu, takže přidání domu nepřebarví město.
3. **Jeden sektor 48 m = jedna síť = jedno kreslicí volání**, ve dvou verzích (podrobná a
   vzdálená). Vše, co se hýbe, je jedna další síť pro celé město.
4. **Jeden materiál** (`MeshLambertMaterial` přes `onBeforeCompile`), takže mlha, stíny, stíny mraků,
   noční světla i tónování jsou stejné jako u zbytku světa.
5. **Textury nesou jen kresbu, barvu nese geometrie.** Z dodaných textur domu se při načtení
   složí `DataArrayTexture` o osmi vrstvách, kde každý bod říká jen, o kolik je světlejší či tmavší
   než průměr vrstvy. Jedna omítka tak slouží bílému, okrovému i růžovému domu a palety jsou na
   jednom místě (`town-palette.ts`).
6. **Drobnosti maluje shader, ne geometrie:** tabulky oken a jejich večerní světlo, vitráže,
   ciferník, pruhy plachet, listí, žhavé uhlíky, špína, mech a opadaná omítka s cihlami.
7. **Dům, který zakrývá postavu, se rozplyne** rozptylem bodů v shaderu (nejvýš šest domů naráz),
   ne průhledností: zůstává v jednom volání a jeho stín se nemění.
8. **Nic se nemění před očima:** město se ukáže, až je celé hotové (`pendingWork()`).

## Zvažované varianty

- **Modulární GLB balíček** (Quaternius Medieval Village v `assets/vendor/`): hezké díly, ale stovky
  instancí na dům, vlastní barvy textur, další megabajty a převod v pipeline. R1 soubory nepřidává.
- **Instancování několika hotových domů:** nejlevnější, ale opakování je vidět po deseti metrech a
  sousedé by se nepřizpůsobili (slepé zdi, štíty, různé barvy).
- **Jeden materiál na texturu** (pět volání na sektor): zůstal jako záloha pro případ, že by pole
  textur nefungovalo v Safari. WebKit ho ale kreslí správně, proto se nestavěl. Když se textury
  nenačtou, město má ploché barvy jako na nízké kvalitě.

## Důsledky

- Nový tvar domu nebo stavby je kód, ne soubor; každý díl jde otestovat bez GPU.
- Město na záběrech stojí 12–44 kreslicích volání a do 131 tisíc trojúhelníků včetně stínů. Podrobná verze
  je bohatší, než počítala specifikace (celé město 201 tisíc trojúhelníků proti plánovaným 90),
  naráz se ale nikdy nekreslí celá.
- Shader je delší než u ostatních rekvizit; drahé části (`TOWN_RICH`) běží jen na vysoké kvalitě.
- Změna názvu shader chunku v nové verzi three rozbije vzhled; hlídá to test, který chunky hledá.
