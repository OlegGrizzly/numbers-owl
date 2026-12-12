'use strict';
/* Общие утилиты: DOM, хранилище, голос, звуки, микрофон, праздник, совёнок, рисунок цифр. */

// ---------- DOM ----------
const SVGNS = 'http://www.w3.org/2000/svg';

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  setAttrs(el, attrs, true);
  appendKids(el, kids);
  return el;
}
function s(tag, attrs, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  setAttrs(el, attrs, false);
  appendKids(el, kids);
  return el;
}
function setAttrs(el, attrs, isHtml) {
  if (!attrs) return;
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.setAttribute('class', v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
}
function appendKids(el, kids) {
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
// Короткая анимация-класс (перезапускается при повторном вызове)
function bump(el, cls = 'wiggle', ms = 600) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), ms);
}

// ---------- Хранилище ----------
const Store = {
  KEY: 'cifry-v1',
  data: null,
  defaults() {
    return {
      settings: { range: '1-5', mic: false, sfx: true, fx: true, subs: true, rest: 15 },
      learned: {}, // { "5": true }
      stats: {}, // { "5": { ok: 3, err: 1 } }
    };
  },
  load() {
    const d = this.defaults();
    try {
      const raw = JSON.parse(localStorage.getItem(this.KEY) || 'null');
      if (raw) {
        Object.assign(d.settings, raw.settings || {});
        d.learned = raw.learned || {};
        d.stats = raw.stats || {};
      }
    } catch (e) { /* повреждённые данные — начинаем заново */ }
    this.data = d;
  },
  save() {
    try { localStorage.setItem(this.KEY, JSON.stringify(this.data)); } catch (e) { /* приватный режим */ }
  },
  get settings() { return this.data.settings; },
  record(n, ok) {
    const st = (this.data.stats[n] ||= { ok: 0, err: 0 });
    ok ? st.ok++ : st.err++;
    this.save();
  },
  reset() {
    this.data.learned = {};
    this.data.stats = {};
    this.save();
  },
};

function rangeDigits() {
  const r = Store.settings.range;
  if (r === '0-10') return [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  if (r === '1-10') return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  return [1, 2, 3, 4, 5];
}

// Адаптивный выбор: чаще те цифры, где были ошибки, реже — уверенно известные.
function pickDigit(pool, avoid) {
  const items = pool.filter((n) => n !== avoid);
  const list = items.length ? items : pool;
  const weights = list.map((n) => {
    const st = Store.data.stats[n] || { ok: 0, err: 0 };
    return 0.4 + (1 + 2 * st.err) / (1 + 0.4 * st.ok);
  });
  let r = Math.random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < list.length; i++) {
    r -= weights[i];
    if (r <= 0) return list[i];
  }
  return list[list.length - 1];
}

// Варианты ответа: правильный + ближайшие «соседи» из диапазона
function makeOptions(target, pool, count = 3) {
  const others = shuffle(pool.filter((n) => n !== target))
    .sort((a, b) => Math.abs(a - target) - Math.abs(b - target))
    .slice(0, Math.max(count + 1, 4));
  return shuffle([target, ...shuffle(others).slice(0, count - 1)]);
}

