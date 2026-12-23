/** 一覧：置いた部品・包紙。隠れて見えない部品もここから選べる。 */
import type { Context, Panel } from '../../app/context';
import type { Part } from '../../core/types';
import { packsOf, packText, specOf } from '../../ops/packs';
import { patchWrap } from '../../ops/project';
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
    const { parts, wraps } = c.store.project;
    // 小分けの包みは同じものが並ぶので、1 行にまとめる
    const packs = new Map(parts.map((p): [Part, Part[]] => [p, packsOf(c.store.project, p.group)]));
    const rows = parts.filter((p) => { const s = packs.get(p)!; return !s.includes(p) || s[0] === p; }).map((p) => {
      const set = packs.get(p)!;
      const spec = set.length ? specOf(set) : null;
      const on = c.store.selection.has(p.id);
      return h('div', { class: `row ${on ? 'on' : ''} ${p.hidden ? 'off' : ''}` },
        h('button', { type: 'button', class: 'row-main', 'aria-pressed': on, onclick: (e: MouseEvent) => {
          const ids = withGroups(c.store.project, [p.id]);
          c.store.select(e.ctrlKey || e.shiftKey ? new Set([...c.store.selection, ...ids]) : ids);
        } }, h('span', { class: 'dot', style: `--c:${p.color}` }, icon(on ? 'fa-check' : kindIcon.get(p.kind) ?? 'fa-cube')),
        h('span', { class: 'row-text' }, h('b', {}, p.name), h('small', {}, spec ? packText(spec.total, spec.per) : c.actions.sizeText(p))), badge(p.sample)),
        eye(p.hidden, p.name, () => c.actions.setHidden(set.length ? set.map((q) => q.id) : [p.id], !p.hidden)));
    });
    const papers = wraps.filter((w) => siblings(c.store.project, w)[0] === w).map((w) => h('div', { class: `row ${w.hidden ? 'off' : ''}` },
      h('button', { type: 'button', class: 'row-main', onclick: () => { c.actions.selectedWrap = w.id; c.actions.openPanel('wrap'); } },
        h('span', { class: 'dot', style: `--c:${w.color}` }, icon('fa-gift')), h('span', { class: 'row-text' }, h('b', {}, w.name), h('small', {}, w.set ? `小分け ${siblings(c.store.project, w).length} 包み` : `${w.targets.length} 個を包む`)), badge(w.sample)),
      eye(w.hidden, w.name, () => c.store.commit(patchWrap(c.store.project, w.id, { hidden: !w.hidden })))));
    el.replaceChildren(
      h('h3', {}, `部品 ${parts.length} 個`), ...(rows.length ? rows : [h('p', { class: 'tip' }, 'まだ部品がありません。左の「部品」から置けます。')]),
      h('h3', {}, `包紙 ${papers.length} 件`), ...(papers.length ? papers : [h('p', { class: 'tip' }, 'まだ何も包んでいません。')]),
    );
  };
  c.store.on('project', refresh);
  c.store.on('selection', refresh);
  refresh();
  return { id: 'list', icon: 'fa-list-ul', label: '一覧', title: '置いたものの一覧', el };
}
