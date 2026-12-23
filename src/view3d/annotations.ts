/** 3D の上に重ねる寸法・目印。文字は HTML で描き、どの向きからでも読めるようにする。 */
import * as THREE from 'three';
import { boundsOf, type Box } from '../core/geometry';
import type { Store } from '../core/store';
import type { Vec3 } from '../core/types';
import { h, mm } from '../ui/dom';
import type { Stage } from './scene';

const V = (v: Vec3): THREE.Vector3 => new THREE.Vector3(...v);

interface Label { at: THREE.Vector3; el: HTMLElement }

/** 線と文字札のひとまとまり */
class Marks {
  private readonly lines: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private labels: Label[] = [];
  private pts: number[] = [];

  constructor(private readonly stage: Stage, private readonly host: HTMLElement, color: number, private readonly cls: string) {
    this.lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }));
    this.lines.renderOrder = 10;
    this.lines.frustumCulled = false;
    stage.scene.add(this.lines);
  }
  begin(): void { this.pts = []; this.labels.forEach((l) => l.el.remove()); this.labels = []; }
  line(a: THREE.Vector3, b: THREE.Vector3): void { this.pts.push(...a.toArray(), ...b.toArray()); }
  dim(a: THREE.Vector3, b: THREE.Vector3, tick: THREE.Vector3, text: string): void {
    this.line(a, b);
    for (const p of [a, b]) this.line(p.clone().add(tick), p.clone().sub(tick));
    this.label(a.clone().lerp(b, 0.5), text);
  }
  label(at: THREE.Vector3, text: string): void {
    const el = h('div', { class: `tag ${this.cls}` }, text);
    this.host.append(el);
    this.labels.push({ at, el });
  }
  /** 画像に写すための札 */
  tags(): { at: THREE.Vector3; text: string; color: string }[] {
    const color = `#${this.lines.material.color.getHexString()}`;
    return this.labels.map((l) => ({ at: l.at, text: l.el.textContent ?? '', color }));
  }
  end(): void {
    this.lines.geometry.dispose();
    this.lines.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(this.pts, 3));
    this.stage.render();
  }
  place(): void {
    for (const { at, el } of this.labels) {
      const p = this.stage.project(at);
      el.style.transform = `translate(-50%,-50%) translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px)`;
      el.style.visibility = p.visible ? 'visible' : 'hidden';
    }
  }
}

export class Annotations {
  private readonly size: Marks;
  private readonly guide: Marks;
  private readonly measured: Marks;
  private readonly draft: Marks;
  private quadrant = '';

  constructor(private readonly stage: Stage, host: HTMLElement, private readonly store: Store) {
    this.size = new Marks(stage, host, 0x1f5f99, 'tag-size');
    this.guide = new Marks(stage, host, 0xd97706, 'tag-guide');
    this.measured = new Marks(stage, host, 0x0f766e, 'tag-measure');
    this.draft = new Marks(stage, host, 0x0f766e, 'tag-measure');
    const redraw = (): void => { this.drawSize(); this.drawMeasures(); };
    for (const t of ['project', 'selection', 'view'] as const) store.on(t, redraw);
    stage.onRender(() => {
      if (this.quadrantKey() !== this.quadrant) this.drawSize();
      for (const m of [this.size, this.guide, this.measured, this.draft]) m.place();
    });
  }

  tags(): ReturnType<Marks['tags']> { return [...this.size.tags(), ...this.measured.tags()]; }

  private quadrantKey(): string {
    const d = this.stage.camera.position.clone().sub(this.stage.controls.target);
    return `${d.x >= 0}${d.z >= 0}`;
  }

  /** 選んだ部品（なければ全体）の幅・奥行・高さ。カメラに近い側の辺に出す。 */
  private drawSize(): void {
    this.quadrant = this.quadrantKey();
    this.size.begin();
    const chosen = this.store.selected.filter((p) => !p.hidden);
    const parts = chosen.length ? chosen : this.store.project.parts.filter((p) => !p.hidden);
    // 手順の途中の姿では、全体の寸法は出さない
    const b = this.store.view.dims && !this.store.view.focus ? boundsOf(parts) : null;
    if (b) this.box(b, chosen.length ? '' : '全体 ');
    this.size.end();
  }

  private box(b: Box, prefix: string): void {
    const s = [0, 1, 2].map((k) => b.max[k] - b.min[k]);
    const off = Math.max(...s) * 0.07;
    const t = off * 0.25;
    const [right, near] = [this.quadrant.startsWith('true'), this.quadrant.endsWith('true')];
    const x = right ? b.max[0] + off : b.min[0] - off;
    const z = near ? b.max[2] + off : b.min[2] - off;
    // 高さは、幅・奥行の線とぶつからない側の角へ
    const hx = right ? b.min[0] - off : b.max[0] + off;
    this.size.dim(V([b.min[0], b.min[1], z]), V([b.max[0], b.min[1], z]), V([0, 0, t]), `${prefix}幅 ${mm(s[0])}`);
    this.size.dim(V([x, b.min[1], b.min[2]]), V([x, b.min[1], b.max[2]]), V([t, 0, 0]), `奥行 ${mm(s[2])}`);
    this.size.dim(V([hx, b.min[1], near ? b.max[2] : b.min[2]]), V([hx, b.max[1], near ? b.max[2] : b.min[2]]), V([t, 0, 0]), `高さ ${mm(s[1])}`);
  }

  private drawMeasures(): void {
    this.measured.begin();
    for (const m of this.store.view.focus ? [] : this.store.project.measures) this.measure(this.measured, V(m.a), V(m.b));
    this.measured.end();
  }
  private measure(to: Marks, a: THREE.Vector3, b: THREE.Vector3): void {
    const d = b.clone().sub(a);
    const len = d.length();
    const tick = d.cross(Math.abs(d.y) > len * 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize().multiplyScalar(len * 0.02);
    to.dim(a, b, tick, `${mm(len)} mm`);
  }

  showDraft(point: Vec3 | null, from: Vec3 | null): void {
    this.draft.begin();
    if (point) {
      const p = V(point), r = this.stage.mmPerPixel(p) * 7;
      for (const e of [[r, 0, 0], [0, r, 0], [0, 0, r]] as Vec3[]) this.draft.line(p.clone().add(V(e)), p.clone().sub(V(e)));
      if (from && V(from).distanceTo(p) > 0.05) this.measure(this.draft, V(from), p);
    }
    this.draft.end();
  }

  /** 吸着したときの補助線 */
  showGuides(lines: { a: Vec3; b: Vec3; text: string }[]): void {
    this.guide.begin();
    for (const l of lines) { this.guide.line(V(l.a), V(l.b)); if (l.text) this.guide.label(V(l.b), l.text); }
    this.guide.end();
  }
}
