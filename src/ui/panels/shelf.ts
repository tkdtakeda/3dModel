/** 部品棚：クリックで置く。選んでいる部品があれば、下に敷く・上に載せるを自動で判断する。 */
import type { Context, Panel } from '../../app/context';
import { deckOf } from '../../ops/decks';
import { button, h, icon, setEnabled } from '../dom';
import { section } from '../fields';

export function shelfPanel(c: Context): Panel {
  const tip = h('p', { class: 'tip' });
  const groups = [...new Set(c.catalog.presets.map((p) => p.shelf))];
  const cards = groups.map((g) => section(`shelf-${g}`, g, g !== '基本の形', h('div', { class: 'cards' },
    ...c.catalog.presets.filter((p) => p.shelf === g).map((p) =>
      h('button', { type: 'button', class: 'card', 'data-preset': p.id, onclick: () => void c.actions.addPreset(p) },
        h('span', { class: 'card-icon', style: `--c:${p.color}` }, icon(p.icon)),
        h('span', { class: 'card-text' }, h('b', {}, p.label), h('small', {}, p.summary)))))));
  const decks = section('shelf-decks', '手作りの台・蓋（組み方を変えられる）', true, h('div', { class: 'cards' }, ...c.catalog.decks.map((d) =>
    h('button', { type: 'button', class: 'card', 'data-deck': d.id, onclick: () => void c.actions.addDeck(d) },
      h('span', { class: 'card-icon', style: '--c:#e0c08a' }, icon(d.icon)), h('span', { class: 'card-text' }, h('b', {}, d.deck.name), h('small', {}, d.summary))))));
  const [work, ...others] = cards;
  const kindIcon = new Map(c.catalog.kinds.map((k) => [k.kind, k.icon]));
  const mine = h('div', { class: 'cards' });
  const showMine = (): void => mine.replaceChildren(...(c.library.items.length ? c.library.items.map((i) => h('div', { class: 'row' },
    h('button', { type: 'button', class: 'card', 'data-library': i.name, title: i.shape || i.set ? '3D に置く' : '使用資材の一覧に 1 つ足す', onclick: () => void c.actions.useLibrary(i) },
      h('span', { class: 'card-icon', style: `--c:${i.set?.parts[0].color ?? i.shape?.color ?? '#a7c4de'}` }, icon(i.set ? 'fa-pallet' : i.shape ? kindIcon.get(i.shape.kind) ?? 'fa-cube' : 'fa-clipboard-list')),
      h('span', { class: 'card-text' }, h('b', {}, i.name), h('small', {}, [i.size, i.code].filter(Boolean).join('　') || '一覧にだけ載せる'))),
    h('button', { type: 'button', class: 'icon-btn small', title: '登録を消す', 'aria-label': `${i.name}の登録を消す`, onclick: () => void c.actions.forget(i) }, icon('fa-xmark'))))
    : [h('p', { class: 'tip' }, '部品をクリックし、右の「使用資材」から登録すると、名前と寸法がここに残ります。')]));
  const give = button('書き出す', 'fa-file-export', () => void c.actions.exportLibrary(), 'btn small');
  const take = button('読み込む', 'fa-file-import', () => void c.actions.importLibrary(), 'btn small', 'ほかの PC で書き出した資材を、今の登録に足します');
  const share = (): void => { setEnabled(give, c.library.items.length ? null : '登録した資材がまだありません'); if (c.library.items.length) give.title = 'ほかの PC に渡すファイルを作ります'; };
  c.library.on(share);
  share();
  c.library.on(showMine);
  showMine();
  const refresh = (): void => {
    const one = c.store.selected.length === 1 ? c.store.selected[0] : null;
    const made = deckOf(c.store.project, c.store.selected);
    if (made) { tip.textContent = `「${made.name}」を選んでいるので、その上に載せて置きます。`; return; }
    tip.textContent = !one ? 'クリックすると、その部品を置きます。'
      : one.kind === 'pallet' ? `「${one.name}」を選んでいるので、その上に載せて置きます。`
      : c.actions.isBase(one) ? `製品をクリックすると「${one.name}」の上に載せます。パレットは下に敷き、ほかの資材は横に置きます。`
        : `パレットや板などの資材をクリックすると「${one.name}」の下に敷き、蓋は上に当てます。ほかの部品は横に置きます。`;
  };
  c.store.on('selection', refresh);
  refresh();
  return { id: 'shelf', icon: 'fa-cubes', label: '部品', title: '部品を置く', el: h('div', {}, tip, section('shelf-mine', '登録した資材', true, mine, h('div', { class: 'share' }, give, take)), work, decks, ...others) };
}
