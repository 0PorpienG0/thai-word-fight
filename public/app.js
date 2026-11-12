(() => {
  const $ = (id) => document.getElementById(id);
  const VOWELS = new Set(['า', 'ิ', 'ี', 'ึ', 'ื', 'ุ', 'ู', 'เ', 'แ', 'โ', 'ไ', 'ะ', 'ั', 'ำ']);
  const ABOVE = new Set(['ิ', 'ี', 'ึ', 'ื', 'ั']);
  const BELOW = new Set(['ุ', 'ู']);

  let creds = null; // {code, id, token}
  let state = null;
  let es = null;
  let clockOffset = 0;
  let revealedKey = null;
  let revealTimers = [];
  let finalShown = false;

  // ---------- helpers ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Above/below vowels sit on an invisible base and are shifted to the middle (no dotted circle). Returns HTML.
  const showLetter = (l) => {
    if (ABOVE.has(l)) return `<span class="mark above"> ${l}</span>`;
    if (BELOW.has(l)) return `<span class="mark below"> ${l}</span>`;
    return esc(l);
  };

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
  };
  const en = (msg) => {
    if (!msg) return 'Something went wrong';
    if (ERRORS[msg]) return ERRORS[msg];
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
    `<li class="${tier(w)} ${w.bonus ? 'bonus' : ''} ${cls}">${w.bonus ? STAR : ''}${esc(w.word)}<b>+${w.points}</b>${extra}</li>`;
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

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
  }

  // ---------- connection ----------
  function connect() {
    if (es) es.close();
    const q = new URLSearchParams({ room: creds.code, id: creds.id, token: creds.token });
    es = new EventSource('/events?' + q);
    es.onmessage = (e) => {
      const s = JSON.parse(e.data);
      clockOffset = s.serverNow - Date.now();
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
        show('home');
        $('join-code').value = code || '';
        $('home-error').textContent = 'Disconnected, or the room has closed. Try joining again.';
      }
    };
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

  $('btn-create').onclick = async () => {
    const name = getName();
    if (!name) return;
    const r = await post('create', { name });
    if (r.error) return ($('home-error').textContent = en(r.error));
    saveCreds(r);
    connect();
  };
  $('btn-join').onclick = async () => {
    const name = getName();
    if (!name) return;
    const r = await joinRoom(name, $('join-code').value);
    if (r.error) $('home-error').textContent = en(r.error);
  };

  // ---------- lobby ----------
  document.querySelectorAll('.mode').forEach((b) => (b.onclick = () => action('mode', { mode: b.dataset.mode })));
  $('btn-start').onclick = async () => { const r = await action('start'); if (r.error) toast(en(r.error)); };
  $('btn-skip').onclick = () => action('skip');
  $('btn-again').onclick = () => action('lobby');

  // ---------- playing ----------
  // ↩ button (or ↑ key): put the word just sent back in the box to fix a typo.
  let lastSent = '';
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
    const r = await action('submit', { word });
    const fb = $('feedback');
    if (r.ok) {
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

  function render() {
    const s = state;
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
    $('lobby-players').innerHTML = state.scoreboard
      .map((p) => `<li class="${p.online ? '' : 'offline'} ${p.id === state.meId ? 'me' : ''}">${avatar(p.name)}<span class="name">${esc(p.name)}</span>${p.host ? `<span class="host-ico" title="Host">${icon('crown')}</span>` : ''}</li>`)
      .join('');
    document.querySelectorAll('.mode').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === state.mode);
      b.setAttribute('aria-checked', b.dataset.mode === state.mode);
      b.disabled = !isHost();
    });
    $('btn-start').hidden = !isHost();
    $('lobby-wait').hidden = isHost();
    revealedKey = null;
  }

  // During the reveal the leaderboard keeps the totals from before this round;
  // once the MVP card shows, it switches to the new totals with a rank-shuffle animation.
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
    $('scoreboard').innerHTML = boardRows()
      .map((p, i) => {
        const cnt = state.phase === 'playing' ? `<span class="cnt">${p.count}</span>` : '';
        return `<li data-id="${esc(p.id)}" data-rank="${i + 1}" data-total="${p.total}" class="${p.id === state.meId ? 'me' : ''} ${p.online ? '' : 'offline'}"><span class="rk">${i + 1}</span>${avatar(p.name)}<span class="nm">${esc(p.name)}</span>${cnt}<span class="pts">${p.total}</span></li>`;
      })
      .join('');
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
        <span class="st-rk">${i + 1}</span>${avatar(p.name)}<span class="st-nm">${esc(p.name)}${meTag(p)}</span>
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
      $('multiplier').hidden = true;
      return;
    }
    // Only rebuild the tiles when the puzzle changes, so their entry animation plays once.
    const key = s.round + ':' + s.letters.join('') + ':' + (s.bonus || '');
    if ($('letters').dataset.key === key) return highlightLetters();
    $('letters').dataset.key = key;
    $('letters').innerHTML = s.letters
      .map((l) => `<div class="letter ${VOWELS.has(l) ? 'vowel' : ''}" data-l="${esc(l)}">${showLetter(l)}</div>`)
      .join('<span class="plus">+</span>') +
      (s.bonus
        ? `<span class="plus">+</span><div class="letter bonus" data-l="${esc(s.bonus)}">${showLetter(s.bonus)}<span class="bonus-tag">BONUS</span></div>`
        : '');
    const banner = $('multiplier');
    if (s.bonus) {
      banner.innerHTML = `${icon('star', 'fill')}<span>Bonus round! Also use the gold letter for ×${s.bonusMultiplier} (optional)</span>`;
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
    $('round-label').textContent = `ROUND ${s.round} / ${s.rounds}`;
    $('round-pips').innerHTML = Array.from({ length: s.rounds }, (_, i) =>
      `<i class="${i + 1 < s.round ? 'done' : i + 1 === s.round ? 'now' : ''}"></i>`).join('');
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
      if (playing && document.activeElement !== $('word')) $('word').focus();
      $('my-count').textContent = s.myWords.length;
      const pts = s.myWords.reduce((a, w) => a + w.points, 0);
      if ($('my-points').textContent !== String(pts)) {
        $('my-points').textContent = pts;
        if (pts) { $('my-points').classList.remove('bump'); void $('my-points').offsetWidth; $('my-points').classList.add('bump'); }
      }
      // Rebuild only when my word list changes; the newest chip animates in.
      const wordsKey = s.round + ':' + s.myWords.length;
      if ($('my-words').dataset.key !== wordsKey) {
        $('my-words').dataset.key = wordsKey;
        $('my-words').innerHTML = [...s.myWords].reverse().map((w, i) => chip(w, '', i === 0 ? 'new' : '')).join('');
      }
    } else {
      renderReveal();
    }
  }

  function wordChips(words) {
    if (!words.length) return '<span class="no-words">No words this round</span>';
    // Words nobody else wrote get a corner badge (✦ +10) that pops in after the chips appear.
    return '<ul class="chips">' + words.map((w, i) =>
      chip(w, w.unique ? `<span class="uq" style="animation-delay:${(0.5 + Math.min(i, 8) * 0.07).toFixed(2)}s">+${w.uniqueBonus}</span>` : '', w.unique ? 'uniq' : '')
    ).join('') + '</ul>';
  }

  // Reveal players one by one, lowest round score first, then the MVP word.
  function renderReveal() {
    const r = state.result;
    if (!r) return;
    $('btn-skip').hidden = !isHost();
    const key = state.code + ':' + r.round + ':' + state.round;
    if (revealedKey === key) return;
    revealedKey = key;
    revealTimers.forEach(clearTimeout);
    revealTimers = [];

    $('reveal-title').innerHTML =
      `ROUND ${r.round} RESULTS` + r.letters.map((l) => `<span class="rl">${showLetter(l)}</span>`).join('') +
      (r.bonus ? `<span class="rl bn">${showLetter(r.bonus)}</span>` : '');
    const stage = $('reveal-stage');
    stage.innerHTML = '';

    // Cards: players from last place up (rank written on each), then the MVP card.
    const n = r.players.length;
    const cards = r.players.map((p, i) => ({
      cls: '',
      html: `
        <div class="rank-badge ${n - i === 1 ? 'first' : ''}"><b>${ordinal(n - i)}</b><small>THIS ROUND</small></div>
        ${avatar(p.name, 'lg')}
        <div class="who">${esc(p.name)}${meTag(p)}</div>
        <div class="big" data-score="${p.score}">+${p.score}</div>
        <div class="sub"><b>${plural(p.count, 'word')}</b>${p.uniqueCount ? ` · <span class="uq-sum">${p.uniqueCount} unique +${p.uniquePoints}</span>` : ''}${p.mvp ? ` · MVP +${r.mvp.bonus}` : ''} · total <b>${p.total}</b></div>
        ${wordChips(p.words)}`,
    }));
    cards.push({
      cls: 'mvp-card',
      html: r.mvp
        ? `<div class="rays"></div><div class="mvp-trophy">${icon('trophy')}</div><span class="mvp-label">MVP WORD OF THE ROUND</span><div class="w">${esc(r.mvp.word)}</div>
           <div class="mvp-meta">${avatar(r.mvp.playerName)}<span>${esc(r.mvp.playerName)}</span><span class="mvp-pts">${r.mvp.points} pts</span></div>
           <span class="mvp-bonus">MVP BONUS +${r.mvp.bonus}</span>`
        : `<div class="mvp-trophy">${icon('trophy')}</div><span class="mvp-label">NO MVP</span><div class="sub" style="margin-top:8px">Nobody sent a word this round</div>`,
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
    const sb = state.scoreboard;
    const order = [1, 0, 2].filter((i) => sb[i]); // 2nd, 1st, 3rd
    const heights = { 0: 150, 1: 112, 2: 84 };
    $('podium').innerHTML = order
      .map((i) => `<li class="p${i + 1}">
        <div class="who">${i === 0 ? `<span class="crown">${icon('crown')}</span>` : ''}${avatar(sb[i].name, 'lg')}<span class="pn">${esc(sb[i].name)}</span></div>
        <div class="block" style="height:${heights[i]}px"><span class="place">${i + 1}</span><span class="pp">${sb[i].total}</span></div></li>`)
      .join('');
    const m = state.gameMvp;
    $('game-mvp').innerHTML = m
      ? `<span class="mvp-label">${icon('trophy')}MVP WORD OF THE GAME</span><div class="w">${esc(m.word)}</div><div class="mvp-meta">${avatar(m.playerName)}<span>${esc(m.playerName)}</span><span class="muted">Round ${m.round}</span><span class="mvp-pts">${m.points} pts</span></div>`
      : '<span class="muted">No MVP word this game</span>';
    $('final-list').innerHTML = sb
      .map((p, i) => `<li class="${p.id === state.meId ? 'me' : ''}"><span class="rk">${i + 1}</span><span class="nm">${avatar(p.name)}${esc(p.name)}${meTag(p)}</span><span class="pts">${p.total}</span></li>`)
      .join('');
    $('btn-again').hidden = !isHost();
    $('final-wait').hidden = isHost();
    if (!finalShown) { finalShown = true; setTimeout(confetti, 700); }
  }

  // ---------- timer ----------
  const RING = 175.93; // circumference of the r=28 ring
  setInterval(() => {
    if (!state || !state.endsAt) return;
    const left = Math.max(0, state.endsAt - (Date.now() + clockOffset));
    const secs = Math.ceil(left / 1000);
    const ring = $('ring');
    const setRing = (frac) => ($('ring-fill').style.strokeDashoffset = String(RING * (1 - Math.max(0, Math.min(1, frac)))));
    if (state.phase === 'countdown') {
      const c = $('countdown');
      const txt = String(secs || 'GO');
      if (c && c.textContent !== txt) { c.textContent = txt; c.style.animation = 'none'; void c.offsetWidth; c.style.animation = ''; }
      $('timer').textContent = '';
      $('timer-label').textContent = 'Get ready…';
      ring.className = 'ring calm';
      setRing(1);
    } else if (state.phase === 'playing') {
      $('timer').textContent = secs;
      $('timer-label').textContent = '';
      ring.className = 'ring' + (secs <= 5 ? ' low' : '');
      setRing(left / (state.phaseMs || 30000));
    } else if (state.phase === 'reveal') {
      $('timer').textContent = secs;
      $('timer-label').textContent = (state.round >= state.rounds ? 'Final results in ' : 'Next round in ') + secs + 's';
      ring.className = 'ring calm';
      setRing(left / (state.phaseMs || 10000));
    }
  }, 200);
})();
