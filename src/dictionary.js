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

const POOLS = { consonant: new Set(config.CONSONANTS), vowel: new Set(config.VOWELS), tone: new Set(config.TONES) };
const typeOf = (c) => Object.keys(POOLS).find((t) => POOLS[t].has(c));

// Optional bonus letter for a 2-letter puzzle: taken from a real answer so enough words use all three.
// It comes from the letter types turned on, and never makes a second tone mark.
function pickBonus(letters, types) {
  const hasTone = letters.some((l) => POOLS.tone.has(l));
  const pool = new Set(types.filter((t) => !(t === 'tone' && hasTone)).flatMap((t) => [...POOLS[t]]));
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

// Which type each slot gets: one consonant, then each other slot picks evenly from the types
// turned on (at most one tone mark per puzzle).
function slotTypes(count, types) {
  const slots = ['consonant'];
  while (slots.length < count) {
    const allowed = types.filter((t) => !(t === 'tone' && slots.includes('tone')));
    slots.push(allowed[Math.floor(Math.random() * allowed.length)]);
  }
  return slots;
}

// types: letter types turned on (always includes 'consonant'). Letters are taken from a real word,
// so common letters come up more often and a puzzle is always solvable; then there must be enough answers.
function makePuzzle(count, types = ['consonant'], avoidKeys = new Set()) {
  types = config.LETTER_TYPES.filter((t) => t === 'consonant' || types.includes(t));
  for (let attempt = 0; attempt < 5; attempt++) {
    const slots = slotTypes(count, types);
    const need = {};
    for (const t of slots) need[t] = (need[t] || 0) + 1;
    for (let tries = 0; tries < 500; tries++) {
      const w = dict.list[Math.floor(Math.random() * dict.list.length)];
      const chars = [...new Set(w)];
      const letters = [];
      let ok = true;
      for (const t of Object.keys(need)) {
        const got = shuffle(chars.filter((c) => POOLS[t].has(c))).slice(0, need[t]);
        if (got.length < need[t]) { ok = false; break; }
        letters.push(...got);
      }
      if (!ok) continue;
      const ordered = shuffle(letters.filter((l) => !POOLS.consonant.has(l)));
      const final = [...letters.filter((l) => POOLS.consonant.has(l)), ...ordered];
      const key = [...final].sort().join('');
      if (avoidKeys.has(key)) continue;
      const solutions = countSolutions(final);
      if (solutions >= config.MIN_SOLUTIONS) {
        const bonus = count === 2 && Math.random() < config.BONUS_LETTER_CHANCE ? pickBonus(final, types) : null;
        return { letters: final, key, solutions, bonus };
      }
    }
  }
  throw new Error('Could not generate a puzzle');
}

module.exports = { normalize, has, scoreWord, containsAll, makePuzzle, typeOf, wordLength, size: dict.set.size, list: dict.list };
