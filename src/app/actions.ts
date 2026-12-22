/** 利用者の操作 1 つひとつ。内容の変更 → 知らせ、までを受け持つ。 */
import { backend, latestOnly, type UserError } from '../core/backend';
import { ensureShapes, shapeOf } from '../core/geometry';
import { emptyProject, newId, type FaceState, type Part, type Preset, type Project, type Reveal, type Vec3, type WrapInfo } from '../core/types';
import * as ops from '../ops/parts';
import { countsOf, packProblem, packsOf, packText, repack, specOf, type PackSpec } from '../ops/packs';
import { clearSamples, mergeSample, nameOf, newWrap, PLAIN, removeWrap, sampleCount, upgrade, wrapTargets } from '../ops/project';
import { contents, isOutermost, outsides, related, siblings } from '../ops/wraptree';
import type { Context } from './context';

export class Actions {
  /** 開くパネルを切り替える（画面側が差し込む） */
  openPanel: (id: string | null) => void = () => {};
  selectedWrap: string | null = null;

  constructor(private readonly c: Omit<Context, 'actions'>) {}

  private get p(): Project { return this.c.store.project; }
  /** 「元に戻す」付きの知らせ。次の変更をしたら消す（別の操作を戻してしまわないように）。 */
  private told(tone: 'ok' | 'info', text: string): void {
    const close = this.c.toasts.show(tone, text, { label: '元に戻す', run: () => { off(); this.c.store.undo(); } });
    const offs = (['project', 'mode'] as const).map((t) => this.c.store.on(t, () => { off(); close(); }));
    const off = (): void => offs.forEach((f) => f());
  }

  fail = (e: unknown): void => { this.c.toasts.show('error', (e as Error).message); };
  private async guard(fn: () => Promise<void>): Promise<void> {
    try { await fn(); } catch (e) { this.fail(e); }
  }

  /** 新しく置いたものが画面の外なら、全体が見えるように引く */
  frame(force = false): void {
    const b = this.c.wraps.bounds();
    this.c.stage.fitRange(b);
    if (!b) return;
    const at = this.c.stage.camera.position.clone();
    const ends = [b.min, b.max];
    const outside = ends.some((x) => ends.some((y) => ends.some((z) => !this.c.stage.inView(at.set(x[0], y[1], z[2])))));
    if (force || outside) this.c.stage.look('keep', b);
  }

  // ── 置く ──
  addPreset(s: Preset): Promise<void> {
    return this.guard(async () => {
      const part = await ops.fromPreset(this.p, s);
      const chosen = this.c.store.selected;
      const near = chosen.length === 1 ? chosen[0] : undefined;
      const nearIsBase = !!near && this.isBase(near);
      let next: Project, message: string;
      if (near && s.under && !nearIsBase) {
        next = ops.addUnder(this.p, part, near.id);
        message = `「${near.name}」の下に敷きました`;
      } else if (near && nearIsBase && !s.under) {
        next = ops.addOnTop(this.p, part, near.id);
        message = `「${near.name}」の上に載せました`;
      } else {
        next = ops.addBeside(this.p, part);
        message = `「${part.name}」を置きました`;
      }
      this.c.store.commit(next);
      this.c.store.select([part.id]);
      this.frame(this.p.parts.length === 1);
      this.told('ok', message);
    });
  }
  /** 敷くためのもの（パレット・角材など）か */
  isBase(q: Part): boolean {
    return q.kind === 'pallet' || this.c.catalog.presets.some((s) => s.under && s.kind === q.kind && s.color === q.color);
  }

  addTraced(part: Part): void {
    this.c.store.commit(ops.addBeside(this.p, ops.onFloor(part)));
    this.c.store.select([part.id]);
    this.c.store.setMode('model');
    this.frame(true);
    this.told('ok', `「${part.name}」を作りました`);
  }

