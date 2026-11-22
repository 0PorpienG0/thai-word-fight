// Builds data/words.tsv (word<TAB>rarity level 0-3<TAB>core flag 1/0) from open Thai word lists and frequency lists.
//
// Usage: node scripts/build-dictionary.js <raw-dir>
//
// <raw-dir> must contain (file names as below):
//   Word lists
//     words_th.txt          PyThaiNLP thai words             https://github.com/PyThaiNLP/pythainlp (pythainlp/corpus/words_th.txt)   Apache-2.0
//     th_TH.dic             LibreOffice Thai dictionary      https://github.com/LibreOffice/dictionaries (th_TH/th_TH.dic)          LGPL
//     libthai/*.txt         libthai tdict-*.txt              https://github.com/tlwg/libthai (data/)                                LGPL-2.1
//     thai_dict.csv         PyThaiNLP thai_dict (Wiktionary) pythainlp-corpus release thai_dict-v1.0                               CC-BY-SA-4.0
//     wiktionary_g2p.tsv    PyThaiNLP lexicon-thai G2P       https://github.com/PyThaiNLP/lexicon-thai (G2P/)                       CC-BY-4.0
//     volubilis.txt         VOLUBILIS headwords              PyPI thaiphon-data-volubilis (lexicon.db, column thai_word)            CC-BY-SA-4.0
//     synonym.csv           PyThaiNLP thai-synonym           https://github.com/PyThaiNLP/thai-synonym                              CC0
//     kaikki_en.tsv         English Wiktionary, Thai words   made by scripts/extract-sources.js (word, pos, bad flag)               CC-BY-SA-4.0
//     kaikki_th.tsv         Thai Wiktionary, Thai words      made by scripts/extract-sources.js (word, pos, bad flag)               CC-BY-SA-4.0
//     wiki_titles.txt       Thai Wikipedia article titles    made by scripts/extract-sources.js                                     CC-BY-SA-4.0
//   Frequency lists
//     tnc_freq.txt          Thai National Corpus             PyThaiNLP corpus                                                       CC0
//     ttc_freq.txt          Thai Textbook Corpus             PyThaiNLP corpus                                                       CC0
//     oscar_freq.csv        OSCAR web text (ICU tokens)      PyThaiNLP corpus oscar_icu                                             CC0
//     tnc_2gram.txt         TNC word pairs                   pythainlp-corpus release tnc-v2017 (201705_2gram.txt)                  CC0
//
// Words:
//   - "Core" words come from the dictionaries and Wiktionary; puzzles are built from core words only.
//   - Wikipedia titles (places, animals, foods, people …) are accepted answers but not core.
//   - การ/ความ/นัก/ผู้ + a verb or adjective is added only when real text uses the pair often enough
//     (TNC word pairs), so made-up forms like การสวย never get in. Thai Wiktionary's own
//     การ/ความ/นัก/ผู้ entries go through the same check.
//   - OSCAR web tokens are not used as a word source: its machine tokeniser leaves too many fragments (เตอร์, ชั่น).
//
// Rarity:
//   1. Each corpus gives a Zipf value (log10 of occurrences per billion words); a word's value is the best of the three,
//      so a word that is common in any kind of text counts as known.
//   2. Words in no corpus are split into dictionary words that are in a corpus (e.g. ไฟไหม้ = ไฟ + ไหม้);
//      the compound takes its rarest part's value, minus a little for every extra part.
//   3. Level cut-offs are set by rank among core words: most common 40% → 0, next 30% → 1, next 20% → 2,
//      rarest 10% → 3. The same cut-offs then apply to every word. Words that can't be scored at all get level 2.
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
const VOWEL_MARK = 'ัิ-ู็'; // above/below vowels and ็
const TONE = '่-๋';
// Throws out entries that break Thai spelling rules:
const BROKEN = new RegExp([
  `^[${MARK}ะาำๅ]`, // starts with a mark or a following vowel
  `^.์`, // ์ on the first letter (ช์อง)
  `[${LEAD}][${LEAD}${MARK}ะาำ]`, // leading vowel with no consonant after it
  `[${LEAD}ั]$`, // cut off mid-syllable
  `ั[ะาำเ-ไ${VOWEL_MARK}]`, // ั followed by a vowel (น้ำหนัา, ได้จังหวัะ)
  `[${TONE}][${TONE}]`, // two tone marks
  `[${VOWEL_MARK}][${VOWEL_MARK}]`, // two vowels on one letter (อาวุูธ, เหมืิอน)
  `[${TONE}์][${VOWEL_MARK}]`, // tone mark typed before the vowel (ท่ี่)
  `็[${TONE}]|[${TONE}]็`, // ็ with a tone mark (เด็๋ก)
  `[ะาำเ-ไๅ][${TONE}์${VOWEL_MARK}]`, // a mark on a vowel letter (พะ่, รักษาู)
  `[ฺๆฃฅ]`, // phinthu (romanised Pali), repeat mark, and the obsolete letters ฃ ฅ
].join('|'));
const ok = (w) => THAI_ONLY.test(w) && !BROKEN.test(w) && wordLength(w) >= MIN_LEN;

