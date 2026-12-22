/** 図面の画面。左の 3D を変えると、開いたときに必ず最新の内容で作り直す。 */
import type { Context } from '../app/context';
import { backend, latestOnly } from '../core/backend';
import type { Drawing, DrawingOptions, Project } from '../core/types';
import { button, h, icon, s } from '../ui/dom';
import { Segment, TextField, Toggle, section } from '../ui/fields';
import { PanZoom } from '../ui/panzoom';
import { rasterize, renderDrawing, svgBase64 } from './render';

const today = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export class DrawingView {
  readonly el: HTMLElement;
  private readonly sheet = s('svg', { class: 'sheet' }) as SVGSVGElement;
  private readonly zoom = new PanZoom(this.sheet, true);
  private readonly message = h('div', { class: 'stage-message' });
  private readonly notes = h('div');
  private options: DrawingOptions;
  private current: { svg: SVGSVGElement; data: Drawing } | null = null;
  private fitted = '';
  private readonly redraw = latestOnly(
    (a: { project: Project; options: DrawingOptions }) => backend.core<Drawing>('drawing', a),
    (d) => this.show(d),
    (e) => {
      this.current = null;
      this.sheet.replaceChildren();
      this.message.replaceChildren(icon('fa-circle-info'), h('b', {}, e.message));
      this.message.hidden = false;
    },
  );

  constructor(private readonly c: Context) {
    const saved = JSON.parse(localStorage.getItem('drawing') ?? '{}') as Partial<DrawingOptions>;
    this.options = { paper: saved.paper === 'A3' ? 'A3' : 'A4', showWrap: saved.showWrap ?? true, hiddenLines: saved.hiddenLines ?? false, reveal: saved.reveal ?? true, date: today() };
    const set = (o: Partial<DrawingOptions>): void => {
      this.options = { ...this.options, ...o };
      localStorage.setItem('drawing', JSON.stringify(this.options));
      sync();
      this.refresh();
    };
    const paper = new Segment<'A4' | 'A3'>('用紙（横）', [{ value: 'A4', label: 'A4' }, { value: 'A3', label: 'A3' }], (v) => set({ paper: v }));
    const wrap = new Toggle('包んだ姿で描く', (v) => set({ showWrap: v }));
    const reveal = new Toggle('立体図で中身を見せる', (v) => set({ reveal: v }));
    const hidden = new Toggle('かくれ線（点線）も描く', (v) => set({ hiddenLines: v }));
    const { store } = c;
    const meta = (key: 'drawingNo' | 'author' | 'note', label: string): TextField =>
      new TextField(label, (v) => store.commit({ ...store.project, meta: { ...store.project.meta, [key]: v } }, `meta:${key}`));
    const name = new TextField('品名', (v) => store.commit({ ...store.project, name: v || '無題' }, 'name'));
    const fields = { drawingNo: meta('drawingNo', '図番'), author: meta('author', '作成者'), note: meta('note', '備考') };
    const side = h('aside', { class: 'side', 'data-form': '' }, h('header', { class: 'panel-head' }, h('h2', {}, '図面の設定')),
      h('div', { class: 'panel-body' }, this.notes,
        section('dw-look', '見せ方', true, paper.el, wrap.el, reveal.el, hidden.el),
        section('dw-title', '右下の欄に書くこと', true, name.el, fields.drawingNo.el, fields.author.el, fields.note.el),
        section('dw-out', 'ほかの出し方', true, h('div', { class: 'actions' },
          button('印刷', 'fa-print', () => this.print(), 'tile'),
          button('画像 (PNG)', 'fa-image', () => void this.save('png'), 'tile'),
          button('SVG', 'fa-bezier-curve', () => void this.save('svg'), 'tile', '線のまま拡大できる形式。Office にも貼れます')))));
    this.el = h('div', { class: 'view drawing-view', hidden: true }, h('div', { class: 'sheet-host' }, this.sheet as unknown as Node, this.message,
      h('div', { class: 'view-tools' }, button('全体', 'fa-expand', () => this.fit(), 'tool'))), side);
    const sync = (): void => {
      paper.set(this.options.paper);
      wrap.set(this.options.showWrap, store.project.wraps.length ? null : '包紙がまだありません');
      reveal.set(this.options.reveal, !this.options.showWrap ? '「包んだ姿で描く」を入れると選べます' : c.actions.showingInside ? null : '「包む」の「中身を見せる」で見せ方を選ぶと使えます');
      hidden.set(this.options.hiddenLines);
      name.set(store.project.name);
      for (const k of ['drawingNo', 'author', 'note'] as const) fields[k].set(store.project.meta[k]);
    };
    const refresh = (): void => { sync(); if (store.mode === 'drawing') this.refresh(); };
    store.on('project', refresh);
    store.on('mode', () => { this.el.hidden = store.mode !== 'drawing'; refresh(); });
    sync();
  }

  private refresh(): void { this.redraw({ project: this.c.store.project, options: { ...this.options, date: today() } }); }
  private fit(): void { if (this.current) this.zoom.fit(this.current.data.width, this.current.data.height); }

  private show(data: Drawing): void {
    const svg = renderDrawing(data);
    this.current = { svg, data };
    this.message.hidden = true;
    this.sheet.replaceChildren(...[...svg.cloneNode(true).childNodes]);
    this.sheet.setAttribute('font-family', svg.getAttribute('font-family') ?? '');
    const size = `${data.width}`;
    if (size !== this.fitted) { this.fitted = size; this.fit(); }
    this.notes.replaceChildren(...data.warnings.map((w) => h('div', { class: 'note warn' }, icon('fa-triangle-exclamation'), h('span', {}, `注意：${w}`))));
  }

  async save(format: 'pdf' | 'png' | 'svg'): Promise<void> {
    const cur = this.current;
    if (!cur) return;
    try {
      const { data, px } = format === 'svg' ? { data: await svgBase64(cur.svg), px: [0, 0] as [number, number] } : await rasterize(cur.svg, cur.data, format === 'pdf' ? 'image/jpeg' : 'image/png');
      const path = await backend.exportDrawing({ format, name: this.c.store.project.name, data, px, paper: [cur.data.width, cur.data.height] });
      if (path) this.c.toasts.show('ok', `図面を保存しました：${path}`);
    } catch (e) { this.c.actions.fail(e); }
  }

  private print(): void {
    if (!this.current) return;
    const page = h('div', { class: 'print-page' }, this.current.svg.cloneNode(true));
    const style = h('style', {}, `@page{size:${this.options.paper} landscape;margin:0}`);
    document.body.append(page, style);
    addEventListener('afterprint', () => { page.remove(); style.remove(); }, { once: true });
    window.print();
  }
}