  // ── 変える ──
  private pending: { id: string; params: Record<string, number>; session: number } | null = null;
  private onParamError: (e: UserError | null) => void = () => {};
  private readonly reshapeLatest = latestOnly(
    async (a: { id: string; params: Record<string, number>; session: number }) => {
      const q = ops.partById(this.p, a.id);
      if (q) await ensureShapes([{ ...q, params: a.params }]);
      return a;
    },
    (a) => {
      void ops.reshape(this.p, a.id, { params: a.params }).then((next) => {
        this.c.store.commit(next, `params:${a.id}`, a.session);
        if (this.pending === a) this.pending = null;
        this.onParamError(null);
      });
    },
    (e) => this.onParamError(e),
  );
  /** 寸法を変える。直前に入れた値が矛盾で保留中なら、それも合わせて反映する。 */
  setParam(id: string, key: string, value: number, onError: (e: UserError | null) => void): void {
    const q = ops.partById(this.p, id);
    if (!q) return;
    const base = this.pending?.id === id ? this.pending.params : q.params;
    this.pending = { id, params: { ...base, [key]: value }, session: this.c.store.session };
    this.onParamError = onError;
    this.reshapeLatest(this.pending);
  }
  dropPending(): void { this.pending = null; this.onParamError = () => {}; }

  patch(id: string, patch: Partial<Part>, merge = ''): void { this.c.store.commit(ops.patchPart(this.p, id, patch), merge); }
  patchSelected(patch: Partial<Part>, merge = ''): void {
    const ids = this.c.store.selection;
    this.c.store.commit({ ...this.p, parts: this.p.parts.map((q) => (ids.has(q.id) ? { ...q, ...patch } : q)) }, merge);
  }
  turn(axis: 'x' | 'y' | 'z', deg: number): Promise<void> {
    return this.guard(async () => {
      let next = this.p;
      for (const q of this.c.store.selected) next = await ops.reshape(next, q.id, { rot: ops.turned(q.rot, axis, deg) });
      this.c.store.commit(next);
    });
  }
  nudge(d: Vec3, merge = ''): void {
    if (this.c.store.selection.size) this.c.store.commit(ops.shift(this.p, new Set(this.c.store.selection), d), merge);
  }

  // ── 重ねる・そろえる ──
  private async relate(hint: string, told: (t: Part) => string, fn: (p: Project, ids: Set<string>, target: string) => Project): Promise<void> {
    const ids = new Set(this.c.store.selection);
    const t = ops.partById(this.p, await this.c.interaction.pick(hint, ids));
    if (!t) return;
    this.c.store.commit(fn(this.p, ids, t.id));
    this.c.store.select(ids);
    this.frame();
    this.told('ok', told(t));
  }
  stackOn = (): Promise<void> => this.relate('上に載せる：載せる相手をクリック（Esc でやめる）', (t) => `「${t.name}」の上に載せました`,
    (p, ids, t) => [...ids].reduce((q, id) => ops.putOnTop(q, id, t), p));
  slideUnder = (): Promise<void> => this.relate('下に入れる：相手をクリック（Esc でやめる）', (t) => `「${t.name}」の下に入れました`,
    (p, ids, t) => [...ids].reduce((q, id) => ops.putUnder(q, id, t), p));
  center = (): Promise<void> => this.relate('中心をそろえる：相手をクリック（Esc でやめる）', (t) => `「${t.name}」と中心をそろえました`, ops.alignCenters);
  toFloor(): void { this.c.store.commit(ops.dropToFloor(this.p, new Set(this.c.store.selection))); }

  // ── まとめる・複製・隠す・消す ──
  group(): void { this.patchSelected({ group: newId() }); this.told('ok', 'まとめました。1 つ選ぶと全部動きます'); }
  ungroup(): void { this.patchSelected({ group: null }); this.told('ok', 'ばらしました'); }
  duplicate(): void {
    const r = ops.duplicate(this.p, new Set(this.c.store.selection));
    if (!r.ids.length) return;
    this.c.store.commit(r.project);
    this.c.store.select(r.ids);
    this.frame();
    this.told('ok', `${r.ids.length} 個を複製しました`);
  }
  setHidden(ids: string[], hidden: boolean): void {
    this.c.store.commit({ ...this.p, parts: this.p.parts.map((q) => (ids.includes(q.id) ? { ...q, hidden } : q)) });
    if (hidden) this.c.store.select([...this.c.store.selection].filter((i) => !ids.includes(i)));
  }
  remove(): void {
    const ids = new Set(this.c.store.selection);
    if (!ids.size) return;
    this.c.store.commit(ops.removeParts(this.p, ids));
    this.told('info', `${ids.size} 個を削除しました`);
  }