// Known misspellings and obsolete spellings:
//  - data/blocklist.txt: typos checked by hand (ห้วใจ, โอกาศ, ทรมาณ …), one per line, # for comments.
//  - Wiktionary entries flagged "bad" by scripts/extract-sources.js (มาตราฐาน, เฃียน, เกมส์ …), unless the word
//    also has a real entry in either Wiktionary (คับ "tight" stays though it is also a misspelling of ครับ).
const blocked = new Set(
  fs.readFileSync(path.join(__dirname, '..', 'data', 'blocklist.txt'), 'utf8').split(/\r?\n/)
    .map((l) => l.replace(/#.*/, '').trim()).filter(Boolean).map((w) => normalize(w)),
);

// ---------- words ----------
const sources = {
  pythainlp: read('words_th.txt'),
  libreoffice: read('th_TH.dic').slice(1).map((l) => l.split(/[\s/]/)[0]),
  libthai: fs.readdirSync(path.join(RAW, 'libthai')).flatMap((f) => read(path.join('libthai', f))),
  wiktionary: [
    ...read('thai_dict.csv').slice(1).map((l) => l.slice(0, l.indexOf(','))),
    ...read('wiktionary_g2p.tsv').map((l) => l.split('\t')[0]),
    ...read('kaikki_en.tsv').map((l) => l.split('\t')).filter((c) => c[2] !== 'bad').map((c) => c[0]),
  ],
  volubilis: read('volubilis.txt'),
  synonym: read('synonym.csv').slice(1).flatMap((l) => {
    const cols = l.split(',');
    return [cols[0], ...(cols[2] || '').split('|')];
  }),
};
const words = new Map(); // word -> number of sources
const core = new Set();
function addAll(name, list, isCore = true) {
  const mine = new Set(list.map(clean).filter(ok));
  let added = 0;
  for (const w of mine) {
    if (!words.has(w)) added++;
    words.set(w, (words.get(w) || 0) + 1);
    if (isCore) core.add(w);
  }
  console.log(`${name}: ${mine.size} words, ${added} new`);
}
for (const [name, list] of Object.entries(sources)) addAll(name, list);

// Word pairs from TNC, for checking derived words.
const PREFIXES = ['การ', 'ความ', 'นัก', 'ผู้'];
const unigram = new Map();
for (const l of read('tnc_freq.txt')) {
  const [w, c] = l.split('\t');
  if (w) unigram.set(clean(w), Number(c));
}
const pairs = new Map();
for (const l of read('tnc_2gram.txt')) {
  const [x, y, c] = l.split('\t');
  if (PREFIXES.includes(x)) pairs.set(x + '|' + clean(y), Number(c));
}
const MIN_PAIR = 3; // seen together at least this often
const MIN_PAIR_SHARE = 0.02; // … and in at least 2% of the base word's uses (drops การควร, ผู้ปิด)
function attested(prefix, base) {
  const c = pairs.get(prefix + '|' + base) || 0;
  return c >= MIN_PAIR && c / (unigram.get(base) || 1) >= MIN_PAIR_SHARE;
}
const derivedPrefix = (w) => PREFIXES.find((p) => w.startsWith(p) && w.length > p.length);

// Thai Wiktionary: its many การ/ความ entries must pass the word-pair check like derived words.
const thWikt = read('kaikki_th.tsv').map((l) => l.split('\t')).filter((c) => c[2] !== 'bad').map((c) => clean(c[0]));
addAll('thai wiktionary', thWikt.filter((w) => {
  const p = derivedPrefix(w);
  return words.has(w) || !p || attested(p, w.slice(p.length));
}));

// Derived words: การ + verb, ความ + verb/adjective, นัก + verb, ผู้ + verb.
const RULES = { 'การ': ['verb'], 'ความ': ['verb', 'adj'], 'นัก': ['verb'], 'ผู้': ['verb'] };
const pos = new Map();
function tag(w, p) {
  w = clean(w);
  if (!pos.has(w)) pos.set(w, new Set());
  pos.get(w).add(p);
}
for (const f of ['kaikki_en.tsv', 'kaikki_th.tsv']) for (const l of read(f)) {
  const [w, p] = l.split('\t');
  if (p === 'verb' || p === 'adj') tag(w, p);
}
for (const l of read('thai_dict.csv').slice(1)) {
  const i = l.indexOf(',');
  const m = l.slice(i + 1);
  if (m.includes('คำกริยา')) tag(l.slice(0, i), 'verb');
  if (m.includes('คำคุณศัพท์') || m.includes('คำวิเศษณ์')) tag(l.slice(0, i), 'adj');
}
const derived = [];
for (const [base, ps] of pos) for (const [p, need] of Object.entries(RULES)) {
  if (need.some((x) => ps.has(x)) && attested(p, base)) derived.push(p + base);
}
addAll('derived', derived);

// Wikipedia titles: accepted answers, not core. List pages are not words.
// Long titles are article names rather than words (การประเมินกรณีข้อกังวลเรื่อง…), so they stop at WIKI_MAX_LENGTH letters.
const LIST_PAGE = /^(รายชื่อ|รายนาม|รายพระนาม)/;
const WIKI_MAX_LENGTH = 15;
addAll('wikipedia', read('wiki_titles.txt').filter((t) => !LIST_PAGE.test(t) && wordLength(clean(t)) <= WIKI_MAX_LENGTH), false);

// Remove known misspellings and obsolete spellings (see `blocked` above).
const wiktBad = new Set();
const wiktGood = new Set();
for (const f of ['kaikki_en.tsv', 'kaikki_th.tsv']) for (const l of read(f)) {
  const [w, , flag] = l.split('\t');
  (flag === 'bad' ? wiktBad : wiktGood).add(clean(w));
}
let removed = 0;
for (const w of [...words.keys()]) {
  const misspelt = wiktBad.has(w) && !wiktGood.has(w);
  if (blocked.has(w) || misspelt) {
    words.delete(w);
    core.delete(w);
    removed++;
  }
}
console.log(`removed ${removed} misspellings (${blocked.size} in blocklist.txt)`);
console.log(`merged: ${words.size} words, ${core.size} core`);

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

// Cut-offs come from core words only, so adding many names doesn't shift what counts as common.
const coreScores = scored.filter(([w]) => core.has(w)).map(([, z]) => z);
const cuts = [];
let acc = 0;
for (const share of LEVEL_SHARES.slice(0, -1)) {
  acc += share;
  cuts.push(coreScores[Math.min(coreScores.length - 1, Math.round(coreScores.length * acc) - 1)]);
}
console.log('level cut-offs (zipf):', cuts.map((z) => z.toFixed(2)).join(' / '));
const level = new Map();
for (const [w, z] of scored) {
  let lv = 0;
  while (lv < cuts.length && z < cuts[lv]) lv++;
  level.set(w, lv);
}
for (const w of unscored) level.set(w, UNSCORED_LEVEL);
const perLevel = [0, 0, 0, 0];
for (const lv of level.values()) perLevel[lv]++;
console.log('words per level:', perLevel.join(' / '));
console.log(`direct ${directZipf.size}, via split ${viaSplit}, unscored ${unscored.length}`);

const out = [...level.entries()]
  .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  .map(([w, lv]) => `${w}\t${lv}\t${core.has(w) ? 1 : 0}`);
fs.writeFileSync(OUT, out.join('\n') + '\n');
console.log(`wrote ${out.length} words to ${OUT}`);
