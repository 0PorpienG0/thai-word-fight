const crypto = require('crypto');
const config = require('./config');
const dict = require('./dictionary');
const { THAI_ONLY } = require('./thai');

// How long a disconnected host keeps the host role (page reload, brief signal loss).
const HOST_GRACE_MS = Number(process.env.HOST_GRACE_SECONDS || 10) * 1000;

const CODE_CHARS ='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomCode(len = 4) {
  let s = '';
  for (let i = 0; i < len; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return s;
}

class Room {
  constructor(code, onChange) {
    this.code = code;
    this.onChange = onChange; // called whenever clients should get fresh state
    this.letterTypes = ['consonant']; // consonants always; host can add 'vowel' and 'tone'
    this.scoring = 'total'; // 'total' = all words add up, 'best' = only each player's best word counts
    this.difficulty = 'easy'; // 'easy' | 'medium' | 'hard': how often a round gets one uncommon letter
    this.bannedWords = config.DEFAULT_BANNED_WORDS.map(dict.normalize); // a word containing any of these is refused
    this.hostId = null;
    this.players = new Map();
    this.phase = 'lobby';
    this.round = 0;
    this.puzzle = null;
    this.endsAt = 0;
    this.timer = null;
    this.lastResult = null;
    this.history = [];
    this.usedKeys = new Set();
    this.kickedNames = new Set(); // names the host kicked; they can't re-join this room
    this.lastActivity = Date.now();
  }

  // ---------- players ----------
  addPlayer(name) {
    const id = crypto.randomUUID();
    const token = crypto.randomBytes(16).toString('hex');
    const p = { id, token, name: String(name).trim().slice(0, 16) || 'ผู้เล่น', online: false, total: 0, words: [] };
    this.players.set(id, p);
    if (!this.hostId) this.hostId = id;
    this.touch();
    return p;
  }

  // Join or re-join: the same name in the same room gets the old player back (score kept),
  // as long as that player isn't currently connected.
  // A device that still holds the player's token may take the spot back even if an old connection lingers.
  join(name, token) {
    const clean = String(name).trim().slice(0, 16);
    const key = clean.toLowerCase();
    if (this.kickedNames.has(key)) return { error: 'หัวห้องเชิญคุณออกจากห้องนี้แล้ว' };
    const existing = [...this.players.values()].find((p) => p.name.toLowerCase() === key);
    if (existing) {
      if (existing.online && token !== existing.token) return { error: 'ชื่อนี้มีคนใช้อยู่ในห้องแล้ว ลองชื่ออื่นนะ' };
      this.touch();
      return { player: existing, rejoined: true };
    }
    return { player: this.addPlayer(clean), rejoined: false };
  }

  auth(id, token) {
    const p = this.players.get(id);
    return p && p.token === token ? p : null;
  }

  setOnline(p, online) {
    p.online = online;
    p.offlineAt = online ? 0 : Date.now();
    if (!online && p.id === this.hostId) {
      // A host who reloads the page or loses signal for a moment stays host;
      // hand it on only if they're still gone after the grace period.
      setTimeout(() => {
        const before = this.hostId;
        this.fixHost();
        if (this.hostId !== before) this.changed();
      }, HOST_GRACE_MS + 50);
    }
    if (!online && this.phase === 'lobby') {
      // Drop players who leave the lobby (after a short grace period for page reloads).
      setTimeout(() => {
        if (!p.online && this.phase === 'lobby' && this.players.has(p.id)) {
          this.players.delete(p.id);
          this.fixHost();
          this.changed();
        }
      }, 30000);
    }
    this.fixHost();
    this.changed();
  }

  // Host removes another player. They can't come back with the same name.
  kick(p, targetId) {
    if (p.id !== this.hostId) return 'เฉพาะหัวห้องเตะผู้เล่นได้';
    const target = this.players.get(targetId);
    if (!target) return 'ไม่พบผู้เล่นนี้';
    if (target.id === p.id) return 'เตะตัวเองไม่ได้ ใช้ปุ่มออกจากห้องแทน';
    this.kickedNames.add(target.name.toLowerCase());
    this.removePlayer(target.id);
  }

  // Player leaves on purpose: removed right away (score is dropped).
  leave(p) {
    this.removePlayer(p.id);
  }

  removePlayer(id) {
    this.players.delete(id);
    this.fixHost();
    this.changed();
  }

