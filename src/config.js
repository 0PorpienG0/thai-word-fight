// All tunable game numbers live here.
// Timings can be overridden with env vars (handy for tests): ROUND_SECONDS, COUNTDOWN_SECONDS, REVEAL_SECONDS_BASE, REVEAL_SECONDS_PER_PLAYER
const num = (name, def) => (process.env[name] !== undefined ? Number(process.env[name]) : def);

module.exports = {
  ROUNDS: 5,
  ROUND_SECONDS: num('ROUND_SECONDS', 30),
  COUNTDOWN_SECONDS: num('COUNTDOWN_SECONDS', 3),
  // Reveal screen length = base + per player (capped); host can skip it.
  // One card per player + one MVP card, ~3.5 s each.
  REVEAL_SECONDS_BASE: num('REVEAL_SECONDS_BASE', 4.5),
  REVEAL_SECONDS_PER_PLAYER: num('REVEAL_SECONDS_PER_PLAYER', 3.5),
  REVEAL_SECONDS_MAX: num('REVEAL_SECONDS_MAX', 45),
  // The reveal shows a player card for at most this many players (the round's top 5).
  REVEAL_PLAYER_CARDS: 5,

  // How many letters per round: rounds 1-3 always 2, rounds 4-5 randomly 2 or 3.
  lettersForRound(round) {
    if (round <= 3) return 2;
    return Math.random() < 0.5 ? 2 : 3;
  },
  // A puzzle must have at least this many dictionary answers,
  MIN_SOLUTIONS: 30,
  // and at least this many everyday answers (common rarity level, up to EVERYDAY_MAX_LENGTH letters).
  // When nobody finds a word, the reveal shows one of these as an example answer.
  MIN_EVERYDAY_SOLUTIONS: 10,
  EVERYDAY_MAX_LENGTH: 6,

  // Total scoring: points by word length (index = length). 10+ uses the last value (capped).
  LENGTH_POINTS: [0, 0, 20, 30, 45, 60, 80, 100, 120, 145, 170],
  MIN_WORD_LENGTH: 2,
  // "Best word" scoring: only each player's best word counts, no length cap.
  // Steps grow +10, +15, +20, +25, +30, then stay at +30 per letter:
  // 2→10, 3→20, 4→35, 5→55, 6→80, 7→110, 8→140, 9→170, 10→200, 15→350, 20→500 …
  BEST_LENGTH_POINTS: [0, 0, 10, 20, 35, 55, 80, 110],
  BEST_POINTS_PER_EXTRA_LETTER: 30,
  bestLengthPoints(len) {
    const t = this.BEST_LENGTH_POINTS;
    return len < t.length ? t[len] : t[t.length - 1] + (len - (t.length - 1)) * this.BEST_POINTS_PER_EXTRA_LETTER;
  },
  SCORINGS: ['total', 'best'],

  // Rarity bonus by level from data/words.tsv: common 40% / uncommon 30% / rare 20% / very rare 10%.
  RARITY_BONUS: [0, 10, 20, 30],

  // Letter types the host can turn on. Consonants are always on; every puzzle has at least one.
  // The other slots each pick a type from the ones turned on with equal chance (at most one mark).
  // 'tone' is the Marks group: tone marks plus ็ and ์ (they sit on top of a letter, so one per puzzle).
  LETTER_TYPES: ['consonant', 'vowel', 'tone'],
  // How likely each type is for those other slots (relative). Marks are half as likely as the others.
  TYPE_WEIGHT: { consonant: 1, vowel: 1, tone: 0.5 },

  // Difficulty: how often a puzzle gets one uncommon letter (UNCOMMON_LETTERS: the letters in fewest words).
  // easy = plain draw from real words (common letters come up more often);
  // medium = 2 or 3 rounds of each game (never round 1, a warm-up) get exactly one uncommon letter,
  //          the rest use common letters only (MEDIUM_UNCOMMON_CHANCE is the per-puzzle odds outside a game);
  // hard = every round has exactly one uncommon letter. The other letters (and any bonus letter) are common.
  // The uncommon letter is drawn from all types turned on together, weighted by how many words use it,
  // and the same uncommon letter never comes up twice in one game.
  DIFFICULTIES: ['easy', 'medium', 'hard'],
  // Fixed list (was "in fewer than 10,000 words" with the 119k-word dictionary). Kept fixed so adding words
  // never changes the difficulty; ไ, ื and โ are within 250 words of each other, so no single cut-off would do.
  UNCOMMON_LETTERS: 'ฉซญฐณถธผฝฟภศษฮึืโใำ๊๋็',
  MEDIUM_UNCOMMON_CHANCE: 0.5,
  MEDIUM_UNCOMMON_ROUNDS: [2, 3],
  // Letters that should come up less often than their word count says (1 = normal, 0.5 = half as often).
  // ื โ ำ sit just under the uncommon line and would otherwise fill a third of Hard rounds.
  LETTER_WEIGHT: { '็': 0.5, '๊': 0.5, 'ื': 0.6, 'โ': 0.6, 'ำ': 0.6 },

  // Banned words: a submitted word that contains any of these is refused. A new room starts with the default
  // list; the host can remove, add, reset or clear it in the lobby.
  DEFAULT_BANNED_WORDS: ['น้ำ', 'การ', 'ความ', 'ประเทศ', 'จังหวัด', 'หนังสือ'],
  MAX_BANNED_WORDS: 30,
  MAX_BANNED_LENGTH: 30,

  THREE_LETTER_MULTIPLIER: 1.25,

  // 2-letter rounds may get an optional bonus letter: words that also use it score ×BONUS_LETTER_MULTIPLIER.
  BONUS_LETTER_CHANCE: num('BONUS_LETTER_CHANCE', 0.3),
  BONUS_LETTER_MULTIPLIER: 1.25,
  // Word points are rounded to the nearest multiple of this (so they always end in 0 or 5).
  ROUND_POINTS_TO: 5,
  MIN_BONUS_SOLUTIONS: 10,

  MVP_BONUS: 20,
  // Each word that nobody else in the room wrote this round (2+ players).
  UNIQUE_BONUS: 10,

  // Letter pools
  CONSONANTS: 'กขคงจฉชซญฐณดตถทธนบปผฝพฟภมยรลวศษสหอฮ'.split(''),
  VOWELS: ['า', 'ิ', 'ี', 'ึ', 'ื', 'ุ', 'ู', 'เ', 'แ', 'โ', 'ใ', 'ไ', 'ะ', 'ั', 'ำ'],
  TONES: ['่', '้', '๊', '๋', '็', '์'],
};
