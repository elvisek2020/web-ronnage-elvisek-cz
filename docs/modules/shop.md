# Modul `shop`

Kód: `packages/sim/src/modules/shop/`. Rozhodnutí: ADR 0050 (ekonomika obchodů), ADR 0027 (inventář
a ledger), specifikace: [M6 §7, §9.2, §9.3](../milestones/M6.md) (nejdřív „Step 0 result“). Rozhovor, ve
kterém se obchoduje, řeší modul [`npc`](npc.md).

## Účel

Nákup, prodej a zpětný odkup u postavy, se kterou hráč mluví. Každý obchod je **jedna** změna inventáře:
modul ji jen naplánuje (`requestMutation`), rozhodne databáze a ledger ji zapíše. Zboží je neomezené, ceny
pevné. Neřeší obchod mezi hráči, sklad, opravy ani slevy.

## Závislosti

- `dependsOn`: `['npc', 'inventory', 'vitals', 'presence']` – `tradeStateOf` (npc), `inventoryOf`,
  `planGrant`, `requestMutation`, `deferBehindBackground`, `registerDeferrable` (inventory), `Dead`
  (vitals), `findPlayerEntity` (presence).
- Obsah (`contentSchemas`): `items`, `shops`, `balance.shop`, `balance.npc`, `balance.inventory`,
  `balance.currency`. Ceny a součty jen z `packages/shared/src/shop.ts` (stejné funkce volá klient).

## Veřejné rozhraní (`index.ts`)

| Export                               | Popis                                                       |
| ------------------------------------ | ----------------------------------------------------------- |
| `shopModule`                         | Definice modulu pro `modules/registry.ts`.                  |
| `shopOffersOf(content, shopId)`      | Zboží s cenami za kus v pořadí obsahu (`shop_open.offers`). |
| `buybackOf(world, characterId)`      | Co si postava může vzít zpět, nejnovější první (kopie).     |
| `SHOP_COMMANDS`, `SHOP_ERRORS`, typy | Kontrakt (zmražený v kroku 0).                              |

## Příkazy

| Typ příkazu    | Payload                                          | Zdroj (C→S)          | Kontroly po společném začátku                                                                                             |
| -------------- | ------------------------------------------------ | -------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `shop.buy`     | `{ npcId, itemId, qty, total }`                  | `shop_buy` (4/s)     | `not_in_stock` → kusy (`invalid`: výbava jen 1, jinak ≤ `max_buy_qty`) → `price_changed` → `not_enough_gold` → `bag_full` |
| `shop.sell`    | `{ npcId, lines: [{ instanceId, qty }], total }` | `shop_sell` (3/s)    | každý řádek: `not_found` → `equipped` → kusy (`not_found`) → `not_sellable`; pak `price_changed`                          |
| `shop.buyback` | `{ npcId, entryId }`                             | `shop_buyback` (3/s) | `buyback_gone` → `not_enough_gold` → `bag_full`                                                                           |

Společný začátek: payload (`invalid`) → `dead` → `no_session` / `out_of_range` (`tradeStateOf`) → čekající
změna. Úroveň ani třída nákup neomezují (varuje klient). Prodej má 1–40 řádků, každý předmět nejvýš
jednou, a platí celý, nebo vůbec. `total` je cena, kterou hráč viděl; počítá se v celých číslech.

**Čekající změna:** automatické sbírání na pozadí obchod neodmítne, ale odloží (`DeferredIntent`
v `inventory`); až se uloží, handler proběhne znovu se všemi kontrolami. Vlastní čekající změna nebo druhý
odložený záměr = `busy`, i když se sbírání právě uložilo a první obchod se teprve spustí (dvojklik nikdy
nekoupí dvakrát).

**Mutace:** důvod `shop_buy`, `shop_sell`, `shop_buyback`, `sourceRef` = id NPC, `gained` u nákupu
a odkupu, `shop { kind, shopId, lines?, entryId? }`. Zisk nebo útrata je jeden krok `currency`.

## Události

| Událost (`SimEvents`)  | Payload                                       | Kdo ji emituje                             | Kdo poslouchá                                                            |
| ---------------------- | --------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------ |
| `shop.rejected`        | `{ entity, action, npcId, reason, missing? }` | odmítnutý příkaz, selhaná transakce        | server (`shop_rejected`; po `price_changed` i nový `shop_open`), metriky |
| `shop.buyback_changed` | `{ characterId, entity \| null }`             | commit prodeje a odkupu, `already_claimed` | server (`shop_buyback_list`)                                             |

