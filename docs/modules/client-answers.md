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
  o které to nikdo neví, mlčí. **Pro větší plochu nesvítí nikdy**, dech strážce Hlásky (45 %) je větší než štít. S výbavou se mez mění: ve výbavě z nižších úrovní nesvítí ani u menších.
- **Úder blesku** (`per_rune`) ukazuje body: jiné vlastní dovednosti s magickým poškozením, které zasáhly **vybraný** cíl v posledních 8 s, nejvýš tři. Volá od dvou. Počítají se
  z `combat_events` stejným pravidlem jako na serveru: zásah jiného začne znovu, past ne, Úder blesku je spotřebuje.
- **Bliknutí** (1 s): tlačítko je právě jiné (`isNews`; po obnoveném spojení ne), nebo je připravené dřív, než mělo být (`SkillClientState.setCooldowns` vrátí dovednosti,
  kterým zbývalo aspoň 0,7 s a už nečekají). Bez odpovědi neblikne nic.

## Světlo pro přátele

Plocha dovednosti s `ground.friends` nemá barvu povolání, ale paletu `lantern` z `effects.yaml`: teplá bílá, měkký okraj dokola, nejjasnější u nohou, po každém pulzu o chlup jasnější. Žádná čára, pruhy
ani čelo, aby ji nikdo nečetl jako útok. Leží **pod** každou jinou plochou (`LIGHT_ORDER`). Nikdy tyrkysová (to je jediné bezpečné místo ve „tmě“) a nikdy oranžová.

## Testy

- `answers/moments.test.ts`, `branch-guide.test.ts`, `branch-store.test.ts`, `fights/shield.test.ts`, `skills/skill-state.test.ts` („ready again“), `ui/action-bar.test.ts`, `ui/art-icon.test.ts`,
  `features/skills/hud-source.test.ts`, `render/ground-marks/layer.test.ts` (světlo).
- `ui/touch/bar-size.test.ts`: kulaté tlačítko na devíti stránkách a čtyřech velikostech rozhraní.
- Záznam `client-branches`: půjčení a vrácení, kniha, chvíle štítu, body run, chůze k cíli, sesílání, palec, karta správce. Všechny ostatní záznamy se nesmějí změnit.
- Pohledem: `tools/touch-check` se scénami `answer` a `staff` ([touch-tools.md](../touch-tools.md)).

## Omezení

- Posílení tvora (řev, zvon) se do síly plochy nepočítá.
- Kniha ukazuje podoby na starých místech; pruh s cenou dalšího tlačítka, karta u lampy a stín přijdou s R3.2.
