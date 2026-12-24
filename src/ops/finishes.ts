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
export function newFinish(p: Project, model: Finish, selection: ReadonlySet<string>, load: { size: number }): Finish {
  const taken = (n: string): boolean => p.finishes.some((f) => f.name === n);
  let name = model.name;
  for (let i = 2; taken(name); i++) name = `${model.name} ${i}`;
  const picked = [...selection];
  return {
    ...model, id: newId(), name, scope: picked.length ? 'pick' : 'all', targets: picked,
    margin: Math.max(10, Math.round(load.size / 4 / 10) * 10),
  };
}
export const patchFinish = (p: Project, id: string, patch: Partial<Finish>): Project =>
  ({ ...p, finishes: p.finishes.map((f) => (f.id === id ? { ...f, ...patch } : f)) });
export const removeFinish = (p: Project, id: string): Project => ({ ...p, finishes: p.finishes.filter((f) => f.id !== id) });
