/** 図面の画面。左の 3D を変えると、開いたときに必ず最新の内容で作り直す。 */
import type { Context } from '../app/context';
import { backend, latestOnly } from '../core/backend';
import { today, type Drawing, type DrawingOptions, type Page, type Project } from '../core/types';
import { button, h, icon, s } from '../ui/dom';
import { Segment, TextField, Toggle, section } from '../ui/fields';
import { PanZoom } from '../ui/panzoom';
import { rasterize, renderPage, stackPages, svgBase64 } from './render';

/** 画面に並べるときの、紙と紙の間 */
const PAGE_GAP = 8;
/** 3D 画像の細かさ（300 dpi 相当） */
const PX_PER_MM = 300 / 25.4;

export class DrawingView {
  readonly el: HTMLElement;
  private readonly sheet = s('svg', { class: 'sheet' }) as SVGSVGElement;
  private readonly zoom = new PanZoom(this.sheet, true);
  private readonly message = h('div', { class: 'stage-message' });
  private readonly notes = h('div');
  private options: DrawingOptions;
  private current: { pages: SVGSVGElement[]; size: Page } | null = null;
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
    this.options = { style: saved.style === 'picture' ? 'picture' : 'drawing', materials: saved.materials ?? true, paper: saved.paper === 'A3' ? 'A3' : 'A4', showWrap: saved.showWrap ?? true, hiddenLines: saved.hiddenLines ?? false, reveal: saved.reveal ?? true, date: today() };
    const set = (o: Partial<DrawingOptions>): void => {
      this.options = { ...this.options, ...o };
      localStorage.setItem('drawing', JSON.stringify(this.options));
      sync();
      this.refresh();
    };
    const paper = new Segment<'A4' | 'A3'>('用紙（横）', [{ value: 'A4', label: 'A4' }, { value: 'A3', label: 'A3' }], (v) => set({ paper: v }));
    const style = new Segment<DrawingOptions['style']>('出すもの', [{ value: 'drawing', label: '寸法の図面', icon: 'fa-compass-drafting' }, { value: 'picture', label: '3D 画像と一覧', icon: 'fa-image' }], (v) => set({ style: v }));
    const materials = new Toggle('使用資材の一覧を載せる', (v) => set({ materials: v }));
    const looks = h('div');
    const seen = h('p', { class: 'tip' }, '3D 画面で見えている向き・大きさのまま写ります。変えるときは「3D」に戻って向きを合わせてください。');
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
        section('dw-look', '見せ方', true, style.el, paper.el, materials.el, looks, seen),
        section('dw-title', '右下の欄に書くこと', true, name.el, fields.drawingNo.el, fields.author.el, fields.note.el),
        section('dw-out', 'ほかの出し方', true, h('div', { class: 'actions' },
          button('印刷', 'fa-print', () => this.print(), 'tile'),
          button('画像 (PNG)', 'fa-image', () => void this.save('png'), 'tile'),
          button('SVG', 'fa-bezier-curve', () => void this.save('svg'), 'tile', '線のまま拡大できる形式。Office にも貼れます')))));
    looks.append(wrap.el, reveal.el, hidden.el);
    this.el = h('div', { class: 'view drawing-view', hidden: true }, h('div', { class: 'sheet-host' }, this.sheet as unknown as Node, this.message,
      h('div', { class: 'view-tools' }, button('全体', 'fa-expand', () => this.fit(), 'tool'))), side);
    const sync = (): void => {
      style.set(this.options.style);
      materials.set(this.options.materials);
      looks.hidden = this.options.style === 'picture';
      seen.hidden = !looks.hidden;
      paper.set(this.options.paper);
      wrap.set(this.options.showWrap, store.project.wraps.length ? null : '包紙がまだありません');
      reveal.set(this.options.reveal, !this.options.showWrap ? '「包んだ姿で描く」を入れると選べます' : c.actions.showingInside ? null : '「包む」の「中身を見せる」で見せ方を選ぶと使えます');
      hidden.set(this.options.hiddenLines);
      name.set(store.project.name);
      for (const k of ['drawingNo', 'author', 'note'] as const) fields[k].set(store.project.meta[k]);
    };
    const refresh = (): void => { sync(); if (store.mode === 'drawing') this.refresh(); };
    store.on('project', refresh);
    // 3D 画像には包紙も写るので、包紙の計算が終わったら撮り直す
    c.wraps.onResult(() => { if (this.options.style === 'picture') refresh(); });
    store.on('mode', () => { this.el.hidden = store.mode !== 'drawing'; refresh(); });
    sync();
  }

  private refresh(): void { this.redraw({ project: this.c.store.project, options: { ...this.options, date: today() } }); }
  private fit(): void { if (this.current) this.zoom.fit(this.current.size.width, this.current.size.height); }

  /** 3D 画面の今の姿を写す。選択中の色が写らないよう、その間だけ選択を外す。 */
  private shoot(w: number, ht: number): string {
    const { store, stage, notes } = this.c;
    const kept = store.selection;
    store.select([]);
    try { return stage.capture(Math.round(w * PX_PER_MM), Math.round(ht * PX_PER_MM), notes.tags()); } finally { store.select(kept); }
  }

  private show(data: Drawing): void {
    // 計算中に 3D へ戻っていたら何もしない（撮影で選択が動き、入力の邪魔になるため）
    if (this.c.store.mode !== 'drawing') return;
    const pages = data.pages.map((p) => {
      const at = p.items.find((i) => i.t === 'image');
      return renderPage(p, at && this.shoot(at.w, at.h));
    });
    const size = data.pages[0];
    this.current = { pages, size };
    this.message.hidden = true;
    const all = stackPages(pages, size, PAGE_GAP);
    this.sheet.replaceChildren(...all.childNodes);
    this.sheet.setAttribute('font-family', all.getAttribute('font-family') ?? '');
    const key = `${size.width}`;
    if (key !== this.fitted) { this.fitted = key; this.fit(); }
    const note = (tone: string, ic: string, t: string): HTMLElement => h('div', { class: `note ${tone}` }, icon(ic), h('span', {}, t));
    this.notes.replaceChildren(...(pages.length > 1 ? [note('info', 'fa-copy', `${pages.length} 枚になります。続きは 1 枚目の下にあります`)] : []),
      ...data.warnings.map((w) => note('warn', 'fa-triangle-exclamation', `注意：${w}`)));
  }

  async save(format: 'pdf' | 'png' | 'svg'): Promise<void> {
    const cur = this.current;
    if (!cur) return;
    try {
      let data: string[], px: [number, number] = [0, 0];
      if (format === 'pdf') {
        data = [];
        for (const p of cur.pages) { const r = await rasterize(p, 'image/jpeg'); data.push(r.data); px = r.px; }
      } else {
        const one = stackPages(cur.pages, cur.size);
        if (format === 'svg') data = [await svgBase64(one)];
        else { const r = await rasterize(one, 'image/png'); data = [r.data]; px = r.px; }
      }
      const path = await backend.exportDrawing({ format, name: this.c.store.project.name, data, px, paper: [cur.size.width, cur.size.height] });
      if (path) this.c.toasts.show('ok', `保存しました：${path}`);
    } catch (e) { this.c.actions.fail(e); }
  }

  private print(): void {
    if (!this.current) return;
    const pages = this.current.pages.map((p) => h('div', { class: 'print-page' }, p.cloneNode(true)));
    const style = h('style', {}, `@page{size:${this.options.paper} landscape;margin:0}`);
    document.body.append(...pages, style);
    addEventListener('afterprint', () => { pages.forEach((p) => p.remove()); style.remove(); }, { once: true });
    window.print();
  }
}
