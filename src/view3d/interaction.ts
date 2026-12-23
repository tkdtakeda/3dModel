/** 3D 画面でのマウス操作：選ぶ・動かす・相手を選ぶ・はかる。 */
import * as THREE from 'three';
import { boundsOf, place } from '../core/geometry';
import type { Store } from '../core/store';
import type { Part, Project, Vec3 } from '../core/types';
import { moveAndDrop, partById, withGroups, withRiders } from '../ops/parts';
import type { Annotations } from './annotations';
import type { PartsLayer } from './layers';
import { visibleBounds } from './layers';
import type { Stage } from './scene';
import { snapAxis } from './snap';

const CLICK_PX = 4;
const SNAP_PX = 10;
const MEASURE_PX = 14;
/** 吸着しないときの刻み */
const STEP = 10;

export type MeasureAxis = 'free' | 'x' | 'y' | 'z';

interface Drag { ids: Set<string>; base: Project; plane: THREE.Plane; from: THREE.Vector3; box: { min: Vec3; max: Vec3 } }

export class Interaction {
  private down: { x: number; y: number; id: string | null; button: number; multi: boolean } | null = null;
  private drag: Drag | null = null;
  private picking: { done: (id: string | null) => void; exclude: ReadonlySet<string> } | null = null;
  private measuring: { from: Vec3 | null; done: (a: Vec3, b: Vec3) => void } | null = null;
  measureAxis: MeasureAxis = 'free';
  onHint: (text: string | null) => void = () => {};

  constructor(private readonly stage: Stage, private readonly parts: PartsLayer, private readonly notes: Annotations, private readonly store: Store) {
    const el = stage.host;
    el.addEventListener('pointerdown', (e) => this.onDown(e), { capture: true });
    el.addEventListener('pointermove', (e) => this.onHover(e));
    addEventListener('pointermove', (e) => this.onMove(e));
    addEventListener('pointerup', (e) => this.onUp(e));
    addEventListener('pointercancel', () => this.cancel());
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('dblclick', (e) => {
      // まとめた中の 1 つだけを選ぶ
      const id = this.partAt(e);
      if (id && !this.busy) this.store.select([id]);
    });
  }

  get busy(): boolean { return !!(this.picking || this.measuring); }

  private partAt(e: { clientX: number; clientY: number }): string | null {
    return (this.stage.ray(e).intersectObjects(this.parts.solids, false)[0]?.object.userData.id as string) ?? null;
  }

  /** 「どれに？」と相手をクリックで選んでもらう */
  pick(hint: string, exclude: ReadonlySet<string>): Promise<string | null> {
    this.cancel();
    this.onHint(hint);
    this.stage.host.classList.add('picking');
    return new Promise((done) => { this.picking = { done, exclude }; });
  }

  startMeasure(done: (a: Vec3, b: Vec3) => void): void {
    this.cancel();
    this.measuring = { from: null, done };
    this.stage.host.classList.add('picking');
    this.onHint('はかる：1 つ目の点をクリック（角や円の中心に吸い付きます）');
  }

  cancel(): void {
    this.picking?.done(null);
    this.picking = this.measuring = null;
    if (this.drag) this.store.cancelPreview();
    this.endDrag();
    this.notes.showDraft(null, null);
    this.parts.hover(null);
    this.stage.host.classList.remove('picking');
    this.onHint(null);
  }

  private onDown(e: PointerEvent): void {
    if (e.target !== this.stage.renderer.domElement) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    const id = e.button === 0 ? this.partAt(e) : null;
    this.down = { x: e.clientX, y: e.clientY, id, button: e.button, multi: e.shiftKey || e.ctrlKey };
    // 部品の上で押したら部品の操作、何もない所なら視点の操作
    this.stage.controls.enabled = !id || this.busy;
  }

  private onHover(e: PointerEvent): void {
    if (this.down || this.store.mode !== 'model' || e.buttons) return;
    if (this.measuring) {
      const p = this.measurePoint(e);
      this.notes.showDraft(p, this.measuring.from);
      return;
    }
    const id = this.partAt(e);
    const ok = id && !this.picking?.exclude.has(id) ? id : null;
    this.parts.hover(ok);
    this.stage.host.style.cursor = ok ? (this.picking ? 'pointer' : 'grab') : '';
  }

  private onMove(e: PointerEvent): void {
    if (!this.down) return;
    if (!this.drag) {
      const far = Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > CLICK_PX;
      if (!far || !this.down.id || this.busy) return;
      this.beginDrag(this.down.id, { clientX: this.down.x, clientY: this.down.y });
    }
    this.moveDrag(e);
  }

