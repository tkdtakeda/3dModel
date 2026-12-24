/** 部品への操作。すべて「今の内容 → 新しい内容」の関数で、画面には触れない。 */
import * as THREE from 'three';
import { boundsOf, dropOnto, ensureShapes, place, type Box } from '../core/geometry';
import { newId, type LibraryItem, type Part, type Preset, type Project, type Quat, type Vec3 } from '../core/types';
import { pruneFinishes } from './finishes';
import { contents, paperBetween, prune } from './wraptree';

export const LAID: Quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2).toArray() as Quat;

export const partById = (p: Project, id: string | null): Part | undefined => p.parts.find((q) => q.id === id);

export function replaceParts(p: Project, next: Map<string, Part>): Project {
  return { ...p, parts: p.parts.map((q) => next.get(q.id) ?? q) };
}
export function patchPart(p: Project, id: string, patch: Partial<Part>): Project {
  return { ...p, parts: p.parts.map((q) => (q.id === id ? { ...q, ...patch } : q)) };
}

const shifted = (q: Part, d: Vec3): Part => ({ ...q, pos: [q.pos[0] + d[0], q.pos[1] + d[1], q.pos[2] + d[2]] });

/** 選んだ部品と、その上に載っているものすべて */
export function withRiders(p: Project, ids: Iterable<string>): Set<string> {
  const out = new Set(ids);
  for (let grown = true; grown;) {
    grown = false;
    for (const q of p.parts) if (!out.has(q.id) && q.restsOn && out.has(q.restsOn)) { out.add(q.id); grown = true; }
  }
  return out;
}

export function withGroups(p: Project, ids: Iterable<string>): Set<string> {
  const out = new Set(ids);
  const groups = new Set(p.parts.filter((q) => out.has(q.id) && q.group).map((q) => q.group));
  for (const q of p.parts) if (q.group && groups.has(q.group)) out.add(q.id);
  return out;
}

/** 相手の上に載っている部品を、下から順に相手の今の高さへ合わせ直す */
export function settle(p: Project): Project {
  const done = new Map<string, Part>();
  const visiting = new Set<string>();
  const visit = (q: Part): Part => {
    const known = done.get(q.id);
    if (known) return known;
    const base = q.restsOn ? partById(p, q.restsOn) : undefined;
    let out = q;
    if (q.restsOn && (!base || visiting.has(q.id))) out = { ...q, restsOn: null };
    else if (base) {
      visiting.add(q.id);
      const b = visit(base);
      // いったん十分高く上げてから下ろす
      const lift = Math.max(0, place(b).max[1] - place(q).min[1]) + 1;
      const high = shifted(q, [0, lift, 0]);
      const { gap, on } = dropOnto(high, [b]);
      const down = gap - paperBetween(p, q, b);
      if (on) out = Math.abs(lift - down) < 1e-6 ? q : shifted(high, [0, -down, 0]);
      else out = { ...q, restsOn: null };
    }
    done.set(q.id, out);
    return out;
  };
  p.parts.forEach(visit);
  return { ...p, parts: p.parts.map((q) => done.get(q.id) ?? q) };
}

export interface MoveResult { project: Project; on: string | null }

/** まとまりを平行移動し、真下にあるものの上へ下ろす */
export function moveAndDrop(p: Project, ids: Set<string>, dx: number, dz: number): MoveResult {
  const others = p.parts.filter((q) => !ids.has(q.id) && !q.hidden);
  const top = boundsOf(others)?.max[1] ?? 0;
  const moving = p.parts.filter((q) => ids.has(q.id));
  const lift = Math.max(0, top - (boundsOf(moving)?.min[1] ?? 0)) + 1;
  const raised = moving.map((q) => shifted(q, [dx, lift, dz]));
  const bases = raised.filter((q) => !q.restsOn || !ids.has(q.restsOn));
  const drops = new Map(bases.map((q) => [q.id, dropOnto(q, others)]));
  const gap = Math.min(...[...drops.values()].map((d) => d.gap));
  const next = new Map<string, Part>();
  let on: string | null = null;
  for (const q of raised) {
    const d = drops.get(q.id);
    const touching = d && d.gap - gap < 0.01;
    if (touching && d.on) on = d.on;
    next.set(q.id, { ...shifted(q, [0, -gap, 0]), restsOn: d ? (touching ? d.on : null) : q.restsOn });
  }
  return { project: replaceParts(p, next), on };
}

