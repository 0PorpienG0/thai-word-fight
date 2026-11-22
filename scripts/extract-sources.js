// Turns the big raw downloads into the small lists scripts/build-dictionary.js reads.
//
// Usage: node scripts/extract-sources.js <raw-dir>
//
// Reads from <raw-dir>:
//   thwiki-page.sql.gz      https://dumps.wikimedia.org/thwiki/latest/thwiki-latest-page.sql.gz
//   kaikki-en-thai.jsonl    https://kaikki.org/dictionary/Thai/kaikki.org-dictionary-Thai.jsonl
//   kaikki-thwikt.jsonl.gz  https://kaikki.org/thwiktionary/raw-wiktextract-data.jsonl.gz
// Writes to <raw-dir>:
//   wiki_titles.txt         article titles (main namespace, no redirects)
//   kaikki_en.tsv           word<TAB>pos<TAB>flag   (English Wiktionary, Thai entries)
//   kaikki_th.tsv           word<TAB>pos<TAB>flag   (Thai Wiktionary, Thai entries)
// flag is "bad" when every sense of the entry is a misspelling or an obsolete/archaic form
// (e.g. มาตราฐาน "รูปสะกดผิดของ มาตรฐาน", เฃียน "รูปเลิกใช้ของ เขียน"), otherwise empty.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');

const RAW = process.argv[2];
if (!RAW) {
  console.error('usage: node scripts/extract-sources.js <raw-dir>');
  process.exit(1);
}
function lines(file) {
  let s = fs.createReadStream(path.join(RAW, file));
  if (file.endsWith('.gz')) s = s.pipe(zlib.createGunzip());
  return readline.createInterface({ input: s, crlfDelay: Infinity });
}

// A bad sense is a misspelling, or an old *spelling* of another word (not an old word: ญวน, ไพร่ฟ้า stay).
const BAD_TEXT = /รูปสะกดผิด|รูปเลิกใช้|รูปโบราณ/;
function badSense(s) {
  const tags = s.tags || [];
  if (tags.includes('misspelling')) return true;
  if ((tags.includes('alt-of') || tags.includes('form-of')) && (tags.includes('obsolete') || tags.includes('archaic'))) return true;
  if ((s.categories || []).some((c) => BAD_TEXT.test(typeof c === 'string' ? c : c.name || ''))) return true;
  return (s.glosses || []).some((g) => /^(รูปสะกดผิดของ|รูปเลิกใช้ของ|รูปโบราณของ)/.test(g));
}
function entryRow(j) {
  const senses = j.senses || [];
  const bad = senses.length > 0 && senses.every(badSense);
  return `${j.word}\t${j.pos || ''}\t${bad ? 'bad' : ''}`;
}

(async () => {
  const titles = [];
  for await (const l of lines('thwiki-page.sql.gz')) {
    if (!l.startsWith('(')) continue;
    const re = /\((\d+),(\d+),'((?:[^'\\]|\\.)*)',(\d)/g;
    let m;
    while ((m = re.exec(l))) if (m[2] === '0' && m[4] === '0') titles.push(m[3].replace(/\\(.)/g, '$1'));
  }
  fs.writeFileSync(path.join(RAW, 'wiki_titles.txt'), titles.join('\n'));
  console.log('wikipedia titles:', titles.length);

  const en = [];
  for await (const l of lines('kaikki-en-thai.jsonl')) {
    try {
      const j = JSON.parse(l);
      if (j.word) en.push(entryRow(j));
    } catch {}
  }
  fs.writeFileSync(path.join(RAW, 'kaikki_en.tsv'), en.join('\n'));
  console.log('english wiktionary entries:', en.length);

  const th = [];
  for await (const l of lines('kaikki-thwikt.jsonl.gz')) {
    if (!l.includes('"lang_code": "th"')) continue;
    try {
      const j = JSON.parse(l);
      if (j.lang_code === 'th' && j.word) th.push(entryRow(j));
    } catch {}
  }
  fs.writeFileSync(path.join(RAW, 'kaikki_th.tsv'), th.join('\n'));
  console.log('thai wiktionary entries:', th.length);
})();
