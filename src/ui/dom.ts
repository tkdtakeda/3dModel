/** 小さな DOM 部品。文字は必ず textContent で入れる（HTML としては解釈しない）。 */
type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'style') el.style.cssText = String(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  el.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return el;
}

export const icon = (name: string, extra = ''): HTMLElement => h('i', { class: `fa-solid ${name} ${extra}`, 'aria-hidden': 'true' });

export function button(label: string, ic: string, onclick: () => void, cls = 'btn', title = ''): HTMLButtonElement {
  return h('button', { type: 'button', class: cls, onclick, title: title || undefined }, icon(ic), h('span', {}, label));
}

/** 押せる・押せないを、理由つきで切り替える */
export function setEnabled(b: HTMLButtonElement, reason: string | null): void {
  b.disabled = reason !== null;
  b.title = reason ?? '';
}

const SVG = 'http://www.w3.org/2000/svg';
export function s(tag: string, attrs: Record<string, string | number> = {}, ...children: Node[]): SVGElement {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
}

/** 反映されたことを、その場の短い動きで知らせる */
export function flash(el: Element): void {
  el.classList.remove('flash');
  void (el as HTMLElement).offsetWidth;
  el.classList.add('flash');
}

/** 画面に出す長さ。小数 1 桁まで。 */
export const mm = (v: number): string => (Math.round(v * 10) / 10).toLocaleString('ja-JP');
