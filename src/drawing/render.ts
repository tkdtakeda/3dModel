/** Rust が決めた図形を SVG にする。印刷・保存でも同じものを使う。 */
import type { Drawing } from '../core/types';
import { s } from '../ui/dom';

const INK = '#1b2733';
const DIM = '#1f5f99';
const STROKES: Record<string, { stroke: string; w: number; dash?: string }> = {
  visible: { stroke: INK, w: 0.35 }, hidden: { stroke: '#8794a0', w: 0.16, dash: '1.6 1' }, dim: { stroke: DIM, w: 0.15 },
  center: { stroke: '#b45309', w: 0.13, dash: '4 1 0.8 1' }, frame: { stroke: INK, w: 0.4 }, thin: { stroke: INK, w: 0.15 }, dot: { stroke: DIM, w: 0.1 },
};
const FONT = '"Yu Gothic UI","Yu Gothic","Meiryo","Noto Sans CJK JP",sans-serif';
const n = (v: number): string => String(Math.round(v * 1000) / 1000);

export function renderDrawing(d: Drawing): SVGSVGElement {
  const svg = s('svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: `0 0 ${d.width} ${d.height}`, width: `${d.width}mm`, height: `${d.height}mm`, 'font-family': FONT }) as SVGSVGElement;
  svg.append(s('rect', { x: 0, y: 0, width: d.width, height: d.height, fill: '#fff' }));
  // 線は種類ごとに 1 本のパスにまとめる（数千本でも軽く動く）
  const paths = new Map<string, string[]>();
  let arrows = '';
  const rest: SVGElement[] = [];
  for (const i of d.items) {
    if (i.t === 'line') {
      const list = paths.get(i.c) ?? [];
      list.push(`M${n(i.p[0])} ${n(i.p[1])}L${n(i.p[2])} ${n(i.p[3])}`);
      paths.set(i.c, list);
    } else if (i.t === 'arrow') arrows += `M${n(i.p[0])} ${n(i.p[1])}L${n(i.p[2])} ${n(i.p[3])}L${n(i.p[4])} ${n(i.p[5])}Z`;
    else if (i.t === 'circle') {
      const st = STROKES[i.c];
      rest.push(s('circle', { cx: n(i.x), cy: n(i.y), r: n(i.r), fill: i.c === 'dot' ? st.stroke : '#fff', stroke: st.stroke, 'stroke-width': st.w }));
    } else {
      const t = s('text', { x: n(i.x), y: n(i.y), 'font-size': i.size, 'text-anchor': i.anchor, fill: INK, ...(i.bold ? { 'font-weight': 700 } : {}), ...(i.rot ? { transform: `rotate(${n(i.rot)} ${n(i.x)} ${n(i.y)})` } : {}) });
      t.textContent = i.s;
      rest.push(t);
    }
  }
  for (const c of ['hidden', 'center', 'dim', 'thin', 'frame', 'visible']) {
    const st = STROKES[c], list = paths.get(c);
    if (list) svg.append(s('path', { d: list.join(''), fill: 'none', stroke: st.stroke, 'stroke-width': st.w, 'stroke-linecap': 'round', ...(st.dash ? { 'stroke-dasharray': st.dash } : {}) }));
  }
  if (arrows) svg.append(s('path', { d: arrows, fill: DIM }));
  svg.append(...rest);
  return svg;
}

const base64 = async (b: Blob): Promise<string> => new Promise((ok, ng) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1]);
  r.onerror = () => ng(new Error('図面を変換できませんでした'));
  r.readAsDataURL(b);
});

export function svgText(svg: SVGSVGElement): string { return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(svg)}`; }
export const svgBase64 = (svg: SVGSVGElement): Promise<string> => base64(new Blob([svgText(svg)]));

const DPI = 300;
export async function rasterize(svg: SVGSVGElement, d: Drawing, type: 'image/png' | 'image/jpeg'): Promise<{ data: string; px: [number, number] }> {
  const px: [number, number] = [Math.round((d.width / 25.4) * DPI), Math.round((d.height / 25.4) * DPI)];
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute('width', String(px[0]));
  copy.setAttribute('height', String(px[1]));
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText(copy))}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = px;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('図面の画像を作れませんでした');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, ...px);
  g.drawImage(img, 0, 0, ...px);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, type, 0.93));
  if (!blob) throw new Error('図面の画像を作れませんでした');
  return { data: await base64(blob), px };
}
