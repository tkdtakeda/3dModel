/** 締める・かぶせる：バンドと透明ビニール。必要な長さと数を上に、設定を下に置く。 */
import type { Context, Panel } from '../../app/context';
import type { Finish, LabelFace } from '../../core/types';
import { patchFinish, removeFinish } from '../../ops/finishes';
import { button, h, icon, mm, setEnabled } from '../dom';
import { grooveForm } from '../grooveform';
import { colorPicker, NumberField, RangeField, section, Segment, TextField, Toggle } from '../fields';

type NumKey = 'count' | 'margin' | 'angle' | 'width' | 'thickness' | 'overlap' | 'ease' | 'hemAt' | 'height';

export function finishPanel(c: Context): Panel {
  const { store } = c;
  const current = (): Finish | undefined => store.project.finishes.find((f) => f.id === c.actions.selectedFinish) ?? store.project.finishes.at(-1);
  const patch = (p: Partial<Finish>, merge = ''): void => {
    const f = current();
    if (f) store.commit(patchFinish(store.project, f.id, p), merge && `finish:${merge}:${f.id}`);
  };
  const num = (key: NumKey, label: string, unit: string, min: number, max: number, extra: { step?: number; hint?: string; integer?: boolean } = {}): NumberField =>
    new NumberField({ key, label, unit, min, max, ...extra, onInput: (v) => patch({ [key]: v, ...(key === 'count' ? { places: [] } : {}) }, key) });
  const nums: Record<NumKey, NumberField> = {
    count: num('count', '本数', '本', 1, 50, { integer: true }), margin: num('margin', '端からの距離', 'mm', 0, 100000, { hint: '両端のバンドの中心まで' }),
    angle: num('angle', '1 本目の角度', '°', -360, 360, { step: 15 }), width: num('width', 'バンドの幅', 'mm', 1, 500, { step: 1 }),
    thickness: num('thickness', '厚み', 'mm', 0.01, 50), overlap: num('overlap', '重ね代', 'mm', 0, 10000),
    ease: num('ease', 'ゆとり（片側）', 'mm', 0, 5000), hemAt: num('hemAt', '床からすそまで', 'mm', 0, 100000), height: num('height', '高さ', 'mm', 10, 5000),
  };
  const way = new Segment<Finish['way']>('掛け方', [
    { value: 'over', label: '縦に一周', icon: 'fa-arrows-up-down' }, { value: 'girth', label: '胴回り', icon: 'fa-ring' }, { value: 'bore', label: '穴を通す', icon: 'fa-circle-dot' },
  ], (v) => patch({ way: v, places: [] }), 'icons');
  const dir = new Segment<Finish['dir']>('回す向き', [{ value: 'x', label: '左右' }, { value: 'z', label: '前後' }, { value: 'both', label: '両方（十字・井の字）' }], (v) => patch({ dir: v, places: [] }));
  const scope = new Segment<Finish['scope']>('相手', [{ value: 'all', label: '全部' }, { value: 'load', label: '荷だけ' }, { value: 'pick', label: '選んだ物' }], (v) => {
    const f = current();
    if (f && v === 'pick' && store.selection.size) patch({ scope: v, targets: [...store.selection] });
    else if (f && (v !== 'pick' || f.targets.length)) patch({ scope: v });
    else { refresh(); c.toasts.show('info', '3D で相手をクリックしてから「選んだ物」を押してください（Shift でいくつも選べます）'); }
  });
  const scopeNote = h('p', { class: 'tip' });
  const each = new Toggle('積んだ物を 1 個ずつ締める', (v) => patch({ each: v, places: [] }));
  const hem = new Segment<Finish['hem']>('すその位置', [{ value: 'load', label: '荷の底まで' }, { value: 'floor', label: '台の下まで' }, { value: 'height', label: '高さで決める' }], (v) => patch({ hem: v }));
  const groove = new Toggle('溝に合わせる', (v) => patch({ groove: v, places: [] }));
  // ── 1 本ずつの位置 ──
  const free = new Toggle('1 本ずつ位置を決める', (v) => { const f = current(); if (f) patch({ places: v ? c.finishes.state(f.id)?.result?.places.map((x) => Math.round(x)) ?? [] : [] }); });
  const placeBox = h('div', { class: 'grid2' });
  let places: NumberField[] = [];
  const name = new TextField('名前', (v) => patch({ name: v || 'バンド' }, 'name'));
  const mat = (key: 'code' | 'note', label: string): TextField => new TextField(label, (v) => { const f = current(); if (f) patch({ material: { ...f.material, [key]: v } }, key); });
  const code = mat('code', '品番・資材コード'), note = mat('note', '備考');
  const color = colorPicker((v) => patch({ color: v }));

  // ── ラベル：文字・貼る面・位置だけで決まる ──
  const text = new TextField('ラベルの文字', (v) => patch({ text: v }, 'text'));
  const samples = h('div', { class: 'chips' }, ...['取扱注意', '天地無用', '水濡れ注意', '割れ物注意', '重量物'].map((t) => h('button', { type: 'button', class: 'chip', onclick: () => patch({ text: t }) }, t)));
  const FACES: [LabelFace, string][] = [['front', '手前'], ['right', '右'], ['back', '奥'], ['left', '左'], ['top', '上']];
  const faces = h('div', { class: 'chips', role: 'group', 'aria-label': '貼る面' });
  const across = new RangeField('spot-x', '左右の位置', 0, 100, (v) => { const f = current(); if (f) patch({ spot: [v / 100, f.spot[1]] }, 'spot-x'); }, 1);
  const along = new RangeField('spot-y', '上下の位置', 0, 100, (v) => { const f = current(); if (f) patch({ spot: [f.spot[0], v / 100] }, 'spot-y'); }, 1);
  const labelBox = h('div', {}, text.el, samples, h('label', { class: 'mini' }, '貼る面（いくつでも）'), faces, across.el, along.el);
  const grooves = grooveForm(c);
  const grooveBox = section('finish-groove', 'バンドを通す溝', true, grooves.el);
  const main = section('finish-main', '掛け方', true, way.el, dir.el, hem.el, nums.hemAt.el, scope.el, scopeNote, each.el, h('div', { class: 'grid2' }, nums.count.el, nums.margin.el, nums.angle.el, nums.ease.el), groove.el, free.el, placeBox);
  const mainTitle = main.querySelector('summary span')!;

  const result = h('div', { class: 'result', 'aria-live': 'polite' });
  const tabs = h('div', { class: 'chips' });
  const editor = h('div', { 'data-form': '' },
    labelBox, main,
    section('finish-more', '材料・名前', false, h('div', { class: 'grid2' }, nums.width.el, nums.height.el, nums.thickness.el, nums.overlap.el), name.el, code.el, note.el, h('label', { class: 'mini' }, '色'), color.el),
    button('これを外す', 'fa-trash-can', () => { const f = current(); if (f) { store.commit(removeFinish(store.project, f.id)); c.toasts.show('info', `「${f.name}」を外しました`, { label: '元に戻す', run: () => store.undo() }); } }, 'btn small quiet'));
  const adds = c.catalog.finishes.map((m) => button({ band: 'バンド', cover: 'ビニール', label: 'ラベル' }[m.kind], { band: 'fa-link', cover: 'fa-umbrella', label: 'fa-tag' }[m.kind], () => c.actions.addFinish(m), 'tile'));
  const why = h('p', { class: 'tip' });

  const showResult = (f: Finish): void => {
    const s = c.finishes.state(f.id);
    const at = s?.error?.key ?? '';
    for (const [k, x] of Object.entries(nums)) if (k === at) x.error(s!.error!.message); else if (x.el.classList.contains('server')) x.error(null);
    Object.entries(nums).forEach(([k, x]) => x.el.classList.toggle('server', k === at));
    if (s?.error) { result.replaceChildren(h('div', { class: 'note error' }, icon('fa-circle-xmark'), h('span', {}, s.error.message))); return; }
    result.hidden = false;
    if (!s?.result) { result.replaceChildren(h('p', { class: 'tip' }, icon('fa-spinner', 'fa-spin'), ' 計算しています')); return; }
    const { notes, warnings, fix } = s.result;
    // ラベルは見れば分かるので、材料の表は出さない
    const pieces = f.kind === 'label' ? [] : s.result.pieces;
    result.hidden = !pieces.length && !notes.length && !warnings.length;
    result.replaceChildren(...(pieces.length ? [h('h3', {}, '必要な材料（1 梱包分）')] : []), ...pieces.map((p) => h('div', { class: 'row material' }, h('span', { class: 'row-text' }, h('b', {}, p.size)), h('span', { class: 'amount' }, h('b', {}, String(p.count)), ` ${f.material.unit}`))),
      ...notes.map((t) => h('p', { class: 'tip' }, t)), ...warnings.map((t) => h('div', { class: 'note warn' }, icon('fa-triangle-exclamation'), h('span', {}, t))),
      ...(fix === 'lid' ? [button('台と同じ大きさの蓋を当てる', 'fa-window-minimize', () => void c.actions.coverForBand(f.id), 'btn wide')] : []),
      ...(fix === 'align' ? [button('上蓋の桟を枕木にそろえる', 'fa-arrows-left-right', () => c.actions.alignGrooves(), 'btn wide')] : []));
  };
  const refresh = (): void => {
    const { finishes, parts } = store.project;
    const f = current();
    adds.forEach((b) => setEnabled(b, parts.length ? null : '先に部品を置いてください'));
    why.textContent = !parts.length ? '先に部品を置いてください。' : store.selected.some((q) => !q.material) ? '選んでいる荷だけに付けます。' : '押すと、すぐに付きます。';
    tabs.replaceChildren(...(finishes.length > 1 ? finishes.map((x) => h('button', { type: 'button', class: `chip ${x === f ? 'on' : ''}`, onclick: () => { c.actions.selectedFinish = x.id; refresh(); } }, x.name)) : []));
    const kind = f?.kind;
    editor.hidden = result.hidden = !f;
    grooveBox.hidden = !store.project.decks.length || (!!f && !(kind === 'band' && f.way === 'over'));
    if (!grooveBox.hidden) grooves.update();
    if (!f) return;
    const isLabel = f.kind === 'label';
    labelBox.hidden = nums.height.el.hidden = !isLabel;
    mainTitle.textContent = isLabel ? '貼る相手' : f.kind === 'cover' ? 'かぶせ方' : '掛け方';
    text.set(f.text);
    [...samples.children].forEach((b) => b.classList.toggle('on', b.textContent === f.text));
    faces.replaceChildren(...FACES.map(([k, t]) => { const on = f.faces.includes(k); return h('button', { type: 'button', class: `chip ${on ? 'on' : ''}`, 'aria-pressed': String(on), 'data-face': k, onclick: () => { const next = on ? f.faces.filter((x) => x !== k) : [...f.faces, k]; if (next.length) patch({ faces: next }); } }, t); }));
    across.set(Math.round(f.spot[0] * 100)); along.set(Math.round(f.spot[1] * 100));
    const band = f.kind === 'band', line = band && f.way !== 'bore', own = f.places.length === f.count && line;
    (Object.keys(nums) as NumKey[]).forEach((k) => nums[k].set(f[k]));
    way.set(f.way); dir.set(f.dir); scope.set(f.scope); hem.set(f.hem);
    each.set(f.each); free.set(own);
    name.set(f.name); code.set(f.material.code); note.set(f.material.note); color.set(f.color);
    way.el.hidden = !band; dir.el.hidden = !band || f.way !== 'over'; hem.el.hidden = band || isLabel;
    each.el.hidden = !band || f.way === 'over'; nums.count.el.hidden = !band;
    const holes = f.way === 'over' && band ? c.finishes.state(f.id)?.result?.grooves ?? 0 : 0;
    groove.el.hidden = !holes || own; groove.set(f.groove);
    nums.margin.el.hidden = !line || own || f.count < 2 || (holes > 0 && f.groove); nums.angle.el.hidden = !band || f.way !== 'bore';
    nums.ease.el.hidden = band || isLabel; nums.hemAt.el.hidden = band || isLabel || f.hem !== 'height';
    nums.width.el.hidden = f.kind === 'cover'; nums.thickness.el.hidden = isLabel; nums.overlap.el.hidden = !band; free.el.hidden = !line;
    scopeNote.textContent = band && f.way !== 'over' ? (f.scope === 'all' ? '台・蓋・角棒には巻かず、製品だけに掛けます。' : '') : f.scope === 'pick' ? `${f.targets.length} 個に掛けています。別の物を選んで「選んだ物」を押すと変わります。` : '';
    placeBox.hidden = !own;
    if (places.length !== (own ? f.count : 0)) {
      places = own ? f.places.map((_, i) => new NumberField({ key: `place${i}`, label: `${i + 1} 本目`, unit: 'mm', min: 0, max: 100000, onInput: (v) => { const x = current(); if (x) patch({ places: x.places.map((o, j) => (j === i ? v : o)) }, `place${i}`); } })) : [];
      placeBox.replaceChildren(...places.map((x) => x.el));
    }
    places.forEach((x, i) => x.set(f.places[i]));
    const from = f.way === 'girth' ? '下（左・奥）' : f.dir === 'x' ? '奥' : f.dir === 'z' ? '左' : '左・奥';
    const room = c.finishes.state(f.id)?.result?.room;
    free.set(own, null, own ? `1 本ずつ位置を決める（${from}の端から${room ? `・全長 ${mm(room)}` : ''}）` : '1 本ずつ位置を決める');
    showResult(f);
  };
  for (const t of ['project', 'selection'] as const) store.on(t, refresh);
  c.finishes.onResult(refresh);
  refresh();
  return { id: 'finish', icon: 'fa-link', label: '仕上げ', title: 'バンド・ビニール・ラベル', el: h('div', {}, h('div', { class: 'actions' }, ...adds), why, tabs, result, grooveBox, editor), onOpen: refresh };
}
