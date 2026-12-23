/** Rust 側との窓口。画面のほかの部分は、相手が Tauri かどうかを知らない。 */
import { invoke } from '@tauri-apps/api/core';
import type { LibraryItem, Project } from './types';

export class UserError extends Error {
  constructor(message: string, readonly key?: string) { super(message); }
}

export interface ExportFile {
  format: 'pdf' | 'png' | 'svg' | 'xlsx'; name: string; /** PDF はページごと、それ以外は 1 件 */ data: string[]; px: [number, number]; paper: [number, number];
}

type Invoke = (cmd: string, args: Record<string, unknown>) => Promise<unknown>;

declare global {
  interface Window {
    /** 自動確認（tests/e2e.mjs）が差し込む代わりの窓口 */
    __tsumikiInvoke?: Invoke;
    __TAURI_INTERNALS__?: unknown;
  }
}

const raw: Invoke = (cmd, args) => {
  if (window.__TAURI_INTERNALS__) return invoke(cmd, args);
  if (window.__tsumikiInvoke) return window.__tsumikiInvoke(cmd, args);
  return Promise.reject({ message: 'つみき3D はデスクトップアプリです。build.bat で作った Tsumiki3D.exe を起動してください' });
};

async function run<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  try {
    return (await raw(cmd, args)) as T;
  } catch (e) {
    const err = e as { message?: string; key?: string };
    throw new UserError(err?.message ?? String(e), err?.key);
  }
}

export const backend = {
  core: <T>(cmd: string, payload: unknown = null) => run<T>('core_call', { cmd, payload }),
  open: () => run<{ path: string; project: Project } | null>('open_project'),
  save: (project: Project, path: string | null) => run<string | null>('save_project', { project, path }),
  exportDrawing: (file: ExportFile) => run<string | null>('export_drawing', { file }),
  autosaveWrite: (project: Project) => run<void>('autosave_write', { project }),
  autosaveRead: () => run<Project | null>('autosave_read'),
  libraryRead: () => run<LibraryItem[]>('library_read'),
  libraryWrite: (items: LibraryItem[]) => run<void>('library_write', { items }),
  libraryExport: (items: LibraryItem[]) => run<string | null>('library_export', { items }),
  libraryImport: () => run<LibraryItem[] | null>('library_import'),
};

/** 連続して呼ばれたとき、実行中の 1 件と最新の 1 件だけを処理する */
export function latestOnly<A, R>(fn: (a: A) => Promise<R>, done: (r: R, a: A) => void, fail: (e: UserError, a: A) => void) {
  let busy = false;
  let next: { a: A } | null = null;
  const pump = async (a: A): Promise<void> => {
    busy = true;
    try {
      const r = await fn(a);
      if (!next) done(r, a);
    } catch (e) {
      if (!next) fail(e as UserError, a);
    }
    busy = false;
    if (next) { const n = next; next = null; void pump(n.a); }
  };
  return (a: A): void => { if (busy) next = { a }; else void pump(a); };
}
