# ADR 0088: Útoky ohlášené na zemi

- Stav: přijato (R2.1, 25. 12. 2026)
- Souvisí: [ADR 0070](0070-ground-that-hurts.md) (země, která bolí), [ADR 0031](0031-skills-effects.md) (dovednosti), [ADR 0082](0082-feature-hosts.md),
  [R2 §2](../milestones/R2.md), modul [`marks`](../modules/marks.md)

## Kontext

Silný tvor se dosud od slabého lišil jen čísly. Má umět ránu, která se předem ohlásí a dá se jí uhnout. Hráč se zpožděním 200 ms, na dotykové
obrazovce i ten, kdo si všimne pozdě, ji musí stihnout. ADR 0070 s útoky na zem počítal: „stejné popálení s jiným zdrojem doteku“.

## Rozhodnutí

1. **Plocha leží a nehne se.** Vznikne se začátkem sesílání, na jeho konci zasáhne každého z druhé strany, jehož střed je uvnitř. Na cíl ani dosah se
   na konci neptá: první cíl mohl utéct nebo zemřít, a stojí v ní někdo jiný.
2. **Je to dovednost s blokem `ground`**, ne nový druh útoku. Sesílání, přebíjení, zrušení i účinky už existují.
3. **Rána a hořící plocha jsou dvě věci.** Rána je boj (modul `marks`: hodiny boje, zámek běhu, zásluha), plocha, která po ní zůstane, není (modul
   `hazards`: popálení jako na `ember`, ničí zásluha).
4. **Kdo plochu vidí, stihne odejít.** Nejkratší varování = síť + tick + reakce + rezerva + nejdelší cesta ven ÷ rychlost chůze (boj zamyká běh). Kratší
   odmítne `content:check`. Posuzuje se tvar o 0,3 m menší než nakreslený.
5. **Komu cestu ven zavírá zeď, tomu tvor plochu nepoloží** a udeří obyčejně. Totéž, když ho ještě drží jiná plocha. Dívá se jednou, při začátku.
6. **Ušetřený je ten, kdo nemohl jednat** kdykoli během plnění, ne jen na jeho konci: pavučina, příchod, výpadek spojení. Kdo po návratu znovu udeří, ten už
   jednat může a další plochy pro něj platí. Tvorové takovou milost nemají.
7. **Žádný tvor hráče nezpomalí** a pavučina s plochou nikdy nepatří jednomu tvorovi. Obojí hlídá obsah.
8. **Plocha i hořící zem jsou entity s pozicí.** Kdo je vidí, řekne oblast zájmu, kterou už máme: zpráva odejde při vzniku, při příchodu na dohled
   a po každém `self`. Stav Schema se nemění.
9. **Rozhoduje jen simulace.** Klient kreslí a varuje stejnou funkcí z `@ronnage/shared`, na bit stejně počítat nemusí.

## Důsledky

- Tvor smí sesílat, ale jen plochu nebo to, co půjde přerušit. Kdo sesílá, nemá auto-útok; `ai` to dřív brala jako ztraceného nepřítele a šla by domů.
- Rána z plochy nemine a není kritická, tři hody na každý cíl se ale táhnou dál, aby proud náhody nezávisel na druhu rány.
- Mezi zdmi tvor plochy pokládá méně často. Hledání se raději splete o decimetry ve prospěch hráče.
- Cestu klikem plochy neohýbají, žijí jen pár vteřin.

## Zamítnuto

- **Plocha, která jde za hráčem:** se zpožděním 200 ms nikdo nepozná, kde se zastaví.
- **Rána přes `hazards`:** nebyla by to rána tvora (žádný boj, žádná zásluha) a pálila by opakovaně.
- **Uhnutí jako náhoda nebo vlastnost výbavy:** o úskoku má rozhodnout hráč.
- **Ruční seznam, kdo plochu vidí,** vedle oblasti zájmu: druhá pravda o tomtéž.
