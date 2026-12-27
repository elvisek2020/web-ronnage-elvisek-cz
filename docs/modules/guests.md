# Hosté (server)

Kdo přijde poprvé, stiskne „Hrát“, vybere povolání a je ve světě. Rozhodnutí: [ADR 0098](../adr/0098-a-guest-is-an-account-without-a-password.md), milník, kontrakty a kdo co dělal:
[G1](../milestones/G1.md). Co dělá prohlížeč, je v [client-guest.md](client-guest.md), karta „Hosté“ v [client-admin.md](client-admin.md).

**Host je účet druhu `guest` s jednou postavou.** Ukládá ho tentýž kód jako hráče, proto pro něj platí výpadky, bojové setrvání, truhly, úkoly, umlčení, vyhození, ban i údržba bez výjimky.
Tenhle dokument popisuje jen to, v čem se liší.

## Kde co je

| Soubor (`apps/server/src/`)                             | Co dělá                                                                                      |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `guests/types.ts`                                       | rozhraní `GuestRepository` a `GuestDoor` i s významem každé metody, `GUEST_LIMITS`           |
| `guests/door.ts`                                        | **dveře** (`createGuestDoor`): kdo hraje jako host, kdo mlčí, kolik je míst, přepínač správy |
| `persistence/guest-control.ts`                          | přepínač v tabulce `guest_control`; čte se jednou při startu, zapisuje ho jen tenhle proces  |
| `rooms/zone-social.ts` (část „guests“)                  | odmítnutí u dveří, mlčení, nehybní hosté, příkaz `guests`, ukazatel `ronnage_guests`         |
| `rooms/zone-inventory.ts`, `inventory/ledger-budget.ts` | společný rozpočet řádků účetní knihy                                                         |
| `guests/service.ts`, `http/guest-routes.ts`             | nový host, žádost o účet                                                                     |
| `guests/removal.ts`, `housekeeping.ts`                  | mazání hostů, ke kterým se nikdo nevrátí                                                     |
| `persistence/{guests,memory-guests}.ts`                 | úložiště pro PostgreSQL a pro testy, společné případy                                        |
| `content/guests.yaml`                                   | jména, kolik hostů databáze drží, nehybnost, dny nováčka, rozpočet                           |

## Dveře (`GuestDoor`)

Stojí na `ModerationRepository.guests` vedle `passwordChanges`, protože tohle úložiště má místnost i HTTP API. Funkce si o ně řeknou tokenem `GUEST_DOOR` (jen `isGuest`).

- **Kdo je host**, jim řekne `joinProfile` při každém vstupu (`note`) a **platí poslední slovo**. Kdo se stane hráčem během hry, hraje do dalšího vstupu dál jako host: nic v běžící hře se nezmění.
  Nic se při odchodu nezapomíná. Odchod a nový vstup téhož účtu se při obnovení stránky překrývají a zapomenutí by smazalo to, co nový vstup zrovna řekl.
- **Mlčí** (`isSilent`) host a každá postava, která má ještě jméno ze seznamu, ať patří komukoli. Proto ani upravený klient, který přeskočí volbu jména, pod `HostTichýRys` nepromluví.
- `GUESTS_MAX=0` nebo obsah bez `guests` = na serveru hosté nejsou. Kdo z dřívějška zbyl, dostane 4012, ne „plno“.

## Vstup do světa

`ZoneRoom.ts` se kvůli hostům neotevřel. Ptá se v `onJoin` před spawnem `ZoneSocial.refusalSince`, stejně jako na čerstvý ban:

| Kdy                                       | Odpověď             | Poznámka                                                                                                              |
| ----------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| správa zavřela dveře                      | 4012 `guest_closed` | kdo je uvnitř, dohraje                                                                                                |
| ve světě stojí `GUESTS_MAX` hostů         | 4011 `guest_full`   | počítají se `members()` (bez postav v bojovém setrvání) a ti, které dveře pustily a teprve se objeví (`comingGuests`) |
| postava účtu ve světě stojí (druhá karta) | pustí ho            | převezme ji jako hráč                                                                                                 |