  // ── 包む ──
  get targets(): { ids: string[]; wrapped: number } { return wrapTargets(this.p, this.c.store.selection); }
  /** 小分けに包んだものが、まだ全体では包まれていない */
  get loosepacks(): boolean { return this.p.wraps.some((w) => w.set && isOutermost(this.p, w)); }
  wrap(): Promise<void> {
    return this.guard(async () => {
      const targets = this.targets.ids;
      if (!targets.length) return;
      const w = newWrap(this.p, targets);
      const all = { ...this.p, wraps: [...this.p.wraps, w] };
      const { info } = await backend.core<{ info: WrapInfo }>('wrap', { parts: contents(all, w), wraps: related(all, w), wrap: w });
      w.bore = !info.boreReason;
      this.c.store.commit({ ...this.p, wraps: [...this.p.wraps, w] });
      this.selectedWrap = w.id;
      this.c.store.select([]);
      this.openPanel('wrap');
      this.told('ok', targets.length === 1 ? `「${nameOf(this.p, targets[0])}」を包みました` : `${targets.length} 個をまとめて包みました`);
    });
  }
  removeWrap(id: string): void {
    this.c.store.commit(removeWrap(this.p, id));
    this.told('info', '包紙を外しました');
  }

  // ── 小分けに包む ──
  splitPacks(id: string, per: number): Promise<void> {
    return this.guard(async () => {
      const q = ops.partById(this.p, id);
      if (!q) return;
      const spec = { ...specOf([q]), per };
      const next = await repack(this.p, [q], spec);
      this.c.store.commit(next);
      const set = ops.partById(next, id)!.group;
      this.c.store.select(packsOf(next, set).map((x) => x.id));
      this.told('ok', `${packText(spec.total, per)} に分けて包みました`);
    });
  }
  private repackSpec: { set: string; spec: PackSpec; busy: boolean } | null = null;
  /** 今の分け方。全部の枚数が 1 包み分より少ない間も、入れた「何枚ごと」を忘れない。 */
  packSpec(set: string): PackSpec {
    const now = specOf(packsOf(this.p, set)), last = this.repackSpec;
    if (last?.set !== set) return now;
    const kept = countsOf(last.spec).join() === packsOf(this.p, set).map((q) => q.params.count).join();
    return last.busy ? last.spec : kept ? { ...now, per: last.spec.per } : now;
  }
  private readonly repackLatest = latestOnly(
    (a: { set: string; spec: PackSpec; session: number; done: (e: string | null) => void }) => repack(this.p, packsOf(this.p, a.set), a.spec),
    (next, a) => {
      this.repackSpec = { set: a.set, spec: a.spec, busy: false };
      this.c.store.commit(next, `pack:${a.set}`, a.session);
      this.c.store.select(packsOf(next, a.set).map((x) => x.id));
      a.done(null);
    },
    (e, a) => { this.repackSpec = null; a.done(e.message); },
  );
  repack(set: string, patch: Partial<PackSpec>, done: (e: string | null) => void): void {
    const packs = packsOf(this.p, set);
    if (!packs.length) return;
    // 続けて入れた値が、計算中の値を打ち消さないようにする
    const spec = { ...this.packSpec(set), ...patch };
    const why = packProblem(packs[0], spec.total, spec.per);
    if (why) { done(why); return; }
    this.repackSpec = { set, spec, busy: true };
    this.repackLatest({ set, spec, done, session: this.c.store.session });
  }

