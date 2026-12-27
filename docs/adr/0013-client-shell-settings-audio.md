# ADR 0013: Úvodní obrazovka, herní menu, nastavení a zvuk v klientovi (M4.4)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Navazuje na:** ADR [0001](0001-stack.md), [0004](0004-naming-and-legal.md),
  [0007](0007-map-movement-aoi.md), [0011](0011-email-verification.md)
- **Specifikace:** [docs/milestones/M4.4.md](../milestones/M4.4.md)
- **Změněno:** co z nastavení jde za hráčem, určuje od M4.16 ADR [0056](0056-account-settings.md); jen v zařízení zůstává
  hlavně kvalita grafiky

## Kontext

Klient zatím po načtení skočí rovnou na přihlašovací formulář nad 3D scénou, ve světě nemá
žádné menu a nehraje žádný zvuk. M4.4 přidává úvodní obrazovku s ilustrací a logem, lobby
s živým náhledem postavy, herní menu na `Esc`, nastavení (hlasitost, kvalita grafiky, kamera)
a hudbu se zvuky. Ilustrace, logo ani zvukové soubory zatím nemáme (dodá je uživatel později,
zvuky z CC0 balíčků). Souběžně vzniká M4.2 (pohyb, kamera, mapa, přepis starších textů), takže
změny musí jít sloučit bez velkých konfliktů. Server je autoritativní a o vzhledu klienta nic
neví; nic z toho nepotřebuje protokol ani databázi.

## Rozhodnutí

1. **Jen klient, žádný protokol ani DB.** `PROTOCOL_VERSION` zůstává 4, žádná migrace, žádný
   nový sim modul. Nastavení se ukládá jen v prohlížeči (localStorage), ne na serveru: jde
   o vlastnosti zařízení (výkon GPU, reproduktory), ne účtu, a funguje i před přihlášením.
2. **Nastavení = verzovaný JSON v localStorage.** Klíč `ronnage.settings.v1` a pole `version`.
   Při načtení se data nejdřív ručně zachrání po jednotlivých polích (platná pole se ponechají,
   čísla se zaokrouhlí a ořežou do rozsahu, zbytek dostane výchozí hodnoty, novější verze se
   ignoruje) a výsledek se pak validuje Zodem (`ClientSettingsSchema`, při neúspěchu výchozí
   nastavení); poškozená nebo cizí data tedy nespadnou. Každé `set()` validuje Zod také.
   Store změny okamžitě uloží a oznámí odběratelům, takže se projeví hned (hlasitost, kvalita,
   kamera, FPS). Nedostupné úložiště (anonymní režim, kvóta) znamená nastavení jen v paměti.
3. **Kvalita grafiky jako tři předvolby** (nízká, střední, vysoká) mapované na pevné hodnoty
   rendereru (strop pixel ratio, stíny, velikost stínové mapy, mlha a dohled). Tabulka je
   prezentační ladění klienta, ne herní obsah, proto žije v kódu klienta (`settings/quality.ts`)
   a ne v `content/`. Vše se mění za běhu kromě vyhlazování hran (atribut WebGL kontextu), které
   se projeví po obnovení stránky; nastavení na to upozorní. Výchozí je „vysoká“ = renderer před
   M4.4.
4. **Zvuk přes Web Audio se sběrnicemi.** `master` → `music`, `sfx`, `ui`, `ambient` (GainNode),
   hlasitost v procentech se převádí kvadraticky (vnímaná hlasitost). `AudioContext` vzniká až
   při prvním gestu hráče (pravidla autoplay). Hudba má kontexty `title`, `lobby`, `town`,
   `field`, `combat` s prolínáním; ve světě se volí podle polohy (město = obdélník hradeb mapy,
   jinak kruh kolem spawnu) a boje (auto-útok nebo vlastní zásah v posledních sekundách).
   Krátké zvuky boje se tlumí vzdáleností od vlastní postavy. Aplikace mluví se zvukem jen přes
   rozhraní `GameAudio`, takže testy i prohlížeč bez Web Audio běží s tichou implementací.
