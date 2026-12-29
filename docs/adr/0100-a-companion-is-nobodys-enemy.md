# ADR 0100: Společník není ničí nepřítel

- Stav: přijato (D2 „Toník“, základ 27. 12. 2026, vzhůru od sloučení s družinou 28. 12. 2026); od 29. 12. 2026 hází příteli i jídlo, které léčí ([ADR 0104](0104-one-helper-at-a-time.md))
- Souvisí: [ADR 0035](0035-auto-loot-short-drops.md) (automatické sbírání), [ADR 0064](0064-server-bots.md) (boti), [ADR 0085](0085-people-of-the-road-and-the-watch.md) (lidé, kteří chodí),
  [ADR 0086](0086-voices.md) (hlasy), [ADR 0090](0090-private-fights.md) (soukromý souboj), [ADR 0099](0099-a-bond-without-a-leader.md) (družina), [D2](../milestones/D2.md)

## Kontext

Kdo hraje sám, nemá s kým jít. Měření nad skutečnou simulací ukázalo, že každý, kdo vedle mága bije nebo za něj bere rány, mu zlepší hodinu lovu o 17 až 106 %. Povolených je 15 %. Bojující pomocník
by tedy znovu otevřel rovnováhu všech lovišť, strážce, řetězů i větví, které jsou měřené pro jednoho opatrného hráče. Bot serveru by musel obrátit nejméně šest vlastních pravidel (ustupuje hráčům, nebere
vzácné tvory, nechodí k Popelářům) a byl by to cizí člověk se jménem hráče.

## Rozhodnutí

1. **Společník je člověk z příběhu, který nebije.** Mluví, varuje, jednou za minutu hodí kamínek a přinese, co leží kolem. Nemá zdraví ani stranu, nikdo ho nemůže zasáhnout a nikdo ho nemusí zachraňovat.
2. **Není to `Mob`.** Má vlastní entitu, kterou nezná stav místnosti, počítadlo tvorů, `Tab`, výběr cíle ani boti. Kdo příště projde „všechny tvory“, nemusí na něj myslet.
3. **Vidí ho jen jeho přítel** (`Private`, zprávy jen vlastníkovi). V každém světě je tak jeden: pro ostatní sedí doma, pro přítele tam není. Pole ve Schema nemá.
4. **Nic nevlastní.** Co přinese, je hned v batohu přítele toutéž transakcí jako automatické sbírání, a bere jen kořist, která příteli patří.
5. **Kamínek není rána, zásluha ani ochromení.** Obyčejného tvora na chvíli zastaví, silného nikdy, a žádný zdroj účinku se neuvádí. Pravidla, která na ochromení čekají (dorážecí rána, vrácené přebíjení, odpočinek po přerušení), o něm nevědí: jinak by pomáhal zabíjet, a to i cizím.
6. **Co říká, vybírá klient.** Po drátě jde jen kde je a co dělá; žádný text, nic k filtrování a nic k ukládání.
7. **Celý spí v jednom souboru** (`content/companions/tonik.yaml`). Člověk, rozhovor, místo i úkol se do ostatního obsahu dostanou, až když je vzhůru. Žádný modul se proto neptá, jestli se některý člověk „počítá“.
8. **S druhým hráčem jde domů.** Dva si vystačí. O družině ví jediné: kolik členů svazku je právě ve hře (`registerCompany`).

## Důsledky

- Protokol 11, formát obsahu 13 i nastavení 8 zůstávají, databáze se nemění. Uložený je jen hotový úkol.
- Hrací kamarád vedle tebe Toníka neuvidí. Vrátit to jde: vlastní mapa ve Schema a řádek v projekci místnosti.
- Na jeho cestu se hledá ze stejného rozpočtu zóny jako na cesty hráčů, proto hledá zřídka a krátce a naráz jich smí být na cestě nejvýš osm.
- **Druhý způsob pomoci (léčení, štít, provokace) je nový návrh, ne nový řádek v YAML.** Léčení ho dostalo: [ADR 0104](0104-one-helper-at-a-time.md).
- Bez nahraného hlasu: stačí slova nad hlavou. Portrét dostal 28. 12. 2026 na přání majitele. Seznam `COMPANIONS_WITHOUT_VOICE` stojí vedle `PEOPLE_WITHOUT_VOICE`.

## Zamítnuto

- **Bot jako společník:** žije v jiném procesu, přemýšlí po 0,4 s, smí zmizet a potřeboval by výbavu a úroveň pro každého hráče zvlášť.
- **Bojující člověk:** čísla výš.
- **`Mob` bez mozku a bez strany:** postavu, dohled i stav by dostal zadarmo, zaplatily by to desítky výjimek na obou stranách.
- **Jen obraz klienta:** kamínek a sbírání potřebují místo, které zná server.
- **Příznak „spí“ u člověka, úkolu a řádku zóny:** každý, kdo prochází lidi nebo úkoly, by ho musel znát.
