(() => {
  const $ = (id) => document.getElementById(id);
  const VOWELS = new Set(['า', 'ิ', 'ี', 'ึ', 'ื', 'ุ', 'ู', 'เ', 'แ', 'โ', 'ใ', 'ไ', 'ะ', 'ั', 'ำ']);
  const ABOVE = new Set(['ิ', 'ี', 'ึ', 'ื', 'ั', '่', '้', '๊', '๋', '็', '์']);
  // The Marks group: tone marks plus ็ and ์.
  const TONES = new Set(['่', '้', '๊', '๋', '็', '์']);
  const SCORING_DESC = {
    total: 'Every word you find adds to your score.',
    best: 'Only your best word each round counts. Longer words score more.',
  };
  const DIFFICULTY_DESC = {
    easy: 'Letters come from everyday words.',
    medium: 'About half the rounds have one uncommon letter.',
    hard: 'Every round has one uncommon letter.',
  };
  const BELOW = new Set(['ุ', 'ู']);

  let creds = null; // {code, id, token}
  let state = null;
  let es = null;
  let clockOffset = 0;
  let clockSamples = [];
  let revealedKey = null;
  let revealTimers = [];
  let finalShown = false;

  // ---------- helpers ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // A puzzle letter on a tile. Above/below vowels sit on an invisible space (no dotted circle).
  // centerGlyphs() then draws each glyph on a canvas, crops it to its exact ink and shows it as a
  // currentColor mask in the middle of the tile — so ะ, ิ, ุ, ป… are all optically centred
  // (text layout alone puts lone vowel marks off-centre, differently per font).
  const showLetter = (l) => {
    if (ABOVE.has(l)) return `<span class="glyph mark above" role="img" aria-label="${l}"> ${l}</span>`;
    if (BELOW.has(l)) return `<span class="glyph mark below" role="img" aria-label="${l}"> ${l}</span>`;
    return `<span class="glyph">${esc(l)}</span>`;
  };
  const glyphCache = new Map();
  async function glyphMask(font, px, text) {
    const key = font + '|' + text;
    if (glyphCache.has(key)) return glyphCache.get(key);
    if (document.fonts) await document.fonts.load(font, text).catch(() => {});
    const dpr = 2;
    const S = Math.ceil(px * 3);
    const c = document.createElement('canvas');
    c.width = c.height = S * dpr;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.scale(dpr, dpr);
    x.font = font;
    x.fillText(text, px * 0.8, px * 1.9);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    let t = c.height, b = -1, l = c.width, r = -1;
    for (let y = 0; y < c.height; y++) for (let i = 0; i < c.width; i++) {
      if (d[(y * c.width + i) * 4 + 3] > 8) { if (y < t) t = y; if (y > b) b = y; if (i < l) l = i; if (i > r) r = i; }
    }
    if (b < 0) return null;
    const w = r - l + 1, h = b - t + 1;
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    out.getContext('2d').drawImage(c, l, t, w, h, 0, 0, w, h);
    const res = { url: out.toDataURL(), w: w / dpr, h: h / dpr };
    glyphCache.set(key, res);
    return res;
  }
  function centerGlyphs(root = document) {
    root.querySelectorAll('.glyph').forEach(async (el) => {
      const cs = getComputedStyle(el);
      const font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      if (el.dataset.font === font) return;
      const m = await glyphMask(font, parseFloat(cs.fontSize), el.textContent);
      if (!m) return;
      el.dataset.font = font;
      el.style.width = m.w + 'px';
      el.style.height = m.h + 'px';
      el.style.setProperty('--glyph', `url(${m.url})`);
      el.classList.add('ready');
    });
  }
  if (document.fonts) document.fonts.addEventListener('loadingdone', () => { glyphCache.clear(); document.querySelectorAll('.glyph').forEach((g) => delete g.dataset.font); centerGlyphs(); });
  addEventListener('resize', () => { clearTimeout(centerGlyphs.t); centerGlyphs.t = setTimeout(() => centerGlyphs(), 150); });

  // The server speaks Thai; the UI is English. Unknown messages pass through unchanged.
  const ERRORS = {
    'ชื่อนี้มีคนใช้อยู่ในห้องแล้ว ลองชื่ออื่นนะ': 'That name is already taken in this room. Try another one.',
    'เปลี่ยนโหมดได้เฉพาะหัวห้องในห้องรอ': 'Only the host can change the mode.',
    'โหมดไม่ถูกต้อง': 'Unknown mode.',
    'เฉพาะหัวห้องกดเริ่มได้': 'Only the host can start the game.',
    'เกมกำลังเล่นอยู่': 'A game is already running.',
    'เฉพาะหัวห้อง': 'Host only.',
    'ข้ามได้เฉพาะหัวห้องตอนเฉลย': 'Only the host can skip.',
    'ยังไม่อยู่ในช่วงตอบ': 'Round not running',
    'พิมพ์คำก่อนนะ': 'Type a word first',
    'คำสั้นเกินไป': 'Too short',
    'ส่งคำนี้ไปแล้ว': 'Already sent',
    'ไม่มีในพจนานุกรม': 'Not in the dictionary',
    'ไม่พบห้องหรือผู้เล่น': 'Room or player not found.',
    'ใส่ชื่อก่อน': 'Enter your name first.',
    'ไม่พบห้องนี้': 'Room not found.',
    'ไม่รู้จักคำสั่ง': 'Unknown action.',
    'หัวห้องเชิญคุณออกจากห้องนี้แล้ว': 'The host removed you from this room.',
    'เฉพาะหัวห้องเตะผู้เล่นได้': 'Only the host can remove players.',
    'ไม่พบผู้เล่นนี้': 'That player is no longer here.',
    'เตะตัวเองไม่ได้ ใช้ปุ่มออกจากห้องแทน': 'Use Leave room to leave.',
    'เปลี่ยนคำแบนได้เฉพาะหัวห้องในห้องรอ': 'Only the host can change banned words, in the lobby.',
    'รายการคำแบนไม่ถูกต้อง': 'Invalid banned list.',
    'คำนี้ถูกแบน': 'Banned word',
  };
  const en = (msg) => {
    if (!msg) return 'Something went wrong';
    if (ERRORS[msg]) return ERRORS[msg];
    if (/^คำแบนต้องเป็นตัวอักษรไทย/.test(msg)) return 'Banned words must be Thai letters, up to 30 characters.';
    const lim = /^แบนได้ไม่เกิน (\d+) คำ$/.exec(msg);
    if (lim) return `You can ban up to ${lim[1]} words.`;
    const m = /^ขาดตัว (.+)$/.exec(msg);
    if (m) return 'Missing ' + m[1].split(' ').join(' + ');
    return msg;
  };

  const icon = (name, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const STAR = icon('star', 'fill star');
  const initial = (n) => esc([...String(n)].find((c) => /[\p{L}\p{N}]/u.test(c)) || '?');
  // Stable colourful avatar per name.
  const hue = (n) => { let h = 0; for (const c of String(n)) h = (h * 31 + c.codePointAt(0)) >>> 0; return [262, 330, 200, 160, 24, 290, 45, 186][h % 8]; };
  const avatar = (n, cls = '') => `<span class="avatar ${cls}" style="--h:${hue(n)}">${initial(n)}</span>`;
  const meTag = (p) => (p.id === state.meId ? '<span class="me-tag">YOU</span>' : '');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Word rarity is shown by colour only: t0 common → t3 rarest.
  const tier = (w) => 't' + Math.max(0, Math.min(3, Math.round((w.rarity || 0) / 10)));
  const chip = (w, extra = '', cls = '') =>
    `<li class="${tier(w)} ${w.bonus ? 'bonus' : ''} ${cls}">${w.bonus ? STAR : ''}<span class="wd">${esc(w.word)}</span><b>+${w.points}</b>${extra}</li>`;
  // Big showcase words (MVP) shrink with length so long phrases stay on 1-3 lines.
  const fitWord = (word, max) => {
    const len = [...String(word).replace(/\p{M}/gu, '')].length;
    return `font-size:${Math.round(Math.max(22, Math.min(max, (max * 10) / Math.max(1, len))))}px`;
  };
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

  // Only touch the DOM when the markup changed, so entry animations don't replay on every server update.
  function setHtml(el, html) {
    if (el._html === html) return false;
    el._html = html;
    el.innerHTML = html;
    return true;
  }

  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => (t.hidden = true), 2200);
  }

  // Count a number up (reveal scores). Always lands on the final value.
  function countUp(el, to, ms = 900) {
    if (reduced || !to) { el.textContent = '+' + to; return; }
    const t0 = performance.now();
    const tick = (t) => {
      const k = Math.min(1, (t - t0) / ms);
      el.textContent = '+' + Math.round(to * (1 - Math.pow(1 - k, 3)));
      if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    setTimeout(() => (el.textContent = '+' + to), ms + 100);
  }

  // Confetti burst for the final screen.
  function confetti() {
    if (reduced) return;
    const c = $('confetti');
    const ctx = c.getContext('2d');
    const dpr = Math.min(2, devicePixelRatio || 1);
    c.width = innerWidth * dpr;
    c.height = innerHeight * dpr;
    const colors = ['#ffd23f', '#fb7185', '#38bdf8', '#c084fc', '#4ade80', '#f97316'];
    const parts = Array.from({ length: 160 }, () => ({
      x: c.width / 2 + (Math.random() - 0.5) * c.width * 0.3,
      y: c.height * 0.35,
      vx: (Math.random() - 0.5) * 18 * dpr,
      vy: (-Math.random() * 16 - 6) * dpr,
      w: (6 + Math.random() * 6) * dpr,
      h: (8 + Math.random() * 10) * dpr,
      r: Math.random() * 6,
      vr: (Math.random() - 0.5) * 0.4,
      col: colors[(Math.random() * colors.length) | 0],
    }));
    const t0 = performance.now();
    const frame = (t) => {
      ctx.clearRect(0, 0, c.width, c.height);
      const alpha = Math.max(0, 1 - (t - t0) / 4200);
      for (const p of parts) {
        p.vy += 0.45 * dpr; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.r);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.col;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (t - t0 < 4200) requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, c.width, c.height);
    };
    requestAnimationFrame(frame);
  }

  // "+55" that floats up from the input when a word is accepted (coloured by rarity).
  function floatPoints(entry) {
    const el = document.createElement('span');
    el.className = 'float-pts ' + tier(entry);
    el.textContent = '+' + entry.points;
    $('floats').appendChild(el);
    setTimeout(() => el.remove(), 1100);
  }
  function flash(cls) {
    const f = $('word-form');
    f.classList.remove('ok', 'shake');
    void f.offsetWidth;
    f.classList.add(cls);
    clearTimeout(flash.t);
    flash.t = setTimeout(() => f.classList.remove(cls), 500);
  }

  async function post(route, body) {
    const r = await fetch('/api/' + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return r.json();
  }
  const action = (type, extra = {}) => post('action', { ...creds, type, ...extra });

  function saveCreds(c) {
    creds = { code: c.code, id: c.id, token: c.token };
    try {
      sessionStorage.setItem('twf', JSON.stringify(creds));
      // Remembered per room so this device can get its spot (and score) back after a drop.
      localStorage.setItem('twf-room-' + c.code, JSON.stringify(creds));
      localStorage.setItem('twf-last', c.code);
    } catch {}
  }
  function roomToken(code) {
    try { return (JSON.parse(localStorage.getItem('twf-room-' + String(code).trim().toUpperCase()) || 'null') || {}).token; } catch { return undefined; }
  }

  async function joinRoom(name, code) {
    const r = await post('join', { name, code, token: roomToken(code) });
    if (r.error) return r;
    saveCreds(r);
    connect();
    if (r.rejoined) toast('Welcome back! Your score is safe.');
    else if (r.phase !== 'lobby') toast('Joined mid-game. Start scoring!');
    return r;
  }

  function show(screen) {
    for (const s of ['home', 'lobby', 'game', 'final']) $(s).hidden = s !== screen;
    document.title = screen !== 'home' && state ? `${state.code} · Thai Word Fight` : 'Thai Word Fight';
  }

  // ---------- connection ----------
  function connect() {
    if (es) es.close();
    const q = new URLSearchParams({ room: creds.code, id: creds.id, token: creds.token });
    es = new EventSource('/events?' + q);
    clockSamples = [];
    es.onmessage = (e) => {
      const s = JSON.parse(e.data);
      if (s.removed) return exitRoom(s.removed === 'kicked' ? 'The host removed you from the room.' : '');
      // serverNow is stamped before the message travels, so each sample reads a little low by the network delay,
      // and by a varying amount. Use the best of the last few so the timer doesn't jump about.
      clockSamples.push(s.serverNow - Date.now());
      if (clockSamples.length > 8) clockSamples.shift();
      clockOffset = Math.max(...clockSamples);
      state = s;
      render();
    };
    es.onerror = async () => {
      // EventSource retries network drops on its own. CLOSED means the server refused us
      // (e.g. we were dropped from the lobby): try to re-join by name before giving up.
      if (es.readyState !== EventSource.CLOSED) return;
      es = null;
      const code = creds && creds.code;
      const name = $('name').value.trim() || localStorage.getItem('twf-name');
      const r = code && name ? await joinRoom(name, code).catch(() => ({ error: 'x' })) : { error: 'x' };
      if (r.error) {
        try { sessionStorage.removeItem('twf'); } catch {}
        creds = null;
        state = null;
        resetRoomUi();
        show('home');
        $('join-code').value = code || '';
        $('home-error').textContent = 'Disconnected, or the room has closed. Try joining again.';
      }
    };
  }

  // Drop everything tied to the room we were in (pending reveal cards, last word, cached keys),
  // so joining again — even the same room in the same round — starts from a clean screen.
  function resetRoomUi() {
    revealTimers.forEach(clearTimeout);
    revealTimers = [];
    revealedKey = null;
    boardKey = null;
    focusKey = null;
    finalShown = false;
    lastSent = '';
    $('word').value = '';
    $('feedback').textContent = '';
    $('reveal-stage').innerHTML = '';
    $('letters').dataset.key = '';
    $('my-words').dataset.key = '';
    $('timebar-fill').dataset.key = '';
  }

  // Back to the home screen and forget this room, so we don't auto-rejoin it.
  function exitRoom(message) {
    if (es) es.close();
    es = null;
    const code = creds && creds.code;
    creds = null;
    state = null;
    resetRoomUi();
    try {
      sessionStorage.removeItem('twf');
      if (code) localStorage.removeItem('twf-room-' + code);
      if (localStorage.getItem('twf-last') === code) localStorage.removeItem('twf-last');
    } catch {}
    show('home');
    $('join-code').value = '';
    $('home-hint').textContent = '';
    $('home-error').textContent = message || '';
    if (!message) toast('You left the room.');
  }

  // Phones pause pages in the background: reconnect as soon as we're visible / online again.
  function ensureConnected() {
    if (creds && (!es || es.readyState === EventSource.CLOSED)) connect();
  }
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && ensureConnected());
  window.addEventListener('online', ensureConnected);
  window.addEventListener('pageshow', ensureConnected);

  // ---------- home ----------
  try {
    const saved = JSON.parse(sessionStorage.getItem('twf') || 'null');
    $('name').value = localStorage.getItem('twf-name') || '';
    const urlRoom = new URLSearchParams(location.search).get('room');
    const last = localStorage.getItem('twf-last');
    if (urlRoom) $('join-code').value = urlRoom.toUpperCase();
    else if (last) {
      $('join-code').value = last;
      $('home-hint').textContent = `Your last room was ${last}. Use the same name and tap Join to continue.`;
    }
    if (saved) { creds = saved; connect(); }
  } catch {}

  function getName() {
    const n = $('name').value.trim();
    if (!n) { $('home-error').textContent = 'Enter your name first.'; $('name').focus(); return null; }
    try { localStorage.setItem('twf-name', n); } catch {}
    return n;
  }

  // One request at a time from the home screen (no double rooms from a double tap).
  async function homeAction(run) {
    const name = getName();
    if (!name) return;
    const btns = [$('btn-create'), $('btn-join')];
    if (btns.some((b) => b.disabled)) return;
    $('home-error').textContent = '';
    btns.forEach((b) => (b.disabled = true));
    try {
      const r = await run(name);
      if (r && r.error) $('home-error').textContent = en(r.error);
    } catch {
      $('home-error').textContent = 'Could not reach the server. Check your connection.';
    } finally {
      btns.forEach((b) => (b.disabled = false));
    }
  }
  $('btn-create').onclick = () => homeAction(async (name) => {
    const r = await post('create', { name });
    if (!r.error) { saveCreds(r); connect(); }
    return r;
  });
  $('btn-join').onclick = () => {
    if (!$('join-code').value.trim()) { $('home-error').textContent = 'Enter a room code to join.'; $('join-code').focus(); return; }
    homeAction(async (name) => {
      const r = await joinRoom(name, $('join-code').value);
      if (r.error === 'ไม่พบห้องนี้') {
        // That room is gone: stop suggesting it.
        $('home-hint').textContent = '';
        try { localStorage.removeItem('twf-last'); } catch {}
      }
      return r;
    });
  };
  $('name').addEventListener('input', () => ($('home-error').textContent = ''));
  $('name').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    $('join-code').value.trim() ? $('join-code').focus() : $('btn-create').click();
  });
  $('join-code').addEventListener('input', () => {
    $('join-code').value = $('join-code').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    $('home-error').textContent = '';
  });
  $('join-code').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('btn-join').click(); }
  });

  // Scroll boxes (lobby, final): fade the top/bottom edge only while there is more to scroll that way.
  document.querySelectorAll('.shell-box').forEach((box) => {
    const sc = box.querySelector('.box-scroll');
    const update = () => {
      box.classList.toggle('can-up', sc.scrollTop > 2);
      box.classList.toggle('can-down', sc.scrollTop + sc.clientHeight < sc.scrollHeight - 2);
    };
    sc.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(sc);
    ro.observe(sc.querySelector('.box-content'));
  });

  // ---------- lobby ----------
  // Letter types: consonants are always on; vowels and marks toggle.
  document.querySelectorAll('[data-type]').forEach((b) => (b.onclick = () => {
    if (b.dataset.type === 'consonant') return;
    const cur = new Set(state.letterTypes || ['consonant']);
    cur.has(b.dataset.type) ? cur.delete(b.dataset.type) : cur.add(b.dataset.type);
    action('letters', { types: [...cur] });
  }));
  document.querySelectorAll('[data-scoring]').forEach((b) => (b.onclick = () => {
    if (b.getAttribute('aria-checked') !== 'true') action('scoring', { scoring: b.dataset.scoring });
  }));
  document.querySelectorAll('[data-difficulty]').forEach((b) => (b.onclick = () => {
    if (b.getAttribute('aria-checked') !== 'true') action('difficulty', { difficulty: b.dataset.difficulty });
  }));
  // Banned words: the host sends the whole new list; the server checks and normalizes it.
  const setBanned = async (words) => {
    $('banned-error').textContent = '';
    let r;
    try {
      r = await action('banned', { words });
    } catch {
      r = { error: 'Could not reach the server' };
    }
    if (r && r.error) $('banned-error').textContent = en(r.error);
    return !(r && r.error);
  };
  $('banned-toggle').onclick = () => {
    const open = $('banned-toggle').getAttribute('aria-expanded') !== 'true';
    $('banned-toggle').setAttribute('aria-expanded', open);
    $('banned-body').hidden = !open;
  };
  $('banned-form').onsubmit = async (e) => {
    e.preventDefault();
    const input = $('banned-input');
    const w = input.value.normalize('NFC').replace(/\s+/g, '');
    if (!w || !isHost()) return;
    const cur = state.bannedWords || [];
    if (cur.includes(w)) { input.value = ''; return; }
    if (await setBanned([...cur, w])) input.value = '';
    input.focus();
  };
  $('banned-list').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-ban]');
    if (b && isHost()) setBanned((state.bannedWords || []).filter((w) => w !== b.dataset.ban));
  });
  $('banned-reset').onclick = () => isHost() && setBanned(state.defaultBannedWords || []);
  $('banned-clear').onclick = () => isHost() && setBanned([]);
  // Radio group keys: arrows move the choice.
  document.querySelectorAll('.segmented').forEach((g) => g.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    const btns = [...e.currentTarget.querySelectorAll('[role="radio"]')];
    const i = btns.indexOf(document.activeElement);
    if (i < 0 || btns[i].disabled) return;
    e.preventDefault();
    const next = btns[(i + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1) + btns.length) % btns.length];
    next.focus();
    next.click();
  }));
  // Host buttons: one request at a time, and say so if the server can't be reached.
  const hostButton = (btn, type) => (btn.onclick = async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const r = await action(type);
      if (r.error) toast(en(r.error));
    } catch {
      toast('Could not reach the server.');
    } finally {
      btn.disabled = false;
    }
  });
  hostButton($('btn-start'), 'start');
  hostButton($('btn-skip'), 'skip');
  hostButton($('btn-again'), 'lobby');

  // Themed yes/no dialog. Falls back to confirm() on very old browsers.
  function askConfirm(title, body, okLabel) {
    const d = $('confirm');
    if (!d.showModal) return Promise.resolve(confirm(title + ' ' + body));
    $('confirm-title').textContent = title;
    $('confirm-body').textContent = body;
    $('confirm-ok').textContent = okLabel;
    if (confirmDone) confirmDone(false); // a newer question replaces an unanswered one
    d.showModal();
    return new Promise((res) => (confirmDone = res));
  }
  // Answer from the button clicks themselves: some browsers never fire the dialog's 'close' event.
  let confirmDone = null;
  function answerConfirm(yes) {
    const done = confirmDone;
    confirmDone = null;
    if ($('confirm').open) $('confirm').close();
    if (done) done(yes);
  }
  $('confirm').addEventListener('click', (e) => {
    const b = e.target.closest('button[value]');
    if (b) { e.preventDefault(); answerConfirm(b.value === 'ok'); }
    else if (e.target === $('confirm')) answerConfirm(false); // tap outside the box = cancel
  });
  $('confirm').addEventListener('cancel', (e) => { e.preventDefault(); answerConfirm(false); }); // Esc key

  // Leave the room (anyone) and remove a player (host only, × on their tile).
  document.querySelectorAll('.leave-btn').forEach((b) => (b.onclick = async () => {
    if (!creds) return;
    const playing = state && state.phase !== 'lobby' && state.phase !== 'final';
    if (playing && !(await askConfirm('Leave the room?', 'Your score in this game will be lost.', 'Leave'))) return;
    await action('leave').catch(() => {});
    exitRoom('');
  }));
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-kick]');
    if (!b || !isHost()) return;
    const p = state.scoreboard.find((x) => x.id === b.dataset.kick);
    if (!p || !(await askConfirm(`Remove ${p.name}?`, "They'll be sent back to the home screen and can't rejoin this room with the same name.", 'Remove'))) return;
    if (!isHost()) return;
    const r = await action('kick', { target: p.id });
    if (r.error) toast(en(r.error));
    else toast(`${p.name} was removed.`);
  });
  const kickBtn = (p) => (isHost() && p.id !== state.meId
    ? `<button class="kick-btn" data-kick="${esc(p.id)}" title="Remove ${esc(p.name)}" aria-label="Remove ${esc(p.name)}">${icon('x')}</button>` : '');

  // ---------- playing ----------
  // ↩ button (or ↑ key): put the word just sent back in the box to fix a typo.
  let lastSent = '';
  let focusKey = null;
  function restoreLast() {
    if (!lastSent) return;
    const input = $('word');
    input.value = lastSent;
    input.focus();
    input.setSelectionRange(lastSent.length, lastSent.length);
    highlightLetters();
  }
  $('btn-last').addEventListener('pointerdown', (e) => e.preventDefault()); // keep the phone keyboard open
  $('btn-last').onclick = restoreLast;
  $('word').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' && !e.isComposing) { e.preventDefault(); restoreLast(); }
  });
  $('word-form').onsubmit = async (e) => {
    e.preventDefault();
    const input = $('word');
    const word = input.value;
    if (!word.trim()) return;
    lastSent = word.trim();
    $('btn-last').disabled = false;
    input.value = '';
    highlightLetters();
    input.focus();
    const fb = $('feedback');
    let r;
    try {
      r = await action('submit', { word });
    } catch {
      r = { error: 'Could not reach the server' };
    }
    if (!state) return; // left the room while the word was in flight
    if (r.ok) {
      // Show the new word right away; the server batches its own update by a fraction of a second.
      if (state.phase === 'playing' && !state.myWords.some((w) => w.word === r.entry.word)) {
        const { word: w, points, rarity, bonus } = r.entry;
        state.myWords = [...state.myWords, { word: w, points, rarity, bonus }];
        render();
      }
      fb.className = 'feedback ok pop';
      fb.textContent = r.entry.word + (r.entry.bonus ? ` · bonus ×${state.bonusMultiplier || 1.25}` : '');
      floatPoints(r.entry);
      flash('ok');
    } else {
      fb.className = 'feedback bad pop';
      fb.textContent = `${word.trim()} · ${en(r.error)}`;
      flash('shake');
    }
  };

  // ---------- render ----------
  function isHost() { return state && state.hostId === state.meId; }

  // Banned words: editable chips in the lobby panel (host only), plus a small read-only strip while playing.
  function renderBanned() {
    const words = state.bannedWords || [];
    const host = isHost();
    $('banned-count').textContent = words.length;
    setHtml($('banned-list'), words.length
      ? words.map((w) => `<li class="${host ? '' : 'ro'}"><span>${esc(w)}</span>${host ? `<button type="button" data-ban="${esc(w)}" aria-label="Remove ${esc(w)}">${icon('x')}</button>` : ''}</li>`).join('')
      : '<li class="ban-empty">No banned words</li>');
    $('banned-form').hidden = !host;
    $('banned-actions').hidden = !host;
    const strip = $('banned-strip');
    strip.hidden = !words.length;
    setHtml(strip, words.length ? `<span>Banned:</span>${words.map((w) => `<span class="ban">${esc(w)}</span>`).join('')}` : '');
  }

  function render() {
    const s = state;
    renderBanned();
    if (s.phase === 'lobby') return renderLobby();
    if (s.phase === 'final') return renderFinal();
    renderGame();
  }

  function renderLobby() {
    show('lobby');
    if ($('lobby-code').dataset.code !== state.code) {
      $('lobby-code').dataset.code = state.code;
      $('lobby-code').innerHTML = [...state.code].map((ch) => `<span class="key">${esc(ch)}</span>`).join('');
    }
    finalShown = false;
    $('lobby-count').textContent = state.scoreboard.length;
    const seen = renderLobby.seen || (renderLobby.seen = new Set());
    setHtml($('lobby-players'), state.scoreboard
      .map((p) => `<li class="${p.online ? '' : 'offline'} ${p.id === state.meId ? 'me' : ''} ${seen.has(p.id) ? '' : 'new'}">${avatar(p.name)}<span class="name">${esc(p.name)}</span>${p.host ? `<span class="host-ico" title="Host">${icon('crown')}</span>` : ''}${kickBtn(p)}</li>`)
      .join(''));
    state.scoreboard.forEach((p) => seen.add(p.id));
    const types = state.letterTypes || ['consonant'];
    document.querySelectorAll('.toggle[data-type]').forEach((b) => {
      b.setAttribute('aria-pressed', types.includes(b.dataset.type));
      b.disabled = !isHost();
    });
    const scoring = state.scoring || 'total';
    document.querySelectorAll('[data-scoring]').forEach((b) => {
      b.setAttribute('aria-checked', b.dataset.scoring === scoring);
      b.tabIndex = b.dataset.scoring === scoring ? 0 : -1;
      b.disabled = !isHost();
    });
    $('scoring-desc').textContent = SCORING_DESC[scoring];
    const difficulty = state.difficulty || 'easy';
    document.querySelectorAll('[data-difficulty]').forEach((b) => {
      b.setAttribute('aria-checked', b.dataset.difficulty === difficulty);
      b.tabIndex = b.dataset.difficulty === difficulty ? 0 : -1;
      b.disabled = !isHost();
    });
    $('difficulty-desc').textContent = DIFFICULTY_DESC[difficulty];
    $('settings-note').hidden = isHost();
    $('btn-start').hidden = !isHost();
    $('lobby-wait').hidden = isHost();
    revealedKey = null;
  }

  // During the reveal the leaderboard keeps the totals from before this round;
  // it switches to the new totals (no animation) once the standings card has played.
  let boardKey = null;
  let boardFinal = false;
  function boardRows() {
    const r = state.result;
    if (state.phase !== 'reveal' || !r) return state.scoreboard;
    const key = state.code + ':' + r.round;
    if (boardKey !== key) { boardKey = key; boardFinal = false; }
    if (boardFinal) return state.scoreboard;
    const gained = new Map(r.players.map((p) => [p.id, p.score]));
    return state.scoreboard
      .map((p) => ({ ...p, total: p.total - (gained.get(p.id) || 0) }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  }

  function renderScoreboard() {
    $('sb-room-code').textContent = state.code || '';
    setHtml($('scoreboard'), boardRows()
      .map((p, i) => {
        const cnt = ['countdown', 'playing', 'reveal'].includes(state.phase) ? `<span class="cnt">${p.count}</span>` : '';
        return `<li data-id="${esc(p.id)}" data-rank="${i + 1}" data-total="${p.total}" class="${p.id === state.meId ? 'me' : ''} ${p.online ? '' : 'offline'}"><span class="rk">${i + 1}</span>${avatar(p.name)}<span class="nm">${esc(p.name)}</span>${cnt}<span class="pts">${p.total}</span>${kickBtn(p)}</li>`;
      })
      .join(''));
  }

  // Standings card (shown after the MVP card): starts in the old order with the old totals,
  // then the round's points pop in, totals count up and rows slide to their new ranks.
  // The sidebar leaderboard only switches to the new totals once this has played.
  function standingsHtml(r) {
    const gained = new Map(r.players.map((p) => [p.id, p.score]));
    const rows = state.scoreboard
      .map((p) => ({ ...p, gain: gained.get(p.id) || 0, prev: p.total - (gained.get(p.id) || 0) }))
      .sort((a, b) => b.prev - a.prev || a.name.localeCompare(b.name));
    return `<span class="st-label">STANDINGS</span><div class="sub">after round ${r.round} of ${state.rounds}</div><ol class="standings">` +
      rows.map((p, i) => `<li data-id="${esc(p.id)}" data-prev="${p.prev}" data-total="${p.total}" class="${p.id === state.meId ? 'me' : ''}">
        <span class="st-rk">${i + 1}</span>${avatar(p.name)}<span class="st-nm">${esc(p.name)}</span>
        <span class="st-gain">+${p.gain}</span><span class="st-pts">${p.prev}</span></li>`).join('') +
      '</ol>';
  }

  function tickNumber(el, from, to, ms) {
    if (reduced || from === to) { el.textContent = to; return; }
    const t0 = performance.now();
    const tick = (t) => {
      const k = Math.min(1, (t - t0) / ms);
      el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)));
      if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    setTimeout(() => (el.textContent = to), ms + 150);
  }

  function animateStandings(card) {
    const list = card.querySelector('.standings');
    if (!list || list.dataset.done) return;
    list.dataset.done = '1';
    const items = [...list.children];
    // 1) the points each player earned this round pop in, one after another
    items.forEach((li, i) => setTimeout(() => li.classList.add('gained'), i * 90));
    // 2) totals count up and rows slide into their new order (FLIP)
    revealTimers.push(setTimeout(() => {
      const before = new Map(items.map((li, i) => [li, { top: li.getBoundingClientRect().top, rank: i + 1 }]));
      const order = new Map(state.scoreboard.map((p, i) => [p.id, i]));
      const sorted = [...items].sort((a, b) => (order.get(a.dataset.id) ?? 99) - (order.get(b.dataset.id) ?? 99));
      sorted.forEach((li) => list.appendChild(li));
      sorted.forEach((li, i) => {
        const old = before.get(li);
        const climb = old.rank - (i + 1);
        li.querySelector('.st-rk').textContent = i + 1;
        if (climb > 0) {
          li.classList.add('up');
          li.querySelector('.st-nm').insertAdjacentHTML('afterend', `<span class="st-climb">▲${climb}</span>`);
        } else if (climb < 0) li.classList.add('down');
        tickNumber(li.querySelector('.st-pts'), +li.dataset.prev, +li.dataset.total, 1000);
        if (reduced) return;
        const dy = old.top - li.getBoundingClientRect().top;
        li.style.transition = 'none';
        li.style.transform = `translateY(${dy}px)`;
        void li.offsetWidth;
        setTimeout(() => {
          li.style.transition = 'transform 1s var(--spring)';
          li.style.transform = '';
        }, 30);
      });
      // 3) now the sidebar catches up (no animation there)
      revealTimers.push(setTimeout(() => { boardFinal = true; if (state.phase === 'reveal') renderScoreboard(); }, 1300));
    }, 700 + items.length * 90));
  }

  function renderLetters() {
    const s = state;
    if (s.phase === 'countdown' || !s.letters) {
      if (!$('countdown')) $('letters').innerHTML = `<div class="countdown" id="countdown"></div>`;
      $('letters').dataset.key = '';
      delete $('letters').dataset.n;
      $('multiplier').hidden = true;
      return;
    }
    // Only rebuild the tiles when the puzzle changes, so their entry animation plays once.
    const key = s.round + ':' + s.letters.join('') + ':' + (s.bonus || '');
    if ($('letters').dataset.key === key) return highlightLetters();
    $('letters').dataset.key = key;
    $('letters').dataset.n = s.letters.length + (s.bonus ? 1 : 0);
    $('letters').innerHTML = s.letters
      .map((l) => `<div class="letter ${VOWELS.has(l) ? 'vowel' : TONES.has(l) ? 'tone' : ''}" data-l="${esc(l)}">${showLetter(l)}</div>`)
      .join('<span class="plus">+</span>') +
      (s.bonus
        ? `<span class="plus">+</span><div class="letter bonus" data-l="${esc(s.bonus)}">${showLetter(s.bonus)}<span class="bonus-tag">BONUS</span></div>`
        : '');
    centerGlyphs($('letters'));
    const banner = $('multiplier');
    if (s.bonus) {
      banner.innerHTML = `${icon('star', 'fill')}<span>Bonus round · add the gold letter for ×${s.bonusMultiplier}</span>`;
      banner.hidden = false;
    } else {
      banner.innerHTML = `${icon('zap', 'fill')}<span>3-letter round · points ×${s.multiplier}</span>`;
      banner.hidden = s.multiplier === 1;
    }
    highlightLetters();
  }

  // Light up each puzzle letter that the word being typed already contains.
  function highlightLetters() {
    const typed = $('word').value.normalize('NFC').replace(/ํ([่-๋]?)า/g, '$1ำ');
    document.querySelectorAll('.letter[data-l]').forEach((el) => {
      el.classList.toggle('found', typed.includes(el.dataset.l));
    });
  }
  $('word').addEventListener('input', highlightLetters);
  $('word').addEventListener('compositionend', highlightLetters);

  function renderGame() {
    const s = state;
    show('game');
    setHtml($('round-label'), `ROUND<b>${s.round}</b><small>/${s.rounds}</small>`);
    setHtml($('round-pips'), Array.from({ length: s.rounds }, (_, i) =>
      `<i class="${i + 1 < s.round ? 'done' : i + 1 === s.round ? 'now' : ''}"></i>`).join(''));
    renderScoreboard();

    const revealing = s.phase === 'reveal';
    $('play-area').hidden = revealing;
    $('reveal-area').hidden = !revealing;

    if (!revealing) {
      renderLetters();
      const playing = s.phase === 'playing';
      $('word').disabled = !playing;
      $('word-form').querySelector('button[type=submit]').disabled = !playing;
      if (s.phase === 'countdown') { $('feedback').textContent = ''; $('word').value = ''; lastSent = ''; }
      $('btn-last').disabled = !playing || !lastSent;
      // Focus the box once when a round starts. Not on every update: on a phone that would pop
      // the keyboard back up each time another player scores after you closed it.
      if (playing && focusKey !== s.code + ':' + s.round) {
        focusKey = s.code + ':' + s.round;
        $('word').focus();
      }
      $('my-count').textContent = s.myWords.length;
      // Best word mode: only the highest-scoring word counts (earliest wins a tie).
      const bestMode = s.scoring === 'best';
      const bestIdx = bestMode ? bestWordIndex(s.myWords) : -1;
      $('my-points-label').textContent = bestMode ? 'Best ' : '';
      const pts = bestMode ? (bestIdx < 0 ? 0 : s.myWords[bestIdx].points) : s.myWords.reduce((a, w) => a + w.points, 0);
      if ($('my-points').textContent !== String(pts)) {
        $('my-points').textContent = pts;
        if (pts) { $('my-points').classList.remove('bump'); void $('my-points').offsetWidth; $('my-points').classList.add('bump'); }
      }
      // Rebuild only when my word list changes; the newest chip animates in.
      const wordsKey = s.round + ':' + s.myWords.length + ':' + bestIdx;
      if ($('my-words').dataset.key !== wordsKey) {
        $('my-words').dataset.key = wordsKey;
        const last = s.myWords.length - 1;
        $('my-words').innerHTML = s.myWords.map((w, i) => chip(w, '', (i === last ? 'new ' : '') + (!bestMode ? '' : i === bestIdx ? 'best' : 'off')))
          .reverse().join('');
      }
    } else {
      renderReveal();
    }
  }

  function bestWordIndex(words) {
    let b = -1;
    words.forEach((w, i) => { if (b < 0 || w.points > words[b].points) b = i; });
    return b;
  }

  function wordChips(words, bestMode) {
    if (!words.length) return '<span class="no-words">No words this round</span>';
    const ul = `<ul class="chips${words.length > 20 ? ' dense' : ''}">`;
    if (bestMode) return ul + words.map((w) => chip(w, '', w.best ? 'best' : 'off')).join('') + '</ul>';
    // Words nobody else wrote get a white "+10" corner badge that pops in after the chips appear.
    return ul + words.map((w, i) =>
      chip(w, w.unique ? `<span class="uq" style="animation-delay:${(0.5 + Math.min(i, 8) * 0.07).toFixed(2)}s">+${w.uniqueBonus}</span>` : '', w.unique ? 'uniq' : '')
    ).join('') + '</ul>';
  }

  // Reveal players one by one, lowest round score first, then the MVP word.
  function renderReveal() {
    const r = state.result;
    if (!r) return;
    $('btn-skip').hidden = !isHost();
    $('btn-skip').firstChild.textContent = state.round >= state.rounds ? 'Skip to final results' : 'Skip to next round';
    const key = state.code + ':' + r.round + ':' + state.round;
    if (revealedKey === key) return;
    revealedKey = key;
    revealTimers.forEach(clearTimeout);
    revealTimers = [];

    const stage = $('reveal-stage');
    stage.innerHTML = '';

    // Cards: the round's top 5 players from 5th up (rank written on each), then the MVP card.
    // Players arrive lowest score first, so the last 5 are the best (matches REVEAL_PLAYER_CARDS on the server).
    const n = r.players.length;
    const first = Math.max(0, n - 5);
    const cards = r.players.slice(first).map((p, j) => ({ p, i: first + j })).map(({ p, i }) => ({
      cls: '',
      html: `
        <div class="rank-badge ${n - i === 1 ? 'first' : ''}"><b>${ordinal(n - i)}</b><small>THIS ROUND</small></div>
        ${avatar(p.name, 'lg')}
        <div class="who">${esc(p.name)}${meTag(p)}</div>
        <div class="big" data-score="${p.score}">+${p.score}</div>
        <div class="sub"><b>${plural(p.count, 'word')}</b>${r.scoring === 'best' ? (p.count ? ' · best word counts' : '') : `${p.uniqueCount ? ` · <span class="uq-sum">${p.uniqueCount} unique +${p.uniquePoints}</span>` : ''}${p.mvp ? ` · MVP +${r.mvp.bonus}` : ''}`} · total <b>${p.total}</b></div>
        ${wordChips(p.words, r.scoring === 'best')}`,
    }));
    cards.push({
      cls: 'mvp-card',
      html: r.mvp
        ? `<div class="rays"></div><div class="mvp-trophy">${icon('trophy')}</div><span class="mvp-label">MVP WORD OF THE ROUND</span><div class="w" style="${fitWord(r.mvp.word, 46)}">${esc(r.mvp.word)}</div>
           <div class="mvp-meta">${avatar(r.mvp.playerName)}<span>${esc(r.mvp.playerName)}</span><span class="mvp-pts">${r.mvp.points} pts</span></div>
           ${r.mvp.bonus ? `<span class="mvp-bonus">MVP BONUS +${r.mvp.bonus}</span>` : ''}`
        : `<div class="mvp-trophy">${icon('trophy')}</div><span class="mvp-label">NO MVP</span><div class="sub" style="margin-top:8px">Nobody sent a word this round</div>
           ${r.example ? `<div class="example"><span class="example-label">One answer was</span><div class="w" style="${fitWord(r.example, 46)}">${esc(r.example)}</div></div>` : ''}`,
    });
    const mvpIdx = cards.length - 1;
    cards.push({ cls: 'standings-card', standings: true, weight: 1.6, html: standingsHtml(r) });

    $('dots').innerHTML = cards.map(() => '<span></span>').join('');

    // Spread the cards over the server's reveal time (the standings card gets a bit longer),
    // and pick up mid-way if we joined late.
    const total = state.phaseMs || 10000;
    const elapsed = Math.max(0, total - (state.endsAt - (Date.now() + clockOffset)));
    const weights = cards.map((c) => c.weight || 1);
    const unit = Math.max(1100, (total - 800) / weights.reduce((a, b) => a + b, 0));
    const starts = weights.map((_, i) => weights.slice(0, i).reduce((a, b) => a + b, 0) * unit);
    let startIdx = 0;
    starts.forEach((t, i) => { if (t <= elapsed) startIdx = i; });

    const showCard = (i) => {
      const old = stage.querySelector('.reveal-card:not(.leave)');
      if (old) {
        old.classList.add('leave');
        setTimeout(() => old.remove(), 400);
      }
      const el = document.createElement('div');
      el.className = `reveal-card enter ${cards[i].cls}`;
      el.innerHTML = cards[i].html;
      stage.appendChild(el);
      const big = el.querySelector('.big');
      if (big) countUp(big, Number(big.dataset.score));
      void el.offsetWidth; // commit the 'enter' style so the transition runs
      setTimeout(() => el.classList.remove('enter'), 20);
      [...$('dots').children].forEach((d, j) => {
        d.className = j === i ? (j === mvpIdx ? 'gold' : 'on') : '';
      });
      if (cards[i].standings) revealTimers.push(setTimeout(() => animateStandings(el), 650));
    };

    showCard(startIdx);
    for (let i = startIdx + 1; i < cards.length; i++) {
      revealTimers.push(setTimeout(() => showCard(i), starts[i] - Math.max(elapsed, starts[startIdx])));
    }
  }

  function renderFinal() {
    show('final');
    revealTimers.forEach(clearTimeout);
    revealTimers = [];
    const sb = state.scoreboard;
    const order = [1, 0, 2].filter((i) => sb[i]); // 2nd, 1st, 3rd
    const heights = { 0: 150, 1: 112, 2: 84 };
    setHtml($('podium'), order
      .map((i) => `<li class="p${i + 1}">
        <div class="who">${i === 0 ? `<span class="crown">${icon('crown')}</span>` : ''}${avatar(sb[i].name, 'lg')}<span class="pn">${esc(sb[i].name)}</span></div>
        <div class="block" style="height:${heights[i]}px"><span class="place">${i + 1}</span><span class="pp">${sb[i].total}</span></div></li>`)
      .join(''));
    const m = state.gameMvp;
    setHtml($('game-mvp'), m
      ? `<span class="mvp-label">${icon('trophy')}MVP WORD OF THE GAME</span><div class="w" style="${fitWord(m.word, 40)}">${esc(m.word)}</div><div class="mvp-meta">${avatar(m.playerName)}<span>${esc(m.playerName)}</span><span class="muted">Round ${m.round}</span><span class="mvp-pts">${m.points} pts</span></div>`
      : '<span class="muted">No MVP word this game</span>');
    setHtml($('final-list'), sb
      .map((p, i) => `<li class="${p.id === state.meId ? 'me' : ''}"><span class="rk">${i + 1}</span><span class="nm">${avatar(p.name)}${esc(p.name)}${meTag(p)}</span><span class="pts">${p.total}</span></li>`)
      .join(''));
    $('btn-again').hidden = !isHost();
    $('final-wait').hidden = isHost();
    if (!finalShown) { finalShown = true; setTimeout(confetti, 700); }
  }

  // ---------- timer ----------
  // The bar drains with one CSS transition per phase (smooth and cheap); the loop only updates text and colour.
  function runBar(phase, left, total) {
    const fill = $('timebar-fill');
    const key = phase + ':' + state.endsAt;
    const want = Math.max(0, Math.min(1, left / total));
    if (fill.dataset.key === key && !reduced) {
      // Already draining. If it fell behind the real clock (tab was in the background, slow
      // phone), restart it from where it should be.
      if (phase === 'countdown') return;
      // Reading the transform forces a style pass, so only check about once a second.
      if (++fill._ticks % 5) return;
      const m = /matrix\(([-\d.e]+)/.exec(getComputedStyle(fill).transform);
      if (!m || Math.abs(parseFloat(m[1]) - want) < 0.04) return;
    }
    fill.dataset.key = key;
    fill._ticks = 0;
    fill.style.transition = 'none';
    fill.style.transform = `scaleX(${want})`;
    if (phase === 'countdown' || reduced) return;
    void fill.offsetWidth;
    fill.style.transition = `transform ${left}ms linear, background-color .3s`;
    fill.style.transform = 'scaleX(0)';
  }
  setInterval(() => {
    if (!state || !state.endsAt) return;
    const left = Math.max(0, state.endsAt - (Date.now() + clockOffset));
    const secs = Math.ceil(left / 1000);
    const bar = $('hud');
    if (state.phase === 'countdown') {
      const c = $('countdown');
      const txt = String(secs || 'GO');
      if (c && c.textContent !== txt) { c.textContent = txt; c.style.animation = 'none'; void c.offsetWidth; c.style.animation = ''; }
      $('timer').textContent = '';
      $('timer-cap').textContent = 'READY';
      bar.className = 'hud calm';
      runBar('countdown', 1, 1);
    } else if (state.phase === 'playing') {
      $('timer').textContent = secs;
      $('timer-cap').textContent = '';
      bar.className = 'hud' + (secs <= 5 ? ' low' : '');
      runBar('playing', left, state.phaseMs || 30000);
    } else if (state.phase === 'reveal') {
      $('timer').textContent = secs;
      $('timer-cap').textContent = state.round >= state.rounds ? 'RESULTS' : 'NEXT';
      bar.className = 'hud calm';
      runBar('reveal', left, state.phaseMs || 10000);
    }
  }, 200);
})();
