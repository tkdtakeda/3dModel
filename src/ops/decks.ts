/** 手作りの台・蓋（部品のまとまり）を置く・組み直す。1 本ずつの寸法は Rust（deck.rs）が出す。 */
import { backend } from '../core/backend';
import { boundsOf, ensureShapes, type Box } from '../core/geometry';
import { newId, type Deck, type DeckLayer, type LibraryItem, type Part, type Project, type Vec3 } from '../core/types';
import { moveAndDrop, placeTogether, withGroups, withRiders } from './parts';

/** 選んだものが、ちょうど 1 つの手作りの台なら、その組み方 */
export function deckOf(p: Project, parts: Part[]): Deck | undefined {
  const g = parts[0]?.group;
  return g && parts.every((q) => q.group === g) ? p.decks.find((d) => d.id === g) : undefined;
}
/** 人の目で見た個数：手作りの台は、材が何本でも 1 つと数える */
export function countThings(p: Project, ids: string[]): number {
  return new Set(ids.map((id) => {
    const g = p.parts.find((q) => q.id === id)?.group;
    return g && p.decks.some((d) => d.id === g) ? g : id;
  })).size;
}
export async function buildDeck(deck: Deck): Promise<Part[]> {
  const parts = await backend.core<Part[]>('deck', deck);
  await ensureShapes(parts);
  return parts;
}
const move = (parts: Part[], d: Vec3): Part[] => parts.map((q) => ({ ...q, pos: [q.pos[0] + d[0], q.pos[1] + d[1], q.pos[2] + d[2]] }));

/** 今ある物の右どなり・荷の下・荷の上に、まとまりを置く */
export function putSet(p: Project, parts: Part[], deck: Deck | null, target: ReadonlySet<string>, where: 'under' | 'top', center?: Box): Project {
  const all = boundsOf(p.parts.filter((q) => !q.hidden)), me = boundsOf(parts)!;
  const beside: Vec3 = [all ? Math.round(all.max[0] + 100 - me.min[0]) : 0, -me.min[1], all ? (all.min[2] + all.max[2] - me.min[2] - me.max[2]) / 2 : 0];
  const next: Project = { ...p, parts: [...p.parts, ...move(parts, beside)], decks: deck ? [...p.decks, deck] : p.decks };
  const ids = new Set(parts.map((q) => q.id));
  return target.size ? placeTogether(next, ids, withGroups(p, target), where, center) : next;
}

/** 溝を付ける段：台はいちばん下、蓋はいちばん上 */
export const grooveLayer = (d: Deck): DeckLayer => (d.place === 'top' ? d.layers[0] : d.layers.at(-1)!);
/** 段の材ごとに、溝を切るかどうか */
export const grooveFlags = (l: DeckLayer): boolean[] => Array.from({ length: l.count }, (_, i) => l.groove > 0 && (l.grooveAt.length !== l.count || l.grooveAt[i]));
/**
 * 自動の段は、バンドが通る材だけに溝を切る。まだどの材にも通っていなければ、溝の形が見えるように全部に切る。
 * 溝は外形を変えないので、組み直さずに材の寸法だけを書き換える。変わりがなければ同じものを返す。
 */
export function fitGrooves(p: Project, used: ReadonlySet<string>): Project {
  let { parts } = p;
  const decks = p.decks.map((d) => {
    const l = grooveLayer(d);
    if (!l.grooveAuto || !l.groove || l.section !== 'box') return d;
    const mine = parts.filter((q) => q.group === d.id && (q.params.groove ?? 0) > 0);
    // 1 本ずつ消した台は、段の並びと対応が取れないので触らない
    if (mine.length !== l.count) return d;
    const hit = mine.map((q) => used.has(q.id)), at = hit.some((v) => v) ? hit : hit.map(() => true);
    if (at.every((v, i) => v === mine[i].params.grooveDepth > 0)) return d;
    const depth = new Map(mine.map((q, i) => [q.id, at[i] ? Math.max(0.1, l.grooveDepth) : 0]));
    parts = parts.map((q) => (depth.has(q.id) ? { ...q, params: { ...q.params, grooveDepth: depth.get(q.id)! } } : q));
    return { ...d, layers: d.layers.map((x) => (x === l ? { ...x, grooveAt: at } : x)) };
  });
  return parts === p.parts ? p : { ...p, parts, decks };
}
/** 上蓋の桟を、台の枕木と同じ並びにする（溝が上下でそろい、バンドがまっすぐ通る） */
export function alignLid(lid: Deck, base: Deck): Deck {
  const [bar, leg] = [grooveLayer(lid), grooveLayer(base)];
  const { dir, count, width, widths, span } = leg;
  return { ...lid, layers: [{ ...bar, dir, count, width, widths, span }, ...lid.layers.slice(1).map((l) => ({ ...l, dir: dir === 'x' ? 'z' as const : 'x' as const }))] };
}

