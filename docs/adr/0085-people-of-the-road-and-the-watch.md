# ADR 0085: Stráže stojí, lidé jsou u svých domů a kdo chodí, je funkce času

- **Stav:** hotovo mimo lampářku Apolenu (P6): stráže a místa lidí (P0), společný model chůze (F0), server (P2), klient s mapami (P3, P4) a pět lidí na cestách (P5)
- **Datum:** 2026-12-24
- **Navazuje na:** ADR [0049](0049-npcs-dialogue.md) (postava je statický obsah, ne entita), [0052](0052-zone-grows-south.md)
  a [0053](0053-town-building-kit.md) (Kotvín)
- **Zadání:** [docs/milestones/M6.5.md](../milestones/M6.5.md) §3.3 a §3.9

## Kontext

Lidé ve světě jen stojí. V Lipovci stálo šest ze sedmi na jednom tržišti a v Kotvíně šest z jedenácti na jednom náměstí, takže
velké město působilo opuštěně a náměstí jako výprodej (připomínka majitele hry z 24. 12.). Na cestách není nikdo a brány nikdo
nehlídá. ADR 0049 tvrdí, že chodící člověk by byl nový druh entity.

## Rozhodnutí

1. **Každý stojí tam, kde by žil:** kovář u kovárny, hospodská u hospody, správce v přístavu. Dva stojící lidé jsou od sebe aspoň 8 m
   a ke každému obchodníkovi v osadě je to od kamene nebo místa návratu nejvýš 60 m chůze (hlídá `town-people.test.ts`). Výjimka je
   rybář na konci nábřeží. Koho potřebuje začátečník první, toho má z tržiště na dohled.
2. **Vývěsní štít jde za obchodníkem,** ne za domem: štít zbroje visí tam, kde stojí Markéta.
3. **Stráže jsou lidé jako ostatní** (role `guard`): stojí před branou, mluví, ukážou cestu. **Nebojují a nikoho nechrání** a žádný
   text nesmí slibovat víc. Bojující stráž by potřebovala třetí stranu v boji, kořisti a zkušenostech.
4. **Kdo chodí, zůstává řádkem `zone.npcs`.** Jeho místo je čistá funkce času světa a trasy, kterou spočítá content-build; server
   i klient volají tutéž funkci (`walks.ts`). Věta v ADR 0049 o novém druhu entity tím neplatí.
5. **Klik ho zastaví, nikdo ho nehoní.** Přijatý rozhovor zastaví chodce v tomtéž ticku i na 40 m a drží ho, dokud s ním někdo mluví nebo k němu jde. Obchod
   proto nemá na cestě žádné zvláštní pravidlo. Proti davu a vtipálkům platí tři minuty v kuse, pak minuta bez zastavení (čísla `balance.npc.walk`).
6. **Zpoždění místo stavu.** Server si pamatuje jen, o kolik jde kdo pozdě a od kdy stojí. Dohání to kratším pobytem na zastávce, a když ho nikdo nevidí, je hned načas.
   Nic se neukládá, restart vrátí každého na jízdní řád.
7. **Vlastní čas světa.** Ticky simulace po zádrhelu zaostávají, místnost proto každou minutu řekne, kolik je hodin. Malá chyba se vyrovná plynule, velká skokem; kdo právě s
   někým mluví, při skoku neuteče.
8. **Nájezd chodce nezastaví na cestě, jen na zastávce:** nikdo nevyrazí z brány do útoku. Tvorové si chodců nevšímají, nikdo je nemusí chránit.

9. **V klientovi jediný zdroj místa.** Postava, klik, mapy i cíle úkolů se ptají jednoho `WalkerStore`. Opravy ze serveru se vyrovnají chůzí po téže cestě, ne posunem
   obrazu, takže nikdo neprojde zdí ani neskočí.
10. **Krok podle metrů, ne podle času.** Klipy chůze a běhu se posouvají o skutečně ujitou dráhu; proto nohy nekloužou ani při dohánění, vyhýbání a ústupu.
11. **Kdo jde za ním, jde jako na provaze** a jen v klientovi. Přesné místo osla nemusí být ve všech prohlížečích stejné na centimetr, nic na něm nezávisí.
12. **Pět lidí, ne dav.** Každý kraj, kterým hráč prochází, má jednoho: údolí Květu a Bohouše, západ Viléma, východ Tonku, hřeben hlídku. Hráč je má poznat
    jménem. Obchoduje jen Květa, a to stejně na zastávce i na cestě.
13. **Úkol smí zadat i ten, kdo chodí, ale jen vedlejší.** Bohouš zadává a vyplácí Dopis bez adresy; cíl úkolu jde na mapách s ním. Hlavní příběh čeká vždy u někoho, kdo stojí.
14. **Na cestě jiná věta než na zastávce** (`at_stop: road`), i po konci příběhu. Je to nejlevnější způsob, jak poznat, že člověk opravdu někam jde.

## Důsledky

- Přesun člověka je změna obsahu, bodů generátoru (`SOUTH_NPC_POINTS`), čísel v E2E a textů, které říkají, kde stojí. Uložené pozice
  hráčů se nemění.
- Bez lidí u stánků by trh zpustl. Stánky proto obsluhují lidé beze jména (`townsfolk`), v Kotvíně nejvýš čtyři, víc jich střední
  kvalita nekreslí.
- Kdo měří vzdálenost k člověku, musí se ptát `placeOf`, ne řádku obsahu. Boti a zátěžový test za chodci nechodí, zdržovali by je hráčům.
- Chodec jde kolem hráče obloukem a nikoho neblokuje; kolizi lidé nemají dál.
- Rychlost chůze omezuje klip, ne vkus: nad 1,7 m/s nohy znatelně ujíždějí. Obsah má zůstat mezi 1,4 a 1,7 m/s.
- Zastávka je místo jako každé jiné: 8 m od ostatních, na dohled z náměstí. V noci tam stojí Květa a Bohouš přes čtvrt hodiny, hlídka chodí dál, takže cíl úkolu nikdy nezmizí.
- Kolem oblíbeného obchodníka na cestě se bude stát: v davu stojí tři minuty ze čtyř.
- Čtrnáct nových lidí dostalo portrét i hlas až dodatečně, 25. 12. 2026 ([ADR 0086](0086-voices.md), dodatek „čtrnáct nových lidí“). Kdo přibude příště, potřebuje obojí (hlídají testy).

## Zvažované možnosti

- **Přestavět město kolem lidí** (přesunout domy): větší změna mapy a kolizí kvůli stejnému výsledku.
- **Rozptýlit lidi rovnoměrně po celém Kotvíně:** z denní obchůzky by byla procházka přes 100 m. Zůstávají v ulicích, které vedou
  na náměstí.
- **Stráže, které bojují:** odloženo, viz výše.
- **Chodec jako entita** (Schema, AOI, A\* za chůze): provoz pro každého hráče v dohledu a stav, který se musí ukládat. Trasu zná obsah předem, stačí čas.
- **Postavu po pozdní zprávě posunout po přímce na správné místo:** u zdí a mostů by šla skrz a nohy by jely. Po cestě to stojí stejně.
- **Osel přesně o dva metry zpátky na trase** (čistá funkce času): na konci cesty jím chodec prošel.
- **Chodec se zastaví, jen když je hráč blízko:** hráč by musel přeplánovávat cestu k pohyblivému cíli.