  // ── 中身を見せる ──
  private revealOf(id: string): Reveal {
    const w = this.p.wraps.find((x) => x.id === id);
    return (w && siblings(this.p, w).find((x) => x.reveal.mode !== 'none')?.reveal) ?? w?.reveal ?? PLAIN;
  }
  private putReveal(id: string, r: Reveal, all: boolean, merge = ''): void {
    const w = this.p.wraps.find((x) => x.id === id);
    if (!w) return;
    const set = siblings(this.p, w);
    // 小分けの「1 つだけ」は、いちばん上の包み。隣とぶつからず、見えやすい。
    const top = w.set ? packsOf(this.p, w.set).at(-1)?.id : undefined;
    const on = new Set(set.filter((x) => all || !top || x.targets.includes(top)).map((x) => x.id));
    const ids = new Set(set.map((x) => x.id));
    this.c.store.commit({ ...this.p, wraps: this.p.wraps.map((x) => (ids.has(x.id) ? { ...x, reveal: on.has(x.id) ? r : { ...r, mode: 'none' } } : x)) }, merge);
  }
  private allOpen(id: string): boolean {
    const w = this.p.wraps.find((x) => x.id === id);
    return !!w && siblings(this.p, w).every((x) => x.reveal.mode !== 'none');
  }
  setReveal(id: string, patch: Partial<Reveal>, merge = ''): void {
    const before = this.revealOf(id);
    const r = { ...before, ...patch };
    // 初めて「面ごと」にしたとき、何も変わらないと戸惑うので、見えやすい 2 面を透かしておく
    if (r.mode === 'faces' && !Object.values(r.faces).some((f) => f !== 'show')) r.faces = { top: 'clear', front: 'clear' };
    if (patch.mode) this.c.wraps.once(() => this.frame());
    this.putReveal(id, r, this.allOpen(id), merge && `${merge}:${id}`);
  }
  setFace(id: string, face: string, state: FaceState): void {
    const r = this.revealOf(id);
    this.putReveal(id, { ...r, faces: { ...r.faces, [face]: state } }, this.allOpen(id));
  }
  setRevealScope(id: string, all: boolean): void { this.putReveal(id, this.revealOf(id), all); }
  openOutside(id: string): void {
    const w = this.p.wraps.find((x) => x.id === id);
    if (!w) return;
    const outer = new Set(outsides(this.p, w).map((o) => o.id));
    this.c.store.commit({ ...this.p, wraps: this.p.wraps.map((o) => (outer.has(o.id) && o.reveal.mode === 'none' ? { ...o, reveal: { ...o.reveal, mode: 'corner' } } : o)) });
  }
  get showingInside(): boolean { return this.p.wraps.some((w) => w.reveal.mode !== 'none'); }
  /** いちばん外の紙の角を切って見せる。もう一度押すと、すべて閉じる。 */
  toggleInside(): void {
    const on = !this.showingInside;
    const wraps = this.p.wraps.map((w): typeof w => (on ? (isOutermost(this.p, w) ? { ...w, reveal: { ...w.reveal, mode: 'corner' } } : w) : { ...w, reveal: { ...w.reveal, mode: 'none' } }));
    this.c.store.commit({ ...this.p, wraps });
    if (!on) return;
    this.selectedWrap = wraps.find((w) => isOutermost(this.p, w))?.id ?? null;
    this.openPanel('wrap');
  }

  // ── はかる ──
  addMeasure(a: Vec3, b: Vec3): void { this.c.store.commit({ ...this.p, measures: [...this.p.measures, { id: newId(), a, b, sample: false }] }); }
  removeMeasure(id: string): void { this.c.store.commit({ ...this.p, measures: this.p.measures.filter((m) => m.id !== id) }); }

  // ── サンプル ──
  loadSample(id: string): Promise<void> {
    return this.guard(async () => {
      const sample = await backend.core<Project>('sample', id);
      await ensureShapes(sample.parts);
      this.c.store.commit(mergeSample(this.p, sample));
      this.c.store.select([]);
      this.c.store.setMode('model');
      this.frame(true);
      this.told('ok', `サンプル「${sample.name}」を読み込みました`);
    });
  }
  clearSamples(): void {
    const n = sampleCount(this.p);
    this.c.store.commit(clearSamples(this.p));
    this.told('ok', `サンプル ${n} 件を消しました。自分で作ったものは残しています`);
  }

  // ── ファイル ──
  newProject(): void {
    this.c.store.commit(emptyProject());
    this.c.store.detachFile();
    this.told('info', '新しく始めました');
  }
  open(): Promise<void> {
    return this.guard(async () => {
      const f = await backend.open();
      if (!f) return;
      await this.load(f.project, f.path);
      this.c.toasts.show('ok', `「${f.project.name}」を開きました`);
    });
  }
  async load(file: Project, path: string | null, dirty = false): Promise<void> {
    const p = upgrade(file);
    await ensureShapes(p.parts);
    this.c.store.load(p, path, dirty);
    this.c.store.setMode('model');
    this.frame(true);
  }
  save(as = false): Promise<void> {
    return this.guard(async () => {
      const project = this.p;
      const path = await backend.save(project, as ? null : this.c.store.filePath);
      if (!path) return;
      this.c.store.saved(path, project);
      this.c.toasts.show('ok', `保存しました：${path}`);
    });
  }
  sizeText(q: Part): string { return shapeOf(q)?.sizeText ?? ''; }
}
