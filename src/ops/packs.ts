/** 小分け包み：板の束を決まった枚数ごとに分け、1 つずつ包む。 */
import * as THREE from 'three';
import { ensureShapes, place } from '../core/geometry';
import { newId, type Part, type Project, type Wrap } from '../core/types';
import { settle } from './parts';
import { newWrap, PLAIN } from './project';
import { paperBetween } from './wraptree';

export const MAX_PACKS = 60;
export interface PackSpec { width: number; depth: number; thickness: number; total: number; per: number }

/** 小分け包みのひとそろいなら、下から順に返す */
export function packsOf(p: Project, set: string | null): Part[] {
  if (!set || !p.wraps.some((w) => w.set === set)) return [];
  return p.parts.filter((q) => q.group === set && q.kind === 'stack').sort((a, b) => a.pos[1] - b.pos[1]);
}
export function specOf(packs: Part[]): PackSpec {
  const { width, depth, thickness } = packs[0].params;
  return { width, depth, thickness, total: packs.reduce((n, q) => n + q.params.count, 0), per: Math.max(...packs.map((q) => q.params.count)) };
}
export const packCount = (total: number, per: number): number => Math.ceil(total / per);

/** その指定で分けたときの、下から順の枚数 */
export const countsOf = (s: PackSpec): number[] =>
  Array.from({ length: packCount(s.total, s.per) }, (_, i) => Math.min(s.per, s.total - s.per * i));

/** 「10 枚 × 6 包み」「10 枚 × 5 包み ＋ 端数 3 枚」 */
export function packText(total: number, per: number): string {
  const full = Math.floor(total / per), rest = total % per;
  return [full ? `${per} 枚 × ${full} 包み` : '', rest ? `端数 ${rest} 枚 × 1 包み` : ''].filter(Boolean).join(' ＋ ');
}

/** 分けられない理由（分けられるなら null） */
export function packProblem(q: Part, total: number, per: number): string | null {
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(...q.rot));
  if (Math.abs(up.y) < 0.999) return '板を平らに積んだ向きにすると分けられます';
  if (packCount(total, per) > MAX_PACKS) return `一度に作れるのは ${MAX_PACKS} 包みまでです。1 包みの枚数を増やしてください`;
  return null;
}

/** `old`（1 つの束、または今の小分け一式）を、指定どおりに分け直す。底の高さと中心は変えない。 */
export async function repack(p: Project, old: Part[], spec: PackSpec): Promise<Project> {
  const first = old[0];
  const set = p.wraps.some((w) => w.set && w.set === first.group) ? first.group! : newId();
  const oldWraps = old.map((q) => p.wraps.find((w) => w.set === set && w.targets.includes(q.id)));
  const reveals = oldWraps.map((w) => w?.reveal ?? PLAIN);
  const top = reveals[reveals.length - 1];
  const same = reveals.every((r) => r === top || JSON.stringify(r) === JSON.stringify(top));
  const counts = countsOf(spec);
  const n = counts.length;
  const model = oldWraps[0] ?? { ...newWrap(p, [first.id], '小分けの包紙'), color: '#dcc9a3', bore: false };

  const parts: Part[] = [], wraps: Wrap[] = [];
  for (let i = 0; i < n; i++) {
    const id = old[i]?.id ?? newId();
    parts.push({
      ...first, id, group: set, params: { width: spec.width, depth: spec.depth, thickness: spec.thickness, count: counts[i] },
      restsOn: i ? parts[i - 1].id : first.restsOn,
    });
    wraps.push({ ...model, id: oldWraps[i]?.id ?? (i ? newId() : model.id), set, targets: [id], reveal: same || i === n - 1 ? top : PLAIN });
  }
  await ensureShapes(parts);
  const others = p.wraps.filter((w) => w.set !== set);
  const draft: Project = { ...p, wraps: [...others, ...wraps] };
  let bottom = place(first).min[1];
  parts.forEach((q, i) => {
    if (i) bottom += paperBetween(draft, q, parts[i - 1]);
    const h = q.params.thickness * q.params.count;
    parts[i] = { ...q, pos: [first.pos[0], bottom + h / 2, first.pos[2]] };
    bottom += h;
  });

  // 前の束・前の小分けを指していたものを、新しい小分けに付け替える
  const was = new Set([...old.map((q) => q.id), ...oldWraps.flatMap((w) => (w ? [w.id] : []))]);
  const outer = others.map((w) => (w.targets.some((t) => was.has(t)) ? { ...w, targets: [...w.targets.filter((t) => !was.has(t)), ...wraps.map((x) => x.id)] } : w));
  const at = p.parts.indexOf(first);
  const rest = p.parts.map((q) => (q.restsOn && was.has(q.restsOn) ? { ...q, restsOn: parts[n - 1].id } : q));
  const keep = (q: Part): boolean => !was.has(q.id);
  return settle({ ...p, wraps: [...wraps, ...outer], parts: [...rest.slice(0, at).filter(keep), ...parts, ...rest.slice(at).filter(keep)] });
}