  fixHost() {
    const host = this.players.get(this.hostId);
    if (host && host.online) return;
    if (host && Date.now() - host.offlineAt < HOST_GRACE_MS) return; // may be back in a moment
    const next = [...this.players.values()].find((p) => p.online);
    if (next) this.hostId = next.id;
    else if (!host) this.hostId = null;
  }

  // ---------- flow ----------
  setLetterTypes(p, types) {
    if (p.id !== this.hostId || this.phase !== 'lobby') return 'เปลี่ยนโหมดได้เฉพาะหัวห้องในห้องรอ';
    if (!Array.isArray(types) || !types.every((t) => config.LETTER_TYPES.includes(t))) return 'โหมดไม่ถูกต้อง';
    this.letterTypes = config.LETTER_TYPES.filter((t) => t === 'consonant' || types.includes(t));
    this.changed();
  }

  setScoring(p, scoring) {
    if (p.id !== this.hostId || this.phase !== 'lobby') return 'เปลี่ยนโหมดได้เฉพาะหัวห้องในห้องรอ';
    if (!config.SCORINGS.includes(scoring)) return 'โหมดไม่ถูกต้อง';
    this.scoring = scoring;
    this.changed();
  }

  setDifficulty(p, difficulty) {
    if (p.id !== this.hostId || this.phase !== 'lobby') return 'เปลี่ยนโหมดได้เฉพาะหัวห้องในห้องรอ';
    if (!config.DIFFICULTIES.includes(difficulty)) return 'โหมดไม่ถูกต้อง';
    this.difficulty = difficulty;
    this.changed();
  }

  // Replace the whole banned list (the client sends the list it wants; reset/clear are just lists too).
  // Words are normalized like submitted words, must be Thai only, and duplicates are dropped.
  setBannedWords(p, words) {
    if (p.id !== this.hostId || this.phase !== 'lobby') return 'เปลี่ยนคำแบนได้เฉพาะหัวห้องในห้องรอ';
    if (!Array.isArray(words)) return 'รายการคำแบนไม่ถูกต้อง';
    const list = [];
    for (const raw of words) {
      const w = dict.normalize(raw);
      if (!w || w.length > config.MAX_BANNED_LENGTH || !THAI_ONLY.test(w)) return 'คำแบนต้องเป็นตัวอักษรไทยยาวไม่เกิน ' + config.MAX_BANNED_LENGTH + ' ตัว';
      if (!list.includes(w)) list.push(w);
    }
    if (list.length > config.MAX_BANNED_WORDS) return 'แบนได้ไม่เกิน ' + config.MAX_BANNED_WORDS + ' คำ';
    this.bannedWords = list;
    this.changed();
  }

  start(p) {
    if (p.id !== this.hostId) return 'เฉพาะหัวห้องกดเริ่มได้';
    if (this.phase !== 'lobby' && this.phase !== 'final') return 'เกมกำลังเล่นอยู่';
    for (const pl of this.players.values()) {
      pl.total = 0;
      pl.words = [];
    }
    // Players who are briefly offline stay in the game and can re-join by name.
    this.round = 0;
    this.history = [];
    this.usedKeys = new Set();
    this.usedUncommon = new Set();
    this.uncommonRounds = this.planUncommonRounds();
    this.lastResult = null;
    this.nextRound();
  }

  backToLobby(p) {
    if (p.id !== this.hostId || this.phase !== 'final') return 'เฉพาะหัวห้อง';
    this.clearTimer();
    this.phase = 'lobby';
    for (const pl of this.players.values()) {
      pl.total = 0;
      pl.words = [];
    }
    this.lastResult = null;
    this.changed();
  }

  skip(p) {
    if (p.id !== this.hostId || this.phase !== 'reveal') return 'ข้ามได้เฉพาะหัวห้องตอนเฉลย';
    this.afterReveal();
  }

  // Which rounds get one uncommon letter: Hard = all, Easy = none forced,
  // Medium = 2 or 3 random rounds after round 1 (so every Medium game feels like Medium).
  planUncommonRounds() {
    const all = Array.from({ length: config.ROUNDS }, (_, i) => i + 1);
    if (this.difficulty === 'hard') return new Set(all);
    if (this.difficulty !== 'medium') return new Set();
    const [lo, hi] = config.MEDIUM_UNCOMMON_ROUNDS;
    const n = lo + Math.floor(Math.random() * (hi - lo + 1));
    const later = all.slice(1);
    for (let i = later.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [later[i], later[j]] = [later[j], later[i]];
    }
    return new Set(later.slice(0, n));
  }

