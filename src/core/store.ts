/** 状態を 1 か所で持ち、変化を知らせる。画面の部品どうしは直接つながず、ここを購読する。 */
import { emptyProject, type Project } from './types';

export type Mode = 'model' | 'trace' | 'drawing';
export type Topic = 'project' | 'selection' | 'mode' | 'view' | 'file';

/** 作業手順の途中の姿。`shown` だけを見せ、`fresh`（その手順で加えるもの）を目立たせる。 */
export interface Focus { shown: ReadonlySet<string>; fresh: ReadonlySet<string> }
export interface ViewOptions { dims: boolean; seeThrough: boolean; focus: Focus | null }

const HISTORY = 100;

export class Store {
  project: Project = emptyProject();
  selection: ReadonlySet<string> = new Set();
  mode: Mode = 'model';
  view: ViewOptions = { dims: true, seeThrough: false, focus: null };
  filePath: string | null = null;
  dirty = false;

  private past: Project[] = [];
  private future: Project[] = [];
  private base: Project | null = null;
  private mergeKey = '';
  private listeners = new Map<Topic, Set<() => void>>();

  on(topic: Topic, fn: () => void): () => void {
    const set = this.listeners.get(topic) ?? new Set();
    this.listeners.set(topic, set.add(fn));
    return () => set.delete(fn);
  }
  private emit(...topics: Topic[]): void {
    for (const t of topics) this.listeners.get(t)?.forEach((f) => f());
  }

  /** ひと続きの操作（欄に入ってから出るまで・つまみを 1 回動かす間など）の番号 */
  session = 0;
  /**
   * 確定した変更。同じ `merge` がひと続きの操作の中で続く間は、まとめて 1 回で元に戻せる。
   * 計算を待ってから確定するときは、入力した時点の `session` を渡す（待つ間に次の欄へ移っていてもまとまるように）。
   */
  commit(next: Project, merge = '', session = this.session): void {
    this.base = null;
    if (next === this.project) return;
    const key = merge && `${merge}@${session}`;
    if (!key || key !== this.mergeKey) {
      this.past.push(this.project);
      if (this.past.length > HISTORY) this.past.shift();
    }
    this.mergeKey = key;
    this.future = [];
    this.apply(next);
  }
  get previewing(): boolean { return !!this.base; }
  /** 内容から自動で決まる部分の書き直し。人の操作ではないので、履歴にも「未保存」にも数えない。 */
  settle(next: Project): void {
    this.project = next;
    this.emit('project', 'file');
  }
  endMerge(): void { this.session++; }

  /** ドラッグ中などの仮の表示。履歴には残さない。 */
  preview(next: Project): void {
    this.base ??= this.project;
    this.project = next;
    this.emit('project');
  }
  commitPreview(): void {
    if (!this.base) return;
    const next = this.project;
    this.project = this.base;
    this.commit(next);
  }
  cancelPreview(): void {
    if (!this.base) return;
    this.project = this.base;
    this.base = null;
    this.emit('project');
  }

  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
  undo(): void { this.travel(this.past, this.future); }
  redo(): void { this.travel(this.future, this.past); }
  private travel(from: Project[], to: Project[]): void {
    this.cancelPreview();
    const p = from.pop();
    if (!p) return;
    to.push(this.project);
    this.mergeKey = '';
    this.apply(p);
  }

  private apply(next: Project): void {
    this.project = next;
    this.dirty = true;
    const ids = new Set(next.parts.map((p) => p.id));
    const kept = [...this.selection].filter((id) => ids.has(id));
    if (kept.length !== this.selection.size) this.selection = new Set(kept);
    this.emit('project', 'selection', 'file');
  }

  /** ファイルを開いたとき・前回の続き。履歴は引き継がない。 */
  load(p: Project, path: string | null, dirty = false): void {
    this.past = []; this.future = []; this.base = null; this.mergeKey = '';
    this.project = p; this.selection = new Set(); this.filePath = path; this.dirty = dirty;
    this.emit('project', 'selection', 'file');
  }
  saved(path: string, project: Project): void {
    this.filePath = path;
    // 保存中に加えた変更は、未保存のまま残す
    if (project === this.project) this.dirty = false;
    this.emit('file');
  }
  detachFile(): void { this.filePath = null; this.emit('file'); }

  select(ids: Iterable<string>): void {
    this.selection = new Set(ids);
    this.emit('selection');
  }
  get selected() { return this.project.parts.filter((p) => this.selection.has(p.id)); }

  setMode(m: Mode): void { if (m !== this.mode) { this.mode = m; this.emit('mode'); } }
  setView(v: Partial<ViewOptions>): void { this.view = { ...this.view, ...v }; this.emit('view'); }
}
