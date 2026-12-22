/** 包む：必要な紙の寸法を上に、設定を下に置く。 */
import type { Context, Panel } from '../../app/context';
import type { Wrap, WrapInfo } from '../../core/types';
import { partById } from '../../ops/parts';
import { patchWrap } from '../../ops/project';
import { button, h, icon, mm, setEnabled } from '../dom';
import { colorPicker, NumberField, section, Segment, TextField, Toggle } from '../fields';

type NumKey = 'turns' | 'overlap' | 'fold' | 'rollWidth' | 'thickness' | 'gsm';

export function wrapPanel(c: Context): Panel {
  const tabs = h('div', { class: 'chips' });
  const result = h('div', { class: 'result', 'aria-live': 'polite' });
  const editor = h('div', { 'data-form': '' });
  const add = button('包む', 'fa-gift', () => void c.actions.wrap(), 'btn wide');
  const why = h('p', { class: 'tip' });

  const current = (): Wrap | undefined => {
    const { wraps } = c.store.project;
    return wraps.find((w) => w.id === c.actions.selectedWrap) ?? wraps[wraps.length - 1];
  };
  const patch = (p: Partial<Wrap>, merge = ''): void => {
    const w = current();
    if (w) c.store.commit(patchWrap(c.store.project, w.id, p), merge && `${merge}:${w.id}`);
  };
  const num = (key: NumKey, label: string, unit: string, min: number, max: number, step: number, hint = ''): NumberField =>
    new NumberField({ key, label, unit, min, max, step, hint, onInput: (v) => patch({ [key]: v }, key) });

  const name = new TextField('名前', (v) => patch({ name: v || '包紙' }, 'name'));
  const nums: Record<NumKey, NumberField> = {
    turns: num('turns', '巻き数', '周', 1, 200, 0.5),
    overlap: num('overlap', '重ね代', 'mm', 0, 10000, 10, '巻き終わりと継ぎ目の重なり'),
    fold: num('fold', '折り込み', 'mm', 0, 10000, 10, '端からはみ出させて折る長さ'),
    rollWidth: num('rollWidth', '紙の幅（原紙）', 'mm', 10, 100000, 50, 'これを超えると継ぎになる'),
    thickness: num('thickness', '紙の厚み', 'mm', 0.01, 50, 0.1),
    gsm: num('gsm', '紙の重さ', 'g/m²', 1, 5000, 10),
  };
  const start = new Toggle('底にも当てる', (v) => patch({ coverStart: v }));
  const end = new Toggle('上にも当てる', (v) => patch({ coverEnd: v }));
  const bore = new Toggle('穴の内側も包む', (v) => patch({ bore: v }));
  const axis = new Segment<Wrap['axis']>('巻く軸の向き', [
    { value: 'auto', label: 'おまかせ' }, { value: 'y', label: '上下' }, { value: 'x', label: '左右' }, { value: 'z', label: '前後' },
  ], (v) => patch({ axis: v }));
  const color = colorPicker((v) => patch({ color: v }));
  const targets = h('div', { class: 'chips' });
  const addTargets = button('選んだ部品を足す', 'fa-plus', () => {
    const w = current();
    if (w) patch({ targets: [...new Set([...w.targets, ...c.store.selection])] });
  }, 'btn small');
  editor.append(
    section('wrap-main', '巻き方', true, h('div', { class: 'grid2' }, nums.turns.el, nums.overlap.el, nums.fold.el, nums.rollWidth.el), start.el, end.el, bore.el),
    section('wrap-more', '紙の種類・包む相手', false, h('div', { class: 'grid2' }, nums.thickness.el, nums.gsm.el), axis.el, name.el,
      h('label', { class: 'mini' }, '包んでいる部品'), targets, addTargets, h('label', { class: 'mini' }, '色'), color.el,
      button('この包紙を外す', 'fa-trash-can', () => { const w = current(); if (w) c.actions.removeWrap(w.id); }, 'btn small quiet')),
  );

  const showResult = (w: Wrap): void => {
    const s = c.wraps.state(w.id);
    Object.values(nums).forEach((f) => { if (f.el.classList.contains('server')) { f.error(null); f.el.classList.remove('server'); } });
    if (s?.error) {
      const f = nums[s.error.key as NumKey];
      if (f) { f.error(s.error.message); f.el.classList.add('server'); }
      result.replaceChildren(h('div', { class: 'note error' }, icon('fa-circle-xmark'), `計算できません：${s.error.message}`));
      return;
    }
    if (!s?.info) { result.replaceChildren(h('p', { class: 'tip' }, icon('fa-spinner', 'fa-spin'), ' 紙の寸法を計算しています')); return; }
    result.replaceChildren(...resultRows(s.info));
    start.set(w.coverStart, null, `${s.info.endLabels[0]}にも当てる`);
    end.set(w.coverEnd, null, `${s.info.endLabels[1]}にも当てる`);
    bore.set(w.bore, s.info.boreReason);
  };

  const refresh = (): void => {
    const { wraps, parts } = c.store.project;
    const w = current();
    const n = c.actions.targets.length;
    const label = add.querySelector('span')!;
    label.textContent = c.store.selected.length ? `選んだ ${n} 個を${w ? '別に' : ''}包む` : w ? '部品を選んで、別に包む' : `${n} 個を包む`;
    setEnabled(add, !parts.length ? '先に部品を置いてください' : w && !c.store.selected.length ? '3D で部品を選ぶと押せます' : null);
    why.textContent = add.title;
    tabs.replaceChildren(...(wraps.length > 1 ? wraps.map((x) => h('button', { type: 'button', class: `chip ${x === w ? 'on' : ''}`, onclick: () => { c.actions.selectedWrap = x.id; refresh(); } }, x.name)) : []));
    editor.hidden = result.hidden = !w;
    if (!w) return;
    name.set(w.name);
    (Object.keys(nums) as NumKey[]).forEach((k) => nums[k].set(w[k]));
    axis.set(w.axis);
    color.set(w.color);
    targets.replaceChildren(...w.targets.map((id) => h('span', { class: 'chip on' }, partById(c.store.project, id)?.name ?? '',
      w.targets.length > 1 ? h('button', { type: 'button', 'aria-label': '外す', onclick: () => patch({ targets: w.targets.filter((t) => t !== id) }) }, icon('fa-xmark')) : null)));
    const fresh = [...c.store.selection].filter((id) => !w.targets.includes(id));
    setEnabled(addTargets, fresh.length ? null : '3D でほかの部品を選ぶと押せます');
    showResult(w);
  };
  for (const t of ['project', 'selection'] as const) c.store.on(t, refresh);
  c.wraps.onResult(refresh);
  refresh();
  return { id: 'wrap', icon: 'fa-gift', label: '包む', title: '紙で包む', el: h('div', {}, tabs, result, editor, h('hr'), add, why), onOpen: refresh };
}

function resultRows(i: WrapInfo): HTMLElement[] {
  return [
    h('h3', {}, '必要な紙'),
    ...i.sheets.map((s) => h('details', { class: 'sheet' },
      h('summary', {}, h('span', {}, s.name), h('b', {}, `${mm(Math.ceil(s.length))} × ${mm(Math.ceil(s.width))}`), h('small', {}, `mm × ${s.count * s.strips} 枚`)),
      h('p', {}, s.basis), s.strips > 1 ? h('p', {}, `幅が紙に入らないため ${s.strips} 枚を継ぎます`) : null)),
    h('div', { class: 'totals' }, total('面積', i.areaM2.toFixed(2), 'm²'), total('巻き出す長さ', i.rollLengthM.toFixed(1), 'm'), total('重さ', i.massKg.toFixed(2), 'kg')),
    ...i.warnings.map((w) => h('div', { class: 'note warn' }, icon('fa-triangle-exclamation'), h('span', {}, `注意：${w}`))),
  ];
}
const total = (label: string, v: string, unit: string): HTMLElement => h('div', {}, h('small', {}, label), h('b', {}, v), h('small', {}, unit));
