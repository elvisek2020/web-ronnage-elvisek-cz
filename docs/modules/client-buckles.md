# Přezky v klientovi (`apps/client/src/{buckles,ui/buckles,features/{buckles,smith}}`, `render/buckle-glow.ts`, V3)

> Část klienta, ne modul simulace. Pravidla, databáze a server: [buckles.md](buckles.md), rozhodnutí [ADR 0097](../adr/0097-a-buckle-belongs-to-the-place.md), milník
> [V3](../milestones/V3.md). Záložka stojí v rozhovoru ([client-npc.md](client-npc.md)), díly okna jsou z „Runové knihy“ ([client-ledger.md](client-ledger.md)).

## Účel

Pátá záložka „Přezky“ (klávesa `5`) v rozhovoru s Radimem: sedm míst jako v okně Postava, u každého kolik má stupňů, co přidá další, a jedna cena ve zlaťácích a zrnkách. Okno Postava ukazuje
stupně u míst a součet, postava ve světě svítí uhlíky. **Žádný optimistický stav:** stupeň, peníze i zrnka se pohnou, až to řekne server.

**Dokud přezky spí** (`balance.buckles.enabled: false`), je `__BUCKLE_RULES__` `null`, nikdo nemá `NpcGuideEntry.buckles` a server nic neposílá: záložka se vůbec nepostaví, okno Postava nemá jediný
prvek navíc a ve scéně nevznikne nic.

## Soubory

| Soubor                        | Co dělá                                                                                                              |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `buckles/buckle-store.ts`     | co server řekl naposled (token `BUCKLES`)                                                                            |
| `buckles/buckle-rules.ts`     | ceny a čísla z buildu (`bakedBuckleRules`), `null` = spí                                                             |
| `buckles/buckle-model.ts`     | čisté výpočty: místo, další stupeň, součet, proč to nejde, které místo svítí první                                   |
| `buckles/buckle-net.ts`       | jeden požadavek naráz, konec až zprávou `buckles`, odmítnutím nebo po 8 s; drží limit 1/s a společný rozpočet batohu |
| `buckles/own-buckles.ts`      | vlastní stupně pro okno Postava, které staví `app.ts` (jako `answers/branch-name.ts`)                                |
| `ui/buckles/buckle-tab.ts`    | záložka: místa, tlačítko, otázka, klávesy; styl `buckles.css`, slova o číslech `words.ts`                            |
| `features/buckles/feature.ts` | zprávy serveru a oznámení; stojí v pořadí hned na začátku a nikoho se neptá                                          |
| `features/smith/feature.ts`   | záložka v rozhovoru (`NPC_TALK.registerTab`) a odesílání                                                             |
| `render/buckle-glow.ts`       | záře na postavách, kreslí ji `PlayerFigures`                                                                         |

Funkce jsou dvě schválně: kdyby záložku držela `buckles`, předběhla by s `after: ['npc']` celý rozhovor a boj před `calm` a `character`.

## Záložka

- **Nabízí ji** jen člověk s `buckles: true` v průvodci. Rozhovor na ní nikdy nezačne a serveru se nic neotevírá. Čísla ostatních se nemění, Radim nemá truhly, takže mezi `3` a `5` nic není.
- **Místo** je `role="radio"`: klik, ťuknutí nebo šipky (`equipMove`, tytéž jako v okně Postava) ho jen vyberou. Platí se **jediným zlatým tlačítkem**, které také řekne, proč to nejde
  (úroveň, zlaťáky, zrnka v pořadí serveru, „Víc už tahle přezka neunese“). Vypnuté je `aria-disabled`.
- **První svítí** nejméně překalené místo, mezi stejnými zbraň. Kdo ze záložky odejde a vrátí se, má to, které měl.
- **Otázka** přijde, jen když cena přesáhne `confirm_price_share` měšce. Fokus dostane „Raději ne“, takže druhé `F` nikdy nezaplatí; `←` `→` přejdou na „Ano, překalit“, `Esc` otázku zavře,
  další `Esc` ukončí rozhovor.
- **Klávesy** jako v ostatních záložkách: `F`, mezerník i `Enter` stisknou zlaté tlačítko, nikdy z držené klávesy. Pojistka 250 ms platí po otevření záložky, po otázce a po odpovědi serveru
  (`TalkTabHost.changed`), takže druhá půlka dvojího stisku nekoupí další stupeň. Výběr místa pojistku nemá.
- **Ztracená odpověď:** po `failed` stojí pod místy, že se výsledek nepodařilo potvrdit. Jakmile přijde `buckles` s jinými stupni, věta zmizí.
- Vpravo od tlačítka je součet všech přezek, po překalení na chvíli to, co přibylo. Slova čísel jsou krátká (`ui.buckles.stat`), stojí jich vedle sebe až pět.
- **Rozměry:** místo má na výšku aspoň `--tap` (48 px obrazovky). V místnosti pod 520 px slova kováře ustoupí místům, do 700 px šířky jsou místa pod sebou. Okno drží jednu výšku.

## Okno Postava

U místa s přezkou jsou dole jeden až tři uhlíky, tooltip nasazené věci má řádek „Přezka II: …“ a prázdné místo ho má v popisku. Pod vlastnostmi stojí součet „Všechny přezky: …“
(v místnosti nižší než 520 px chybí, okno by přerostlo „Herní nabídku“). Čísla nad ním ho už obsahují, ▲ a ▼ zkoušené věci se jich netýkají: přezka patří místu.
Postava v tomto okně ani v lobby nesvítí.

## Záře na postavě

- Svítí přezka od stupně III (`GLOWS_FROM`), podle `PlayerSnapshot.buckles`, u vlastní i cizí postavy. Ve dne polovinou síly, v noci plnou (`nightLightLevel`), od 38 do 60 m slábne do ztracena.
- **Všechny uhlíky všech lidí jsou jedno volání kreslení** (`Halos`), ne jedno na postavu. Žádné světlo three, žádná změna shaderu ani geometrie postavy. Barva a síla jsou v instanci.
- Sedm míst (`BUCKLE_SPOTS`) visí na kostech: zbraň a štít na ramenou, kde se kříží jejich řemeny, ostatní po stranách, protože postavu je vidět hlavně zezadu a shora. Souřadnice jsou změřené na
  skutečných tělech a oděvech a `buckle-glow.test.ts` hlídá, že žádná nevisí ve vzduchu. `pullM` posune uhlík k oku, aby ho nepolkl silnější plát; tělo ho dál zakrývá.
- **`low`:** tytéž body bez záře (`uSoft` 0), na procedurální postavě klesnou s ní, když si sedne.
- `prefers-reduced-motion`: uhlíky nedýchají.
- Pohledem: `?debug=photo&figure=idle&buckles=3333333` ([client-photo-mode.md](client-photo-mode.md)), číslice v pořadí `EQUIP_SLOTS`.

## Zkouška s probuzenými přezkami

Obsah v repu spí. Laboratoř ([touch-tools.md](../touch-tools.md)) i Vite berou jiný bundle z `RONNAGE_CONTENT_BUNDLE`: stačí kopie `content/dist/content.bundle.json` s `balance.buckles.enabled: true`.

## Testy

`buckles/{buckle-store,buckle-model,buckle-net}.test.ts`, `ui/buckles/buckle-tab.test.ts` (záložka ve skutečném okně rozhovoru nad falešným DOM), `render/buckle-glow.test.ts`, scéna `buckles` v záznamu klienta
(`testing/__traces__/client-buckles.txt`).
