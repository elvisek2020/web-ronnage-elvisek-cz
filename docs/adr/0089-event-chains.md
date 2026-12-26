# ADR 0089: Řetěz událostí a jeho paměť

- Stav: přijato (R2.3, 26. 12. 2026)
- Souvisí: [ADR 0033](0033-events-lite.md) (nájezd a násobek zkušeností), [ADR 0027](0027-inventory-ledger.md) (odměna právě jednou),
  [ADR 0051](0051-quests.md) (předměty ve světě, zakázky), [R2 část R2.3](../milestones/R2.md), modul [`events`](../modules/events.md)

## Kontext

Nájezd na Lipovec má vlny, jeden konec a hodinu v kalendáři. Popeláři mají přijít tam, kde někdo je, a co hráči udělají nebo nechají být, má rozhodnout, co
přijde dál a co po nich zůstane. Taková událost trvá půl hodiny a její stopa skoro hodinu. Server se mezitím může restartovat a odměna se nesmí vyplatit
dvakrát.

## Rozhodnutí

1. **Řetěz je graf kroků v obsahu** (`events.chains`). Krok jednoho ze tří druhů (`douse`, `hunt`, `defend`) po výhře i prohře řekne, co je dál: jiný krok,
   dozvuk, nebo jen pauza. Kruh obsah odmítne, takže řetěz vždycky skončí.
2. **Krok je běh jako nájezd.** Modul `events` má místa `invasion` a `chain`; příspěvek, odměny, tvorové i vlny jsou jeden kód. Obojí smí běžet zároveň.
3. **Začíná přítomností, ne hodinami.** Prázdnému serveru nikdo nehraje. Zakázka zkrátí pauzu, postavě jednou za den.
4. **Dá se zahrát sám.** Počet tvorů roste s těmi, kdo jsou na místě na začátku kroku nebo vlny; kdo odejde, nikomu nic nezhorší. Jeden uhašený oheň je celý podíl.
5. **Prohra platí část odměny** a nic nebere: dozvuk nezavře obchod ani nezdraží.
6. **Paměť je jeden řádek na řetěz** (`event_chain`), nejdřív zápis a potom odměna: krok skončí → `events.chain_changed` → databáze → `events.chain_saved` →
   odměna a další krok. Pád před zápisem krok zopakuje a nikdo zaplacen nebyl, pád po něm stojí odměnu, nikdy se neplatí dvakrát. Bez odpovědi se po deseti
   vteřinách jde dál v paměti a log to řekne.
7. **Po restartu začíná krok znovu**, s ohlášením a teprve když u něj někdo je. Tvorové ani podíly se neukládají. Po víc než půl hodině řetěz odpočívá.
8. **Oheň hasí zpráva `quest_use`.** Sesílání u věci ve světě i vše, co ho přeruší, už umí modul `quests`; `events` mu jen řekne, kterou věc teď jde použít.

## Důsledky

- `events` je pořád před `quests`, `quests` ho nově zná (věci kroku, cíl `event`, zkrácení pauzy). `npc` o řetězech slyší podle jména události, jako o nájezdu.
- Server před R2.3 bere každý otevřený řádek `event_run`, který není nájezd, za ruční násobek zkušeností. Řádky druhu `chain` proto mají `ends_at` = `started_at`:
  starší server je hned zavře.
- Kdo na konci kroku ve hře není, dostane odměnu po návratu, ale cíl zakázky se mu nezapočítá (jako u zabití).
- Nový druh kroku je kód, nový řetěz jen YAML a texty.

## Zamítnuto

- **Odměna hned a zápis za ní:** pád mezi nimi by zaplatil dvakrát.
- **Uložený postup kroku** (ohně, tvorové, podíly): mnoho zápisů kvůli pár minutám hry.
- **Vlastní zpráva pro hašení:** druhé sesílání se stejnými pravidly na třech místech.
- **Rozvrh podle hodin:** v půl osmé by ohně hořely i bez jediného hráče v pustině.
