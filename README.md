# Nishika N8000 Studio

Webový editor 3D wigglegramů z fotoaparátu **Nishika N8000** (4 objektivy, 4 půlformátová políčka).
Všechno běží lokálně v prohlížeči a fotky se nikam neodesílají.

**Aplikace:** https://vojtak27.github.io/nishika-studio/

## Co umí

1. **Import:** 4 samostatné fotky, 2 skeny po dvou políčkách, nebo 1 dlouhý pás se 4 políčky (s posuvníky pro okraje a mezery).
2. **Zarovnání:**
   - automatické: hrubé hledání na zmenšeném obrazu a zpřesnění v plném rozlišení, odolné vůči rozdílné expozici,
   - ruční: tažení myší nebo prstem, posun o 1 px šipkami (Shift = 10 px), jemné pootočení,
   - „rychlé ťuknutí“ na stejný bod na snímcích 1 → 4.
3. **Úpravy:** jas, kontrast, sytost, teplota, vinětace, filmové zrno, sjednocení expozice, bezpečný ořez a poměr stran (4:5, 1:1, 9:16).
4. **3D náhled a export:**
   - **GIF:** společná paleta pro všechny snímky (median cut) a stabilní dithering, takže barvy mezi snímky neblikají,
   - **video** MP4/WebM, alespoň 4 s (Reels, Stories, TikTok),
   - **interaktivní 3D karta (.html):** jeden soubor, který se ovládá nakláněním telefonu nebo tažením prstu.

## Struktura

```
index.html            HTML aplikace
assets/css/app.css    zkompilované styly (generuje se, needitovat ručně)
assets/js/app.js      UI a logika aplikace
assets/js/align.js    automatické zarovnání (template matching)
assets/js/gif.js      GIF enkodér (paleta, dithering, LZW)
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

Při vydání nové verze zvyš číslo na těchto místech:

- `APP_VERSION` v `assets/js/app.js`,
- `?v=…` u CSS a JS v `index.html` a u importů na začátku `app.js`,
- `version` v `package.json`.

Parametr `?v=` donutí prohlížeč stáhnout nové soubory. Aktuální verze je vidět v patičce aplikace.
Když web pořád ukazuje starou verzi, dej **Ctrl+F5** (Mac: **Cmd+Shift+R**). Na mobilu zavři a znovu otevři kartu.
