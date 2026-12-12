'use strict';
/*
  Обведение цифры пальцем.
  mode: 'full'  — дорожка + стрелки направления + номера штрихов (первое знакомство)
        'light' — только пунктир и звёздочка (подсказки убираются — «угасание опоры»)
        'demo'  — звёздочка сама рисует цифру (показ, как писать)
  Ребёнок ведёт пальцем от звёздочки; краска заполняет дорожку только вперёд по ходу штриха.
  Если палец оторвался — продолжаем с того же места. Ошибок и «штрафов» нет.
*/
class TraceBoard {
  constructor(n, { mode = 'full', onStroke, onDone, onMiss, onProgress } = {}) {
    this.n = n;
    this.def = DIGITS[n];
    this.mode = mode;
    this.onStroke = onStroke;
    this.onDone = onDone;
    this.onMiss = onMiss;
    this.onProgress = onProgress;
    this.color = DIGIT_COLORS[n];
    this.STEP = 3; // шаг выборки точек по пути, ед. поля
    this.TOL = 38; // допуск попадания пальцем
    this.AHEAD = 16; // сколько точек вперёд можно «перепрыгнуть»
    this.OFF = 72; // дальше этого от дорожки — «сошли с дорожки», продолжать только от звёздочки
    this.onTrack = false;
    this.strokeIdx = 0;
    this.cur = 0;
    this.done = false;
    this.activePointer = null;
    this.lastNote = 0;
    this.build();
    TraceBoard.active = this; // для отладки и автотестов
  }

  build() {
    const { w, strokes } = this.def;
    const pad = 30;
    this.svg = s('svg', {
      viewBox: `${-pad} ${-pad + 6} ${w + pad * 2} ${300 + pad * 2}`,
      class: `trace-board mode-${this.mode}`,
    });
    const root = s('g', { 'stroke-linecap': 'round', 'stroke-linejoin': 'round', fill: 'none' });
    this.svg.append(root);
    // Временно в документ — чтобы надёжно измерить длину путей во всех браузерах
    Object.assign(this.svg.style, { position: 'absolute', visibility: 'hidden', left: '-9999px' });
    document.body.append(this.svg);

    // Дорожка
    const track = s('g', { class: 'track' });
    for (const d of strokes) {
      if (this.mode === 'light') {
        track.append(s('path', { d, stroke: '#ffffff', 'stroke-width': 26, opacity: 0.7 }));
        track.append(s('path', { d, stroke: '#B9B2E6', 'stroke-width': 11, 'stroke-dasharray': '0.1 18' }));
      } else {
        track.append(s('path', { d, stroke: '#D9D3F5', 'stroke-width': 54, transform: 'translate(0 5)' }));
        track.append(s('path', { d, stroke: '#EFEBFF', 'stroke-width': 50 }));
        track.append(s('path', { d, stroke: '#ffffff', 'stroke-width': 5, 'stroke-dasharray': '2 14' }));
      }
    }
    root.append(track);

    // Краска (заполняется по ходу обведения)
    this.paints = strokes.map((d) => {
      const p = s('path', { d, stroke: this.color, 'stroke-width': this.mode === 'light' ? 34 : 40, class: 'paint' });
      root.append(p);
      return p;
    });
    this.shine = strokes.map((d) => {
      const p = s('path', { d, stroke: 'rgba(255,255,255,.5)', 'stroke-width': 8, transform: 'translate(-5 -6)' });
      root.append(p);
      return p;
    });

    // Выборка точек по каждому штриху
    this.samples = this.paints.map((p) => {
      const L = p.getTotalLength();
      const pts = [];
      for (let l = 0; l < L; l += this.STEP) {
        const q = p.getPointAtLength(l);
        pts.push([q.x, q.y]);
      }
      const q = p.getPointAtLength(L);
      pts.push([q.x, q.y]);
      return { L, pts };
    });
    this.paints.forEach((p, i) => this.setPaint(i, 0));
    this.svg.remove();
    Object.assign(this.svg.style, { position: '', visibility: '', left: '' });

    // Стрелки направления (только для текущего штриха, режим full)
    this.arrows = s('g', { class: 'arrows' });
    root.append(this.arrows);

    // Номера штрихов
    this.badges = s('g', { class: 'stroke-badges' });
    if (this.mode === 'full' && strokes.length > 1) {
      this.samples.forEach((smp, i) => {
        const [x, y] = smp.pts[0];
        const [x2, y2] = smp.pts[Math.min(8, smp.pts.length - 1)];
        const ang = Math.atan2(y2 - y, x2 - x);
        const bx = x - Math.cos(ang) * 34 + Math.sin(ang) * 8;
        const by = y - Math.sin(ang) * 34 - Math.cos(ang) * 8;
        this.badges.append(s('g', { class: 'stroke-badge', transform: `translate(${bx.toFixed(1)} ${by.toFixed(1)})` },
          s('circle', { r: 15, fill: '#fff', stroke: '#8B6CFF', 'stroke-width': 3 }),
          s('text', { 'text-anchor': 'middle', dy: '6', 'font-size': 18, 'font-weight': 900, fill: '#6343E0', text: String(i + 1) })));
      });
    }
    root.append(this.badges);

    // Звёздочка-«голова»
    this.headInner = s('g', { class: 'head-inner' },
      s('circle', { r: 30, class: 'head-halo' }),
      s('path', { d: starPath(22), fill: '#FFD23F', stroke: '#F29E0C', 'stroke-width': 3.5, 'stroke-linejoin': 'round' }),
      s('circle', { cx: -6, cy: -3, r: 2.4, fill: '#5A3B00' }),
      s('circle', { cx: 6, cy: -3, r: 2.4, fill: '#5A3B00' }),
      s('path', { d: 'M-5 4 Q0 8 5 4', stroke: '#5A3B00', 'stroke-width': 2, fill: 'none', 'stroke-linecap': 'round' }));
    this.head = s('g', { class: 'head' }, this.headInner);
    this.sparkles = s('g', { class: 'sparkles' });
    root.append(this.sparkles, this.head);

    this.updateHead();
    this.drawArrows();

    if (this.mode !== 'demo') {
      this.svg.addEventListener('pointerdown', (e) => this.down(e));
      this.svg.addEventListener('pointermove', (e) => this.move(e));
      this.svg.addEventListener('pointerup', (e) => this.up(e));
      this.svg.addEventListener('pointercancel', (e) => this.up(e));
      this.svg.addEventListener('lostpointercapture', (e) => this.up(e));
    }
  }

