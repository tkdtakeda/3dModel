/** 写真・図面をなぞって部品を作る画面。画像 → ものさし → なぞる → 部品にする、の順に進む。 */
import type { Context } from '../app/context';
import { backend } from '../core/backend';
import { ensureShapes } from '../core/geometry';
import { newId, type Part, type Quat } from '../core/types';
import { uniqueName } from '../ops/parts';
import { button, h, icon, mm, s, setEnabled } from '../ui/dom';
import { NumberField, Segment, TextField } from '../ui/fields';
import { PanZoom } from '../ui/panzoom';
import { gridPaper, imageFrom, loadImage } from './image';
import { rectify, type P } from './rectify';

type Tool = 'poly' | 'rect' | 'circle';
type Facing = 'front' | 'top' | 'right';
type Form = 'plate' | 'turned';
const STEPS = ['画像を入れる', 'ものさしを合わせる', '形をなぞる', '部品にする'];
const CLOSE_PX = 12;
const HALF = Math.SQRT1_2;
/** 絵の「上・右・手前」を、見た向きに合わせて起こす回転 */
const FACING: Record<Facing, Quat> = { front: [0, 0, 0, 1], top: [-HALF, 0, 0, HALF], right: [0, HALF, 0, HALF] };

export class TraceView {
  readonly el: HTMLElement;
  private readonly svg = s('svg', { class: 'trace-svg' }) as SVGSVGElement;
  private readonly picture = s('image');
  private readonly overlay = s('g');
  private readonly zoom = new PanZoom(this.svg, false);
  private readonly body = h('div', { class: 'panel-body', 'data-form': '' });
  private readonly drop: HTMLElement;
  private readonly file = h('input', { type: 'file', accept: 'image/*', hidden: true });

  private source: HTMLCanvasElement | null = null;
  private step = 0;
  private scale = 0;
  private marks: P[] = [];
  private ruler: 'line' | 'rect' = 'line';
  private tool: Tool = 'poly';
  private rings: P[][] = [];
  private open: P[] = [];
  private cursor: P | null = null;
  private grab: { ring: number; point: number } | null = null;
  private past: { rings: P[][]; open: P[] }[] = [];
  private problem: string | null = null;
  private stretch: [number, number] = [1, 1];
  private form: Form = 'plate';
  private facing: Facing = 'front';
  private thickness = 50;
  private name = '';

  constructor(private readonly c: Context) {
    this.svg.append(this.picture, this.overlay);
    this.file.addEventListener('change', () => { const f = this.file.files?.[0]; if (f) void this.take(f); this.file.value = ''; });
    this.drop = h('div', { class: 'dropzone' }, icon('fa-image', 'big'), h('b', {}, '写真や図面の画像を、ここへ'),
      h('p', {}, h('kbd', {}, 'Ctrl'), '＋', h('kbd', {}, 'V'), ' で貼り付け　／　ドラッグ＆ドロップ'),
      button('ファイルを選ぶ', 'fa-folder-open', () => this.file.click(), 'btn'),
      button('画像なしで、方眼紙に描く', 'fa-border-all', () => this.useGrid(), 'btn-link'),
      h('small', {}, 'PDF の図面は、Win+Shift+S で切り取ってから貼り付けてください。画像はこの PC の外へ送りません。'));
    const host = h('div', { class: 'sheet-host trace-host' }, this.svg as unknown as Node, this.drop, this.file,
      h('div', { class: 'view-tools' }, button('全体', 'fa-expand', () => this.fit(), 'tool')));
    this.el = h('div', { class: 'view trace-view', hidden: true }, host,
      h('aside', { class: 'side' }, h('header', { class: 'panel-head' }, h('h2', {}, '写真・図面から作る'),
        h('button', { type: 'button', class: 'icon-btn', title: 'やめて 3D に戻る（なぞった内容は残ります）', 'aria-label': 'やめる', onclick: () => c.store.setMode('model') }, icon('fa-xmark'))), this.body));
    host.addEventListener('dragover', (e) => { e.preventDefault(); host.classList.add('over'); });
    host.addEventListener('dragleave', () => host.classList.remove('over'));
    host.addEventListener('drop', (e) => { e.preventDefault(); host.classList.remove('over'); const f = imageFrom(e.dataTransfer); if (f) void this.take(f); });
    this.svg.addEventListener('pointerdown', (e) => { if (e.button === 0) this.press(e); });
    // 点を置いた直後に長さを打てるよう、画像のクリックで入力欄の選択を外さない
    this.svg.addEventListener('mousedown', (e) => e.preventDefault());
    this.svg.addEventListener('pointermove', (e) => this.moved(e));
    addEventListener('pointerup', () => this.release());
    this.zoom.onChange = () => this.draw();
    c.store.on('mode', () => { this.el.hidden = c.store.mode !== 'trace'; if (!this.el.hidden) this.panel(); });
    this.panel();
  }