**Místo má host od chvíle, kdy ho dveře pustí**, ne až když se postava objeví: mezi tím je tik, do kterého se vejde kolik spojení chce, a kdo by takhle prošel, ten by zůstal.
Kdo stránku mezitím zavře, vrátí místo do 10 s (`GUEST_COMING_MS`).

**Nehybný host** po `idle_s` (15 min) na jednom místě odejde s 4013 a uvolní místo. Hlídá to poll moderace (`MODERATION_POLL_INTERVAL_S`, bez něj nikdo) a jde to cestou vyhození, takže to
počítá i `ronnage_moderation_kicks_total`. Nové spojení (druhá karta, návrat po výpadku) počítá od nuly. Postava je uložená a smí se hned vrátit.

## Pošta

Adresu si nikdo nezamluví, takže ji můžou zadat dva hosté. **E-mail hosta proto říká, ke které postavě odkaz patří** (`email.verify.character`), jinak by majitel adresy mohl potvrdit účet
cizímu. Zpráva hráče tu větu nemá. Limit je na účet i na adresu (5 za den, `EMAIL_RESEND_*`). Vědomě přijaté: jeden cizí host tak může na den zavřít adresu dalším hostům. Zvláštní
příděl pro „nový účet na tuhle adresu“ by z toho udělal způsob, jak jí poslat pošty kolik kdo chce; běžná registrace a obnova hesla s touž adresou fungují dál.

## Mlčení

- `chat` → `chat_rejected guest`, `report_player` → `social_result guest`. Není to umlčení, takže ho žádné `unmute` nezruší.
- Šepot **hostovi** odmítne `ChatService` stejným důvodem s klíčem `ui.guest.whisper {name}` ještě před blokacemi, aby odpověď neprozradila, že ho host zablokoval.
- Host slyší Okolí i Zónu, smí blokovat a hlásit ho smí každý.

## Rozpočet řádků účetní knihy

`item_ledger` se nikdy nemaže, ani když host zmizí. Host má proto **jeden rozpočet na všechno, co nic nestojí**: převlékání, zpětný odkup a truhly dohromady (`ledger` v `guests.yaml`, 240 naráz
a 1 za 10 s). Hráč má dál svoje dva, velkorysejší. Kolik řádků přesun s truhlou zapíše, říká simulace (`ChestMutation.rows`). Nad rozpočet se databáze ani nezeptáme: `too_fast`, truhla to
řekne svými slovy (`chest_rejected too_fast`) a nic se znovu nečte, protože se nic nestalo.

Peníze hostů se nepočítají do `ronnage_currency_flow_total` ani do `inventory economy` (tam se počítají jen účty druhu `player`, takže kdo se zaregistruje, počítá se od začátku).

## Správa

`gm_command guests {open?}` (gm i admin): bez `open` jen čte, s ním přepne. Pořadí: řádek auditu → čísla z databáze → zápis přepínače → `gm_guests` → `gm_result ok {open: yes|no}`. Když databáze
selže, dveře zůstanou, jak byly, a druhý řádek auditu to řekne. Vyhodit, umlčet a zabanovat hosta jde jako hráče. **Ban i na den je pro hosta konec:** zruší mu klíč, žádné heslo nemá, a při
dalším úklidu zmizí. Na krátké napomenutí je vyhození. Panel to správci řekne v dialogu zákazu i jeho zrušení (`guest: true` v `gm_who` a `gm_player`, jen u hosta).
Dané jméno se po volbě vlastního uvolní a dostane ho někdo další: kdo je měl dřív, najdeš v logu serveru podle `given` („own name instead of a given one“). Hráč si nevybere ani podobu bez háčků (`GuestNames.resembles`). `moderation role` hosta odmítne větou, databáze také (`account_guest_ck`).

