'use strict';
/* Экраны и логика игры. */

// ---------- Жизненный цикл экрана ----------
class Aborted extends Error {}

const Scene = {
  id: 0,
  cleanups: [],
  next() {
    this.id++;
    const fns = this.cleanups;
    this.cleanups = [];
    fns.forEach((f) => { try { f(); } catch (e) { /* */ } });
    Voice.stop();
    Listener.stop();
    return makeCtx(this.id);
  },
};

// ctx — «поводок» экрана: при уходе с экрана все ожидания прерываются (Aborted)
function makeCtx(id) {
  let abortReject;
  const aborted = new Promise((_, rej) => { abortReject = rej; });
  aborted.catch(() => {});
  Scene.cleanups.push(() => abortReject(new Aborted()));
  const ctx = {
    get alive() { return Scene.id === id; },
    check() { if (Scene.id !== id) throw new Aborted(); },
    async sleep(ms) { await Promise.race([sleep(ms), aborted]); ctx.check(); },
    async say(...items) { await Promise.race([Voice.say(items.flat()), aborted]); ctx.check(); },
    async prompt(...items) { App.lastPrompt = items.flat().filter((x) => typeof x === 'string'); return ctx.say(...items); },
    async wait(p) { const r = await Promise.race([p, aborted]); ctx.check(); return r; },
    async settle() { while (Voice.busy) await ctx.sleep(120); },
    onCleanup(fn) { Scene.cleanups.push(fn); },
  };
  return ctx;
}

// ---------- Приложение ----------
const App = {
  stage: null,
  lastPrompt: null,
  sessionStart: Date.now(),
  greeted: false,
  tapHintGiven: false,
  current: null,

  init() {
    Store.load();
    Voice.init();
    this.stage = document.getElementById('stage');
    const owl = document.getElementById('owl');
    owl.innerHTML = owlSvg();
    owl.addEventListener('click', () => this.repeat());
    document.getElementById('btn-home').addEventListener('click', () => this.go('menu'));
    holdButton(document.getElementById('btn-parent'), 1500, openSettings);
    applyBodyFlags();
    const unlock = () => { Sfx.unlock(); Voice.unlock(); };
    window.addEventListener('pointerdown', unlock, { once: true, capture: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden) Voice.stop(); });
    document.addEventListener('contextmenu', (e) => { if (!e.target.closest('.modal')) e.preventDefault(); });
    // Установка на планшет и офлайн-режим — только при открытии через http(s)
    if (/^https?:$/.test(location.protocol)) {
      document.head.append(h('link', { rel: 'manifest', href: 'manifest.webmanifest' }));
      if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
    }
    this.go('start');
  },

  go(name, ...args) {
    if ((name === 'menu') && restDue()) name = 'rest';
    const ctx = Scene.next();
    this.stage.textContent = '';
    this.lastPrompt = null;
    this.current = name;
    setSteps(0);
    document.body.dataset.screen = name;
    document.body.classList.remove('sleepy');
    Screens[name](ctx, ...args).catch((e) => { if (!(e instanceof Aborted)) console.error(e); });
  },

  repeat() {
    bump(document.querySelector('#owl .owl-svg'), 'wiggle');
    if (Voice.busy) return;
    Voice.say(this.lastPrompt && this.lastPrompt.length ? this.lastPrompt : ['welcome']);
  },

  // Фраза «в фоне», не блокирует ход экрана
  hint(...items) { Voice.say(items.flat()); },
  setPrompt(...items) { this.lastPrompt = items.flat().filter((x) => typeof x === 'string'); this.hint(...items); },
};

function restDue() {
  const m = +Store.settings.rest;
  return m > 0 && Date.now() - App.sessionStart > m * 60000;
}

function applyBodyFlags() {
  document.body.classList.toggle('no-subs', !Store.settings.subs);
}

function setSteps(total, cur = 0) {
  const el = document.getElementById('steps');
  el.textContent = '';
  for (let i = 0; i < total; i++) {
    el.append(h('span', { class: 'dot' + (i < cur ? ' done' : i === cur ? ' now' : '') }));
  }
}

// Кнопка «нажми и держи» — защита от случайного входа ребёнка
function holdButton(btn, ms, cb) {
  let t0 = 0;
  let raf = 0;
  const reset = () => { cancelAnimationFrame(raf); t0 = 0; btn.style.setProperty('--p', 0); };
  const tick = () => {
    if (!t0) return;
    const p = Math.min(1, (performance.now() - t0) / ms);
    btn.style.setProperty('--p', p);
    if (p >= 1) { reset(); cb(); } else raf = requestAnimationFrame(tick);
  };
  btn.addEventListener('pointerdown', (e) => { e.preventDefault(); t0 = performance.now(); raf = requestAnimationFrame(tick); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, reset));
}

