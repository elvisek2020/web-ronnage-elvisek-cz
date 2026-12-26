# ADR 0091: Portály uvnitř zóny

- Stav: přijato (R2.4, 26. 12. 2026)
- Souvisí: [ADR 0040](0040-waystones-discovery.md) (cestovní kameny), [ADR 0051](0051-quests.md), [R2 §24.1](../milestones/R2.md), modul [`travel`](../modules/travel.md)

## Kontext

Na vrchol Černé Hlásky se nedá dojít. Z každého jiného kamene by se dalo jet rovnou nahoru, cestovní kámen
by měl nabíjení a otevřel by se objevením, ne příběhem.

## Rozhodnutí

1. **Portál má jeden směr:** `zone.portals[] {id, at, use_radius_m, arrive, channel_s, requires?}`. Cesta zpátky je další portál.
2. **Sesílání kamene s jiným koncem:** tentýž `TravelChannel`, tatáž přerušení, žádné nabíjení, dopad přesně na `arrive` (`teleport` s důvodem `jump`).
3. **Bránu drží úkol** (`requires.quest`): zavřeno, dokud ho postava nevzala, otevřeno, dokud běží, a napořád po něm. Modul `quests` odpovídá přes `registerPortalGate`,
   protože `travel` stojí pod ním. Nenačtený deník neotevře nic.
4. **Dolů se vždy smí.** `content:check` hlídá, že z místa, odkud se nedá odejít, vede portál bez `requires`.
5. **Botům serveru je zavřeno všude**, i dolů: nahoře nemají co dělat.
6. Zprávy kamene (`travel_state` s `portal: true`, `travel_rejected`), nový je jen záměr `portal_use`.

## Důsledky

- Záplavy, které se ptají „dostane se tam vůbec někdo?“, začínají i v místech dopadu (`floodStartsOf`); „dojde se tam?“ začíná dál jen u startu.
- Pěšky se k cíli na druhé straně nedojde, proto na něj sledované úkoly, kompas i mapy ukazují přes portál. Zem za portálem potřebuje vlastní oblast (`hlaska_top`), která ji
  drží celou a nic víc.
- V boji portál nepustí, stejně jako kámen. Ze souboje na vrcholu se odchází okrajem arény, nebo až chvíli nikdo nikoho nezasáhne.
- Přechod mezi zónami může tentýž tvar rozšířit o `to: {zone}`.

## Zamítnuto

- **Další cestovní kámen:** kameny se objevují chůzí a jezdí se mezi nimi navzájem, tenhle by se otevíral příběhem a vedl jen na jedno místo.
- **Brána v `travel` podle čísla kapitoly:** druhá pravda o úkolech.
