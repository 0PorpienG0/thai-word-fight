// Thai text helpers shared by the game and the dictionary build script.

// Characters that don't count toward word length: tone marks, thanthakhat, and above/below vowels.
const NON_COUNTING = new Set([
  'ั', // ั
  'ิ', 'ี', 'ึ', 'ื', // ิ ี ึ ื
  'ุ', 'ู', 'ฺ', // ุ ู ฺ
  '็', '่', '้', '๊', '๋', // ็ ่ ้ ๊ ๋
  '์', 'ํ', '๎', // ์ ํ ๎
]);

function wordLength(word) {
  let n = 0;
  for (const ch of word) if (!NON_COUNTING.has(ch)) n++;
  return n;
}

function normalize(input) {
  return String(input || '')
    .normalize('NFC')
    .replace(/[\s​-‍﻿]/g, '')
    .replace(/ํ([่-๋]?)า/g, '$1ำ'); // ํ (+tone) + า → (tone) ำ
}

// Thai letters, vowels and marks only (no digits, no ฯ, no Latin).
const THAI_ONLY = /^[ก-ฮะ-ฺเ-๎]+$/;

module.exports = { wordLength, normalize, THAI_ONLY };