Boti hostům ustupují jako ostatním lidem.

## Místo pro začátečníky

Všichni začínají v Lipovci a tvorů do druhé úrovně je kolem něj 64. Změřeno 27. 12. 2026 v `tools/sim-runner` (`crowd.ts`: skutečný obsah, 3 seedy, 10 minut, vedle osmi botů, kteří tam smějí
lovit naráz). „Čekání“ = od vlastního zabití k první ráně dalšímu tvorovi, kterého dorazí sám; bez odpočinku a pauz.

| Kdo                            | Lovec bez pauz: průměr / medián / 90 % | Člověk (2 až 6 s mezi souboji): průměr / medián / 90 % |
| ------------------------------ | -------------------------------------- | ------------------------------------------------------ |
| sám                            | 1,6 / 1,3 / 2,9 s                      | 0,6 / 0,4 / 0,9 s                                      |
| 10 naráz a 8 botů              | 3,7 / 2,3 / 7,1 s                      | 1,7 / 0,7 / 3,9 s                                      |
| 20 naráz a 8 botů              | 6,1 / 3,8 / 12,9 s                     | 3,3 / 1,5 / 7,5 s                                      |
| 20 během deseti minut a 8 botů | 3,3 / 2,0 / 5,7 s                      | 2,0 / 1,0 / 4,6 s                                      |

Pravidlo návrhu znělo: čeká-li začátečník ve dvaceti víc než dvakrát déle než sám, je výchozí počet 10. Přijdou-li všichni naráz, čeká čtyřikrát až šestkrát déle, **proto `GUESTS_MAX` = 10**. Poctivě: ani deset pravidlo
nesplní (2,3× až 2,8×), jenže „déle“ jsou pořád necelé čtyři vteřiny. Příběh to skoro nepozná: 1. kapitola trvá jednomu 6 minut, deseti naráz 7 a dvaceti 8
(`sim:run --scenario quests --walkers N`). Dvacet je tedy hratelné, kdo chce, nastaví `GUESTS_MAX=20`. Na deset hostů dohlíží `guest-crowd.test.ts`.

## Metriky

`ronnage_guests` (nastavuje poll moderace), `ronnage_guests_kept`, `ronnage_guest_starts_total{result}`, `ronnage_guest_refused_total{reason=full|closed|idle}`,
`ronnage_guest_accounts_total{step}`, `ronnage_housekeeping_deleted_total{kind="guest"|"guest_claim"}`. V Grafaně řádek „Hosté (G1)“. Hodně `address` u nových hostů znamená, že všichni
přicházejí s jednou adresou (proxy) a limit na adresu škodí všem. Nikdy jméno, id ani adresa.

## Kdo mění něco vedle

- Ptej se `kind === 'player'`, nikdy `kind !== 'bot'`.
- Nová tabulka se sloupcem účtu nebo postavy potřebuje `ON DELETE CASCADE`, jinak host nezmizí celý.
- Nový způsob, jak zapsat řádky knihy zadarmo, patří i do rozpočtu hostů (`onMutationRequested`).
- Slova v `content/guests.yaml` se jen přidávají na konec. Koho by smazané slovo připravilo o dané jméno, ten by pod ním začal mluvit.

## Testy

`guest-door.test.ts` (dveře samy), `zone-room-guests.test.ts` (místnost přes skutečná spojení), `zone-room-guest-turn.db.test.ts` (jeden host od úkolu a truhly po vlastní jméno, v paměti i v PostgreSQL), záznam `zone-trace-guests.test.ts`, `zone-inventory-chain.test.ts` (rozpočet),
`chat-service.test.ts` (šepot), `moderation.db.test.ts` (`joinProfile` a `guest_control` v PostgreSQL), `guest-*.test.ts` (API a úložiště), `guest-crowd.test.ts` v `tools/sim-runner`.
