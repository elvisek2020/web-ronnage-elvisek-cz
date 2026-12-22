# ADR 0028: Kořist na zemi a právo na kořist (M5)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Navazuje na:** ADR [0007](0007-map-movement-aoi.md), [0009](0009-mobs-combat-death.md),
  [0027](0027-inventory-ledger.md)
- **Specifikace:** [docs/milestones/M5.md](../milestones/M5.md) §3, §4.3, §5

## Kontext

Mobové mají od M3 tabulky dropu, ale nic nepadalo. Roadmapa ukládá M5 předem rozhodnout, komu
kořist patří („první zásah nebo nejvíc poškození, ochranná doba“), protože spory o kořist jsou
v malé komunitě hlavním zdrojem zlé krve. Kořist musí být deterministická (`sim:run`, testy se
seedem), vidět ji smí jen hráči v AOI a sebrání nesmí nikdy zdvojit předmět.

## Rozhodnutí

1. **Kořist leží na zemi jako entita** (sim modul `loot`, komponenta `Loot` + pozice), takže ji
   AOI rozesílá jako hráče a moby (`state.loot`, `LootState`). Každý padlý předmět i hromádka
   peněz je samostatná entita; více kusů jednoho zabití leží na malé spirále (zlatý úhel,
   `scatter_radius_m`, vždy na průchozí buňce).
2. **Hody jsou deterministické a nerozhodí ostatní náhodu.** Drop se losuje z vlastního
   generátoru odvozeného ze seedu simulace, ticku a entity moba (`createRng(mix(seed, tick,
mob))`), ne ze sdíleného proudu. Přidání kořisti tak nezmění průběh boje v existujících
   testech a scénářích. **Doplněk (bezpečnostní revize M5):** klient vidí tick, id moba
   i výsledek hodu a seed simulace má jen 31 bitů, takže by šel offline zjistit a další hody
   spočítat dopředu (načasování smrtící rány). Server proto do simulace injektuje
   `SimContext.keyedSeeds` (HMAC-SHA256 tajným 256bitovým klíčem místnosti z `node:crypto`, mimo
   sim, neloguje se) a seed hodu je `keyedSeeds.seed('loot', tick, mob)`; pro daný klíč je
   výsledek deterministický, bez klíče (testy, `sim:run`) zůstává `mix(seed, tick, mob)`.
3. **Právo na kořist: nejvíc účinného poškození.** Modul sčítá poškození, které mob dostal od
   hráčů od posledního plného zdraví (podle `characterId`); při remíze vyhrává ten, kdo součtu
   dosáhl dřív. Počítá se jen účinné poškození: smrtelný úder se započte nejvýš do zbývajících
   HP moba (přebytek se nepočítá), jinak by obří poslední rána vždy přebila celý boj ostatních. „První zásah“ jsme zamítli: kolemjdoucí by jedním šípem zabral kořist cizího boje.
   Vlastník má kořist `balance.loot.protect_s` (30 s) jen pro sebe, potom ji smí sebrat kdokoli;
   po `despawn_s` (120 s) zmizí. Ochrana platí pro postavu, ne pro spojení: po odhlášení
   a návratu ji vlastník stále sebere. Stav nese `isProtected` a `ownerId` = aktuální entitu
   vlastnické postavy (po návratu se přepíše na novou entitu, bez vlastníka v zóně 0); obojí je
   jen nápověda pro štítek, rozhoduje server podle postavy.
   Party (M8) rozšíří vlastníka na skupinu.
4. **Sebrání jde přes inventář (ADR 0027).** `loot_pickup` ověří práva, dosah a místo v batohu;
   kořist v dosahu do `approach_max_m` postava nejdřív dojde (jako útok, `path` se `seq`),
   jinak `out_of_range`. Úspěšná kontrola kořist _zabere_ (`claimMutationId`) a požádá
   o transakci; kořist zmizí až po commitu, při chybě se uvolní.
5. **Dvojí pojistka proti zdvojení.** V simulaci kořist zabere jen jeden požadavek (tick je
   jednovláknový). V databázi vloží transakce řádek `loot_claim` s klíčem
   `<uuid instance místnosti>:<id entity>`; druhé vložení selže na primárním klíči
   (`already_claimed`) i při souběhu dvou transakcí nebo zopakované zprávě.
6. **Vzácní pojmenovaní mobové** jsou vlastní šablony (`rank: rare`) s lepší tabulkou dropu;
   objeví se místo běžného moba slotu s šancí `rare.chance` při každém (re)spawnu. Klient je
   odliší barvou jmenovky (`balance.ui.rare_mob_color`) a hvězdičkou.
7. **Peníze padají jako kořist** s `itemId = balance.currency.id` a sbírají se stejně.

## Důsledky

- Pozemní kořist se neukládá; restart serveru ji smaže (předměty v batohu zůstanou).
- Pojistka zóny `max_ground_items` (400) odstraní nejstarší nezabranou kořist, když by ji někdo
  hromadil.
- Hráč vidí cizí kořist (šedý štítek „cizí“) a ví, kdy bude volná; klient může ukázat odpočet.
- Odložené: dělení kořisti v partě, kostky (need/greed), zahazování předmětů na zem.

## Dodatek (M4.10, 2026-12-22): kratší ochrana a životnost, automatické sbírání

[ADR 0035](0035-auto-loot-short-drops.md) mění čísla z bodu 3: `balance.loot.protect_s` 30 → **10 s**
a `despawn_s` 120 → **15 s** (nápad uživatele: kořist má rychle zmizet). Posledních
`expiry_warning_s` (5 s) nese stav `expiring` (klient bliká). Ochrana zůstává kratší než životnost
(content-build to hlídá), jinak by cizí kořist nikdy nebyla volná. Cena: ostatní hráči dostanou
šanci na kořist cizího boje už po 10 s a nesebraná kořist zmizí dřív; automatické sbírání
(`loot.auto_pickup`, do 3,5 m) ale nikdy nevezme cizí **chráněnou** kořist (stejné `mayPickUp`
jako ruční sebrání) a jde stejnou transakcí, klíčem `loot_claim` i ledgerem jako bod 4 a 5.
Pojistka proti zdvojení (bod 5) i pravidlo „nejvíc účinného poškození“ se nemění. Krátká
životnost navíc drží malý `loot_claim` i počet kořisti na zemi.
