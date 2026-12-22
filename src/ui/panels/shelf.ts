/** 部品棚：クリックで置く。選んでいる部品があれば、下に敷く・上に載せるを自動で判断する。 */
import type { Context, Panel } from '../../app/context';
import { h, icon } from '../dom';
import { section } from '../fields';

export function shelfPanel(c: Context): Panel {
  const tip = h('p', { class: 'tip' });
  const groups = [...new Set(c.catalog.presets.map((p) => p.shelf))];
  const cards = groups.map((g) => section(`shelf-${g}`, g, true, h('div', { class: 'cards' },
    ...c.catalog.presets.filter((p) => p.shelf === g).map((p) =>
      h('button', { type: 'button', class: 'card', 'data-preset': p.id, onclick: () => void c.actions.addPreset(p) },
        h('span', { class: 'card-icon', style: `--c:${p.color}` }, icon(p.icon)),
        h('span', { class: 'card-text' }, h('b', {}, p.label), h('small', {}, p.summary)))))));
  const kindIcon = new Map(c.catalog.kinds.map((k) => [k.kind, k.icon]));
  const mine = h('div', { class: 'cards' });
  const showMine = (): void => mine.replaceChildren(...(c.library.items.length ? c.library.items.map((i) => h('div', { class: 'row' },
    h('button', { type: 'button', class: 'card', 'data-library': i.name, title: i.shape ? '3D に置く' : '使用資材の一覧に 1 つ足す', onclick: () => void c.actions.useLibrary(i) },
      h('span', { class: 'card-icon', style: `--c:${i.shape?.color ?? '#a7c4de'}` }, icon(i.shape ? kindIcon.get(i.shape.kind) ?? 'fa-cube' : 'fa-clipboard-list')),
      h('span', { class: 'card-text' }, h('b', {}, i.name), h('small', {}, [i.size, i.code].filter(Boolean).join('　') || '一覧にだけ載せる'))),
    h('button', { type: 'button', class: 'icon-btn small', title: '登録を消す', 'aria-label': `${i.name}の登録を消す`, onclick: () => void c.actions.forget(i) }, icon('fa-xmark'))))
    : [h('p', { class: 'tip' }, '部品をクリックし、右の「使用資材」から登録すると、名前と寸法がここに残ります。')]));
  c.library.on(showMine);
  showMine();
  const refresh = (): void => {
    const one = c.store.selected.length === 1 ? c.store.selected[0] : null;
    tip.textContent = !one ? 'クリックすると、その部品を置きます。'
      : c.actions.isBase(one) ? `「${one.name}」を選んでいるので、その上に載せて置きます。`
        : `パレットや板などの資材をクリックすると「${one.name}」の下に敷きます。ほかの部品は横に置きます。`;
  };
  c.store.on('selection', refresh);
  refresh();
  return { id: 'shelf', icon: 'fa-cubes', label: '部品', title: '部品を置く', el: h('div', {}, tip, section('shelf-mine', '登録した資材', true, mine), ...cards) };
}
