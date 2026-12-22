/** はかる：2 点をクリックして寸法を付ける。図面にも載る。 */
import type { Context, Panel } from '../../app/context';
import type { MeasureAxis } from '../../view3d/interaction';
import { h, icon, mm } from '../dom';
import { Segment } from '../fields';

export function measurePanel(c: Context): Panel {
  const list = h('div', { class: 'list' });
  const axis = new Segment<MeasureAxis>('測る向き', [
    { value: 'free', label: 'そのまま' }, { value: 'x', label: '左右' }, { value: 'y', label: '高さ' }, { value: 'z', label: '前後' },
  ], (v) => { c.interaction.measureAxis = v; });
  axis.set('free');
  const refresh = (): void => {
    const ms = c.store.project.measures;
    list.replaceChildren(h('h3', {}, `付けた寸法 ${ms.length} 件`), ...(ms.length
      ? ms.map((m, i) => h('div', { class: 'row' },
        h('span', { class: 'row-main' }, h('span', { class: 'dot', style: '--c:#0f766e' }, icon('fa-ruler')),
          h('span', { class: 'row-text' }, h('b', {}, `${mm(Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1], m.b[2] - m.a[2]))} mm`), h('small', {}, `${i + 1} 件目`))),
        h('button', { type: 'button', class: 'icon-btn small', title: '消す', 'aria-label': `${i + 1} 件目の寸法を消す`, onclick: () => c.actions.removeMeasure(m.id) }, icon('fa-xmark'))))
      : [h('p', { class: 'tip' }, 'まだありません。')]));
  };
  c.store.on('project', refresh);
  refresh();
  const start = (): void => c.interaction.startMeasure((a, b) => c.actions.addMeasure(a, b));
  return {
    id: 'measure', icon: 'fa-ruler', label: 'はかる', title: '寸法をはかる',
    el: h('div', {}, h('p', { class: 'tip' }, '3D 上の 2 点を順にクリックすると、間の長さが出ます。角や円の中心に吸い付きます。部品を動かしても、付けた寸法は動きません。'),
      axis.el, h('button', { type: 'button', class: 'btn wide', onclick: start }, icon('fa-crosshairs'), h('span', {}, '続けてはかる')), list),
    onOpen: start, onClose: () => c.interaction.cancel(),
  };
}
