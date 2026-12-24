/** 並べる・段積みする・転がり止めを当てる。 */
import { UserError } from '../core/backend';
import * as THREE from 'three';
import { boundsOf, dropOnto, ensureShapes, place } from '../core/geometry';
import { newId, type Part, type Project, type Vec3 } from '../core/types';
import { material } from './materials';
import { moveAndDrop, partById, replaceParts, shift, withGroups, withRiders } from './parts';

export interface RowSpec { dir: 'x' | 'z' | 'y'; count: number; /** すき間。null なら、載っている相手の端から端まで均等 */ gap: number | null }
export const MAX_ROW = 50;

const moved = (q: Part, d: Vec3): Part => ({ ...q, pos: [q.pos[0] + d[0], q.pos[1] + d[1], q.pos[2] + d[2]] });

/** 並べたときのすき間と、いちばん端の位置 */
export function rowPlan(p: Project, q: Part, s: RowSpec): { gap: number; start: number; size: number } {
  const b = place(q);
  if (s.dir === 'y') return { gap: 0, start: b.min[1], size: b.max[1] - b.min[1] };
  const k = s.dir === 'x' ? 0 : 2;
  const size = b.max[k] - b.min[k];
  if (s.gap !== null) return { gap: s.gap, start: (b.min[k] + b.max[k] - size * s.count - s.gap * (s.count - 1)) / 2, size };
  const base = partById(p, q.restsOn);
  if (!base) throw new UserError('床に置いた部品です。「すき間を決める」を選んでください');
  const t = place(base), room = t.max[k] - t.min[k];
  if (size * s.count > room + 1e-6) throw new UserError(`「${base.name}」に入るのは ${Math.max(1, Math.floor((room + 1e-6) / size))} 個までです`);
  if (s.count < 2) throw new UserError('2 個以上にしてください');
  return { gap: (room - size * s.count) / (s.count - 1), start: t.min[k], size };
}

/** 選んだ部品を 1 個目として、全部で `count` 個にする。上に載っているものは、並べたものの上に載せ直す。 */
export function makeRow(p: Project, id: string, s: RowSpec): { project: Project; ids: string[] } {
  const q = partById(p, id);
  if (!q) return { project: p, ids: [] };
  const { gap, start, size } = rowPlan(p, q, s);
  const base = partById(p, q.restsOn);
  const k = s.dir === 'x' ? 0 : s.dir === 'y' ? 1 : 2;
  const from = place(q).min[k];
  const row: Part[] = [];
  for (let i = 0; i < s.count; i++) {
    const d: Vec3 = [0, 0, 0];
    d[k] = start + i * (size + gap) - from;
    const one = { ...moved(q, d), id: i ? newId() : q.id, sample: i ? false : q.sample, group: i ? null : q.group };
    if (s.dir === 'y') { row.push({ ...one, restsOn: i ? row[i - 1].id : q.restsOn }); continue; }
    // 相手から外れたものは床まで下ろす
    const drop = dropOnto(one, base ? [base] : []);
    row.push({ ...moved(one, [0, -drop.gap, 0]), restsOn: drop.on });
  }
  let out = replaceParts(p, new Map([[id, row[0]]]));
  out = { ...out, parts: out.parts.flatMap((o) => (o.id === id ? row : [o])) };

  const top = boundsOf(row)!.max[1];
  for (const r of p.parts.filter((o) => o.restsOn === id)) {
    const lift = Math.max(0, top - place(r).min[1]) + 1;
    const drop = dropOnto(moved(r, [0, lift, 0]), row);
    if (!drop.on) throw new UserError(`上の「${r.name}」が載らなくなります。数を増やすか、すき間を狭めてください`);
    const dy = lift - drop.gap;
    if (Math.abs(dy) > 1e-6) out = shift(out, new Set([r.id]), [0, dy, 0]);
    out = { ...out, parts: out.parts.map((o) => (o.id === r.id ? { ...o, restsOn: drop.on } : o)) };
  }
  return { project: out, ids: row.map((o) => o.id) };
}

// ── 段積み ──
export interface TierSpec { tiers: number; bars: number; width: number; height: number; dir: 'x' | 'z' }
export const MAX_TIERS = 10;

/** 角棒の長さ：丸い物の上では、その位置で輪郭に届く長さにする（10 mm 単位に切り下げ） */
function chord(q: Part, dir: 'x' | 'z', off: number, half: number): number {
  const b = place(q), k = dir === 'x' ? 0 : 2;
  const [along, across] = [b.max[k] - b.min[k], b.max[2 - k] - b.min[2 - k]];
  const round = q.kind === 'tube' || q.kind === 'cylinder';
  const t = Math.min(1, (Math.abs(off) + half) / (across / 2));
  return Math.max(10, Math.floor((round ? along * Math.sqrt(1 - t * t) : along) / 10) * 10);
}