/** 上下を含めてそのまま動かす（微調整・数値入力）。載っている相手との関係は、高さを変えたときだけ切れる。 */
export function shift(p: Project, ids: Set<string>, d: Vec3): Project {
  const all = withRiders(p, ids);
  const next = new Map<string, Part>();
  for (const q of p.parts) if (all.has(q.id)) {
    const cut = d[1] !== 0 && ids.has(q.id) && !(q.restsOn && all.has(q.restsOn));
    next.set(q.id, { ...shifted(q, d), restsOn: cut ? null : q.restsOn });
  }
  return settle(replaceParts(p, next));
}

/** 寸法や向きを変える。底の高さと左右・前後の中心は変えない。 */
export async function reshape(p: Project, id: string, patch: Pick<Partial<Part>, 'params' | 'rot' | 'contours'>): Promise<Project> {
  const q = partById(p, id);
  if (!q) return p;
  const next = { ...q, ...patch };
  await ensureShapes([next]);
  const a = place(q), b = place(next);
  const fixed = shifted(next, [
    (a.min[0] + a.max[0] - b.min[0] - b.max[0]) / 2, a.min[1] - b.min[1], (a.min[2] + a.max[2] - b.min[2] - b.max[2]) / 2,
  ]);
  return settle(replaceParts(p, new Map([[id, fixed]])));
}

export function turned(rot: Quat, axis: 'x' | 'y' | 'z', deg: number): Quat {
  const v = new THREE.Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);
  return new THREE.Quaternion().setFromAxisAngle(v, THREE.MathUtils.degToRad(deg)).multiply(new THREE.Quaternion(...rot)).normalize().toArray() as Quat;
}

export function uniqueName(p: Project, name: string): string {
  const base = name.replace(/（[^）]*）/g, '').trim() || name;
  if (!p.parts.some((q) => q.name === base)) return base;
  for (let i = 2; ; i++) if (!p.parts.some((q) => q.name === `${base} ${i}`)) return `${base} ${i}`;
}

export async function fromPreset(p: Project, s: Preset): Promise<Part> {
  const part: Part = {
    // 資材は同じ名前で数えるので、番号を付けない
    id: newId(), name: s.material ? s.label.replace(/（[^）]*）/g, '') : uniqueName(p, s.label), kind: s.kind, params: { ...s.params }, contours: [], pos: [0, 0, 0],
    rot: s.lay ? LAID : [0, 0, 0, 1], color: s.color, restsOn: null, group: null, hidden: false, sample: false,
    material: s.material && { ...s.material },
  };
  await ensureShapes([part]);
  return onFloor(part);
}

export async function fromLibrary(i: LibraryItem): Promise<Part | null> {
  if (!i.shape) return null;
  const { code, unit, note } = i;
  const part: Part = { ...structuredClone(i.shape), id: newId(), name: i.name, pos: [0, 0, 0], restsOn: null, group: null, hidden: false, sample: false, material: { code, unit, note } };
  await ensureShapes([part]);
  return onFloor(part);
}

export function onFloor(q: Part): Part { return shifted(q, [0, -place(q).min[1], 0]); }

const add = (p: Project, q: Part): Project => ({ ...p, parts: [...p.parts, q] });

const centerXZ = (q: Part): [number, number] => {
  const b = place(q);
  return [(b.min[0] + b.max[0]) / 2, (b.min[2] + b.max[2]) / 2];
};

/** 空いている場所（今あるものの右どなり）に置く */
export function addBeside(p: Project, q: Part): Project {
  const all = boundsOf(p.parts.filter((o) => !o.hidden));
  if (!all) return add(p, q);
  const b = place(q);
  const z = (all.min[2] + all.max[2]) / 2 - centerXZ(q)[1];
  return add(p, shifted(q, [Math.round(all.max[0] + 100 - b.min[0]), 0, z]));
}

export function putOnTop(p: Project, id: string, targetId: string): Project {
  const q = partById(p, id), t = partById(p, targetId);
  if (!q || !t) return p;
  const [ax, az] = centerXZ(q), [bx, bz] = centerXZ(t);
  const ids = withRiders(p, [id]);
  if (ids.has(targetId)) return p;
  const next = new Map(p.parts.filter((o) => ids.has(o.id)).map((o) => [o.id, shifted(o, [bx - ax, 0, bz - az])]));
  const me = next.get(id);
  if (me) next.set(id, { ...me, restsOn: targetId });
  return settle(replaceParts(p, next));
}
export const addOnTop = (p: Project, q: Part, targetId: string): Project => putOnTop(add(p, q), q.id, targetId);

