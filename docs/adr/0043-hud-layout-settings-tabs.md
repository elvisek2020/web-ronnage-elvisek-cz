# ADR 0043: Rozložení HUD v2 a nastavení se záložkami (M4.11)

- **Stav:** přijato
- **Datum:** 2026-12-22
- **Upřesňuje:** ADR [0013](0013-client-shell-settings-audio.md) (klientská skořápka, nastavení, pořadí `Esc`),
  [0016](0016-running.md) (minimapa, přemapování kláves, nastavení Rozhraní)
- **Specifikace:** [docs/milestones/M4.11.md](../milestones/M4.11.md) §2–§6, §11

## Kontext

Uživatel po hraní M4.9 a M4.10 poslal sedm poznámek. Šest z nich se týká jen klienta:

1. ukazatele zdraví a many by chtěl vodorovně (dnes dva svislé runové ukazatele vedle lišty);
2. na liště ikonu pro otevření inventáře;
3. stavový panel vlevo nahoře (Připojeno, jméno postavy, …) vypínatelný v nastavení;
4. tlačítko „Herní nabídka“ vlevo, aby minimapa mohla do úplného pravého horního rohu;
5. nastavení rozdělené do záložek, raději jako sloupec záložek vlevo než pás nahoře;
6. „Ovládání“ přesunout do nastavení jako záložku.

Sedmá poznámka (mazání postav) je v ADR [0042](0042-character-deletion.md). Protokol (v10), formát
obsahu (11) ani DB se kvůli těmto šesti bodům nemění.

## Rozhodnutí

### HUD

1. **Levý horní sloupec** `.hud__topleft` (12 px od okrajů): nahoře tlačítko „Herní nabídka“, pod
   ním stavový panel. Minimapa se posouvá na `top: 12px; right: 12px` a pod ní zůstává název
   oblasti a tlačítka přiblížení. Prvky, které dřív počítaly s pevnou výškou levého horního rohu
   (levý sloupec s průvodcem, panel postavy, náhradní poloha průvodce), čtou token
   `--topleft-bottom` (184 px po doladění, návrh počítal se 170 px; se skrytým stavovým panelem 58 px).
   Pod lokální šířkou 640 px (první návrh asi 1100 px, viz bod 6 prvního kola) ukazuje tlačítko
   nabídky jen ikonu (přístupné jméno zůstává).
2. **Vypínatelný stavový panel:** nové pole nastavení `interface.showStatus` (výchozí `true`).
   Verze nastavení zůstává **6**: úložiště zachraňuje pole po jednom, takže uložený záznam bez pole
   dostane výchozí hodnotu a starší klient neznámé pole jen zahodí; samostatný krok migrace není
   potřeba. Skrytý panel je jen vizuálně skrytý (ne `display: none`), takže jeho živá oblast
   `role=status` dál hlásí změny připojení čtečce obrazovky; když spojení není v pořádku, ukáže
   tlačítko nabídky malou tečku a popisek „Stav připojení: …“.
3. **Vodorovné ukazatele HP a MP** v jednom řádku nad lištou akcí, zrcadlově (oba se vyprazdňují
   směrem k medailonu úrovně mezi nimi), čísla uvnitř, bronzový rám a runové koncovky z M4.9,
   stopa poškození a pulzování při nízkém zdraví (bez pulzování při
   `prefers-reduced-motion`). Žádné koule ve stylu jiných her. Testovací id `gauge-hp`/`gauge-mp`
   a `role=meter` zůstávají, takže E2E a čtečky se nemění.
4. **Tlačítka oken vedle lišty:** blok 2 × 2 vpravo od lišty – Inventář (zvýrazněný), Postava,
   Dovednosti, Mapa. Kliknutí volá stejné metody aplikace jako klávesy (`I`, `C`, `K`, `M`), popisek
   ukazuje aktuálně přiřazenou klávesu a `aria-pressed` sleduje otevřený panel. Blok je součástí
   bojového HUD, takže se s lištou posouvá i zmenšuje.

### Nastavení

5. **Sloupec záložek vlevo:** Grafika · Zvuk · Rozhraní · Ovládání · Kamera. Popisky záložek
   používají existující názvy sekcí; nový je jen popisek seznamu `ui.settings_tabs.label`. Vzor
   WAI-ARIA tabs: `role=tablist` se svislou orientací, putující `tabindex` (do seznamu se vstupuje
   jen na vybranou záložku), šipky vybírají hned (automatická aktivace, obě osy), Home/End, panely
   `role=tabpanel` s `tabindex=0` a jménem podle záložky. Když fokus přijde na nevybranou záložku
   zvenku (pastička fokusu překryvu ji umí přeskočit), vrátí se na vybranou.