  setPaint(i, len) {
    const { L } = this.samples[i];
    for (const el of [this.paints[i], this.shine[i]]) {
      el.style.strokeDasharray = `${L} ${L + 10}`;
      el.style.strokeDashoffset = String(Math.max(0, L - len));
      el.style.visibility = len <= 0.5 ? 'hidden' : 'visible';
    }
  }

  headPoint() {
    const smp = this.samples[this.strokeIdx];
    return smp.pts[Math.min(this.cur, smp.pts.length - 1)];
  }

  updateHead() {
    if (this.done) { this.head.style.display = 'none'; return; }
    const [x, y] = this.headPoint();
    this.head.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
  }

  drawArrows() {
    this.arrows.textContent = '';
    if (this.mode !== 'full' || this.done) return;
    const { pts } = this.samples[this.strokeIdx];
    const every = Math.round(62 / this.STEP);
    for (let i = this.cur + Math.round(every * 0.8); i < pts.length - 6; i += every) {
      const [x, y] = pts[i];
      const [x2, y2] = pts[Math.min(i + 2, pts.length - 1)];
      const ang = (Math.atan2(y2 - y, x2 - x) * 180) / Math.PI;
      this.arrows.append(s('path', {
        d: 'M-7 -10 L5 0 L-7 10', stroke: '#8B6CFF', 'stroke-width': 6,
        transform: `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${ang.toFixed(1)})`,
      }));
    }
  }

  toLocal(e) {
    const pt = this.svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const m = this.svg.getScreenCTM();
    if (!m) return [0, 0];
    const q = pt.matrixTransform(m.inverse());
    return [q.x, q.y];
  }

  down(e) {
    if (this.done || this.activePointer != null) return;
    e.preventDefault();
    const p = this.toLocal(e);
    const [hx, hy] = this.headPoint();
    if (Math.hypot(p[0] - hx, p[1] - hy) > this.TOL * 1.35) {
      // Коснулись не там — мягко показываем звёздочку
      bump(this.headInner, 'pulse-big', 700);
      this.onMiss && this.onMiss();
      return;
    }
    this.activePointer = e.pointerId;
    this.onTrack = true;
    this.svg.classList.remove('off-track');
    try { this.svg.setPointerCapture(e.pointerId); } catch (err) { /* */ }
    this.svg.classList.add('drawing');
    this.last = p;
    this.advance(p);
  }

