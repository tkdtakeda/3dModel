/** 利用者の操作 1 つひとつ。内容の変更 → 知らせ、までを受け持つ。 */
import { backend, latestOnly, type UserError } from '../core/backend';
import { boundsOf } from '../core/geometry';
import { copyTable } from '../core/clipboard';
import { ensureShapes, shapeOf, type Box } from '../core/geometry';
import { emptyProject, newId, today, type Bom, type Deck, type DeckLayer, type DeckPreset, type DrawingOptions, type FaceState, type Finish, type LibraryItem, type Material, type Part, type Preset, type Project, type Reveal, type Vec3, type WrapInfo } from '../core/types';
import { addExtra, material, removeExtra, sameMaterial, type ExtraDraft } from '../ops/materials';
import { alignLid, baseOf, deckOf, fitGrooves, grooveFlags, grooveLayer, buildDeck, sameOutline, fromSet, putSet, rebuildDeck } from '../ops/decks';
import { finishTargets, newFinish } from '../ops/finishes';
import { chock, lyingAxis, makeRow, stackTiers, type RowSpec, type TierSpec } from '../ops/arrange';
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
  selectedFinish: string | null = null;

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
      const { selected } = this.c.store;
      if (s.id === 'sheet' && selected.length) { await this.laySheet(s); return; }
      if (s.id === 'desiccant' && selected.length) { await this.addDry(s); return; }
      const near = s.kind === 'lid' && selected.length && !selected.every((q) => this.isBase(q)) ? boundsOf(selected) : null;
      const base = near && s.over && !s.params.rim ? baseOf(this.p, selected) : null;
      if (near && base) {
        // 縦のバンドがまっすぐ下りるよう、平らな蓋は台と同じ大きさにする
        const lid = await ops.fromPreset(this.p, { ...s, params: this.coverSize(s.params, near, base) });
        this.c.store.commit(putSet(this.p, [lid], null, this.c.store.selection, 'top', base.box));
        this.c.store.select([lid.id]);
        this.frame();
        this.told('ok', `「${selected[0].name}」の上に、台と同じ大きさで当てました`);
        return;
      }
      this.put(await ops.fromPreset(this.p, near ? { ...s, params: this.fitLid(s.params, near) } : s), s.under, s.over);
    });
  }
  /** 台と同じ外形。荷のほうが大きければ、荷に合わせる。 */
  private coverSize(p: Record<string, number>, load: Box, base: { box: Box; corner: number }): Record<string, number> {
    const wide = ([0, 2] as const).some((k) => load.max[k] - load.min[k] > base.box.max[k] - base.box.min[k] + 1);
    return wide ? this.fitLid(p, load) : sameOutline(p, base.box, base.corner);
  }
  /** 敷き紙：製品と、それを受けているパレットの間に入れる */
  private async laySheet(s: Preset): Promise<void> {
    const { selected, selection } = this.c.store;
    const base = selected.every((q) => this.isBase(q));
    // パレットを選んでいて、もう製品が載っていれば、その製品の下に入れる
    const riders = base ? this.p.parts.filter((q) => q.restsOn && selection.has(q.restsOn) && !selection.has(q.id)) : [];
    const load = base ? riders : selected;
    const on = base ? selected : null;
    const box = on ? boundsOf(on)! : boundsOf(selected)!;
    const under = baseOf(this.p, on ?? selected, true);
    const target = load.length ? new Set(load.map((q) => q.id)) : selection;
    const sheet = await ops.fromPreset(this.p, { ...s, params: under ? sameOutline(s.params, under.box, under.corner) : this.fitLid(s.params, box) });
    this.c.store.commit(putSet(this.p, [sheet], null, target, load.length ? 'under' : 'top', under?.box));
    this.c.store.select([sheet.id]);
    this.frame();
    this.told('ok', load.length ? `「${load[0].name}」の下に紙を敷きました` : `「${under?.deck?.name ?? selected[0].name}」の上に紙を敷きました`);
  }
  /** 乾燥剤：穴のある荷は穴の中、ほかは上に置く */
  private async addDry(s: Preset): Promise<void> {
    const { selected } = this.c.store;
    const on = selected.find((q) => !q.material) ?? selected[0];
    let bag = await ops.fromPreset(this.p, s);
    const hollow = on.kind === 'tube' && lyingAxis(on) && on.params.inner > s.params.height * 2;
    if (hollow) {
      // 横向きの穴には上から落とせないので、穴の底に直接置く（穴の丸みに両端が当たる高さ）
      const r = on.params.inner / 2, half = (lyingAxis(on) === 'z' ? s.params.width : s.params.depth) / 2;
      const y = on.pos[1] - Math.sqrt(Math.max(0, r * r - half * half)) + s.params.height / 2;
      bag = { ...bag, pos: [on.pos[0], y, on.pos[2]], restsOn: on.id };
      this.c.store.commit({ ...this.p, parts: [...this.p.parts, bag] });
    } else this.c.store.commit(putSet(this.p, [bag], null, new Set([on.id]), 'top'));
    this.c.store.select([bag.id]);
    this.told('ok', on.kind === 'tube' ? `「${on.name}」の穴の中に入れました` : `「${on.name}」の上に置きました`);
  }

  // ── 作業の流れから ──
  get hasLoad(): boolean { return this.p.parts.some((q) => !q.material); }
  /** 敷くとき・載せるときの相手になる荷を選ぶ */
  selectLoad(where: 'under' | 'top'): void {
    const load = this.p.parts.filter((q) => !q.material && !q.hidden);
    const ids = new Set(load.map((q) => q.id));
    const found = where === 'under' ? load.filter((q) => !q.restsOn || !this.restsOnLoad(q, ids)) : load.filter((q) => !load.some((o) => o !== q && this.restsOnLoad(o, new Set([q.id]))));
    this.c.store.select((found.length ? found : load).map((q) => q.id));
  }
  private restsOnLoad(q: Part, ids: ReadonlySet<string>): boolean {
    for (let at = q.restsOn, n = 0; at && n < this.p.parts.length; n++) {
      if (ids.has(at)) return true;
      at = ops.partById(this.p, at)?.restsOn ?? null;
    }
    return false;
  }
  addDeckTo(id: string): Promise<void> {
    const s = this.c.catalog.decks.find((d) => d.id === id)!;
    this.selectLoad(s.deck.place);
    return this.addDeck(s);
  }

  // ── 溝 ──
  grooveDecks(side: Deck['place']): Deck[] { return this.p.decks.filter((d) => d.place === side); }
  private readonly grooveLatest = latestOnly(
    async (a: { decks: Deck[]; session: number; merge: string; onError: (m: string | null) => void }) => {
      const made: [Deck, Part[]][] = [];
      for (const d of a.decks) made.push([d, await buildDeck(d)]);
      return made;
    },
    (made, a) => {
      a.onError(null);
      const picked = this.c.store.selection;
      const next = made.reduce((p, [d, parts]) => (p.decks.some((x) => x.id === d.id) ? rebuildDeck(p, d, parts) : p), this.p);
      this.c.store.commit(next, a.merge, a.session);
      this.c.store.select([...picked].filter((id) => ops.partById(this.p, id)));
    },
    (e, a) => a.onError(e.message),
  );
  /** 上蓋・枕木の溝をまとめて変える。上蓋に溝を付けるときは、桟を枕木の位置にそろえる。 */
  setGroove(side: Deck['place'], patch: Partial<Pick<DeckLayer, 'groove' | 'grooveDepth' | 'grooveAt' | 'grooveAuto'>>, onError: (m: string | null) => void, merge = ''): void {
    const base = this.grooveDecks('under')[0];
    const decks = this.grooveDecks(side).map((d) => {
      const turnedOn = side === 'top' && patch.groove && !grooveLayer(d).groove;
      const from = turnedOn && base && grooveLayer(base).section === 'box' ? alignLid(d, base) : d;
      const target = grooveLayer(from);
      return { ...from, layers: from.layers.map((l) => (l === target ? { ...l, ...patch } : l)) };
    });
    this.grooveLatest({ decks, session: this.c.store.session, merge: merge && `groove:${side}:${merge}`, onError });
  }
  /** 1 本だけ溝を付ける・やめる。ここからは人が決めた並びになる。 */
  toggleGroove(side: Deck['place'], i: number, onError: (m: string | null) => void): void {
    const l = grooveLayer(this.grooveDecks(side)[0]);
    const at = grooveFlags(l).map((v, k) => (k === i ? !v : v));
    // 最後の 1 本をやめたら、溝そのものをやめる
    this.setGroove(side, at.some((v) => v) ? { grooveAt: at, grooveAuto: false } : { groove: 0, grooveAt: [], grooveAuto: true }, onError);
  }
  /** バンドの位置が決まるたびに、自動の溝を合わせる */
  async refitGrooves(): Promise<void> {
    const { store, finishes } = this.c, p = this.p, used = finishes.usedGrooves();
    if (!used || store.previewing) return;
    const next = fitGrooves(p, used);
    if (next === p) return;
    await ensureShapes(next.parts);
    // 待つ間に内容が変わっていれば、その変更の計算が終わったときにもう一度呼ばれる
    if (this.p === p && !store.previewing) store.settle(next);
  }
  alignGrooves(): void {
    const base = this.grooveDecks('under')[0];
    if (!base) return;
    this.grooveLatest({ decks: this.grooveDecks('top').map((d) => alignLid(d, base)), session: this.c.store.session, merge: '', onError: (m) => { if (m) this.c.toasts.show('error', m); else this.told('ok', '上蓋の桟を、枕木の位置にそろえました'); } });
  }

  /** 縦のバンドが張れるように、台と同じ大きさの蓋を荷の上に当てる */
  coverForBand(id: string): Promise<void> {
    return this.guard(async () => {
      const f = this.p.finishes.find((x) => x.id === id);
      const s = this.c.catalog.presets.find((x) => x.id === 'lid');
      const parts = f ? finishTargets(this.p, f).filter((q) => !q.hidden) : [];
      const load = parts.filter((q) => !q.material), box = boundsOf(parts);
      if (!f || !s || !box) return;
      const base = baseOf(this.p, load.length ? load : parts) ?? { box, corner: 0 };
      const lid = await ops.fromPreset(this.p, { ...s, params: this.coverSize(s.params, boundsOf(load.length ? load : parts)!, base) });
      const next = putSet(this.p, [lid], null, new Set((load.length ? load : parts).map((q) => q.id)), 'top', base.box);
      this.c.store.commit(f.scope === 'pick' ? { ...next, finishes: next.finishes.map((x) => (x.id === id ? { ...x, targets: [...x.targets, lid.id] } : x)) } : next);
      this.told('ok', '台と同じ大きさの蓋を当てました。厚みは蓋をクリックすると変えられます');
    });
  }
  /** 蓋は、選んだ荷に合う大きさで出す（ふちが荷に当たらないよう、少し広げる） */
  private fitLid(p: Record<string, number>, b: Box): Record<string, number> {
    const more = p.rim ? p.thickness * 2 + 6 : 0;
    const size = (k: 0 | 2): number => Math.ceil(b.max[k] - b.min[k] - 1e-6) + more;
    return { ...p, width: size(0), depth: size(2), corner: Math.round(Math.min(size(0), size(2)) * 0.29) };
  }

  // ── 手作りの台・蓋 ──
  addDeck(s: DeckPreset): Promise<void> {
    return this.guard(async () => {
      const load = this.c.store.selected.filter((q) => !q.material);
      const b = load.length ? boundsOf(load) : null;
      const deck: Deck = { ...structuredClone(s.deck), id: newId() };
      const base = b && deck.place === 'top' ? baseOf(this.p, load) : null;
      if (b) {
        // 選んだ荷が載る大きさにする
        const up = (v: number): number => Math.max(300, Math.ceil(v / 10 - 1e-6) * 10);
        [deck.width, deck.depth] = [up(b.max[0] - b.min[0]), up(b.max[2] - b.min[2])];
        deck.corner = Math.round(Math.min(deck.width, deck.depth) * 0.029) * 10;
        // 蓋は、縦のバンドがまっすぐ下りるよう、下の台の外形に合わせる
        if (base) {
          const o = this.coverSize({}, b, base);
          [deck.width, deck.depth] = [o.width, o.depth];
          if (base.corner && o.corner === base.corner) deck.corner = base.corner;
          else if (!base.corner) deck.form = 'rect';
          if (base.deck && grooveLayer(base.deck).section === 'box') deck.layers = alignLid(deck, base.deck).layers;
        }
        const wedge = deck.layers.find((l) => l.section === 'wedge');
        if (wedge) wedge.span = Math.round(deck.width * 0.064) * 10;
        // 小さい台では、入りきる本数に減らす
        for (const l of deck.layers) if (!l.widths.length) l.count = Math.max(1, Math.min(l.count, Math.floor((l.span || (l.dir === 'x' ? deck.depth : deck.width)) / (l.width * 1.1))));
      }
      this.putGroup(await buildDeck(deck), deck, deck.place, deck.name, base?.box);
    });
  }
  private putGroup(parts: Part[], deck: Deck | null, place: 'under' | 'top', name: string, center?: Box): void {
    const { selection, selected } = this.c.store;
    // 資材だけを選んでいるときの「下に敷く」は、意図がはっきりしないので横に置く
    const target = selected.length && (place === 'top' || selected.some((q) => !q.material)) ? selection : new Set<string>();
    const first = !this.p.parts.length;
    const near = selected[0]?.name;
    this.c.store.commit(putSet(this.p, parts, deck, target, place, center));
    this.c.store.select(parts.map((q) => q.id));
    this.frame(first);
    this.told('ok', !target.size ? `「${name}」を置きました` : place === 'top' ? `「${near}」の上に当てました` : `「${near}」の下に敷きました`);
  }
  private pendingDeck: { deck: Deck; session: number; merge: string } | null = null;
  private onDeckError: (e: UserError | null) => void = () => {};
  /** 入力の途中（計算待ち・矛盾の直し中）も含めた、今の組み方 */
  deckNow(id: string): Deck | undefined { return this.pendingDeck?.deck.id === id ? this.pendingDeck.deck : this.p.decks.find((d) => d.id === id); }
  private readonly rebuildLatest = latestOnly(
    (a: { deck: Deck; session: number; merge: string }) => buildDeck(a.deck),
    (parts, a) => {
      if (this.pendingDeck === a) this.pendingDeck = null;
      const all = this.c.store.selected.some((q) => q.group === a.deck.id);
      this.onDeckError(null);
      this.c.store.commit(rebuildDeck(this.p, a.deck, parts), a.merge && `deck:${a.deck.id}:${a.merge}`, a.session);
      if (all) this.c.store.select(this.p.parts.filter((q) => q.group === a.deck.id).map((q) => q.id));
    },
    (e) => this.onDeckError(e),
  );
  editDeck(id: string, patch: Partial<Deck>, onError: (e: UserError | null) => void, merge = ''): void {
    const now = this.deckNow(id);
    if (!now) return;
    this.pendingDeck = { deck: { ...now, ...patch }, session: this.c.store.session, merge };
    this.onDeckError = onError;
    this.rebuildLatest(this.pendingDeck);
  }
  registerSet(name: string): Promise<void> {
    return this.guard(async () => {
      const parts = this.c.store.selected, b = boundsOf(parts);
      if (!b) return;
      const deck = deckOf(this.p, parts) ?? null;
      const size = [0, 2, 1].map((k) => Math.round((b.max[k] - b.min[k]) * 10) / 10).join('×');
      await this.c.library.put({ name, size, ...(deck?.material ?? material('枚')), shape: null, set: { parts, deck } });
      this.c.toasts.show('ok', `「${name}」を部品棚の「登録した資材」に入れました`);
    });
  }

  // ── バンド・ビニール ──
  addFinish(model: Finish): void {
    const parts = this.c.store.selected.length ? this.c.store.selected : this.p.parts;
    const b = boundsOf(parts);
    if (!b) return;
    const f = newFinish(this.p, model, this.c.store.selection, { size: Math.min(b.max[0] - b.min[0], b.max[2] - b.min[2]) });
    this.selectedFinish = f.id;
    this.c.store.commit({ ...this.p, finishes: [...this.p.finishes, f] });
    this.openPanel('finish');
    this.told('ok', model.kind === 'band' ? 'バンドを掛けました。掛け方と本数は左で変えられます' : model.kind === 'label' ? 'ラベルを貼りました。文字と貼る面は左で変えられます' : 'ビニールをかぶせました');
  }
  /** 選んでいる部品との関係を見て、敷く・載せる・横に置くを決める */
  private put(part: Part, under: boolean, over = false): void {
    const chosen = this.c.store.selected;
    // ひとまとまり、または荷をいくつか選んでいるときは、全体を 1 つの相手とみる
    const set = chosen.length > 1 && (chosen.every((q) => q.group && q.group === chosen[0].group) || ((under || over) && chosen.every((q) => !this.isBase(q))));
    if (set) {
      // ひとまとまり（手作りの台など）を選んでいるときは、その全体を 1 つの相手とみる
      const base = chosen.every((q) => this.isBase(q));
      const how = base ? (part.kind === 'pallet' ? 'under' : 'top') : over ? 'top' : under ? 'under' : null;
      this.putGroupPart(part, how);
      return;
    }
    const near = chosen.length === 1 ? chosen[0] : undefined;
    const how = near ? (over && !this.isBase(near) ? 'top' : this.relationTo(near, under, part.kind)) : 'beside';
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
  private putGroupPart(part: Part, how: 'under' | 'top' | null): void {
    const name = this.p.decks.find((d) => d.id === this.c.store.selected[0].group)?.name ?? this.c.store.selected[0].name;
    this.c.store.commit(putSet(this.p, [part], null, how ? this.c.store.selection : new Set(), how ?? 'under'));
    this.c.store.select([part.id]);
    this.frame();
    this.told('ok', how === 'top' ? `「${name}」の上に載せました` : how ? `「${name}」の下に敷きました` : `「${part.name}」を置きました`);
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
      if (i.set) {
        const s = await fromSet(i);
        this.putGroup(s.parts, s.deck, s.deck?.place ?? 'under', i.name);
        return;
      }
      const part = await ops.fromLibrary(i);
      if (part) this.put(part, part.kind !== 'lid' || part.params.facing === 1, part.kind === 'lid' && part.params.facing === 0);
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
  private async relate(hint: string, told: (t: Part) => string, fn: (p: Project, ids: Set<string>, target: string) => Project, together?: 'top' | 'under'): Promise<void> {
    const ids = new Set(this.c.store.selection);
    const t = ops.partById(this.p, await this.c.interaction.pick(hint, ids));
    if (!t) return;
    const target = ops.withGroups(this.p, [t.id]);
    // まとまりは、形を崩さずに動かす
    this.c.store.commit(together && ids.size + target.size > 2 ? ops.placeTogether(this.p, ids, target, together) : fn(this.p, ids, t.id));
    this.c.store.select(ids);
    this.frame();
    this.told('ok', told(t));
  }
  stackOn = (): Promise<void> => this.relate('上に載せる：載せる相手をクリック（Esc でやめる）', (t) => `「${t.name}」の上に載せました`,
    (p, ids, t) => [...ids].reduce((q, id) => ops.putOnTop(q, id, t), p), 'top');
  slideUnder = (): Promise<void> => this.relate('下に入れる：相手をクリック（Esc でやめる）', (t) => `「${t.name}」の下に入れました`,
    (p, ids, t) => [...ids].reduce((q, id) => ops.putUnder(q, id, t), p), 'under');
  center = (): Promise<void> => this.relate('中心をそろえる：相手をクリック（Esc でやめる）', (t) => `「${t.name}」と中心をそろえました`, ops.alignCenters);
  toFloor(): void { this.c.store.commit(ops.dropToFloor(this.p, new Set(this.c.store.selection))); }

  // ── まとめる・複製・隠す・消す ──
  group(): void { this.regroup(newId()); this.told('ok', 'まとめました。1 つ選ぶと全部動きます'); }
  private regroup(group: string | null): void {
    const ids = this.c.store.selection;
    this.c.store.commit(ops.pruneDecks({ ...this.p, parts: this.p.parts.map((q) => (ids.has(q.id) ? { ...q, group } : q)) }));
  }
  ungroup(): void { this.regroup(null); this.told('ok', 'ばらしました'); }
  makeRow(id: string, spec: RowSpec): void {
    try {
      const r = makeRow(this.p, id, spec);
      this.c.store.commit(r.project);
      this.c.store.select(r.ids);
      this.frame();
      this.told('ok', `${r.ids.length} 個を並べました`);
    } catch (e) { this.fail(e); }
  }
  private arranged(r: { project: Project; ids: string[] }, text: string): void {
    this.c.store.commit(r.project);
    this.c.store.select(r.ids);
    this.frame();
    this.told('ok', text);
  }
  stackTiers(id: string, s: TierSpec): Promise<void> {
    return this.guard(async () => this.arranged(await stackTiers(this.p, id, s), `${s.tiers} 段に積みました`));
  }
  chock(id: string): Promise<void> {
    return this.guard(async () => {
      const wedge = this.c.catalog.presets.find((s) => s.id === 'wedge')!;
      this.arranged(await chock(this.p, id, wedge.params), '両側に台形の枕木を当てました。寸法は枕木をクリックすると変えられます');
    });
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