// ---------- Голос ----------
const Voice = {
  el: null,
  token: 0,
  _finish: null,
  ruVoice: null,
  init() {
    this.el = new Audio();
    this.el.preload = 'auto';
    if ('speechSynthesis' in window) {
      const choose = () => {
        const vs = speechSynthesis.getVoices().filter((v) => /^ru/i.test(v.lang));
        this.ruVoice = vs.find((v) => /milena|svetlana|dariya|google/i.test(v.name)) || vs[0] || null;
      };
      choose();
      speechSynthesis.onvoiceschanged = choose;
    }
  },
  // Разблокировка звука на iOS/Safari — вызывать из обработчика первого касания
  unlock() {
    if (this._unlocked) return;
    this._unlocked = true;
    try {
      this.el.muted = true;
      this.el.src = 'audio/n1.mp3';
      const p = this.el.play();
      // Если за это время уже начала звучать фраза (muted снят) — не трогаем
      if (p) p.then(() => { if (this.el.muted) { this.el.pause(); this.el.muted = false; } }).catch(() => { this.el.muted = false; });
      else this.el.muted = false;
    } catch (e) { this.el.muted = false; }
  },
  busy: false,
  stop() {
    this.token++;
    this.busy = false;
    hideBubble();
    try { this.el.pause(); } catch (e) { /* */ }
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    if (this._finish) this._finish();
    setTalking(false);
  },
  // items: ключи фраз и числа (паузы в мс). Возвращает true, если договорили до конца.
  async say(items) {
    if (!Array.isArray(items)) items = [items];
    this.stop();
    const t = this.token;
    this.busy = true;
    setTalking(true);
    for (const it of items) {
      if (t !== this.token) return false;
      if (typeof it === 'number') {
        setTalking(false);
        await sleep(it);
        if (t === this.token) setTalking(true);
        continue;
      }
      await this._play(it);
    }
    if (t !== this.token) return false;
    this.busy = false;
    setTalking(false);
    hideBubble();
    return true;
  },
  _play(key) {
    return new Promise((resolve) => {
      const el = this.el;
      let done = false;
      let guard = null;
      const finish = () => {
        if (done) return;
        done = true;
        el.onended = el.onerror = null;
        clearTimeout(guard);
        if (this._finish === finish) this._finish = null;
        resolve();
      };
      this._finish = finish;
      guard = setTimeout(finish, 20000);
      el.onended = finish;
      el.onerror = () => { if (!done) speakFallback(key).then(finish); };
      showBubble((window.PHRASES || {})[key]);
      el.muted = false;
      el.src = `audio/${key}.mp3`;
      const p = el.play();
      if (p) p.catch((err) => {
        if (done || (err && err.name === 'AbortError')) return;
        speakFallback(key).then(finish);
      });
    });
  },
};

// Запасной вариант, если mp3 не нашёлся: системный синтез речи
function speakFallback(key) {
  return new Promise((resolve) => {
    const text = (window.PHRASES || {})[key];
    if (!text || !('speechSynthesis' in window)) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ru-RU';
    if (Voice.ruVoice) u.voice = Voice.ruVoice;
    u.rate = 0.9;
    u.pitch = 1.15;
    const t = setTimeout(resolve, 8000);
    u.onend = u.onerror = () => { clearTimeout(t); resolve(); };
    speechSynthesis.speak(u);
  });
}

let bubbleTimer = null;
function showBubble(text) {
  const b = document.getElementById('bubble');
  if (!b || !text) return;
  clearTimeout(bubbleTimer);
  b.textContent = text;
  b.classList.add('show');
}
function hideBubble() {
  const b = document.getElementById('bubble');
  if (!b) return;
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => b.classList.remove('show'), 350);
}

function setTalking(on) {
  document.body.classList.toggle('talking', !!on);
}

// ---------- Звуковые эффекты (синтез, без файлов) ----------
const Sfx = {
  ctx: null,
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  },
  tone(freq, dur, { type = 'sine', vol = 0.16, delay = 0, slide = 0 } = {}) {
    if (!Store.settings.sfx || !this.ctx) return;
    const c = this.ctx;
    const t0 = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(c.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  },
  pop() { this.tone(520, 0.14, { slide: 380, vol: 0.14 }); },
  tap() { this.tone(880, 0.07, { type: 'triangle', vol: 0.1 }); },
  // Нота пентатоники — «музыкальное» обведение
  note(i) {
    const scale = [523, 587, 659, 784, 880, 1047, 1175, 1319, 1568, 1760];
    this.tone(scale[Math.min(i, scale.length - 1)], 0.18, { type: 'triangle', vol: 0.08 });
  },
  ding() {
    this.tone(1046, 0.35, { type: 'triangle', vol: 0.12 });
    this.tone(1568, 0.4, { type: 'sine', vol: 0.07, delay: 0.06 });
  },
  success() {
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.28, { type: 'triangle', vol: 0.12, delay: i * 0.09 }));
  },
  soft() { this.tone(330, 0.2, { type: 'sine', vol: 0.1, slide: -60 }); },
  step() { this.tone(660, 0.09, { type: 'square', vol: 0.04 }); },
  roll() {
    for (let i = 0; i < 6; i++) this.tone(300 + Math.random() * 300, 0.05, { type: 'square', vol: 0.03, delay: i * 0.08 });
  },
};

