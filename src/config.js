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
  // A puzzle must have at least this many dictionary answers.
  MIN_SOLUTIONS: 30,

  // Points by word length (index = length). 9+ uses the last value.
  LENGTH_POINTS: [0, 0, 20, 30, 40, 55, 70, 90, 110, 130],
  MIN_WORD_LENGTH: 2,

  // Rarity bonus by level from data/words.tsv: common 40% / uncommon 30% / rare 20% / very rare 10%.
  RARITY_BONUS: [0, 10, 20, 30],

  // Vowel mode: each round has this chance of including one vowel (otherwise consonants only).
  VOWEL_CHANCE: 0.5,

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
  CONSONANTS: 'กขคงจฉชซญดตถทธนบปผฝพฟภมยรลวศษสหอฮ'.split(''),
  VOWELS: ['า', 'ิ', 'ี', 'ึ', 'ื', 'ุ', 'ู', 'เ', 'แ', 'โ', 'ไ', 'ะ', 'ั', 'ำ'],
};
