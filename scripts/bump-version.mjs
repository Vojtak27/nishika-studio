// Změní číslo verze na všech místech najednou.
// Použití:  npm run bump -- 0.5.0
import { readFileSync, writeFileSync } from 'node:fs';

const next = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(next || '')) {
  console.error('Zadej verzi ve tvaru x.y.z, např.: npm run bump -- 0.5.0');
  process.exit(1);
}

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const prev = pkg.version;
const files = ['package.json', 'index.html', 'sw.js', 'assets/js/app.js'];

for (const f of files) {
  const src = readFileSync(f, 'utf8');
  const out = src
    .replaceAll(`?v=${prev}`, `?v=${next}`)
    .replace(`"version": "${prev}"`, `"version": "${next}"`)
    .replace(`APP_VERSION = '${prev}'`, `APP_VERSION = '${next}'`)
    .replace(`const VERSION = '${prev}'`, `const VERSION = '${next}'`);
  if (out !== src) writeFileSync(f, out);
  console.log(`${out !== src ? '✔' : '–'} ${f}`);
}
console.log(`Verze ${prev} → ${next}`);
