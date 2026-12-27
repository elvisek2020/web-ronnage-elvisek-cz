# Odpověď a proměněná tlačítka v klientovi (`apps/client`, R3)

> Zadání, jména a stav: [R3](../milestones/R3.md) §7.3. Proč je větev proměněné tlačítko: [ADR 0093](../adr/0093-a-branch-is-a-changed-button.md). Pravidla
> v simulaci a zprávy: [branches.md](branches.md).

## Účel

Kdo má odpověď („Až se setmí, co uděláš?“), má na liště tři jiná tlačítka na starých místech. Klient ukáže, co tlačítko teď je, a řekne, kdy má svou chvíli. **Bez odpovědi se
nezmění bod obrazu ani řádek záznamu:** žádný prvek nevznikne, žádný stav se nečte.

## Místo a podoba

| Od místa (staré dovednosti)                                                                            | Od podoby (čím tlačítko teď je)                                                           |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| uložená lišta, přetahování, klávesa, `known`, úroveň, čekání, `skill_use`, `skill_approach`, odmítnutí | obrázek, jméno, popis, mana, dosah, jestli chce nepřítele, sesílání, účinky, rány, plochy |

- Ptá se jediná funkce `buttonOf(catalog, místo, formOf)` (`skills/catalog.ts`): vrátí záznam podoby s **úrovní místa**. Půjčená odpověď proto na úrovni 14 funguje a popis neslibuje úroveň 20.
- `ActionSlotModel.skillId` je vždy místo, `formId` podoba, a jen když je jiná. Kdo přidá něco, co se posílá nebo ukládá, vezme `skillId`, kdo kreslí, `formId ?? skillId`.
- **Obrázek:** podoba bez vlastního malovaného obrázku má obrázek svého tlačítka a zlatý přehnutý roh (`.answer-mark--corner`). Najde ho `skillArt` samo, i v řadě účinků a na liště
  sesílání, kde o místu nikdo neví. Jakmile soubor `asset.icon_skill_<podoba>` existuje, roh zmizí.
- **Štít** (`shield_state` neříká, z čeho je): vlastní podoby povolání, a když žádná z nich právě začít nemohla, štít od přítele (`formsForFriends`).

## Soubory

