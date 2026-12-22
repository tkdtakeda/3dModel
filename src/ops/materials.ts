/** 使用資材に関する操作。数える規則そのものは Rust（bom.rs）にある。 */
import { newId, type Extra, type Material, type Part, type Project } from '../core/types';

export const MAX_COUNT = 100000;
export const material = (unit = '個', code = '', note = ''): Material => ({ code, unit, note });

/** 1 個の形の印。板の束は、枚数が違っても同じ資材。 */
const shapeKey = (q: Part): string => {
  const { count, ...one } = q.params;
  return JSON.stringify([q.kind, q.kind === 'stack' ? one : { ...one, count }, q.contours]);
};
/** 同じ資材として数えている部品（自分を含む）。名前や品番は、まとめて変えないと数が割れる。 */
export function sameMaterial(p: Project, q: Part): string[] {
  const key = shapeKey(q);
  return p.parts.filter((o) => o.id === q.id || (q.material && o.material && o.name === q.name && o.material.code === q.material.code && o.material.unit === q.material.unit && shapeKey(o) === key)).map((o) => o.id);
}

export type ExtraDraft = Pick<Extra, 'name' | 'size' | 'count' | 'material'>;
/** 図に描かない資材を足す。同じものがあれば個数を足す。 */
export function addExtra(p: Project, d: ExtraDraft): Project {
  const old = p.extras.find((e) => e.name === d.name && e.size === d.size && e.material.code === d.material.code && e.material.unit === d.material.unit);
  if (old) return patchExtra(p, old.id, { count: Math.min(MAX_COUNT, old.count + d.count), material: { ...old.material, note: d.material.note || old.material.note } });
  return { ...p, extras: [...p.extras, { ...d, id: newId(), sample: false }] };
}
export const patchExtra = (p: Project, id: string, patch: Partial<Extra>): Project =>
  ({ ...p, extras: p.extras.map((e) => (e.id === id ? { ...e, ...patch } : e)) });
export const removeExtra = (p: Project, id: string): Project => ({ ...p, extras: p.extras.filter((e) => e.id !== id) });
