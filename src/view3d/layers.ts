/** 部品と包紙を舞台に反映する。状態を読むだけで、変更はしない。 */
import * as THREE from 'three';
import { latestOnly, UserError, backend } from '../core/backend';
import { boundsOf, shapeOf, toGeometries } from '../core/geometry';
import type { Store } from '../core/store';
import type { MeshData, Part, Wrap, WrapInfo } from '../core/types';
import type { Stage } from './scene';

const EDGE = 0x3b4b5a;
const PICKED = 0xd97706;

interface PartView { group: THREE.Group; solid: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>; edges: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial> }

export class PartsLayer {
  private readonly views = new Map<string, PartView>();
  private hovered: string | null = null;

  constructor(private readonly stage: Stage, private readonly store: Store) {
    store.on('project', () => this.sync());
    store.on('selection', () => this.sync());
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
    const { parts } = this.store.project;
    const alive = new Set<string>();
    for (const p of parts) {
      const shape = shapeOf(p);
      if (p.hidden || !shape) continue;
      alive.add(p.id);
      const v = this.views.get(p.id) ?? this.make(p.id);
      v.solid.geometry = shape.solid;
      v.edges.geometry = shape.edges;
      v.group.position.set(...p.pos);
      v.group.quaternion.set(...p.rot);
      const on = this.store.selection.has(p.id);
      v.solid.material.color.set(p.color);
      v.solid.material.emissive.set(on ? 0x5a3000 : this.hovered === p.id ? 0x16324a : 0);
      v.edges.material.color.set(on ? PICKED : EDGE);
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

/** 包紙。部品が動いている間も、最新の状態だけを計算して追いかける。 */
export class WrapLayer {
  private readonly items = new Map<string, { run: (a: { parts: Part[]; wrap: Wrap }) => void; group: THREE.Group; key: unknown[] }>();
  private readonly states = new Map<string, WrapState>();
  private readonly watchers = new Set<() => void>();

  constructor(private readonly stage: Stage, private readonly store: Store) {
    store.on('project', () => this.sync());
    store.on('view', () => this.look());
  }

  state(id: string): WrapState | undefined { return this.states.get(id); }
  onResult(fn: () => void): void { this.watchers.add(fn); }

  private sync(): void {
    const { wraps, parts } = this.store.project;
    for (const w of wraps) {
      const item = this.items.get(w.id) ?? this.make(w.id);
      const targets = parts.filter((p) => w.targets.includes(p.id) && !p.hidden);
      item.group.visible = !w.hidden && targets.length > 0;
      const key = [w, ...targets];
      if (key.length === item.key.length && key.every((k, i) => k === item.key[i])) continue;
      item.key = key;
      if (targets.length) item.run({ parts: targets, wrap: w });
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
        (a: { parts: Part[]; wrap: Wrap }) => backend.core<{ info: WrapInfo; mesh: MeshData }>('wrap', a),
        (r, a) => {
          if (!this.items.has(id)) return;
          this.states.set(id, { info: r.info, error: null });
          this.clear(group);
          const g = toGeometries(r.mesh);
          const solid = new THREE.Mesh(g.solid, new THREE.MeshStandardMaterial({ color: a.wrap.color, roughness: 0.95, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: 1 }));
          solid.castShadow = solid.receiveShadow = true;
          group.add(solid, new THREE.LineSegments(g.edges, new THREE.LineBasicMaterial({ color: 0x7a5a2c })));
          this.look();
          this.watchers.forEach((f) => f());
        },
        (error) => {
          this.states.set(id, { info: this.states.get(id)?.info ?? null, error });
          this.watchers.forEach((f) => f());
        },
      ),
    };
    this.items.set(id, item);
    return item;
  }

  private look(): void {
    const through = this.store.view.seeThrough;
    for (const { group } of this.items.values()) for (const c of group.children) {
      const m = (c as THREE.Mesh).material as THREE.Material;
      m.transparent = through;
      m.opacity = through ? 0.3 : 1;
      m.depthWrite = !through;
      c.castShadow = !through && c instanceof THREE.Mesh;
      m.needsUpdate = true;
    }
    this.stage.render();
  }
}

export const visibleBounds = (s: Store) => boundsOf(s.project.parts.filter((p) => !p.hidden));
