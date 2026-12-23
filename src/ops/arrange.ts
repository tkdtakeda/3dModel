/** 同じ部品を決まった間隔で並べる。 */
import { UserError } from '../core/backend';
import { boundsOf, dropOnto, place } from '../core/geometry';
import { newId, type Part, type Project, type Vec3 } from '../core/types';
import { partById, replaceParts, shift } from './parts';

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
