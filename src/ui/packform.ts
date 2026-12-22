/** 板の束を小分けにする入力。分ける前（束を 1 つ選択）と、分けた後（小分け一式を選択）で使う。 */
import type { Context } from '../app/context';
import { packProblem, packsOf, packText, type PackSpec } from '../ops/packs';
import { partById } from '../ops/parts';
import { button, h, icon, setEnabled } from './dom';
import { NumberField } from './fields';

export interface Form { el: HTMLElement; update: () => void }
const PER = { key: 'per', label: '何枚ごとに包むか', unit: '枚', min: 1, max: 5000, integer: true };

export function splitForm(c: Context, id: string): Form {
  let per = 10;
  const preview = h('p', { class: 'tip', 'aria-live': 'polite' });
  const go = button('分けて包む', 'fa-boxes-stacked', () => void c.actions.splitPacks(id, per), 'btn wide');
  const update = (): void => {
    const q = partById(c.store.project, id);
    if (!q) return;
    const why = packProblem(q, q.params.count, per);
    preview.textContent = why ?? packText(q.params.count, per);
    setEnabled(go, why);
  };
  const field = new NumberField({ ...PER, onInput: (v) => { per = v; update(); } });
  field.set(per);
  return { el: h('div', {}, field.el, preview, go), update };
}

export function packForm(c: Context, set: string): Form {
  const def = new Map(c.catalog.kinds.find((k) => k.kind === 'stack')?.params.map((d) => [d.key, d]));
  const note = h('p', { class: 'tip', 'aria-live': 'polite' });
  const edit = (key: keyof PackSpec) => (v: number): void => c.actions.repack(set, { [key]: v }, (e) => {
    note.replaceChildren(...(e ? [h('span', { class: 'note error' }, icon('fa-circle-xmark'), e)] : []));
    if (!e) update();
  });
  const size = (key: 'width' | 'depth' | 'thickness'): [keyof PackSpec, NumberField] => [key, new NumberField({ ...def.get(key)!, onInput: edit(key) })];
  const fields = new Map<keyof PackSpec, NumberField>([
    ['total', new NumberField({ key: 'total', label: '全部の枚数', unit: '枚', min: 1, max: 100000, integer: true, onInput: edit('total') })],
    ['per', new NumberField({ ...PER, onInput: edit('per') })],
    size('width'), size('depth'), size('thickness'),
  ]);
  const update = (): void => {
    if (!packsOf(c.store.project, set).length) return;
    const spec = c.actions.packSpec(set);
    fields.forEach((f, k) => f.set(spec[k]));
    note.textContent = packText(spec.total, spec.per);
  };
  return { el: h('div', {}, h('div', { class: 'grid2' }, ...[...fields.values()].map((f) => f.el)), note), update };
}