  nextRound() {
    this.round++;
    const count = config.lettersForRound(this.round);
    const rule = this.difficulty === 'easy' ? 'any' : this.uncommonRounds.has(this.round) ? 'one' : 'common';
    this.puzzle = dict.makePuzzle(count, this.letterTypes, this.usedKeys, rule, this.usedUncommon);
    this.usedKeys.add(this.puzzle.key);
    for (const c of this.puzzle.uncommon) this.usedUncommon.add(c);
    for (const pl of this.players.values()) pl.words = [];
    this.setPhase('countdown', config.COUNTDOWN_SECONDS, () => {
      this.setPhase('playing', config.ROUND_SECONDS, () => this.endRound());
    });
  }

  endRound() {
    this.lastResult = this.scoreRound();
    this.history.push(this.lastResult);
    const n = Math.min(config.REVEAL_PLAYER_CARDS, this.lastResult.players.length); // player cards shown
    const secs = Math.min(
      config.REVEAL_SECONDS_MAX,
      config.REVEAL_SECONDS_BASE + config.REVEAL_SECONDS_PER_PLAYER * n
    );
    this.setPhase('reveal', secs, () => this.afterReveal());
  }

  afterReveal() {
    if (this.round >= config.ROUNDS) {
      this.clearTimer();
      this.phase = 'final';
      this.endsAt = 0;
      this.changed();
    } else {
      this.nextRound();
    }
  }

  setPhase(phase, seconds, then) {
    this.clearTimer();
    this.phase = phase;
    this.endsAt = Date.now() + seconds * 1000;
    this.phaseMs = seconds * 1000;
    this.timer = setTimeout(then, seconds * 1000);
    this.changed();
  }

  clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  // ---------- words ----------
  submit(p, raw) {
    if (this.phase !== 'playing') return { ok: false, error: 'ยังไม่อยู่ในช่วงตอบ' };
    const word = dict.normalize(raw);
    if (!word) return { ok: false, error: 'พิมพ์คำก่อนนะ' };
    if (dict.wordLength(word) < config.MIN_WORD_LENGTH) return { ok: false, error: 'คำสั้นเกินไป' };
    if (p.words.some((w) => w.word === word)) return { ok: false, error: 'ส่งคำนี้ไปแล้ว' };
    const missing = this.puzzle.letters.filter((l) => !word.includes(l));
    if (missing.length) return { ok: false, error: 'ขาดตัว ' + missing.join(' ') };
    if (!dict.has(word)) return { ok: false, error: 'ไม่มีในพจนานุกรม' };
    if (this.bannedWords.some((b) => word.includes(b))) return { ok: false, error: 'คำนี้ถูกแบน', banned: true };

    const s = dict.scoreWord(word, this.scoring);
    let mult = this.puzzle.letters.length >= 3 ? config.THREE_LETTER_MULTIPLIER : 1;
    const bonus = !!this.puzzle.bonus && word.includes(this.puzzle.bonus);
    if (bonus) mult *= config.BONUS_LETTER_MULTIPLIER;
    const entry = { word, length: s.length, rarity: s.rarity, bonus, points: Math.round((s.base * mult) / config.ROUND_POINTS_TO) * config.ROUND_POINTS_TO, at: Date.now() };
    p.words.push(entry);
    // Other players only see word counts change, so batch these (see server.js broadcast throttle).
    this.changed(true);
    return { ok: true, entry };
  }

