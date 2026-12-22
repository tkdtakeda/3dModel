/** 包紙・サンプル・はかる、に関する操作。 */
import { boundsOf } from '../core/geometry';
import { newId, type Part, type Project, type Wrap } from '../core/types';

/** 包む相手の候補：選んでいればそれ、なければ土台（パレット）以外の全部 */
export function wrapTargets(p: Project, selection: ReadonlySet<string>): Part[] {
  const visible = p.parts.filter((q) => !q.hidden);
  const chosen = visible.filter((q) => selection.has(q.id));
  if (chosen.length) return chosen;
  const load = visible.filter((q) => q.kind !== 'pallet');
  return load.length ? load : visible;
}

export function newWrap(p: Project, targets: Part[]): Wrap {
  const name = targets.length === 1 ? `${targets[0].name}の包紙` : 'まとめ包み';
  const taken = (n: string): boolean => p.wraps.some((w) => w.name === n);
  let unique = name;
  for (let i = 2; taken(unique); i++) unique = `${name} ${i}`;
  return {
    id: newId(), name: unique, targets: targets.map((t) => t.id), axis: 'auto', thickness: 0.2, gsm: 120, overlap: 100, turns: 1,
    fold: 100, rollWidth: 1200, coverStart: true, coverEnd: true, bore: true, color: '#c9a26b', hidden: false, sample: false,
  };
}

export const patchWrap = (p: Project, id: string, patch: Partial<Wrap>): Project =>
  ({ ...p, wraps: p.wraps.map((w) => (w.id === id ? { ...w, ...patch } : w)) });

export const sampleCount = (p: Project): number =>
  p.parts.filter((q) => q.sample).length + p.wraps.filter((w) => w.sample).length + p.measures.filter((m) => m.sample).length;

/** サンプルだけを消す。自分で作った部品の下にあったときも、部品はその場に残す。 */
export function clearSamples(p: Project): Project {
  const gone = new Set(p.parts.filter((q) => q.sample).map((q) => q.id));
  return {
    ...p,
    parts: p.parts.filter((q) => !q.sample).map((q) => (q.restsOn && gone.has(q.restsOn) ? { ...q, restsOn: null } : q)),
    wraps: p.wraps.filter((w) => !w.sample).map((w) => ({ ...w, targets: w.targets.filter((t) => !gone.has(t)) })).filter((w) => w.targets.length),
    measures: p.measures.filter((m) => !m.sample),
  };
}

/** 前のサンプルを入れ替える。自分の部品があれば、その右どなりに置く。 */
export function mergeSample(p: Project, sample: Project): Project {
  const mine = clearSamples(p);
  const a = boundsOf(mine.parts), b = boundsOf(sample.parts);
  const dx = a && b ? Math.round(a.max[0] + 300 - b.min[0]) : 0;
  const ids = new Map(sample.parts.map((q) => [q.id, newId()]));
  return {
    ...mine,
    name: mine.parts.length ? mine.name : sample.name,
    parts: [...mine.parts, ...sample.parts.map((q) => ({
      ...q, id: ids.get(q.id)!, restsOn: q.restsOn ? ids.get(q.restsOn) ?? null : null, pos: [q.pos[0] + dx, q.pos[1], q.pos[2]] as Part['pos'],
    }))],
    wraps: [...mine.wraps, ...sample.wraps.map((w) => ({ ...w, id: newId(), targets: w.targets.map((t) => ids.get(t)!) }))],
  };
}
