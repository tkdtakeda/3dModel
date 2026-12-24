/**
 * 作業の流れ。今どこまで終わり、次に何ができるかを 1 列で見せ、その場で選べるようにする。
 * 青い印は右上の青いボタンと同じ「次」。点線は、必要なときだけ行うもの。
 */
import type { Context } from '../app/context';
import type { Part } from '../core/types';
import { baseOf } from '../ops/decks';
import { h, icon } from './dom';

interface Choice { icon: string; label: string; run: () => void }
interface Step { id: string; icon: string; label: string; done: boolean; choices: () => Choice[]; needsLoad?: boolean }

export function flowBar(c: Context): HTMLElement {
  const { store, actions, catalog } = c;
  const el = h('nav', { class: 'flow', 'aria-label': '作業の流れ' });
  const menu = h('div', { class: 'menu flow-menu', role: 'menu', hidden: true });
  let open: string | null = null;

  const preset = (id: string, before: () => void = () => {}): Choice => {
    const s = catalog.presets.find((x) => x.id === id)!;
    return { icon: s.icon, label: s.label, run: () => { before(); void actions.addPreset(s); } };
  };
  const deck = (id: string): Choice => { const d = catalog.decks.find((x) => x.id === id)!; return { icon: d.icon, label: d.deck.name, run: () => void actions.addDeckTo(id) }; };
  const edit = (label: string, run: () => void): Choice => ({ icon: 'fa-pen', label, run });
  const panel = (label: string, id: string): Choice => edit(label, () => { store.select([]); actions.openPanel(id); });

  const steps = (): Step[] => {
    const { parts, wraps, finishes, decks } = store.project;
    const load = parts.filter((q) => !q.material);
    const base = load.map((q) => baseOf(store.project, [q])).find((b) => b);
    const basePart = load.map((q) => parts.find((x) => x.id === q.restsOn)).find((q): q is Part => !!q && actions.isBase(q));
    const lids = parts.filter((q) => (q.kind === 'lid' && q.restsOn && q.params.thickness >= 1 && q.params.facing !== 1) || decks.some((d) => d.place === 'top' && d.id === q.group));
    const bands = finishes.filter((f) => f.kind !== 'label'), labels = finishes.filter((f) => f.kind === 'label');
    const model = (k: string) => catalog.finishes.find((f) => f.kind === k)!;
    const pick = (list: Part[]): void => store.select(list.filter((q) => q.id === list[0].id || (q.group && q.group === list[0].group)).map((q) => q.id));
    const under = (): void => actions.selectLoad('under'), top = (): void => actions.selectLoad('top');
    return [
      { id: 'load', icon: 'fa-cube', label: '荷', done: !!load.length, choices: () => [preset('coil-up', () => store.select([])), preset('coil-side', () => store.select([])), preset('stack', () => store.select([])), preset('carton', () => store.select([])), { icon: 'fa-ellipsis', label: 'ほかの部品', run: () => { store.select([]); actions.openPanel('shelf'); } }] },
      { id: 'base', icon: 'fa-pallet', label: '台・下敷き', done: !!base || !!basePart, needsLoad: true, choices: () => [
        ...(base?.deck ? [edit(`「${base.deck.name}」を直す`, () => store.select(parts.filter((q) => q.group === base.deck!.id).map((q) => q.id)))] : basePart ? [edit(`「${basePart.name}」を直す`, () => store.select([basePart.id]))] : []),
        ...(base ? [] : [preset('pallet', under), deck('octagon'), deck('square'), deck('cradle')]),
        ...(base ? [] : c.library.items.filter((i) => i.shape?.kind === 'pallet' || i.set?.deck?.place === 'under').slice(0, 4).map((i) => ({ icon: 'fa-bookmark', label: i.name, run: () => { under(); void actions.useLibrary(i); } }))),
        preset('sheet', under), preset('desiccant', top)] },
      { id: 'wrap', icon: 'fa-gift', label: '包む', done: !!wraps.length, needsLoad: true, choices: () => (wraps.length ? [panel('包み方を直す', 'wrap')] : [{ icon: 'fa-gift', label: '紙で包む', run: () => { store.select([]); void actions.wrap(); } }]) },
      { id: 'lid', icon: 'fa-layer-group', label: '蓋', done: !!lids.length, needsLoad: true, choices: () => [
        ...(lids.length ? [edit('今の蓋を直す', () => pick(lids))] : [deck('octagon-lid'), preset('lid', top), preset('lid-rim', top)])] },
      { id: 'tie', icon: 'fa-link', label: '締める', done: !!bands.length, needsLoad: true, choices: () => [
        { icon: 'fa-link', label: 'バンドを掛ける', run: () => { store.select([]); actions.addFinish(model('band')); } },
        { icon: 'fa-umbrella', label: 'ビニールをかぶせる', run: () => { store.select([]); actions.addFinish(model('cover')); } },
        ...(bands.length ? [edit('今の掛け方を直す', () => { store.select([]); actions.selectedFinish = bands.at(-1)!.id; actions.openPanel('finish'); })] : [])] },
      { id: 'label', icon: 'fa-tag', label: 'ラベル', done: !!labels.length, needsLoad: true, choices: () => [
        { icon: 'fa-tag', label: 'ラベルを貼る', run: () => { store.select([]); actions.addFinish(model('label')); } },
        ...(labels.length ? [edit('今のラベルを直す', () => { store.select([]); actions.selectedFinish = labels.at(-1)!.id; actions.openPanel('finish'); })] : [])] },
      { id: 'drawing', icon: 'fa-compass-drafting', label: '図面', done: false, needsLoad: true, choices: () => [] },
    ];
  };

  const close = (focus = false): void => {
    const was = open;
    open = null;
    menu.hidden = true;
    el.querySelectorAll('[aria-expanded=true]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
    if (focus && was) el.querySelector<HTMLElement>(`[data-flow=${was}]`)?.focus();
  };
  const show = (s: Step, at: HTMLElement): void => {
    if (s.id === 'drawing') { close(); store.setMode('drawing'); return; }
    if (open === s.id) { close(); return; }
    close();
    open = s.id;
    at.setAttribute('aria-expanded', 'true');
    menu.replaceChildren(...s.choices().map((x) => h('button', { type: 'button', role: 'menuitem', onclick: () => { close(); x.run(); } }, icon(x.icon), h('span', {}, x.label))));
    menu.hidden = false;
    menu.style.left = `${Math.min(at.offsetLeft, Math.max(0, el.offsetWidth - menu.offsetWidth))}px`;
    (menu.firstElementChild as HTMLElement | null)?.focus();
  };
  const refresh = (): void => {
    close();
    const list = steps();
    const { parts, wraps, finishes } = store.project;
    const next = !parts.length ? 'load' : !wraps.length && !finishes.some((f) => f.kind !== 'label') ? 'wrap' : 'drawing';
    el.replaceChildren(...list.map((s) => {
      const off = !!s.needsLoad && !(s.id === 'drawing' ? parts.length : list[0].done);
      const state = s.done ? 'done' : s.id === next ? 'next' : 'maybe';
      const say = off ? '先に荷を置いてください' : { done: '済み。押すと直せます', next: '次はここです', maybe: '必要なときだけ行います' }[state];
      const b: HTMLButtonElement = h('button', { type: 'button', class: `flow-step ${state}`, 'data-flow': s.id, title: say, 'aria-label': `${s.label}：${say}`, 'aria-haspopup': s.id === 'drawing' ? null : 'menu', 'aria-expanded': 'false', disabled: off, onclick: () => show(s, b) },
        icon(s.done ? 'fa-circle-check' : s.icon), h('span', {}, s.label));
      return b;
    }), menu);
  };
  document.addEventListener('pointerdown', (e) => { if (open && !el.contains(e.target as Node)) close(); });
  el.addEventListener('keydown', (e) => {
    if (!open) return;
    const all = [...menu.children] as HTMLElement[], i = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') { e.stopPropagation(); close(true); }
    if (e.key === 'ArrowDown') { e.preventDefault(); all[(i + 1) % all.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); all[(i - 1 + all.length) % all.length].focus(); }
  });
  store.on('project', refresh);
  refresh();
  return el;
}
