/** サンプル：読み込みと、サンプルだけの一括消去。 */
import type { Context, Panel } from '../../app/context';
import { sampleCount } from '../../ops/project';
import { button, h, icon, setEnabled } from '../dom';

export function samplesPanel(c: Context): Panel {
  const clear = button('サンプルだけを消す', 'fa-broom', () => c.actions.clearSamples(), 'btn wide');
  const why = h('p', { class: 'tip' });
  const refresh = (): void => {
    const n = sampleCount(c.store.project);
    clear.querySelector('span')!.textContent = n ? `サンプル ${n} 件だけを消す` : 'サンプルだけを消す';
    setEnabled(clear, n ? null : '今はサンプルが入っていません');
    why.textContent = n ? '自分で作ったものは残ります。' : '今はサンプルが入っていません。';
  };
  c.store.on('project', refresh);
  refresh();
  const groups = [...new Set(c.catalog.samples.map((s) => s.purpose))];
  return {
    id: 'samples', icon: 'fa-flask', label: 'サンプル', title: 'サンプルで試す',
    el: h('div', {},
      h('p', { class: 'tip' }, '読み込むと前のサンプルと入れ替わります。自分の部品があるときは、その横に並びます。'),
      ...groups.flatMap((g) => [h('h3', {}, g), ...c.catalog.samples.filter((s) => s.purpose === g).map((s) =>
        h('button', { type: 'button', class: 'card wide', 'data-sample': s.id, onclick: () => void c.actions.loadSample(s.id) },
          h('span', { class: 'card-icon', style: '--c:#a7c4de' }, icon(s.icon)), h('span', { class: 'card-text' }, h('b', {}, s.title), h('small', {}, s.summary))))]),
      h('hr'), clear, why),
  };
}
