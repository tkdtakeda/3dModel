/** 手作りの台・蓋の組み方。段を上から順に並べ、見た目と同じ上下にする。 */
import type { Context } from '../app/context';
import type { UserError } from '../core/backend';
import type { Deck, DeckLayer } from '../core/types';
import { newLayer } from '../ops/decks';
import { button, h, icon, mm, setEnabled } from './dom';
import { NumberField, Segment, TextField, Toggle } from './fields';

const MAX_LAYERS = 6;

export function deckForm(c: Context, id: string): { size: HTMLElement; layers: HTMLElement; count: HTMLElement; update: () => void } {
  const deck = (): Deck => c.actions.deckNow(id)!;
  const fields = new Map<string, NumberField>();
  const onError = (e: UserError | null): void => {
    fields.forEach((f, k) => f.error(e?.key === k ? e.message : null));
    problem.hidden = !e || (!!e.key && fields.has(e.key));
    problem.replaceChildren(icon('fa-circle-xmark'), h('span', {}, e?.message ?? ''));
  };
  const problem = h('div', { class: 'note error', hidden: true });
  const patch = (d: Partial<Deck>, merge = ''): void => c.actions.editDeck(id, d, onError, merge);
  const num = (key: 'width' | 'depth' | 'corner', label: string, hint = ''): NumberField => {
    const f = new NumberField({ key: `deck-${key}`, label, unit: 'mm', hint, min: 1, max: 100000, onInput: (v) => patch({ [key]: v }, key) });
    fields.set(key, f);
    return f;
  };
  const form = new Segment<Deck['form']>('外形', [{ value: 'octagon', label: '八角' }, { value: 'rect', label: '四角' }], (v) => patch({ form: v }));
  const width = num('width', '幅（左右）'), depth = num('depth', '奥行（前後）'), corner = num('corner', '落とす角', '角から切る長さ（45°）');
  const ends = new Segment<Deck['ends']>('材の端', [{ value: 'bias', label: '外形に沿って斜め' }, { value: 'square', label: 'まっすぐ' }], (v) => patch({ ends: v }));
  const size = h('div', { 'data-form': '' }, form.el, h('div', { class: 'grid2' }, width.el, depth.el, corner.el), ends.el, problem);

  // ── 段 ──
  const rows = h('div', { class: 'deck-layers' });
  let open: string | null = null;
  let shape = '';
  let updates: (() => void)[] = [];
  const change = (lid: string, p: Partial<DeckLayer>, merge = ''): void => patch({ layers: deck().layers.map((l) => (l.id === lid ? { ...l, ...p } : l)) }, merge && `${lid}:${merge}`);
  const reorder = (layers: DeckLayer[]): void => patch({ layers });
  const card = (l: DeckLayer, i: number, all: DeckLayer[]): HTMLElement => {
    const now = (): DeckLayer => deck().layers.find((x) => x.id === l.id) ?? l;
    // 「12」と打つ途中の「1」で、決めた幅が消えないように覚えておく
    let kept = [...l.widths];
    const setWidths = (widths: number[], merge = ''): void => { kept = widths; change(l.id, { widths }, merge); };
    /** 本数を変えたとき、決めてある幅は残し、増えた分は最後と同じ幅にする */
    const refit = (count: number): number[] => (now().widths.length ? Array.from({ length: Math.min(count, 60) }, (_, k) => kept[k] ?? kept.at(-1) ?? now().width) : []);
    const n = (key: 'count' | 'width' | 'height' | 'top' | 'span' | 'groove' | 'grooveDepth', label: string, extra = {}): NumberField => {
      const f = new NumberField({ key: `layer-${key}`, label, unit: key === 'count' ? '本' : 'mm', min: key === 'span' || key === 'top' ? 0 : key === 'grooveDepth' ? 0.1 : 1, max: 10000, integer: key === 'count', ...extra, onInput: (v) => change(l.id, { [key]: v, ...(key === 'count' ? { widths: refit(v) } : {}) }, key) });
      fields.set(`${l.id}:${key}`, f);
      return f;
    };
    const name = new TextField('名前', (v) => change(l.id, { name: v.trim() || '材' }, 'name'));
    const count = n('count', '本数'), w = n('width', '材の幅'), t = n('height', '材の高さ（厚み）');
    const top = n('top', '上の幅', { hint: '0 で三角' }), span = n('span', '並べる範囲', { hint: '0 で外形いっぱい' });
    const dir = new Segment<'x' | 'z'>('材の向き', [{ value: 'x', label: '左右' }, { value: 'z', label: '前後' }], (v) => change(l.id, { dir: v }));
    const section = new Segment<'box' | 'wedge'>('断面', [{ value: 'box', label: '四角' }, { value: 'wedge', label: '台形（内向き）' }], (v) => change(l.id, { section: v }));
    // ── 1 本ずつの幅 ──
    const each = new Toggle('1 本ずつ幅を変える', (v) => setWidths(v ? Array.from({ length: now().count }, () => now().width) : []));
    const eachBox = h('div', { class: 'grid2 each-width' });
    let eachFields: NumberField[] = [];
    const eachKeys = (): string[] => eachFields.map((_, k) => `${l.id}:w${k}`);
    const drawEach = (x: DeckLayer): void => {
      const own = x.widths.length === x.count;
      each.set(own); w.el.hidden = own; eachBox.hidden = !own;
      if (eachFields.length !== (own ? x.count : 0)) {
        eachKeys().forEach((k) => fields.delete(k));
        const [first, last] = x.dir === 'x' ? ['奥', '手前'] : ['左', '右'];
        eachFields = own ? x.widths.map((_, k) => new NumberField({ key: `layer-w${k}`, label: `${k + 1} 本目${k === 0 ? `（${first}）` : k === x.count - 1 ? `（${last}）` : ''}`, unit: 'mm', min: 1, max: 10000, onInput: (v) => setWidths(now().widths.map((o, j) => (j === k ? v : o)), `w${k}`) })) : [];
        eachFields.forEach((f, k) => fields.set(`${l.id}:w${k}`, f));
        eachBox.replaceChildren(...eachFields.map((f) => f.el));
      }
      eachFields.forEach((f, k) => f.set(x.widths[k]));
    };
    // ── バンドを通す溝（いちばん下の段だけ） ──
    const slot = new Toggle('下の面に、バンドを通す溝を付ける', (v) => change(l.id, { groove: v ? 30 : 0 }));
    const slotW = n('groove', '溝の幅', { hint: 'バンドより広く' }), slotD = n('grooveDepth', '溝の深さ');
    const slotBox = h('div', { class: 'grid2' }, slotW.el, slotD.el);
    const swap = (by: -1 | 1): void => { const next = [...all]; [next[i], next[i + by]] = [next[i + by], next[i]]; reorder(next); };
    const tool = (ic: string, title: string, run: () => void, off: boolean): HTMLElement => h('button', { type: 'button', class: 'icon-btn small', title, 'aria-label': `${l.name}を${title}`, disabled: off, onclick: run }, icon(ic));
    const text = h('span', { class: 'row-text' });
    const body = h('div', { class: 'deck-body', 'data-form': '' }, h('div', { class: 'grid2' }, count.el, w.el, t.el, span.el), each.el, eachBox, dir.el, section.el, top.el, slot.el, slotBox, name.el);
    const head = h('button', { type: 'button', class: 'row-main', 'data-layer': l.id, 'aria-expanded': 'false', onclick: () => { open = open === l.id ? null : l.id; toggles.forEach((f) => f()); } }, h('span', { class: 'dot', style: '--c:#e0c08a' }, String(i + 1)), text);
    const el = h('div', { class: 'deck-layer' }, h('div', { class: 'row' }, head, tool('fa-arrow-up', '上の段へ', () => swap(-1), i === 0), tool('fa-arrow-down', '下の段へ', () => swap(1), i === all.length - 1), tool('fa-xmark', '外す', () => reorder(all.filter((x) => x.id !== l.id)), all.length < 2)), body);
    toggles.push(() => { body.hidden = open !== l.id; head.setAttribute('aria-expanded', String(open === l.id)); });
    updates.push(() => {
      const x = now();
      count.set(x.count); w.set(x.width); t.set(x.height); top.set(x.top); span.set(x.span); name.set(x.name); dir.set(x.dir); section.set(x.section);
      top.el.hidden = x.section !== 'wedge';
      drawEach(x);
      const lowest = i === all.length - 1 && x.section === 'box';
      slot.el.hidden = !lowest; slotBox.hidden = !lowest || !x.groove;
      slot.set(x.groove > 0); if (x.groove) slotW.set(x.groove); slotD.set(x.grooveDepth);
      text.replaceChildren(h('b', {}, `${x.name} × ${x.count}`), h('small', {}, `${x.dir === 'x' ? '左右' : '前後'}向き　幅${x.widths.length === x.count ? [...new Set(x.widths)].map(mm).join('・') : mm(x.width)} 高さ${mm(x.height)}${x.section === 'wedge' ? ' 台形' : x.groove && i === all.length - 1 ? ' 溝付き' : ''}`));
    });
    return el;
  };
  let toggles: (() => void)[] = [];
  const add = button('いちばん上に段を足す', 'fa-plus', () => { const d = deck(), l = newLayer(d); open = l.id; reorder([l, ...d.layers]); }, 'btn wide');
  const layers = h('div', {}, h('p', { class: 'tip' }, '上の段から順に並んでいます。段を押すと、本数や断面を変えられます。'), rows, add,
    h('p', { class: 'tip' }, '1 本だけ直すときは「…」の「ばらす」を使います。ばらした後は、ここからは直せません。'));

  // ── 数え方 ──
  const one = new Toggle('一覧では 1 つの物として数える', (v) => patch({ asOne: v }));
  const mat = (key: 'code' | 'unit' | 'note', label: string): TextField => new TextField(label, (v) => patch({ material: { ...deck().material, [key]: v } }, key));
  const code = mat('code', '品番・資材コード'), unit = mat('unit', '単位'), note = mat('note', '備考');
  const own = h('div', {}, h('div', { class: 'grid2' }, code.el, unit.el), note.el);
  const count = h('div', { 'data-form': '' }, h('p', { class: 'tip' }, '切ると、板や枕木を 1 本ずつ、寸法ごとに数えます。'), one.el, own);

  const update = (): void => {
    const d = c.actions.deckNow(id);
    if (!d) return;
    form.set(d.form); width.set(d.width); depth.set(d.depth); corner.set(d.corner); ends.set(d.ends);
    corner.el.hidden = ends.el.hidden = d.form !== 'octagon';
    const key = d.layers.map((l) => l.id).join();
    if (key !== shape) {
      shape = key;
      updates = []; toggles = [];
      for (const k of [...fields.keys()]) if (k.includes(':')) fields.delete(k);
      rows.replaceChildren(...d.layers.map(card));
      toggles.forEach((f) => f());
    }
    updates.forEach((f) => f());
    setEnabled(add, d.layers.length < MAX_LAYERS ? null : `段は ${MAX_LAYERS} 段までです`);
    one.set(d.asOne); own.hidden = !d.asOne;
    code.set(d.material.code); unit.set(d.material.unit); note.set(d.material.note);
  };
  return { size, layers, count, update };
}