// ---------- Микрофон: ребёнок называет цифру ----------
const NUMBER_WORDS = {
  0: ['ноль', 'нуль', 'нолик', 'нолек', '0'],
  1: ['один', 'одна', 'одно', 'раз', 'единица', 'единичка', '1'],
  2: ['два', 'две', 'двойка', 'двойку', '2'],
  3: ['три', 'тройка', 'тройку', '3'],
  4: ['четыре', 'четверка', 'четверку', 'четыри', '4'],
  5: ['пять', 'пятерка', 'пятерку', '5'],
  6: ['шесть', 'шестерка', 'шестерку', '6'],
  7: ['семь', 'семерка', 'семерку', '7'],
  8: ['восемь', 'восьмерка', 'восьмерку', '8'],
  9: ['девять', 'девятка', 'девятку', '9'],
  10: ['десять', 'десятка', 'десятку', '10'],
};
// После микрофона система оставляет звук в «режиме разговора» (как при звонке) — громкость падает.
// Audio Session API (Safari) позволяет явно вернуть обычный режим воспроизведения.
function setAudioSession(type) {
  try {
    if ('audioSession' in navigator) navigator.audioSession.type = type;
  } catch (e) { /* API экспериментальный — молча пропускаем */ }
}

const Listener = {
  get supported() { return !!(window.SpeechRecognition || window.webkitSpeechRecognition); },
  rec: null,
  // Слушает до timeoutMs, возвращает массив вариантов распознанного текста
  listen(timeoutMs = 5000) {
    return new Promise((resolve) => {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) return resolve([]);
      const rec = new SR();
      this.rec = rec;
      rec.lang = 'ru-RU';
      rec.interimResults = true;
      rec.maxAlternatives = 5;
      rec.continuous = false;
      const texts = new Set();
      let finished = false;
      let released = false;
      // Микрофон освобождён — возвращаем обычный режим звука (громкость как до микрофона)
      const release = () => {
        if (released) return;
        released = true;
        setAudioSession('playback');
      };
      const end = () => {
        if (finished) return;
        finished = true;
        clearTimeout(t);
        try { rec.abort(); } catch (e) { /* */ }
        this.rec = null;
        setTimeout(release, 700); // на случай, если onend не придёт
        resolve([...texts]);
      };
      rec.onresult = (ev) => {
        for (let i = 0; i < ev.results.length; i++) {
          for (let j = 0; j < ev.results[i].length; j++) texts.add(ev.results[i][j].transcript);
        }
        // Если уже услышали подходящее число — не ждём дальше
        if (matchSpokenNumber([...texts]) != null) setTimeout(end, 250);
      };
      rec.onerror = end;
      rec.onend = () => { end(); release(); };
      const t = setTimeout(end, timeoutMs);
      setAudioSession('play-and-record');
      try { rec.start(); } catch (e) { end(); }
    });
  },
  stop() { if (this.rec) try { this.rec.abort(); } catch (e) { /* */ } },
};
function matchSpokenNumber(texts, prefer) {
  const found = new Set();
  for (const raw of texts) {
    const words = raw.toLowerCase().replace(/ё/g, 'е').split(/[^a-zа-я0-9]+/).filter(Boolean);
    for (const [n, forms] of Object.entries(NUMBER_WORDS)) {
      if (words.some((w) => forms.includes(w))) found.add(+n);
    }
  }
  if (prefer != null && found.has(prefer)) return prefer;
  return found.size ? [...found][0] : null;
}

