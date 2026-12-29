# Stavba postavy (`apps/client`)

> Nejde o herní modul simulace, ale o kreslení: oba modely těl jsou štíhlí, sportovní hrdinové. Soubory těl a oblečení se nezměnily
> ([docs/assets.md](../assets.md)), klient jejich body po načtení jednou posune. Skládání postavy: [client-armour.md](client-armour.md).

## Účel

Majiteli připadaly postavy, hlavně žena, tlusté: dlouhý trup bez pasu, opasek na bocích, sukně kabátu nejširší tam, kde je tělo také nejširší, silná stehna, paže a boty.
Místo nových modelů je tu **jedna hladká mapa prostoru pro každé tělo**. Kdo ležel nad čím, leží nad tím dál, takže s tělem jde sám od sebe každý kus každé rodiny, plášť, linky strážce
i oděvy obyvatel. Žádný soubor se nestahuje navíc a snímek nestojí nic.

Drží se toho i příště: **hrdinové rodinného filmu**. Žádná přehnaná poprsí ani boky, ani o kousek víc kůže než dřív, žádné kratší oblečení. Muž má široká ramena a hrudník do V.

## Soubory

| Soubor                                                 | Co dělá                                                                                               |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `content/visuals/figure.yaml`                          | čísla obou těl (nepovinná část `visuals.figure`, schéma `packages/content-schema/src/figure.ts`)      |
| `render/figures/build/figure-field.ts`                 | čistá mapa bodu klidové pózy (`figureField`), hladké křivky bez překmitu (`curveOf`)                  |
| `render/figures/build/body-fit.ts`                     | tělo a staré oděvy: síť, klouby a inverzní matice v nové stavbě (`fitBody`, `fitClothes`)             |
| `render/figures/build/body-parts.ts`                   | který soubor katalogu patří kterému tělu (i `_lite` a `outfits`)                                      |
| `render/figures/wardrobe/{piece-store,both-bodies}.ts` | nové oblečení (`wear`): tvar těla, stavba i normály v jednom průchodu; výška róby (`cover`) jde s ním |
| `render/assets/asset-registry.ts`                      | uplatní stavbu při načtení souboru, `registry.fit(tělo)` ji dá šatníku                                |

## Čísla

Metry v klidové póze souborů: chodidla 0, paže rovně do stran, y nahoru, z dopředu. Křivka je seznam `[kde, kolik]`.

- `heights`: výška v souboru → výška na obrazovce. Kyčle a opasek stojí o 4–5 cm výš, ramena a všechno nad nimi zůstalo, celá postava je tedy stejně vysoká a trup o to kratší.
- `trunk`: podíl šířky a hloubky podle výšky, `middle` = z, od kterého se hloubka měří. Platí i pro sukně, pláště a váčky.
  `outfits` = jiné podíly pro staré oděvy obyvatel: ženě v nich byl pas úzký už v souboru (21 cm) a dalším zúžením by vypadala jako vosa. Pod boky musí být stejné, nesou je tytéž nohy.
- `legs`, `arms`: podíl tloušťky kolem osy končetiny. Blízko osy platí celý podíl, dál se všechno přiblíží o stejný kus (`reach_m`): široký rukáv ani róba se nesplácnou.
- `legs.trousers`: tatáž křivka jen pro kalhoty (kus `legs`). Od 0,75 m (výška v souboru) je vždy kryje kabát, proto jsou tam štíhlejší než sukně nad nimi: delší noha se v běhu zvedá dál a jinak by stehno
  vylezlo látkou. Pod lemem je skoro stejná jako `girth`, tam jsou kalhoty vidět a tenčí stehno vypadá jako hůlka. Nahoře musí tenká zůstat i pod opaskem, jinak vylezou těsně pod ním.
- **Hlavy, rukou a chodidel se stavba nedotkne** (hlídá test): vlasy, přilby, úchopy, hůl na zemi i nos by přestaly sedět.

Kdo čísla mění, spustí `figures/build`, `short-skirt` (rána i běh zezadu a zepředu), `keeper-lines`, `sit-pose`, `buckle-glow`, `character-preview-reach` a podívá se zepředu, z boku i zezadu v lobby i ve světě, na sadu z plátů i róbu.

## Co na délce nohou závisí

- **Klouby jdou stejnou mapou jako kůže.** Klipy nesou jen otočení a výšku kyčlí, kterou `clips.ts` přepočítá podle těla, proto chodidla stojí na zemi samy od sebe.
- Krok je o 5,5 % delší: `rules.run_clip_speed_mps` je 5,3 a `CYCLE_M` ve `stride.ts` o tolik vyšší. Bez toho by nohy klouzaly.
- `drop_m` v `rules.sitting` (o kolik klesne hlava vsedě) je o 4 cm větší. Pózy vsedě ani postoje v lobby čísla měnit nemusely, počítají se z kloubů.
- Oděvy obyvatel z `garments.ts` se šijí podle obrysu hotové postavy, takže pas mají také štíhlejší.
- Postava kvality `low` je kužel; je o něco užší a s ním místa přezek (`BUCKLE_SPOTS`, `low`).

## Pravidla

- Nový soubor těla nebo starého oděvu se pozná sám podle `appearance.yaml`. Nové oblečení se šije na **stará** těla (generátor `tools/wardrobe` o stavbě neví) a stavbu dostane v klientovi.
- Věc na pevném místě kosti trupu nebo nohy (zavěšená zbraň obyvatel, přezka) mapou neprochází, jen se svou kostí. Leží-li těsně na těle, ověř ji pohledem.
- Bez `visuals.figure` se všechno kreslí jako v souborech.

## Naměřeno (Node, M4)

| Převod při načtení              | dřív   | teď        |
| ------------------------------- | ------ | ---------- |
| rodina oblečení, mohutné tělo   | 4,2 ms | 5,8 ms     |
| rodina oblečení, štíhlé tělo    | 7,2 ms | 6,3 ms     |
| tělo (`_lite`)                  | 0      | 3 (1,4) ms |
| starý oděv `ranger` / `peasant` | 0      | 8 / 3 ms   |

Volání kreslení, trojúhelníky, velikost spojené geometrie, její klíče ani spojování se nezměnily. Rodina se převádí nejvýš jedna za snímek jako dřív.

Prokousávání vrstev (všechny rodiny, obě těla, devět póz, šest směrů, body jednoho kusu uprostřed jiného): strážce 120 → 83 tisíc bodů, mág 137 → 116 tisíc. Samotné kalhoty skrz kabát
ve dvanácti okamžicích běhu: 102 → 43 tisíc. Jednotlivé pózy se liší na obě strany. Nejhorší byly prohlédnuté před a po, zůstává tohle: v běhu úzký kousek kalhot na zadním stehnu a v zadním
záhybu cechovního kabátu mága (dřív tam byl jen záhyb, užší) a pod opaskem runové róby zepředu, kde byl vidět i dřív.
