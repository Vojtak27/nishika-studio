# Nishika N8000 Studio

Webový editor 3D wigglegramů z fotoaparátu **Nishika N8000** (4 objektivy, 4 půlformátová políčka).
Všechno běží lokálně v prohlížeči a fotky se nikam neodesílají.

**Aplikace:** https://vojtak27.github.io/nishika-studio/

## Co umí

0. **Galerie projektů:** projekt je album 3D fotek, například „Vánoce 2026“. Ukládá se jen v zařízení (IndexedDB v prohlížeči), žádný cloud.
   - Vrtící se náhledy, prohlížení přes celou obrazovku (vrtění, naklánění telefonem, prst nebo myš), promítání.
   - Uloženou fotku jde kdykoli znovu otevřít a upravit, protože se ukládají zdrojové snímky i všechna nastavení.
   - **Soubor `.nishika`:** celý projekt v jednom souboru pro přenos mezi telefonem, tabletem a PC nebo jako záloha. Jde o obyčejný ZIP (`nishika.json` + JPG snímky). Otevřít jde víc souborů najednou. Stejný projekt se sloučí: u každé fotky vyhraje novější verze a nic se nesmaže.

1. **Import:** Nishika dá na jedno běžné políčko 35mm filmu (36 × 24 mm) dva snímky, takže jedna 3D fotka zabere 2 políčka. Výchozí režim jsou proto **2 skeny z laborky**, každý se 2 snímky. Jde nahrát i 1 dlouhý pás se 4 snímky nebo 4 samostatné fotky. Snímky na skenu se najdou **automaticky** podle prázdných mezer a výsledek se zkontroluje proti formátu snímku (cca 17 × 24 mm). Posuvníky slouží k doladění, horní i dolní okraj zvlášť. Když animace „skáče“, tlačítko **Prohodit pořadí skenů** to srovná, protože film jde ve foťáku opačným směrem.
   - **Negativy z domácího skeneru:** barevný negativ se pozná a převede sám (odstraní se oranžová maska, všechny 4 snímky mají stejné nastavení, takže barvy neblikají). ČB negativ se přepne ručně. Načte i **TIFF** (8/16 bit, LZW/Deflate).
2. **Zarovnání:**
   - automatické: hrubé hledání na zmenšeném obrazu a zpřesnění v plném rozlišení, odolné vůči rozdílné expozici,
   - ruční: tažení myší nebo prstem, posun o 1 px šipkami (Shift = 10 px), jemné pootočení,
   - „rychlé ťuknutí“ na stejný bod na snímcích 1 → 4, případně na **2 body** – pak se dorovná i pootočení skenů.
3. **Úpravy:** jas, kontrast, sytost, teplota, vinětace, filmové zrno, sjednocení expozice, bezpečný ořez a poměr stran (4:5, 1:1, 9:16).
4. **3D náhled a export:**
   - **GIF:** společná paleta pro všechny snímky (median cut) a stabilní dithering, takže barvy mezi snímky neblikají,
   - **video** MP4/WebM, alespoň 4 s (Reels, Stories, TikTok),
   - **interaktivní 3D karta (.html):** jeden soubor, který se ovládá nakláněním telefonu nebo tažením prstu,
   - na mobilu tlačítko **Sdílet** (systémové sdílení do zpráv, Instagramu…), jinde se soubor rovnou stáhne.
5. **Instalace na plochu (PWA):** tlačítko „Instalovat“ (Android/Chrome/Edge), na iPhonu Sdílet → Přidat na plochu. Po instalaci funguje i offline.

## Struktura

```
index.html            HTML aplikace
assets/css/app.css    zkompilované styly (generuje se, needitovat ručně)
assets/js/app.js      UI a logika aplikace
assets/js/align.js    automatické zarovnání (template matching)
assets/js/gif.js      GIF enkodér (paleta, dithering, LZW)
assets/js/slicing.js  automatické nalezení políček na skenu
assets/js/negative.js převod negativů na pozitiv
assets/js/store.js    úložiště projektů v zařízení + soubor .nishika (ZIP bez knihoven)
assets/js/tiff.js     načítání TIFF (knihovny v assets/vendor/ se stáhnou až při potřebě)
assets/fonts/         písmo Inter (lokálně, kvůli offline režimu)
assets/icons/         ikony aplikace
sw.js                 service worker (offline, HTML vždy nejdřív ze sítě)
manifest.webmanifest  údaje pro instalaci na plochu
scripts/              pomocné skripty (změna verze)
src/input.css         zdroj stylů (Tailwind + vlastní CSS)
tailwind.config.js    konfigurace Tailwindu (barvy „temné komory“)
```

Aplikace nemá žádný build krok pro JavaScript. Sestavují se jen styly.

## Vývoj

```bash
npm install        # jednou
npm run build      # po změně tříd v HTML/JS nebo src/input.css → assets/css/app.css
npm run watch      # průběžné sestavování při vývoji
```

Lokální spuštění (ES moduly nefungují přes `file://`):

```bash
python3 -m http.server 8000
# a otevřít http://localhost:8000
```

## Nasazení a verze

GitHub Pages nasazuje větev `main` automaticky po každém pushi, obvykle do 1–2 minut.

Při vydání nové verze stačí jeden příkaz, který přepíše číslo na všech místech
(`package.json`, `index.html`, `sw.js`, `app.js`):

```bash
npm run bump -- 0.5.0
npm run build
```

Parametr `?v=` donutí prohlížeč stáhnout nové soubory. Aktuální verze je vidět v patičce aplikace.
Když web pořád ukazuje starou verzi, dej **Ctrl+F5** (Mac: **Cmd+Shift+R**). Na mobilu zavři a znovu otevři kartu.