// ---------- Праздник: конфетти ----------
const Confetti = {
  canvas: null,
  parts: [],
  running: false,
  burst(x, y, count = 70) {
    if (!Store.settings.fx) return;
    if (!this.canvas) {
      this.canvas = h('canvas', { class: 'confetti' });
      document.body.append(this.canvas);
    }
    const cv = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = innerWidth * dpr;
    cv.height = innerHeight * dpr;
    x = x == null ? innerWidth / 2 : x;
    y = y == null ? innerHeight / 2 : y;
    const colors = ['#FF5A5F', '#FF9F1C', '#FFD23F', '#2DBE7E', '#1FB3E8', '#A66CFF', '#FF5FA8'];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 4 + Math.random() * 9;
      this.parts.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 6,
        r: 5 + Math.random() * 7, c: pick(colors), rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
        shape: Math.random() < 0.35 ? 'star' : 'rect', life: 1,
      });
    }
    if (!this.running) { this.running = true; requestAnimationFrame(() => this.frame(dpr)); }
  },
  frame(dpr) {
    const ctx = this.canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    this.parts = this.parts.filter((p) => p.life > 0 && p.y < innerHeight + 40);
    for (const p of this.parts) {
      p.vy += 0.35; p.vx *= 0.985; p.x += p.vx; p.y += p.vy; p.rot += p.vr; p.life -= 0.012;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 1.5));
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.c;
      if (p.shape === 'star') drawStar(ctx, p.r);
      else ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2);
      ctx.restore();
    }
    if (this.parts.length) requestAnimationFrame(() => this.frame(dpr));
    else { this.running = false; ctx.clearRect(0, 0, innerWidth, innerHeight); }
  },
};
function drawStar(ctx, r) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rr = i % 2 ? r * 0.45 : r;
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
}
function celebrate(el) {
  if (el && el.getBoundingClientRect) {
    const r = el.getBoundingClientRect();
    Confetti.burst(r.left + r.width / 2, r.top + r.height / 2);
  } else Confetti.burst();
}

// Путь звезды (для SVG)
function starPath(r, cx = 0, cy = 0) {
  let d = '';
  for (let i = 0; i < 10; i++) {
    const rr = i % 2 ? r * 0.48 : r;
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    d += (i ? 'L' : 'M') + (cx + Math.cos(a) * rr).toFixed(1) + ' ' + (cy + Math.sin(a) * rr).toFixed(1);
  }
  return d + 'Z';
}

