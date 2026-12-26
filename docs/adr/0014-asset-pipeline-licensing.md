# ADR 0014: Pipeline 3D assetů, licence a jejich doručení klientovi (M4.3)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Navazuje na:** ADR [0001](0001-stack.md), [0003](0003-deployment-topology.md),
  [0004](0004-naming-and-legal.md), [0013](0013-client-shell-settings-audio.md)
- **Specifikace:** [docs/milestones/M4.3.md](../milestones/M4.3.md) (§4, §7)

## Kontext

M4.3 nahrazuje procedurální postavy, moby a rekvizity skutečnými low-poly modely a textury
terénu. Uživatel vybral a stáhl CC0 balíčky (Quaternius „varianta A“: Universal Base Characters,
Modular Character Outfits, Universal Animation Library 1 a 2, Ultimate Animated Animals, Stylized
Nature, Medieval Village, Fantasy Props, Modular Ruins, Medieval Weapons; dále Kenney Castle Kit,
KayKit Adventurers a akvarelové textury VoxelCoreLab, písma pod OFL). Archivy mají dohromady přes
1,2 GB a leží jen lokálně v `assets/vendor/` (gitignore i dockerignore), včetně důkazů licence
(`_evidence/*.txt`: URL, čas, citace licence, SHA-256). Quaternius od 28. 8. 2026 vydává nové
balíčky pod vlastní licencí QAL v1.0 (zákaz šířit assety jako takové); stažené verze jsou podle
stránky i přiloženého `License*.txt` CC0 a QAL se podle svého §7 zpětně neuplatní. Zdrojové
formáty jsou smíšené (glTF, GLB, FBX, OBJ, PNG ve 2–4K), hra se ale stahuje v prohlížeči
a první vstup do světa má být rychlý.

## Rozhodnutí

1. **Surové archivy se nikdy necommitují ani nedoručují.** Zůstávají v `assets/vendor/`. Do
   repozitáře jde jen zpracovaný, vybraný výstup a textové kopie důkazů licence
   (`content/licenses/<balíček>.txt`).
2. **Deterministický nástroj `tools/asset-pipeline`** (`pnpm assets:build`, jen lokálně, potřebuje
   `assets/vendor`) podle receptů (`tools/asset-pipeline/recipes/`) vybere použité soubory,
   rozbalí je jen do scratch adresáře mimo repozitář (obsah archivů je nedůvěryhodná data, nic
   z nich se nespouští), převede je na GLB, ořeže, sloučí a zapíše do
   `apps/client/public/game/`. Stejný vstup dává bajtově stejný výstup.
3. **Formát výstupu bez dekodérů:** GLB s kvantizací vrcholů (`KHR_mesh_quantization`), textury
   WebP (`EXT_texture_webp`) se zmenšením na 256–1024 px, převzorkované animace, sloučené
   primitivy se stejným materiálem. Žádné Draco ani meshopt: oba potřebují v prohlížeči WASM
   dekodér a tím `'wasm-unsafe-eval'` v CSP (`script-src 'self'`); nginx místo toho GLB
   komprimuje gzipem. KTX2/Basis je odloženo ze stejného důvodu. Kdyby rozpočet velikosti
   nestačil, rozhodne se o meshopt + CSP novým ADR.
4. **Strojový manifest licencí `content/assets.yaml`** generuje pipeline: balíčky (název, autor,
   URL, licence, citace, datum, SHA-256 archivů, cesta ke kopii důkazu) a každý doručený soubor
   (cesta, druh, balíček, zdrojové soubory v archivu, SHA-256, velikost, rozpočet, skupina
   načítání, názvy klipů, poznámka o úpravách). Povolené licence jsou jen `CC0-1.0` a `OFL-1.1`;
   cokoli jiného vyžaduje nový ADR. `content-build` kontroluje strukturu a odkazy (bez čtení
   doručených souborů), `pnpm assets:check` (v `pnpm check` i v CI, bez `assets/vendor`) ověří
   soubory proti manifestu: SHA-256, velikosti a rozpočty, žádný soubor mimo manifest a naopak,
   kopie důkazu obsahuje SHA-256 archivu a vygenerované titulky odpovídají manifestu. Manifest
   pokrývá i hudbu a zvuky z M4.4 (`apps/client/public/audio/`) a případná písma
   (`apps/client/public/fonts/`).
5. **Lidské titulky** `apps/client/public/CREDITS.md` se generují z manifestu (doručují se
   na `/CREDITS.md`) a panel „O hře“ ukazuje seznam balíčků s autory a licencemi přes i18n klíče
   `ui.credits.*`. Místo `assets/LICENSES.md` z PRD je tak záznam strojově ověřitelný.
   _Dodatek M4.8.1:_ panel „O hře“ seznam balíčků ani odkaz na `/CREDITS.md` už neukazuje;
   místo něj má ručně psaný seznam autorů podle rolí (`ui.about.authors.*`) a jen větu
   `ui.credits.intro`. `/CREDITS.md` se dál generuje, doručuje a ověřuje (`assets:check`, E2E
   `look`/`all`), takže licenční záznam zůstává úplný a strojově ověřitelný. Autory v `cs.yaml`
   je při přidání balíčku nového autora potřeba doplnit ručně.
