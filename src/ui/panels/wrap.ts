/** 包む：必要な紙の寸法を上に、設定を下に置く。 */
import type { Context, Panel } from '../../app/context';
import type { Wrap } from '../../core/types';
import { countThings } from '../../ops/decks';
import { nameOf, patchWrap } from '../../ops/project';
import { contents, related, siblings } from '../../ops/wraptree';
import { button, h, icon, setEnabled } from '../dom';
import { colorPicker, NumberField, section, Segment, TextField, Toggle } from '../fields';
import { revealForm } from './reveal';
import { resultRows, type Pack } from './sheets';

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
  const paper = (key: 'code' | 'note', label: string): TextField => new TextField(label, (v) => { const w = current(); if (w) patch({ material: { ...w.material, [key]: v } }, key); });
  const code = paper('code', '品番・資材コード'), note = paper('note', '備考');
  const color = colorPicker((v) => patch({ color: v }));
  const reveal = revealForm(c, current);
  const targets = h('div', { class: 'chips' });
  const addTargets = button('選んだ部品を足す', 'fa-plus', () => {
    const w = current();
    if (w) patch({ targets: [...new Set([...w.targets, ...fresh(w)])] });
  }, 'btn small');
  /** 選んでいる部品のうち、まだこの紙に入っていないもの */
  const fresh = (w: Wrap): string[] => {
    const inside = new Set(contents(c.store.project, w).map((q) => q.id));
    return [...c.store.selection].filter((id) => !inside.has(id));
  };
  const own = h('div', {}, h('label', { class: 'mini' }, '包んでいるもの'), targets, addTargets);
  editor.append(
    section('wrap-reveal', '中身を見せる', true, reveal.el),
    section('wrap-main', '巻き方', true, h('div', { class: 'grid2' }, nums.turns.el, nums.overlap.el, nums.fold.el, nums.rollWidth.el), start.el, end.el, bore.el),
    section('wrap-more', '紙の種類・包む相手', false, h('div', { class: 'grid2' }, nums.thickness.el, nums.gsm.el), axis.el, name.el, code.el, note.el,
      own, h('label', { class: 'mini' }, '色'), color.el,
      button('この包紙を外す', 'fa-trash-can', () => { const w = current(); if (w) c.actions.removeWrap(w.id); }, 'btn small quiet')),
  );

  /** 寸法が同じ紙をまとめる（小分けの「満杯の包み」と「端数の包み」など） */
  const kinds = (list: Wrap[], titled: boolean): Pack[] => {
    const out = new Map<string, Pack>();
    for (const x of list) {
      const info = c.wraps.state(x.id)?.info;
      if (!info || x.hidden) continue;
      const key = JSON.stringify([titled || x.id, info.sheets.map((q) => [q.length.toFixed(1), q.width.toFixed(1)])]);
      const seen = out.get(key);
      if (seen) seen.times++;
      else out.set(key, { info, times: 1, title: titled ? `${contents(c.store.project, x)[0]?.params.count} 枚の包み` : '' });
    }
    for (const p of out.values()) if (p.title) p.title += ` × ${p.times}（枚数は全部の包みの合計）`;
    return [...out.values()];
  };

  const showResult = (w: Wrap): void => {
    const s = c.wraps.state(w.id);
    reveal.update(w);
    Object.values(nums).forEach((f) => { if (f.el.classList.contains('server')) { f.error(null); f.el.classList.remove('server'); } });
    if (s?.error) {
      const f = nums[s.error.key as NumKey];
      if (f) { f.error(s.error.message); f.el.classList.add('server'); }
      result.replaceChildren(h('div', { class: 'note error' }, icon('fa-circle-xmark'), `計算できません：${s.error.message}`));
      return;
    }
    if (!s?.info) { result.replaceChildren(h('p', { class: 'tip' }, icon('fa-spinner', 'fa-spin'), ' 紙の寸法を計算しています')); return; }
    result.replaceChildren(...resultRows(kinds(siblings(c.store.project, w), !!w.set), kinds(c.store.project.wraps, false)));
    start.set(w.coverStart, null, `${s.info.endLabels[0]}にも当てる`);
    end.set(w.coverEnd, null, `${s.info.endLabels[1]}にも当てる`);
    bore.set(w.bore, s.info.boreReason);
  };

  const refresh = (): void => {
    const { wraps, parts } = c.store.project;
    const w = current();
    const { ids, wrapped } = c.actions.targets;
    const n = countThings(c.store.project, ids);
    const picked = c.store.selected.length > 0;
    // 選んでいなくても、まだ全体として包んでいないものがあれば包める
    const rest = n > 1 || !wrapped;
    const label = add.querySelector('span')!;
    label.textContent = picked ? `選んだ ${n} 個を${wrapped ? 'さらに' : w ? '別に' : ''}包む` : !w ? `${n} 個を包む` : rest ? '全体を包む' : '部品を選んで、別に包む';
    setEnabled(add, !parts.length ? '先に部品を置いてください' : w && !picked && !rest ? '3D で部品を選ぶと押せます' : null);
    why.textContent = add.title;
    const tops = wraps.filter((x) => siblings(c.store.project, x)[0] === x);
    tabs.replaceChildren(...(tops.length > 1 ? tops.map((x) => h('button', { type: 'button', class: `chip ${w && siblings(c.store.project, w)[0] === x ? 'on' : ''}`, onclick: () => { c.actions.selectedWrap = x.id; refresh(); } }, x.set ? `${x.name} × ${siblings(c.store.project, x).length}` : x.name)) : []));
    editor.hidden = result.hidden = !w;
    if (!w) return;
    name.set(w.name); code.set(w.material.code); note.set(w.material.note);
    (Object.keys(nums) as NumKey[]).forEach((k) => nums[k].set(w[k]));
    axis.set(w.axis);
    color.set(w.color);
    own.hidden = !!w.set;
    targets.replaceChildren(...w.targets.map((id) => h('span', { class: 'chip on' }, nameOf(c.store.project, id),
      w.targets.length > 1 ? h('button', { type: 'button', 'aria-label': '外す', onclick: () => patch({ targets: w.targets.filter((t) => t !== id) }) }, icon('fa-xmark')) : null)));
    const outer = related(c.store.project, w).some((x) => x.id !== w.id && c.store.selected.some((q) => x.targets.includes(q.id)));
    setEnabled(addTargets, outer ? '選んだ部品は、この紙の中か外で別に包んであります' : fresh(w).length ? null : '3D でほかの部品を選ぶと押せます');
    showResult(w);
  };
  for (const t of ['project', 'selection'] as const) c.store.on(t, refresh);
  c.wraps.onResult(refresh);
  refresh();
  return { id: 'wrap', icon: 'fa-gift', label: '包む', title: '紙で包む', el: h('div', {}, tabs, result, editor, h('hr'), add, why), onOpen: refresh };
}