5. **Manifest zvuků v obsahu, soubory jako nahraditelné statické soubory.** `content/audio.yaml`
   (id → soubor pod `apps/client/public/audio/`, hlasitost, pravidla mixu v sekundách a metrech)
   validuje content-schema a content-build a zapisuje do bundlu jako nepovinnou část `audio`.
   Server ji ignoruje, klient si ji zapeče při buildu stejně jako i18n katalog. Je to přidané
   nepovinné pole, starší bundly zůstávají platné, proto se **`CONTENT_FORMAT_VERSION` kvůli
   zvuku nezvyšuje** (původně 4, po sloučení s M4.2 je 5 kvůli jeho změnám obsahu). Chybějící
   nebo nedekódovatelný soubor (i odpověď SPA fallbacku `index.html`) klient tiše přeskočí
   a zaloguje jednou na úrovni debug; hra bez jediného zvukového souboru funguje. Po sloučení
   s M4.2 jsou v repozitáři skutečné soubory z CC0 balíčků (`apps/client/public/audio/`, autoři
   v `CREDITS.md`, asi 9 MB); původní stažené balíčky v `assets/vendor/` se necommitují.
6. **Ilustrace a logo jako sloty.** Cesty jsou na jednom místě (`apps/client/src/ui/art.ts`):
   `art/title.webp`, `art/lobby.webp`, `art/logo-wordmark.svg` pod `apps/client/public/`. Klient
   jejich existenci zjistí za běhu (načtení obrázku) a bez nich ukáže CSS gradient s vinětou
   a textové logo z i18n. Obrázky z `assets/pilot/` se necommitují.
7. **Esc má pevné pořadí:** zavřít otevřený panel v menu → zavřít menu → zavřít panel postavy →
   zrušit výběr cíle → otevřít menu. Klávesu obsluhuje jeden posluchač v klientské „skořápce“
   (capture fáze), takže stávající vstup světa (`input/pointer.ts`) se neměnil. Otevřené menu
   potlačí vstup světa (klik, Tab, klávesy, otáčení kamery), ale hra běží dál (MMO bez pauzy).
8. **Náhled postavy má vlastní renderer.** Lobby kreslí postavu do vlastního malého canvasu
   (vlastní `WebGLRenderer`), který se při skrytí pozastaví a při odchodu z lobby uvolní. Hlavní
   renderer světa se mimo svět pozastaví (neprůhledné pozadí ho stejně zakrývá). Model postavy je
   zatím samostatný builder ze stejných primitiv jako ve světě; M4.3 ho nahradí skutečnými modely.
9. **Slučitelnost s M4.2:** nové texty jsou ve vlastních blocích `ui.title`, `ui.lobby`,
   `ui.menu`, `ui.settings`, `ui.controls`, `ui.about` (tečkované klíče nejvyšší úrovně
   v `cs.yaml`, povinné klíče ve vlastním seznamu `SHELL_I18N_KEYS`), styly ve vlastních
   souborech `ui/styles/*.css`, kamera se ladí před vstupem do rigu (`settings/camera-input.ts`)
   a `render/camera-rig.ts`, pohyb ani mapa se nemění.

## Důsledky

- Hra má úvodní obrazovku, lobby, menu a nastavení, které přežijí obnovení stránky; zvuky
  a ilustrace stačí nakopírovat na uvedené cesty (seznam v M4.4.md §12).
- Dva WebGL kontexty současně jen v lobby (náhled); svět se mezitím nekreslí.
- Nastavení se nepřenáší mezi zařízeními (vědomě). Synchronizace přes účet by potřebovala API
  a DB, odloženo.
- Po sloučení s M4.2 je potřeba aktualizovat seznam ovládání (`ui/controls-model.ts`) o novou
  kameru a projít konflikty ze seznamu v M4.4.md §13.
- Zvukové soubory musí prohlížeč umět dekódovat (původně doporučeno Ogg Vorbis/Opus,
  jenže Safari na iPadu Ogg nedekóduje a zvuk je pak potichu). Dnes se doručuje jen AAC v `.m4a`,
  viz `docs/assets.md` a [ADR 0086](0086-voices.md).