6. **Doručení:** soubory v `apps/client/public/game/` kopíruje Vite do buildu beze změny, takže je
   obsahuje klientský image i bez úprav `.dockerignore` (vylučuje jen `assets/` v kořeni). Klient
   je načítá z `<BASE_URL><soubor>?v=<prvních 8 znaků SHA-256>`; nginx pro `/game/` posílá
   `Cache-Control: public, max-age=31536000, immutable`, správný MIME `model/gltf-binary`
   a gzip. Každá URL pod `/game/` musí být adresovaná obsahem (dotaz `?v=` nebo hash v názvu
   souboru, na který odkazuje GLB).
7. **Rozpočet:** všechny doručené soubory dohromady do 40 MB, první vstup do světa (skupiny
   `lobby` + `world`) do 5 MB; každý soubor má vlastní `max_bytes`. Moby se načítají líně podle
   AOI (skupina `lazy`).
   _Dodatek 26. 12. 2026 (rozhodnutí vlastníka):_ celkem do 128 MB, první vstup zůstává do 5 MB. Celek se nestahuje naráz a soubor
   s `?v=` si prohlížeč nechá, záleží tedy hlavně na prvním vstupu.
8. **Klient na assetech nezávisí:** každá entita má procedurální náhradu, která se kreslí, dokud
   se model nenačte, když načtení selže, a vždy na předvolbě kvality „nízká“ (vzhled před M4.3).
   Chybějící soubor tedy nikdy nerozbije hru.
9. **Nové závislosti jen pro nástroj** (devDependencies `tools/asset-pipeline`, přesné verze):
   `@gltf-transform/core|extensions|functions` 4.5.1, `meshoptimizer` 1.3.0 (WASM; jen pro
   zjednodušení a pořadí vrcholů, ne pro kompresi), `wasm-vips` 0.0.20 (WASM, textury),
   `yauzl` 3.4.0 (+ typy), `three` 0.187.0 (FBXLoader/OBJLoader v Node, stejná verze jako
   klient), `subset-font` 2.10.0 (+ typy, volitelné podmnožiny písem). `@gltf-transform/functions`
   tranzitivně přináší `sharp` (předkompilovaný napi, bez build skriptu); nástroj ho přímo
   nepoužívá. Klient ani server žádnou novou závislost nemají.

## Zvažované alternativy

- **Commitovat surové balíčky nebo je stahovat při buildu:** obrovský repozitář, šíření assetů
  jako takových (rizikové u QAL) a stahování z internetu v CI. Zamítnuto.
- **Git LFS:** při rozpočtu 40 MB zbytečná složitost pro CI i produkci.
- **Draco/meshopt komprese:** menší soubory, ale WASM dekodér a uvolnění CSP; gzip na kvantizovaná
  data dává rozumný kompromis (bod 3).
- **Převod přes FBX2glTF nebo Blender:** nativní binárky mimo npm, nejdou spustit v CI ani bez
  instalace. FBX/OBJ se převádí v Node přes `three` (FBXLoader/OBJLoader) a gltf-transform.
- **Ruční `LICENSES.md`:** nejde automaticky ověřit, že každý doručený soubor má licenci.
- **Vite plugin s hashovanými názvy:** fungoval by také, ale `public/game` je jednodušší,
  neváže assety na build a kontrola `assets:check` pracuje přímo s doručovanými soubory.

## Důsledky

- _Dodatek M4.15:_ balíček může být i vlastní dílo projektu (`own: true` v receptu i v manifestu, malované
  ikony). Licence je `LicenseRef-RonnAge` (vlastní dílo, práva vyhrazena; veřejně ho uvolnit smí
  jen vlastník projektu), důkazem je ručně psané prohlášení
  s původem a SHA-256 zdrojových souborů v `content/licenses/`; stahování ani `assets/vendor/` se netýká.
- _Dodatek M6.5 ([ADR 0086](0086-voices.md)):_ vlastní dílo vyrobené službou, která dovoluje jen nekomerční užití (malované ikony, portréty, výbava, hlasy),
  má licenci `LicenseRef-RonnAge-NC`.
- Kdo přidává asset: schválené stažení (jen se souhlasem uživatele) → důkaz v `_evidence` →
  recept → `pnpm assets:build` → commit výstupu, `content/assets.yaml`, `content/licenses/`
  a `CREDITS.md`. Postup popisuje `docs/assets.md`.
- CI nemůže výstup znovu vyrobit (nemá archivy), jen ověřuje konzistenci; recepty a výstup se
  proto commitují společně.
- `pnpm check` obsahuje `pnpm assets:check`.
- Placené tiery (např. Quaternius Source s brněním a róbou) lze doplnit novým receptem a záznamy
  v `content/appearance.yaml` bez změny kódu.
