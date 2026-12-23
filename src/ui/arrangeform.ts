/** 選んだ部品を、決まった間隔で並べる入力 */
import type { Context } from '../app/context';
import { place } from '../core/geometry';
import type { Part } from '../core/types';
import { MAX_ROW, rowPlan, type RowSpec } from '../ops/arrange';
import { partById } from '../ops/parts';
import { button, h, mm, setEnabled } from './dom';
import { NumberField, Segment } from './fields';
import type { Form } from './packform';

export function arrangeForm(c: Context, part: Part): Form {
  const b = place(part);
  const wide = b.max[0] - b.min[0], deep = b.max[2] - b.min[2];
  // 細長いものは、短い側へ並べることが多い
  const spec: RowSpec = { dir: wide <= deep ? 'x' : 'z', count: 3, gap: null };
  let even = !!part.restsOn, gap = 100;
  const now = (): RowSpec => ({ ...spec, gap: even ? null : gap });
  const dir = new Segment<RowSpec['dir']>('並べる向き', [{ value: 'x', label: '左右' }, { value: 'z', label: '前後' }, { value: 'y', label: '上へ積む' }], (v) => { spec.dir = v; update(); });
  const mode = new Segment<'even' | 'gap'>('間隔', [{ value: 'even', label: '端から端まで均等' }, { value: 'gap', label: 'すき間を決める' }], (v) => { even = v === 'even'; update(); });
  const count = new NumberField({ key: 'row-count', label: '全部の個数', unit: '個', min: 2, max: MAX_ROW, integer: true, onInput: (v) => { spec.count = v; update(); } });
  const space = new NumberField({ key: 'row-gap', label: 'すき間', unit: 'mm', min: 0, max: 100000, onInput: (v) => { gap = v; update(); } });
  const preview = h('p', { class: 'tip', 'aria-live': 'polite' });
  const go = button('並べる', 'fa-grip', () => c.actions.makeRow(part.id, now()), 'btn wide');
  const update = (): void => {
    const q = partById(c.store.project, part.id);
    if (!q) return;
    if (!q.restsOn) even = false;
    dir.set(spec.dir); mode.set(even ? 'even' : 'gap'); count.set(spec.count); space.set(gap);
    mode.el.hidden = spec.dir === 'y' || !q.restsOn;
    space.el.hidden = spec.dir === 'y' || even;
    let why: string | null = null;
    try {
      const r = rowPlan(c.store.project, q, now());
      preview.textContent = spec.dir === 'y' ? `高さは全部で ${mm(r.size * spec.count)} mm` : `すき間 ${mm(r.gap)} mm・中心の間隔 ${mm(r.gap + r.size)} mm`;
    } catch (e) { why = (e as Error).message; preview.textContent = why; }
    setEnabled(go, why);
  };
  return { el: h('div', {}, dir.el, h('div', { class: 'grid2' }, count.el, space.el), mode.el, preview, go), update };
}