  private beginDrag(id: string, e: { clientX: number; clientY: number }): void {
    if (!this.store.selection.has(id)) this.store.select(withGroups(this.store.project, [id]));
    const ids = withRiders(this.store.project, this.store.selection);
    const moving = this.store.project.parts.filter((p) => ids.has(p.id));
    const box = boundsOf(moving);
    if (!box) return;
    const ray = this.stage.ray(e);
    const hit = ray.intersectObjects(this.parts.solids, false)[0]?.point ?? new THREE.Vector3(...place(moving[0]).min);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -hit.y);
    this.drag = { ids, base: this.store.project, plane, from: hit, box };
    this.stage.controls.enabled = false;
    this.stage.host.style.cursor = 'grabbing';
  }

  private moveDrag(e: PointerEvent): void {
    const d = this.drag;
    if (!d) return;
    const at = this.stage.ray(e).ray.intersectPlane(d.plane, new THREE.Vector3());
    const limit = this.stage.camera.position.distanceTo(d.from) * 6;
    // 地平線の近くでは遠くへ飛びすぎるので止める
    if (!at || at.distanceTo(d.from) > limit) return;
    const delta: [number, number] = [at.x - d.from.x, at.z - d.from.z];
    const reach = SNAP_PX * this.stage.mmPerPixel(d.from);
    const others = d.base.parts.filter((p) => !d.ids.has(p.id) && !p.hidden).map((p) => place(p));
    const guides: Parameters<Annotations['showGuides']>[0] = [];
    ([0, 2] as const).forEach((k, i) => {
      const me = { min: [...d.box.min] as Vec3, max: [...d.box.max] as Vec3 };
      me.min[k] += delta[i]; me.max[k] += delta[i];
      const hit = e.altKey ? null : snapAxis(me, others, k, reach);
      if (hit) {
        delta[i] += hit.shift;
        const o = visibleBounds(this.store);
        if (o) {
          const j = k === 0 ? 2 : 0;
          const a: Vec3 = [0, 1, 0], b: Vec3 = [0, 1, 0];
          a[k] = b[k] = hit.at;
          a[j] = o.min[j] - 100; b[j] = o.max[j] + 100;
          guides.push({ a, b, text: hit.label });
        }
      } else {
        const c = (d.box.min[k] + d.box.max[k]) / 2;
        delta[i] = Math.round((c + delta[i]) / STEP) * STEP - c;
      }
    });
    const { project, on } = moveAndDrop(d.base, d.ids, delta[0], delta[1]);
    this.store.preview(project);
    this.notes.showGuides(guides);
    const base = partById(project, on);
    this.onHint(base ? `「${base.name}」の上に載ります` : '床に置きます（Alt を押すと吸い付きません）');
  }

  private endDrag(): void {
    if (this.drag) { this.notes.showGuides([]); this.onHint(null); }
    this.drag = this.down = null;
    this.stage.controls.enabled = true;
    this.stage.host.style.cursor = '';
  }

  private onUp(e: PointerEvent): void {
    const d = this.down;
    if (!d) return;
    if (this.drag) {
      this.store.commitPreview();
      this.endDrag();
      return;
    }
    const still = Math.hypot(e.clientX - d.x, e.clientY - d.y) <= CLICK_PX;
    this.endDrag();
    if (still && d.button === 0) this.click(e, d.id, d.multi);
  }

  private click(e: PointerEvent, id: string | null, multi: boolean): void {
    if (this.measuring) { this.measureClick(e); return; }
    if (this.picking) {
      if (!id || this.picking.exclude.has(id)) return;
      const { done } = this.picking;
      this.picking = null;
      this.cancel();
      done(id);
      return;
    }
    if (!id) { if (!multi) this.store.select([]); return; }
    const ids = withGroups(this.store.project, [id]);
    if (!multi) { this.store.select(ids); return; }
    const next = new Set(this.store.selection);
    const remove = next.has(id);
    ids.forEach((i) => (remove ? next.delete(i) : next.add(i)));
    this.store.select(next);
  }

  // ── はかる ──
  private measureClick(e: PointerEvent): void {
    const p = this.measurePoint(e);
    const m = this.measuring;
    if (!p || !m) return;
    if (!m.from) {
      m.from = p;
      this.onHint('はかる：2 つ目の点をクリック（Esc でやめる）');
      return;
    }
    if (Math.hypot(p[0] - m.from[0], p[1] - m.from[1], p[2] - m.from[2]) < 0.05) return;
    m.done(m.from, p);
    m.from = null;
    this.notes.showDraft(null, null);
    this.onHint('はかりました。続けて 1 つ目の点をクリック（Esc で終わる）');
  }

  /** 角・円の中心に吸い付き、なければ面の上の点 */
  private measurePoint(e: PointerEvent): Vec3 | null {
    const r = this.stage.host.getBoundingClientRect();
    const [mx, my] = [e.clientX - r.left, e.clientY - r.top];
    let best: { d: number; p: Vec3 } | null = null;
    const v = new THREE.Vector3();
    const near = (p: Vec3, bonus = 0): void => {
      const s = this.stage.project(v.set(...p));
      const d = Math.hypot(s.x - mx, s.y - my) - bonus;
      if (s.visible && d < MEASURE_PX && (!best || d < best.d)) best = { d, p };
    };
    const from = this.measuring?.from;
    for (const q of this.store.project.parts) if (!q.hidden) this.anchors(q, near);
    const surface = (): Vec3 | null => (this.stage.ray(e).intersectObjects(this.parts.solids, false)[0]?.point.toArray() as Vec3) ?? null;
    const p = (best as { p: Vec3 } | null)?.p ?? surface();
    if (!p || !from || this.measureAxis === 'free') return p;
    const k = { x: 0, y: 1, z: 2 }[this.measureAxis];
    const out: Vec3 = [...from];
    out[k] = p[k];
    return out;
  }

  private anchors(q: Part, near: (p: Vec3, bonus?: number) => void): void {
    const g = place(q);
    for (let i = 0; i < g.pos.length; i += 3) near([g.pos[i], g.pos[i + 1], g.pos[i + 2]]);
    // 丸い部品は、両端の円の中心にも吸い付く
    if (q.params.outer && q.params.height && q.kind !== 'prism') {
      const u = new THREE.Vector3(0, q.params.height / 2, 0).applyQuaternion(new THREE.Quaternion(...q.rot));
      for (const s of [1, -1]) near([q.pos[0] + u.x * s, q.pos[1] + u.y * s, q.pos[2] + u.z * s], 2);
    }
  }
}