/** 相手と、その上に載っているものの間に差し込む。支えられないものが出るときは null。 */
export function addBetween(p: Project, q: Part, targetId: string): Project | null {
  const riders = p.parts.filter((o) => o.restsOn === targetId && !o.hidden);
  let out = addOnTop(p, q, targetId);
  const base = partById(out, q.id)!;
  const height = place(base).max[1] - place(base).min[1];
  for (const r of riders) {
    const { gap, on } = dropOnto(shifted(r, [0, height + 1, 0]), [base]);
    if (!on) return null;
    out = shift(out, new Set([r.id]), [0, height + 1 - gap, 0]);
    out = patchPart(out, r.id, { restsOn: q.id });
  }
  return out;
}

/** 相手の下にすべり込ませる。相手とその上に載っているものは、その分だけ持ち上がる。 */
export function putUnder(p: Project, id: string, targetId: string): Project {
  const q = partById(p, id), t = partById(p, targetId);
  if (!q || !t || id === targetId) return p;
  const [ax, az] = centerXZ(q), [bx, bz] = centerXZ(t);
  const base = { ...onFloor(shifted(q, [bx - ax, 0, bz - az])), restsOn: t.restsOn === id ? q.restsOn : t.restsOn };
  return settle(replaceParts(p, new Map([[id, base], [targetId, { ...t, restsOn: id }]])));
}
export const addUnder = (p: Project, q: Part, targetId: string): Project => putUnder(add(p, q), q.id, targetId);

/** まとまりを崩さずに、相手（1 つか、ひとまとまり）の中心の真上・真下へ動かす */
export function placeTogether(p: Project, ids: Set<string>, target: Set<string>, where: 'top' | 'under', center?: Box): Project {
  // 相手のほうが自分に載っているときは、先に関係を切る（自分ごと動いてしまうため）
  const cut = (q: Part, by: Set<string>): Part => (by.has(q.id) && q.restsOn && !by.has(q.restsOn) ? { ...q, restsOn: null } : q);
  const above = withRiders(p, ids);
  const riding = new Set([...target].filter((id) => above.has(id) && !ids.has(id)));
  const free = { ...p, parts: p.parts.map((q) => cut(cut(q, ids), riding)) };
  const me = boundsOf(free.parts.filter((q) => ids.has(q.id)));
  let it = boundsOf(free.parts.filter((q) => target.has(q.id)));
  if (!me || !it) return p;
  it = center ?? it;
  const d = (k: 0 | 2): number => (it!.min[k] + it!.max[k] - me.min[k] - me.max[k]) / 2;
  if (where === 'top') return moveAndDrop(free, withRiders(free, ids), d(0), d(2)).project;
  // 相手をいったんよけて自分を置き、その上へ相手を戻す
  const lifted = withRiders(free, target);
  const rest = { ...free, parts: free.parts.filter((q) => !lifted.has(q.id) || ids.has(q.id)) };
  const laid = new Map(moveAndDrop(rest, ids, d(0), d(2)).project.parts.map((q) => [q.id, q]));
  return moveAndDrop(replaceParts(free, laid), new Set([...lifted].filter((id) => !ids.has(id))), 0, 0).project;
}

export function dropToFloor(p: Project, ids: Set<string>): Project {
  const all = withRiders(p, ids);
  const low = boundsOf(p.parts.filter((q) => all.has(q.id)))?.min[1] ?? 0;
  return shift(p, ids, [0, -low, 0]);
}

/** 左右・前後の中心を、相手（最後に選んだもの以外は動く）にそろえる */
export function alignCenters(p: Project, ids: Set<string>, targetId: string): Project {
  const t = partById(p, targetId);
  if (!t) return p;
  const [bx, bz] = centerXZ(t);
  let out = p;
  // ひとまとまりは、形を崩さずに中心を合わせる
  const chosen = p.parts.filter((q) => ids.has(q.id));
  if (chosen.length > 1 && chosen[0].group && chosen.every((q) => q.group === chosen[0].group)) {
    const b = boundsOf(chosen)!, to = boundsOf(p.parts.filter((q) => withGroups(p, [targetId]).has(q.id)))!;
    return shift(p, ids, [(to.min[0] + to.max[0] - b.min[0] - b.max[0]) / 2, 0, (to.min[2] + to.max[2] - b.min[2] - b.max[2]) / 2]);
  }
  for (const id of ids) {
    const q = partById(out, id);
    if (!q || id === targetId || withRiders(out, [id]).has(targetId)) continue;
    const [ax, az] = centerXZ(q);
    if (Math.hypot(bx - ax, bz - az) > 1e-9) out = shift(out, new Set([id]), [bx - ax, 0, bz - az]);
  }
  return out;
}