// ---------- Рисунок цифры ----------
// Та же форма, что и при обведении — ребёнок везде видит одинаковую цифру.
function glyph(n, { face = false, cls = '' } = {}) {
  const d = DIGITS[n];
  const svg = s('svg', { viewBox: `0 0 ${d.w} 300`, class: `glyph ${cls}`, 'aria-label': String(n) });
  const color = DIGIT_COLORS[n];
  const dark = DIGIT_DARK[n];
  const g = s('g', { 'stroke-linecap': 'round', 'stroke-linejoin': 'round', fill: 'none' });
  for (const p of d.strokes) g.append(s('path', { d: p, stroke: dark, 'stroke-width': 44, transform: 'translate(0 6)' }));
  for (const p of d.strokes) g.append(s('path', { d: p, stroke: '#fff', 'stroke-width': 44 }));
  for (const p of d.strokes) g.append(s('path', { d: p, stroke: color, 'stroke-width': 30 }));
  for (const p of d.strokes) g.append(s('path', { d: p, stroke: 'rgba(255,255,255,.45)', 'stroke-width': 7, transform: 'translate(-5 -6)' }));
  svg.append(g);
  if (face) svg.append(faceSvg(d.eyes[0], d.eyes[1]));
  return svg;
}
function faceSvg(x, y) {
  return s('g', { class: 'face' },
    s('g', { class: 'eye' }, s('circle', { cx: x - 17, cy: y, r: 15, fill: '#fff', stroke: '#2B2350', 'stroke-width': 3 }),
      s('circle', { cx: x - 14, cy: y + 2, r: 7, fill: '#2B2350' }), s('circle', { cx: x - 11, cy: y - 2, r: 2.6, fill: '#fff' })),
    s('g', { class: 'eye' }, s('circle', { cx: x + 17, cy: y, r: 15, fill: '#fff', stroke: '#2B2350', 'stroke-width': 3 }),
      s('circle', { cx: x + 20, cy: y + 2, r: 7, fill: '#2B2350' }), s('circle', { cx: x + 23, cy: y - 2, r: 2.6, fill: '#fff' })),
    s('path', { d: `M${x - 12} ${y + 24} Q${x} ${y + 36} ${x + 12} ${y + 24}`, stroke: '#2B2350', 'stroke-width': 4.5, fill: 'none', 'stroke-linecap': 'round' }),
  );
}

// ---------- Совёнок ----------
function owlSvg() {
  return `
<svg viewBox="0 0 120 134" class="owl-svg" aria-hidden="true">
  <g class="owl-bob">
    <path d="M30 34 L20 6 L50 24 Z" fill="#6F50EE"/>
    <path d="M90 34 L100 6 L70 24 Z" fill="#6F50EE"/>
    <path class="wing wing-l" d="M18 66 C2 84 6 108 26 116 C30 98 28 80 18 66Z" fill="#6343E0"/>
    <path class="wing wing-r" d="M102 66 C118 84 114 108 94 116 C90 98 92 80 102 66Z" fill="#6343E0"/>
    <ellipse cx="60" cy="74" rx="46" ry="52" fill="#8B6CFF"/>
    <ellipse cx="60" cy="90" rx="30" ry="32" fill="#FFE6A8"/>
    <path d="M47 86 q4 5 8 0 M61 86 q4 5 8 0 M54 98 q4 5 8 0 M47 110 q4 5 8 0 M61 110 q4 5 8 0" stroke="#F0BE5E" stroke-width="3" fill="none" stroke-linecap="round"/>
    <circle cx="41" cy="50" r="18" fill="#fff"/>
    <circle cx="79" cy="50" r="18" fill="#fff"/>
    <g class="pupils">
      <circle cx="43" cy="52" r="9" fill="#2B2350"/><circle cx="81" cy="52" r="9" fill="#2B2350"/>
      <circle cx="46.5" cy="47.5" r="3.4" fill="#fff"/><circle cx="84.5" cy="47.5" r="3.4" fill="#fff"/>
    </g>
    <g class="lids" fill="#8B6CFF">
      <rect x="22" y="31" width="38" height="38" rx="19"/><rect x="60" y="31" width="38" height="38" rx="19"/>
    </g>
    <circle cx="27" cy="69" r="6.5" fill="#FF8FB8" opacity=".7"/>
    <circle cx="93" cy="69" r="6.5" fill="#FF8FB8" opacity=".7"/>
    <path d="M52 64 L68 64 L60 74 Z" fill="#FF9F1C" stroke="#E07B00" stroke-width="2" stroke-linejoin="round"/>
    <path class="beak-low" d="M55 72 L65 72 L60 79 Z" fill="#F08A00"/>
    <path d="M44 124 l-7 7 M44 124 v8 M44 124 l7 7 M76 124 l-7 7 M76 124 v8 M76 124 l7 7" stroke="#FF9F1C" stroke-width="4" stroke-linecap="round"/>
  </g>
</svg>`;
}
