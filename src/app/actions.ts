/** 利用者の操作 1 つひとつ。内容の変更 → 知らせ、までを受け持つ。 */
import { backend, latestOnly, type UserError } from '../core/backend';
import { copyTable } from '../core/clipboard';
import { ensureShapes, shapeOf } from '../core/geometry';
import { emptyProject, newId, today, type Bom, type DrawingOptions, type FaceState, type LibraryItem, type Material, type Part, type Preset, type Project, type Reveal, type Vec3, type WrapInfo } from '../core/types';
import { addExtra, material, removeExtra, sameMaterial, type ExtraDraft } from '../ops/materials';
import { makeRow, type RowSpec } from '../ops/arrange';
import * as ops from '../ops/parts';
import { countsOf, packProblem, packsOf, packText, repack, specOf, type PackSpec } from '../ops/packs';
import { clearSamples, mergeSample, nameOf, newWrap, PLAIN, removeWrap, sampleCount, wrapTargets } from '../ops/project';
import { contents, isOutermost, outsides, related, siblings } from '../ops/wraptree';
import type { Context } from './context';

export class Actions {
  /** 開くパネルを切り替える（画面側が差し込む） */
  openPanel: (id: string | null) => void = () => {};
  /** 図面の画面を、指定の出し方で開く（画面側が差し込む） */
  showDrawing: (style: DrawingOptions['style']) => void = () => {};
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
      this.put(await ops.fromPreset(this.p, s), s.under);
    });
  }
  /** 選んでいる部品との関係を見て、敷く・載せる・横に置くを決める */
  private put(part: Part, under: boolean): void {
    const chosen = this.c.store.selected;
    const near = chosen.length === 1 ? chosen[0] : undefined;
    const how = near ? this.relationTo(near, under, part.kind) : 'beside';
    let next: Project, message: string;
    if (near && how === 'under') {
      next = ops.addUnder(this.p, part, near.id);
      message = `「${near.name}」の下に敷きました`;
    } else if (near && how === 'top' && under && this.p.parts.some((q) => q.restsOn === near.id && !q.hidden)) {
      // もう荷が載っているパレットに角材・松板を足すときは、荷との間に入れる
      const between = ops.addBetween(this.p, part, near.id);
      next = between ?? ops.addBeside(this.p, part);
      message = between ? `「${near.name}」と荷の間に入れました` : `「${part.name}」を横に置きました。1 つでは荷を支えられないので、並べてから荷を載せてください`;
    } else if (near && how === 'top') {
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
  }
  /** パレットはいちばん下、角材・松板はその上、製品はさらに上。資材どうしは横に置く。 */
  private relationTo(near: Part, under: boolean, kind: string): 'under' | 'top' | 'beside' {
    if (!this.isBase(near)) return under ? 'under' : 'beside';
    if (!under) return 'top';
    if (near.kind === 'pallet') return kind === 'pallet' ? 'beside' : 'top';
    return kind === 'pallet' ? 'under' : 'beside';
  }
  /** 敷くためのもの（パレット・角材など）か */
  isBase(q: Part): boolean {
    return q.kind === 'pallet' || !!q.material;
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

  // ── 使用資材 ──
  /** 名前を変える。同じ資材は一緒に変える（1 つだけ変えると、数が割れてしまうため）。 */
  rename(id: string, name: string): void { this.editPeers(id, 'name', (q) => ({ ...q, name })); }
  editMaterial(id: string, patch: Partial<Material>): void {
    this.editPeers(id, Object.keys(patch)[0], (q) => (q.material ? { ...q, material: { ...q.material, ...patch } } : q));
  }
  /** 入力の途中でたまたま別の資材と同じ名前になっても巻き込まないよう、相手は入力を始めたときに決める */
  private peers: { session: number; id: string; ids: Set<string> } | null = null;
  private editPeers(id: string, key: string, fn: (q: Part) => Part): void {
    const q = ops.partById(this.p, id);
    if (!q) return;
    const { session } = this.c.store;
    if (this.peers?.session !== session || this.peers.id !== id) this.peers = { session, id, ids: new Set(sameMaterial(this.p, q)) };
    const { ids } = this.peers;
    this.c.store.commit({ ...this.p, parts: this.p.parts.map((o) => (ids.has(o.id) ? fn(o) : o)) }, `${key}:${id}`);
  }
  useAsMaterial(id: string, on: boolean): void { this.patch(id, { material: on ? material() : null }); }
  libraryDraft(q: Part): Omit<LibraryItem, 'id'> {
    const { kind, params, contours, rot, color } = q;
    return { name: q.name, size: this.sizeText(q), ...(q.material ?? material()), shape: { kind, params, contours, rot, color } };
  }
  registerPart(id: string): Promise<void> {
    return this.guard(async () => {
      const q = ops.partById(this.p, id);
      if (!q) return;
      await this.c.library.put(this.libraryDraft(q));
      this.c.toasts.show('ok', `「${q.name}」を部品棚の「登録した資材」に入れました`);
    });
  }
  useLibrary(i: LibraryItem): Promise<void> {
    return this.guard(async () => {
      const part = await ops.fromLibrary(i);
      if (part) this.put(part, true);
      else {
        const { name, size, code, unit, note } = i;
        this.c.store.commit(addExtra(this.p, { name, size, count: 1, material: { code, unit, note } }));
        this.told('ok', `「${name}」を使用資材の一覧に 1 ${unit} 足しました`);
      }
    });
  }
  forget(i: LibraryItem): Promise<void> {
    return this.guard(async () => {
      const before = this.c.library.items;
      await this.c.library.remove(i.id);
      this.c.toasts.show('info', `「${i.name}」の登録を消しました。置いてある部品はそのままです`, { label: '元に戻す', run: () => void this.guard(() => this.c.library.replace(before)) });
    });
  }
  exportLibrary(): Promise<void> {
    return this.guard(async () => {
      const path = await backend.libraryExport(this.c.library.items);
      if (path) this.c.toasts.show('ok', `登録した資材 ${this.c.library.items.length} 件を書き出しました：${path}`);
    });
  }
  importLibrary(): Promise<void> {
    return this.guard(async () => {
      const items = await backend.libraryImport();
      if (!items) return;
      const before = this.c.library.items;
      const { added, updated } = await this.c.library.merge(items);
      this.c.toasts.show('ok', `資材を読み込みました（追加 ${added} 件・上書き ${updated} 件）`, { label: '元に戻す', run: () => void this.guard(() => this.c.library.replace(before)) });
    });
  }
  addExtra(d: ExtraDraft, register: boolean): void {
    this.c.store.commit(addExtra(this.p, d));
    this.told('ok', `「${d.name}」を一覧に足しました`);
    if (register) void this.guard(() => this.c.library.put({ name: d.name, size: d.size, ...d.material, shape: null }));
  }
  removeExtra(id: string): void {
    this.c.store.commit(removeExtra(this.p, id));
    this.told('info', '一覧から外しました');
  }
  exportMaterials(): Promise<void> {
    return this.guard(async () => {
      const project = this.p;
      const data = await backend.core<string>('materials_xlsx', { project, date: today() });
      const path = await backend.exportDrawing({ format: 'xlsx', name: `${project.name}_使用資材`, data: [data], px: [0, 0], paper: [0, 0] });
      if (path) this.c.toasts.show('ok', `一覧を保存しました：${path}`);
    });
  }
  copyMaterials(b: Bom): void {
    try {
      copyTable([['品名', '品番・資材コード', '寸法 (mm)', '1 梱包の数', '合計', '単位', '備考'], ...b.lines.map((l) => [l.name, l.code, l.size, l.count, l.total, l.unit, l.note])]);
      this.c.toasts.show('ok', `${b.lines.length} 行をコピーしました。Excel で Ctrl+V を押すと貼り付きます`);
    } catch (e) { this.fail(e); }
  }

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
  makeRow(id: string, spec: RowSpec): void {
    try {
      const r = makeRow(this.p, id, spec);
      this.c.store.commit(r.project);
      this.c.store.select(r.ids);
      this.frame();
      this.told('ok', `${r.ids.length} 個を並べました`);
    } catch (e) { this.fail(e); }
  }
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
  async load(p: Project, path: string | null, dirty = false): Promise<void> {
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
