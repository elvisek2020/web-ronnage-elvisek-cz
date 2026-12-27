# ADR 0098: Host je účet bez hesla

- Stav: přijato (G1 „Hrát jako host“, 27. 12. 2026)
- Souvisí: [ADR 0005](0005-auth-sessions.md) (relace), [ADR 0011](0011-email-verification.md) (ověření e-mailu, výjimka z bodu 9),
  [ADR 0018](0018-password-reset.md) (obnova hesla), [ADR 0024](0024-roles-moderation.md) (moderace), [ADR 0027](0027-inventory-ledger.md) (účetní kniha),
  [ADR 0042](0042-character-deletion.md) (mazání postav), [ADR 0064](0064-server-bots.md) (druh účtu), [G1](../milestones/G1.md)

## Kontext

Kdo přijde poprvé, musí dnes vymyslet heslo, najít e-mail a kliknout na odkaz, než uvidí svět. Vlastník chce hrát hned, postup ukládat bezpečně a registraci
nabídnout až potom, z nabídky ve hře. Postup v prohlížeči by server musel věřit, a host jen v paměti by o všechno přišel.

## Rozhodnutí

1. **Host je obyčejný účet s jednou postavou**, jen má `account.kind = 'guest'`, žádné heslo, žádnou roli a místo e-mailu zástupný text. Hlídá to i databáze
   (`account_guest_ck`). Ukládá ho tentýž kód jako hráče, takže výpadky, údržba, truhly, umlčení i ban platí bez jediné výjimky.
2. **Z hosta se stane hráč klikem v e-mailu a je to pořád tentýž řádek.** Id účtu ani postavy se nemění, proto se nic nepřesouvá, nekopíruje ani neslučuje. Do
   kliknutí se na účtu nemění nic: adresu a otisk hesla nese sám odkaz (`email_verification_token.claim_*`), takže starší odkaz nikdy nepotvrdí novější adresu.
3. **Klíčem hosta je dnešní cookie a u hosta se nestřídá**, jen se prodlužuje (`SessionRepository.extend`). Hráč se po ztracené odpovědi serveru přihlásí znovu, host by přišel
   o všechno. Jakmile má heslo, klíč se střídá jako u ostatních. Odhlásit hosta smí jen jeho vlastní tlačítko.
4. **Co host nesmí, je zavřené samo.** `requireBearer` mu odpoví `403 guest_not_allowed`, dokud trasa neřekne `guests: 'allow'`. Trasa napsaná příště je tedy zavřená.
5. **Host nepíše.** Nemluví, nešeptá, nehlásí a jméno dostane ze seznamu (`HostTichýRys`). Takové jméno znamená „neumí odpovědět“, ať patří komukoli: postava s ním mlčí i
   potom, co se z hosta stal hráč, dokud si nevybere vlastní. Slova se do seznamu jen přidávají.
6. **Host zmizí se svým klíčem**, 30 dní po poslední návštěvě, na první úrovni po třech dnech. Je to první skutečné mazání účtů v projektu, proto `kind = 'guest'` stojí
   přímo v mazacím příkazu a ne jen v kódu kolem.
7. **Účetní kniha se nemaže ani kvůli hostům.** Řádky smazaného hosta zůstanou, nikoho neprozradí. Růst drží společný rozpočet řádků zadarmo a počet nových hostů za den.
8. **Všechno má strop:** hostů ve světě (`GUESTS_MAX`), nových za den z jedné adresy i dohromady (`GUESTS_PER_DAY`), uložených (`kept_max`). Dveře zavře správa přímo ve hře.

## Důsledky

- **Výjimka z ADR 0011, bodu 9:** do světa se poprvé dostane někdo bez potvrzené adresy, a to i na produkci. Není to zadní vrátka k účtu hráče: host žádnou adresu netvrdí, nic
  neposílá ostatním a účtem se stane jen potvrzeným odkazem. Účet hráče bez potvrzené adresy dál nesmí nic.
- Kdo smaže data prohlížeče, o hosta přijde a nevrátí mu ho nikdo, ani správa. Hra to říká předem.
- Protokol 11, formát obsahu 13 i nastavení 8 zůstávají, všechno jen přibývá. Migrace `0024` přidává; starší server má hosta za účet s nepotvrzenou adresou a odmítne ho 4007.
- **Nová tabulka se sloupcem účtu nebo postavy musí mít cizí klíč s `ON DELETE CASCADE`**, nebo důvod, proč po hostovi zůstane.
- Kdo se ptá „je to hráč?“, nesmí se ptát „není to bot?“: druhy účtu jsou tři.

## Zamítnuto

- **Postup v prohlížeči:** server by mu musel věřit.
- **Host jen v paměti serveru:** po restartu nebo zavřené kartě by přišel o všechno a při registraci by se musel přesouvat.
- **Přenos postavy na už existující účet:** naráží na strop tří postav a společnou truhlu, potřebuje vlastní návrh.
- **Zápis adresy do účtu hned při registraci:** překlep by zabral cizí adresu a postavu zamkl.
- **Střídání klíče i u hosta:** jediná ztracená odpověď serveru by stála postavu.
- **Omezený chat pro hosty:** hlídat anonymní psaní by stálo víc než celý zbytek.
