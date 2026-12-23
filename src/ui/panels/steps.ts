/** 作業手順：1 つずつ 3D で確かめながら、文と順番を直す。 */
import type { Context, Panel } from '../../app/context';
import { backend, latestOnly } from '../../core/backend';
import type { Project, StepView } from '../../core/types';
import { addStep, focusAt, moveProblem, moveStep, patchStep, saveSteps, titleOf } from '../../ops/steps';
import { button, h, icon, setEnabled } from '../dom';
import { TextField } from '../fields';

export function stepsPanel(c: Context): Panel {
  const { store } = c;
  let steps: StepView[] = [];
  let at: string | null = null;
  let open = false;
  const index = (): number => steps.findIndex((s) => s.id === at);
  const current = (): StepView | undefined => steps[index()];

  const show = (): void => {
    const i = index();
    store.setView({ focus: open && i >= 0 ? focusAt(steps, i) : null });
  };
  const go = (id: string | null): void => { at = id; show(); draw(); };
  const step = (by: -1 | 1): void => { const s = steps[index() + by]; if (s) go(s.id); };
  /** 計算の結果を待たずに手元も変える（続けて入れた文字が、古い内容で消えないように） */
  const save = (next: StepView[], merge = ''): void => { steps = next; store.commit(saveSteps(store.project, next), merge); };
  const edit = (key: 'text' | 'note', v: string): void => {
    const s = current();
    if (s) save(patchStep(steps, s.id, { [key]: v }), `step:${key}:${s.id}`);
  };

  // ── 今の手順 ──
  const nav = (ic: string, t: string, run: () => void): HTMLButtonElement => h('button', { type: 'button', class: 'icon-btn', 'aria-label': t, title: t, onclick: run }, icon(ic));
  const prev = nav('fa-chevron-left', '前の手順を見る', () => step(-1)), next = nav('fa-chevron-right', '次の手順を見る', () => step(1));
  const where = h('b', { 'aria-live': 'polite' });
  const text = new TextField('作業の文', (v) => edit('text', v.trim() === current()?.auto ? '' : v));
  const note = new TextField('注意点（なくてもよい）', (v) => edit('note', v));
  const uses = h('p', { class: 'tip' });
  const up = button('前へ', 'fa-arrow-up', () => shift(-1), 'tile'), down = button('後へ', 'fa-arrow-down', () => shift(1), 'tile');
  const shift = (by: -1 | 1): void => { const i = index(); if (!moveProblem(steps, i, by)) { save(moveStep(steps, i, by)); show(); draw(); } };
  const reset = button('文を自動に戻す', 'fa-rotate-left', () => { edit('text', ''); draw(); }, 'tile');
  const remove = button('この手順を消す', 'fa-xmark', () => {
    const i = index();
    const left = steps.filter((_, k) => k !== i);
    save(left);
    go(left[Math.min(i, left.length - 1)]?.id ?? null);
  }, 'tile');
  const editor = h('div', { 'data-form': '' }, h('div', { class: 'step-nav' }, prev, where, next), text.el, note.el, uses, h('div', { class: 'actions' }, up, down, reset, remove));
  // 文を空にしたまま離れたら、自動の文を出し直す
  editor.addEventListener('focusout', () => setTimeout(draw));

  const rows = h('div', { class: 'list steps' });
  const add = button('手順を足す', 'fa-plus', () => {
    const r = addStep(steps, index() < 0 ? steps.length - 1 : index());
    save(r.views);
    go(r.id);
    text.focus();
  }, 'btn wide', '選んでいる手順の次に入ります');
  const out = button('手順書にする', 'fa-file-lines', () => c.actions.showDrawing('steps'), 'btn wide');
  const empty = h('p', { class: 'tip' }, '部品を置くと、重なり方と包み方から順番を割り出します。');
  const problem = h('div', { class: 'note error' });

  const draw = (): void => {
    const i = index(), s = steps[i];
    editor.hidden = !s;
    empty.hidden = steps.length > 0;
    setEnabled(out, steps.length ? null : '手順がまだありません');
    rows.replaceChildren(...steps.map((x, k) => h('div', { class: `row ${x.id === at ? 'on' : ''}` },
      h('button', { type: 'button', class: 'row-main', 'data-step': k + 1, 'aria-current': x.id === at ? 'step' : undefined, onclick: () => go(x.id) },
        h('span', { class: 'dot', style: '--c:#a7c4de' }, String(k + 1)),
        h('span', { class: 'row-text' }, h('b', { title: titleOf(x) }, titleOf(x)), x.note ? h('small', { title: x.note }, `※ ${x.note}`) : null)))));
    if (!s) return;
    where.textContent = `手順 ${i + 1} / ${steps.length}`;
    prev.disabled = i === 0;
    next.disabled = i === steps.length - 1;
    text.set(titleOf(s));
    note.set(s.note);
    uses.textContent = s.uses.length ? `使う資材：${s.uses.join('、')}` : '';
    setEnabled(up, moveProblem(steps, i, -1));
    setEnabled(down, moveProblem(steps, i, 1));
    reset.hidden = !s.members.length || !s.text.trim();
    remove.hidden = !!s.members.length;
  };

  const load = latestOnly((p: Project) => backend.core<StepView[]>('steps', p), (r) => {
    problem.hidden = true;
    const i = index();
    steps = r;
    if (open && index() < 0) at = steps[Math.min(Math.max(i, 0), steps.length - 1)]?.id ?? null;
    show();
    draw();
  }, (e) => {
    problem.hidden = false;
    problem.replaceChildren(icon('fa-circle-xmark'), h('span', {}, e.message));
  });
  store.on('project', () => { if (open) load(store.project); });
  problem.hidden = true;
  draw();
  return {
    id: 'steps', icon: 'fa-list-ol', label: '手順', title: '作業手順',
    el: h('div', {}, problem, editor, empty, rows, h('div', { class: 'stack' }, add, out)),
    onOpen: () => { if (!open) { open = true; store.select([]); } load(store.project); },
    onClose: () => { open = false; at = null; show(); },
  };
}
