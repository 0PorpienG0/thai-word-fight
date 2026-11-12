// Builds data/words.tsv (word<TAB>rarity level 0-3) from several open Thai word lists and frequency lists.
//
// Usage: node scripts/build-dictionary.js <raw-dir>
//
// <raw-dir> must contain (file names as below):
//   Word lists
//     words_th.txt          PyThaiNLP thai words           https://github.com/PyThaiNLP/pythainlp (pythainlp/corpus/words_th.txt)   Apache-2.0
//     th_TH.dic             LibreOffice Thai dictionary     https://github.com/LibreOffice/dictionaries (th_TH/th_TH.dic)          LGPL
//     libthai/*.txt         libthai tdict-*.txt             https://github.com/tlwg/libthai (data/)                                LGPL-2.1
//     thai_dict_words.txt   PyThaiNLP thai_dict (Wiktionary) first column of thai_dictionary.csv                                   CC-BY-SA-4.0
//     wiktionary_g2p.tsv    PyThaiNLP lexicon-thai G2P      https://github.com/PyThaiNLP/lexicon-thai (G2P/)                       CC-BY-4.0
//     volubilis.txt         VOLUBILIS headwords             PyPI thaiphon-data-volubilis (lexicon.db, column thai_word)            CC-BY-SA-4.0
//     synonym.csv           PyThaiNLP thai-synonym          https://github.com/PyThaiNLP/thai-synonym                              CC0
//   Frequency lists
//     tnc_freq.txt          Thai National Corpus            PyThaiNLP corpus                                                       CC0
//     ttc_freq.txt          Thai Textbook Corpus            PyThaiNLP corpus                                                       CC0
//     oscar_freq.csv        OSCAR web text (ICU tokens)     PyThaiNLP corpus oscar_icu                                             CC0
//
// Rarity:
//   1. Each corpus gives a Zipf value (log10 of occurrences per billion words); a word's value is the best of the three,
//      so a word that is common in any kind of text counts as known.
//   2. Words in no corpus are split into dictionary words that are in a corpus (e.g. ไฟไหม้ = ไฟ + ไหม้);
//      the compound takes its rarest part's value, minus a little for every extra part.
//   3. Words get a level by rank: most common 40% → 0, next 30% → 1, next 20% → 2, rarest 10% → 3.
//      Words that can't be scored at all get level 2.
const fs = require('fs');
const path = require('path');
const { normalize, wordLength, THAI_ONLY } = require('../src/thai');

const RAW = process.argv[2];
if (!RAW) {
  console.error('usage: node scripts/build-dictionary.js <raw-dir>');
  process.exit(1);
}
const OUT = path.join(__dirname, '..', 'data', 'words.tsv');
const MIN_LEN = 2;
const MIN_COUNT = 2; // a single hit in a corpus is noise
const PART_PENALTY = 0.5; // Zipf lost per extra part of a compound
const LEVEL_SHARES = [0.4, 0.3, 0.2, 0.1];
const UNSCORED_LEVEL = 2;

const read = (f) => fs.readFileSync(path.join(RAW, f), 'utf8').split(/\r?\n/);
const clean = (s) => normalize(s.trim());
const LEAD = 'เ-ไ'; // เ แ โ ใ ไ
const MARK = 'ัิ-ู็-๎'; // above/below vowels, tone marks, ็ ์ ํ
// Throws out broken entries: marks with nothing to sit on, a leading vowel with no consonant after it,
// words cut off mid-syllable, Pali/Sanskrit romanised forms with phinthu (ฺ), and repeat marks (ๆ).
const BROKEN = new RegExp(
  `^[${MARK}ะาำๅ]|[${LEAD}][${LEAD}${MARK}ะาำ]|[${LEAD}ั]$|[่-๋][่-๋]|[ฺๆ]`
);
const ok = (w) => THAI_ONLY.test(w) && !BROKEN.test(w) && wordLength(w) >= MIN_LEN;

// ---------- words ----------
const sources = {
  pythainlp: read('words_th.txt'),
  libreoffice: read('th_TH.dic').slice(1).map((l) => l.split(/[\s/]/)[0]),
  libthai: fs.readdirSync(path.join(RAW, 'libthai')).flatMap((f) => read(path.join('libthai', f))),
  wiktionary: [...read('thai_dict_words.txt').slice(1), ...read('wiktionary_g2p.tsv').map((l) => l.split('\t')[0])],
  volubilis: read('volubilis.txt'),
  synonym: read('synonym.csv').slice(1).flatMap((l) => {
    const cols = l.split(',');
    return [cols[0], ...(cols[2] || '').split('|')];
  }),
};
const words = new Map(); // word -> number of sources
for (const [name, list] of Object.entries(sources)) {
  const mine = new Set(list.map(clean).filter(ok));
  for (const w of mine) words.set(w, (words.get(w) || 0) + 1);
  console.log(`${name}: ${mine.size} words`);
}
console.log(`merged: ${words.size} words`);

