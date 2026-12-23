/** 包紙の入れ子（紙で包んだものを、さらに包む）をたどる。 */
import type { Part, Project, Wrap } from '../core/types';

const inside = (p: Project, w: Wrap): Wrap[] => p.wraps.filter((n) => n.id !== w.id && w.targets.includes(n.id));
const outside = (p: Project, w: Wrap): Wrap[] => p.wraps.filter((o) => o.id !== w.id && o.targets.includes(w.id));

function reach(p: Project, from: Wrap, next: (p: Project, w: Wrap) => Wrap[]): Wrap[] {
  const out = [from];
  for (let i = 0; i < out.length; i++) for (const w of next(p, out[i])) if (!out.includes(w)) out.push(w);
  return out;
}

/** 中に入っている部品すべて */
export function contents(p: Project, w: Wrap): Part[] {
  const ids = new Set(reach(p, w, inside).flatMap((n) => n.targets));
  return p.parts.filter((q) => ids.has(q.id));
}
/** 計算と見た目に関わる包紙（自分・内側・外側） */
export const related = (p: Project, w: Wrap): Wrap[] => [...new Set([...reach(p, w, inside), ...reach(p, w, outside)])];

/** この紙を外から包んでいる紙すべて */
export const outsides = (p: Project, w: Wrap): Wrap[] => reach(p, w, outside).slice(1);
export const isOutermost = (p: Project, w: Wrap): boolean => !outside(p, w).length;

/** 同じ設定で扱う包紙（小分け包みならひとそろい全部、ほかは 1 枚） */
export const siblings = (p: Project, w: Wrap): Wrap[] => (w.set ? p.wraps.filter((x) => x.set === w.set) : [w]);

/** 部品の集まりを、それだけを包んでいる一番外の包紙に置き換える。`ids` は包む相手として使える。 */
export function coverings(p: Project, parts: Part[]): { ids: string[]; wrapped: number } {
  const chosen = new Set(parts.map((q) => q.id));
  const whole = p.wraps.filter((w) => {
    const c = contents(p, w).filter((q) => !q.hidden);
    return c.length > 0 && c.every((q) => chosen.has(q.id));
  });
  const tops = whole.filter((w) => !whole.some((o) => o.id !== w.id && o.targets.includes(w.id)));
  const covered = new Set(tops.flatMap((w) => contents(p, w).map((q) => q.id)));
  return { ids: [...tops.map((w) => w.id), ...parts.filter((q) => !covered.has(q.id)).map((q) => q.id)], wrapped: tops.length };
}

/** なくなった部品・包紙を相手から外し、空になった包紙も（外側へ順に）消す */
export function prune(wraps: Wrap[], gone: ReadonlySet<string>): Wrap[] {
  const lost = new Set(gone);
  let out = wraps.filter((w) => !lost.has(w.id));
  for (let changed = true; changed;) {
    changed = false;
    out = out.map((w) => (w.targets.some((t) => lost.has(t)) ? { ...w, targets: w.targets.filter((t) => !lost.has(t)) } : w));
    for (const w of out) if (!w.targets.length) { lost.add(w.id); changed = true; }
    out = out.filter((w) => w.targets.length);
  }
  return out;
}

/** 包みを重ねたとき、間に入る紙の厚み */
export function paperBetween(p: Project, a: Part, b: Part): number {
  if (!a.group || a.group !== b.group) return 0;
  const of = (q: Part): Wrap | undefined => p.wraps.find((w) => w.set === a.group && w.targets.includes(q.id));
  const w = of(a);
  if (!w || !of(b)) return 0;
  const flat = w.axis === 'auto' || w.axis === 'y';
  return w.thickness * (flat ? Number(w.coverStart) + Number(w.coverEnd) : 2 * w.turns);
}