// ---------- Общие элементы ----------
const OBJECTS = [
  { key: 'apple', e: '🍎' }, { key: 'fish', e: '🐟' }, { key: 'star', e: '⭐' }, { key: 'bug', e: '🐞' },
  { key: 'balloon', e: '🎈' }, { key: 'butterfly', e: '🦋' }, { key: 'berry', e: '🍓' }, { key: 'chick', e: '🐥' },
  { key: 'flower', e: '🌸' }, { key: 'car', e: '🚗' },
];

// Раскладка предметов: до 6 — как точки на кубике (узнаются «с одного взгляда»),
// 7–10 — два ряда по пять («пятёрка + ещё»)
function layoutPositions(n) {
  const dice = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  if (n <= 6) return dice[n].map((i) => [33 + (i % 3) * 17, 20 + Math.floor(i / 3) * 30]);
  const pts = [];
  for (let i = 0; i < n; i++) pts.push([14 + (i % 5) * 18, i < 5 ? 29 : 71]);
  return pts;
}

function makeCounter(n, type, { small = false } = {}) {
  const box = h('div', { class: `count-box${small ? ' small' : ''}` });
  let counted = 0;
  let resolve;
  const done = new Promise((r) => { resolve = r; });
  const items = layoutPositions(n).map(([x, y], i) => {
    const b = h('button', { class: 'obj', style: { left: x + '%', top: y + '%', animationDelay: i * 0.05 + 's' } },
      h('span', { class: 'emoji' }, type.e), h('span', { class: 'num' }));
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); tap(b); });
    box.append(b);
    return b;
  });
  function tap(b) {
    if (box.classList.contains('locked')) return;
    if (b.classList.contains('counted')) { bump(b, 'wiggle', 500); Sfx.soft(); return; }
    counted++;
    b.classList.add('counted');
    b.querySelector('.num').textContent = counted;
    bump(b, 'hop', 420);
    Sfx.pop();
    if (counted === n) {
      box.classList.add('locked');
      setTimeout(() => bump(box, 'all', 600), 200);
      resolve();
    } else App.hint(`n${counted}`);
  }
  // «Давай посчитаем вместе»: совёнок сам трогает каждую картинку
  async function autoCount(ctx) {
    items.forEach((b) => { b.classList.remove('counted'); b.querySelector('.num').textContent = ''; });
    await ctx.sleep(300);
    for (let i = 0; i < items.length; i++) {
      items[i].classList.add('counted');
      items[i].querySelector('.num').textContent = i + 1;
      bump(items[i], 'hop', 420);
      Sfx.pop();
      await ctx.say(`n${i + 1}`);
    }
    bump(box, 'all', 600);
    await ctx.say(`total${n}`);
  }
  return { box, done, autoCount };
}

function choiceRow(options, small = false) {
  const row = h('div', { class: `choices${small ? ' small' : ''}` });
  options.forEach((n) => {
    const b = h('button', { class: 'choice', 'aria-label': String(n) }, glyph(n));
    b.addEventListener('click', () => {
      const w = row._waiter;
      if (w) { row._waiter = null; w({ n, b }); }
    });
    row.append(b);
  });
  return row;
}

// Ждём правильный ответ. Ошибка — без «неправильно!»: называем выбранную цифру,
// убираем её и даём попробовать снова.
async function askChoice(ctx, row, target, onWrong) {
  let mistakes = 0;
  for (;;) {
    const { n, b } = await ctx.wait(new Promise((r) => { row._waiter = r; }));
    if (n === target) {
      Store.record(target, mistakes === 0);
      b.classList.add('correct');
      row.classList.add('locked');
      Sfx.success();
      celebrate(b);
      return mistakes;
    }
    mistakes++;
    Sfx.soft();
    bump(b, 'shake', 450);
    setTimeout(() => b.classList.add('gone'), 350);
    if (onWrong) await onWrong(n, mistakes);
  }
}

function setDie(die, k) {
  const pips = k === 1 ? [[50, 50]] : [[28, 28], [72, 72]];
  die.innerHTML = `<svg viewBox="0 0 100 100">${pips.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="12" fill="#6343E0"/>`).join('')}</svg>`;
}

const ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 0];

// Пустая корзинка (эмодзи 🧺 на некоторых устройствах нарисован с бельём внутри)
const BASKET_SVG = `<svg viewBox="0 0 220 190" aria-label="пустая корзинка">
  <path d="M38 78 C38 -8 182 -8 182 78" stroke="#B9722E" stroke-width="13" fill="none" stroke-linecap="round"/>
  <path d="M38 78 C38 -8 182 -8 182 78" stroke="#E3A35C" stroke-width="5" fill="none" stroke-linecap="round"/>
  <ellipse cx="110" cy="80" rx="92" ry="18" fill="#7A4A1E"/>
  <path d="M20 80 L200 80 L178 176 Q176 184 166 184 L54 184 Q44 184 42 176 Z" fill="#E3A35C" stroke="#B9722E" stroke-width="6" stroke-linejoin="round"/>
  <path d="M30 112 H190 M36 142 H184" stroke="#B9722E" stroke-width="5" stroke-linecap="round"/>
  <path d="M70 84 L74 182 M110 84 V182 M150 84 L146 182" stroke="#C98A44" stroke-width="5" stroke-linecap="round"/>
  <rect x="12" y="70" width="196" height="20" rx="10" fill="#C9853E" stroke="#B9722E" stroke-width="5"/>
