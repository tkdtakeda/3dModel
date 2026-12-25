/** 起動と組み立て。ここだけが全部品を知っている。 */
import '@fortawesome/fontawesome-free/css/fontawesome.css';
import '@fortawesome/fontawesome-free/css/solid.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import { Actions } from './app/actions';
import type { Context, Panel } from './app/context';
import { Library } from './app/library';
import { backend } from './core/backend';
import { Store } from './core/store';
import type { Catalog } from './core/types';
import { DrawingView } from './drawing/view';
import { imageFrom } from './trace/image';
import { TraceView } from './trace/view';
import { button, h, icon } from './ui/dom';
import { helpDialog } from './ui/help';
import { inspector } from './ui/inspector';
import { listPanel } from './ui/panels/list';
import { materialsPanel } from './ui/panels/materials';
import { measurePanel } from './ui/panels/measure';
import { samplesPanel } from './ui/panels/samples';
import { stepsPanel } from './ui/panels/steps';
import { shelfPanel } from './ui/panels/shelf';
import { flowBar } from './ui/flow';
import { finishPanel } from './ui/panels/finish';
import { wrapPanel } from './ui/panels/wrap';
import { applySavedDensity, settingsPanel } from './ui/settings';
import { Toasts } from './ui/toast';
import { topbar } from './ui/topbar';
import { Annotations } from './view3d/annotations';
import { Interaction } from './view3d/interaction';
import { FinishLayer, PartsLayer, WrapLayer } from './view3d/layers';
import { Stage, type Side } from './view3d/scene';

const HINT = 'ドラッグ：動かす・見回す　／　右ドラッグ：ずらす　／　ホイール：拡大';
const AUTOSAVE_MS = 800;

