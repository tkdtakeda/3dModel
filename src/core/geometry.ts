/** 形の計算結果（Rust 製）を覚えておき、世界座標での大きさや「載る高さ」を求める。 */
import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { backend } from './backend';
import type { Contours, MeshData, Part, Vec3 } from './types';

export interface Shape { data: MeshData; sizeText: string; solid: THREE.BufferGeometry; edges: THREE.BufferGeometry }
export interface Placed { pos: Float64Array; index: number[]; min: Vec3; max: Vec3 }
type ShapeSource = Pick<Part, 'kind' | 'params' | 'contours'>;

export function toGeometries(m: MeshData): { solid: THREE.BufferGeometry; edges: THREE.BufferGeometry } {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(m.positions, 3));
  g.setIndex(m.indices);
  const e = new THREE.BufferGeometry();
  e.setAttribute('position', new THREE.Float32BufferAttribute(m.edges, 3));
  return { solid: toCreasedNormals(g, THREE.MathUtils.degToRad(25)), edges: e };
}

const contourKeys = new WeakMap<Contours, string>();
function keyOf(p: ShapeSource): string {
  let c = contourKeys.get(p.contours);
  if (c === undefined) contourKeys.set(p.contours, (c = p.contours.length ? JSON.stringify(p.contours) : ''));
  return `${p.kind}|${JSON.stringify(p.params)}|${c}`;
}

const shapes = new Map<string, Shape>();
const placed = new WeakMap<Part, Placed>();

/** 部品の形を用意する。寸法が正しくなければ UserError になる。 */
export async function ensureShapes(parts: ShapeSource[]): Promise<void> {
  await Promise.all(parts.map(async (p) => {
    const key = keyOf(p);
    if (shapes.has(key)) return;
    const r = await backend.core<{ mesh: MeshData; sizeText: string }>('mesh', { kind: p.kind, params: p.params, contours: p.contours });
    shapes.set(key, { data: r.mesh, sizeText: r.sizeText, ...toGeometries(r.mesh) });
  }));
}

export function shapeOf(p: ShapeSource): Shape | undefined { return shapes.get(keyOf(p)); }

function need(p: ShapeSource): Shape {
  const s = shapeOf(p);
  if (!s) throw new Error(`形が用意されていません: ${p.kind}`);
  return s;
}

/** 世界座標での頂点と外形。部品は書き換えずに作り直す決まりなので、部品ごとに覚えられる。 */
export function place(p: Part): Placed {
  const hit = placed.get(p);
  if (hit) return hit;
  const { positions, indices } = need(p).data;
  const out = new Float64Array(positions.length);
  const q = new THREE.Quaternion(...p.rot);
  const v = new THREE.Vector3();
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    v.set(positions[i], positions[i + 1], positions[i + 2]).applyQuaternion(q);
    const w = [v.x + p.pos[0], v.y + p.pos[1], v.z + p.pos[2]];
    for (let k = 0; k < 3; k++) {
      out[i + k] = w[k];
      if (w[k] < min[k]) min[k] = w[k];
      if (w[k] > max[k]) max[k] = w[k];
    }
  }
  const r = { pos: out, index: indices, min, max };
  placed.set(p, r);
  return r;
}

export interface Box { min: Vec3; max: Vec3 }
export function boundsOf(parts: Part[]): Box | null {
  if (!parts.length) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) {
    const b = place(p);
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], b.min[k]); max[k] = Math.max(max[k], b.max[k]); }
  }
  return { min, max };
}

/** 真上（または真下）から見た (x, z) での面の高さ。面がなければ null。 */
function heightAt(g: Placed, x: number, z: number, top: boolean): number | null {
  const { pos, index } = g;
  let best: number | null = null;
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3;
    const ax = pos[a], bx = pos[b], cx = pos[c];
    if ((ax < x && bx < x && cx < x) || (ax > x && bx > x && cx > x)) continue;
    const az = pos[a + 2], bz = pos[b + 2], cz = pos[c + 2];
    if ((az < z && bz < z && cz < z) || (az > z && bz > z && cz > z)) continue;
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(d) < 1e-9) continue;
    const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
    const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
    if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
    const y = u * pos[a + 1] + v * pos[b + 1] + (1 - u - v) * pos[c + 1];
    if (best === null || (top ? y > best : y < best)) best = y;
  }
  return best;
}

const GRID = 16;

/**
 * 部品をまっすぐ下ろしたとき、最初に当たるまでの距離と相手。
 * 穴の中や、角材 2 本の間に入る丸い部品も正しく扱えるよう、真下の面どうしのすき間を測る。
 */
export function dropOnto(part: Part, others: Part[]): { gap: number; on: string | null } {
  const me = place(part);
  let best = { gap: me.min[1], on: null as string | null };
  const inset = Math.min(0.5, (me.max[0] - me.min[0]) * 0.01, (me.max[2] - me.min[2]) * 0.01);
  const under = others.map((o) => ({ id: o.id, g: place(o) })).filter(({ g }) =>
    g.min[0] < me.max[0] - inset && g.max[0] > me.min[0] + inset && g.min[2] < me.max[2] - inset && g.max[2] > me.min[2] + inset);
  if (!under.length) return best;
  const ticks = (k: 0 | 2): number[] => {
    const lo = me.min[k] + inset, hi = me.max[k] - inset;
    const t = Array.from({ length: GRID + 1 }, (_, i) => lo + ((hi - lo) * i) / GRID);
    // 相手の端は、丸い部品が角に当たる位置なので必ず調べる
    for (const { g } of under) for (const e of [g.min[k] + 1e-4, g.max[k] - 1e-4]) if (e > lo && e < hi) t.push(e);
    return t;
  };
  const probe = (xs: number[], zs: number[]): [number, number] | null => {
    let hit: [number, number] | null = null;
    for (const x of xs) for (const z of zs) {
    let low: number | null | undefined;
    for (const { id, g } of under) {
      if (x < g.min[0] || x > g.max[0] || z < g.min[2] || z > g.max[2]) continue;
      const top = heightAt(g, x, z, true);
      if (top === null) continue;
      low ??= heightAt(me, x, z, false);
      if (low === null || low === undefined) break;
      if (low - top < best.gap) { best = { gap: low - top, on: id }; hit = [x, z]; }
    }
    }
    return hit;
  };
  let near = probe(ticks(0), ticks(2));
  // 斜めの面に丸い物が当たる所は目の間に来るので、見つけた所のまわりを細かく調べ直す
  let step = [(me.max[0] - me.min[0]) / GRID, (me.max[2] - me.min[2]) / GRID];
  for (let i = 0; near && i < 3; i++) {
    const around = (c: number, s: number): number[] => [-3, -2, -1, 0, 1, 2, 3].map((k) => c + (k * s) / 4);
    near = probe(around(near[0], step[0]), around(near[1], step[1])) ?? near;
    step = [step[0] / 4, step[1] / 4];
  }
  return best;
}
