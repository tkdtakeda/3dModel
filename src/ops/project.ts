/** 包紙・サンプル・はかる、に関する操作。 */
import { boundsOf } from '../core/geometry';
import { newId, type Part, type Project, type Reveal, type Wrap } from '../core/types';
import { material } from './materials';
import { settle } from './parts';
import { finishTargets, pruneFinishes } from './finishes';
import { coverings, prune, siblings } from './wraptree';

export const PLAIN: Reveal = { mode: 'none', amount: 0.5, corner: 'front-right', faces: {} };

/** 包む相手の候補：選んでいればそれ、なければ製品（資材ではない部品）の全部 */
function wrapParts(p: Project, selection: ReadonlySet<string>): Part[] {
  const visible = p.parts.filter((q) => !q.hidden);
  const chosen = visible.filter((q) => selection.has(q.id));
  if (chosen.length) return chosen;
  const load = visible.filter((q) => q.kind !== 'pallet' && !q.material);
  return load.length ? load : visible;
}
/** すでに包んであるものは、包んだままの 1 つとして数える（二重に包める） */
export const wrapTargets = (p: Project, selection: ReadonlySet<string>): { ids: string[]; wrapped: number } => coverings(p, wrapParts(p, selection));

/** 部品か包紙の名前 */
export const nameOf = (p: Project, id: string): string => (p.parts.find((q) => q.id === id) ?? p.wraps.find((w) => w.id === id))?.name ?? '';

export function newWrap(p: Project, targets: string[], title = ''): Wrap {
  const outer = p.wraps.some((w) => targets.includes(w.id));
  const name = title || (outer ? '全体の包紙' : targets.length === 1 ? `${nameOf(p, targets[0])}の包紙` : 'まとめ包み');
  const taken = (n: string): boolean => p.wraps.some((w) => w.name === n);
  let unique = name;
  for (let i = 2; taken(unique); i++) unique = `${name} ${i}`;
  return {
    id: newId(), name: unique, targets, axis: 'auto', thickness: 0.2, gsm: 120, overlap: 100, turns: 1,
    fold: 100, rollWidth: 1200, coverStart: true, coverEnd: true, bore: true, color: outer ? '#b98d55' : '#c9a26b', hidden: false, sample: false, set: null, reveal: PLAIN, material: material('枚'),
  };
}

/** 設定を変える。小分け包みは、ひとそろいをまとめて変える（包みの間の紙の厚みも合わせ直す）。 */
export function patchWrap(p: Project, id: string, patch: Partial<Wrap>): Project {
  const w = p.wraps.find((x) => x.id === id);
  if (!w) return p;
  const ids = new Set(siblings(p, w).map((x) => x.id));
  const next = { ...p, wraps: p.wraps.map((x) => (ids.has(x.id) ? { ...x, ...patch } : x)) };
  return w.set ? settle(next) : next;
}

/** 紙を外す。外側の紙は、中身を直接包む形で残す。 */
export function removeWrap(p: Project, id: string): Project {
  const w = p.wraps.find((x) => x.id === id);
  if (!w) return p;
  const gone = new Map(siblings(p, w).map((x) => [x.id, x.targets]));
  const wraps = p.wraps.filter((x) => !gone.has(x.id)).map((x) => ({ ...x, targets: [...new Set(x.targets.flatMap((t) => gone.get(t) ?? [t]))] }));
  return settle({ ...p, wraps });
}

export const sampleCount = (p: Project): number =>
  p.parts.filter((q) => q.sample).length + p.wraps.filter((w) => w.sample).length + p.measures.filter((m) => m.sample).length + p.extras.filter((e) => e.sample).length + p.steps.filter((s) => s.sample).length + p.finishes.filter((f) => f.sample).length;

/** サンプルだけを消す。自分で作った部品の下にあったときも、部品はその場に残す。 */
export function clearSamples(p: Project): Project {
  const gone = new Set(p.parts.filter((q) => q.sample).map((q) => q.id));
  const extras = p.extras.filter((e) => !e.sample);
  const own = extras.length > 0 || p.parts.some((q) => !q.sample);
  return {
    ...p, extras, quantity: own ? p.quantity : 1, steps: p.steps.filter((s) => !s.sample), decks: p.decks.filter((d) => !d.sample), finishes: pruneFinishes(p.finishes.filter((f) => !f.sample), gone),
    parts: p.parts.filter((q) => !q.sample).map((q) => (q.restsOn && gone.has(q.restsOn) ? { ...q, restsOn: null } : q)),
    wraps: prune(p.wraps, new Set([...gone, ...p.wraps.filter((w) => w.sample).map((w) => w.id)])),
    measures: p.measures.filter((m) => !m.sample),
  };
}

/** 前のサンプルを入れ替える。自分の部品があれば、その右どなりに置く。 */
export function mergeSample(p: Project, sample: Project): Project {
  const mine = clearSamples(p);
  const a = boundsOf(mine.parts), b = boundsOf(sample.parts);
  const dx = a && b ? Math.round(a.max[0] + 300 - b.min[0]) : 0;
  const ids = new Map([...sample.parts, ...sample.wraps, ...sample.extras, ...sample.steps, ...sample.finishes].map((q) => [q.id, newId()]));
  const groups = new Map(sample.parts.filter((q) => q.group).map((q) => [q.group, newId()]));
  return {
    ...mine,
    name: mine.parts.length ? mine.name : sample.name,
    quantity: mine.parts.length || mine.extras.length ? mine.quantity : sample.quantity,
    extras: [...mine.extras, ...sample.extras.map((e) => ({ ...e, id: ids.get(e.id)! }))],
    steps: [...mine.steps, ...sample.steps.map((s) => ({ ...s, id: ids.get(s.id)!, members: s.members.map((m) => ids.get(m)!) }))],
    decks: [...mine.decks, ...sample.decks.map((d) => ({ ...d, id: groups.get(d.id)! }))],
    // 自分の部品にまで掛からないよう、「全部」は、サンプルの部品だけを指すように直す
    finishes: [...mine.finishes, ...sample.finishes.map((f) => ({ ...f, id: ids.get(f.id)!, ...(mine.parts.length ? { scope: 'pick' as const, targets: finishTargets(sample, f).map((q) => ids.get(q.id)!) } : { targets: f.targets.map((t) => ids.get(t)!) }) }))],
    parts: [...mine.parts, ...sample.parts.map((q) => ({
      ...q, id: ids.get(q.id)!, group: groups.get(q.group) ?? null, restsOn: q.restsOn ? ids.get(q.restsOn) ?? null : null, pos: [q.pos[0] + dx, q.pos[1], q.pos[2]] as Part['pos'],
    }))],
    wraps: [...mine.wraps, ...sample.wraps.map((w) => ({ ...w, id: ids.get(w.id)!, set: groups.get(w.set) ?? null, targets: w.targets.map((t) => ids.get(t)!) }))],
  };
}
