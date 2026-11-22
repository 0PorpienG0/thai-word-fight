const fs = require('fs');
const path = require('path');
const config = require('./config');

const DATA_DIR = path.join(__dirname, '..', 'data');

const { wordLength, normalize } = require('./thai');

// data/words.tsv is built by scripts/build-dictionary.js: word<TAB>rarity level (0 common … 3 very rare)<TAB>core (1/0).
// Core words come from real dictionaries; the rest (mostly Wikipedia names) are accepted answers
// but never shape a puzzle: letters, answer counts and uncommon letters all come from core words.
function load() {
  const level = new Map();
  const core = [];
  for (const line of fs.readFileSync(path.join(DATA_DIR, 'words.tsv'), 'utf8').split(/\r?\n/)) {
    const [w, lv, isCore] = line.split('\t');
    if (!w || wordLength(w) < config.MIN_WORD_LENGTH) continue;
    level.set(w, Number(lv) || 0);
    if (isCore !== '0') core.push(w);
  }
  return { set: level, list: [...level.keys()], level, core, coreSet: new Set(core) };
}

const dict = load();

function has(word) {
  return dict.set.has(word);
}

function scoreWord(word, scoring = 'total') {
  const len = wordLength(word);
  const table = config.LENGTH_POINTS;
  const lengthPts = scoring === 'best' ? config.bestLengthPoints(len) : table[Math.min(len, table.length - 1)];
  const rarity = config.RARITY_BONUS[dict.level.get(word) || 0];
  return { length: len, lengthPts, rarity, base: lengthPts + rarity };
}

