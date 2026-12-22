# ADR 0032: Lišta akcí uložená na serveru (M7)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Upřesňuje:** ADR [0013](0013-client-shell-settings-audio.md) (nastavení klienta
  v `localStorage`), dávku M4.8.1 (pevná lišta pěti pozic, [M4.8](../milestones/M4.8.md))
- **Související:** ADR [0031](0031-skills-effects.md) (dovednosti),
  [docs/milestones/M7.md](../milestones/M7.md)

## Kontext

Přijetí M7 z roadmapy: „lišta přežije přihlášení na jiném počítači“. Lišta z M4.8.1 má pevně
útok, sednutí a tři prázdné pozice. Nastavení klienta (klávesy, hlasitost) žije v `localStorage`
a je vázané na prohlížeč, takže lišta tam být nemůže. Roadmapa původně počítala s lištou 12 + 12
pozic, rozhraní M4.8.1 má mezi koulemi místo na pět.

## Rozhodnutí

1. **Lišta patří postavě a žije v databázi:** tabulka `character_hotbar (character_id, slot,
type, ref, updated_at)`, primární klíč `(character_id, slot)`, cizí klíč na `character`
   s `ON DELETE CASCADE`, kontroly `slot` 0–11 a `type in ('action', 'skill', 'empty')`
   (migrace `0009_m7_character_hotbar`). Řádky se nemění na místě, celá lišta se zapisuje
   najednou (smazat a vložit v jedné transakci), proto bez `version`.
2. **Výchozí lišta se neukládá.** Postava bez řádků má výchozí lištu: pozice 1 útok, 2 sednutí,
   3–5 první tři dovednosti třídy ze seznamu `skills` (i ty, které se postava teprve naučí;
   klient je ukáže zamčené s úrovní). První změna zapíše všechny pozice, vyprázdněná pozice je
   řádek `empty`. „Výchozí“ a „vyprázdněná“ se tak nepletou a nové postavy nepotřebují zápis.
3. **Počet pozic je v obsahu** (`balance.skills.hotbar_slots`, 5) v mezích
   `HOTBAR_SLOT_BOUNDS` (2–5, oprava z revize architecture-4): horní mez je počet kláves pozic,
   které klient má (`hotbar_1`…`hotbar_5` s popisky `ui.skills.action_hotbar_<n>`, test klienta
   obojí svazuje). Víc pozic znamená nejdřív přidat klávesy a popisky v kódu. Protokol unese až
   12 (`SKILL_PROTOCOL_LIMITS.maxHotbarSlots`), content-build hlídá menší z obou mezí. Druhá řada a stránky (12 + 12
   z roadmapy) jsou pozdější rozšíření bez změny tabulky (slot do 11, případně nová kontrola).
4. **Protokol:** C→S `hotbar_set {slot, entry | null}` (pozice od 0, `entry` je
   `{type: 'action', id: 'attack' | 'sit'}` nebo `{type: 'skill', id}`), limit 4/s. Server ověří
   pozici, existenci dovednosti a její příslušnost ke třídě (úroveň ne), zapíše celou lištu a teprve
   po úspěšném zápisu odpoví celou lištou `hotbar {slots}`. Chyba zápisu = `hotbar_rejected
unavailable` a lišta v paměti zůstane, jak byla. `hotbar` přijde také po vstupu, převzetí
   postavy a obnovení spojení. Lišta není herní logika: obsluhuje ji místnost (služba lišty
   a repozitář), simulace o ní neví.
5. **Načtení** proběhne při vstupu spolu se záznamem postavy. Selhání čtení vstup neodmítne:
   postava dostane výchozí lištu a chyba se zaloguje (lišta je pohodlí, ne stav postavy).
6. **Změna obsahu se nepromítá do databáze.** Dovednost, kterou třída v novém obsahu už nemá,
   se při čtení zobrazí jako prázdná pozice, řádek zůstane (návrat dovednosti ji obnoví). Id
   dovedností se proto mažou a přejmenovávají stejně opatrně jako id vzhledu.
7. **Klávesy** pozic jsou v registru kláves (`hotbar_1`–`hotbar_5`, výchozí 1–5) a patří
   prohlížeči jako ostatní klávesy. `F` (útok) a `V` (sednutí) fungují dál nezávisle na liště.

## Důsledky

- Lišta přežije přihlášení na jiném počítači i vymazání prohlížeče.
- Každé přetažení je jeden zápis do databáze (nejvýš 4/s na hráče, celá lišta má 5 řádků).
- Další typy položek (předměty z M5, emoty) přidají novou hodnotu `type` (migrace kontroly)
  a člena unie `HotbarEntrySchema`.
