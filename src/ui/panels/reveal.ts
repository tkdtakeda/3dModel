/** 中身の見せ方。見た目だけの設定で、紙の必要寸法は変えない。 */
import type { Context } from '../../app/context';
import type { FaceState, Reveal, Wrap } from '../../core/types';
import { siblings } from '../../ops/wraptree';
import { button, h, icon } from '../dom';
import { RangeField, Segment } from '../fields';

const FACES: Record<string, string> = { top: '上', bottom: '底', front: '手前', back: '奥', left: '左', right: '右', bore: '穴の内側' };
const AMOUNT: Partial<Record<Reveal['mode'], string>> = { corner: '切り取る大きさ', peel: 'めくる大きさ', lift: '離す高さ' };

export function revealForm(c: Context, current: () => Wrap | undefined): { el: HTMLElement; update: (w: Wrap) => void } {
  const patch = (r: Partial<Reveal>, merge = ''): void => { const w = current(); if (w) c.actions.setReveal(w.id, r, merge); };
  const mode = new Segment<Reveal['mode']>('', [
    { value: 'none', label: 'なし', icon: 'fa-box' }, { value: 'corner', label: '角を切る', icon: 'fa-crop-simple' },
    { value: 'faces', label: '面ごと', icon: 'fa-border-all' }, { value: 'peel', label: 'めくる', icon: 'fa-note-sticky' },
    { value: 'lift', label: '離す', icon: 'fa-up-long' },
  ], (v) => patch({ mode: v }), 'icons');
  const amount = new RangeField('amount', '大きさ', 5, 95, (v) => patch({ amount: v / 100 }, 'amount'));
  const corner = new Segment<Reveal['corner']>('どの角', [
    { value: 'front-left', label: '手前左' }, { value: 'front-right', label: '手前右' }, { value: 'back-left', label: '奥左' }, { value: 'back-right', label: '奥右' },
  ], (v) => patch({ corner: v }));
  const scope = new Segment<'top' | 'all'>('どの包み', [{ value: 'top', label: 'いちばん上だけ' }, { value: 'all', label: '全部' }], (v) => { const w = current(); if (w) c.actions.setRevealScope(w.id, v === 'all'); });
  const faces = h('div', { class: 'faces' });
  const blocked = h('div', { class: 'note warn' }, icon('fa-triangle-exclamation'), h('span', {}, '外側の紙が閉じているので、まだ見えません'),
    button('外側も開く', 'fa-box-open', () => { const w = current(); if (w) c.actions.openOutside(w.id); }, 'btn small'));
  let shownFaces = '';
  let rows = new Map<string, Segment<FaceState>>();
  const el = h('div', {}, h('p', { class: 'tip' }, '見た目だけの設定です。紙の必要寸法は変わりません。'), mode.el, blocked, scope.el, amount.el, corner.el, faces);

  const update = (w: Wrap): void => {
    const set = siblings(c.store.project, w);
    const shown = set.find((x) => x.reveal.mode !== 'none') ?? w;
    const r = shown.reveal;
    const info = c.wraps.state(shown.id)?.info;
    mode.set(r.mode);
    blocked.hidden = r.mode === 'none' || !info?.revealBlocked;
    scope.el.hidden = r.mode === 'none' || set.length < 2;
    scope.set(set.every((x) => x.reveal.mode !== 'none') ? 'all' : 'top');
    amount.el.hidden = !AMOUNT[r.mode];
    amount.set(Math.round(r.amount * 100), AMOUNT[r.mode]);
    corner.el.hidden = r.mode !== 'corner' && r.mode !== 'peel';
    corner.set(r.corner);
    faces.hidden = r.mode !== 'faces';
    const names = info?.faces ?? [];
    if (names.join() !== shownFaces) {
      shownFaces = names.join();
      rows = new Map(names.map((n) => [n, new Segment<FaceState>(FACES[n], [{ value: 'show', label: '貼る' }, { value: 'clear', label: '透かす' }, { value: 'off', label: '外す' }],
        (v) => { const x = current(); if (x) c.actions.setFace(x.id, n, v); })]));
      faces.replaceChildren(...[...rows.values()].map((s) => s.el));
    }
    rows.forEach((s, n) => s.set(r.faces[n] ?? 'show'));
  };
  return { el, update };
}
