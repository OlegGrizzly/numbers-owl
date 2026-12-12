'use strict';
/*
  Ладошки с пальчиками.
  Счёт начинается с большого пальца (так начинают большинство детей в России —
  см. RESEARCH.md), 6–10 — «целая ладошка + n» (канонический паттерн «5 + n»).
  Пальцы: 0 — большой, 1 — указательный, 2 — средний, 3 — безымянный, 4 — мизинец.
*/
const FINGER_GEOM = [
  // base x, base y, наклон (°), длина, ширина
  { x: 152, y: 186, a: 40, L: 60, W: 31 }, // большой
  { x: 139, y: 140, a: 9, L: 86, W: 28 }, // указательный
  { x: 112, y: 132, a: 1, L: 98, W: 29 }, // средний
  { x: 84, y: 136, a: -6, L: 88, W: 28 }, // безымянный
  { x: 58, y: 152, a: -15, L: 66, W: 25 }, // мизинец
];
const SKIN = '#FFD2B0';
const SKIN_DOWN = '#F5BF98';
const SKIN_LINE = '#DE9670';

function tween(ms, fn, done) {
  const t0 = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - t0) / ms);
    fn(1 - Math.pow(1 - t, 3));
    if (t < 1) requestAnimationFrame(step);
    else if (done) done();
  };
  requestAnimationFrame(step);
}

class Hands {
  constructor({ hands = 2, interactive = false, onTap } = {}) {
    this.handsCount = hands;
    this.onTap = onTap;
    this.interactive = interactive;
    this.fingers = [];
    const W = hands === 2 ? 470 : 205;
    this.el = s('svg', { viewBox: `-4 -6 ${W} 286`, class: `hands${interactive ? ' interactive' : ''}` });
    for (let hIdx = 0; hIdx < hands; hIdx++) {
      const mirror = hIdx === 1;
      const g = s('g', { transform: mirror ? 'translate(462 0) scale(-1 1)' : '' });
      this.buildHand(g, hIdx, mirror);
      this.el.append(g);
    }
    this.order = []; // порядок поднятия (для номеров)
  }

  buildHand(g, hIdx, mirror) {
    const sleeve = hIdx === 0 ? '#4D7CFE' : '#FF5FA8';
    // Контур ладони (под пальцами)
    g.append(s('rect', { x: 40, y: 118, width: 120, height: 114, rx: 46, fill: SKIN, stroke: SKIN_LINE, 'stroke-width': 8 }));
    const fingerLayer = s('g');
    g.append(fingerLayer);
    // Заливка ладони поверх оснований пальцев
    g.append(s('rect', { x: 40, y: 118, width: 120, height: 114, rx: 46, fill: SKIN }));
    g.append(s('path', { d: 'M78 176 q22 14 44 0', stroke: '#F0B48E', 'stroke-width': 4, fill: 'none', 'stroke-linecap': 'round' }));
    // Рукав
    g.append(s('rect', { x: 56, y: 212, width: 88, height: 64, rx: 18, fill: sleeve }));
    g.append(s('rect', { x: 56, y: 212, width: 88, height: 14, rx: 7, fill: 'rgba(255,255,255,.35)' }));

    FINGER_GEOM.forEach((f, idx) => {
      const outer = s('g', { class: 'finger', transform: `translate(${f.x} ${f.y}) rotate(${f.a})` });
      const inner = s('g');
      inner.append(s('rect', { class: 'skin', x: -f.W / 2, y: -f.L, width: f.W, height: f.L + 30, rx: f.W / 2, fill: SKIN, stroke: SKIN_LINE, 'stroke-width': 4 }));
      inner.append(s('rect', { class: 'nail', x: -f.W * 0.28, y: -f.L + 6, width: f.W * 0.56, height: 15, rx: 7, fill: '#FFEDE2' }));
      outer.append(inner);
      // Невидимая крупная зона нажатия — малышу легче попасть
      const hit = s('rect', { class: 'hit', x: -f.W / 2 - 10, y: -f.L - 16, width: f.W + 20, height: f.L + 34, rx: 16, fill: 'transparent' });
      outer.append(hit);
      const badge = s('g', { class: 'fbadge', transform: `translate(0 ${-f.L - 26}) rotate(${-f.a})${mirror ? ' scale(-1 1)' : ''}` },
        s('circle', { r: 17, fill: '#fff', stroke: '#8B6CFF', 'stroke-width': 3.5 }),
        s('text', { 'text-anchor': 'middle', dy: '7', 'font-size': 21, 'font-weight': 900, fill: '#4B2FC9' }));
      outer.append(badge);
      fingerLayer.append(outer);
      const finger = { hand: hIdx, idx, outer, inner, badge, up: true, scale: 1, geom: f };
      this.fingers.push(finger);
      if (this.interactive) {
        outer.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          this.onTap && this.onTap(finger);
        });
      }
    });
    // Пальцы рисуются от мизинца к большому, чтобы большой был сверху
    [...fingerLayer.children].reverse().forEach((c) => fingerLayer.append(c));
  }

  canonical() {
    // Рука 1: большой → мизинец, затем рука 2 так же
    return this.fingers.slice().sort((a, b) => a.hand - b.hand || a.idx - b.idx);
  }

  setUp(f, up, animate = true) {
    f.up = up;
    f.outer.classList.toggle('down', !up);
    const from = f.scale;
    const to = up ? 1 : 0.3;
    const apply = (v) => { f.scale = v; f.inner.setAttribute('transform', `scale(1 ${v.toFixed(3)})`); };
    if (!animate) return apply(to);
    tween(220, (e) => apply(from + (to - from) * e));
  }

  // Показать n пальцев каноническим способом
  setCount(n, animate = true) {
    this.canonical().forEach((f, i) => this.setUp(f, i < n, animate));
    this.order = this.canonical().slice(0, n);
    this.clearBadges();
  }

  count() { return this.fingers.filter((f) => f.up).length; }

  // Режим «покажи N»: переключаем палец, нумеруем в порядке поднятия
  toggle(f) {
    if (f.up) {
      this.setUp(f, false);
      this.order = this.order.filter((x) => x !== f);
    } else {
      this.setUp(f, true);
      this.order.push(f);
    }
    this.renumber();
    return this.count();
  }

  renumber() {
    this.fingers.forEach((f) => f.badge.classList.remove('show'));
    this.order.forEach((f, i) => this.showBadge(f, i + 1));
  }

  showBadge(f, num) {
    f.badge.querySelector('text').textContent = String(num);
    f.badge.classList.add('show');
    f.outer.classList.add('counted');
  }

  clearBadges() {
    this.fingers.forEach((f) => { f.badge.classList.remove('show'); f.outer.classList.remove('counted'); });
  }

  flash(f) { bump(f.outer, 'finger-flash', 500); }
}
