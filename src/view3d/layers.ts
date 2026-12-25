/** 部品と包紙を舞台に反映する。状態を読むだけで、変更はしない。 */
import * as THREE from 'three';
import { latestOnly, UserError, backend } from '../core/backend';
import { boundsOf, shapeOf, toGeometries, type Box } from '../core/geometry';
import type { Store } from '../core/store';
import type { Finish, FinishResult, MeshData, Part, Wrap, WrapInfo } from '../core/types';
import { contents, related } from '../ops/wraptree';
import type { Stage } from './scene';

const EDGE = 0x3b4b5a;
const PICKED = 0xd97706;
/** 手順の途中で、前からあるものを薄く見せる色 */
const PALE = new THREE.Color(0xf1f4f7);

interface PartView { group: THREE.Group; solid: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>; edges: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial> }

export class PartsLayer {
  private readonly views = new Map<string, PartView>();
  private hovered: string | null = null;

  constructor(private readonly stage: Stage, private readonly store: Store) {
    store.on('project', () => this.sync());
    store.on('selection', () => this.sync());
    store.on('view', () => this.sync());
  }

  get solids(): THREE.Object3D[] { return [...this.views.values()].map((v) => v.solid); }

  hover(id: string | null): void {
    if (id !== this.hovered) { this.hovered = id; this.sync(); }
  }

  private make(id: string): PartView {
    const solid = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
    solid.castShadow = solid.receiveShadow = true;
    solid.userData.id = id;
    const edges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: EDGE }));
    const group = new THREE.Group();
    group.add(solid, edges);
    this.stage.scene.add(group);
    const v = { group, solid, edges };
    this.views.set(id, v);
    return v;
  }

  private sync(): void {
    const { parts } = this.store.project, { focus } = this.store.view;
    const alive = new Set<string>();
    for (const p of parts) {
      const shape = shapeOf(p);
      if (p.hidden || !shape || (focus && !focus.shown.has(p.id))) continue;
      alive.add(p.id);
      const v = this.views.get(p.id) ?? this.make(p.id);
      v.solid.geometry = shape.solid;
      v.edges.geometry = shape.edges;
      v.group.position.set(...p.pos);
      v.group.quaternion.set(...p.rot);
      const on = this.store.selection.has(p.id);
      v.solid.material.color.set(p.color);
      const fresh = !!focus?.fresh.has(p.id);
      if (focus && !fresh) v.solid.material.color.lerp(PALE, 0.75);
      v.solid.material.emissive.set(on ? 0x5a3000 : this.hovered === p.id ? 0x16324a : 0);
      v.edges.material.color.set(on || fresh ? PICKED : focus ? 0x9aa7b3 : EDGE);
    }
    for (const [id, v] of this.views) if (!alive.has(id)) {
      this.stage.scene.remove(v.group);
      v.solid.material.dispose();
      v.edges.material.dispose();
      this.views.delete(id);
    }
    this.stage.render();
  }
}

type WrapState = { info: WrapInfo | null; error: UserError | null };
interface WrapArg { parts: Part[]; wraps: Wrap[]; wrap: Wrap }
interface WrapResult { info: WrapInfo; mesh: MeshData; clear: MeshData | null; closed: MeshData | null }

/** 包紙。部品が動いている間も、最新の状態だけを計算して追いかける。 */
export class WrapLayer {
  private readonly items = new Map<string, { run: (a: WrapArg) => void; group: THREE.Group; key: unknown[] }>();
  private readonly states = new Map<string, WrapState>();
  private readonly watchers = new Set<() => void>();

  constructor(private readonly stage: Stage, private readonly store: Store) {
    store.on('project', () => this.sync());
    store.on('view', () => this.look());
  }

  state(id: string): WrapState | undefined { return this.states.get(id); }
  onResult(fn: () => void): void { this.watchers.add(fn); }

  private sync(): void {
    const { project } = this.store;
    const { wraps } = project;
    for (const w of wraps) {
      const item = this.items.get(w.id) ?? this.make(w.id);
      const targets = contents(project, w).filter((p) => !p.hidden);
      const near = related(project, w);
      const key = [w, ...near, ...targets];
      if (key.length === item.key.length && key.every((k, i) => k === item.key[i])) continue;
      item.key = key;
      if (targets.length) item.run({ parts: targets, wraps: near, wrap: w });
      else this.states.set(w.id, { info: null, error: new UserError('包む部品がすべて非表示です') });
    }
    for (const [id, item] of this.items) if (!wraps.some((w) => w.id === id)) {
      this.stage.scene.remove(item.group);
      this.clear(item.group);
      this.items.delete(id);
      this.states.delete(id);
    }
    this.look();
  }