</svg>`;

// ---------- Шаги урока ----------
async function stepMeet(ctx, area, n) {
  const g = glyph(n, { cls: 'pop-in' });
  const b = h('button', { class: 'big-glyph', 'aria-label': String(n) }, g);
  b.addEventListener('click', () => { bump(g, 'wiggle'); if (!Voice.busy) App.hint(`this${n}`); });
  area.append(b);
  await ctx.sleep(450);
  await ctx.prompt(`this${n}`, 400, `rhyme${n}`);
  await ctx.settle();
  await ctx.sleep(600);
}

async function stepWatch(ctx, area, n) {
  const tb = new TraceBoard(n, { mode: 'demo' });
  area.append(h('div', { class: 'trace-wrap' }, tb.svg));
  App.lastPrompt = [`watch${n}`];
  await ctx.wait(Promise.all([Voice.say([`watch${n}`]), sleep(600).then(() => tb.demo(n === 10 ? 190 : 150))]));
  await ctx.sleep(700);
}

async function stepTrace(ctx, area, n, mode, introKey) {
  let finish;
  const done = new Promise((r) => { finish = r; });
  let lastHint = Date.now();
  const tb = new TraceBoard(n, {
    mode,
    onStroke: () => App.hint('trace_next'),
    onMiss: () => {
      if (Date.now() - lastHint > 5000 && !Voice.busy) { lastHint = Date.now(); App.hint('hint_star'); }
    },
    onProgress: () => { lastHint = Date.now(); },
    onDone: () => finish(),
  });
  area.append(h('div', { class: 'trace-wrap' }, tb.svg));
  App.setPrompt(introKey);
  // Если ребёнок долго не начинает — мягко подсвечиваем звёздочку
  const idle = setInterval(() => {
    if (Date.now() - lastHint > 11000 && !Voice.busy && !tb.done) {
      lastHint = Date.now();
      bump(tb.headInner, 'pulse-big', 700);
      App.hint('hint_star');
    }
  }, 1000);
  ctx.onCleanup(() => clearInterval(idle));
  try {
    await ctx.wait(done);
  } finally {
    clearInterval(idle);
  }
  Sfx.success();
  celebrate(tb.svg);
  return tb;
}

async function stepSay(ctx, area, n) {
  const g = glyph(n, { cls: 'pop-in' });
  const useMic = Store.settings.mic && Listener.supported;
  const cue = h('div', { class: 'say-cue' }, useMic ? '🎤' : '🗣️');
  area.append(h('div', { class: 'say-wrap' }, h('div', { class: 'big-glyph mid' }, g), cue));
  await ctx.sleep(350);
  await ctx.prompt(n === 10 ? 'say_ask10' : 'say_ask');
  cue.classList.add('on');
  if (useMic) {
    const heard = matchSpokenNumber(await ctx.wait(Listener.listen(6000)), n);
    cue.classList.remove('on');
    if (heard === n) {
      Sfx.success();
      celebrate(g);
      await ctx.say('praise3', 200, `this${n}`);
      return;
    }
    await ctx.say(`this${n}`, 300, 'say_repeat', 150, `n${n}`);
    cue.classList.add('on');
    const again = matchSpokenNumber(await ctx.wait(Listener.listen(4500)), n);
    cue.classList.remove('on');
    if (again === n) { Sfx.success(); celebrate(g); await ctx.say('praise1'); }
    return;
  }
  // Без микрофона: пауза, чтобы ребёнок сам вспомнил и назвал, затем — правильный ответ
  await ctx.sleep(3200);
  cue.classList.remove('on');
  await ctx.say(`this${n}`, 300, 'say_repeat', 150, `n${n}`);
  await ctx.sleep(2000);
  Sfx.ding();
}

async function fingersShow(ctx, area, n, { two = n > 5, lesson = false } = {}) {
  const hands = new Hands({ hands: two ? 2 : 1, interactive: true });
  hands.el.classList.toggle('one', !two);
  hands.setCount(0, false);
  area.append(hands.el);
  let finished = false;
  let warned = false;
  const done = new Promise((res) => {
    hands.onTap = (f) => {
      if (finished) return;
      const c = hands.toggle(f);
      Sfx.tap();
      if (c === n) { finished = true; res(); return; }
      if (c > n) {
        if (!warned) { warned = true; App.hint(`n${c}`, 200, 'f_many'); } else App.hint(`n${c}`);
      } else {
        warned = false;
        if (c > 0) App.hint(`n${c}`);
      }
    };
  });
  const intro = [`fshow${n}`];
  if (!App.tapHintGiven) { App.tapHintGiven = true; intro.push(300, 'f_tap_hint'); }
  App.lastPrompt = [`fshow${n}`];
  App.hint(...intro);
  await ctx.wait(done);
  Sfx.success();
  celebrate(hands.el);
  await ctx.say(`n${n}`, 250, `fok${n}`);
  if (lesson) {
    await ctx.say('f_own');
    await ctx.sleep(2800);
  } else await ctx.sleep(400);
}

async function fingersHow(ctx, area, n, pool, two) {
  const hands = new Hands({ hands: two ? 2 : 1, interactive: true });
  hands.setCount(n, false);
  const row = choiceRow(makeOptions(n, pool, 3), true);
  const layout = h('div', { class: 'fingers-layout' }, hands.el, row);
  area.append(layout);
  let k = 0;
  const counted = new Set();
  hands.onTap = (f) => {
    if (layout.classList.contains('busy')) return;
    if (!f.up || counted.has(f)) { Sfx.soft(); return; }
    counted.add(f);
    k++;
    hands.showBadge(f, k);
    hands.flash(f);
    Sfx.tap();
    App.hint(`n${k}`);
  };
  App.setPrompt('f_how');
  const mistakes = await askChoice(ctx, row, n, async (picked) => {
    row.classList.add('locked');
    layout.classList.add('busy');
    await ctx.say(`this${picked}`, 200, 'together');
    hands.clearBadges();
    counted.clear();
    k = 0;
    const raised = hands.canonical().filter((f) => f.up);
    for (let i = 0; i < raised.length; i++) {
      hands.showBadge(raised[i], i + 1);
      hands.flash(raised[i]);
      Sfx.tap();
      await ctx.say(`n${i + 1}`);
    }
    await ctx.say(`total${n}`, 300, 'f_how');
    row.classList.remove('locked');
    layout.classList.remove('busy');
  });
  await ctx.say(...(mistakes ? ['praise_try', 200] : []), `fok${n}`);
  await ctx.sleep(300);
}

async function stepFingers(ctx, area, n) {
  if (n === 0) {
    const hands = new Hands({ hands: 2 });
    hands.setCount(0, false);
    area.append(hands.el);
    await ctx.prompt('fshow0', 400, 'f_fist');
    await ctx.sleep(2500);
    return;
  }
  await fingersShow(ctx, area, n, { lesson: true });
}

async function stepCount(ctx, area, n) {
  if (n === 0) {
    area.append(h('div', { class: 'count-with-digit' }, h('div', { class: 'basket pop-in', html: BASKET_SVG }), glyph(0)));
    await ctx.prompt('count_empty');
    await ctx.sleep(1200);
    return;
  }
  const type = pick(OBJECTS);
  const counter = makeCounter(n, type);
  const wrap = h('div', { class: 'count-with-digit' }, counter.box);
  area.append(wrap);
  App.setPrompt(`c_${type.key}`, 300, 'count_tap');
  await ctx.wait(counter.done);
  await ctx.say(`n${n}`, 300);
  wrap.append(glyph(n));
  Sfx.ding();
  await ctx.say(`total${n}`, 300, `this${n}`);
  await ctx.sleep(900);
}

// ---------- Экраны ----------
const Screens = {};

Screens.start = async () => {
  const title = h('h1', { class: 'title' }, [...'Цифры с совёнком'].map((ch) => h('span', null, ch === ' ' ? ' ' : ch)));
  const play = h('button', { class: 'play-btn', 'aria-label': 'Играть' });
  play.innerHTML = '<svg viewBox="0 0 100 100"><path d="M30 18 L84 50 L30 82 Z" fill="#fff" stroke="#fff" stroke-width="10" stroke-linejoin="round"/></svg>';
  play.addEventListener('click', () => { Sfx.unlock(); Voice.unlock(); Sfx.pop(); App.go('menu'); });
  App.stage.append(h('div', { class: 'screen' }, h('div', { class: 'start-owl pop-in', html: owlSvg() }), title, play));
};

Screens.menu = async (ctx) => {
  const tiles = [
    { id: 'lessons', label: 'Учим цифры', c: '#8B6CFF', cd: '#6343E0', icon: () => h('span', { class: 'ico digits' }, glyph(1), glyph(2), glyph(3)) },
    { id: 'trace', label: 'Обведи', c: '#FF9F1C', cd: '#D47A00', icon: '✏️' },
    { id: 'fingers', label: 'Пальчики', c: '#FF5FA8', cd: '#C93D80', icon: '🖐️' },
    { id: 'count', label: 'Посчитай', c: '#2DBE7E', cd: '#1E8F5D', icon: '🍎' },
    { id: 'find', label: 'Найди цифру', c: '#1FB3E8', cd: '#1386B0', icon: '🔎' },
    { id: 'board', label: 'Дорожка', c: '#FF5A5F', cd: '#C93A40', icon: '🎲' },
  ];
  const grid = h('div', { class: 'menu' }, tiles.map((t, i) => {
    const icon = typeof t.icon === 'function' ? t.icon() : h('span', { class: 'ico' }, t.icon);
    const b = h('button', { class: 'tile', style: { '--c': t.c, '--cd': t.cd, animationDelay: i * 0.06 + 's' } }, icon, h('span', null, t.label));
    b.style.setProperty('--c', t.c);
    b.style.setProperty('--cd', t.cd);
    b.addEventListener('click', () => { Sfx.pop(); App.go(t.id); });
    return b;
  }));
  App.stage.append(h('div', { class: 'screen' }, grid));
  App.lastPrompt = ['welcome'];
  if (!App.greeted) {
    App.greeted = true;
    await ctx.sleep(300);
    await ctx.say('welcome');
  }
};

Screens.lessons = async (ctx) => {
  const learned = Store.data.learned;
  const next = ORDER.find((n) => !learned[n]);
  const rows = [[0, 1, 2, 3, 4, 5], [6, 7, 8, 9, 10]];
  const path = h('div', { class: 'path' }, rows.map((row, ri) => h('div', { class: 'path-row' }, row.map((n, i) => {
    const b = h('button', {
      class: `stone${learned[n] ? ' learned' : ''}${n === next ? ' next' : ''}`,
      style: { animationDelay: (ri * 6 + i) * 0.04 + 's' },
      'aria-label': `Цифра ${n}`,
    }, glyph(n, { face: !!learned[n] }));
    b.addEventListener('click', () => { Sfx.pop(); App.go('lesson', n); });
    return b;
  }))));
  App.stage.append(h('div', { class: 'screen' }, path));
  await ctx.sleep(300);
  await ctx.prompt('pick_digit');
};

Screens.lesson = async (ctx, n) => {
  const steps = [
    stepMeet,
    stepWatch,
    async (c, a, d) => { await stepTrace(c, a, d, 'full', 'trace_go'); await c.say('praise_trace'); },
    async (c, a, d) => { await stepTrace(c, a, d, 'light', 'trace_again'); await c.say(`traced${d}`); },
    stepSay,
    stepFingers,
    stepCount,
  ];
  const area = h('div', { class: 'lesson-area' });
  App.stage.append(area);
  for (let i = 0; i < steps.length; i++) {
    setSteps(steps.length, i);
    area.textContent = '';
    await steps[i](ctx, area, n);
  }
  setSteps(steps.length, steps.length);
  Store.data.learned[n] = true;
  Store.save();

  // Финал: цифра «оживает» — информационная награда вместо призов
  area.textContent = '';
  const g = glyph(n, { face: true });
  const nextN = ORDER[ORDER.indexOf(n) + 1];
  const buttons = h('div', { class: 'btn-row' },
    h('button', { class: 'btn violet', onclick: () => App.go('lessons') }, 'Все цифры'),
    nextN != null ? h('button', { class: 'btn', onclick: () => App.go('lesson', nextN) }, `Дальше: ${nextN} →`) : null);
  area.append(h('div', { class: 'finale' }, g, buttons));
  Sfx.success();
  celebrate(g);
  await ctx.prompt(`star${n}`);
};

Screens.trace = async (ctx) => {
  const pool = rangeDigits();
  const ROUNDS = 3;
  const area = h('div', { class: 'lesson-area' });
  App.stage.append(area);
  const seen = [];
  let prev;
  for (let r = 0; r < ROUNDS; r++) {
    setSteps(ROUNDS, r);
    const n = pickDigit(pool, prev);
    prev = n;
    seen.push(n);
    area.textContent = '';
    // Выученные цифры — уже без дорожки и стрелок (подсказки постепенно убираем)
    await stepTrace(ctx, area, n, Store.data.learned[n] ? 'light' : 'full', 'trace_intro');
    await ctx.say('praise_trace');
    area.textContent = '';
    await stepSay(ctx, area, n);
    await ctx.sleep(300);
  }
  App.go('done', 'trace', seen);
};

Screens.find = async (ctx) => {
  const pool = rangeDigits();
  const ROUNDS = 6;
  const area = h('div', { class: 'screen' });
  App.stage.append(area);
  setSteps(ROUNDS, 0);
  await ctx.prompt('find_intro');
  const seen = [];
  let prev;
  for (let r = 0; r < ROUNDS; r++) {
    setSteps(ROUNDS, r);
    const target = pickDigit(pool, prev);
    prev = target;
    seen.push(target);
    area.textContent = '';
    const row = choiceRow(makeOptions(target, pool, 3));
    area.append(row);
    App.setPrompt(`find${target}`);
    await askChoice(ctx, row, target, (picked) => App.hint(`this${picked}`, 250, `find${target}`));
    await ctx.say(pick(['praise1', 'praise3', 'praise4', 'praise_listen']), 200, `this${target}`);
    await ctx.sleep(250);
  }
  App.go('done', 'find', seen);
};

Screens.count = async (ctx) => {
  const pool = rangeDigits().filter((n) => n > 0);
  const ROUNDS = 5;
  const area = h('div', { class: 'screen' });
  App.stage.append(area);
  setSteps(ROUNDS, 0);
  await ctx.prompt('count_intro');
  const seen = [];
  let prev;
  let prevType;
  for (let r = 0; r < ROUNDS; r++) {
    setSteps(ROUNDS, r);
    const n = pickDigit(pool, prev);
    prev = n;
    seen.push(n);
    const type = pick(OBJECTS.filter((o) => o !== prevType));
    prevType = type;
    area.textContent = '';
    const counter = makeCounter(n, type, { small: true });
    area.append(counter.box);
    App.setPrompt(`c_${type.key}`, ...(r === 0 ? [300, 'count_tap'] : []));
    await ctx.wait(counter.done);
    await ctx.say(`n${n}`, 300, `total${n}`);
    const row = choiceRow(makeOptions(n, pool, 3), true);
    area.append(row);
    App.setPrompt('count_which');
    const mistakes = await askChoice(ctx, row, n, async (picked) => {
      row.classList.add('locked');
      await ctx.say(`this${picked}`, 200, 'together');
      await counter.autoCount(ctx);
      await ctx.say('count_which');
      row.classList.remove('locked');
    });
    await ctx.say(mistakes ? 'praise_try' : pick(['praise_count', 'praise2', 'praise1']), 200, `this${n}`);
    await ctx.sleep(300);
  }
  App.go('done', 'count', seen);
};

Screens.fingers = async (ctx) => {
  const pool = rangeDigits().filter((n) => n > 0);
  const two = pool.some((n) => n > 5);
  const ROUNDS = 6;
  const area = h('div', { class: 'screen' });
  App.stage.append(area);
  setSteps(ROUNDS, 0);
  await ctx.prompt('fingers_intro');
  const seen = [];
  let prev;
  for (let r = 0; r < ROUNDS; r++) {
    setSteps(ROUNDS, r);
    const n = pickDigit(pool, prev);
    prev = n;
    seen.push(n);
    area.textContent = '';
    if (r % 2 === 0) await fingersShow(ctx, area, n, { two });
    else await fingersHow(ctx, area, n, pool, two);
  }
  App.go('done', 'fingers', seen);
};

// Линейная настольная игра 1–10 (по мотивам исследований Ramani & Siegler)
Screens.board = async (ctx) => {
  const MAX = 10;
  let pos = 0;
  const squares = [];
  let onSquare = null;
  const startSq = h('div', { class: 'sq start' }, '🏁');
  squares[0] = startSq;
  const row1 = h('div', { class: 'board-row' }, startSq);
  const row2 = h('div', { class: 'board-row' }, h('div', { class: 'sq ghost' }));
  for (let i = 1; i <= MAX; i++) {
    const sq = h('button', { class: 'sq', 'aria-label': String(i) }, glyph(i));
    sq.addEventListener('click', () => onSquare && onSquare(i));
    squares[i] = sq;
    (i <= 5 ? row1 : row2).append(sq);
  }
  const token = h('div', { class: 'token', html: owlSvg() });
  const board = h('div', { class: 'board' }, row1, row2, token);
  const die = h('button', { class: 'die', 'aria-label': 'Кубик' });
  setDie(die, 1);
  App.stage.append(h('div', { class: 'screen' }, h('div', { class: 'board-wrap' }, board, die)));

  const placeToken = () => {
    const br = board.getBoundingClientRect();
    const r = squares[pos].getBoundingClientRect();
    const x = r.left - br.left + r.width / 2 - token.offsetWidth / 2;
    const y = r.top - br.top + r.height / 2 - token.offsetHeight * 0.8;
    token.style.transform = `translate(${x}px, ${y}px)`;
  };
  requestAnimationFrame(placeToken);
  window.addEventListener('resize', placeToken);
  ctx.onCleanup(() => window.removeEventListener('resize', placeToken));

  await ctx.prompt('board_intro');
  let stepHint = false;
  while (pos < MAX) {
    die.disabled = false;
    die.classList.add('ready');
    App.lastPrompt = ['board_roll'];
    await ctx.wait(new Promise((r) => { die.onclick = r; }));
    die.onclick = null;
    die.disabled = true;
    die.classList.remove('ready');
    Sfx.roll();
    bump(die, 'rolling', 600);
    for (let i = 0; i < 5; i++) { setDie(die, 1 + (i % 2)); await ctx.sleep(110); }
    const roll = Math.random() < 0.5 ? 1 : 2;
    setDie(die, roll);
    await ctx.say(`n${roll}`);
    let steps = Math.min(roll, MAX - pos);
    if (!stepHint) { stepHint = true; App.setPrompt('board_step'); } else App.lastPrompt = ['board_step'];
    while (steps > 0) {
      const target = squares[pos + 1];
      target.classList.add('target');
      await ctx.wait(new Promise((r) => {
        onSquare = (i) => {
          if (i === pos + 1) { onSquare = null; r(); } else { bump(target, 'wiggle', 500); Sfx.soft(); }
        };
      }));
      target.classList.remove('target');
      pos++;
      squares[pos].classList.add('passed');
      placeToken();
      Sfx.step();
      await ctx.say(`n${pos}`);
      steps--;
    }
  }
  Sfx.success();
  celebrate(squares[MAX]);
  await ctx.say('board_win');
  App.go('done', 'board', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
};

Screens.done = async (ctx, game, digits = []) => {
  const uniq = [...new Set(digits)].sort((a, b) => a - b);
  const row = h('div', { class: `done-digits${uniq.length > 5 ? ' many' : ''}` }, uniq.map((n, i) => {
    const g = glyph(n, { face: true });
    g.style.animationDelay = 0.2 + i * 0.07 + 's';
    return g;
  }));
  const again = h('button', { class: 'btn', onclick: () => App.go(game) }, '↻ Ещё раз');
  const home = h('button', { class: 'btn violet', onclick: () => App.go('menu') }, 'Домой');
  App.stage.append(h('div', { class: 'screen' }, row, h('div', { class: 'btn-row' }, again, home)));
  Sfx.success();
  celebrate(row);
  await ctx.prompt('game_done');
};

Screens.rest = async (ctx) => {
  document.body.classList.add('sleepy');
  const owl = h('div', { class: 'done-owl sleepy', html: owlSvg() });
  const btn = h('button', { class: 'btn white' }, 'Взрослым: удерживайте, чтобы продолжить', h('span', { class: 'hold-ring' }));
  btn.style.position = 'relative';
  btn.style.fontSize = 'clamp(14px, 2.4vmin, 22px)';
  holdButton(btn, 2000, () => { App.sessionStart = Date.now(); App.go('menu'); });
  App.stage.append(h('div', { class: 'screen rest-screen' }, owl, h('h1', { class: 'title' }, 'Пора отдохнуть'), btn));
  await ctx.prompt('rest');
};

// ---------- Настройки для родителей ----------
function openSettings() {
  Voice.stop();
  const st = Store.settings;
  const root = document.getElementById('modal-root');
  const close = () => { root.textContent = ''; applyBodyFlags(); };

  const seg = (options, key, onChange) => {
    const box = h('div', { class: 'seg' });
    options.forEach(([val, label]) => {
      const b = h('button', { class: String(st[key]) === String(val) ? 'on' : '' }, label);
      b.addEventListener('click', () => {
        st[key] = val;
        Store.save();
        [...box.children].forEach((c) => c.classList.remove('on'));
        b.classList.add('on');
        onChange && onChange(val);
      });
      box.append(b);
    });
    return box;
  };
  const toggle = (key, label, note) => {
    const sw = h('button', { class: `switch${st[key] ? ' on' : ''}`, 'aria-label': label });
    sw.addEventListener('click', () => {
      st[key] = !st[key];
      Store.save();
      sw.classList.toggle('on', st[key]);
      applyBodyFlags();
      if (key === 'mic' && st[key]) requestMic();
    });
    return h('div', null, h('div', { class: 'switch-row' }, h('span', null, label), sw), note ? h('p', { class: 'note' }, note) : null);
  };

  const learnedList = ORDER.filter((n) => Store.data.learned[n]);
  let resetArmed = false;
  const resetBtn = h('button', { class: 'btn white' }, 'Сбросить прогресс');
  resetBtn.addEventListener('click', () => {
    if (!resetArmed) { resetArmed = true; resetBtn.textContent = 'Точно сбросить? Нажмите ещё раз'; return; }
    Store.reset();
    close();
    App.go('menu');
  });

  const micNote = Listener.supported
    ? 'Ребёнок называет цифру вслух, браузер распознаёт ответ. В Chrome запись голоса обрабатывается на серверах Google, в Safari — сервисами Apple. Без микрофона совёнок делает паузу, чтобы ребёнок назвал цифру сам, а затем подсказывает ответ.'
    : 'В этом браузере распознавание речи недоступно (работает в Chrome и Safari). Без него совёнок делает паузу, чтобы ребёнок назвал цифру сам, а затем подсказывает ответ.';

  const modal = h('div', { class: 'modal', role: 'dialog' },
    h('h2', null, 'Для родителей'),
    h('h3', null, 'Цифры в играх'),
    seg([['1-5', '1–5'], ['1-10', '1–10'], ['0-10', '0–10']], 'range'),
    h('p', { class: 'note' }, 'Начните с 1–5. По федеральной программе дошкольного образования (ФОП ДО) в 4–5 лет дети считают в пределах пяти. Добавляйте 6–10 и ноль, когда первые цифры узнаются уверенно. Уроки на «дорожке цифр» доступны всегда.'),
    h('h3', null, 'Звук и экран'),
    Listener.supported ? toggle('mic', 'Микрофон: распознавать ответ ребёнка', micNote) : h('p', { class: 'note' }, micNote),
    toggle('sfx', 'Звуковые эффекты'),
    toggle('fx', 'Конфетти и искорки', 'Выключите, если ребёнок отвлекается или перевозбуждается.'),
    toggle('subs', 'Подписи к словам совёнка', 'Помогают взрослому играть вместе с ребёнком.'),
    h('h3', null, 'Напоминание об отдыхе'),
    seg([[0, 'выкл'], [10, '10 мин'], [15, '15 мин'], [20, '20 мин']], 'rest', () => { App.sessionStart = Date.now(); }),
    h('p', { class: 'note' }, 'По рекомендациям ВОЗ (2019) детям 3–4 лет — не больше часа экранного времени в день, лучше меньше. Напоминание появится при возврате в меню.'),
    h('h3', null, 'Прогресс'),
    learnedList.length
      ? h('div', null, h('p', { class: 'note' }, 'Пройдены уроки:'), h('div', { class: 'learned-list' }, learnedList.map((n) => glyph(n, { face: true }))))
      : h('p', { class: 'note' }, 'Пока ни один урок не пройден.'),
    h('details', null,
      h('summary', null, 'Как помочь ребёнку (по исследованиям)'),
      h('ul', null,
        h('li', null, 'Играйте вместе: проговаривайте, спрашивайте «сколько?» и «какая цифра?». Совместная игра — один из четырёх признаков действительно обучающего приложения (Hirsh-Pasek и соавт., 2015).'),
        h('li', null, 'Лучше коротко и часто: 10–15 минут за раз. У 3-летних повторение с паузами запоминалось лучше, чем подряд (Vlach и соавт., 2008).'),
        h('li', null, 'При счёте трогайте каждый предмет и в конце повторяйте последнее число: «…четыре. Всего — четыре!» Так ребёнок понимает, что последнее число и есть количество (Paliwal и Baroody, 2018; Mix и соавт., 2012).'),
        h('li', null, 'Пальцы показывайте всегда одинаково: с большого пальца, шесть = целая ладошка и ещё один. Пальцы связывают слово, цифру и количество (Jay и Betenson, 2017; Orrantia и соавт., 2022).'),
        h('li', null, 'Хвалите действия, а не ребёнка: «ты посчитал каждую рыбку», а не «ты умный». Такая похвала поддерживает упорство (Cimpian и соавт., 2007; Gunderson и соавт., 2013).'),
        h('li', null, 'Ошибка — не повод говорить «неправильно». Предложите стратегию: «Давай посчитаем вместе».'),
        h('li', null, 'Не обещайте призы за занятия: заранее обещанная награда снижает интерес (Lepper и соавт., 1973).'),
        h('li', null, 'Обведение — ступенька, а не цель. Потом пишите цифры пальцем на манке, песке, на спине, затем карандашом. В исследовании с буквами у 5-летних «читающие» зоны мозга активировались после самостоятельного письма, но не после обведения (James и Engelhardt, 2012).'),
        h('li', null, 'Ищите цифры вокруг: номера домов, кнопки лифта, ступеньки, часы. Настольные игры-«дорожки» с числами 1–10 улучшают знание цифр (Ramani и Siegler, 2008).'),
      ),
      h('p', { class: 'note' }, 'Подробный разбор с источниками — в файле RESEARCH.md в папке игры.')),
    h('div', { class: 'close-row' }, resetBtn, h('button', { class: 'btn', onclick: close }, 'Готово')),
  );
  const back = h('div', { class: 'modal-back' }, modal);
  back.addEventListener('click', (e) => { if (e.target === back) close(); });
  root.textContent = '';
  root.append(back);
}

function requestMic() {
  // Запрашиваем разрешение сразу, пока взрослый рядом
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    navigator.mediaDevices.getUserMedia({ audio: true })
      .then((stream) => stream.getTracks().forEach((t) => t.stop()))
      .catch(() => {})
      .finally(() => setAudioSession('playback')); // вернуть нормальную громкость после запроса
  }
}

document.addEventListener('DOMContentLoaded', () => App.init());
