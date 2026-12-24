/** 入力欄。選ぶと全選択、Enter で次の欄、Shift+Enter で前の欄。反映されると欄が光る。 */
import { flash, h, icon, mm } from './dom';

export interface NumberSpec {
  key: string; label: string; unit: string; hint?: string; min?: number; max?: number; integer?: boolean; step?: number;
  onInput: (v: number) => void;
}
/** 板や紙の厚みのような細かい値か */
const isFine = (s: NumberSpec): boolean => !!s.min && s.min < 0.1;

/** 全角の数字や「，」も受け付ける */
export function parseNumber(text: string): number {
  const t = text.normalize('NFKC').replace(/[,\s]/g, '').replace(/[ー−―]/g, '-');
  return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
}

function move(from: HTMLElement, dir: 1 | -1): void {
  const form = from.closest('[data-form]');
  const all = form ? [...form.querySelectorAll<HTMLElement>('[data-field]')].filter((e) => e.offsetParent) : [];
  const next = all[all.indexOf(from) + dir];
  if (next) next.focus();
  else from.blur();
}

function wire(input: HTMLInputElement, done: () => void): void {
  input.setAttribute('data-field', '');
  input.addEventListener('focus', () => input.select());
  // クリックの直後に選択が外れるのを防ぐ
  input.addEventListener('mouseup', (e) => { if (input.selectionStart === input.selectionEnd) { e.preventDefault(); input.select(); } }, { once: false });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    done();
    move(input, e.shiftKey ? -1 : 1);
  });
}

export class NumberField {
  readonly el: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly note: HTMLElement;
  private value = NaN;
  private changed = false;