`shop.rejected` je **jediný** zdroj odmítnutí: přijde právě jednou za obchod, i za odložený. Server proto
ignoruje `shop.*` v odmítnutých příkazech ticku i v `inventory.intent_rejected`. Bez načteného hráče (není
komu odpovědět) událost nepřijde. `missing` = kolik zlaťáků chybí.

## Zpětný odkup

- Seznam je v paměti modulu podle **id postavy**, ne na entitě a ne v DB: posledních `buyback_slots` (10)
  prodaných řádků, nejnovější první, za přesně vyplacenou cenu, u kteréhokoli obchodníka. Položka =
  `<id mutace prodeje>-<řádek>`.
- Mění se **jen** po `inventory.committed`, ať už `applied` říká cokoli a ať postava v zóně ještě je, nebo
  není: pravdu má DB. Prodej, který se uložil až po odchodu, tak v seznamu nechybí.
- Dvojí výběr téže položky (dvojklik, odchod a rychlý návrat) zastaví klíč
  `buyback:<instance roomu>:<položka>` v `loot_claim`: druhá transakce skončí `already_claimed`, položka
  zmizí a hráč dostane `buyback_gone`.
- Odkup má rozpočet řádků knihy na účet (server, `inventory/ledger-budget.ts`, ADR 0027, dodatek): prodej a odkup za stejnou cenu nic nestojí, skript by jimi zaplnil
  disk. Po 60 odkupech v řadě přijde `too_fast`, položka v seznamu zůstane.
- Po odchodu ze zóny seznam vydrží `buyback_keep_s` (900 s), restart serveru ho zahodí. Vrácený předmět je
  nová instance (nové UUID); očarování (M8) musí do položky přidat vlastnosti předmětu.

## Systémy

| Systém       | Fáze          | Pořadí | Co dělá                                                     |
| ------------ | ------------- | ------ | ----------------------------------------------------------- |
| `shop.sweep` | `post_update` | 30     | Jednou za minutu zahodí seznamy postav, které odešly dávno. |

## Data a balanc

- `content/shops/*.yaml` (`price_factor`, `stock`), `balance.shop` (`sell_factor` podle typu,
  `max_buy_qty`, `buyback_slots`, `buyback_keep_s`; `confirm_price_share` čte jen klient).
- **Materiál se neprodává v obchodech:** kramář za něj platí plnou cenu a hromadný prodej ho bere jako haraburdí. Věc, kterou má hráč kupovat a schovat, je proto `consumable`. Jediná bez `use` je
  svíčka na rozmyšlenou (R3, `question.candle` v `content/branches.yaml`): Oldřich ji prodává za 1 500, zpět vezme za 375 a použít ji umí jen stará lampa. Hlídá `checkBranches` v content-build.
  Je vzácná (`rare`), aby ji rychlý výběr „Lektvary a jídlo“ v hromadném prodeji nikdy nevzal a prodej se na ni zeptal.
- Pravidlo proti výdělku nákupem a prodejem hlídá content-build (`docs/milestones/M6.md` §4.2) a testy cen
  v `packages/shared/src/shop.test.ts`.

## Testy

- `shop/shop.test.ts` (seed 42): každé odmítnutí, slučování stohů, plný batoh, 40 a 41 řádků, jeden špatný
  řádek, každý druh selhání commitu, pořadí a přetečení odkupu, odložení za automatickým sbíráním (přijaté,
  odmítnuté později, druhý záměr `busy`), prodej → odchod → commit → návrat, commit s `applied: false`,
  odkup podruhé po rychlém návratu, doba uchování. Každý scénář porovná ledger s batohem.
- `pnpm sim:run -- --scenario shop`: 40 postav u všech obchodníků zóny loví, prodává, kupuje, bere zpět
  dvojklikem, odchází a odpojuje se uprostřed prodeje; invarianty `money_never_negative`, `buyback_once`,
  `session_in_range` a `ledger_matches_inventory`, exit 1 bez některého druhu obchodu.
- `pnpm e2e -- shop`, boti `pnpm loadtest -- --shop 0.2`.
