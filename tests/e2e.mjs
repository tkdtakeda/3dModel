// 画面の自動確認。使い方：npm run build → cargo build -p tsumiki-core → npm run test:e2e [名前の一部]
import assert from 'node:assert/strict';
import { bridge, openApp, playwright, serve } from './harness.mjs';

const near = (a, b, tol = 0.01, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} ${a} ≒ ${b} のはず`);
const by = (s, name) => { const p = s.parts.find((q) => q.name === name); assert.ok(p, `${name} がない: ${s.parts.map((q) => q.name)}`); return p; };

const tests = {
  async '主な流れ：コイル→パレットを敷く→包む→図面→PDF'(a) {
    const { page } = a;
    await a.preset('coil-up');
    await a.preset('pallet');
    let s = await a.state();
    near(by(s, 'コイル').pos[1], 144 + 300, 0.01, 'コイルはパレットの上');
    assert.equal(by(s, 'コイル').restsOn, by(s, 'パレット').id);
    // 土台の高さを変えると、上のコイルも付いてくる
    await a.field('height', 200);
    s = await a.state();
    near(by(s, 'コイル').pos[1], 500, 0.01, '土台に追従');
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    assert.match(await a.cta().innerText(), /1 個を包む/);
    await a.cta().click();
    await page.waitForSelector('.result .sheet');
    s = await a.state();
    assert.deepEqual(s.wraps[0].targets, [by(s, 'コイル').id]);
    assert.equal(s.wraps[0].bore, true);
    // π×1000.2 ＋ 100 = 3242.2… → 切り上げ 3,243
    assert.match(await page.innerText('.result'), /3,243 × 800/);
    await a.field('turns', 2);
    await page.waitForFunction(() => document.querySelector('.result').innerText.includes('6,386'));
    assert.match(await a.cta().innerText(), /図面にする/);
    await a.cta().click();
    await page.waitForSelector('.sheet text');
    const texts = await page.locator('.sheet text').allTextContents();
    for (const t of ['800', '外径 φ1000', '第三角法', 'コイルの包紙']) assert.ok(texts.includes(t), `${t}: ${texts}`);
    await a.cta().click();
    while (!a.log.exported.length) await page.waitForTimeout(50);
    const f = a.log.exported[0];
    assert.deepEqual([f.format, f.px, f.paper], ['pdf', [3508, 2480], [297, 210]]);
    assert.equal(Buffer.from(f.data, 'base64').subarray(0, 2).toString('hex'), 'ffd8');
  },
  async '入力：全選択・Enter で次へ・矛盾の説明・元に戻す'(a) {
    const { page } = a;
    await a.preset('coil-up');
    const f = (k) => page.locator(`.inspector [data-key=${k}]`);
    await f('outer').locator('input').click();
    assert.equal(await page.evaluate(() => getSelection().toString()), '1000');
    await page.keyboard.type('４００');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement.closest('.field').dataset.key), 'inner');
    await page.waitForSelector('.inspector [data-key=inner].bad');
    assert.match(await f('inner').innerText(), /内径は外径（400）より小さく/);
    near(by(await a.state(), 'コイル').params.outer, 1000);
    await page.keyboard.type('200'); await page.keyboard.press('Enter'); await a.settle();
    let p = by(await a.state(), 'コイル');
    assert.deepEqual([p.params.outer, p.params.inner], [400, 200], '両方そろって反映');
    assert.equal(await page.locator('.inspector .field.bad').count(), 0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+z');
    p = by(await a.state(), 'コイル');
    assert.deepEqual([p.params.outer, p.params.inner], [1000, 508]);
    await f('outer').locator('input').fill('abc');
    assert.match(await f('outer').innerText(), /数字で/);
  },
  async 'ドラッグ：箱をパレットへ運ぶと載り、離すと床に戻る'(a) {
    const { page } = a;
    await a.preset('pallet');
    await page.keyboard.press('Escape');
    await a.preset('carton');
    await page.click('.view-tools button:has-text("上")'); await page.waitForTimeout(500);
    const at = async (name) => {
      const s = await a.state();
      return by(s, name);
    };
    const box = await page.locator('.canvas').boundingBox();
    // 上から見た画面で、箱は右、パレットは左にある
    const find = async (want) => {
      for (let x = box.x + box.width - 340; x > box.x + 5; x -= 12) { await page.mouse.move(x, box.y + box.height / 2); await page.mouse.click(x, box.y + box.height / 2); if (await page.locator('.inspector:visible').count() && (await page.locator('.inspector .field-text input').first().inputValue()) === want) return x; }
      throw new Error(`${want} が見つからない`);
    };
    const xb = await find('段ボール箱');
    await page.keyboard.press('Escape');
    const xp = await find('パレット');
    const y = box.y + box.height / 2;
    await page.mouse.move(xb - 20, y); await page.mouse.down(); await page.mouse.move((xb + xp) / 2, y, { steps: 6 }); await page.mouse.move(xp - 100, y, { steps: 6 });
    assert.match(await page.innerText('.hint'), /「パレット」の上に載ります/);
    await page.mouse.up();
    let b = await at('段ボール箱');
    near(b.pos[1], 144 + 150); assert.ok(b.restsOn);
    await page.keyboard.press('Control+z');
    b = await at('段ボール箱');
    near(b.pos[1], 150); assert.equal(b.restsOn, null);
  },
  async 'サンプル：全種類を読み込み、サンプルだけを消す'(a) {
    const { page } = a;
    await a.preset('cylinder');
    await a.panel('samples');
    for (const id of ['coil-side', 'cartons', 'shapes', 'traced', 'coil-pack']) { await page.click(`[data-sample=${id}]`); await page.waitForTimeout(150); }
    let s = await a.state();
    assert.equal(s.parts.length, 3, '入れ替わる'); assert.equal(s.wraps.length, 1);
    await page.click('button:has-text("件だけを消す")');
    s = await a.state();
    assert.deepEqual([s.parts.map((p) => p.name), s.wraps.length], [['円柱'], 0]);
    assert.ok(await page.locator('button:has-text("サンプルだけを消す")').isDisabled());
  },
  async 'なぞる：貼り付け→ものさし→四角と穴→部品'(a) {
    const { page } = a;
    await page.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 800; c.height = 600;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 800, 600); g.fillStyle = '#89a'; g.fillRect(200, 150, 400, 300);
      const blob = await new Promise((r) => c.toBlob(r)); const d = new DataTransfer(); d.items.add(new File([blob], 'x.png', { type: 'image/png' }));
      dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true }));
    });
    await page.waitForSelector('.trace-view:visible'); await page.waitForSelector('.dropzone', { state: 'hidden' });
    const pt = (x, y) => page.evaluate(([x, y]) => { const m = document.querySelector('.trace-svg').getScreenCTM(); const p = new DOMPoint(x, y).matrixTransform(m); return [p.x, p.y]; }, [x, y]);
    const click = async (x, y) => { const p = await pt(x, y); await page.mouse.move(...p); await page.mouse.click(...p); };
    assert.ok(await a.cta().isDisabled());
    assert.match(await page.innerText('.cta-reason'), /あと 2 か所/);
    await click(200, 300); await click(600, 300);
    await page.keyboard.type('800'); await page.keyboard.press('Enter');
    await a.cta().click();
    await page.click('.segment button:has-text("四角")');
    await click(200, 150); await click(600, 450);
    await page.click('.segment button:has-text("円")');
    await click(400, 300); await click(450, 300);
    await page.waitForTimeout(100);
    await a.cta().click();
    await a.field('thick', 30);
    await a.field('size0', 805);
    await a.cta().click();
    await page.waitForSelector('.inspector:visible');
    const p = (await a.state()).parts[0];
    const xs = p.contours[0].map((q) => q[0]), ys = p.contours[0].map((q) => q[1]);
    near(Math.max(...xs) - Math.min(...xs), 805, 0.01, '幅は入れた値');
    near(Math.max(...ys) - Math.min(...ys), 600, 5, '高さはなぞった値');
    assert.deepEqual([p.contours.length, p.params.thickness, p.kind], [2, 30, 'plate']);
  },
  async 'ななめの写真の補正が正しい寸法を返す'(a) {
    const { page } = a;
    await a.page.click('[data-panel=trace]');
    // 台形に写った 400×200 の面を描き、4 すみを合わせる
    await page.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 800; c.height = 600;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 800, 600); g.fillStyle = '#357';
      g.beginPath(); g.moveTo(250, 200); g.lineTo(550, 200); g.lineTo(700, 450); g.lineTo(100, 450); g.fill();
      const blob = await new Promise((r) => c.toBlob(r)); const d = new DataTransfer(); d.items.add(new File([blob], 'x.png', { type: 'image/png' }));
      dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true }));
    });
    await page.waitForSelector('.dropzone', { state: 'hidden' });
    await page.click('.segment button:has-text("ななめ")');
    for (const q of [[550, 200], [100, 450], [250, 200], [700, 450]]) {
      const p = await page.evaluate(([x, y]) => { const m = document.querySelector('.trace-svg').getScreenCTM(); const r = new DOMPoint(x, y).matrixTransform(m); return [r.x, r.y]; }, q);
      await page.mouse.click(...p);
    }
    await a.field('ruler0', 400); await a.field('ruler1', 200);
    await a.cta().click();
    await page.waitForSelector('.toast.ok');
    // 直した画像で青い面を測ると 400×200 mm になる
    const m = await page.evaluate(async () => {
      const i = new Image(); i.src = document.querySelector('.trace-svg image').getAttribute('href'); await i.decode();
      const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data; let x0 = 1e9, x1 = 0, y0 = 1e9, y1 = 0;
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4] < 120) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      return [(x1 - x0 + 1) * 800 / c.width, (y1 - y0 + 1) * 800 / c.width];
    });
    near(m[0], 400, 3); near(m[1], 200, 3);
  },
  async 'はかる・複製・まとめる・削除・自動保存'(a) {
    const { page } = a;
    await a.preset('box');
    await page.click('.view-tools button:has-text("正面")'); await page.waitForTimeout(500);
    await a.panel('measure');
    await page.click('.drawer .segment button:has-text("高さ")');
    const box = await page.locator('.canvas').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + 30);
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 - 60);
    await page.mouse.click(box.x + box.width / 2 + 40, box.y + box.height / 2 - 60);
    await page.keyboard.press('Escape');
    let s = await a.state();
    assert.equal(s.measures.length, 1);
    near(s.measures[0].a[0], s.measures[0].b[0]);
    await a.panel('list');
    await page.click('.drawer .row-main:has-text("直方体")');
    await page.keyboard.press('Control+d');
    s = await a.state();
    assert.deepEqual(s.parts.map((p) => p.name), ['直方体', '直方体 2']);
    await page.locator('.drawer .row-main').first().click({ modifiers: ['Shift'] });
    await page.click('button:has-text("まとめて動く")');
    s = await a.state();
    assert.ok(s.parts[0].group && s.parts[0].group === s.parts[1].group);
    await page.keyboard.press('Delete');
    assert.equal((await a.state()).parts.length, 0);
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(1000);
    assert.equal(a.log.autosave.parts.length, 2, '自動保存');
  },
  async 'パレットを外すと上の物は床へ、上に載せる操作'(a) {
    const { page } = a;
    await a.preset('coil-side'); await a.preset('pallet');
    let s = await a.state();
    near(by(s, 'コイル').pos[1], 144 + 500, 0.5, '横向きコイル');
    await page.keyboard.press('Delete');
    s = await a.state();
    near(by(s, 'コイル').pos[1], 500, 0.5, '床へ');
    await page.keyboard.press('Control+z');
    assert.equal((await a.state()).parts.length, 2);
  },
  async '3 段階の密度と 1366px でもはみ出さない'(a) {
    const { page } = a;
    await a.preset('coil-up');
    await a.panel('settings');
    for (const d of ['コンパクト', 'ゆったり', '標準']) {
      await page.click(`.drawer .segment button:has-text("${d}")`);
      const over = await page.evaluate(() => [document.documentElement.scrollWidth > innerWidth, document.documentElement.scrollHeight > innerHeight,
        ...[...document.querySelectorAll('.topbar,.inspector .panel-body,.view-tools,.drawer .panel-body')].map((e) => e.scrollWidth > e.clientWidth + 1)]);
      assert.ok(over.every((v) => !v), `${d}: ${over}`);
    }
  },
};

const filter = process.argv[2];
const { chromium } = playwright();
const [server, browser] = await Promise.all([serve(), chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })]);
const queue = Object.entries(tests).filter(([n]) => !filter || n.includes(filter));
let failed = 0;
const worker = async () => {
  const core = bridge();
  for (let t = queue.shift(); t; t = queue.shift()) {
    const [name, fn] = t;
    const a = await openApp(browser, server.url, core);
    a.page.setDefaultTimeout(8000);
    try {
      await Promise.race([fn(a), new Promise((_, ng) => setTimeout(() => ng(new Error('45 秒で終わりませんでした')), 45000))]);
      assert.deepEqual(a.log.errors, [], '画面のエラー');
      console.log(`OK  ${name}`);
    } catch (e) {
      failed++;
      console.log(`NG  ${name}\n    ${String(e.message ?? e).split('\n').slice(0, 6).join('\n    ')}`);
      if (process.env.SHOTS) await a.page.screenshot({ path: `${process.env.SHOTS}/ng-${failed}.png` }).catch(() => {});
    }
    await a.ctx.close();
  }
  core.close();
};
await Promise.all(Array.from({ length: 3 }, worker));
await browser.close();
server.close();
console.log(failed ? `${failed} 件が失敗` : 'すべて成功');
process.exit(failed ? 1 : 0);
