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
