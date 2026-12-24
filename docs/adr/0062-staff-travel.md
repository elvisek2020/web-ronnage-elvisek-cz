# ADR 0062: Přesun správce ke kameni z atlasu

- Stav: přijato (M4.17, 23. 12. 2026)
- Souvisí: [ADR 0024](0024-roles-moderation.md), [ADR 0040](0040-waystones-discovery.md), [ADR 0061](0061-maps-for-looking.md)

## Kontext

Kdo hru zkouší nebo řeší hlášení, potřebuje být hned na druhém konci světa. `teleport_to` umí jen k jiné postavě
a cestovní kameny chtějí objevený kámen, klid, sesílání a nabíjení.

## Rozhodnutí

1. Nový `gm_command travel {zoneId, waystone}` pro gm i admin, jen pro **vlastní** postavu: ke kterémukoli kameni, i neobjevenému,
   odkudkoli, i z boje, bez sesílání a nabíjení. Super režim k tomu není potřeba.
2. Platí pravidla všech příkazů správy: role a ban z databáze, řádek `gm_audit` **před** účinkem, hráč dostane `forbidden` bez
   záznamu. Odmítnutí po kontrole role (`travel_unknown`, `travel_unavailable`, `travel_dead`) se zapíše s `applied: false`.
3. Účinek je důvěryhodný příkaz simulace `travel.jump` v modulu `travel`, ne `gm.teleport`: přistává na stejném kruhu
   kolem kamene jako běžná cesta (jedna společná funkce), takže nikdy ve zdi ani v kameni.
4. Mrtvá postava se nepřesune, jinak by šlo obejít oživení.
5. Kámen, u kterého správce přistane, se objeví běžným skenem, jako by k němu došel.

## Důsledky

- Běžná cesta kamenem se nemění a správce ji dál zkouší na panelu u kamene.
- `zoneId` je v příkazu kvůli budoucím zónám; dnes jiná zóna než ta z roomu znamená `travel_unknown`.
- Přesun nenastaví nabíjení ani nesmaže to běžící.

## Dodatek 24. 12. 2026: všechny postavy na atlasu správce

Přání majitele: hráči by se mohli ukazovat na mapě, správcům určitě. Rozhodnutí:

1. Celou zónu vidí **jen gm a admin**. Hráč nedostane nic nového, ani po síti: mapa všech hráčů by byla nástroj k pronásledování.
   Společníci budoucí družiny jsou jiná věc a přijdou s ní.
2. `gm_command map_watch {on}` platí jako každý příkaz správy: role a ban z databáze, audit napřed. Jeden řádek auditu za otevření mapy,
   zavření ho nemá (nic neukazuje).
3. Server posílá `gm_map` jen tomu, kdo se dívá, a jen po dobu otevřeného atlasu: jméno, úroveň, celé metry, mrtvý, bot. Nikdy účet ani e-mail.
4. Značky jsou jen na dívání: klik na ně nic nedělá, ani v super režimu. K postavě se správce přesune ve „Správě hry“.