async function start(root: HTMLElement): Promise<void> {
  applySavedDensity();
  const catalog = await backend.core<Catalog>('catalog');

  // ── 3D ──
  const store = new Store();
  const canvas = h('div', { class: 'canvas' });
  const labels = h('div', { class: 'labels' });
  const view = h('div', { class: 'view model-view' }, canvas, labels);
  const toasts = new Toasts(document.body);
  const stage = new Stage(canvas);
  const parts = new PartsLayer(stage, store);
  const wraps = new WrapLayer(stage, store);
  const finishes = new FinishLayer(stage, store);
  const notes = new Annotations(stage, labels, store);
  const interaction = new Interaction(stage, parts, notes, store);
  const library = new Library();
  const base = { library, store, catalog, stage, notes, wraps, finishes, interaction, toasts };
  const actions = new Actions(base as Omit<Context, 'actions'>);
  const c: Context = { ...base, actions };

  const trace = new TraceView(c);
  const drawing = new DrawingView(c);
  const top = topbar(c, trace, drawing);

  // ── 左のアイコン列とパネル ──
  const work: Panel[] = [shelfPanel(c), wrapPanel(c), finishPanel(c), measurePanel(c), materialsPanel(c), stepsPanel(c), listPanel(c)];
  const extra: Panel[] = [samplesPanel(c), settingsPanel()];
  const panels = new Map([...work, ...extra].map((p) => [p.id, p]));
  const drawer = h('aside', { class: 'drawer', hidden: true });
  const rails = new Map<string, HTMLButtonElement>();
  let opened: string | null = null;
  const openPanel = (id: string | null): void => {
    if (id !== opened && opened) panels.get(opened)?.onClose?.();
    const p = id ? panels.get(id) : undefined;
    const changed = id !== opened;
    opened = p ? p.id : null;
    drawer.hidden = !p;
    rails.forEach((b, k) => { b.classList.toggle('on', k === opened); b.setAttribute('aria-expanded', String(k === opened)); });
    if (!p) return;
    if (store.mode !== 'model') store.setMode('model');
    if (changed) {
      drawer.replaceChildren(h('header', { class: 'panel-head' }, h('h2', {}, p.title), h('button', { type: 'button', class: 'icon-btn', title: '閉じる', 'aria-label': 'パネルを閉じる', onclick: () => openPanel(null) }, icon('fa-xmark'))), h('div', { class: 'panel-body' }, p.el));
    }
    p.onOpen?.();
  };
  actions.openPanel = openPanel;
  const railButton = (p: Panel): HTMLButtonElement => {
    const b = h('button', { type: 'button', 'data-panel': p.id, 'aria-expanded': 'false', onclick: () => openPanel(opened === p.id && store.mode === 'model' ? null : p.id) }, icon(p.icon), h('span', {}, p.label));
    rails.set(p.id, b);
    return b;
  };
  const traceButton = h('button', { type: 'button', 'data-panel': 'trace', title: '写真・図面をなぞって部品を作る', onclick: () => { openPanel(null); store.setMode('trace'); } }, icon('fa-draw-polygon'), h('span', {}, 'なぞる'));
  const help = helpDialog();
  const [shelf, ...rest] = work;
  const rail = h('nav', { class: 'rail', 'aria-label': '道具' }, railButton(shelf), traceButton, ...rest.map(railButton), h('span', { class: 'grow' }), ...extra.map(railButton),
    h('button', { type: 'button', onclick: help.open }, icon('fa-circle-question'), h('span', {}, '使い方')));

  // ── 3D の上に置くもの ──
  const side = (s: Side, ic: string, t: string): HTMLElement => button(t, ic, () => stage.look(s, wraps.bounds()), 'tool');
  const dims = button('寸法', 'fa-ruler-combined', () => store.setView({ dims: !store.view.dims }), 'tool');
  const through = button('紙を透かす', 'fa-glasses', () => store.setView({ seeThrough: !store.view.seeThrough }), 'tool');
  const inside = button('中身を見せる', 'fa-box-open', () => actions.toggleInside(), 'tool', '紙の角を切り取って中を見せます。見せ方は「包む」で選べます');
  const flow = flowBar(c);
  const hint = h('div', { class: 'hint', role: 'status' });
  interaction.onHint = (t) => { hint.textContent = t ?? HINT; hint.classList.toggle('active', !!t); };
  interaction.onHint(null);
  const empty = h('div', { class: 'stage-message' }, h('b', {}, 'まだ部品がありません'), h('div', { class: 'actions' },
    button('部品を置く', 'fa-cubes', () => openPanel('shelf'), 'tile'), button('写真・図面から', 'fa-draw-polygon', () => traceButton.click(), 'tile'), button('サンプルを見る', 'fa-flask', () => openPanel('samples'), 'tile')));
  const inspectorHost = h('aside', { class: 'side inspector', hidden: true });
  view.append(inspectorHost, empty, h('div', { class: 'view-tools' }, dims, through, inside, h('span', { class: 'sep' }), side('iso', 'fa-cube', 'ななめ'), side('front', 'fa-square', '正面'), side('top', 'fa-arrows-down-to-line', '上'), side('right', 'fa-arrow-right-to-bracket', '右'), h('span', { class: 'sep' }), button('全体', 'fa-expand', () => stage.look('keep', wraps.bounds()), 'tool')), h('div', { class: 'stage-top' }, flow, hint));

  const refresh = (): void => {
    empty.hidden = store.project.parts.length > 0;
    dims.classList.toggle('on', store.view.dims);
    dims.setAttribute('aria-pressed', String(store.view.dims));
    through.classList.toggle('on', store.view.seeThrough);
    through.setAttribute('aria-pressed', String(store.view.seeThrough));
    through.hidden = inside.hidden = !store.project.wraps.length;
    inside.classList.toggle('on', actions.showingInside);
    inside.setAttribute('aria-pressed', String(actions.showingInside));
    const model = store.mode === 'model';
    view.hidden = !model;
    drawer.hidden = !model || !opened;
    traceButton.classList.toggle('on', store.mode === 'trace');
    rails.forEach((b, k) => b.classList.toggle('on', model && k === opened));
    if (!model) interaction.cancel();
  };
  for (const t of ['project', 'mode', 'view'] as const) store.on(t, refresh);
  inspector(c, inspectorHost);
  root.replaceChildren(top.el, h('main', {}, rail, drawer, h('div', { class: 'center' }, view, trace.el, drawing.el)));
  refresh();
  store.on('project', () => void actions.refitGrooves());
  finishes.onResult(() => void actions.refitGrooves());

  keys(c, trace);
  addEventListener('paste', (e) => {
    const f = imageFrom(e.clipboardData);
    if (f) { e.preventDefault(); openPanel(null); void trace.take(f); }
  });
  // 画面の外へ落としたファイルで、アプリ自体が別ページに変わるのを防ぐ
  for (const t of ['dragover', 'drop'] as const) addEventListener(t, (e) => e.preventDefault());

  await library.load().catch((e: Error) => toasts.show('warn', e.message));
  await restore(c, openPanel);
  autosave(c, top.setSaving);
}

