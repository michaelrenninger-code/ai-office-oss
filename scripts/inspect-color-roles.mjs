import { readFileSync, readdirSync } from 'node:fs';
import postcss from 'postcss';

const roles = [
  ['Navigation', /sidebar|navigation|ai-office-header/],
  ['Kopf & Werkzeugleiste', /heading|toolbar|header/],
  ['Formulare', /field|input|textarea|select\b|well13|switch/],
  [
    'Menüs & Dialoge',
    /popover|dialog|drawer|scrim|overlay|backdrop|dropdown|menu/,
  ],
  [
    'Interaktion',
    /selected|active|hover|focus|accent|stripe|ring|pressed|disabled/,
  ],
  ['Status', /unread|positive|success|error|warning|info|status|destructive/],
  ['Assistenz', /assistant|violet|lilac/],
  ['Diagramm & Kategorie', /chart|industry|chip|badge|label-accent|series/],
  ['Aktionen', /primary|button|control|action/],
  ['Kontur & Schatten', /border|line\b|shadow|outline|divide/],
  ['Schrift & Symbole', /foreground|ink|text-|stroke|fill|icon/],
  [
    'Flächen',
    /background|page|card|tile|muted|panel|secondary|surface|paper|bg-|canvas/,
  ],
];
const literal =
  /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{4}|[\da-f]{3})\b|(?:rgba?|hsla?|oklch|oklab|lch|lab|hwb|color)\(|\b(?:white|black|transparent|currentColor)\b/i;
const entries = [],
  declared = new Set(),
  referenced = new Set();
function record(file, line, selector, property, value) {
  const key = [
    value.match(/--ai-office-surface-[\w-]+/)?.[0],
    property.startsWith('--') ? property : '',
    value,
    selector,
    property,
  ];
  const group =
    key
      .map(
        (part) =>
          part &&
          roles.find(([, pattern]) => pattern.test(part.toLowerCase()))?.[0],
      )
      .find(Boolean) || 'Weitere';
  entries.push({
    group,
    file,
    line,
    selector,
    property,
    value,
    kind: literal.test(value)
      ? 'Direktwert / Fallback'
      : value.includes('var(')
        ? 'Variable'
        : 'Klasse / dynamisch',
  });
}
const files = readdirSync('client', { recursive: true })
  .map((name) => 'client/' + name)
  .filter((name) => /\.(css|[jt]sx?|m[jt]s)$/.test(name))
  .sort();
files.push(
  ...readdirSync('patches')
    .filter((name) => name.endsWith('.patch'))
    .map((name) => 'patches/' + name),
);
for (const file of files) {
  const source = readFileSync(file, 'utf8');
  for (const [, token] of source.matchAll(
    /var\(\s*(--ai-office-surface-[\w-]+)/g,
  ))
    referenced.add(token);
  if (file.endsWith('.css')) {
    postcss.parse(source, { from: file }).walkDecls((d) => {
      if (d.prop.startsWith('--ai-office-surface-')) declared.add(d.prop);
      if (
        !/color|background|shadow|border|outline|fill|stroke|caret|accent|decoration|^--/.test(
          d.prop,
        ) &&
        !literal.test(d.value) &&
        !d.value.includes('var(')
      )
        return;
      record(
        file,
        d.source.start.line,
        d.parent.selector ?? '@' + d.parent.name,
        d.prop,
        d.value,
      );
    });
  } else {
    source.split('\n').forEach((line, i) => {
      if (file.endsWith('.patch') && !line.startsWith('+')) return;
      const tokens = line.match(
        /\b(?:bg|text|border|ring|ring-offset|outline|divide|shadow|stroke|fill|accent|from|via|to|decoration|placeholder|caret)-[\w/.[\]()%#-]+|var\(--[\w-]+\)|#[\da-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|color-mix)\([^)]*\)|\b(?:color|background(?:Color|Image)?|borderColor|stroke|fill|boxShadow|outlineColor)\s*[:=]/g,
      );
      for (const token of new Set(tokens)) record(file, i + 1, '', '', token);
    });
  }
}
const missing = [...referenced].filter((name) => !declared.has(name));
const summary = {
  files: files.length,
  css: files.filter((f) => f.endsWith('.css')).length,
  roles: declared.size,
  entries: entries.length,
  missing,
};
if (missing.length) process.exitCode = 1;
if (process.argv.includes('--check')) console.log(JSON.stringify(summary));
else if (process.argv.includes('--html')) {
  console.log(`<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AI OFFICE · Farbatlas</title>
<style>body{background:#eeeae3;color:#342a24;font:15px/1.5 system-ui;margin:4vw}h1{font-size:30px;margin:4px 0}strong{color:#873d29}header{position:sticky;top:0;background:#eeeae3;padding:16px 0}select,input,button{padding:10px;border:1px solid #877665;border-radius:8px;background:#fffdf9;font:inherit;color:inherit}input{width:min(380px,75vw)}table{width:100%;border-collapse:collapse;table-layout:fixed}td,th{text-align:left;padding:10px;overflow-wrap:anywhere;border-bottom:1px solid #cec6bb}td{background:#faf8f3;font:13px/1.5 monospace}tr:nth-child(even) td{background:#f3efe9}i{display:inline-block;width:18px;height:18px;vertical-align:middle;border-radius:50%;border:1px solid #cec6bb;margin-right:8px}</style>
<strong>AI OFFICE</strong><h1>Farbatlas</h1>Quellcode-Index für ${summary.files} Dateien in Client und Patches · ${summary.roles} zentrale Flächenrollen. Treffer enthalten auch Rückfallwerte und mögliche Klassennamen. Die Zuordnung ist eine Suchhilfe.
<header><select id="group"><option value="">Alle Bereiche</option></select> <input type="search" placeholder="Rolle, Variable, Selektor oder Datei" aria-label="Suche" id="query"> <span id="amount"></span> <button id="prev">Zurück</button> <button id="next">Weiter</button></header>
<table><thead><tr><th>Bereich</th><th>Fundstelle</th><th>Selektor</th><th>Eigenschaft und Wert</th></tr></thead><tbody id="rows"></tbody></table>
<script>const data=${JSON.stringify(entries.map((e) => [e.group, e.file + ':' + e.line, e.selector, (e.property ? e.property + ': ' : '') + e.value])).replaceAll('<', '\\u003c')};
const [group,query,amount,prev,next,rows]=['group','query','amount','prev','next','rows'].map(id=>document.getElementById(id));
for(const name of [...new Set(data.map(row=>row[0]))].sort())group.add(new Option(name,name));
let page=0;
function render(){const q=query.value.toLowerCase();const found=data.filter(row=>(!group.value||row[0]===group.value)&&row.join(' ').toLowerCase().includes(q));rows.replaceChildren();const start=page*80;prev.disabled=!page;next.disabled=start+80>=found.length;amount.textContent=(found.length?start+1:0)+'–'+Math.min(start+80,found.length)+' von '+found.length;for(const row of found.slice(start,start+80)){const tr=rows.insertRow();for(const val of row){const cell=tr.insertCell();cell.textContent=val}const color=row[3].split(': ').at(-1);if(color.startsWith('#')&&CSS.supports('color',color)){const dot=document.createElement('i');dot.style.backgroundColor=color;tr.lastChild.prepend(dot)}}}
prev.onclick=()=>{page--;render();scrollTo(0,0)};next.onclick=()=>{page++;render();scrollTo(0,0)};query.oninput=group.onchange=()=>{page=0;render()};query.value='--ai-office-surface-';render();</script></html>`);
} else console.log(JSON.stringify({ summary, entries }));
