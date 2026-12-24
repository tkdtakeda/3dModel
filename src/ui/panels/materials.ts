/** 使用資材：3D から数えたものと、図に描かないものを 1 つの一覧で見せる。 */
import type { Context, Panel } from '../../app/context';
import { backend, latestOnly } from '../../core/backend';
import type { Bom, BomLine, Project } from '../../core/types';
import { material, MAX_COUNT, patchExtra } from '../../ops/materials';
import { button, h, icon, setEnabled } from '../dom';
import { NumberField, section, TextField, Toggle } from '../fields';

export function materialsPanel(c: Context): Panel {
  const { store } = c;
  let bom: Bom | null = null;
  const rows = h('div', { class: 'list', 'aria-live': 'polite' });
  const quantity = new NumberField({ key: 'quantity', label: '梱包数', unit: '梱包', min: 1, max: MAX_COUNT, integer: true, hint: '合計は「1 梱包の数 × 梱包数」', onInput: (v) => store.commit({ ...store.project, quantity: v }, 'quantity') });

  // ── 図に描かない資材 ──
  let count = 1;
  const draft = { name: '', size: '', code: '', unit: '個', note: '' };
  const text = (key: keyof typeof draft, label: string, hint = ''): TextField => new TextField(label, (v) => { draft[key] = v; ready(); }, hint);
  const fields = { name: text('name', '名前', '例：乾燥剤'), size: text('size', '寸法（なくてもよい）'), code: text('code', '品番・資材コード'), unit: text('unit', '単位', '個'), note: text('note', '備考') };
  const amount = new NumberField({ key: 'extra-count', label: '1 梱包の数', unit: '', min: 1, max: MAX_COUNT, integer: true, onInput: (v) => { count = v; } });
  let keepIt = true;
  const keep = new Toggle('次も使えるよう部品棚に登録する', (v) => { keepIt = v; });
  const add = button('一覧に足す', 'fa-plus', () => {
    const d = { name: draft.name.trim(), size: draft.size.trim(), code: draft.code.trim(), unit: draft.unit.trim() || '個', note: draft.note.trim() };
    c.actions.addExtra({ name: d.name, size: d.size, count, material: material(d.unit, d.code, d.note) }, keepIt);
    Object.assign(draft, { name: '', size: '', code: '', unit: '個', note: '' });
    count = 1;
    fill();
    fields.name.focus();
  }, 'btn wide');
  const ready = (): void => setEnabled(add, draft.name.trim() ? null : '名前を入れると足せます');
  const fill = (): void => {
    (Object.keys(fields) as (keyof typeof fields)[]).forEach((k) => fields[k].set(draft[k], true));
    amount.set(count);
    keep.set(keepIt);
    ready();
  };
  const form = h('div', { 'data-form': '' }, fields.name.el, h('div', { class: 'grid2' }, amount.el, fields.unit.el, fields.size.el, fields.code.el), fields.note.el, keep.el, add);

  // ── 出す ──
  const xlsx = button('Excel に保存', 'fa-file-excel', () => void c.actions.exportMaterials(), 'tile');
  const copy = button('表をコピー', 'fa-copy', () => { if (bom) c.actions.copyMaterials(bom); }, 'tile', 'Excel などに、そのまま貼り付けられます');
  const sheet = button('図面・画像へ', 'fa-compass-drafting', () => store.setMode('drawing'), 'tile', '図面や 3D 画像に一覧を添えて出します');

  const step = (l: BomLine): HTMLElement => {
    const e = store.project.extras.find((x) => x.id === l.extras[0])!;
    const set = (n: number): void => store.commit(patchExtra(store.project, e.id, { count: n }), `extra:${e.id}`);
    return h('span', { class: 'stepper' },
      h('button', { type: 'button', class: 'icon-btn small', 'aria-label': `${l.name}を 1 減らす`, disabled: e.count <= 1, onclick: () => set(e.count - 1) }, icon('fa-minus')),
      h('button', { type: 'button', class: 'icon-btn small', 'aria-label': `${l.name}を 1 増やす`, disabled: e.count >= MAX_COUNT, onclick: () => set(e.count + 1) }, icon('fa-plus')),
      h('button', { type: 'button', class: 'icon-btn small', title: '一覧から外す', 'aria-label': `${l.name}を一覧から外す`, onclick: () => c.actions.removeExtra(e.id) }, icon('fa-xmark')));
  };
  const row = (l: BomLine): HTMLElement => {
    const go = l.parts.length ? () => c.store.select(l.parts.filter((id) => !store.project.parts.find((q) => q.id === id)?.hidden))
      : l.wraps.length ? () => { c.actions.selectedWrap = l.wraps[0]; c.actions.openPanel('wrap'); }
      : l.finishes.length ? () => { c.actions.selectedFinish = l.finishes[0]; c.actions.openPanel('finish'); } : null;
    const from = l.parts.length ? '3D で選ぶ' : l.wraps.length ? '包紙の設定を開く' : l.finishes.length ? 'バンド・ビニールの設定を開く' : '図に描かない資材';
    const on = l.parts.length > 0 && l.parts.some((id) => store.selection.has(id));
    const many = (bom?.quantity ?? 1) > 1;
    return h('div', { class: `row material ${on ? 'on' : ''}` },
      h(go ? 'button' : 'div', { ...(go ? { type: 'button', onclick: go } : {}), class: 'row-main', title: from },
        h('span', { class: 'dot', style: '--c:#a7c4de' }, icon(l.parts.length ? 'fa-cube' : l.wraps.length ? 'fa-gift' : l.finishes.length ? 'fa-link' : 'fa-pen')),
        h('span', { class: 'row-text' }, h('b', { title: l.name }, l.name), l.size ? h('small', {}, l.size) : null, l.code ? h('small', {}, `品番 ${l.code}`) : null, l.note ? h('small', {}, l.note) : null),
        h('span', { class: 'amount' }, h('b', {}, l.count.toLocaleString()), ` ${l.unit}`, many ? h('small', {}, `計 ${l.total.toLocaleString()}`) : null)),
      l.extras.length ? step(l) : null);
  };
  const draw = (): void => {
    const why = bom?.lines.length ? null : '一覧がまだ空です';
    setEnabled(xlsx, why);
    setEnabled(copy, why);
    if (!why) copy.title = 'Excel などに、そのまま貼り付けられます';
    if (!bom) return;
    rows.replaceChildren(...(bom.lines.length ? bom.lines.map(row) : [h('p', { class: 'tip' }, 'まだありません。パレットや松板を 3D に置くと、自動で数えます。')]),
      ...bom.warnings.map((t) => h('div', { class: 'note warn' }, icon('fa-triangle-exclamation'), h('span', {}, t))),
      ...(bom.hidden ? [h('p', { class: 'tip' }, `隠しているもの ${bom.hidden} 個も数に入れています。`)] : []));
  };
  const count_ = latestOnly((p: Project) => backend.core<Bom>('materials', p), (b) => { bom = b; draw(); }, (e) => {
    bom = null;
    draw();
    rows.replaceChildren(h('div', { class: 'note error' }, icon('fa-circle-xmark'), h('span', {}, e.message)));
  });
  let open = false;
  const refresh = (): void => { quantity.set(store.project.quantity); if (open) count_(store.project); };
  store.on('project', refresh);
  store.on('selection', () => { if (open) draw(); });
  fill();
  draw();
  return {
    id: 'materials', icon: 'fa-clipboard-list', label: '資材', title: '使用資材の一覧',
    el: h('div', {}, h('div', { 'data-form': '' }, quantity.el), h('h3', {}, '1 梱包に使うもの'), rows,
      section('mt-extra', '図に描かない資材を足す', false, form), h('div', { class: 'actions gap' }, xlsx, copy, sheet)),
    onOpen: () => { open = true; refresh(); }, onClose: () => { open = false; },
  };
}