6. **Paměť záložky jen na relaci stránky** (`ui/settings/settings-tabs.ts`, stav modulu, nic se
   neukládá): úvodní obrazovka i herní nabídka otevřou naposledy zvolenou záložku, po obnovení
   stránky zase Grafiku. `openShellPanel('settings', …, { tab })` a volba `initialTab` paměť přebijí
   (připraveno pro odkazy typu „otevři nastavení na Ovládání“).
7. **Všechny panely se postaví jednou**, přepíná se jen `hidden`. Vykreslování ze
   `store.subscribe` a stavový automat přemapování kláves zůstávají beze změny; přepnutí záložky
   jen zruší rozběhnuté zachytávání klávesy (bez změny přiřazení a bez přesunu fokusu). Patička
   (poznámka o ukládání, Obnovit výchozí, Zavřít) je společná pro všechny záložky.
8. **Velikost:** překryv s nastavením je širší (`min(860px, 94vw)`, na úvodní obrazovce dál
   nechává místo pro hlavní nabídku vlevo) a má pevnou výšku, takže přepnutí záložky s ním
   necukne; posouvají se jen panely a seznam záložek zůstává vidět. Když je panel užší než
   620 px (container query), stane se ze sloupce vodorovný posuvný pás nad panely a
   `aria-orientation` se přepne na `horizontal`. Styly jsou v novém `ui/styles/settings-tabs.css`
   importovaném z `settings-panel.ts` (ne z `main.ts`, kvůli souběžnému slučování).
9. **Ovládání je záložka, ne samostatný panel:** `controls-panel.ts` a položky „Ovládání“ na
   úvodní obrazovce i v herní nabídce zmizely (`ShellPanel` = `settings | about`). Záložka Ovládání
   obsahuje vše, co bylo dřív na dvou místech: Vždy běžet, Útok levým tlačítkem, Automaticky sbírat
   kořist, tabulku kláves se dvěma sloty (zachytávání, rezervované klávesy, konflikty), pevné
   ovládání myší a `Esc`, Výchozí klávesy a tlačítko „Spustit průvodce znovu“. Stav ze dne M4.5,
   kdy existovala jen pro čtení tabulka v panelu Ovládání a upravitelná v nastavení, byl duplicitní.
   Zrušené texty (`ui.title.controls`, `ui.menu.controls`, `ui.controls.title|close` a ruční řádky,
   které od M4.5 nahradil registr kláves) zmizely z katalogu i ze seznamu povinných klíčů.
10. **Rozhraní** začíná přepínačem „Zobrazovat stavový panel“ s nápovědou (co panel ukazuje),
    následují velikost rozhraní, kompas, minimapa, otáčení minimapy a odezva serveru.
11. **Chat nemá záložku:** jeho nastavení potřebuje živý ovladač chatu a seznam blokovaných, zůstává
    proto v ozubeném kolečku panelu chatu.

## Důsledky

- Pořadí `Esc` se nemění: zavře horní překryv (nastavení), během zachytávání klávesy jen zruší
  zachytávání. Věta `ui.keybind.change_hint` („Klávesy změníš v Nastavení, v části Ovládání.“)
  zůstává pravdivá. E2E `shell` dál najde v bundlu text „Ovládání“ (popisek záložky).
- Nastavení zůstává ve verzi 6 pod klíčem `ronnage.settings.v1`; jediné nové pole se zachraňuje
  výchozí hodnotou. Testy ukládání pokrývají chybějící, `false` i nesmyslnou hodnotu.
- Na úvodní obrazovce je hlavní nabídka kratší (Hrát / Pokračovat, Nastavení, O hře, Odhlásit se).
- Rozložení horní části HUD se posunulo; hlídané kombinace: 1280 × 720, 1600 × 900,
  1920 × 1080 a 1024 × 768, se stavovým panelem i bez něj, s průvodcem, chatem, rámečkem cíle
  a pruhy událostí a údržby.

## Zvažované varianty

- **Pás záložek nahoře:** jednodušší na úzkých obrazovkách, ale uživatel preferoval sloupec a
  sloupec unese i delší popisky. Pás zůstává jako automatická podoba pro úzký panel.
- **Ukládat poslední záložku do `localStorage`:** zbytečný stav navíc; po obnovení stránky je
  rozumné začít na Grafice.
- **Ponechat samostatný panel Ovládání jako přehled kláves:** duplikoval by záložku a hráč by dál
  hledal, kde se klávesy mění.
- **Zvýšit verzi nastavení na 7 kvůli `showStatus`:** zbytečné, záchrana po polích výchozí hodnotu
  doplní a nic se nepřesouvá.

## Dodatek: první kolo doladění (2026-12-22)

Revize screenshotů po integraci ukázala, že funkce sedí, ale několik prvků nepůsobí jako jeden
celek. Rozhodnutí (`docs/milestones/M4.11.md` §19):