  constructor(private readonly spec: NumberSpec) {
    const id = `f-${spec.key}-${Math.random().toString(36).slice(2, 7)}`;
    this.input = h('input', { id, type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-describedby': `${id}-note` });
    this.note = h('div', { class: 'field-note', id: `${id}-note` }, spec.hint);
    this.el = h('div', { class: 'field', 'data-key': spec.key },
      h('label', { for: id }, spec.label),
      h('div', { class: 'field-box' }, this.input, h('span', { class: 'unit' }, spec.unit), icon('fa-check', 'field-ok')),
      this.note);
    wire(this.input, () => this.done());
    this.input.addEventListener('input', () => this.read());
    // Enter で移ってきて全選択の欄を、さらにクリックしても選択を外さない（数字がつながるのを防ぐ）
    this.input.addEventListener('mousedown', (e) => {
      const { selectionStart: a, selectionEnd: b, value } = this.input;
      if (document.activeElement === this.input && value && a === 0 && b === value.length) e.preventDefault();
    });
    this.input.addEventListener('blur', () => this.done());
    this.input.addEventListener('keydown', (e) => {
      const dir = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
      if (!dir || !Number.isFinite(this.value)) return;
      e.preventDefault();
      const step = (spec.step ?? (spec.integer ? 1 : isFine(spec) ? 0.1 : 10)) * (e.shiftKey && !spec.integer ? 0.1 : 1);
      this.input.value = String(Math.round((this.value + dir * step) * 100) / 100);
      this.read();
      this.input.select();
    });
  }

  private read(): void {
    const { min = -Infinity, max = Infinity, integer, label, unit } = this.spec;
    const v = parseNumber(this.input.value);
    if (!Number.isFinite(v)) return this.error('数字で入れてください');
    if (integer && !Number.isInteger(v)) return this.error('小数は使えません');
    if (v < min || v > max) return this.error(`${label}は ${min.toLocaleString()}〜${max.toLocaleString()} ${unit} です`);
    this.error(null);
    this.value = v;
    this.changed = true;
    this.spec.onInput(v);
  }
  private done(): void {
    if (this.changed && !this.el.classList.contains('bad')) flash(this.el);
    this.changed = false;
  }
  /** 外からの変更を映す。入力中の欄には触らない。 */
  set(v: number): void {
    if (document.activeElement === this.input && this.changed) return;
    if (document.activeElement !== this.input) this.error(null);
    if (v === this.value && this.input.value !== '' && document.activeElement === this.input) return;
    this.value = v;
    // 0.35 のような厚みを丸めて見せない
    this.input.value = isFine(this.spec) ? String(Math.round(v * 1000) / 1000) : mm(v).replace(/,/g, '');
    // 次の欄へ移った直後に値が届いても、全選択のまま打ち替えられるようにする
    if (document.activeElement === this.input) this.input.select();
  }
  error(message: string | null): void {
    this.el.classList.toggle('bad', !!message);
    this.input.setAttribute('aria-invalid', String(!!message));
    this.note.textContent = message ?? this.spec.hint ?? '';
  }
  focus(): void { this.input.focus(); }
}

export class TextField {
  readonly el: HTMLElement;
  private readonly input: HTMLInputElement;
  constructor(label: string, onInput: (v: string) => void, placeholder = '') {
    const id = `t-${Math.random().toString(36).slice(2, 8)}`;
    this.input = h('input', { id, type: 'text', autocomplete: 'off', placeholder, maxlength: 80 });
    this.el = h('div', { class: 'field field-text' }, h('label', { for: id }, label), h('div', { class: 'field-box' }, this.input, icon('fa-check', 'field-ok')));
    let changed = false;
    const done = (): void => { if (changed) flash(this.el); changed = false; };
    wire(this.input, done);
    this.input.addEventListener('blur', done);
    this.input.addEventListener('input', () => { changed = true; onInput(this.input.value); });
  }
  /** 外からの変更を映す。入力中の欄には、`force` のときだけ触る。 */
  set(v: string, force = false): void { if (force || document.activeElement !== this.input) this.input.value = v; }
  focus(): void { this.input.focus(); }
}

export class Toggle {
  readonly el: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly note = h('div', { class: 'field-note' });
  private readonly label: HTMLElement;
  constructor(label: string, onChange: (v: boolean) => void) {
    this.input = h('input', { type: 'checkbox', role: 'switch' });
    this.input.addEventListener('change', () => { onChange(this.input.checked); flash(this.el); });
    this.label = h('span', {}, label);
    this.el = h('div', { class: 'toggle' }, h('label', {}, this.input, h('span', { class: 'track' }), this.label), this.note);
  }
  set(v: boolean, disabledReason: string | null = null, label?: string): void {
    this.input.checked = v && !disabledReason;
    this.input.disabled = !!disabledReason;
    this.note.textContent = disabledReason ?? '';
    if (label) this.label.textContent = label;
  }
}

export interface Choice<T extends string> { value: T; label: string; icon?: string }
export class Segment<T extends string> {
  readonly el: HTMLElement;
  private readonly buttons: Map<T, HTMLButtonElement>;
  constructor(label: string, choices: Choice<T>[], onChange: (v: T) => void, cls = '') {
    this.buttons = new Map(choices.map((c) => [c.value, h('button', { type: 'button', role: 'radio', onclick: () => { this.set(c.value); onChange(c.value); } }, c.icon ? icon(c.icon) : null, h('span', {}, c.label))]));
    this.el = h('div', { class: 'field' }, label ? h('label', {}, label) : null, h('div', { class: `segment ${cls}`, role: 'radiogroup', 'aria-label': label }, ...this.buttons.values()));
  }
  set(v: T): void {
    for (const [k, b] of this.buttons) { b.classList.toggle('on', k === v); b.setAttribute('aria-checked', String(k === v)); }
  }
}

/** 番号で持つ選択肢（数値の欄と同じ使い方ができる） */
export class ChoiceField {
  readonly el: HTMLElement;
  private readonly seg: Segment<string>;
  private readonly note = h('div', { class: 'field-note' });
  constructor(spec: { key: string; label: string; choices: string[]; onInput: (v: number) => void }) {
    this.seg = new Segment(spec.label, spec.choices.map((label, i) => ({ value: String(i), label })), (v) => spec.onInput(Number(v)));
    this.el = this.seg.el;
    this.el.dataset.key = spec.key;
    this.el.classList.add('span');
    this.el.append(this.note);
  }
  set(v: number): void { this.seg.set(String(v)); }
  error(message: string | null): void { this.el.classList.toggle('bad', !!message); this.note.textContent = message ?? ''; }
}

/** 感覚で決める大きさ。動かしている間も 3D に反映する。 */
export class RangeField {
  readonly el: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly label: HTMLElement;
  constructor(key: string, label: string, min: number, max: number, onInput: (v: number) => void, step = 5) {
    const id = `r-${key}-${Math.random().toString(36).slice(2, 7)}`;
    this.input = h('input', { id, type: 'range', min, max, step, 'data-field': '' });
    this.input.addEventListener('input', () => onInput(Number(this.input.value)));
    this.label = h('label', { for: id }, label);
    this.el = h('div', { class: 'field range', 'data-key': key }, this.label, this.input);
  }
  limit(max: number): void { this.input.max = String(max); }
  set(v: number, label?: string): void {
    if (Number(this.input.value) !== v) this.input.value = String(v);
    if (label) this.label.textContent = label;
  }
}

const COLORS = ['#9db4c8', '#8fb3d1', '#93bcc0', '#a9c5b4', '#a7aed6', '#d9b27c', '#c9a26b', '#e3c9a0', '#d8a59a', '#e8ecef', '#8b98a5', '#55636f'];
export function colorPicker(onPick: (c: string) => void): { el: HTMLElement; set: (c: string) => void } {
  const buttons = COLORS.map((c, i) => h('button', { type: 'button', class: 'swatch', style: `--c:${c}`, 'aria-label': `色 ${i + 1}`, onclick: () => onPick(c) }, icon('fa-check')));
  return { el: h('div', { class: 'swatches' }, ...buttons), set: (c) => buttons.forEach((b, i) => b.classList.toggle('on', COLORS[i] === c)) };
}

/** 開け閉めできるまとまり。開閉は次回も覚えている。 */
export function section(key: string, title: string, open: boolean, ...children: (Node | null)[]): HTMLDetailsElement {
  const k = `section:${key}`;
  const saved = localStorage.getItem(k);
  const el = h('details', { class: 'section' }, h('summary', {}, icon('fa-chevron-right', 'chev'), h('span', {}, title)), h('div', { class: 'section-body' }, ...children));
  el.open = saved === null ? open : saved === '1';
  el.addEventListener('toggle', () => localStorage.setItem(k, el.open ? '1' : '0'));
  return el;
}