  // ── 画像 ──
  async take(f: File): Promise<void> {
    try {
      const canvas = await loadImage(f);
      this.start(canvas, 1, 0);
      this.c.store.setMode('trace');
    } catch (e) { this.c.actions.fail(e); }
  }
  private useGrid(): void { this.start(gridPaper(), 2, 1); }
  private start(canvas: HTMLCanvasElement, step: number, scale: number): void {
    this.source = canvas;
    this.picture.setAttribute('href', canvas.toDataURL('image/jpeg', 0.92));
    this.picture.setAttribute('width', String(canvas.width));
    this.picture.setAttribute('height', String(canvas.height));
    this.scale = scale;
    this.marks = []; this.rings = []; this.open = []; this.past = []; this.problem = null; this.stretch = [1, 1]; this.name = '';
    this.fit();
    this.go(step);
  }
  private fit(): void { if (this.source) this.zoom.fit(this.source.width, this.source.height); }
  private go(step: number): void { this.step = step; this.cursor = null; this.panel(); this.draw(); }

  // ── 主要ボタンと取り消し（上部バーとキー操作から呼ばれる） ──
  primary(): { label: string; icon: string; reason: string | null; run: () => void } {
    if (this.step === 0) return { label: '画像を選ぶ', icon: 'fa-image', reason: null, run: () => this.file.click() };
    if (this.step === 1) return { label: 'ものさしを合わせる', icon: 'fa-ruler', reason: this.rulerReason(), run: () => this.applyRuler() };
    if (this.step === 2) return { label: '次へ：部品にする', icon: 'fa-arrow-right', reason: this.shapeReason(), run: () => this.go(3) };
    return { label: '部品にする', icon: 'fa-cube', reason: this.shapeReason(), run: () => void this.finish() };
  }
  onChange: () => void = () => {};

  undo(): void {
    if (this.step === 1 && this.marks.length) this.marks.pop();
    else {
      const p = this.past.pop();
      if (p) { this.rings = p.rings; this.open = p.open; void this.check(); }
    }
    this.panel(); this.draw();
  }
  /** Esc：描きかけをやめる。描きかけがなければ false。 */
  escape(): boolean {
    if (!this.open.length) return false;
    this.keep();
    this.open = [];
    this.panel(); this.draw();
    return true;
  }
  private keep(): void { this.past.push({ rings: this.rings.map((r) => r.map((p) => [...p] as P)), open: [...this.open] }); }

  // ── ものさし ──
  private known: [number, number] = [NaN, NaN];
  private rulerReason(): string | null {
    const need = this.ruler === 'line' ? 2 : 4;
    if (this.marks.length < need) return `画像の上で、あと ${need - this.marks.length} か所をクリックしてください`;
    if (!(this.known[0] > 0) || (this.ruler === 'rect' && !(this.known[1] > 0))) return '実際の長さを入れてください';
    return null;
  }
  private applyRuler(): void {
    if (this.rulerReason() || !this.source) return;
    try {
      if (this.ruler === 'line') {
        const [a, b] = this.marks;
        this.scale = this.known[0] / Math.hypot(b[0] - a[0], b[1] - a[1]);
        this.marks = [];
        this.go(2);
      } else {
        const r = rectify(this.source, this.marks, this.known[0], this.known[1]);
        this.start(r.canvas, 2, r.mmPerPx);
        this.c.toasts.show('ok', 'ゆがみを直しました。真正面の写真としてなぞれます');
      }
    } catch (e) { this.c.actions.fail(e); }
  }

  // ── なぞる ──
  private near(p: P, q: P): boolean { return Math.hypot(p[0] - q[0], p[1] - q[1]) < CLOSE_PX * this.zoom.unit; }

