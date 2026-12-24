/** 選んだ部品の設定。部品を選んだときだけ右に出る。 */
import type { Context } from '../app/context';
import type { UserError } from '../core/backend';
import { boundsOf, place } from '../core/geometry';
import type { Part } from '../core/types';
import { packsOf } from '../ops/packs';
import { overhang } from '../ops/parts';
import { button, h, icon, mm } from './dom';
import { arrangeForm } from './arrangeform';
import { materialForm } from './materialform';
import { deckOf } from '../ops/decks';
import { lyingAxis } from '../ops/arrange';
import { deckForm } from './deckform';
import { tierForm } from './tierform';
import { packForm, splitForm } from './packform';
import { ChoiceField, colorPicker, NumberField, section, TextField } from './fields';
import { menuButton } from './menu';

export function inspector(c: Context, host: HTMLElement): void {
  let key = '';
  let update: () => void = () => {};

  const common = (...before: { icon: string; label: string; run: () => void }[]): HTMLElement => menuButton('ほかの操作', [
    ...before,
    { icon: 'fa-eye-slash', label: '隠す（一覧から戻せます）', run: () => c.actions.setHidden([...c.store.selection], true) },
    { icon: 'fa-trash-can', label: '削除（Delete）', run: () => c.actions.remove() },
  ]);
  const head = (title: HTMLElement, ...menu: { icon: string; label: string; run: () => void }[]): HTMLElement => h('header', { class: 'panel-head' }, title,
    h('button', { type: 'button', class: 'icon-btn', title: '複製（Ctrl+D）', 'aria-label': '複製', onclick: () => c.actions.duplicate() }, icon('fa-copy')), common(...menu),
    h('button', { type: 'button', class: 'icon-btn', title: '閉じる（Esc）', 'aria-label': '閉じる', onclick: () => c.store.select([]) }, icon('fa-xmark')));

  const relations = (single: boolean, ...more: HTMLElement[]): HTMLElement => h('div', { class: 'actions' },
    button('上に載せる', 'fa-arrow-up-from-bracket', () => void c.actions.stackOn(), 'tile'),
    button('下に入れる', 'fa-download', () => void c.actions.slideUnder(), 'tile'),
    button('中心そろえ', 'fa-crosshairs', () => void c.actions.center(), 'tile'),
    button('床に下ろす', 'fa-arrow-down', () => c.actions.toFloor(), 'tile'),
    ...(single ? [
      button('横に回す', 'fa-rotate', () => void c.actions.turn('y', 90), 'tile', '上から見て 90° 回す（R）'),
      button('手前に倒す', 'fa-arrow-turn-down', () => void c.actions.turn('x', 90), 'tile', '90° 手前に倒す'),
      button('横に倒す', 'fa-share', () => void c.actions.turn('z', -90), 'tile', '90° 右に倒す'),
    ] : []), ...more);

  const single = (p: Part): void => {
    const kind = c.catalog.kinds.find((k) => k.kind === p.kind);
    const name = new TextField('', (v) => c.actions.rename(p.id, v || kind?.label || '部品'));
    const onError = (e: UserError | null): void => {
      params.forEach((f, k) => f.error(e?.key === k ? e.message : null));
      if (e && (!e.key || !params.has(e.key))) c.actions.fail(e);
    };
    const params = new Map((kind?.params ?? []).map((d): [string, NumberField | ChoiceField] => {
      const spec = { ...d, onInput: (v: number) => c.actions.setParam(p.id, d.key, v, onError) };
      return [d.key, d.choices.length ? new ChoiceField(spec) : new NumberField(spec)];
    }));
    const at = (k: 0 | 1 | 2, label: string, hint: string): NumberField => new NumberField({
      key: `pos${k}`, label, unit: 'mm', hint, onInput: (v) => {
        const q = c.store.project.parts.find((x) => x.id === p.id);
        if (!q) return;
        const d: [number, number, number] = [0, 0, 0];
        d[k] = v - read(q)[k];
        c.actions.nudge(d, `pos${k}:${p.id}`);
      },
    });
    const read = (q: Part): [number, number, number] => {
      const b = place(q);
      return [(b.min[0] + b.max[0]) / 2, b.min[1], (b.min[2] + b.max[2]) / 2];
    };
    const pos = [at(1, '床からの高さ', '底の高さ'), at(0, '左右', '右が ＋'), at(2, '前後', '手前が ＋')];
    const color = colorPicker((v) => c.actions.patch(p.id, { color: v }));
    const turn = new NumberField({ key: 'angle', label: '横に回す角度', unit: '°', min: -360, max: 360, step: 15, hint: '「回す」を押すたびに回る', onInput: (v) => { angle = v; } });
    let angle = 15;
    turn.set(angle);
    const note = h('div');
    const used = materialForm(c, p.id);
    const row = arrangeForm(c, p);
    const tiers = tierForm(c, p);
    const lying = button('両側に枕木', 'fa-play', () => void c.actions.chock(p.id), 'tile', '台形の枕木を、斜めの面を向けて両側に当てます');
    const split = p.kind === 'stack' ? splitForm(c, p.id) : null;
    host.replaceChildren(head(name.el), h('div', { class: 'panel-body', 'data-form': '' }, note,
      params.size ? section('size', '大きさ', true, h('div', { class: 'grid2' }, ...[...params.values()].map((f) => f.el))) : null,
      split && section('split', '小分けにして包む', true, split.el),
      section('relation', '置き方', true, relations(true, lying)),
      section('arrange', '等間隔に並べる', false, row.el),
      section('tiers', '角棒をはさんで積む', false, tiers.el),
      section('material', '使用資材', true, used.el),
      section('position', '細かい位置・角度', false, h('div', { class: 'grid2' }, ...pos.map((f) => f.el), turn.el), button('この角度で回す', 'fa-rotate', () => void c.actions.turn('y', angle), 'btn small')),
      section('color', '色', false, color.el)));
    update = () => {
      const q = c.store.project.parts.find((x) => x.id === p.id);
      if (!q) return;
      name.set(q.name);
      params.forEach((f, k) => f.set(q.params[k]));
      const r = read(q);
      pos[0].set(r[1]); pos[1].set(r[0]); pos[2].set(r[2]);
      color.set(q.color);
      split?.update();
      used.update();
      row.update();
      tiers.update();
      lying.hidden = !lyingAxis(q);
      const o = overhang(c.store.project, q);
      note.replaceChildren(...(o ? [h('div', { class: 'note warn' }, icon('fa-triangle-exclamation'),
        h('span', {}, `注意：「${o.base}」から最大 ${mm(Math.max(o.x, o.z))} mm はみ出しています`))] : []));
    };
  };

  const packs = (set: string): void => {
    const all = (): Part[] => packsOf(c.store.project, set);
    const name = new TextField('', (v) => c.actions.patchSelected({ name: v || '板' }, `name:${set}`));
    const form = packForm(c, set);
    const color = colorPicker((v) => c.actions.patchSelected({ color: v }));
    host.replaceChildren(head(name.el, { icon: 'fa-object-ungroup', label: 'ばらす（1 包みずつ動かす）', run: () => c.actions.ungroup() }), h('div', { class: 'panel-body', 'data-form': '' },
      section('packs', '板と分け方', true, form.el), section('relation', '置き方', true, relations(false)), section('color', '色', false, color.el)));
    update = () => { const [q] = all(); if (!q) return; name.set(q.name); color.set(q.color); form.update(); };
  };

  const deck = (id: string): void => {
    const name = new TextField('', (v) => c.actions.editDeck(id, { name: v || '手作りの台' }, () => {}, 'name'));
    const form = deckForm(c, id);
    const keep = button('部品棚に登録する', 'fa-bookmark', () => void c.actions.registerSet(c.actions.deckNow(id)!.name), 'btn wide', '次からは、部品棚から 1 回押すだけで置けます');
    const color = colorPicker((v) => c.actions.patchSelected({ color: v }));
    host.replaceChildren(head(name.el, { icon: 'fa-object-ungroup', label: 'ばらす（1 本ずつ直す）', run: () => c.actions.ungroup() }), h('div', { class: 'panel-body', 'data-form': '' },
      section('deck-size', '外形', true, form.size), section('deck-layers', '材の組み方', true, form.layers), keep,
      section('relation', '置き方', true, relations(false)), section('deck-count', '使用資材での数え方', false, form.count), section('color', '色', false, color.el)));
    update = () => { const d = c.actions.deckNow(id); if (!d) return; name.set(d.name); form.update(); color.set(c.store.selected[0]?.color ?? ''); };
  };

  const multi = (): void => {
    const parts = c.store.selected;
    const grouped = !!parts[0].group && parts.every((q) => q.group === parts[0].group);
    const size = h('p', { class: 'tip' });
    const keepSet = (list: Part[]): HTMLElement => {
      let title = list[0].name;
      const f = new TextField('まとまりの名前', (v) => { title = v; });
      f.set(title);
      return h('div', { 'data-form': '' }, f.el, button('まとまりのまま部品棚に登録する', 'fa-bookmark', () => void c.actions.registerSet(title.trim() || list[0].name), 'btn wide'));
    };
    host.replaceChildren(head(h('h2', {}, `${parts.length} 個を選択中`)), h('div', { class: 'panel-body' }, size,
      section('group', 'まとめる', true, grouped
        ? button('ばらす', 'fa-object-ungroup', () => c.actions.ungroup(), 'btn wide')
        : button('まとめて動くようにする', 'fa-object-group', () => c.actions.group(), 'btn wide'), grouped ? keepSet(parts) : null),
      section('relation', '置き方', true, relations(false))));
    update = () => {
      const b = boundsOf(c.store.selected);
      if (b) size.textContent = `全体の大きさ：幅 ${mm(b.max[0] - b.min[0])} × 奥行 ${mm(b.max[2] - b.min[2])} × 高さ ${mm(b.max[1] - b.min[1])} mm`;
    };
  };

  const refresh = (): void => {
    const parts = c.store.mode === 'model' ? c.store.selected : [];
    const set = parts.length && parts.every((p) => p.group === parts[0].group) && packsOf(c.store.project, parts[0].group).length ? parts[0].group : null;
    const made = parts.length ? deckOf(c.store.project, parts) : undefined;
    // 1 本だけの台も含め、台のまとまりをすべて選んでいるとき
    const whole = made && c.store.project.parts.filter((q) => q.group === made.id).length === parts.length ? made.id : null;
    const next = whole ? `deck:${whole}` : set ? `pack:${set}` : parts.map((p) => p.id + (parts.length > 1 ? p.group : '')).join();
    if (next !== key) {
      key = next;
      c.actions.dropPending();
      host.hidden = !parts.length;
      update = () => {};
      if (whole) deck(whole);
      else if (set) packs(set);
      else if (parts.length === 1) single(parts[0]);
      else if (parts.length > 1) multi();
      else host.replaceChildren();
    }
    update();
  };
  for (const t of ['project', 'selection', 'mode'] as const) c.store.on(t, refresh);
  refresh();
}
