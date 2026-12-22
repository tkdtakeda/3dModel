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
  const refresh = (): void => {
    const one = c.store.selected.length === 1 ? c.store.selected[0] : null;
    tip.textContent = !one ? 'クリックすると、その部品を置きます。'
      : c.actions.isBase(one) ? `「${one.name}」を選んでいるので、その上に載せて置きます。`
        : `パレット・角材をクリックすると「${one.name}」の下に敷きます。ほかの部品は横に置きます。`;
  };
  c.store.on('selection', refresh);
  refresh();
  return { id: 'shelf', icon: 'fa-cubes', label: '部品', title: '部品を置く', el: h('div', {}, tip, ...cards) };
}
