const fs = require('fs');
const path = require('path');
const config = require('./config');

const DATA_DIR = path.join(__dirname, '..', 'data');

const { wordLength, normalize } = require('./thai');

// data/words.tsv is built by scripts/build-dictionary.js: word<TAB>rarity level (0 common … 3 very rare).
function load() {
  const level = new Map();
  for (const line of fs.readFileSync(path.join(DATA_DIR, 'words.tsv'), 'utf8').split(/\r?\n/)) {
    const [w, lv] = line.split('\t');
    if (w && wordLength(w) >= config.MIN_WORD_LENGTH) level.set(w, Number(lv) || 0);
  }
  return { set: level, list: [...level.keys()], level };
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

function countSolutions(letters) {
  let n = 0;
  for (const w of dict.list) if (containsAll(w, letters)) n++;
  return n;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Optional bonus letter for a 2-letter puzzle: taken from a real answer so enough words use all three.
function pickBonus(letters, mode) {
  const pool = new Set(mode === 'vowel' ? [...config.CONSONANTS, ...config.VOWELS] : config.CONSONANTS);
  const answers = dict.list.filter((w) => containsAll(w, letters));
  for (let tries = 0; tries < 60; tries++) {
    const w = answers[Math.floor(Math.random() * answers.length)];
    const cands = shuffle([...new Set(w)].filter((c) => pool.has(c) && !letters.includes(c)));
    for (const c of cands.slice(0, 3)) {
      let n = 0;
      for (const a of answers) if (a.includes(c) && ++n >= config.MIN_BONUS_SOLUTIONS) return c;
    }
  }
  return null;
}

// mode: 'consonant' | 'vowel'. Picks letters from a real word so a puzzle is always solvable,
// then checks there are enough answers overall.
function makePuzzle(count, mode, avoidKeys = new Set()) {
  const consSet = new Set(config.CONSONANTS);
  const vowSet = new Set(config.VOWELS);
  // In vowel mode a vowel is only a chance, not guaranteed.
  const withVowel = mode === 'vowel' && Math.random() < config.VOWEL_CHANCE;
  for (let tries = 0; tries < 500; tries++) {
    const w = dict.list[Math.floor(Math.random() * dict.list.length)];
    const chars = [...new Set(w)];
    const cons = shuffle(chars.filter((c) => consSet.has(c)));
    let letters;
    if (withVowel) {
      const vows = shuffle(chars.filter((c) => vowSet.has(c)));
      if (vows.length < 1 || cons.length < count - 1) continue;
      letters = [...cons.slice(0, count - 1), vows[0]];
    } else {
      if (cons.length < count) continue;
      letters = cons.slice(0, count);
    }
    const key = [...letters].sort().join('');
    if (avoidKeys.has(key)) continue;
    const solutions = countSolutions(letters);
    if (solutions >= config.MIN_SOLUTIONS) {
      const bonus = count === 2 && Math.random() < config.BONUS_LETTER_CHANCE ? pickBonus(letters, mode) : null;
      return { letters, key, solutions, bonus };
    }
  }
  throw new Error('Could not generate a puzzle');
}

module.exports = { normalize, has, scoreWord, containsAll, makePuzzle, wordLength, size: dict.set.size, list: dict.list };