// ---------- frequencies ----------
function loadFreq(file, sep, skipHeader) {
  const counts = new Map();
  let total = 0;
  const lines = read(file);
  for (let i = skipHeader ? 1 : 0; i < lines.length; i++) {
    const line = lines[i];
    const at = line.lastIndexOf(sep);
    if (at <= 0) continue;
    const w = clean(line.slice(0, at).replace(/^"|"$/g, ''));
    const c = Number(line.slice(at + 1));
    if (!THAI_ONLY.test(w) || !(c > 0)) continue;
    total += c;
    counts.set(w, (counts.get(w) || 0) + c);
  }
  return { counts, total };
}
const corpora = [loadFreq('tnc_freq.txt', '\t'), loadFreq('ttc_freq.txt', '\t'), loadFreq('oscar_freq.csv', ',', true)];
corpora.forEach((c, i) => console.log(`corpus ${i}: ${c.counts.size} types, ${c.total} tokens`));

// Best Zipf over the given corpora (all three by default).
function zipf(w, use = corpora) {
  let best = -Infinity;
  for (const c of use) {
    const n = c.counts.get(w);
    if (n >= MIN_COUNT) best = Math.max(best, Math.log10((n / c.total) * 1e9));
  }
  return best;
}

// Parts usable for splitting compounds: dictionary words seen in the hand-segmented corpora (TNC, TTC).
// OSCAR is machine-tokenised, so short fragments like ตะ or กระ look far more common there than they are.
const segmented = corpora.slice(0, 2);
const partZipf = new Map();
const directZipf = new Map();
for (const w of words.keys()) {
  const p = zipf(w, segmented);
  if (p > -Infinity) partZipf.set(w, p);
  const d = zipf(w);
  if (d > -Infinity) directZipf.set(w, d);
}
const MAX_PART = 20;
// Prefix syllables like กระ ประ ตะ มะ are listed as words but rarely mean anything alone,
// so they can't be parts (otherwise กระชุน would look as common as กระ).
const PREFIX = /^[ก-ฮ][รล]?ะ$/;
for (const w of [...partZipf.keys()]) if (PREFIX.test(w)) partZipf.delete(w);

// Split into the fewest known parts; ties go to the split whose rarest part is most common.
function splitZipf(w) {
  const chars = [...w];
  const n = chars.length;
  const best = new Array(n + 1).fill(null); // {parts, min}
  best[0] = { parts: 0, min: Infinity };
  for (let i = 0; i < n; i++) {
    if (!best[i]) continue;
    for (let j = i + 2; j <= Math.min(n, i + MAX_PART); j++) {
      if (i === 0 && j === n) continue; // the word itself is not a split
      const z = partZipf.get(chars.slice(i, j).join(''));
      if (z === undefined) continue;
      const cand = { parts: best[i].parts + 1, min: Math.min(best[i].min, z) };
      const cur = best[j];
      if (!cur || cand.parts < cur.parts || (cand.parts === cur.parts && cand.min > cur.min)) best[j] = cand;
    }
  }
  const r = best[n];
  if (!r) return null;
  return r.min - PART_PENALTY * (r.parts - 1);
}

const scored = [];
const unscored = [];
let viaSplit = 0;
// A compound can be undercounted as a token (tokenisers split it), so take the better of
// its own count and its parts' estimate.
for (const w of words.keys()) {
  const d = directZipf.has(w) ? directZipf.get(w) : null;
  const s = splitZipf(w);
  if (s !== null && (d === null || s > d)) viaSplit++;
  const z = d === null ? s : s === null ? d : Math.max(d, s);
  if (z === null) unscored.push(w);
  else scored.push([w, z]);
}
scored.sort((a, b) => b[1] - a[1]);

const level = new Map();
let start = 0;
LEVEL_SHARES.forEach((share, lv) => {
  const end = lv === LEVEL_SHARES.length - 1 ? scored.length : start + Math.round(scored.length * share);
  for (let i = start; i < end; i++) level.set(scored[i][0], lv);
  if (end > start) console.log(`level ${lv}: ${end - start} words, zipf ${scored[end - 1][1].toFixed(2)}..${scored[start][1].toFixed(2)}`);
  start = end;
});
for (const w of unscored) level.set(w, UNSCORED_LEVEL);
console.log(`direct ${directZipf.size}, via split ${viaSplit}, unscored ${unscored.length}`);

const out = [...level.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([w, lv]) => `${w}\t${lv}`);
fs.writeFileSync(OUT, out.join('\n') + '\n');
console.log(`wrote ${out.length} words to ${OUT}`);
