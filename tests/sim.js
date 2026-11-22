// End-to-end simulation: starts the server with short timers, 3 bot players play a full game.
const { spawn } = require('child_process');
const path = require('path');
const assert = require('assert');
const dict = require('../src/dictionary');
const config = require('../src/config');

const PORT = 3123;
const BASE = `http://localhost:${PORT}`;
const words = dict.list;

// Length tables: Total is capped at 10 letters, Best word has no cap (+30 per letter after 7).
assert.deepStrictEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 20].map((n) => config.LENGTH_POINTS[Math.min(n, config.LENGTH_POINTS.length - 1)]),
  [20, 30, 45, 60, 80, 100, 120, 145, 170, 170, 170]);
assert.deepStrictEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20, 30].map((n) => config.bestLengthPoints(n)),
  [10, 20, 35, 55, 80, 110, 140, 170, 200, 350, 500, 800]);

// Uncommon letters = game letters in fewer than 10,000 words; medium gives one in about half the rounds.
assert.deepStrictEqual([...dict.uncommonLetters].sort(), [...'ฉซญฐณถธผฝฟภศษฮึืโใำ๊๋็'].sort(), 'uncommon letter list');
{
  const all = ['consonant', 'vowel', 'tone'];
  for (let i = 0; i < 40; i++) {
    const h = dict.makePuzzle(2 + (i % 2), all, new Set(), 'hard');
    assert.strictEqual(h.letters.filter(dict.isUncommon).length, 1, 'hard puzzle has exactly one uncommon letter');
    const ans = dict.list.filter((w) => dict.containsAll(w, h.letters));
    assert.ok(ans.length >= config.MIN_SOLUTIONS && ans.filter(dict.isEveryday).length >= config.MIN_EVERYDAY_SOLUTIONS, 'enough everyday answers');
    assert.ok(h.letters.filter((l) => dict.typeOf(l) === 'tone').length <= 1, 'at most one mark');
  }
  let withUncommon = 0;
  for (let i = 0; i < 200; i++) {
    const m = dict.makePuzzle(2, all, new Set(), 'medium');
    assert.ok(m.uncommon.length <= 1, 'medium puzzle has at most one uncommon letter');
    withUncommon += m.uncommon.length;
  }
  assert.ok(withUncommon > 70 && withUncommon < 130, 'medium: about half the rounds get an uncommon letter (' + withUncommon + '/200)');
  // The uncommon letter is weighted by word count across all types: marks (๊ ๋ ็) are only ~8% of the pool.
  let marks = 0;
  for (let i = 0; i < 400; i++) marks += dict.typeOf(dict.makePuzzle(2, all, new Set(), 'hard').uncommon[0]) === 'tone' ? 1 : 0;
  assert.ok(marks < 70, 'hard: uncommon marks follow word counts (' + marks + '/400)');
  // A game plans Medium's uncommon rounds: 2 or 3 of them, never the round-1 warm-up.
  const { Room } = require('../src/game');
  for (let i = 0; i < 300; i++) {
    const room = Object.assign(Object.create(Room.prototype), { difficulty: 'medium' });
    const plan = room.planUncommonRounds();
    assert.ok((plan.size === 2 || plan.size === 3) && !plan.has(1), 'medium round plan ' + [...plan]);
  }
  // Within a game the same uncommon letter is not drawn twice.
  for (let g = 0; g < 100; g++) {
    const used = new Set();
    for (let r = 0; r < 5; r++) {
      const c = dict.makePuzzle(2, all, new Set(), 'one', used).uncommon[0];
      assert.ok(!used.has(c), 'uncommon letter repeated in a game: ' + c);
      used.add(c);
    }
  }
}

const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
  env: { ...process.env, PORT, BONUS_LETTER_CHANCE: 1, ROUND_SECONDS: 2, COUNTDOWN_SECONDS: 0.3, REVEAL_SECONDS_BASE: 0.5, REVEAL_SECONDS_PER_PLAYER: 0.1, HOST_GRACE_SECONDS: 0.6 },
  stdio: ['ignore', 'pipe', 'inherit'],
});

