# ADR 0055: Výchozí klávesy a běh – mluví a sbírá F s mezerníkem, postava běží sama

- **Stav:** přijato
- **Datum:** 2026-12-23
- **Navazuje na:** ADR [0016](0016-running.md) (běh), [0022](0022-wasd-steering.md) (WASD),
  [0025](0025-mouse-controls-resting.md) (myš a sezení)
- **Popis:** [docs/modules/client-shell.md](../modules/client-shell.md) (Klávesy a vstup světa),
  zadání [docs/milestones/M4.16.md](../milestones/M4.16.md) §2

## Kontext

Klávesy vznikaly po milnících. Nejčastější činnost, oslovit člověka a sebrat kořist, skončila na `G`, útok měl
`F` i první pozici lišty a běh se musel celou dobu držet na `Shiftu`. Rešerše ergonomie a vlastník po hraní
došli k témuž: ukazováček má mít „použij“, palec mezerník a malíček nemá nic držet.

## Rozhodnutí

1. **`F` a mezerník** = promluvit, sebrat, použít věc ve světě, pokračovat v rozhovoru (akce `pickup`).
   V rozhovoru a na stránce úkolu dělají totéž co `Enter`. V obchodě nic, aby nikdo nekoupil omylem.
2. **Postava běží sama** (`controls.alwaysRun` zapnuto), `R` přepíná na chůzi. Držení běhu (`run_hold`) nemá
   výchozí klávesu: `Shift` je volný pro druhou řadu lišty.
3. **Útok nemá vlastní klávesu**, je na pozici 1 lišty a na kliknutí. Akce `attack` přiřadit jde dál. Když
   z lišty zmizí a klávesu nemá, hra řekne, jak ho vrátit.
4. **`B`** je druhá klávesa batohu. `G` (budoucí družiny), `O`, `P`, `U` a `N` zůstávají volné.
5. **Sezení nezabírá pozici výchozí lišty**, má `V`. Lišta postav, které už existují, se nemění.
6. **Co si hráč nastavil, je jeho.** Nastavení v7 přesune jen akce, které jsou přesně na staré výchozí
   klávese; novou klávesu, kterou používá jiná akce, přeskočí. Kdo si sám zapnul „Vždy běžet“, tomu
   `Shift` zůstane jako klávesa k chůzi.
7. **Jedno tiché oznámení** při prvním vstupu do světa a podrobnosti v chatu: od staré klávesy k těm, které platí
   teď, a jen o tom, co se hráči opravdu změnilo. Kdo ze zvyku stiskne starou klávesu, ví, proč dělá něco jiného
   nebo nic. „Původní klávesy“ a „Výchozí klávesy“ v Nastavení → Ovládání vrátí celou sadu i se způsobem běhu;
   na vlastní klávesy, které by se tím ztratily, se nejdřív zeptají.

## Mezerník a zaměřené tlačítko

Prohlížeč mezerníkem posouvá stránku a stiskne tlačítko, které má fokus. Ve hře obojí škodí: tlačítko má fokus i po
kliknutí myší nebo po zavření nabídky. Pravidlo: mezerník patří tlačítku jen tehdy, když na ně hráč došel klávesou
`Tab` (`input/keyboard-focus.ts`). `:focus-visible` nestačí: v Chromu platí i pro tlačítko, kterému fokus vrátil
skript po zavření nabídky (změřeno), a další mezerník by nabídku zase otevřel.

Odpověď v rozhovoru se bere nejdřív 250 ms po tom, co se uzel ukázal, a nikdy z držené klávesy. Stisk, kterým hráč
člověka oslovil, tak nemůže zároveň odpovědět.

## Puštěná klávesa, o které se nikdo nedozví

macOS neposílá puštění klávesy, dokud je držené `Cmd` (`Cmd+Tab`, snímek obrazovky), a postava běžela dál.
Puštění `Cmd` proto uvolní všechny držené klávesy; totéž ztráta fokusu okna, skrytí karty a změna celé
obrazovky. Klávesa, která je opravdu dole, se vrátí se svým opakováním.

## Důsledky

- Kdo má v ruce staré klávesy, má návrat na jedno tlačítko.
- Starší klient by záznam v7 bral jako novější a použil výchozí hodnoty; klient se ale načítá vždy ze serveru.
- Nová akce s výchozí klávesou musí mít volnou klávesu v **obou** sadách (testy `keymap.test.ts`
  a `keybind-model.test.ts`).

## Dodatek 23. 12. 2026 (vydání 20261223.2200): sada majitele hry

Po hraní s novými klávesami majitel určil výchozí sadu podle svého nastavení: **útok má `E`**, kamera se otáčí a naklání jen
šipkami, batoh otevírá jen `I` a minimapa se přibližuje numerickými `+` a `−`. `B` a `Q` jsou volné. Bez nové verze nastavení
a bez migrace: uložené klávesy hráčů zůstávají, novou sadu dá tlačítko „Výchozí klávesy“ (M4.18 doplnil `E` těm, kdo měli útok
bez klávesy a sadu neměnili, [ADR 0072](0072-basic-actions-default-bar.md)). „Původní klávesy“ (sada před M4.16)
se nemění. Výchozí hodnoty předchozího vydání drží `M416_DEFAULTS` v `keymap.ts`, dál je používá migrace na verzi 7.

## Dodatek 25. 12. 2026 (R2.1): `Shift` ukazuje druhou stránku lišty

Druhá řada lišty, kvůli které je `Shift` od M4.16 volný, je tu: akce `hotbar_page` ukazuje druhých deset pozic, **dokud je držená**
([R2](../milestones/R2.md) §6.3). Podržení, ne přepnutí: stránka, která zůstane otočená, stojí v boji víc než prst navíc, a kdo ji chce nechat, klikne
na přepínač `1 | 2`. „Původní klávesy“ běží se `Shift`, tam akce klávesu nemá. Nastavení v8 dá `Shift` jen tomu, komu ho nepoužívá nic jiného.
Pět rychlých stisků `Shift` za sebou otevře ve Windows dotaz funkce Jedním prstem; držení ne, a klávesu jde změnit.