1. **Tlačítka oken jsou součást lišty:** místo bloku 2 × 2 malých tlačítek vedle lišty jedna řada
   čtyř tlačítek velikosti slotu v rámu, který na pravém konci lišty pokračuje (pravý okraj lišty
   je oddělovač). Každé má v rohu odznak klávesy (I, C, K, M) jako sloty a vlastní tooltip hry
   místo nativního `title`; inventář ukazuje naplnění batohu („12/40“). Celek je širší
   (v tomto kole `--cluster-full` 731, `--cluster-min` 478 px; po třetím kole 718 a 476 px), do
   1024 px se pořád vejde vedle chatu.
2. **Pruhy v paletě RonnAge:** matná mořenová červená a runová modrozelená s rytinou po 10 %
   místo lesklé červené a modré; výplň začíná až za runovou čepičkou. Nízké zdraví je od 30 %
   (`LOW_HP_PCT`) s pomalým pulzem výplně a runy a slabým červeným okrajem obrazovky (pod panely
   HUD; se sníženým pohybem staticky). Směr vyprazdňování zůstává: oba pruhy drží výplň u své
   runy a prázdné místo roste od medailonu, souměrně.
3. **Popisky ve světě pod HUD zeslábnou:** HUD je částečně průhledný a jmenovka pod kompasem
   nebo chatem byla nečitelná. Vrstvu jmenovek nepřesouváme (CSS2D vrstva patří k plátnu),
   aplikace nejvýš 5× za sekundu předá obdélníky pevných kusů HUD a jmenovky, kořist a bubliny,
   které je překrývají, dostanou průhlednost 0,12. Kontrola je v rozložení jmenovek, které už
   každý snímek počítá jejich obdélníky, takže nic dalšího se neměří.
4. **Minimapa** je 8 px od rohu a jméno oblasti s tlačítky sedí na bronzovém podstavci pod
   kruhem; zvětšení minimapy na velkých obrazovkách jsme odložili (závisí na něm umístění knihy
   dovedností, pruhů a panelu postavy).
5. **Nastavení:** vybraná záložka bez rámečku (značka a tón), obrys jen při fokusu z klávesnice
   a tenký; nadpis sekce uvnitř záložky jen pro čtečky; úzký pás se zalomí do dvou řad; průvodce
   prvními kroky je v Ovládání nahoře; nápověda kláves úvodní obrazovky se pod nastavením skryje.
6. **Popisek „Herní nabídka“** zůstává až do místní šířky 640 px (kompas si místo hlídá sám).
   Karta průvodce zůstává nad chatem i se skrytým stavovým panelem: nahoře vlevo se otevírá panel
   postavy (C), takže by se s ním karta překrývala.
7. **Inventář** se otevírá vpravo dole nad lištou u tlačítka, vlevo od sloupce minimapy, a je
   široký podle obsahu (nápovědy se zalamují).

## Dodatek: druhé kolo doladění (2026-12-22)

Druhá revize screenshotů (7,5/10) našla chybu vrstvení a nevyrovnané detaily. Rozhodnutí
(`docs/milestones/M4.11.md` §20):

1. **Obrazovka je vlastní kontext vrstvení:** `.hud__screen { z-index: 0; isolation: isolate }`.
   Minimapa (`z-index` uvnitř) kreslila nad clonou herní nabídky a nastavení a dala se kliknout.
   Teď nic z obrazovky (minimapa, vrstvy pruhů, tooltipy) nevyleze nad vrstvu překryvů, která za
   ní v DOM následuje; pruh připojení a štítek verze zůstávají nad překryvy jako dřív.
2. **Tlačítka oken jsou samostatná skupina, ne pokračování lišty:** v rámu lišty se četla jako
   sloty 11–14. Teď tmavá železná pilulka 10 px vpravo od lišty s kulatými tlačítky (o 13 % menší
   než slot), Inventář se zlatým lemem, Mapa s ikonou kompasu (složená mapa vypadala jako kniha
   dovedností vedle). Tooltip se otevírá nad skupinou, u prvních dvou tlačítek doprava, u
   posledních dvou doleva, takže nikdy nezakryje pruh many ani nevyleze z obrazovky. Bod 1
   prvního kola (tlačítka jako součást lišty) tím nahrazujeme.
3. **Nízké zdraví je vidět i bez pohybu:** rám pruhu a lem runové čepičky zčervenají, okraj
   obrazovky je silnější (gradient od 60 % a vnitřní záře); pulz a omezený pohyb beze změny.
4. **Velké obrazovky:** horní meze slotu, pruhů a medailonu rostou od šířky okna 1600 a 1900 px,
   čísla v pruzích jsou tučnější a rostou s výškou pruhu; mezi chatem a celkem je 24 px. Mez
   pravého okraje celku platí poslední (ve složeném rozložení tlačítka oken utíkala z obrazovky).
