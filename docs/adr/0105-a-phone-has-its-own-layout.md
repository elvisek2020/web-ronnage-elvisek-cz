# ADR 0105: Telefon má vlastní rozložení a hraje se naležato

- Stav: přijato (30. 12. 2026), hotovo pro vydání 31. 12. 2026
- Souvisí: ADR 0087 (dotykový režim), [client-phone.md](../modules/client-phone.md)

## Kontext

Rozložení pro prsty (ADR 0087) počítá s tabletem, nejméně s 612 body výšky. iPhone naležato má v Safari 326 až 376 bodů a části obrazovky ležely přes sebe: páčka přes nabídku,
dovednosti mimo stránku, okna vysoká 180 bodů. Hra byla nehratelná.

Zvažovali jsme lištu dole (A), kruhy pod palcem bez lišty (B) a hru na výšku (C).

## Rozhodnutí

1. **Podoba B.** Majitel: raději víc prostoru pro pohled než pro ovládání. Celá lišta je za jedním tlačítkem.
2. **Jen naležato.** Na výšku se ve světě ukáže výzva k otočení, kde to prohlížeč umí, otočí se stránka sama. Výzva platí i pro tablet, na který se rozložení telefonu jinak nevztahuje.
3. **Vlastní stav stránky** `html.is-phone` podle obrazovky zařízení a vlastní styly načtené jako poslední. Tablet a počítač se nemění ani o bod.
4. Díly se nevyrábějí podruhé: telefon přesouvá a ukazuje tytéž prvky, vlastní má jen zásuvku, vnější oblouk a výzvu k otočení.

## Důsledky

- Nový díl obrazovky světa potřebuje místo i na telefonu.
- Rozměry prvků jsou pevné, volba velikosti rozhraní z účtu tu neplatí.