export function removeParts(p: Project, ids: Set<string>): Project {
  const wraps = prune(p.wraps, ids);
  // 支えがなくなったものは宙に浮かせず、その場で下ろす
  const orphans = p.parts.filter((q) => !ids.has(q.id) && q.restsOn && ids.has(q.restsOn)).map((q) => q.id);
  let out: Project = { ...p, wraps, parts: p.parts.filter((q) => !ids.has(q.id)), finishes: pruneFinishes(p.finishes, ids) };
  out = pruneDecks(out);
  for (const id of orphans) out = moveAndDrop(out, withRiders(out, [id]), 0, 0).project;
  return orphans.length ? settle(out) : out;
}

/** 部品がなくなった・ばらした台の組み方を消す */
export const pruneDecks = (p: Project): Project => ({ ...p, decks: p.decks.filter((d) => p.parts.some((q) => q.group === d.id)) });

export function duplicate(p: Project, ids: Set<string>): { project: Project; ids: string[] } {
  const src = p.parts.filter((q) => ids.has(q.id));
  const box = boundsOf(src);
  if (!box) return { project: p, ids: [] };
  const map = new Map(src.map((q) => [q.id, newId()]));
  const groups = new Map<string, string>();
  const dx = Math.round(box.max[0] - box.min[0] + 50);
  // 選んだものだけを包んでいる紙は、一緒に写す
  const papers = p.wraps.filter((w) => contents(p, w).every((q) => ids.has(q.id)));
  for (const w of papers) map.set(w.id, newId());
  let out = p;
  for (const q of src) {
    if (q.group && !groups.has(q.group)) groups.set(q.group, newId());
    out = add(out, {
      ...shifted(q, [dx, 0, 0]), id: map.get(q.id)!, sample: false,
      group: q.group ? groups.get(q.group)! : null, restsOn: q.restsOn ? map.get(q.restsOn) ?? null : null,
    });
  }
  out = { ...out, wraps: [...out.wraps, ...papers.map((w) => ({
    ...w, id: map.get(w.id)!, sample: false, set: w.set ? groups.get(w.set) ?? null : null, targets: w.targets.flatMap((t) => map.get(t) ?? []),
  }))] };
  out = {
    ...out,
    decks: [...out.decks, ...p.decks.filter((d) => groups.has(d.id)).map((d) => ({ ...d, id: groups.get(d.id)!, sample: false }))],
    // 選んだものだけに掛けたバンドなども、一緒に写す
    finishes: [...out.finishes, ...p.finishes.filter((f) => f.scope === 'pick' && f.targets.every((t) => ids.has(t))).map((f) => ({ ...f, id: newId(), sample: false, targets: f.targets.map((t) => map.get(t)!) }))],
  };
  const made = new Set(src.map((q) => map.get(q.id)!));
  return { project: moveAndDrop(out, made, 0, 0).project, ids: [...made] };
}

/** 載っている相手からはみ出している長さ（なければ null） */
export function overhang(p: Project, q: Part): { base: string; x: number; z: number } | null {
  const t = partById(p, q.restsOn);
  // 蓋は荷より大きいのが普通なので、数えない
  if (!t || q.kind === 'lid' || (q.group && q.group === t.group)) return null;
  // 台や、同じ高さに並べた角棒は、ひとまとまりの受けとみる
  const top = place(t).max[1];
  const a = place(q), b = boundsOf(p.parts.filter((o) => o === t || (t.group && o.group === t.group) || (o.kind === t.kind && o.name === t.name && Math.abs(place(o).max[1] - top) < 0.5)))!;
  const over = (k: 0 | 2): number => Math.max(0, b.min[k] - a.min[k], a.max[k] - b.max[k]);
  const [x, z] = [over(0), over(2)];
  return x > 0.5 || z > 0.5 ? { base: t.name, x, z } : null;
}
