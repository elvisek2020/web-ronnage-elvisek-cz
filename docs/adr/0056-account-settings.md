# ADR 0056: Nastavení patří k účtu – po částech, vyhrává novější změna

- **Stav:** přijato
- **Datum:** 2026-12-23
- **Navazuje na:** ADR [0005](0005-auth-sessions.md) (relace), [0013](0013-client-shell-settings-audio.md)
  (nastavení v prohlížeči), [0042](0042-character-deletion.md) (mazání postav)
- **Popis:** [docs/modules/client-account-settings.md](../modules/client-account-settings.md), drát a tabulka
  v [docs/CONTRACTS.md](../CONTRACTS.md), zadání [docs/milestones/M4.16.md](../milestones/M4.16.md) §9

## Kontext

Vlastník hraje v Safari a v aplikaci, tedy ve dvou prohlížečích, a každý si pamatoval svoje: klávesy, chat, průvodce,
špendlík i prozkoumanou mapu. Server o nastavení nevěděl nic.

## Rozhodnutí

1. **Jednotkou je část** (`controls`, `camera`, `view`, `chat`; na postavu `tutorial`, `tracking`, `pins`, `fog`).
   K účtu patří, co patří člověku. V zařízení zůstává, co patří jemu: kvalita grafiky, celá obrazovka, velikost
   rozhraní, hlasitosti a monitor výkonu.
2. **Moduly nastavení se nemění.** Dál čtou a píšou `localStorage` a o účtu nevědí. Vedle nich stojí
   vrstva, která slyší jejich zápisy a mluví se serverem. Bez přihlášení a bez spojení je proto všechno jako dřív.
3. **Vyhrává novější změna části.** Zařízení posílá, **jak je změna stará**, ne kolik je hodin, takže špatně
   nastavené hodiny nevadí. Prozkoumaná mapa se nepřepisuje, ale **sjednocuje**.
4. **Změna z doby před prvním porovnáním s účtem nemá čas a nikdy nevyhraje** nad tím, co už účet má. Nové
   zařízení tak převezme stav účtu, i když v něm někdo hrál dřív bez účtu nebo svět stihl zapsat čerstvého
   průvodce dřív, než přišla odpověď.
5. **Vyšší `format` se nikdy nepřepíše nižším**, ani na serveru, ani v klientovi: starší klient takovou část
   nechá být (`frozen`) a hraje s místní kopií. Nové pole uvnitř části proto znamená vyšší číslo v
   `SECTION_FORMATS`.
6. **Dva účty v jednom prohlížeči se nemíchají**, ani ve dvou kartách naráz: místní kopie patří tomu, kdo se
   přihlásil naposled, karta toho druhého si drží nastavení jen pro sebe, změny si odkládá pod svůj účet a neposílá
   nic, dokud se její hráč nevrátí do výběru postavy. Při střídání se kopie účtu odloží stranou a příští přihlášení ji
   vrátí. Změna udělaná po odhlášení platí tomu, kdo hrál naposledy, jen když se zase přihlásí on.
7. **Server obsahu nerozumí** (kromě sjednocení mapy): hlídá velikost, tvar obálky a počet požadavků. Data čte a po
   polích zachraňuje klient. Do logu nejde nic z obsahu.

## Zvažované možnosti

| Možnost                            | Proč ne                                                                 |
| ---------------------------------- | ----------------------------------------------------------------------- |
| jeden záznam se vším               | změna hlasitosti chatu na jednom zařízení by zahodila klávesy z druhého |
| pole po poli s vlastním časem      | desítky časů kvůli souběhu, který u jednoho hráče skoro nenastane       |
| přes herní spojení místo HTTP      | nastavení se mění i na úvodní obrazovce, kde žádné není                 |
| server zná tvar a kontroluje obsah | každá změna nastavení by potřebovala nasadit server i klienta naráz     |

## Důsledky

- Vstup do světa čeká na první načtení nejvýš 1,5 s; co přijde později, použije se při příštím vstupu.
- Co hráč změní na druhém zařízení během hry, uvidí po návratu do výběru postavy nebo po přihlášení.
- Dvě karty téhož hráče se sledují navzájem a zapisují jen to, co v nich hráč změnil. Bez toho by změna hlasitosti
  ve staré kartě vrátila staré klávesy na všechna zařízení.
- Kdo vstoupí do světa dřív, než účet odpověděl, hraje s kopií v zařízení. Co svět zatím zapíše sám (průvodce,
  sledované úkoly, špendlíky), nepřebije změnu odjinud; průvodci se sjednotí.
- Smazání postavy maže její části na serveru a při příštím seznamu postav i v prohlížeči.