5. **Karta průvodce nahoře v levém sloupci:** se skrytým stavovým panelem po ní zůstávala díra.
   Přepisujeme bod 6 prvního kola: kartu dáváme nahoru vždy a jen při otevřeném panelu postavy
   (stejné místo) se vrací nad chat (CSS `:has`).
6. **Jeden styl nadpisů oken:** zlaté patkové písmo herní nabídky i pro Nastavení, lobby
   a přihlášení, panel postavy a knihu dovedností.
7. **Nastavení:** viditelný nadpis záložky v panelu, jedna mřížka posuvníků pro všechny záložky,
   „Obnovit vše na výchozí“ (rozsah v názvu), na úvodní obrazovce 100 px volna nahoře
   a průvodce prvními kroky jako skupina nápovědy na konci Ovládání (bod 5 prvního kola ho dal
   nad klávesy, kde rozděloval volby a klávesy).
8. **Mazání postavy:** koš jde za ukazatelem i nad nevybraný řádek a má vlastní tooltip
   „Smazat postavu“; dialog má tmavší clonu, varování jmenuje předměty a zlaťáky a prázdný řádek
   zprávy nezabírá místo.

## Dodatek: třetí kolo doladění (2026-12-22)

Třetí revize screenshotů (7,5/10) chtěla dotažení, ne nové funkce. Rozhodli jsme:

1. **Tlačítka oken ve vzhledu lišty:** stejný bronzový rám a čtvercová lůžka s klávesou v rohu
   jako čísla slotů; menší a uvnitř tmavší, ve vlastním rámu kousek od lišty, takže se nečtou
   jako sloty. Nahrazuje železnou „pilulku“ s kulatými tlačítky z bodu 2 druhého kola (působila
   jako cizí prvek). Pravý okraj celku drží 14 px od kraje.
2. **Nízké zdraví hlavně na pruhu:** okraj obrazovky jen v úzkém pásu u krajů, nejvýš 40 %
   krytí a pomalý pulz (silná vinětace z bodu 3 druhého kola zakrývala terén i moby právě ve
   chvíli, kdy je hráč potřebuje vidět); pruh dostal žhavý vnitřní lem skla.
3. **Medailon úrovně s nápisem „Úr.“** a tooltipem se zkušenostmi; holá číslice nad slotem 1 se
   četla jako klávesa.
4. **Nastavení podle obsahu:** výška okna podle záložky (s minimem), horní okraj přišpendlený, takže
   se nadpis a záložky nehýbou; nahrazuje pevnou výšku z prvního kola (krátké záložky byly
   z velké části prázdné). Průvodce prvními kroky je mezi volbami a tabulkou kláves, aby byl
   vidět bez posouvání (přepisuje bod 7 druhého kola). Úzký pás záložek je jedna řada posouvaná
   do strany.
5. **Mazání postavy:** řádek nápovědy dialogu drží výšku od začátku a neshodu hlásí červeně až po
   opuštění pole nebo `Enter`; každý řádek seznamu má slabou značku koše.
6. **Vědomě beze změny:** celek lišty zůstává vpravo od středu tam, kde by zasáhl do sloupce chatu
   (vystředění by vyžadovalo menší sloty), výchozí měřítko rozhraní pro 1080p zůstává 100 %
   (nové výchozí by potřebovalo migraci nastavení), Chat nemá záložku nastavení.

## Dodatek: oprava 4. kola (2026-12-22)

Nezávislá kontrola našla překryvy při nejvyšším měřítku rozhraní (1,4): při 1280 × 720 se spodní
celek zbytečně skládal pod chat (test místa počítal s plnými 24 px vzduchu u chatu), zvednutý levý
sloupec byl příliš nízký a karta průvodce přetekla nahoru přes stavový panel; při 1024 × 768 sahal
nápis údržby přes stavový panel a minimapu (šířka v nezvětšených `vw`) a rámeček cíle s oběma
nápisy na chat. Oprava (jen CSS): skládání až pod 8 px vzduchu (`--chat-air`), karta průvodce se
v nízkém sloupci smrskne místo přetečení a pod horním středním pásem se odsadí, seznam chatu se
s viditelným cílem v úzkém okně zkrátí pod rámeček (`--chat-meets-target`), nápis údržby má šířku
v místních px a pod místní šířkou 830 px rezervuje druhý řádek. Dialog mazání postavy se během
požadavku klávesou `Esc` nezavře (`OverlayOptions.keepOpen`), aby se neztratila chyba.

## Dodatek M4.14: tři tlačítka oken (2026-12-22)

ADR [0047](0047-character-window-camera-tilt.md) spojuje Inventář a Postavu do jednoho okna, takže
u lišty akcí jsou jen tři tlačítka: Postava (zlatý rám a zaplnění batohu), Dovednosti a Mapa.
