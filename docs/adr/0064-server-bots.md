# ADR 0064: Boti serveru – server rozhoduje, oddělená služba jen hraje

- **Stav:** přijato (M4.19)
- **Datum:** 2026-12-23
- **Navazuje na:** ADR [0003](0003-deployment-topology.md) (jeden veřejný vstup), [0005](0005-auth-sessions.md)
  (relace), [0011](0011-email-verification.md) (žádná zadní vrátka), [0024](0024-roles-moderation.md) a
  [0037](0037-admin-menu.md) (Správa hry), [0033](0033-events-lite.md) (invaze)
- **Zadání:** [docs/milestones/M4.19.md](../milestones/M4.19.md)

## Kontext

Vlastník chce na ostré hře zátěžový test s 50 boty a později tytéž boty natrvalo, aby svět prvních dní nebyl
prázdný. Nástroj `tools/loadtest` zakládá obyčejné účty s heslem a ověřuje je přes vývojovou schránku pošty. Na
ostrém serveru by to znamenalo padesát účtů se známým heslem nebo zadní vrátka v ověření e-mailu.

## Rozhodnutí

1. **Účet má druh** `player`, nebo `bot`. Bot nemá heslo, relaci, obnovu hesla, poštu ani správcovskou roli;
   poslední pojistkou je kontrola v databázi (`account_bot_ck`).
2. **Účty a postavy botů zakládá server sám** a vydává na ně minutové tokeny s údajem `bot`. Takový token otevře jen
   místnost zóny, HTTP API ho odmítá. Obyčejný token zase neotevře účet bota.
3. **Hraje oddělená služba** `apps/bots` s vlastním kontejnerem. Nemá databázi, stav ani cestu ven. Každé dvě vteřiny se
   serveru zeptá na plán a snaží se ho splnit. Do hry chodí veřejným vstupem jako prohlížeč.
4. **Rozhoduje server:** kdo, kolik, kdy a kde. Strop 50 platí při každém vstupu, ne podle slibu služby. Zastavení účinkuje
   hned a bez její spolupráce.
5. **Vnitřní rozhraní má vlastní port a dvě vlastní sítě** a chrání ho `BOTS_SERVICE_TOKEN`. Bez něj funkce neexistuje.
6. **Boti nejsou hráči:** nepočítají se do počtů, trychtýře nováčků, teplotní mapy, přehledu ekonomiky ani síně slávy, v invazi
   nemají žádný podíl a všichni je poznají podle značky.
7. **Chování je společné** s nástrojem pro zátěžové testy (`@ronnage/loadtest/kit`).

## Zvažované možnosti

- **Boti uvnitř simulace** (jako mobové): nejlevnější, ale neměřili by síť, nginx ani serializaci stavu, a herní pravidla by dostala
  druhou cestu.
- **Obyčejné účty s heslem v `.env` služby:** 50 hesel na ostrém serveru a výjimka v ověření e-mailu.
- **Služba s přístupem do databáze nebo k `JWT_SECRET`:** převzatá služba by uměla vydat token komukoli.
- **Přesun chování do nového balíčku hned:** čistší, ale M4.17 právě tyto soubory mění. Vstup `kit.ts` jde přesunout kdykoli.

## Důsledky

- Třetí image ze stejného commitu (otisk obsahu); `check-images.sh` ho kontroluje, když je profil `bots` zapnutý.
- Boti zapisují do účetní knihy, která se nemaže: 50 botů po 15 hodin denně je asi 2 MB za den.
- Zátěžový test běží na stejném stroji jako server. Služba má proto nejvýš jedno jádro a nižší přednost.

## Dodatek 2026-12-24: jména z psaného seznamu

Jména skládaná ze semínka („Slizaner“, „Zdekrobor“) zněla divně a boty prozrazovala dřív než značka. Vlastník chtěl jména, jaká si volí hráči.

- **Seznam patří do obsahu** (`roster.names` v `content/bots.yaml`, nepovinné pole, formát obsahu se nemění) a platí pro něj stejná pravidla
  jako pro jména hráčů. Semínko zůstává pro vzhled a jako záloha, když jsou jména obsazená.
- **Stávající boti se přejmenují sami při startu serveru**, než je proces pustí do hry. Migrace ani ruční příkaz nejsou potřeba, opakovaný start
  nic nemění. Hráč má přednost: jméno živé postavy hráče bot nikdy nedostane a postava hráče se nikdy nezmění.
- **Botů se to jinak netýká:** značka, šedozelená barva na mapě, vynechání ze statistik a síně slávy i odpověď na šepot platí dál. Lepší jméno
  nemá nikoho přesvědčit, že mluví s člověkem.
- Zamítnuto: jména generovaná z větší sady slabik (znějí pořád stejně) a migrace SQL (neznala by obsah a jména by byla na dvou místech).

## Dodatek 2026-12-26: nejvyšší počet postav a nový začátek

Vlastník nechtěl hlídat pevný počet botů, ale plnost světa, a chtěl umět botům vrátit začátek.

- **Správce nastavuje, kolik postav má být ve hře nejvýš, lidé a boti dohromady.** Boti doplňují, co lidem chybí, a lidem ustupují hned; zpátky se vracejí až po třech klidných
  minutách. Pevný počet botů zmizel: ke stejnému účelu je horší a dvě volby by se musely vysvětlovat. Sloupec `life_count` zůstal i s omezením 0–50 (bez migrace, starší server ho umí číst).
- **Nový začátek vyřazuje postavy, nemaže je** a zakládá nové na týchž účtech, všechny v jedné transakci. Zamítnuto: vynulovat řádky na místě (kniha předmětů je jen pro přidávání a musela by dostat
  tisíce odpisů, jinak by přestala sedět) a zakládat i nové účty (po každém začátku o padesát osiřelých účtů víc).
- Začátečníci mají u Lipovce přednost: loví tam naráz jen pár botů (`life.beginners`).