/** 選んだ物を、間に角棒をはさんで積む。上に載っていたもの（蓋など）は、いちばん上へ載せ直す。 */
export async function stackTiers(p: Project, id: string, s: TierSpec): Promise<{ project: Project; ids: string[] }> {
  const q = partById(p, id);
  if (!q) return { project: p, ids: [] };
  const b = place(q), k = s.dir === 'x' ? 2 : 0;
  const tall = b.max[1] - b.min[1], across = b.max[k] - b.min[k];
  if (s.bars > 0 && s.bars * s.width > across * 0.8) throw new UserError('角棒が載りきりません。本数か幅を減らしてください');
  const mid = (b.min[k] + b.max[k]) / 2, along = (b.min[2 - k] + b.max[2 - k]) / 2;
  const made: Part[] = [];
  let top = b.max[1], under = q.id;
  for (let t = 1; t < s.tiers; t++) {
    if (s.bars > 0) {
      const row = Array.from({ length: s.bars }, (_, i): Part => {
        const off = s.bars > 1 ? across * 0.7 * (i / (s.bars - 1) - 0.5) : 0;
        const pos: Vec3 = [0, top + s.height / 2, 0];
        pos[k] = mid + off; pos[2 - k] = along;
        const length = chord(q, s.dir, off, s.width / 2);
        return {
          id: newId(), name: '角棒', kind: 'box', contours: [], pos, rot: [0, 0, 0, 1], color: '#c99d63', restsOn: under, group: null, hidden: false, sample: false,
          params: s.dir === 'x' ? { width: length, depth: s.width, height: s.height } : { width: s.width, depth: length, height: s.height }, material: material('本'),
        };
      });
      made.push(...row);
      under = row[0].id;
      top += s.height;
    }
    const one: Part = { ...q, id: newId(), pos: [q.pos[0], q.pos[1] + top - b.min[1], q.pos[2]], restsOn: under, group: null, sample: false };
    made.push(one);
    under = one.id;
    top += tall;
  }
  await ensureShapes(made);
  const riders = p.parts.filter((o) => o.restsOn === id).map((o) => o.id);
  const at = p.parts.indexOf(q) + 1;
  let out: Project = { ...p, parts: [...p.parts.slice(0, at), ...made, ...p.parts.slice(at)] };
  if (riders.length) out = moveAndDrop(out, withRiders(out, withGroups(out, riders)), 0, 0).project;
  return { project: out, ids: [id, ...made.map((o) => o.id)] };
}

// ── 転がり止め ──
/** 横向きの丸い物か（軸の向きを返す） */
export function lyingAxis(q: Part): 'x' | 'z' | null {
  if (q.kind !== 'tube' && q.kind !== 'cylinder') return null;
  const y = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(...q.rot));
  return Math.abs(y.x) > 0.999 ? 'x' : Math.abs(y.z) > 0.999 ? 'z' : null;
}

/** 横向きの丸い物の両側に、斜めの面を向けて台形の枕木を当てる */
export async function chock(p: Project, id: string, wedge: Record<string, number>): Promise<{ project: Project; ids: string[] }> {
  const q = partById(p, id), axis = q && lyingAxis(q);
  if (!q || !axis) return { project: p, ids: [] };
  const b = place(q), k = axis === 'z' ? 0 : 2;
  const r = q.params.outer / 2, center = (b.min[k] + b.max[k]) / 2, mid = (b.min[1] + b.max[1]) / 2;
  const { bottom, top, height } = wedge;
  const others = p.parts.filter((o) => o.id !== id && !o.hidden);
  let out = p;
  const ids: string[] = [];
  for (const sign of [-1, 1] as const) {
    // 前後に置いた形の「右」は、横に 90° 回すと奥になる
    const inner = axis === 'z' ? sign < 0 : sign > 0;
    const rot = axis === 'z' ? [0, 0, 0, 1] : new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2).toArray();
    let one: Part = {
      id: newId(), name: '台形の枕木', kind: 'wedge', params: { side: inner ? 0 : 1, bottom, top, height, length: Math.max(10, Math.round(b.max[2 - k] - b.min[2 - k])) },
      contours: [], pos: [...q.pos], rot: rot as Part['rot'], color: '#c99d63', restsOn: null, group: null, hidden: false, sample: false, material: material('本'),
    };
    await ensureShapes([one]);
    // 置く高さが決まると当たる位置が決まるので、下ろす → 寄せる、を 2 回行う
    let floor = b.min[1];
    for (let turn = 0; turn < 2; turn++) {
      let away = 0;
      for (let i = 0; i <= 2000; i++) {
        const t = i / 2000, y = floor + height * t - mid;
        if (Math.abs(y) < r) away = Math.max(away, Math.sqrt(r * r - y * y) - (bottom - top) * t);
      }
      const pos = [...q.pos] as Vec3;
      pos[k] = center + sign * (away + bottom / 2);
      pos[1] = mid + height;
      const drop = dropOnto({ ...one, pos }, others);
      pos[1] -= drop.gap;
      one = { ...one, pos, restsOn: drop.on };
      floor = place(one).min[1];
    }
    out = { ...out, parts: [...out.parts, one] };
    ids.push(one.id);
  }
  return { project: out, ids };
}