  /** ほぼ水平・垂直なら、まっすぐにそろえる（Alt で解除） */
  private align(p: P, free: boolean): P {
    const last = this.open[this.open.length - 1];
    if (free || !last || this.tool !== 'poly') return p;
    const out: P = [...p];
    for (const q of [this.open[0], last]) {
      const tol = q === last ? Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])) * 0.05 : 5 * this.zoom.unit;
      if (Math.abs(p[0] - q[0]) < tol) out[0] = q[0];
      if (Math.abs(p[1] - q[1]) < tol) out[1] = q[1];
    }
    return out;
  }

  private press(e: PointerEvent): void {
    const p = this.zoom.point(e);
    if (this.step === 1) {
      const need = this.ruler === 'line' ? 2 : 4;
      if (this.marks.length >= need) this.marks = [];
      this.marks.push(p);
      this.panel(); this.draw();
      if (this.marks.length === need) this.body.querySelector<HTMLElement>('[data-field]')?.focus();
      return;
    }
    if (this.step < 2) return;
    if (!this.open.length) {
      for (let r = this.rings.length - 1; r >= 0; r--) {
        const i = this.rings[r].findIndex((q) => this.near(p, q));
        if (i >= 0 && this.rings[r].length < 40) { this.keep(); this.grab = { ring: r, point: i }; return; }
      }
    }
    if (this.step === 3) return;
    const q = this.align(p, e.altKey);
    if (this.tool === 'poly') {
      if (this.open.length >= 3 && this.near(p, this.open[0])) { this.close(this.open); return; }
      if (this.open.some((o) => Math.hypot(o[0] - q[0], o[1] - q[1]) < 1e-6)) return;
      this.keep();
      this.open.push(q);
    } else if (!this.open.length) { this.keep(); this.open = [q]; }
    else this.close(this.shape(this.open[0], q));
    this.panel(); this.draw();
  }
  private shape(a: P, b: P): P[] {
    if (this.tool === 'rect') return [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];
    const r = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return Array.from({ length: 72 }, (_, i) => [a[0] + r * Math.cos((i * Math.PI) / 36), a[1] + r * Math.sin((i * Math.PI) / 36)] as P);
  }
  private close(ring: P[]): void {
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    if (Math.max(...xs) - Math.min(...xs) < 2 * this.zoom.unit || Math.max(...ys) - Math.min(...ys) < 2 * this.zoom.unit) return;
    this.keep();
    this.rings.push(ring);
    this.open = [];
    void this.check();
    this.panel(); this.draw();
  }
  private moved(e: PointerEvent): void {
    if (this.step < 1) return;
    const p = this.zoom.point(e);
    if (this.grab) this.rings[this.grab.ring][this.grab.point] = p;
    else this.cursor = this.align(p, e.altKey);
    this.draw();
  }
  private release(): void {
    if (!this.grab) return;
    this.grab = null;
    void this.check();
    this.panel();
  }
  private async check(): Promise<void> {
    if (!this.rings.length) { this.problem = null; this.onChange(); return; }
    try { await backend.core('check_outline', this.contours()); this.problem = null; }
    catch (e) { this.problem = (e as Error).message; }
    this.panel();
  }
  private shapeReason(): string | null {
    if (this.open.length) return '描きかけの線を、最初の点につないで閉じてください';
    if (!this.rings.length) return '外側の輪郭をなぞってください';
    return this.problem;
  }

  /** 画像の点 → mm（上が正、外形の中心が原点） */
  private contours(): P[][] {
    const b = this.box();
    const k = this.scale;
    return this.rings.map((r) => r.map(([x, y]) => [(x - b.cx) * k * this.stretch[0], (b.cy - y) * k * this.stretch[1]] as P));
  }
  private box(): { cx: number; cy: number; w: number; h: number } {
    const r = this.rings[0] ?? [[0, 0]];
    const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: (x1 - x0) * this.scale, h: (y1 - y0) * this.scale };
  }

  private async finish(): Promise<void> {
    if (this.shapeReason()) return;
    try {
      const plate = this.form === 'plate';
      const contours = plate ? this.contours() : [this.contours()[0]];
      const part: Part = {
        id: newId(), name: this.name || uniqueName(this.c.store.project, plate ? 'なぞった部品' : '丸い部品'), kind: this.form,
        params: plate ? { thickness: this.thickness } : {}, contours, pos: [0, 0, 0], rot: plate ? FACING[this.facing] : FACING.front,
        color: '#8fb3d1', restsOn: null, group: null, hidden: false, sample: false, material: null,
      };
      await ensureShapes([part]);
      this.c.actions.addTraced(part);
      // 同じ画像から続けて別の部品を作れるよう、画像とものさしは残す
      this.rings = []; this.open = []; this.past = []; this.stretch = [1, 1]; this.name = '';
      this.go(2);
    } catch (e) { this.c.actions.fail(e); }
  }

  // ── 表示 ──
  private draw(): void {
    const u = this.zoom.unit;
    const out: SVGElement[] = [];
    const path = (r: P[], close: boolean, cls: string): void => { out.push(s('path', { d: `M${r.map((p) => p.join(' ')).join('L')}${close ? 'Z' : ''}`, class: cls, 'stroke-width': 2 * u })); };
    const dot = (p: P, cls: string, r = 5): void => { out.push(s('circle', { cx: p[0], cy: p[1], r: r * u, class: cls, 'stroke-width': 1.5 * u })); };
    const text = (x: number, y: number, t: string): void => {
      const el = s('text', { x, y, 'font-size': 13 * u, 'stroke-width': 4 * u, class: 'trace-label' });
      el.textContent = t;
      out.push(el);
    };
    if (this.step === 1) {
      const live = this.cursor && this.marks.length < (this.ruler === 'line' ? 2 : 4) ? [...this.marks, this.cursor] : this.marks;
      if (live.length > 1) path(live, this.ruler === 'rect' && live.length > 2, 'trace-ruler');
      this.marks.forEach((p, i) => { dot(p, 'trace-dot ruler'); text(p[0] + 9 * u, p[1] - 9 * u, String(i + 1)); });
    }
    if (this.step >= 2) {
      if (this.rings.length) out.push(s('path', { d: this.rings.map((r) => `M${r.map((p) => p.join(' ')).join('L')}Z`).join(''), class: 'trace-fill', 'fill-rule': 'evenodd' }));
      this.rings.forEach((r, i) => { path(r, true, i ? 'trace-line hole' : 'trace-line'); if (r.length < 40) r.forEach((p) => dot(p, 'trace-dot', 4)); });
      const cur = this.cursor;
      if (this.open.length && cur) {
        const live = this.tool === 'poly' ? [...this.open, cur] : this.shape(this.open[0], cur);
        path(live, this.tool !== 'poly', 'trace-line live');
        const a = this.open[this.open.length - 1];
        const len = Math.hypot(cur[0] - a[0], cur[1] - a[1]) * this.scale;
        const label = this.tool === 'poly' ? `${mm(len)} mm` : this.tool === 'circle' ? `直径 ${mm(len * 2)} mm` : `${mm(Math.abs(cur[0] - a[0]) * this.scale)} × ${mm(Math.abs(cur[1] - a[1]) * this.scale)} mm`;
        text(cur[0] + 12 * u, cur[1] - 12 * u, label);
      }
      this.open.forEach((p, i) => dot(p, i || this.open.length < 3 ? 'trace-dot' : 'trace-dot first', i ? 4 : 6));
    }
    this.overlay.replaceChildren(...out);
  }

  private panel(): void {
    this.drop.hidden = this.step > 0;
    const steps = h('ol', { class: 'steps' }, ...STEPS.map((t, i) => {
      const done = i < this.step;
      const b = h('button', { type: 'button', class: `step ${done ? 'done' : i === this.step ? 'now' : ''}`, 'aria-current': i === this.step ? 'step' : undefined, onclick: () => this.go(i) },
        h('span', { class: 'step-no' }, done ? icon('fa-check') : String(i + 1)), h('span', {}, t));
      setEnabled(b, i <= this.step ? null : '前の手順が終わると進めます');
      return h('li', {}, b);
    }));
    const content = [this.stepImage, this.stepRuler, this.stepDraw, this.stepPart][this.step].call(this);
    const p = this.primary();
    this.body.replaceChildren(steps, h('hr'), ...content, p.reason && this.step ? h('div', { class: `note ${this.problem ? 'error' : 'info'}` }, icon(this.problem ? 'fa-circle-xmark' : 'fa-hand-point-right'), h('span', {}, p.reason)) : '');
    this.onChange();
  }
  private stepImage(): Node[] {
    return [h('p', { class: 'tip' }, 'できるだけ真正面から撮った写真か、図面の切り抜きを使います。ななめの写真でも、次の手順でゆがみを直せます。')];
  }
  private stepRuler(): Node[] {
    const seg = new Segment<'line' | 'rect'>('', [{ value: 'line', label: '2 点の長さ', icon: 'fa-ruler' }, { value: 'rect', label: 'ななめの写真', icon: 'fa-vector-square' }], (v) => { this.ruler = v; this.marks = []; this.panel(); this.draw(); });
    seg.set(this.ruler);
    const field = (i: 0 | 1, label: string): NumberField => {
      const f = new NumberField({ key: `ruler${i}`, label, unit: 'mm', min: 0.1, max: 100000, onInput: (v) => { this.known[i] = v; this.onChange(); } });
      if (this.known[i] > 0) f.set(this.known[i]);
      return f;
    };
    return this.ruler === 'line'
      ? [seg.el, h('p', { class: 'tip' }, '長さが分かっている 2 点（寸法線の両端など）をクリックし、実際の長さを入れてください。離れた 2 点ほど正確です。'), field(0, '2 点の実際の長さ').el]
      : [seg.el, h('p', { class: 'tip' }, '写真の中の長方形（パレットの面、箱、A4 用紙など）の 4 すみをクリックし、実際の幅と高さを入れてください。同じ平面にあるものだけが正しい寸法になります。'), h('div', { class: 'grid2' }, field(0, '幅').el, field(1, '高さ').el)];
  }
  private stepDraw(): Node[] {
    const seg = new Segment<Tool>('', [{ value: 'poly', label: '線', icon: 'fa-draw-polygon' }, { value: 'rect', label: '四角', icon: 'fa-square' }, { value: 'circle', label: '円', icon: 'fa-circle' }], (v) => { this.tool = v; this.open = []; this.panel(); this.draw(); });
    seg.set(this.tool);
    const how: Record<Tool, string> = {
      poly: '角を順にクリックし、最初の点に戻ると閉じます。ほぼ水平・垂直の線は自動でまっすぐになります（Alt で解除）。', rect: '向かい合う 2 つの角をクリックします。', circle: '中心、円周の順にクリックします。',
    };
    return [h('b', { class: 'target' }, this.rings.length ? '穴があれば、続けてなぞります' : '外側の輪郭をなぞります'), seg.el, h('p', { class: 'tip' }, how[this.tool]),
      h('p', { class: 'count' }, `外側 ${Math.min(1, this.rings.length)} 個　穴 ${Math.max(0, this.rings.length - 1)} 個`),
      button('1 つ戻す', 'fa-rotate-left', () => this.undo(), 'btn small'), h('p', { class: 'tip' }, '点はドラッグで直せます。ホイールで拡大、右ドラッグで移動。')];
  }
  private stepPart(): Node[] {
    const form = new Segment<Form>('どんな立体にしますか', [{ value: 'plate', label: '厚みを付ける', icon: 'fa-layer-group' }, { value: 'turned', label: '丸ものにする', icon: 'fa-wine-bottle' }], (v) => { this.form = v; this.panel(); });
    form.set(this.form);
    const b = this.box();
    const size = (i: 0 | 1, label: string, real: number): NumberField => {
      const f = new NumberField({ key: `size${i}`, label, unit: 'mm', min: 0.1, max: 100000, hint: i ? '' : 'なぞった誤差をここで直せます', onInput: (v) => { this.stretch[i] = v / real; } });
      f.set(real * this.stretch[i]);
      return f;
    };
    const thick = new NumberField({ key: 'thick', label: '厚み（奥行）', unit: 'mm', min: 0.1, max: 100000, onInput: (v) => { this.thickness = v; } });
    thick.set(this.thickness);
    const facing = new Segment<Facing>('この絵は、どこから見た形ですか', [{ value: 'front', label: '正面' }, { value: 'top', label: '上' }, { value: 'right', label: '右' }], (v) => { this.facing = v; });
    facing.set(this.facing);
    const name = new TextField('名前', (v) => { this.name = v.trim(); }, 'なぞった部品');
    name.set(this.name);
    const lost = this.form === 'turned' && this.rings.length > 1 ? h('div', { class: 'note warn' }, icon('fa-triangle-exclamation'), '注意：丸ものでは、なぞった穴は使いません') : null;
    return [form.el, h('p', { class: 'tip' }, this.form === 'plate' ? 'なぞった形に、奥行きの厚みを付けます（板・型材など）。' : '左右の真ん中を軸にして、ぐるっと 1 周させます（びん・ローラーなど）。右半分の形を使います。'),
      ...(lost ? [lost] : []), h('div', { class: 'grid2' }, size(0, '全体の幅', b.w).el, size(1, '全体の高さ', b.h).el, this.form === 'plate' ? thick.el : null), ...(this.form === 'plate' ? [facing.el] : []), name.el];
  }
}