  /** 次に包紙の計算が終わったとき、1 回だけ呼ぶ */
  once(fn: () => void): void { this.pending = fn; }
  private pending: (() => void) | null = null;
  private notify(): void {
    this.stage.fitRange(this.bounds());
    this.watchers.forEach((f) => f());
    const fn = this.pending;
    this.pending = null;
    fn?.();
  }
  /** 見えている部品と、離して見せている紙を合わせた広がり */
  bounds(): Box | null {
    const b = visibleBounds(this.store);
    if (!b) return null;
    const box: Box = { min: [...b.min], max: [...b.max] };
    for (const w of this.store.project.wraps) {
      const g = this.items.get(w.id)?.group;
      if (!g?.visible || w.reveal.mode !== 'lift' && w.reveal.mode !== 'peel') continue;
      const e = new THREE.Box3();
      for (const m of g.children) if (m.userData.look !== 'closed') e.expandByObject(m);
      if (e.isEmpty()) continue;
      e.min.toArray().forEach((v, k) => { box.min[k] = Math.min(box.min[k], v); });
      e.max.toArray().forEach((v, k) => { box.max[k] = Math.max(box.max[k], v); });
    }
    return box;
  }

  private draw(group: THREE.Group, data: MeshData, color: string, clear: boolean, look: 'always' | 'open' | 'closed'): void {
    const g = toGeometries(data);
    const solid = new THREE.Mesh(g.solid, new THREE.MeshStandardMaterial({ color, roughness: 0.95, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: 1 }));
    solid.receiveShadow = !clear;
    const lines = new THREE.LineSegments(g.edges, new THREE.LineBasicMaterial({ color: 0x7a5a2c }));
    solid.userData.clear = lines.userData.clear = clear;
    solid.userData.color = color;
    solid.userData.look = lines.userData.look = look;
    group.add(solid, lines);
  }

  private clear(g: THREE.Group): void {
    for (const c of g.children as (THREE.Mesh | THREE.LineSegments)[]) { c.geometry.dispose(); (c.material as THREE.Material).dispose(); }
    g.clear();
  }

  private make(id: string) {
    const group = new THREE.Group();
    this.stage.scene.add(group);
    const item = {
      group, key: [] as unknown[],
      run: latestOnly(
        (a: WrapArg) => backend.core<WrapResult>('wrap', a),
        (r, a) => {
          if (!this.items.has(id)) return;
          this.states.set(id, { info: r.info, error: null });
          this.clear(group);
          for (const m of [r.mesh, r.clear]) if (m?.indices.length) this.draw(group, m, a.wrap.color, m === r.clear, r.closed ? 'open' : 'always');
          if (r.closed) this.draw(group, r.closed, a.wrap.color, false, 'closed');
          this.look();
          this.notify();
        },
        (error) => {
          this.states.set(id, { info: this.states.get(id)?.info ?? null, error });
          this.notify();
        },
      ),
    };
    this.items.set(id, item);
    return item;
  }

  private look(): void {
    const { focus } = this.store.view;
    const { project } = this.store;
    for (const [id, { group }] of this.items) {
      const w = project.wraps.find((x) => x.id === id);
      group.visible = !!w && !w.hidden && (!focus || focus.shown.has(id)) && contents(project, w).some((p) => !p.hidden);
    }
    for (const [id, { group }] of this.items) for (const c of group.children) {
      // 作業手順では、中身を見せる設定にかかわらず、実際に包んだ姿（閉じた紙）を見せる
      c.visible = c.userData.look === 'always' || (c.userData.look === 'closed') === !!focus;
      const through = this.store.view.seeThrough || !!c.userData.clear;
      const m = (c as THREE.Mesh).material as THREE.Material;
      if (c.userData.color) {
        const color = (m as THREE.MeshStandardMaterial).color.set(c.userData.color as string);
        if (focus && !focus.fresh.has(id)) color.lerp(PALE, 0.6);
      }
      m.transparent = through;
      m.opacity = through ? 0.3 : 1;
      m.depthWrite = !through;
      c.castShadow = !through && c instanceof THREE.Mesh;
      m.needsUpdate = true;
    }
    this.stage.render();
  }
}

/** ラベルの絵：文字を、枠に入るいちばん大きな字で書く */
function labelMaterial(f: Finish): THREE.MeshStandardMaterial {
  const cv = document.createElement('canvas');
  const k = 768 / Math.max(f.width, f.height);
  [cv.width, cv.height] = [Math.max(32, Math.round(f.width * k)), Math.max(32, Math.round(f.height * k))];
  const g = cv.getContext('2d')!, line = Math.max(6, Math.min(cv.width, cv.height) * 0.05);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, cv.width, cv.height);
  g.strokeStyle = f.color; g.lineWidth = line * 2; g.strokeRect(0, 0, cv.width, cv.height);
  const room = [cv.width - line * 4, cv.height - line * 4], text = [...f.text.trim()];
  let best = { size: 0, rows: [''] };
  for (let n = 1; n <= Math.min(5, text.length); n++) {
    const per = Math.ceil(text.length / n), rows = Array.from({ length: Math.ceil(text.length / per) }, (_, i) => text.slice(i * per, (i + 1) * per).join(''));
    g.font = '700 100px sans-serif';
    const size = Math.min((room[0] / Math.max(...rows.map((r) => g.measureText(r).width))) * 100, room[1] / rows.length / 1.15);
    // 折り返すのは、はっきり大きくなるときだけ
    if (size > best.size * 1.15) best = { size, rows };
  }
  g.fillStyle = '#1c2733'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `700 ${best.size}px sans-serif`;
  best.rows.forEach((r, i) => g.fillText(r, cv.width / 2, cv.height / 2 + (i - (best.rows.length - 1) / 2) * best.size * 1.15));
  const map = new THREE.CanvasTexture(cv);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map, roughness: 0.8 });
}