  move(e) {
    if (e.pointerId !== this.activePointer || this.done) return;
    e.preventDefault();
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of evs.length ? evs : [e]) {
      const p = this.toLocal(ev);
      // Интерполяция при быстром движении
      const dist = Math.hypot(p[0] - this.last[0], p[1] - this.last[1]);
      const n = Math.ceil(dist / 6);
      let prev = this.last;
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        const q = [this.last[0] + (p[0] - this.last[0]) * t, this.last[1] + (p[1] - this.last[1]) * t];
        this.advance(q, prev);
        prev = q;
        if (this.done || this.activePointer == null) return;
      }
      this.last = p;
    }
  }

  up(e) {
    if (e.pointerId !== this.activePointer) return;
    this.activePointer = null;
    this.svg.classList.remove('drawing');
  }

  // p — точка пальца, prev — предыдущая точка (для направления движения)
  advance(p, prev) {
    const smp = this.samples[this.strokeIdx];
    const { pts } = smp;
    // Сошли с дорожки — продолжаем только с нового касания звёздочки (каракули не засчитываются)
    if (!this.onTrack) return;
    const vx = prev ? p[0] - prev[0] : 0;
    const vy = prev ? p[1] - prev[1] : 0;
    const vl = Math.hypot(vx, vy);
    // Краска не может обогнать палец: максимум ~2× пройденного пальцем пути
    const maxJump = vl > 0.5 ? Math.ceil(vl / this.STEP) * 2 + 5 : 5;
    const [cx, cy] = pts[this.cur];
    const end = Math.min(pts.length - 1, this.cur + this.AHEAD);
    let nearest = Infinity;
    let best = -1;
    let bestD = Infinity;
    for (let i = this.cur; i <= end; i++) {
      const d = Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]);
      if (d < nearest) nearest = d;
      if (i === this.cur || d >= this.TOL || i - this.cur > maxJump) continue;
      if (vl > 0.5) {
        // Палец должен двигаться вдоль дорожки, а не поперёк или назад
        const tx = pts[i][0] - cx;
        const ty = pts[i][1] - cy;
        const tl = Math.hypot(tx, ty);
        if (tl > 1 && tx * vx + ty * vy < 0.34 * tl * vl) continue;
      }
      if (d < bestD) { bestD = d; best = i; }
    }
    if (nearest > this.OFF) {
      this.onTrack = false;
      this.svg.classList.add('off-track');
      bump(this.headInner, 'pulse-big', 700);
      this.onMiss && this.onMiss();
      return;
    }
    if (best > this.cur) {
      this.cur = best;
      const len = Math.min(smp.L, this.cur * this.STEP);
      this.setPaint(this.strokeIdx, len);
      this.updateHead();
      this.sparkle(pts[this.cur]);
      const step = Math.floor(len / 45);
      if (step > this.lastNote) { this.lastNote = step; Sfx.note(step % 10); }
      this.onProgress && this.onProgress(this.progress());
      if (this.cur >= pts.length - 3) this.finishStroke();
      else if (this.mode === 'full' && this.cur % 6 === 0) this.drawArrows();
    }
  }

  progress() {
    const total = this.samples.reduce((a, b) => a + b.L, 0);
    let doneLen = 0;
    for (let i = 0; i < this.strokeIdx; i++) doneLen += this.samples[i].L;
    doneLen += Math.min(this.samples[this.strokeIdx].L, this.cur * this.STEP);
    return doneLen / total;
  }

  finishStroke() {
    this.setPaint(this.strokeIdx, this.samples[this.strokeIdx].L + 20);
    this.activePointer = null;
    this.svg.classList.remove('drawing');
    this.lastNote = 0;
    const badge = this.badges.children[this.strokeIdx];
    if (badge) badge.classList.add('done');
    if (this.strokeIdx < this.samples.length - 1) {
      this.strokeIdx++;
      this.cur = 0;
      Sfx.ding();
      this.updateHead();
      bump(this.headInner, 'pulse-big', 700);
      this.drawArrows();
      this.onStroke && this.onStroke(this.strokeIdx);
    } else {
      this.done = true;
      this.updateHead();
      this.drawArrows();
      this.svg.classList.add('complete');
      this.onDone && this.onDone();
    }
  }

  sparkle([x, y]) {
    if (!Store.settings.fx || Math.random() > 0.35) return;
    const c = s('path', {
      d: starPath(5 + Math.random() * 5),
      fill: pick(['#FFD23F', '#ffffff', '#FF9F1C', '#FF8FB8']),
      transform: `translate(${(x + (Math.random() - 0.5) * 30).toFixed(1)} ${(y + (Math.random() - 0.5) * 30).toFixed(1)})`,
      class: 'spark',
    });
    this.sparkles.append(c);
    setTimeout(() => c.remove(), 700);
  }

  // Показ: звёздочка сама рисует цифру. Возвращает Promise.
  demo(speed = 150) {
    return new Promise((resolve) => {
      let i = 0;
      const runStroke = () => {
        if (!this.svg.isConnected) return resolve();
        if (i >= this.samples.length) {
          this.done = true;
          this.updateHead();
          return resolve();
        }
        this.strokeIdx = i;
        const { L, pts } = this.samples[i];
        const dur = Math.max(900, (L / speed) * 1000);
        const t0 = performance.now();
        const tick = (now) => {
          if (!this.svg.isConnected) return resolve();
          const t = Math.min(1, (now - t0) / dur);
          const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
          const len = e * L;
          this.cur = Math.min(pts.length - 1, Math.round(len / this.STEP));
          this.setPaint(i, len);
          this.updateHead();
          if (t < 1) requestAnimationFrame(tick);
          else {
            this.setPaint(i, L + 20);
            i++;
            setTimeout(runStroke, 450);
          }
        };
        requestAnimationFrame(tick);
      };
      setTimeout(runStroke, 300);
    });
  }
}
