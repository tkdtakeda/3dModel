/** バンド・ビニールに関する操作。形と長さの計算は Rust（finish.rs）にある。 */
import { newId, type Finish, type Part, type Project } from '../core/types';

/** 掛ける相手（Rust の Finish::pick と同じ決まり） */
export function finishTargets(p: Project, f: Finish): Part[] {
  const load = f.scope === 'load' || (f.scope === 'all' && f.kind === 'band' && f.way !== 'over');
  return p.parts.filter((q) => (f.scope === 'pick' ? f.targets.includes(q.id) : !load || !q.material));
}
export function pruneFinishes(list: Finish[], gone: ReadonlySet<string>): Finish[] {
  return list.map((f) => (f.targets.some((t) => gone.has(t)) ? { ...f, targets: f.targets.filter((t) => !gone.has(t)) } : f))
    .filter((f) => f.scope !== 'pick' || f.targets.length);
}
/** 上から見て 90° 回っていれば 1 に近い値 */
const q90 = (q: Part): number => 2 * (q.rot[1] * q.rot[3] + q.rot[0] * q.rot[2]);
export function newFinish(p: Project, model: Finish, selection: ReadonlySet<string>, load: { size: number }): Finish {
  const taken = (n: string): boolean => p.finishes.some((f) => f.name === n);
  let name = model.name;
  for (let i = 2; taken(name); i++) name = `${model.name} ${i}`;
  // 台や蓋だけを選んでいるのは、置いた直後のことが多い。その 1 つだけに掛けることはまずないので、全体に掛ける
  const label = model.kind === 'label';
  const picked = p.parts.some((q) => selection.has(q.id) && (label || !q.material)) ? [...selection] : [];
  // 溝つきの枕木があれば、溝と同じ向きに回す
  const legs = p.parts.filter((q) => (!picked.length || selection.has(q.id)) && q.kind === 'board' && q.params.groove > 0);
  const dir = !legs.length ? model.dir : Math.abs(q90(legs[0])) > 0.5 ? 'z' : 'x';
  return {
    ...model, id: newId(), name, scope: picked.length ? 'pick' : label && p.parts.some((q) => !q.material) ? 'load' : 'all', targets: picked, dir,
    margin: Math.max(10, Math.round(load.size / 4 / 10) * 10),
  };
}
export const patchFinish = (p: Project, id: string, patch: Partial<Finish>): Project =>
  ({ ...p, finishes: p.finishes.map((f) => (f.id === id ? { ...f, ...patch } : f)) });
export const removeFinish = (p: Project, id: string): Project => ({ ...p, finishes: p.finishes.filter((f) => f.id !== id) });
