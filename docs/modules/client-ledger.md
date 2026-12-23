# „Runová kniha“: společné díly oken lidí a úkolů (`apps/client/src/ui/ledger`, M6)

> Část klienta, ne modul simulace. Rozhovor a obchod ([client-npc.md](client-npc.md)) i okna úkolů
> (M6.1) jsou jedna rodina: tokeny, rám, list, tlačítka, záložky, políčka a klávesy jsou tady.
> Závazný vzhled: [docs/milestones/M6-UI.md](../milestones/M6-UI.md) §1–§5, §13, §14, §17, §18.

## Pravidla rodiny

1. **Železo drží věci, list drží slova.** Seznamy, mřížky a záložky leží na kované desce; každé okno má
   právě **jeden** plátěný list: to, co se právě čte nebo podepisuje.
2. **Jedno zlaté tlačítko v okně**, pořád na stejném místě: klávesa, sloveso, cena. Když nejde použít,
   **důvod je jeho popisek**.
3. **Nikdy jen barvou:** látka + ikona + slovo, ▲/▼ + barva, rámeček + vzácnost slovem.
4. Okno končí 8 px nad řadou životů a many; životy, lištu ani řádek chatu nikdy nezakryje.
5. Nejmenší písmo 14 místních px (čepičky kláves a počítadla záložek 12).

## Soubory

| Soubor           | Obsah                                                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ledger.css`     | tokeny `--rl-*`, látky rolí `.cloth--<role>`, rám, list, tlačítka, záložky, políčka, značky, oblouk, razítko                                            |
| `build.ts`       | stavba uzlů `h`, `s`, `setKids`, `setText`, `setVars`, `focusOn` (bez `innerHTML` a atributu `style`, ARIA vždy `true`/`false`)                         |
| `drawings.ts`    | lipový list, mince, rohy, spony, sdílené přechody `gradients()`                                                                                         |
| `quest-mark.ts`  | značky úkolů (M6.1): `questMark(kind, small?)` jako SVG, `paintQuestMark` na plátno                                                                     |
| `parts.ts`       | `frame`, `paper`, `primaryButton`, `textButton`, `tabStrip`, `itemSlot`, `emptySlot`, `money`, `stamp`, `pennant`, `niche`, `scrollFade`, `closeButton` |
| `text.ts`        | `num` (mezery v tisících), `bindShort` (jednopísmenná slova se neodtrhnou od dalšího)                                                                   |
| `window-keys.ts` | klávesy otevřeného okna: `bindWindowKeys`, `stepFocus` (Tab), `digitOf`, `pressesButton`                                                                |

Nové okno importuje `../ledger` a **před** vlastním stylem i `../ledger/ledger.css`; vlastní rozměry píše
jako `.rl-frame.<okno>`, aby vyhrály bez ohledu na pořadí stylů v buildu.

## Místo a velikosti

Okna stojí v `.hud__character-slot` (stejná vrstva jako okno Postava, `z-index` 6). Vrstva je
kontejner se dvěma jmény, `character-room` a `rl-room`: rozložení přepínají **jen** container queries
v místních pixelech po měřítku HUD, nikdy `@media` ani `vw`/`vh` (hlídá `ledger-css.test.ts`).

| Místnost | Podmínka        | `--fs` | `--slot`                          |
| -------- | --------------- | ------ | --------------------------------- |
| velká    | ≥ 1500 × 780 px | 17     | 52                                |
| střední  | jinak           | 15     | 44 (40 při výšce ≤ 620 v obchodu) |
| úzká     | šířka ≤ 1000 px | 14,5   | 40                                |

`.rl-scrim` ztmaví svět; je první v obrazovce světa (`WorldHud.mountScrim`), takže prvky HUD nechá být.

## Posuvné seznamy

`scrollFade(list)` přidá seznamu třídu `rl-scroll` a poslední prvek `.rl-more`. Lišta 8 px je kreslená
(`::-webkit-scrollbar`), protože Safari na Macu systémovou v klidu schová; `scrollbar-width`
a `scrollbar-color` by ji vypnuly, proto jsou jen v `@supports` pro Firefox. `.rl-more` je přilepený
(`position: sticky`) ke spodní hraně nad řádky: stín se šipkou, dokud seznam pokračuje. Seznam nemá spodní
odsazení, dává ho poslední řádek. Zboží navíc zvýší řádky o pár px (`rowStretch`), aby spodní hrana jeden
přepůlila: celé řádky vypadají jako konec.

## Obrázky

Deska, plátno a okraj listu jsou assety `asset.ui_iron_plate`, `asset.ui_leaf_paper`,
`asset.ui_leaf_edge` (mimo první vstup). `frame()` je předá stylu jako `--rl-*-tex`; když chybí, zůstanou
přechody a rovný okraj. Trhaný okraj je `-webkit-mask-box-image` (Chrome i Safari), Firefox ukáže rovný.

`niche(person, třída)` je bronzový oblouk s malovaným portrétem (`npc/portraits.ts`, 3 : 4, obličej
v půlce šířky a pětině výšky). Do dekódování obrazu stojí v oblouku znak role; portrét člověka do 14 m se načítá předem
(`render/npc-world.ts`). Bez portrétu nebo po chybě načtení stojí na látce znak role. Výřez řídí
`--fw` (šířka obrazu), `--ft`, `--fx`. Žádný WebGL kontext.

## Klávesy

`bindWindowKeys(target, {current})` je jeden posluchač v capture fázi. `current()` vrací otevřené okno
s metodou `key(event)`:

- `used` = zpracováno, nikdo další klávesu neuvidí (lišta akcí, kamera, chat);
- `native` = prohlížeč stiskne zaměřené tlačítko, ostatní posluchači ji neuvidí;
- `pass` = klávesa světa (WASD, čísla v obchodu, `/`).

Držený `Enter` a mezerník se neopakují. Psaní v chatu se nikdy nebere, vlastní textové pole okna ano.
`Esc` sem nepatří: má jediný posluchač a pořadí v `ui/escape.ts`. `Tab` prochází skript (`stepFocus`):
prvky, které fokus nevezmou, přeskočí; vypnuté tlačítko okna je proto `aria-disabled` (`setOff`), ne
`disabled`: jinak by fokus spadl na stránku a další `Enter` obchodoval.
Safari na Macu tlačítka tabulátorem ve výchozím nastavení přeskakuje a kliknuté tlačítko nezaměří, proto
okna nastavují fokus samy. Kruh fokusu je jen `:focus-visible`.

## Pohyb a výkon

Animují se jen `transform` a `opacity` (rozsvícení políčka stínem), všechno uvnitř
`prefers-reduced-motion: no-preference`. Žádný `filter`, `backdrop-filter` ani `mix-blend-mode`.
Uzly se drží a mění na místě; seznam se staví znovu jen po změně záložky, filtru nebo zásob.

## Testy

`ledger-css.test.ts` (jednotky, container queries, pohyb, CSP), `window-keys.test.ts`,
`ui/icons.test.ts` (ikony rolí a značek).