type FinishState = { result: FinishResult | null; error: UserError | null };
interface FinishArg { parts: Part[]; wraps: Wrap[]; finish: Finish }

/** バンドとビニール。相手が動くと、最新の状態だけを計算して追いかける。 */
export class FinishLayer {
  private readonly items = new Map<string, { run: (a: FinishArg) => void; group: THREE.Group; key: unknown[]; busy: boolean }>();
  private readonly states = new Map<string, FinishState>();
  private readonly watchers = new Set<() => void>();
  constructor(private readonly stage: Stage, private readonly store: Store) {
    store.on('project', () => this.sync());
    store.on('view', () => this.look());
  }
  state(id: string): FinishState | undefined { return this.states.get(id); }
  onResult(fn: () => void): void { this.watchers.add(fn); }

  /** バンドが溝を通っている材。計算の途中なら null。 */
  usedGrooves(): Set<string> | null {
    if ([...this.items.values()].some((i) => i.busy)) return null;
    return new Set([...this.states.values()].flatMap((s) => s.result?.used ?? []));
  }

  private sync(): void {
    const { parts, wraps, finishes } = this.store.project;
    const shown = parts.filter((p) => !p.hidden);
    for (const f of finishes) {
      const item = this.items.get(f.id) ?? this.make(f.id);
      const key = [f, ...shown, ...wraps];
      if (key.length === item.key.length && key.every((k, i) => k === item.key[i])) continue;
      item.key = key;
      item.busy = true;
      item.run({ parts: shown, wraps, finish: f });
    }
    for (const [id, item] of this.items) if (!finishes.some((f) => f.id === id)) {
      this.stage.scene.remove(item.group);
      this.clear(item.group);
      this.items.delete(id);
      this.states.delete(id);
    }
    this.look();
  }
  private clear(g: THREE.Group): void {
    for (const c of g.children as (THREE.Mesh | THREE.LineSegments)[]) { c.geometry.dispose(); const m = c.material as THREE.MeshStandardMaterial; m.map?.dispose(); m.dispose(); }
    g.clear();
  }
  private make(id: string) {
    const group = new THREE.Group();
    this.stage.scene.add(group);
    const done = (s: FinishState): void => { this.states.set(id, s); item.busy = false; this.look(); this.watchers.forEach((f) => f()); };
    const item = {
      group, key: [] as unknown[], busy: false,
      run: latestOnly((a: FinishArg) => backend.core<FinishResult>('finish', a), (result, { finish }) => {
        if (!this.items.has(id)) return;
        this.clear(group);
        if (finish.kind === 'label') {
          const paper = labelMaterial(finish);
          for (const d of result.decals) {
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.Float32BufferAttribute(d.positions, 3));
            g.setAttribute('uv', new THREE.Float32BufferAttribute(d.uvs, 2));
            g.setIndex(d.indices);
            g.computeVertexNormals();
            group.add(new THREE.Mesh(g, paper));
          }
          done({ result, error: null });
          return;
        }
        const g = toGeometries(result.mesh);
        const cover = finish.kind === 'cover';
        const solid = new THREE.Mesh(g.solid, new THREE.MeshStandardMaterial({ color: finish.color, roughness: cover ? 0.15 : 0.6, side: THREE.DoubleSide, transparent: cover, opacity: cover ? 0.24 : 1, depthWrite: !cover }));
        solid.castShadow = !cover;
        // 透明な物は最後に描き、中の物がすべて透けて見えるようにする
        if (cover) solid.renderOrder = 2;
        group.add(solid, new THREE.LineSegments(g.edges, new THREE.LineBasicMaterial({ color: cover ? 0x5d93b5 : 0x7a5a10, transparent: cover, opacity: cover ? 0.7 : 1 })));
        done({ result, error: null });
      }, (error) => {
        if (!this.items.has(id)) return;
        // 掛けられない間は、前の姿を残さない
        this.clear(group);
        done({ result: null, error });
      }),
    };
    this.items.set(id, item);
    return item;
  }
  private look(): void {
    const { focus } = this.store.view;
    for (const [id, { group }] of this.items) {
      const f = this.store.project.finishes.find((x) => x.id === id);
      group.visible = !!f && !f.hidden && (!focus || focus.shown.has(id));
      if (!f) continue;
      const solid = group.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | undefined;
      // ラベルの色は絵に入っているので、紙は白のまま
      solid?.material.color.set(f.kind === 'label' ? '#ffffff' : f.color);
      if (focus && !focus.fresh.has(id)) solid?.material.color.lerp(PALE, 0.6);
    }
    this.stage.render();
  }
}

export const visibleBounds = (s: Store) => boundsOf(s.project.parts.filter((p) => !p.hidden));