function containsAll(word, letters) {
  return letters.every((l) => word.includes(l));
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const POOLS = { consonant: new Set(config.CONSONANTS), vowel: new Set(config.VOWELS), tone: new Set(config.TONES) };
const typeOf = (c) => Object.keys(POOLS).find((t) => POOLS[t].has(c));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// Words holding each game letter (an index, so counting a puzzle's answers only scans its rarest letter's words).
const WORDS_WITH = new Map(Object.values(POOLS).flatMap((set) => [...set].map((c) => [c, []])));
for (const w of dict.core) for (const c of new Set(w)) if (WORDS_WITH.has(c)) WORDS_WITH.get(c).push(w);
const wordsWith = (letters) => letters.reduce((best, l) => {
  const ws = WORDS_WITH.get(l) || dict.core.filter((w) => w.includes(l));
  return !best || ws.length < best.length ? ws : best;
}, null) || dict.core;

// How many core words use each game letter (weights the uncommon-letter draw). Uncommon letters: config.UNCOMMON_LETTERS.
const LETTER_WORDS = new Map([...WORDS_WITH].map(([c, ws]) => [c, ws.length]));
const UNCOMMON = new Set([...config.UNCOMMON_LETTERS].filter((c) => LETTER_WORDS.has(c)));
const isUncommon = (c) => UNCOMMON.has(c);
const letterWeight = (c) => (config.LETTER_WEIGHT && config.LETTER_WEIGHT[c]) ?? 1;
// Pick one of the fitting letters; a down-weighted letter (LETTER_WEIGHT) is often swapped for another one.
function pickLetter(fits) {
  const c = pick(fits);
  if (fits.length > 1 && Math.random() >= letterWeight(c)) return pick(fits.filter((x) => x !== c));
  return c;
}

// One uncommon letter from the types turned on, weighted by how many words use it (ผ ~5× more often than ฮ).
function pickUncommon(types, avoid = new Set()) {
  const ofTypes = [...UNCOMMON].filter((c) => types.includes(typeOf(c)));
  const fresh = ofTypes.filter((c) => !avoid.has(c));
  const cands = fresh.length ? fresh : ofTypes;
  const weight = (c) => LETTER_WORDS.get(c) * letterWeight(c);
  let r = Math.random() * cands.reduce((s, c) => s + weight(c), 0);
  for (const c of cands) if ((r -= weight(c)) < 0) return c;
  return cands[cands.length - 1];
}

// Everyday words: common rarity level and short. Puzzles need enough of them to be fair.
const isEveryday = (w) => !dict.level.get(w) && wordLength(w) <= config.EVERYDAY_MAX_LENGTH;
const answerCounts = new Map(); // letter set → counts (the same sets come up again and again)
function countAnswers(letters) {
  const key = [...letters].sort().join('');
  if (answerCounts.has(key)) return answerCounts.get(key);
  let all = 0, everyday = 0;
  for (const w of wordsWith(letters)) if (containsAll(w, letters)) { all++; if (isEveryday(w)) everyday++; }
  if (answerCounts.size > 200000) answerCounts.clear();
  answerCounts.set(key, { all, everyday });
  return { all, everyday };
}

// A random everyday answer, shown on the reveal when nobody found a word.
function exampleAnswer(letters) {
  const pool = wordsWith(letters).filter((w) => isEveryday(w) && containsAll(w, letters));
  return pool.length ? pick(pool) : null;
}

// Optional bonus letter for a 2-letter puzzle: taken from a real answer so enough words use all three.
// It comes from the letter types turned on, never makes a second mark, and is common when commonOnly.
function pickBonus(letters, types, commonOnly) {
  const hasTone = letters.some((l) => POOLS.tone.has(l));
  const pool = new Set(
    types.filter((t) => !(t === 'tone' && hasTone)).flatMap((t) => [...POOLS[t]]).filter((c) => !(commonOnly && UNCOMMON.has(c))),
  );
  const answers = wordsWith(letters).filter((w) => containsAll(w, letters));
  for (let tries = 0; tries < 60; tries++) {
    const w = answers[Math.floor(Math.random() * answers.length)];
    // Down-weighted letters (config.LETTER_WEIGHT) are skipped part of the time here too.
    const cands = shuffle([...new Set(w)].filter((c) => pool.has(c) && !letters.includes(c) && Math.random() < letterWeight(c)));
    for (const c of cands.slice(0, 3)) {
      let n = 0;
      for (const a of answers) if (a.includes(c) && ++n >= config.MIN_BONUS_SOLUTIONS) return c;
    }
  }
  return null;
}

// Which type each slot gets: one consonant, then each other slot picks from the types turned on,
// weighted by config.TYPE_WEIGHT (at most one mark per puzzle).
function slotTypes(count, types) {
  const slots = ['consonant'];
  while (slots.length < count) {
    const allowed = types.filter((t) => !(t === 'tone' && slots.includes('tone')));
    const w = (t) => config.TYPE_WEIGHT[t] ?? 1;
    let r = Math.random() * allowed.reduce((s, t) => s + w(t), 0);
    slots.push(allowed.find((t) => (r -= w(t)) < 0) || allowed[allowed.length - 1]);
  }
  return slots;
}

// How a puzzle treats uncommon letters: 'any' (plain draw), 'one' (exactly one) or 'common' (none).
// A game passes the rule itself (it plans Medium's rounds); a difficulty name picks one per puzzle.
function uncommonRule(difficulty) {
  if (['any', 'one', 'common'].includes(difficulty)) return difficulty;
  if (difficulty === 'hard') return 'one';
  if (difficulty === 'medium') return Math.random() < config.MEDIUM_UNCOMMON_CHANCE ? 'one' : 'common';
  return 'any';
}

// types: letter types turned on (always includes 'consonant'). Letters are taken from a real word,
// so common letters come up more often and a puzzle is always solvable; then there must be enough answers.
// In a 'one' puzzle the uncommon letter comes from pickUncommon (weighted across all types turned on).
// avoidUncommon: uncommon letters already used this game (not drawn again while others are left).
function makePuzzle(count, types = ['consonant'], avoidKeys = new Set(), difficulty = 'easy', avoidUncommon = new Set()) {
  types = config.LETTER_TYPES.filter((t) => t === 'consonant' || types.includes(t));
  const rule = uncommonRule(difficulty);
  // Keep the drawn uncommon letter for most attempts so the odds stay weighted; redraw only as a fallback.
  const firstRare = rule === 'one' ? pickUncommon(types, avoidUncommon) : null;
  for (let attempt = 0; attempt < 14; attempt++) {
    const slots = slotTypes(count, types);
    let rareSlot = -1;
    const rare = rule !== 'one' ? null : attempt < 6 ? firstRare : pickUncommon(types, avoidUncommon);
    if (rare) {
      const rareType = typeOf(rare);
      rareSlot = slots.indexOf(rareType);
      if (rareSlot < 0) slots[(rareSlot = 1 + Math.floor(Math.random() * (count - 1)))] = rareType;
    }
    const source = rare ? WORDS_WITH.get(rare) : dict.core;
    for (let tries = 0; tries < 500; tries++) {
      const chars = [...new Set(pick(source))];
      const letters = [];
      for (let i = 0; i < slots.length; i++) {
        const fits = chars.filter((c) => POOLS[slots[i]].has(c) && !letters.includes(c) &&
          (i === rareSlot ? c === rare : rule === 'any' || !UNCOMMON.has(c)));
        if (!fits.length) break;
        letters.push(pickLetter(fits));
      }
      if (letters.length < count) continue;
      const final = [...letters.filter((l) => POOLS.consonant.has(l)), ...shuffle(letters.filter((l) => !POOLS.consonant.has(l)))];
      const key = [...final].sort().join('');
      if (avoidKeys.has(key)) continue;
      const { all: solutions, everyday } = countAnswers(final);
      if (solutions >= config.MIN_SOLUTIONS && everyday >= config.MIN_EVERYDAY_SOLUTIONS) {
        const bonus = count === 2 && Math.random() < config.BONUS_LETTER_CHANCE ? pickBonus(final, types, rule !== 'any') : null;
        return { letters: final, key, solutions, everyday, bonus, uncommon: final.filter(isUncommon) };
      }
    }
  }
  // Last resort (very rare, e.g. ฮ + two common consonants): a plain puzzle beats a broken round.
  if (rule !== 'any') return makePuzzle(count, types, avoidKeys, 'any');
  throw new Error('Could not generate a puzzle');
}

module.exports = {
  normalize, has, scoreWord, containsAll, makePuzzle, exampleAnswer, isEveryday, typeOf, isUncommon, wordLength,
  uncommonLetters: [...UNCOMMON], size: dict.set.size, list: dict.list, core: dict.core,
};
