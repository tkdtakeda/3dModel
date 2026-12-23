/** ⋮ メニュー。めったに使わない操作と、危ない操作を入れる。 */
import { h, icon } from './dom';

export interface MenuItem { icon: string; label: string; run: () => void }

export function menuButton(label: string, items: MenuItem[], ic = 'fa-ellipsis-vertical'): HTMLElement {
  const list = h('div', { class: 'menu', role: 'menu', hidden: true });
  const btn = h('button', { type: 'button', class: 'icon-btn', title: label, 'aria-label': label, 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, icon(ic));
  const wrap = h('div', { class: 'menu-wrap' }, btn, list);
  const show = (open: boolean): void => {
    list.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (open) (list.firstElementChild as HTMLElement).focus();
  };
  list.append(...items.map((i) => h('button', { type: 'button', role: 'menuitem', onclick: () => { show(false); i.run(); } }, icon(i.icon), h('span', {}, i.label))));
  btn.addEventListener('click', () => show(!!list.hidden));
  document.addEventListener('pointerdown', (e) => { if (!wrap.contains(e.target as Node)) show(false); });
  wrap.addEventListener('keydown', (e) => {
    const all = [...list.children] as HTMLElement[];
    const i = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape' && !list.hidden) { e.stopPropagation(); show(false); btn.focus(); }
    if (e.key === 'ArrowDown') { e.preventDefault(); all[(i + 1) % all.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); all[(i - 1 + all.length) % all.length].focus(); }
  });
  return wrap;
}
