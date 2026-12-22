/** 利用者の操作 1 つひとつ。内容の変更 → 知らせ、までを受け持つ。 */
import { backend, latestOnly, type UserError } from '../core/backend';
import { ensureShapes, shapeOf } from '../core/geometry';
import { emptyProject, newId, type Part, type Preset, type Project, type Vec3, type WrapInfo } from '../core/types';
import * as ops from '../ops/parts';
import { clearSamples, mergeSample, newWrap, sampleCount, wrapTargets } from '../ops/project';
import { visibleBounds } from '../view3d/layers';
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
    const b = visibleBounds(this.c.store);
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
  private pending: { id: string; params: Record<string, number> } | null = null;
  private onParamError: (e: UserError | null) => void = () => {};
  private readonly reshapeLatest = latestOnly(
    async (a: { id: string; params: Record<string, number> }) => {
      const q = ops.partById(this.p, a.id);
      if (q) await ensureShapes([{ ...q, params: a.params }]);
      return a;
    },
    (a) => {
      void ops.reshape(this.p, a.id, { params: a.params }).then((next) => {
        this.c.store.commit(next, `params:${a.id}`);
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
    this.pending = { id, params: { ...base, [key]: value } };
    this.onParamError = onError;
    this.reshapeLatest(this.pending);
  }
  dropPending(): void { this.pending = null; this.onParamError = () => {}; }

  patch(id: string, patch: Partial<Part>, merge = ''): void { this.c.store.commit(ops.patchPart(this.p, id, patch), merge); }
  patchSelected(patch: Partial<Part>): void {
    const ids = this.c.store.selection;
    this.c.store.commit({ ...this.p, parts: this.p.parts.map((q) => (ids.has(q.id) ? { ...q, ...patch } : q)) });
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
  setHidden(id: string, hidden: boolean): void {
    this.patch(id, { hidden });
    if (hidden) this.c.store.select([...this.c.store.selection].filter((i) => i !== id));
  }
  remove(): void {
    const ids = new Set(this.c.store.selection);
    if (!ids.size) return;
    this.c.store.commit(ops.removeParts(this.p, ids));
    this.told('info', `${ids.size} 個を削除しました`);
  }

  // ── 包む ──
  get targets(): Part[] { return wrapTargets(this.p, this.c.store.selection); }
  wrap(): Promise<void> {
    return this.guard(async () => {
      const targets = this.targets;
      if (!targets.length) return;
      const w = newWrap(this.p, targets);
      const { info } = await backend.core<{ info: WrapInfo }>('wrap', { parts: targets, wrap: w });
      w.bore = !info.boreReason;
      this.c.store.commit({ ...this.p, wraps: [...this.p.wraps, w] });
      this.selectedWrap = w.id;
      this.c.store.select([]);
      this.openPanel('wrap');
      this.told('ok', targets.length === 1 ? `「${targets[0].name}」を包みました` : `${targets.length} 個をまとめて包みました`);
    });
  }
  removeWrap(id: string): void {
    this.c.store.commit({ ...this.p, wraps: this.p.wraps.filter((w) => w.id !== id) });
    this.told('info', '包紙を外しました');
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
