/** 登録した資材。どのファイルを開いていても使え、アプリの専用フォルダーに保存される。 */
import { backend } from '../core/backend';
import { newId, type LibraryItem } from '../core/types';

type Draft = Omit<LibraryItem, 'id'>;
const same = (a: Draft, b: Draft): boolean => a.name === b.name && a.size === b.size && a.code === b.code;

export class Library {
  items: LibraryItem[] = [];
  private readonly watchers = new Set<() => void>();
  private saving: Promise<void> = Promise.resolve();

  /** 失敗したら例外。中身は空のまま使い始められる。 */
  async load(): Promise<void> { this.items = await backend.libraryRead(); this.notify(); }
  on(fn: () => void): void { this.watchers.add(fn); }
  private notify(): void { this.watchers.forEach((f) => f()); }

  /** 画面を先に変え、書けなかったら元に戻して例外にする。書き込みは順番に行う。 */
  replace(items: LibraryItem[]): Promise<void> {
    const before = this.items;
    this.items = items;
    this.notify();
    const job = this.saving.then(() => backend.libraryWrite(items));
    this.saving = job.catch(() => {});
    return job.catch((e) => { if (this.items === items) { this.items = before; this.notify(); } throw e; });
  }
  has(d: Draft): boolean { return this.items.some((i) => same(i, d)); }
  /** 名前・寸法・品番が同じものは上書きする */
  put(d: Draft): Promise<void> {
    const old = this.items.find((i) => same(i, d));
    return this.replace(old ? this.items.map((i) => (i === old ? { ...d, id: old.id } : i)) : [...this.items, { ...d, id: newId() }]);
  }
  /** ほかの PC で書き出した資材を合わせる。同じ名前・寸法・品番のものは、読み込んだ方にする。 */
  async merge(drafts: Draft[]): Promise<{ added: number; updated: number }> {
    const items = [...this.items];
    let updated = 0;
    for (const { name, size = '', code = '', unit = '個', note = '', shape = null, set = null } of drafts) {
      const d: Draft = { name, size, code, unit, note, shape, set };
      const i = items.findIndex((x) => same(x, d));
      if (i < 0) items.push({ ...d, id: newId() });
      else { items[i] = { ...d, id: items[i].id }; updated++; }
    }
    const added = items.length - this.items.length;
    await this.replace(items);
    return { added, updated };
  }
  remove(id: string): Promise<void> { return this.replace(this.items.filter((i) => i.id !== id)); }
}