| Soubor                                              | Co dělá                                                                                             |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `answers/branch-store.ts`, `branch-guide.ts`        | co server řekl naposled, tabulka `__BRANCH_GUIDE__`                                                 |
| `answers/moments.ts`                                | kdy má tlačítko svou chvíli: `holdsNow`, `RuneCount`; čisté, čas dostává                            |
| `answers/mark-blows.ts`, `mark-blows-build.ts`      | jak silně plocha udeří: `__MARK_BLOWS__` (při buildu nejsilnější tvor každé plochy a pravidla boje) |
| `features/answers/feature.ts`, `public.ts`          | zprávy, token `ANSWERS` (`formOf`, `changed`, `moments`), karta správce; stojí před `skills`        |
| `ui/styles/answers.css`                             | roh, body run, jedno bliknutí                                                                       |
| `ui/touch/answer-button.ts`, `.css`                 | kulaté tlačítko pod pravým palcem ([client-touch.md](client-touch.md#tlačítka-pod-palci))           |
| `ui/admin/answer-card.ts`, `.css`, `super-cards.ts` | „Půjčená odpověď“ v kartě „Super režim“ ([client-admin.md](client-admin.md#super-režim-m415))       |

## Chvíle

Všechno je jen rada, rozhoduje server. Tlačítko pak volá stejně jako přerušení (`action-slot--calls`), kulaté má zlatý prstenec.

- **Opora** (štít s `holds`) volá, když postava stojí v nepřátelské ploše, **všechno, co ji zasáhne za ty tři vteřiny, se do štítu vejde** a štít nevyprší dřív, než plocha udeří. Ve dvou
  plochách naráz se rány sčítají. Kolik plocha vezme: podíl zdraví (`hpShare`), jinak útok nejsilnějšího tvora s tou dovedností a horní konec rozptylu přes `resolveSkillDamage`. O ploše,
  o které to nikdo neví, mlčí. Přestane, jakmile by stisk přišel na server až po ráně (`fullAtMs` = o jednu cestu tam a zpět dřív). **Pro větší plochu nesvítí nikdy**, dech strážce Hlásky (45 %) je větší než štít. S výbavou se mez mění: ve výbavě z nižších úrovní nesvítí ani u menších.
- **Úder blesku** (`per_rune`) ukazuje body: jiné vlastní dovednosti s magickým poškozením, které zasáhly **vybraný** cíl v posledních 8 s, nejvýš tři. Volá od dvou. Počítají se
  z `combat_events` stejným pravidlem jako na serveru: zásah jiného začne znovu, past ne, Úder blesku je spotřebuje.
  Server počítá runy až při dopadu, proto se bod ztratí o dobu sesílání dřív (`RuneCount.of`, `landsInMs`).
- **„Uhni!“** se neukáže, dokud tlačítko štítu volá a jde stisknout nebo dokud takový štít drží (`mayStay` v `hud-source.ts`): jinak by hra radila obojí naráz.
- **Bliknutí** (1 s): tlačítko je právě jiné (`isNews`; po obnoveném spojení ne), nebo je připravené dřív, než mělo být (`SkillClientState.setCooldowns` vrátí dovednosti,
  kterým zbývalo aspoň 0,7 s a už nečekají). Bez odpovědi neblikne nic.

## Světlo pro přátele

Plocha dovednosti s `ground.friends` nemá barvu povolání, ale paletu `lantern` z `effects.yaml`: teplá bílá, měkký okraj dokola, nejjasnější u nohou, po každém pulzu o chlup jasnější. Žádná čára, pruhy
ani čelo, aby ji nikdo nečetl jako útok. Zazní jednou, se začátkem sesílání (server ohlásí nejdřív varování, po první vlně plochu s pulzy). Leží **pod** každou jinou plochou (`LIGHT_ORDER`). Nikdy tyrkysová (to je jediné bezpečné místo ve „tmě“) a nikdy oranžová.

## Karta u staré lampy (R3.2)

`answers/lamp.ts` (co nabízí, čisté), `ui/lamp/` (okno z dílů `ui/ledger`), `render/lamp-stage.ts` (jmenovka a teplé prameny), `features/lamp/feature.ts` (za `encounters`). Obsah bez lampy a bez `question` = nic.

- Lampa je **jeden předmět dvou soubojů**: `F`, klik i ťuknutí otevřou kartu, nikdy ne souboj. Id výběru je první souboj lampy z rozsahu `PICK_IDS.encounter`, funkce `encounters` lampu vynechá (`isLampFight`).
- Ptá se od chvíle, kdy úkol chce aspoň jeden ze soubojů, a po úkolu pořád. Zavřený deník nic nemění. Během boje se neotevře, zásah, útok, odchod o 3 m dál a začátek souboje ji zavřou.
- **Dvě půlky** říkají totéž na stejných místech: věta, co přinese a co vezme, větev, první tlačítko a čím bylo, a pod ním **co přijde potom**: druhé a třetí tlačítko s cenou v bodech (naučené řekne „Umíš“), popis pod myší nebo podrženým prstem. „Zkusit“ pošle `encounter_start`, „Odpovědět“ se objeví, až když jsou zkusené obě, a zeptá se ještě jednou
  (`Esc` vrátí nejdřív otázku). `branch_choose` se neukazuje dopředu: kartu zavře až `branch_state` s jinou vlastní odpovědí. První odpověď je zadarmo i po úkolu, dokud žádná není; další stojí svíčku, bez ní je tlačítko vypnuté.
- **Staré tlačítko není na liště:** jen s klávesnicí nabídne „Dát na lištu“ (běžné `hotbar_set`). Prsty mají kulaté tlačítko.
- **Souboj se stínem** kreslí `encounters` jinak než oheň: vlastní slova (`LAMP_FIGHT_KEYS`), rada podle větve, kterou hráč zkouší, klidný tyrkysový lem arény, žádný oheň kolem těla ani zavřená obloha. Věta o konci počká, až si stín klekne, a řekne, co dál (`wonKey`: zkusit druhou půlku, odpovědět, nebo po úkolu jen že lampa ho zavolá znovu).
  Stíny se chystají předem jako strážce (`expectPeople`, 90 m), v oblečení postavy; když ho změní, znovu.
  Odmítnutí mluví o lampě, ne o ohništi (`encounterRefusalKey`), a poražený stín si v rámečku cíle „lehl k nohám“, nezhasl jako oheň.

- **Dvojité ťuknutí neodpovídá:** „Ano, takhle“ leží tam, kde leželo „Odpovědět“, proto karta po otevření i po otázce 250 ms nic nebere (`CONFIRM_AFTER_MS` jako v rozhovoru).
- **„Zkusit znovu“ platí hned po výhře**, i mezi souboji a odpovědí a mezi odpovědí a Alžbětou (server: `waitsForEncounter`).
- **Pruh souboje** říká slovy karty, co se zkouší („Zkouška u světla“, „Zůstanu u světla“) a jedno, co pomůže; kdo proti postavě stojí, má v rámečku cíle.
- Po svíčce ukáže klient 10 s čekání i u lektvarů (`ItemCooldown` zná jen důvod `use`), server je přitom vydá. V boji odpovídat nejde, proto to nikomu nepřekáží.

## Záložka „Odpověď“ u Alžběty

Druhé a třetí tlačítko učí člověk (`NpcGuideEntry.answers`), v knize se nekupuje ([ADR 0093](../adr/0093-a-branch-is-a-changed-button.md), dodatek). Funkce `features/lessons` stojí zvlášť, protože `answers` musí být první a záložka patří až za rozhovor.

| Soubor                           | Co dělá                                                                                                                        |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `answers/learn.ts`               | čisté: tři tlačítka vlastní odpovědi, body, jedna další cena (`lessonOf`, `isAffordable`, `becameEnough`)                      |
| `answers/lesson-net.ts`          | jeden požadavek naráz, konec až zprávou `branch_state`, odmítnutím nebo po 8 s; čekání sdílí s přezkami (`net/one-request.ts`) |
| `ui/answers/lesson-tab.{ts,css}` | záložka v rozhovoru                                                                                                            |
| `features/lessons/feature.ts`    | záložka, odesílání, znamení nad hlavou, oznámení                                                                               |

- **Nabízí ji** jen ten, kdo tlačítka učí, a jen tomu, kdo má **vlastní** odpověď. Klávesa je `5` jako u přezek, jeden člověk má nejvýš jednu takovou záložku (hlídá `content:check`).
- U každého tlačítka stojí obrázek, jméno, čím bylo, co dělá, a „Umíš“, „Na řadě“ nebo „Později“ s cenou. Celý popis je pod myší nebo podrženým prstem.
- **Jediné zlaté tlačítko** učí to další a řekne i proč to nejde (kolik bodů chybí, „Další až s vyšší úrovní.“). Nic se nepohne, dokud to neřekne server. Po odpovědi 250 ms nic nebere (`TalkTabHost.changed`), takže dvojité ťuknutí nekoupí dvě.
- Odmítnutí učení řekne záložka, když je zavřená, oznámení. Odmítnutí u lampy (`choose`) jde vždy do oznámení.
- **Znamení nad hlavou** (plamen s runou, `NpcLayer.setTeaches`) svítí jen tehdy, když body na další tlačítko stačí, a značka úkolu má vždy přednost. Totéž světélko má záložka (`TalkTabPart.calls`). Oznámení `ui.branch.learn.enough` přijde
  jednou, ve chvíli, kdy body začnou stačit; kdo s nimi do světa přišel, ho nedostane.
- **Slova nad tlačítky** (`npc_text.keeper_alzbeta.answer` a `answer_all`) nejsou uzly rozhovoru a nejsou namluvená.
- **Místo pro další hodnosti (P6):** řádek má seznam kroků (`.an-button__steps`), dnes vždy jeden. Hodnost, která přidá pravidlo k tlačítku, které už postava má, je jeho druhý krok a jedna věta navíc pod popisem.
  Vyzkoušeno s vymyšlenými slovy na 1373 × 922: tři řádky se dvěma kroky se vejdou bez posouvání.

## Karta v knize dovedností (R3.2)

`ui/learn-strip.ts` nad týmž `lessonOf`: větev, tři tlačítka, kdo naučí další a za kolik, bez tlačítka ke koupi. Body dovedností bere z `progress`. Bez vlastní odpovědi není, v buildu bez `question` ani nevznikne. Po posledním řekne „Další až s vyšší úrovní.“

## Stíny (R3.2)

- **Zrcadlo** (`person.mirror`): tvor je postava, která s ním bojuje (`mirror-state.ts`, `mirrorLook`): její tělo, oblečení i zbraň, černá s tyrkysovým obrysem (`uEmberShade` v `ember-body.ts`, paleta `second_shadow`). Vstává a mizí jako strážce.
- **Druhý stín na zemi** (`render/second-shadow.ts`) podle `PlayerState.answer`, vidí ho všichni: kdo zůstal, má krátký za sebou, kdo jde, dlouhý před sebou. Bez okraje, výplně, pulzu a teplé barvy, pod vším ostatním, nejvýš 24 a do 45 m,
  jedno volání. Vrstva vznikne s první odpovědí v dohledu. Prohlédnuto na dlažbě a na popelu, ve dne i v noci vedle skutečné plochy: čte se jako stín.
- **„Strážce · Hradba“** v okně Postava (`answers/branch-name.ts`, okno staví `app.ts`) a v rámečku vybraného hráče (`setTargetBranch`; „Cílí na …“ má přednost).

## Podoby a ikony

Vlastní vzhled mají Opora, Naplno, Kruh světla, Půjčené světlo a Úder blesku (`effects.yaml`), ostatní drží vzhled tlačítka, které vzaly. Jedenáct malovaných ikon a svíčka jsou v `asset.icon_skill_*` a
`asset.icon_item_candle_of_second_thoughts`. Vektorová náhrada (`icon:`) zůstala po starých tlačítkách, je vidět jen než se obrázek načte.

## Testy

- `answers/moments.test.ts`, `branch-guide.test.ts`, `branch-store.test.ts`, `fights/shield.test.ts`, `skills/skill-state.test.ts` („ready again“), `ui/action-bar.test.ts`, `ui/art-icon.test.ts`,
  `features/skills/hud-source.test.ts`, `render/ground-marks/layer.test.ts` (světlo).
- `ui/touch/bar-size.test.ts`: kulaté tlačítko na devíti stránkách a čtyřech velikostech rozhraní.
- `answers/learn.test.ts`, `answers/lesson-net.test.ts`, `ui/answers/lesson-tab.test.ts` (záložka ve skutečném okně rozhovoru nad falešným DOM), `render/npcs.test.ts` (znamení).
- `answers/lamp.test.ts` (karta u lampy), `render/{second-shadow,lamp-stage}.test.ts`, `person-mob-figure.test.ts` (zrcadlo), `encounter-banner-model.test.ts`, záznam `client-trial` (celá zkouška, svíčka, učení v rozhovoru).
- Záznam `client-branches`: půjčení a vrácení, kniha, chvíle štítu, body run, chůze k cíli, sesílání, palec, karta správce. Všechny ostatní záznamy se nesmějí změnit.
- Pohledem: `tools/touch-check` se scénami `answer`, `lesson` a `staff` ([touch-tools.md](../touch-tools.md)).

## Omezení

- Posílení tvora (řev, zvon) se do síly plochy nepočítá.
- Druhý zápis nemá žádný účinek ve světě: server o něm hráči neřekne nic než nová čekání, tlačítka proto jen bliknou.
