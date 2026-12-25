/**
 * バンドを通す溝。上蓋と枕木を、断面の絵と同じ上下に並べる。
 * 入り切り → 幅 → 深さ、の順にだけ触ればよく、溝の位置と切る材は自動で決まる。
 */
import type { Context } from '../app/context';
import type { Deck } from '../core/types';
import { grooveFlags, grooveLayer } from '../ops/decks';
import { button, h, icon } from './dom';
import { NumberField, RangeField, Toggle } from './fields';

type Side = Deck['place'];
const NS = 'http://www.w3.org/2000/svg';
const WORDS: Record<Side, { title: string; none: string }> = {
  top: { title: '上蓋の溝', none: '桟のある蓋を当てると、溝を付けられます。' },
  under: { title: '枕木の溝', none: '手作りの台を敷くと、枕木に溝を付けられます。' },
};

/** 材の切り口。溝とバンドを、実際の比率で描く。 */
function picture(side: Side, w: number, t: number, groove: number, depth: number): SVGSVGElement {
  const k = Math.min(72 / w, 44 / t), [W, H, G, D] = [w * k, t * k, groove * k, depth * k];
  const [x, y] = [(84 - W) / 2, (56 - H) / 2], up = side === 'top';
  const line = (yy: number): string => (groove ? `H${x + (W - G) / 2} v${up ? D : -D} H${x + (W + G) / 2} V${yy}` : '');
  // 溝のある面だけ、くぼませて一周する
  const d = up ? `M${x} ${y} ${line(y)} H${x + W} V${y + H} H${x} Z` : `M${x} ${y + H} ${line(y + H)} H${x + W} V${y} H${x} Z`;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 84 56');
  svg.setAttribute('class', 'groove-pic');
  svg.setAttribute('aria-hidden', 'true');
  const add = (tag: string, a: Record<string, string | number>): void => { const e = document.createElementNS(NS, tag); Object.entries(a).forEach(([n, v]) => e.setAttribute(n, String(v))); svg.append(e); };
  add('path', { d, class: 'groove-wood' });
  if (groove) {
    const bw = Math.min(G * 0.7, 15.5 * k), bh = 2.4;
    add('rect', { x: x + (W - bw) / 2, y: up ? y + D - bh : y + H - D, width: bw, height: bh, class: 'groove-band' });
  }
  return svg;
}

export function grooveForm(c: Context): { el: HTMLElement; update: () => void } {
  const rows = (['top', 'under'] as const).map((side) => {
    const pic = h('div', { class: 'groove-box' });
    const note = h('p', { class: 'tip' });
    const onError = (m: string | null): void => { problem.hidden = !m; problem.replaceChildren(icon('fa-circle-xmark'), h('span', {}, m ?? '')); };
    const problem = h('div', { class: 'note error', hidden: true });
    const set = (p: { groove?: number; grooveDepth?: number }, merge = ''): void => c.actions.setGroove(side, p, onError, merge);
    const pair = (key: 'groove' | 'grooveDepth', label: string) => {
      const num = new NumberField({ key: `${side}-${key}`, label, unit: 'mm', min: 1, max: 1000, onInput: (v) => set({ [key]: v }, key) });
      const bar = new RangeField(`${side}-${key}-bar`, '', 1, 100, (v) => set({ [key]: v }, key), 1);
      bar.el.querySelector('input')!.setAttribute('aria-label', `${WORDS[side].title}の${label}`);
      return { el: h('div', { class: 'groove-pair' }, num.el, bar.el), show: (v: number, max: number) => { num.set(v); bar.limit(max); bar.set(v); } };
    };
    const width = pair('groove', '幅'), depth = pair('grooveDepth', '深さ');
    const sizes = h('div', { class: 'grid2' }, width.el, depth.el);
    const sw = new Toggle(WORDS[side].title, (v) => set({ groove: v ? 30 : 0 }));
    const make = side === 'top' ? button('桟のある蓋を当てる', 'fa-layer-group', () => void c.actions.addDeckTo('octagon-lid'), 'btn small') : null;
    // どの材に切るか：ふだんはバンドに合わせ、絵を押せば 1 本ずつ変えられる
    const auto = new Toggle('バンドが通る所だけに付ける', (v) => c.actions.setGroove(side, v ? { grooveAuto: true } : { grooveAuto: false, grooveAt: [] }, onError));
    const which = h('label', { class: 'mini' }), bars = h('div', { class: 'groove-bars', role: 'group' });
    const choose = h('div', {}, auto.el, which, bars);
    const el = h('div', { class: 'groove', 'data-groove': side }, h('div', { class: 'groove-head' }, pic, h('div', {}, sw.el, note, make)), sizes, choose, problem);
    const update = (): void => {
      const deck = c.actions.grooveDecks(side)[0], l = deck && grooveLayer(deck);
      const ok = l?.section === 'box';
      sw.el.hidden = !ok; note.hidden = ok; if (make) make.hidden = ok || !c.actions.hasLoad;
      note.textContent = `${WORDS[side].title}：${WORDS[side].none}`;
      sizes.hidden = choose.hidden = !ok || !l.groove; pic.hidden = !ok;
      if (!ok || !l) return;
      const w = l.widths.length === l.count ? Math.min(...l.widths) : l.width;
      sw.set(l.groove > 0);
      pic.replaceChildren(picture(side, w, l.height, l.groove, l.grooveDepth));
      if (!l.groove) return;
      width.show(l.groove, Math.floor(w * 0.8));
      depth.show(l.grooveDepth, Math.floor(l.height * 0.8));
      auto.set(l.grooveAuto);
      which.textContent = `溝のある${l.name}（${l.dir === 'z' ? '左' : '奥'}から。押すと 1 本ずつ変えられます）`;
      bars.setAttribute('aria-label', which.textContent);
      const focused = [...bars.children].indexOf(document.activeElement as Element);
      bars.replaceChildren(...grooveFlags(l).map((on, i) => h('button', { type: 'button', class: `groove-bar ${on ? 'on' : ''}`, 'aria-pressed': String(on), title: on ? '押すと溝をやめます' : '押すと溝を付けます', 'aria-label': `${i + 1} 本目`, onclick: () => c.actions.toggleGroove(side, i, onError) }, picture(side, w, l.height, on ? l.groove : 0, l.grooveDepth))));
      (bars.children[focused] as HTMLElement | undefined)?.focus();
    };
    return { el, update };
  });
  return {
    el: h('div', { 'data-form': '' }, ...rows.map((r) => r.el), h('p', { class: 'tip' }, '位置は、バンドがまっすぐ通るように自動でそろえます。')),
    update: () => rows.forEach((r) => r.update()),
  };
}