async function restore(c: Context, openPanel: (id: string) => void): Promise<void> {
  try {
    const last = await backend.autosaveRead();
    if (last?.parts.length) {
      await c.actions.load(last, null, true);
      c.toasts.show('info', '前回の続きを開きました');
      return;
    }
  } catch (e) { c.toasts.show('warn', `前回の続きを開けませんでした（${(e as Error).message}）`); }
  openPanel('shelf');
}

function autosave(c: Context, status: (s: string) => void): void {
  let timer = 0;
  c.store.on('file', () => {
    clearTimeout(timer);
    status('自動保存しています…');
    timer = window.setTimeout(() => {
      backend.autosaveWrite(c.store.project).then(() => status('自動保存済み'), (e: Error) => status(`自動保存できません：${e.message}`));
    }, AUTOSAVE_MS);
  });
}

function keys(c: Context, trace: TraceView): void {
  const { store, actions, interaction } = c;
  addEventListener('keydown', (e) => {
    if (e.isComposing || document.querySelector('dialog[open]')) return;
    const typing = (e.target as HTMLElement).closest?.('input:not([type=checkbox]), textarea');
    const k = e.key.toLowerCase();
    const run = (fn: () => unknown): void => { e.preventDefault(); fn(); };
    if (e.ctrlKey || e.metaKey) {
      if (k === 's') run(() => actions.save(e.shiftKey));
      else if (k === 'o') run(() => actions.open());
      else if (typing) return;
      else if (k === 'z') run(() => (store.mode === 'trace' ? trace.undo() : e.shiftKey ? store.redo() : store.undo()));
      else if (k === 'y') run(() => store.redo());
      else if (k === 'd' && store.mode === 'model') run(() => actions.duplicate());
      return;
    }
    if (k === 'escape') {
      if (typing) (e.target as HTMLElement).blur();
      else if (store.mode === 'trace') { trace.escape(); }
      else if (interaction.busy) interaction.cancel();
      else { interaction.cancel(); store.select([]); }
      return;
    }
    if (typing || store.mode !== 'model' || !store.selection.size) return;
    const step = e.shiftKey ? 1 : 10;
    const moves: Record<string, [number, number, number]> = {
      arrowleft: [-step, 0, 0], arrowright: [step, 0, 0], arrowup: [0, 0, -step], arrowdown: [0, 0, step], pageup: [0, step, 0], pagedown: [0, -step, 0],
    };
    // メニューや切り替えボタンの上では、矢印はそちらの操作に使う
    if (moves[k] && !(e.target as HTMLElement).closest?.('.menu,.segment')) run(() => actions.nudge(moves[k], 'nudge'));
    else if (k === 'delete') run(() => actions.remove());
    else if (k === 'r') run(() => actions.turn('y', 90));
  });
  // 入力欄の中では、欄を移るまでをひと続きとみなす
  for (const t of ['focusin', 'pointerdown'] as const) addEventListener(t, () => store.endMerge());
  addEventListener('keyup', (e) => { if (!(e.target as HTMLElement).closest?.('[data-field]')) store.endMerge(); });
}

const root = document.getElementById('app')!;
start(root).catch((e: Error) => {
  root.replaceChildren(h('div', { class: 'fatal' }, icon('fa-circle-xmark'), h('b', {}, '起動できませんでした'), h('p', {}, e.message)));
});
