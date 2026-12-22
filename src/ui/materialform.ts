/** 選んだ部品を使用資材として数えるかと、品番などの入力 */
import type { Context } from '../app/context';
import { sameMaterial } from '../ops/materials';
import { partById } from '../ops/parts';
import { button, h, setEnabled } from './dom';
import { TextField, Toggle } from './fields';
import type { Form } from './packform';

export function materialForm(c: Context, id: string): Form {
  const use = new Toggle('使用資材として数える', (v) => c.actions.useAsMaterial(id, v));
  const edit = (key: 'code' | 'unit' | 'note') => (v: string): void => c.actions.editMaterial(id, { [key]: v });
  const code = new TextField('品番・資材コード', edit('code'));
  const unit = new TextField('単位', edit('unit'), '個');
  const note = new TextField('備考', edit('note'));
  const peers = h('p', { class: 'tip' });
  const keep = button('部品棚に登録する', 'fa-bookmark', () => void c.actions.registerPart(id), 'btn wide');
  const body = h('div', {}, h('div', { class: 'grid2' }, code.el, unit.el), note.el, peers, keep);
  const update = (): void => {
    const q = partById(c.store.project, id);
    if (!q) return;
    use.set(!!q.material);
    body.hidden = !q.material;
    if (!q.material) return;
    code.set(q.material.code); unit.set(q.material.unit); note.set(q.material.note);
    const n = sameMaterial(c.store.project, q).length;
    peers.textContent = n > 1 ? `同じ資材が ${n} つあります。名前と品番などは、まとめて変わります。` : '';
    const done = c.library.has(c.actions.libraryDraft(q));
    keep.querySelector('span')!.textContent = done ? '登録済み（今の内容で上書き）' : '部品棚に登録する';
    setEnabled(keep, null);
  };
  c.library.on(() => { if (body.isConnected) update(); });
  return { el: h('div', {}, use.el, body), update };
}