/** 荷を受けているパレットや台。`direct` なら、すぐ下にあるときだけ返す。 */
export function baseOf(p: Project, load: Part[], direct = false): { box: Box; corner: number; deck: Deck | null } | null {
  let q: Part | undefined = load[0];
  const mine = new Set(load.map((x) => x.id));
  for (let hops = 0; q && hops <= p.parts.length; hops++) {
    const d = p.decks.find((x) => x.id === q!.group && x.place === 'under') ?? null;
    if (d || q.kind === 'pallet') return { box: boundsOf(d ? p.parts.filter((x) => x.group === d.id) : [q])!, corner: d?.form === 'octagon' ? d.corner : 0, deck: d };
    if (direct && !mine.has(q.id)) return null;
    const under: string | null = q.restsOn;
    q = under ? p.parts.find((x) => x.id === under) : undefined;
  }
  return null;
}
/** 台と同じ外形の、平らな板や紙の寸法 */
export function sameOutline(params: Record<string, number>, box: Box, corner: number): Record<string, number> {
  const size = (k: 0 | 2): number => Math.round((box.max[k] - box.min[k]) * 10) / 10;
  return { ...params, form: corner ? 1 : 0, width: size(0), depth: size(2), ...(corner ? { corner } : {}) };
}

/** 組み方を変えて、同じ場所に作り直す。載っていた物は載せ直す。 */
export function rebuildDeck(p: Project, deck: Deck, parts: Part[]): Project {
  const old = p.parts.filter((q) => q.group === deck.id);
  const a = boundsOf(old), b = boundsOf(parts);
  if (!a || !b) return p;
  const was = new Set(old.map((q) => q.id));
  const base = old.find((q) => q.restsOn && !was.has(q.restsOn))?.restsOn ?? null;
  const { color, hidden } = old[0];
  const tinted = old.every((q) => q.color === color);
  const made = move(parts, [(a.min[0] + a.max[0]) / 2 - (b.min[0] + b.max[0]) / 2, a.min[1] - b.min[1], (a.min[2] + a.max[2]) / 2 - (b.min[2] + b.max[2]) / 2])
    .map((q) => ({ ...q, restsOn: q.restsOn ?? base, hidden, color: tinted ? color : q.color }));
  const riders = p.parts.filter((q) => !was.has(q.id) && q.restsOn && was.has(q.restsOn)).map((q) => q.id);
  const at = p.parts.indexOf(old[0]);
  const keep = (q: Part): boolean => !was.has(q.id);
  let out: Project = {
    ...p, decks: p.decks.map((d) => (d.id === deck.id ? deck : d)),
    parts: [...p.parts.slice(0, at).filter(keep), ...made, ...p.parts.slice(at).filter(keep)],
    // 台ごと包んでいる紙・締めているバンドは、新しい材を指すようにする
    wraps: p.wraps.map((w) => (w.targets.some((t) => was.has(t)) ? { ...w, targets: [...w.targets.filter((t) => !was.has(t)), ...made.map((q) => q.id)] } : w)),
    finishes: p.finishes.map((f) => (f.targets.some((t) => was.has(t)) ? { ...f, targets: [...f.targets.filter((t) => !was.has(t)), ...made.map((q) => q.id)] } : f)),
  };
  if (riders.length) out = moveAndDrop(out, withRiders(out, withGroups(out, riders)), 0, 0).project;
  return out;
}

export const newLayer = (d: Deck): DeckLayer => ({
  id: newId(), name: '材', dir: d.layers[0]?.dir === 'x' ? 'z' : 'x', count: 3, width: 90, height: 45, section: 'box', top: 40, span: 0, widths: [], groove: 0, grooveDepth: 10, grooveAt: [], grooveAuto: true,
});

/** 登録したまとまりから、新しい部品一式を作る */
export async function fromSet(i: LibraryItem): Promise<{ parts: Part[]; deck: Deck | null }> {
  const set = structuredClone(i.set!);
  await ensureShapes(set.parts);
  const group = newId();
  const ids = new Map(set.parts.map((q) => [q.id, newId()]));
  return {
    parts: set.parts.map((q) => ({ ...q, id: ids.get(q.id)!, group, restsOn: q.restsOn ? ids.get(q.restsOn) ?? null : null, hidden: false, sample: false })),
    deck: set.deck && { ...set.deck, id: group, sample: false },
  };
}