  scoreRound() {
    const players = [...this.players.values()];
    // who found which word
    const finders = new Map();
    for (const p of players) for (const w of p.words) {
      if (!finders.has(w.word)) finders.set(w.word, []);
      finders.get(w.word).push(p);
    }
    // MVP word: highest points, earliest submission wins ties
    let mvp = null;
    for (const p of players) for (const w of p.words) {
      if (!mvp || w.points > mvp.points || (w.points === mvp.points && w.at < mvp.at)) {
        mvp = { word: w.word, points: w.points, playerId: p.id, playerName: p.name, at: w.at };
      }
    }

    // Best word mode: no unique or MVP bonus; the round score is the player's best word only.
    const best = this.scoring === 'best';
    // A word nobody else in the room wrote earns a flat bonus (only meaningful with 2+ players).
    const versus = players.length >= 2 && !best;
    const mvpBonus = best ? 0 : config.MVP_BONUS;
    const rows = players.map((p) => {
      const words = [...p.words]
        .sort((a, b) => b.points - a.points || a.at - b.at)
        .map((w) => {
          const sharedWith = finders.get(w.word).filter((o) => o.id !== p.id).map((o) => o.name);
          const unique = versus && sharedWith.length === 0;
          return {
            word: w.word,
            points: w.points,
            rarity: w.rarity,
            bonus: w.bonus,
            sharedWith,
            unique,
            uniqueBonus: unique ? config.UNIQUE_BONUS : 0,
          };
        });
      if (best && words.length) words[0].best = true; // sorted: highest points, earliest first
      const wordPoints = best ? (words.length ? words[0].points : 0) : words.reduce((s, w) => s + w.points, 0);
      const uniqueCount = words.filter((w) => w.unique).length;
      const uniquePoints = uniqueCount * config.UNIQUE_BONUS;
      const isMvp = !!mvp && mvp.playerId === p.id;
      const score = wordPoints + uniquePoints + (isMvp ? mvpBonus : 0);
      p.total += score;
      return { id: p.id, name: p.name, words, count: words.length, uniqueCount, uniquePoints, score, mvp: isMvp, total: p.total };
    });
    // reveal order: lowest round score first
    rows.sort((a, b) => a.score - b.score || a.count - b.count);

    return {
      round: this.round,
      letters: this.puzzle.letters,
      bonus: this.puzzle.bonus,
      uncommon: this.puzzle.uncommon,
      scoring: this.scoring,
      players: rows,
      mvp: mvp && { word: mvp.word, points: mvp.points, playerName: mvp.playerName, bonus: mvpBonus },
      // Nobody found a word: show one everyday answer so the round isn't a mystery.
      example: mvp ? null : dict.exampleAnswer(this.puzzle.letters),
    };
  }

  // ---------- views ----------
  scoreboard() {
    return [...this.players.values()]
      .map((p) => ({ id: p.id, name: p.name, total: p.total, online: p.online, count: p.words.length, host: p.id === this.hostId }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  }

  gameMvp() {
    let best = null;
    for (const r of this.history) if (r.mvp && (!best || r.mvp.points > best.points)) best = { ...r.mvp, round: r.round };
    return best;
  }

  // The part of the state every player gets (built once per broadcast, not once per player).
  sharedView() {
    const v = {
      code: this.code,
      letterTypes: this.letterTypes,
      scoring: this.scoring,
      difficulty: this.difficulty,
      bannedWords: this.bannedWords,
      defaultBannedWords: config.DEFAULT_BANNED_WORDS,
      maxBannedWords: config.MAX_BANNED_WORDS,
      phase: this.phase,
      round: this.round,
      rounds: config.ROUNDS,
      hostId: this.hostId,
      endsAt: this.endsAt,
      phaseMs: this.phaseMs || 0,
      serverNow: Date.now(),
      scoreboard: this.scoreboard(),
      letters: this.phase === 'countdown' ? null : this.puzzle && this.puzzle.letters,
      multiplier: this.puzzle && this.puzzle.letters.length >= 3 ? config.THREE_LETTER_MULTIPLIER : 1,
      bonus: this.phase === 'countdown' ? null : this.puzzle && this.puzzle.bonus,
      uncommon: this.phase === 'countdown' ? null : this.puzzle && this.puzzle.uncommon,
      bonusMultiplier: config.BONUS_LETTER_MULTIPLIER,
    };
    if (this.phase === 'reveal' || this.phase === 'final') v.result = this.lastResult;
    if (this.phase === 'final') v.gameMvp = this.gameMvp();
    return v;
  }

  // The part that differs per player.
  playerView(forId) {
    const me = this.players.get(forId);
    return {
      meId: forId,
      myWords: me ? me.words.map(({ word, points, rarity, bonus }) => ({ word, points, rarity, bonus })) : [],
    };
  }

  view(forId) {
    return { ...this.sharedView(), ...this.playerView(forId) };
  }

  touch() {
    this.lastActivity = Date.now();
  }

  // batch = true: fine to merge with other updates for a moment (word submits).
  changed(batch = false) {
    this.touch();
    this.onChange(this, batch);
  }

  destroy() {
    this.clearTimer();
  }
}

module.exports = { Room, randomCode };
