# Kamera ve světě

`apps/client/src/render/camera-rig.ts` (`CameraRig`), krmí ji `WorldView.frame`. Ovládání (myš, prsty, klávesy) je v `client-mouse.md` a `client-touch.md`, co
před kamerou ustoupí, v `client-castle.md` a `client-render-world.md`.

## Klid na nerovném terénu

Do 31. 12. 2026 se kamera držela každé nerovnosti pod nohama. Při běhu se i na obyčejné louce obracela mezi nahoru a dolů sedmkrát za sekundu, při nízkém pohledu
skákala o desítky centimetrů. Příčiny byly tři: cíl pohledu se při stoupání lepil přímo na zem, zdvih nad kopec se bral celý v jediném snímku a kamera u země
kopírovala každý hrbol. Dnes platí:

1. **Výška pohledu je výška země kolem nohou, ne hrbolu pod nimi** (`calmHeight`): vážený průměr do 2,5 m, zblízka do 4 m. Je souměrný, takže ve svahu nezaostává. Místo
   počítá, jen když se na něj od nohou dá dojít (sklon a schod v `CALM_SLOPE`, `CALM_STEP_M`): na hradbě a u srázu platí jen vlastní podlaha.
2. **Nahoru a dolů má pohled vlastní tempo** (`RISE_RATE`, zblízka klidnější). Do stran se nezměnilo nic, zatáčení je stejně rychlé (hlídá test).
3. **Kopec mezi postavou a kamerou:** tlumí se nejnižší náklon, který země dovolí (`lowestTilt`, `spring`), ne samotný zdvih. Kdo stahuje pohled dolů, se proto o zem prostě
   zastaví. Tlumený náklon čeká těsně pod pohledem hráče (`HILL_READY`), aby na kopec odpověděl hned. Zem se posuzuje v průměru kolem každého bodu (`hillAt`).
4. **Kamera není nikdy v zemi ani těsně u ní:** od 1,5 m ji zem odtlačuje čím dál víc a pod 0,6 m nad nejvyšší zemí do 0,75 m kolem sebe neklesne (`groundAround`). Obraz začíná půl metru
   před ní (`near`), takže zem vedle ní by se rozřízla a hráč by viděl skrz kopec.
5. **Co nesmí čekat, nečeká** (`easePull`). Skála, která by kameru zvedla o víc než metr (nebo desetinu vzdálenosti), ji hned postaví před sebe, nikdy ji nevyhodí nahoru (`pullOutOfLand`). Ptá se
   i na místo, kam postava doběhne za 0,35 s, takže za běhu přijde včas. Když zem postavu opravdu zakryje (`freeOfLand`), kamera se přitáhne za setinky sekundy místo za desetiny.
6. **Cestování je skok:** nad 30 m do strany nebo 6 m nahoru či dolů se nic netlumí.

`setGround` je země bez podlah (hradba není kopec), `setFooting` to, na čem postava stojí, i s podlahami.

## Měření

`camera-testing.ts` pustí postavu 9 m/s po skutečné mapě a ptá se kamery v každém snímku. `camera-ride.test.ts` hlídá na osmi trasách a na celém hradě, z 10, 22 i 45 m, kývání, počet obratů,
trhnutí, místo postavy v obraze, nejdelší zakrytí kopcem a výšku nad zemí.
Druhá část testu běhá křivolace u nejstrmějších skal, otáčí tam pohled, sklápí ho a oddaluje a hlídá, že se obraz nikde nerozřízne o zem (`pictureClear`): osm rovných tras to nevidí. Kdo mění čísla v `camera-rig.ts`, ať měří víc cest než těch osm: co na jedné pomůže, jinde uškodí
(pohled dopředu na každý kopec, ne jen na skálu, ztrojnásobil trhnutí, přitažení až po zdvihu nechalo postavu za kopcem 0,7 s).

Zbývá: těsně u skal se kamera občas přisune o pár metrů naráz, hlavně při oddáleném pohledu, když se skála postaví do záběru. Bez toho by postava zmizela nebo by byla v obraze díra.
