// 確認用の土台：作った画面（dist）を開き、本物の計算部（core-bridge）につなぐ。本体には含めない。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };

export async function serve() {
  const s = createServer((q, r) => {
    const f = join(ROOT, 'dist', q.url === '/' ? 'index.html' : decodeURIComponent(q.url));
    if (!existsSync(f)) { r.writeHead(404).end(); return; }
    r.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f));
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${s.address().port}/`, close: () => s.close() };
}

export function bridge() {
  const target = process.env.CARGO_TARGET_DIR ?? join(ROOT, 'target');
  const exe = join(target, 'debug', process.platform === 'win32' ? 'core-bridge.exe' : 'core-bridge');
  if (!existsSync(exe)) throw new Error('先に cargo build -p tsumiki-core を実行してください');
  const p = spawn(exe);
  const wait = [];
  createInterface({ input: p.stdout }).on('line', (l) => wait.shift()(JSON.parse(l)));
  return { call: (cmd, payload) => new Promise((ok) => { wait.push(ok); p.stdin.write(JSON.stringify({ cmd, payload }) + '\n'); }), close: () => p.kill() };
}

export function playwright() {
  try { return createRequire(import.meta.url)('playwright'); } catch { return createRequire('/opt/node22/lib/node_modules/')('playwright'); }
}

/** 1 つの確認につき 1 画面。保存・自動保存・書き出しは記録するだけにする。 */
export async function openApp(browser, url, core, { autosave = null, library = [], size = { width: 1366, height: 768 }, scale = 1 } = {}) {
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: scale, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const log = { saved: null, exported: [], autosave, library, errors: [], toOpen: null, shared: null };
  page.on('pageerror', (e) => log.errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') log.errors.push(m.text()); });
  await page.exposeFunction('__tsumikiRaw', async (cmd, a) => {
    if (cmd === 'core_call') return core.call(a.cmd, a.payload);
    if (cmd === 'save_project') { log.saved = a.project; return { ok: a.path ?? 'C:\\work\\test.tsumiki.json' }; }
    // 本体と同じく、読み込むときは計算部で確かめて今の形にそろえる
    if (cmd === 'open_project') { const r = await core.call('validate', log.toOpen); return r.err ? r : { ok: { path: 'C:\\work\\x.json', project: r.ok } }; }
    if (cmd === 'library_read') return { ok: log.library };
    if (cmd === 'library_write') { log.library = a.items; return { ok: null }; }
    if (cmd === 'library_export') { log.shared = a.items; return { ok: 'C:\\work\\登録した資材.json' }; }
    if (cmd === 'library_import') return core.call('library_check', log.shared);
    if (cmd === 'export_drawing') { log.exported.push(a.file); return { ok: `C:\\work\\out.${a.file.format}` }; }
    if (cmd === 'autosave_write') { log.autosave = a.project; return { ok: null }; }
    if (cmd === 'autosave_read') return { ok: log.autosave };
    return { err: { message: `unknown ${cmd}` } };
  });
  await page.addInitScript(() => {
    window.__tsumikiInvoke = async (c, a) => { const r = await window.__tsumikiRaw(c, a); if (r.err) throw r.err; return r.ok; };
  });
  await page.goto(url);
  await page.waitForSelector('.topbar');
  const app = {
    page, log, ctx,
    state: async () => { log.saved = null; await page.keyboard.press('Control+s'); while (!log.saved) await page.waitForTimeout(15); return log.saved; },
    cta: () => page.locator('.cta'),
    panel: (id) => page.click(`.rail [data-panel=${id}]`),
    preset: async (id) => { const n = (await app.state()).parts.length; await page.evaluate((k) => { document.querySelector(`[data-preset=${k}]`).closest('details').open = true; }, id); await page.click(`[data-preset=${id}]`); await page.waitForFunction((k) => document.querySelectorAll('.inspector .field').length > 0 || k < 0, n); await page.waitForTimeout(60); },
    field: async (key, v) => { const f = page.locator(`.field[data-key=${key}] input:visible`); await f.click(); await page.keyboard.type(String(v)); await page.keyboard.press('Enter'); await page.waitForTimeout(80); },
    settle: () => page.waitForTimeout(450),
  };
  return app;
}
