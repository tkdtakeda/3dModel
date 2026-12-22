/** SVG の拡大と移動（ホイール・右ドラッグ・中ドラッグ）。図面となぞりで共用する。 */
export class PanZoom {
  private box = { x: 0, y: 0, w: 1, h: 1 };
  private home = { x: 0, y: 0, w: 1, h: 1 };
  onChange: () => void = () => {};

  constructor(private readonly svg: SVGSVGElement, leftDrag: boolean) {
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const p = this.point(e);
      const k = Math.min(Math.max(Math.exp(e.deltaY * 0.0015), 0.5), 2);
      const w = this.box.w * k;
      if (w > this.home.w * 4 || w < this.home.w / 60) return;
      this.box = { x: p[0] - (p[0] - this.box.x) * k, y: p[1] - (p[1] - this.box.y) * k, w, h: this.box.h * k };
      this.apply();
    }, { passive: false });
    svg.addEventListener('contextmenu', (e) => e.preventDefault());
    svg.addEventListener('pointerdown', (e) => {
      if (e.button === 0 && !leftDrag) return;
      svg.setPointerCapture(e.pointerId);
      const u = this.unit;
      const from = { ...this.box };
      const move = (m: PointerEvent): void => {
        this.box = { ...from, x: from.x - (m.clientX - e.clientX) * u, y: from.y - (m.clientY - e.clientY) * u };
        this.apply();
      };
      const up = (): void => { svg.removeEventListener('pointermove', move); svg.removeEventListener('pointerup', up); };
      svg.addEventListener('pointermove', move);
      svg.addEventListener('pointerup', up);
    });
    new ResizeObserver(() => this.onChange()).observe(svg);
  }
  fit(w: number, h: number, pad = 0.03): void {
    this.home = this.box = { x: -w * pad, y: -h * pad, w: w * (1 + pad * 2), h: h * (1 + pad * 2) };
    this.apply();
  }
  private apply(): void {
    const { x, y, w, h } = this.box;
    this.svg.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
    this.onChange();
  }
  /** 画面の 1px が図の単位でいくつか */
  get unit(): number {
    return Math.max(this.box.w / Math.max(this.svg.clientWidth, 1), this.box.h / Math.max(this.svg.clientHeight, 1));
  }
  point(e: { clientX: number; clientY: number }): [number, number] {
    const m = this.svg.getScreenCTM();
    if (!m) return [0, 0];
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return [p.x, p.y];
  }
}
