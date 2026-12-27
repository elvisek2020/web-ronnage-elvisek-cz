# ADR 0087: Dotyk – ťuknout, podržet, přenést

- **Stav:** přijato (M6.7, 25. 12. 2026)
- **Navazuje na:** ADR [0022](0022-wasd-steering.md) (řízení klávesami), [0025](0025-mouse-controls-resting.md) (myš a sezení),
  [0056](0056-account-settings.md) (co je v zařízení), [0082](0082-feature-hosts.md) (funkce a hostitel)
- **Popis:** [client-touch.md](../modules/client-touch.md), zadání [M6.7.md](../milestones/M6.7.md), nástroje [touch-tools.md](../touch-tools.md)

## Kontext

Na iPadu šlo hrát jen napůl. Ťuknutí nahradilo levé tlačítko myši, ale všechno ostatní mělo jen klávesu nebo pravé tlačítko: vstát, zrušit cíl,
přečíst popisek, zastavit. Safari navíc neudělá kliknutí z prstu, vedle kterého leží druhý, takže palec na skle vypnul celou lištu.
Majitel chtěl hrát v ruce, bez klávesnice a myši, a na počítači nic nezměnit.

## Rozhodnutí

1. **Jedno pravidlo pro celou hru.** Ťuknutí věc udělá, podržení (0,4 s) o ní řekne, podržení s tažením ji nese. Platí ve světě, na liště i v oknech,
   takže se nic neučí dvakrát. Co na počítači ukáže najetí myší, ukáže podržení.
2. **Jeden dotykový režim** (`html.is-touch`, `isTouchMode()`). Zapne se sám a do zavření stránky zůstane. Bez něj se nezmění ani bod obrazu, ani řádek
   záznamu; klávesnice a myš vedle tabletu fungují dál.
3. **Chodí se ťuknutím a plovoucí páčkou** (varianta B, vzorem bylo Diablo na iPadu). Páčka vznikne tam, kde palec vlevo dole dosedne a pohne se o 10 px. Kdo se
   nepohne, ťuká jako jinde, takže plocha páčky světu nic nebere. Páčka je jen jiný zdroj směru pro záměr `steer`: server, protokol ani
   predikce o ní nevědí. Server má dvě rychlosti, proto je má i páčka.
4. **Kamera se za páčkou sama netočí.** U kláves se dotáčí jen při cestě dopředu a směr se zamkne při stisku. Palec se ale chvěje pořád a směr páčky se
   počítá od kamery, jak právě stojí: kamera točená za postavou by měnila směr a směr zase kameru, až by postava chodila do kruhu.
5. **Na straně kamery žádná druhá páčka není.** Pravý palec patří útoku a dovednostem. Kamerou otáčí tažení dvěma prsty, a dokud levá ruka drží páčku,
   stačí jeden prst kdekoli ve světě: to jsou ty dva. Jeden tažený prst bez páčky nedělá nic, aby se kamera netočila omylem.
6. **Vzdálenost kamery prsty změnit nejde,** ani roztažením, ani tlačítkem (rozhodnutí majitele). Od 27. 12. 2026 roztažením ano, viz dodatek.
7. **Tlačítka pod palci nařizují totéž co klávesy** (`PLAYER_ACTIONS`) a stav mají z lišty. Žádná pravidla navíc.
8. **Text pro prsty je `touch.<klíč>`** a překladač ho vezme sám. Volající neví, jestli je pod ním myš, a chybějící text spadne na původní.

## Zvažované možnosti

- **Pevná páčka s nakresleným místem:** palec ji musí hledat očima a zabere roh světa, i když se nechodí.
- **Jen ťuknutí na zem:** zůstalo, ale v boji a v úzkých místech je pomalé a prst zakrývá, kam se jde.
- **Druhá páčka na kameru:** vzala by pravému palci útok; dovednosti by musely jinam.
- **Tažení jedním prstem jako kamera všude:** každé ujeté ťuknutí by pohnulo obrazem.
- **Přepínač režimu v Nastavení:** kdo ho potřebuje, ten se k němu prsty nedostane. Zůstala jen adresa `?touch=1|0` na zkoušky.

## Důsledky

- Nové tlačítko nebo okno musí mít místo aspoň 44 × 44 px a nesmí spoléhat na najetí myší ani na pravé tlačítko. Co říká, musí mít v `title`.
- Text, který jmenuje klávesu, myš nebo kliknutí, potřebuje i svou podobu `touch.…`. Hlídá to `touch-words.test.ts` v content-build, na obrazovce je hledá `tools/touch-check`.
- Páčka ukončuje auto-útok stejně jako klávesy. Jestli to tak zůstane, rozhodne majitel po prvním hraní.
- Co dělá Safari samo od sebe, platí, jen když je to změřené se skutečnou hrou v simulátoru (`tools/ipad-sim`), a dosah palců, zahřívání a plynulost ukáže jen iPad.

## Dodatek 27. 12. 2026: roztažení prstů

Majitel po hraní na iPadu požádal o oddálení dvěma nebo třemi prsty, bod 6 tím přestal platit. Roztažení a sevření mění vzdálenost kamery v mezích kolečka a kamera se přitom dál otáčí.
Tlačítko na vzdálenost dál není. Aby otáčení nepřibližovalo omylem, má gesto práh, který roste s cestou prstů ([client-touch.md](../modules/client-touch.md#přiblížení)).
Počítá se z událostí ukazatele: `gesturestart` a `gesturechange` by Safari vzaly kliknutí rychlých ťuknutí.
