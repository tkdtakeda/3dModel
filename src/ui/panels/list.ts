/** 一覧：置いた部品・包紙。隠れて見えない部品もここから選べる。 */
import type { Context, Panel } from '../../app/context';
import type { Part } from '../../core/types';
import { packsOf, packText, specOf } from '../../ops/packs';
import { patchWrap } from '../../ops/project';
import { patchFinish } from '../../ops/finishes';
import { deckOf } from '../../ops/decks';
import { siblings } from '../../ops/wraptree';
import { withGroups } from '../../ops/parts';
import { h, icon } from '../dom';

export function listPanel(c: Context): Panel {
  const el = h('div', { class: 'list' });
  const kindIcon = new Map(c.catalog.kinds.map((k) => [k.kind, k.icon]));
  const eye = (hidden: boolean, name: string, run: () => void): HTMLElement =>
    h('button', { type: 'button', class: 'icon-btn small', title: hidden ? '表示する' : '隠す', 'aria-label': `${name}を${hidden ? '表示する' : '隠す'}`, onclick: run }, icon(hidden ? 'fa-eye-slash' : 'fa-eye'));
  const badge = (sample: boolean): HTMLElement | null => (sample ? h('span', { class: 'badge' }, 'サンプル') : null);

  const refresh = (): void => {
    const { parts, wraps, finishes } = c.store.project;
    // 小分けの包みは同じものが並ぶので、1 行にまとめる
    const packs = new Map(parts.map((p): [Part, Part[]] => [p, deckOf(c.store.project, [p]) ? parts.filter((q) => q.group === p.group) : packsOf(c.store.project, p.group)]));
    const rows = parts.filter((p) => { const s = packs.get(p)!; return !s.includes(p) || s[0] === p; }).map((p) => {
      const set = packs.get(p)!;
      const deck = deckOf(c.store.project, [p]);
      const spec = set.length && !deck ? specOf(set) : null;
      const on = c.store.selection.has(p.id);
      return h('div', { class: `row ${on ? 'on' : ''} ${p.hidden ? 'off' : ''}` },
        h('button', { type: 'button', class: 'row-main', 'aria-pressed': on, onclick: (e: MouseEvent) => {
          const ids = withGroups(c.store.project, [p.id]);
          c.store.select(e.ctrlKey || e.shiftKey ? new Set([...c.store.selection, ...ids]) : ids);
        } }, h('span', { class: 'dot', style: `--c:${p.color}` }, icon(on ? 'fa-check' : kindIcon.get(p.kind) ?? 'fa-cube')),
        h('span', { class: 'row-text' }, h('b', {}, deck?.name ?? p.name), h('small', {}, deck ? `手作り　材 ${set.length} 本` : spec ? packText(spec.total, spec.per) : c.actions.sizeText(p))), badge(p.sample)),
        eye(p.hidden, p.name, () => c.actions.setHidden(set.length ? set.map((q) => q.id) : [p.id], !p.hidden)));
    });
    const papers = wraps.filter((w) => siblings(c.store.project, w)[0] === w).map((w) => h('div', { class: `row ${w.hidden ? 'off' : ''}` },
      h('button', { type: 'button', class: 'row-main', onclick: () => { c.actions.selectedWrap = w.id; c.actions.openPanel('wrap'); } },
        h('span', { class: 'dot', style: `--c:${w.color}` }, icon('fa-gift')), h('span', { class: 'row-text' }, h('b', {}, w.name), h('small', {}, w.set ? `小分け ${siblings(c.store.project, w).length} 包み` : `${w.targets.length} 個を包む`)), badge(w.sample)),
      eye(w.hidden, w.name, () => c.store.commit(patchWrap(c.store.project, w.id, { hidden: !w.hidden })))));
    const ties = finishes.map((f) => h('div', { class: `row ${f.hidden ? 'off' : ''}` },
      h('button', { type: 'button', class: 'row-main', 'data-finish': f.kind, onclick: () => { c.actions.selectedFinish = f.id; c.actions.openPanel('finish'); } },
        h('span', { class: 'dot', style: `--c:${f.color}` }, icon({ band: 'fa-link', cover: 'fa-umbrella', label: 'fa-tag' }[f.kind])), h('span', { class: 'row-text' }, h('b', {}, f.name), h('small', {}, c.finishes.state(f.id)?.result?.pieces.map((q) => `${q.size} × ${q.count}`).join('、') ?? '')), badge(f.sample)),
      eye(f.hidden, f.name, () => c.store.commit(patchFinish(c.store.project, f.id, { hidden: !f.hidden })))));
    el.replaceChildren(
      h('h3', {}, `部品 ${parts.length} 個`), ...(rows.length ? rows : [h('p', { class: 'tip' }, 'まだ部品がありません。左の「部品」から置けます。')]),
      h('h3', {}, `包紙 ${papers.length} 件`), ...(papers.length ? papers : [h('p', { class: 'tip' }, 'まだ何も包んでいません。')]),
      ...(ties.length ? [h('h3', {}, `バンド・ビニール・ラベル ${ties.length} 件`), ...ties] : []),
    );
  };
  c.store.on('project', refresh);
  c.store.on('selection', refresh);
  c.finishes.onResult(refresh);
  refresh();
  return { id: 'list', icon: 'fa-list-ul', label: '一覧', title: '置いたものの一覧', el };
}