const post = (route, body) =>
  fetch(`${BASE}/api/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());

function listen(creds, onState) {
  const ctrl = new AbortController();
  const q = new URLSearchParams({ room: creds.code, id: creds.id, token: creds.token });
  fetch(`${BASE}/events?${q}`, { signal: ctrl.signal }).then(async (res) => {
    const dec = new TextDecoder();
    let buf = '';
    try {
      for await (const chunk of res.body) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const msg = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (msg.startsWith('data: ')) onState(JSON.parse(msg.slice(6)));
        }
      }
    } catch {}
  });
  return ctrl;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 15000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    const v = fn();
    if (v) return v;
    await wait(30);
  }
  throw new Error('timeout waiting');
}

async function main() {
  await new Promise((r) => server.stdout.on('data', (d) => String(d).includes('พร้อม') && r()));

  const host = await post('create', { name: 'เอ' });
  const b = await post('join', { code: host.code, name: 'บี' });
  const c = await post('join', { code: host.code.toLowerCase(), name: 'ซี' });
  assert.strictEqual((await post('join', { code: 'ZZZZ', name: 'x' })).error, 'ไม่พบห้องนี้');

  const st = {};
  const ctrls = [host, b, c].map((p, i) => listen(p, (s) => (st[i] = s)));
  await waitFor(() => st[0] && st[0].scoreboard.filter((p) => p.online).length === 3);

  // Only host can change mode / start
  assert.strictEqual((await post('action', { ...b, type: 'start' })).ok, false);
  assert.strictEqual((await post('action', { ...b, type: 'letters', types: ['vowel'] })).ok, false, 'non-host cannot change letters');
  assert.strictEqual((await post('action', { ...host, type: 'letters', types: ['nope'] })).ok, false, 'unknown letter type refused');
  // Consonants stay on even when not sent.
  assert.ok((await post('action', { ...host, type: 'letters', types: ['tone', 'vowel'] })).ok);
  await waitFor(() => st[1].letterTypes && st[1].letterTypes.join() === 'consonant,vowel,tone');

  // Banned words: a new room starts with the default list; only the host edits it, in the lobby.
  assert.deepStrictEqual(st[1].bannedWords, config.DEFAULT_BANNED_WORDS, 'new room starts with the default banned words');
  assert.strictEqual((await post('action', { ...b, type: 'banned', words: [] })).ok, false, 'non-host cannot change banned words');
  assert.strictEqual((await post('action', { ...host, type: 'banned', words: 'x' })).ok, false, 'banned list must be an array');
  assert.strictEqual((await post('action', { ...host, type: 'banned', words: ['abc'] })).ok, false, 'banned word must be Thai');
  assert.strictEqual((await post('action', { ...host, type: 'banned', words: ['กข1'] })).ok, false, 'digits refused');
  assert.strictEqual((await post('action', { ...host, type: 'banned', words: ['ก'.repeat(config.MAX_BANNED_LENGTH + 1)] })).ok, false, 'too long refused');
  assert.strictEqual((await post('action', { ...host, type: 'banned', words: Array.from({ length: config.MAX_BANNED_WORDS + 1 }, (_, i) => 'ก' + 'ข'.repeat(i + 1)) })).ok, false, 'too many refused');
  assert.deepStrictEqual(st[1].bannedWords, config.DEFAULT_BANNED_WORDS, 'refused edits change nothing');
  assert.ok((await post('action', { ...host, type: 'banned', words: [' ประเทศ ', 'ประเทศ', 'กฎ'] })).ok);
  await waitFor(() => st[1].bannedWords.join() === 'ประเทศ,กฎ');
  // Banned words refuse any word that contains them (checked against the dictionary and the puzzle letters).
  {
    const room = Object.assign(Object.create(require('../src/game').Room.prototype), {
      phase: 'playing', bannedWords: ['กฎ'], scoring: 'total', puzzle: { letters: ['ก', 'ห'], bonus: null }, changed() {},
    });
    const p = { words: [] };
    assert.deepStrictEqual(room.submit(p, 'กฎหมาย'), { ok: false, error: 'คำนี้ถูกแบน', banned: true }, 'contains a banned word');
    assert.strictEqual(p.words.length, 0, 'banned word is not scored');
    room.bannedWords = [];
    assert.ok(room.submit(p, 'กฎหมาย').ok, 'allowed once the ban is lifted');
  }
  // Reset to default and clear are just lists; then clear it so the games below draw from the whole dictionary.
  assert.ok((await post('action', { ...host, type: 'banned', words: config.DEFAULT_BANNED_WORDS })).ok);
  await waitFor(() => st[1].bannedWords.join() === config.DEFAULT_BANNED_WORDS.join());
  assert.ok((await post('action', { ...host, type: 'banned', words: [] })).ok);
  await waitFor(() => st[1].bannedWords.length === 0);
  console.log('banned words OK');
  assert.ok((await post('action', { ...host, type: 'start' })).ok);

  const totals = [0, 0, 0];
  let vowelRounds = 0;
  for (let round = 1; round <= 5; round++) {
    const s = await waitFor(() => st[0].phase === 'playing' && st[0].round === round && st[0]);
    const letters = s.letters;

    if (round === 3) {
      // Same name while that player is online: refused without the token, allowed with it.
      const dup = await post('join', { code: host.code, name: 'บี' });
      assert.ok(dup.error, 'duplicate online name refused');
      const sameDevice = await post('join', { code: host.code, name: 'บี', token: b.token });
      assert.strictEqual(sameDevice.id, b.id, 'same device can reclaim');
      // C drops, then re-joins by name only: gets the same player and score back.
      const before = st[0].scoreboard.find((p) => p.id === c.id).total;
      ctrls[2].abort();
      await waitFor(() => st[0].scoreboard.find((p) => p.id === c.id).online === false);
      const back = await post('join', { code: host.code, name: 'ซี' });
      assert.ok(back.rejoined && back.id === c.id, 'rejoined as the same player');
      c.token = back.token;
      ctrls[2] = listen(c, (x) => (st[2] = x));
      await waitFor(() => st[0].scoreboard.find((p) => p.id === c.id).online);
      assert.strictEqual(st[0].scoreboard.find((p) => p.id === c.id).total, before, 'score kept');
      // A brand-new player can join mid-game.
      const d = await post('join', { code: host.code, name: 'ดี' });
      assert.ok(d.id && !d.rejoined && d.phase === 'playing', 'mid-game join');
      listen(d, () => {});
      await waitFor(() => st[0].scoreboard.some((p) => p.id === d.id && p.online));
      console.log('reconnect + mid-game join OK');
    }
    assert.ok(letters.length === 2 || letters.length === 3, 'letters 2-3');
    if (round <= 3) assert.strictEqual(letters.length, 2, 'rounds 1-3 have 2 letters');
    const types = letters.map(dict.typeOf);
    assert.ok(types.every(Boolean), 'every letter is a consonant, vowel or tone mark');
    assert.ok(types.includes('consonant'), 'at least one consonant');
    assert.ok(types.filter((t) => t === 'tone').length <= 1, 'at most one tone mark');
    if (s.bonus) assert.ok(dict.typeOf(s.bonus) && !(dict.typeOf(s.bonus) === 'tone' && types.includes('tone')), 'bonus fits the letter types');
    vowelRounds += types.some((t) => t !== 'consonant') ? 1 : 0;
    assert.deepStrictEqual(s.uncommon, letters.filter(dict.isUncommon), 'uncommon letters are flagged');

    let answers = words.filter((w) => /^[฀-๿]+$/.test(w) && letters.every((l) => w.includes(l)));
    // Bonus letter: only on 2-letter rounds (chance forced to 1 here); optional, ×1.25 when used.
    if (letters.length === 3) assert.ok(!s.bonus, '3-letter rounds have no bonus');
    else assert.ok(s.bonus && !letters.includes(s.bonus), '2-letter round has a bonus letter');
    if (s.bonus) {
      const withB = answers.filter((w) => w.includes(s.bonus));
      const withoutB = answers.filter((w) => !w.includes(s.bonus));
      assert.ok(withB.length >= 10, 'enough bonus answers');
      answers = [withB[0], withoutB[0], withB[1], withoutB[1]];
    }
    // A submits 4 words, B 1 (shared with A), C none + junk
    for (const w of answers.slice(0, 4)) {
      const r = await post('action', { ...host, type: 'submit', word: w });
      assert.ok(r.ok, 'valid ' + w + ' (' + r.error + ')');
      const base = dict.scoreWord(w).base * (letters.length === 3 ? config.THREE_LETTER_MULTIPLIER : 1);
      const usesBonus = !!s.bonus && w.includes(s.bonus);
      assert.strictEqual(r.entry.bonus, usesBonus);
      assert.strictEqual(r.entry.points, Math.round((base * (usesBonus ? 1.25 : 1)) / 5) * 5, 'bonus scoring for ' + w);
      assert.strictEqual(r.entry.points % 5, 0, 'points end in 0 or 5');
    }
    assert.strictEqual((await post('action', { ...host, type: 'submit', word: answers[0] })).error, 'ส่งคำนี้ไปแล้ว');
    assert.ok((await post('action', { ...b, type: 'submit', word: ' ' + answers[0] + ' ' })).ok);
    const bad = await post('action', { ...c, type: 'submit', word: 'กขฃฅ' });
    assert.ok(!bad.ok);
    const notWord = await post('action', { ...c, type: 'submit', word: letters.join('') + letters.join('') + 'ฮฮ' });
    assert.ok(!notWord.ok);

    // others only see counts while playing
    await waitFor(() => st[2].scoreboard.find((p) => p.id === host.id).count === 4);
    assert.strictEqual(st[2].myWords.length, 0);
    assert.strictEqual(st[2].result, undefined);

    const rv = await waitFor(() => (st[1].phase === 'reveal' || st[1].phase === 'final') && st[1].result && st[1].result.round === round && st[1]);
    const r = rv.result;
    const scores = r.players.map((p) => p.score);
    assert.deepStrictEqual(scores, [...scores].sort((x, y) => x - y), 'reveal order lowest first');
    const pa = r.players.find((p) => p.id === host.id);
    const pb = r.players.find((p) => p.id === b.id);
    const pc = r.players.find((p) => p.id === c.id);
    assert.strictEqual(pa.count, 4);
    assert.strictEqual(pb.count, 1);
    assert.strictEqual(pc.count, 0);
    assert.strictEqual(pc.score, 0);
    assert.deepStrictEqual(pb.words[0].sharedWith, ['เอ']);
    // Unique words: A's 3 words nobody else wrote get +10 each; the one B also wrote does not.
    assert.strictEqual(pb.words[0].unique, false, 'shared word is not unique');
    assert.strictEqual(pa.words.filter((w) => w.unique).length, 3, 'A has 3 unique words');
    assert.ok(pa.words.every((w) => w.uniqueBonus === (w.unique ? config.UNIQUE_BONUS : 0)));
    assert.strictEqual(pa.uniquePoints, 3 * config.UNIQUE_BONUS);
    const sumA = pa.words.reduce((x, w) => x + w.points, 0);
    assert.strictEqual(pa.score, sumA + pa.uniquePoints + (pa.mvp ? 20 : 0), 'round score = words + unique bonus + MVP');
    assert.strictEqual(pb.words[0].points, pa.words.find((w) => w.word === pb.words[0].word).points, 'shared word full points');
    assert.ok(r.mvp && r.mvp.playerName, 'has mvp');
    totals[0] += pa.score; totals[1] += pb.score;
    assert.strictEqual(pa.total, totals[0]);
    if (s.bonus) assert.strictEqual(r.bonus, s.bonus);
    console.log(`round ${round}: ${letters.join('+')}${s.bonus ? ' bonus ' + s.bonus : ''} (${answers.length} answers) A=${pa.score} [${pa.words.map((w) => w.word + ':' + w.points).join(', ')}] B=${pb.score} MVP=${r.mvp.word}`);
  }

  const f = await waitFor(() => st[0].phase === 'final' && st[0]);
  assert.strictEqual(f.scoreboard[0].id, host.id);
  assert.strictEqual(f.scoreboard[0].total, totals[0]);
  assert.ok(f.gameMvp && f.gameMvp.word);
  console.log(`rounds with a vowel or tone mark: ${vowelRounds}/5`);
  console.log('final:', f.scoreboard.map((p) => `${p.name}=${p.total}`).join(' '), 'game MVP:', f.gameMvp.word);

  // back to lobby and play again resets
  assert.ok((await post('action', { ...host, type: 'lobby' })).ok);
  await waitFor(() => st[0].phase === 'lobby' && st[0].scoreboard.every((p) => p.total === 0));

  // Best word mode: only the host can switch; each player's round score is their single best word,
  // length points follow config.bestLengthPoints, and there is no unique or MVP bonus.
  assert.strictEqual((await post('action', { ...b, type: 'scoring', scoring: 'best' })).ok, false, 'non-host cannot change scoring');
  assert.strictEqual((await post('action', { ...host, type: 'scoring', scoring: 'nope' })).ok, false, 'unknown scoring refused');
  assert.ok((await post('action', { ...host, type: 'scoring', scoring: 'best' })).ok);
  await waitFor(() => st[1].scoring === 'best');
  assert.ok((await post('action', { ...host, type: 'letters', types: [] })).ok);
  await waitFor(() => st[1].letterTypes.join() === 'consonant');
  // Difficulty: host only; this game runs on Hard (exactly one uncommon letter every round).
  assert.strictEqual(st[1].difficulty, 'easy', 'difficulty starts on easy');
  assert.strictEqual((await post('action', { ...b, type: 'difficulty', difficulty: 'hard' })).ok, false, 'non-host cannot change difficulty');
  assert.strictEqual((await post('action', { ...host, type: 'difficulty', difficulty: 'nope' })).ok, false, 'unknown difficulty refused');
  assert.ok((await post('action', { ...host, type: 'difficulty', difficulty: 'hard' })).ok);
  await waitFor(() => st[1].difficulty === 'hard');
  assert.ok((await post('action', { ...host, type: 'start' })).ok);
  const bestTotals = new Map();
  const hardUncommon = new Set();
  for (let round = 1; round <= 5; round++) {
    const s = await waitFor(() => st[0].phase === 'playing' && st[0].round === round && st[0]);
    const letters = s.letters;
    assert.ok(letters.every((l) => dict.typeOf(l) === 'consonant'), 'consonants only');
    assert.strictEqual(letters.filter(dict.isUncommon).length, 1, 'hard: exactly one uncommon letter');
    const uc = letters.find(dict.isUncommon);
    assert.ok(!hardUncommon.has(uc), 'hard: uncommon letter not repeated in the game');
    hardUncommon.add(uc);
    assert.deepStrictEqual(s.uncommon, letters.filter(dict.isUncommon));
    if (s.bonus) assert.ok(!dict.isUncommon(s.bonus), 'hard: bonus letter is common');
    const answers = words.filter((w) => /^[฀-๿]+$/.test(w) && letters.every((l) => w.includes(l)));
    // A sends a short and a long word; B sends one of A's words (shared, no bonus in this mode).
    const byLen = [...answers].sort((x, y) => dict.wordLength(x) - dict.wordLength(y));
    // Round 5: nobody answers, so the reveal shows an example everyday answer.
    const picks = round === 5 ? [] : [byLen[0], byLen[byLen.length - 1]];
    for (const w of picks) {
      const r = await post('action', { ...host, type: 'submit', word: w });
      assert.ok(r.ok, 'valid ' + w);
      const len = dict.wordLength(w);
      const sw = dict.scoreWord(w, 'best');
      assert.strictEqual(sw.lengthPts, config.bestLengthPoints(len));
      let mult = letters.length === 3 ? config.THREE_LETTER_MULTIPLIER : 1;
      if (r.entry.bonus) mult *= config.BONUS_LETTER_MULTIPLIER;
      assert.strictEqual(r.entry.points, Math.round((sw.base * mult) / 5) * 5, 'best-mode points for ' + w);
    }
    if (picks.length) assert.ok((await post('action', { ...b, type: 'submit', word: picks[0] })).ok);

    const rv = await waitFor(() => (st[1].phase === 'reveal' || st[1].phase === 'final') && st[1].result && st[1].result.round === round && st[1]);
    const r = rv.result;
    assert.strictEqual(r.scoring, 'best');
    const pa = r.players.find((p) => p.id === host.id);
    const pb = r.players.find((p) => p.id === b.id);
    if (!picks.length) {
      assert.ok(!r.mvp && r.players.every((p) => p.score === 0), 'nobody scored');
      assert.ok(r.example && dict.isEveryday(r.example) && dict.has(r.example) && letters.every((l) => r.example.includes(l)), 'example answer: ' + r.example);
      console.log(`best round ${round}: ${letters.join('+')} nobody answered, example ${r.example}`);
      continue;
    }
    assert.strictEqual(r.example, null, 'no example when someone scored');
    const top = Math.max(...pa.words.map((w) => w.points));
    assert.strictEqual(pa.score, top, 'round score = best word only');
    assert.strictEqual(pa.words.filter((w) => w.best).length, 1, 'exactly one best word');
    assert.strictEqual(pa.words.find((w) => w.best).points, top);
    assert.strictEqual(pb.score, pb.words[0].points);
    assert.ok(r.players.every((p) => p.uniquePoints === 0 && p.words.every((w) => !w.unique)), 'no unique bonus');
    assert.strictEqual(r.mvp.bonus, 0, 'no MVP bonus');
    for (const p of r.players) bestTotals.set(p.id, (bestTotals.get(p.id) || 0) + p.score);
    assert.strictEqual(pa.total, bestTotals.get(host.id));
    console.log(`best round ${round}: ${letters.join('+')} A=${pa.score} [${pa.words.map((w) => w.word + ':' + w.points + (w.best ? '*' : '')).join(', ')}] B=${pb.score}`);
  }
  await waitFor(() => st[0].phase === 'final');
  assert.ok((await post('action', { ...host, type: 'lobby' })).ok);
  await waitFor(() => st[0].phase === 'lobby' && st[0].scoring === 'best' && st[0].difficulty === 'hard'); // settings kept in the lobby
  console.log('best word mode OK');

  // Host reloads the page (connection drops, comes back): still host.
  ctrls[0].abort();
  await wait(150);
  assert.strictEqual(st[1].hostId, host.id, 'host kept during a short drop');
  ctrls[0] = listen(host, (s) => (st[0] = s));
  await wait(900);
  assert.strictEqual(st[1].hostId, host.id, 'host kept after reconnecting');
  console.log('host reload keeps host OK');

  // Kick: only the host can, the kicked player is told and can't come back with that name.
  assert.strictEqual((await post('action', { ...b, type: 'kick', target: c.id })).ok, false, 'non-host cannot kick');
  assert.strictEqual((await post('action', { ...host, type: 'kick', target: host.id })).ok, false, 'host cannot kick self');
  assert.ok((await post('action', { ...host, type: 'kick', target: c.id })).ok);
  await waitFor(() => st[2] && st[2].removed === 'kicked');
  await waitFor(() => !st[0].scoreboard.some((p) => p.id === c.id));
  assert.ok((await post('join', { code: host.code, name: 'ซี' })).error, 'kicked name cannot rejoin');
  assert.strictEqual((await post('action', { ...c, type: 'submit', word: 'x' })).error, 'ไม่พบห้องหรือผู้เล่น', 'kicked token is dead');
  // Leave: the host leaves, B becomes host.
  assert.ok((await post('action', { ...host, type: 'leave' })).ok);
  await waitFor(() => st[0].removed === 'left');
  await waitFor(() => st[1].hostId === b.id && !st[1].scoreboard.some((p) => p.id === host.id));
  console.log('kick + leave OK');

  ctrls.forEach((x) => x.abort());
  console.log('ALL TESTS PASSED');
}

main()
  .catch((e) => {
    console.error('TEST FAILED:', e);
    process.exitCode = 1;
  })
  .finally(() => server.kill());
