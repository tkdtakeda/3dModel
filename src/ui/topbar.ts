/** 上部バー：ファイル・画面の切り替え・次にすること（主要ボタン）。 */
import type { Context } from '../app/context';
import type { Mode } from '../core/store';
import type { DrawingView } from '../drawing/view';
import type { TraceView } from '../trace/view';
import { h, icon, setEnabled } from './dom';
import { countThings } from '../ops/decks';
import { menuButton } from './menu';

interface Cta { label: string; icon: string; reason: string | null; run: () => void }

export function topbar(c: Context, trace: TraceView, drawing: DrawingView): { el: HTMLElement; setSaving: (s: string) => void } {
  const { store, actions } = c;
  const tool = (ic: string, label: string, run: () => void): HTMLButtonElement => h('button', { type: 'button', class: 'icon-btn', title: label, 'aria-label': label, onclick: run }, icon(ic));
  const undo = tool('fa-rotate-left', '元に戻す（Ctrl+Z）', () => (store.mode === 'trace' ? trace.undo() : store.undo()));
  const redo = tool('fa-rotate-right', 'やり直す（Ctrl+Y）', () => store.redo());
  const title = h('span', { class: 'file-name' });
  const status = h('span', { class: 'file-status' });
  const tabs = new Map<Mode, HTMLButtonElement>(([['model', 'fa-cubes', '3D'], ['drawing', 'fa-compass-drafting', '図面']] as [Mode, string, string][]).map(([m, ic, t]) =>
    [m, h('button', { type: 'button', role: 'tab', onclick: () => { c.interaction.cancel(); store.setMode(m); } }, icon(ic), h('span', {}, t))]));
  const cta = h('button', { type: 'button', class: 'btn primary cta', onclick: () => next().run() });
  const reason = h('span', { class: 'cta-reason' });

  const next = (): Cta => {
    if (store.mode === 'trace') return trace.primary();
    const n = store.project.parts.length;
    if (store.mode === 'drawing') return { label: 'PDF で保存', icon: 'fa-file-pdf', reason: n ? null : '先に部品を置いてください', run: () => void drawing.save('pdf') };
    if (!n) return { label: '部品を置く', icon: 'fa-plus', reason: null, run: () => actions.openPanel('shelf') };
    const count = countThings(store.project, actions.targets.ids);
    // バンドやビニールで仕上げたものは、紙で包まないこともあるので先へ進める
    if (!store.project.wraps.length && !store.project.finishes.some((f) => f.kind !== 'label')) return { label: `${count} 個を包む`, icon: 'fa-gift', reason: count ? null : '部品がすべて非表示です', run: () => void actions.wrap() };
    if (actions.loosepacks) return { label: '全体を包む', icon: 'fa-gift', reason: null, run: () => { store.select([]); void actions.wrap(); } };
    return { label: '図面にする', icon: 'fa-compass-drafting', reason: null, run: () => store.setMode('drawing') };
  };
  let saving = '';
  const refresh = (): void => {
    const a = next();
    cta.replaceChildren(icon(a.icon), h('span', {}, a.label));
    setEnabled(cta, a.reason);
    reason.textContent = a.reason ?? '';
    undo.disabled = store.mode !== 'trace' && !store.canUndo;
    redo.disabled = store.mode === 'trace' || !store.canRedo;
    for (const [m, b] of tabs) { const on = m === store.mode || (m === 'model' && store.mode === 'trace'); b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); }
    title.textContent = store.project.name;
    title.title = store.filePath ?? 'まだファイルに保存していません';
    status.textContent = [store.filePath ? (store.dirty ? 'ファイルは未保存' : 'ファイルに保存済み') : '', saving].filter(Boolean).join('・');
  };
  for (const t of ['project', 'selection', 'mode', 'file'] as const) store.on(t, refresh);
  trace.onChange = refresh;
  const el = h('header', { class: 'topbar' },
    h('div', { class: 'top-left' }, tool('fa-folder-open', '開く（Ctrl+O）', () => void actions.open()), tool('fa-floppy-disk', '保存（Ctrl+S）', () => void actions.save()),
      menuButton('ファイルの操作', [
        { icon: 'fa-file', label: '新しく始める', run: () => actions.newProject() },
        { icon: 'fa-file-export', label: '別の名前で保存', run: () => void actions.save(true) },
      ]), h('span', { class: 'sep' }), undo, redo, h('div', { class: 'file' }, title, status)),
    h('div', { class: 'tabs', role: 'tablist' }, ...tabs.values()),
    h('div', { class: 'top-right' }, reason, cta));
  refresh();
  return { el, setSaving: (s) => { saving = s; refresh(); } };
}
