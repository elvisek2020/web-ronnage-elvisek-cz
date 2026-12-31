# ADR 0106: Admin vidí účty, a jen tady smí adresa ven

- Stav: přijato (U1 „Uživatelé“, 31. 12. 2026, na přání majitele)
- Mění: větu „nikdy e-mail“ z ADR [0024](0024-roles-moderation.md), [0037](0037-admin-menu.md) a [0045](0045-admin-tools-ban-bug-inbox.md), a to na jediném místě
- Souvisí: [ADR 0098](0098-a-guest-is-an-account-without-a-password.md) (hosté), [ADR 0064](0064-server-bots.md) (boti), specifikace [U1](../milestones/U1.md), modul [gm.md](../modules/gm.md)

## Kontext

Majitel chce ve „Správě hry“ vidět, kdo hru hraje: e-mail, poslední přihlášení, postavy s úrovní a co mají v batohu a v truhlách, i hosty. Dosud server e-mail nikomu dalšímu neřekl, ani správě: nahlášení, zákaz hry i hledání
hráče vystačí s postavou a osmi znaky id účtu. Bez adresy se ale nedá odpovědět na nejčastější otázku „napsal mi někdo, že se nemůže přihlásit, kdo to je?“ a majitel musel do databáze.

## Rozhodnutí

1. **Adresu dostane jen role `admin`, jen ve zprávách `gm_accounts` a `gm_account`, a jen ten, kdo se zeptal.** `gm` dostane `admin_only`: k jeho práci (klid v chatu) adresa není potřeba. Všude jinde platí „nikdy e-mail“ dál.
2. **Role se čte z databáze u každého dotazu a audit se píše napřed.** Každé nahlédnutí má řádek: kdo a na který účet. Nepovede-li se řádek zapsat, nic se nepřečte. Kdo o roli přijde, než databáze odpoví, a místnost to už ví, odpověď nedostane.
3. **Adresa ani hledaný text nejde do auditu, logu, metrik, `gm_result` ani chatu.** Hledaný text sám bývá adresa, proto audit říká jen, že se hledalo. Parametry auditu proto nevznikají z celého příkazu (`accountsAuditParams`).
4. **Zástupná adresa hosta neodejde nikdy** a nedá se podle ní ani hledat. Bot není člověk: není v seznamu, podle jména ani podle id.
5. **Jen se čte.** Vlastní úložiště v jedné transakci jen pro čtení, bez zámků (`FOR UPDATE`), s časem, po kterém dotaz ukončí sama databáze, a vždy jen jeden dotaz naráz. Zákaz hry, umlčení a ostatní jdou dál dosavadními příkazy.
6. **Bez migrace.** Poslední přihlášení se pozná z relací. Neukládá se nový údaj o lidech a po vypršení klíče ho server zase zapomene.

## Důsledky

- Kdo získá účet admina, vidí adresy všech hráčů. Dřív je neviděl. Role `admin` se dál dává jen z CLI a má ji mít co nejméně lidí.
- Snímek obrazovky ani nahrávka této záložky nepatří nikam ven; obrázky do dokumentace se dělají z vymyšlených lidí.
- Nová zpráva s adresou jinde je nové rozhodnutí, ne nový řádek v protokolu.

## Zamítnuto

- **Adresa zkrácená na `a…@seznam.cz`:** nepomůže najít člověka, který píše, a hledání by ji stejně prozradilo.
- **Sloupec `last_login_at`:** migrace a zápis při každém přihlášení kvůli údaji, který v relacích už je.
- **Trasa v HTTP API:** panel mluví se serverem přes `gm_command`, kde už role, audit a omezení tempa jsou.
- **Mazání a úpravy účtů odtud:** hosty uklízí jejich klíč (ADR 0098), hráči si postavy mažou sami.
