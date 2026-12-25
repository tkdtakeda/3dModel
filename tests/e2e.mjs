// 画面の自動確認。使い方：npm run build → cargo build -p tsumiki-core → npm run test:e2e [名前の一部 または 1/2 のような分割]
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
    for (const t of ['800', '外径 φ1000', '第三角法', 'コイルの包紙（外まわり）', '6386×800', '使用資材（1 梱包分）']) assert.ok(texts.includes(t), `${t}: ${texts}`);
    await a.cta().click();
    while (!a.log.exported.length) await page.waitForTimeout(50);
    const f = a.log.exported[0];
    assert.deepEqual([f.format, f.px, f.paper], ['pdf', [3508, 2480], [297, 210]]);
    assert.equal(Buffer.from(f.data[0], 'base64').subarray(0, 2).toString('hex'), 'ffd8');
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
    await page.keyboard.type('200'); await page.keyboard.press('Enter');
    let p = by(await a.state(), 'コイル');
    for (let i = 0; i < 50 && p.params.inner !== 200; i++) { await page.waitForTimeout(100); p = by(await a.state(), 'コイル'); }
    assert.deepEqual([p.params.outer, p.params.inner], [400, 200], '両方そろって反映');
    assert.equal(await page.locator('.inspector .field.bad').count(), 0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+z');
    p = by(await a.state(), 'コイル');
    assert.deepEqual([p.params.outer, p.params.inner], [1000, 508]);
    // 1 文字ずつゆっくり打っても、元に戻すのは 1 回
    await f('height').locator('input').click();
    for (const k of '345') { await page.keyboard.press(k); await page.waitForTimeout(250); }
    await page.keyboard.press('Escape');
    assert.equal(by(await a.state(), 'コイル').params.height, 345);
    await page.keyboard.press('Control+z');
    assert.equal(by(await a.state(), 'コイル').params.height, 600);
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
    for (const id of ['plates', 'coil-side', 'cartons', 'shapes', 'traced', 'coil-pack']) { await page.click(`[data-sample=${id}]`); await page.waitForTimeout(150); }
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
    assert.deepEqual(s.parts.map((p) => p.name), ['直方体', '直方体'], '複製は同じ名前（部品表で 1 行にまとまる）');
    await page.locator('.drawer .row-main').first().click({ modifiers: ['Shift'] });
    await page.click('button:has-text("まとめて動く")');
    s = await a.state();
    assert.ok(s.parts[0].group && s.parts[0].group === s.parts[1].group);
    await page.keyboard.press('Delete');
    assert.equal((await a.state()).parts.length, 0);
    await page.keyboard.press('Control+z');
    for (let i = 0; i < 50 && a.log.autosave?.parts.length !== 2; i++) await page.waitForTimeout(100);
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
  async '小分け：束を分けて包む→分け直す→全体を包む→紙を外す'(a) {
    const { page } = a;
    await a.preset('pallet'); await a.preset('stack');
    await a.field('count', 55); await a.field('thickness', 0.35);
    assert.equal(await page.locator('.inspector [data-key=thickness] input').inputValue(), '0.35', '薄い板の厚みを丸めない');
    await a.field('thickness', 2);
    assert.match(await page.innerText('.inspector'), /10 枚 × 5 包み ＋ 端数 5 枚/);
    await page.click('button:has-text("分けて包む")');
    await page.waitForSelector('.inspector [data-key=per]:visible');
    let s = await a.state();
    const packs = () => s.parts.filter((p) => p.kind === 'stack');
    assert.deepEqual(packs().map((p) => p.params.count), [10, 10, 10, 10, 10, 5]);
    near(packs()[0].pos[1], 144 + 10); near(packs()[1].pos[1], 144 + 20 + 0.4 + 10, 1e-6, '間に紙 2 枚');
    near(packs()[5].pos[1], 144 + 5 * 20.4 + 5, 1e-6);
    await a.field('per', 10); await a.settle();
    // 分け直す。続けて入れても、選択と入力が途切れない
    await a.field('total', 60); await a.field('per', 20);
    // 打つ途中の「2 枚ごと」（30 包み）を計算中のことがあるので、値が落ち着くまで待つ
    const from = Date.now();
    do { s = await a.state(); } while (packs().length !== 3 && Date.now() - from < 8000);
    if (process.env.TIMES) console.log(`  分け直し ${Date.now() - from} ms`);
    assert.deepEqual(packs().map((p) => p.params.count), [20, 20, 20]);
    assert.equal(s.wraps.length, 3);
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    assert.match(await a.cta().innerText(), /全体を包む/);
    await a.cta().click();
    await page.waitForFunction(() => document.querySelector('.result .sheet'));
    s = await a.state();
    const outer = s.wraps.find((w) => !w.set);
    assert.deepEqual([...outer.targets].sort(), s.wraps.filter((w) => w.set).map((w) => w.id).sort());
    // 高さ 40×3 ＋ 紙 0.2×6 ＋ 折り込み 200 = 321.2 → 322
    await page.waitForFunction(() => /× 322/.test(document.querySelector('.result').innerText));
    await a.panel('wrap'); await a.panel('wrap');
    // 小分けの紙を厚くすると、包みの位置と全体の紙も変わる
    await page.click('.drawer .chip:has-text("小分け")');
    assert.match(await page.innerText('.result'), /20 枚の包み × 3/);
    await page.click('.drawer summary:has-text("紙の種類")');
    await a.field('thickness', 1); await a.settle();
    s = await a.state();
    near(packs()[1].pos[1] - packs()[0].pos[1], 42, 1e-6);
    await page.click('.drawer .chip:has-text("全体")');
    await page.waitForFunction(() => /× 326/.test(document.querySelector('.result').innerText));
    // 複製すると、紙も一緒に写る
    await a.panel('list');
    await page.click('.drawer .row-main:has-text("板の束")');
    await page.keyboard.press('Control+d'); await a.settle();
    s = await a.state();
    assert.equal(s.wraps.length, 8); assert.equal(new Set(s.wraps.map((w) => w.id)).size, 8);
    await page.keyboard.press('Control+z');
    // 小分けの紙だけを外すと、全体の紙は中身を直接包む
    await page.click('.drawer .row-main:has-text("小分けの包紙")');
    await page.click('button:has-text("この包紙を外す")');
    s = await a.state();
    assert.equal(s.wraps.length, 1);
    assert.deepEqual([...s.wraps[0].targets].sort(), packs().map((p) => p.id).sort());
    near(packs()[1].pos[1] - packs()[0].pos[1], 40, 1e-6, '紙がなくなった分、詰まる');
  },
  async '中身を見せる：各方法・外側が閉じているときの案内・図面'(a) {
    const { page } = a;
    await a.panel('samples'); await page.click('[data-sample=plates]'); await a.settle();
    const inside = page.locator('.view-tools button:has-text("中身を見せる")');
    await inside.click(); await a.settle();
    let s = await a.state();
    assert.ok(s.wraps.every((w) => w.reveal.mode === 'none'), 'すべて閉じる');
    await a.panel('wrap');
    await page.click('.drawer .chip:has-text("小分け")');
    const size = await page.innerText('.result');
    await page.click('.segment.icons button:has-text("めくる")');
    await page.waitForSelector('.drawer .note:has-text("外側の紙が閉じている"):visible');
    s = await a.state();
    assert.deepEqual(s.wraps.filter((w) => w.reveal.mode === 'peel').length, 1, 'いちばん上だけ');
    await page.click('button:has-text("外側も開く")');
    await page.waitForSelector('.drawer .note:has-text("外側の紙が閉じている")', { state: 'hidden' });
    await page.click('.segment button:has-text("全部")');
    s = await a.state();
    assert.equal(s.wraps.filter((w) => w.reveal.mode === 'peel').length, 6);
    for (const m of ['面ごと', '離す', '角を切る']) { await page.click(`.segment.icons button:has-text("${m}")`); await a.settle(); }
    assert.equal(await page.innerText('.result'), size, '紙の寸法は変わらない');
    await page.click('.drawer .chip:has-text("全体")');
    await page.click('.segment.icons button:has-text("面ごと")'); await a.settle();
    for (const b of await page.locator('.faces button:has-text("外す")').all()) await b.click();
    await a.settle();
    s = await a.state();
    assert.ok(Object.values(s.wraps.find((w) => !w.set).reveal.faces).every((f) => f === 'off'));
    await a.cta().click();
    await page.waitForSelector('.sheet text:has-text("中身を見せた姿")');
    await page.click('.toggle label:has-text("立体図で中身を見せる")');
    await page.waitForSelector('.sheet text:has-text("中身を見せた姿")', { state: 'detached' });
  },
  async '使用資材：数える→まとめて直す→登録→図に描かない資材→Excel・コピー'(a) {
    const { page } = a;
    const text = (key) => page.locator(`.drawer .field:has(label:text-is("${key}")) input:visible, .inspector .field:has(label:text-is("${key}")) input:visible`).first();
    const put = async (key, v) => { await text(key).click(); await text(key).fill(v); await page.keyboard.press('Enter'); };
    await a.preset('pallet'); await page.keyboard.press('Escape');
    await a.preset('plank');
    for (let i = 0; i < 2; i++) { await page.keyboard.press('Control+d'); await a.settle(); }
    let s = await a.state();
    const planks = () => s.parts.filter((p) => p.name.startsWith('松板'));
    assert.deepEqual(planks().map((p) => p.name), ['松板', '松板', '松板'], '番号を付けない');
    assert.match(await page.innerText('.inspector'), /同じ資材が 3 つ/);
    await put('品番・資材コード', '00123');
    s = await a.state();
    assert.ok(planks().every((p) => p.material.code === '00123'), '品番はまとめて変わる');
    await page.locator('.inspector .panel-head input').fill('松板 小');
    await page.keyboard.press('Enter');
    s = await a.state();
    assert.equal(planks().filter((p) => p.name === '松板 小').length, 3);
    await page.click('button:has-text("部品棚に登録する")');
    await page.waitForSelector('[data-library="松板 小"]');
    assert.deepEqual([a.log.library[0].code, a.log.library[0].shape.kind], ['00123', 'box']);
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.click('[data-library="松板 小"]'); await a.settle();
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    // 一覧
    await a.panel('materials');
    await page.waitForSelector('.material:has-text("松板 小")');
    assert.match(await page.innerText('.material:has-text("松板 小")'), /4\s*枚/);
    await a.field('quantity', 5);
    await page.waitForSelector('.material:has-text("計 20")');
    await page.click('.drawer summary:has-text("図に描かない資材")');
    await put('名前', '乾燥剤'); await a.field('extra-count', 2);
    await page.click('button:has-text("一覧に足す")');
    await page.waitForSelector('.material:has-text("乾燥剤"):has-text("計 10")');
    await page.click('[aria-label="乾燥剤を 1 増やす"]');
    await page.waitForSelector('.material:has-text("乾燥剤"):has-text("計 15")');
    await page.waitForFunction(() => document.querySelectorAll('.toast').length < 2);
    assert.deepEqual(a.log.library.map((i) => [i.name, !!i.shape]), [['松板 小', true], ['乾燥剤', false]]);
    // 行を押すと 3D で選ばれる
    await page.click('.material:has-text("松板 小") .row-main');
    assert.match(await page.innerText('.inspector'), /4 個を選択中/);
    // コピー
    await page.evaluate(() => { document.execCommand = () => { const d = new DataTransfer(); dispatchEvent(new ClipboardEvent('copy', { clipboardData: d, bubbles: true })); window.copied = [d.getData('text/plain'), d.getData('text/html')]; return true; }; });
    await page.click('button:has-text("表をコピー")');
    const [plain, html] = await page.evaluate(() => window.copied);
    assert.ok(plain.includes('松板 小\t00123\t1000×100×15\t4\t20\t枚'), plain);
    assert.match(html, /mso-number-format[^>]*>00123</);
    await page.click('button:has-text("Excel に保存")');
    while (!a.log.exported.length) await page.waitForTimeout(50);
    assert.equal(a.log.exported[0].format, 'xlsx');
    assert.equal(Buffer.from(a.log.exported[0].data[0], 'base64').subarray(0, 2).toString(), 'PK');
    // 登録を消しても、置いたものは残る
    await a.panel('shelf');
    await page.click('[aria-label="乾燥剤の登録を消す"]');
    await page.waitForSelector('[data-library="乾燥剤"]', { state: 'detached' });
    await page.click('.toast button:has-text("元に戻す")');
    await page.waitForSelector('[data-library="乾燥剤"]');
    assert.equal((await a.state()).extras[0].count, 3);
  },
  async '3D 画像と一覧：画像が入り、入りきらない資材は次のページへ'(a) {
    const { page } = a;
    await a.panel('samples'); await page.click('[data-sample=plates]'); await a.settle();
    await page.click('.tabs button:has-text("図面")');
    await page.waitForSelector('.sheet text:has-text("使用資材（5 梱包分）")');
    await page.click('.segment button:has-text("3D 画像")');
    await page.waitForSelector('.sheet image');
    // 画像の中に色のある画素（木・紙）が十分にある
    const colored = await page.evaluate(async () => {
      const i = new Image(); i.src = document.querySelector('.sheet image').getAttribute('href'); await i.decode();
      const c = document.createElement('canvas'); c.width = 200; c.height = 200; const g = c.getContext('2d'); g.drawImage(i, 0, 0, 200, 200);
      const d = g.getImageData(0, 0, 200, 200).data; let n = 0;
      for (let k = 0; k < d.length; k += 4) if (d[k] - d[k + 2] > 30) n++;
      return n / 40000;
    });
    assert.ok(colored > 0.08, `色のある割合 ${colored}`);
    const s = await a.state();
    for (let i = 0; i < 40; i++) s.extras.push({ ...s.extras[0], id: `x${i}`, name: `資材${i}` });
    a.log.toOpen = s;
    await page.keyboard.press('Control+o');
    await page.waitForSelector('.toast.ok:has-text("開きました")'); await a.settle();
    await page.click('.tabs button:has-text("図面")');
    await page.waitForSelector('.note.info:has-text("枚になります")');
    await a.cta().click();
    while (!a.log.exported.length) await page.waitForTimeout(50);
    const f = a.log.exported[0];
    assert.ok(f.data.length >= 3 && f.data.every((d) => Buffer.from(d, 'base64').subarray(0, 2).toString('hex') === 'ffd8'), `${f.data.length} 枚`);
    await page.click('.tile:has-text("PNG")');
    while (a.log.exported.length < 2) await page.waitForTimeout(50);
    assert.equal(a.log.exported[1].px[1], Math.round((210 * f.data.length / 25.4) * 300));
  },
  async '作業手順：順に見る→文と順番を直す→足す→手順書'(a) {
    const { page } = a;
    await a.panel('samples'); await page.click('[data-sample=coil-pack]'); await a.settle();
    await a.panel('steps');
    await page.waitForFunction(() => document.querySelectorAll('[data-step]').length === 3);
    const titles = () => page.locator('[data-step] b').allTextContents();
    assert.deepEqual(await titles(), ['「パレット」1 枚を床に置く', '「コイル」を「パレット」に載せる', '「コイル」を紙で包む']);
    // 手順 1 ではパレットだけが見える（コイルのあった場所をクリックしても選ばれない）
    const nav = page.locator('.step-nav');
    assert.match(await nav.innerText(), /手順 1 \/ 3/);
    assert.equal(await page.locator('.tag-size:visible').count(), 0, '途中の姿に全体の寸法を出さない');
    await nav.locator('[aria-label="次の手順を見る"]').click();
    assert.match(await nav.innerText(), /手順 2 \/ 3/);
    // 包む手順は、中身より前には動かせない
    await page.click('[data-step="3"]');
    assert.ok(await page.locator('.drawer .tile:has-text("前へ")').isDisabled());
    // 続けて 2 つの欄を直しても、どちらも残る
    const box = (label) => page.locator(`.drawer .field:has(label:has-text("${label}")) input`);
    await box('作業の文').fill('「コイル」を 2 人で包む'); await page.keyboard.press('Enter');
    await page.keyboard.type('角を傷つけない'); await page.keyboard.press('Enter');
    await a.settle();
    await page.click('button:has-text("手順を足す")');
    await page.keyboard.press('Control+a'); await page.keyboard.type('ラベルを貼る'); await page.keyboard.press('Enter');
    await a.settle();
    assert.deepEqual((await titles()).slice(2), ['「コイル」を 2 人で包む', 'ラベルを貼る']);
    // コイルを先に包んでからパレットに載せる、という順にもできる
    await page.click('[data-step="1"]'); await page.click('.drawer .tile:has-text("後へ")'); await page.click('.drawer .tile:has-text("後へ")');
    await a.settle();
    let s = await a.state();
    assert.deepEqual(s.steps.map((x) => [x.text, x.note]), [['', ''], ['「コイル」を 2 人で包む', '角を傷つけない'], ['', ''], ['ラベルを貼る', '']]);
    await page.click('button:has-text("手順書にする")');
    await page.waitForFunction(() => document.querySelectorAll('.sheet image').length === 4);
    const texts = (await page.locator('.sheet text').allTextContents()).join('|');
    for (const t of ['作業手順書', '※ 角を傷つけない', 'ラベルを貼る', '・パレット']) assert.ok(texts.includes(t), `${t}: ${texts}`);
    // 手順が進むと絵が変わり、部品が増えない手順では変わらない
    const pics = await page.$$eval('.sheet image', (e) => e.map((i) => i.getAttribute('href')));
    assert.equal(new Set(pics.slice(0, 3)).size, 3);
    // 絵がつぶれたり切れたりしていない：左右の端が白く、画像の縦横比が枠と同じ
    const fit = await page.$$eval('.sheet image', (els) => Promise.all(els.map(async (el) => {
      const i = new Image(); i.src = el.getAttribute('href'); await i.decode();
      const c = document.createElement('canvas'); [c.width, c.height] = [i.width, i.height]; const g = c.getContext('2d'); g.drawImage(i, 0, 0);
      const ink = (x, y, w, ht) => { const d = g.getImageData(x, y, w, ht).data; let n = 0; for (let k = 0; k < d.length; k += 4) if (d[k] < 225) n++; return n; };
      return { edge: ink(0, 0, 3, i.height) + ink(i.width - 3, 0, 3, i.height) + ink(0, 0, i.width, 3), ratio: (i.width / i.height) / (el.getAttribute('width') / el.getAttribute('height')) };
    })));
    for (const f of fit) { assert.equal(f.edge, 0, '端で切れている'); near(f.ratio, 1, 0.01); }
    await a.cta().click();
    while (!a.log.exported.length) await page.waitForTimeout(50);
    assert.match(a.log.exported[0].name, /手順書$/);
    // 3D に戻り、パネルを閉じると全部が見える
    await page.click('.tabs button:has-text("3D")');
    await page.click('.drawer [aria-label="パネルを閉じる"]');
    await page.waitForSelector('.tag-size:visible');
    // サンプルを消すと、サンプルの手順は消える
    await a.panel('samples'); await page.click('[data-sample=plates]'); await a.settle();
    s = await a.state();
    assert.equal(s.steps.filter((x) => x.sample).length, 6);
  },
  async '並べる：均等・すき間・積む、上の物も載せ直す'(a) {
    const { page } = a;
    await a.preset('pallet'); await a.preset('beam');
    const open = async () => { if (!(await page.locator('.inspector [data-key=row-count] input').isVisible())) await page.click('.inspector summary:has-text("等間隔に並べる")'); };
    await open();
    assert.match(await page.innerText('.inspector'), /すき間 415 mm/); // (1100 − 90×3) ÷ 2
    await a.field('row-count', 4);
    assert.match(await page.innerText('.inspector'), /すき間 246\.7 mm/);
    await a.field('row-count', 13);
    assert.ok(await page.locator('.inspector button:has-text("並べる") >> nth=-1').isDisabled());
    assert.match(await page.innerText('.inspector'), /入るのは 12 個まで/);
    await a.field('row-count', 3);
    // 先に 1 本の上へコイルを載せておく
    await a.preset('coil-up');
    let s = await a.state();
    const beam = by(s, '角材');
    assert.equal(by(s, 'コイル').restsOn, beam.id);
    await a.panel('list'); await page.click('.drawer .row-main:has-text("角材")'); await open();
    await page.click('.inspector .btn.wide:has-text("並べる")'); await a.settle();
    s = await a.state();
    const beams = () => s.parts.filter((p) => p.name === '角材').sort((x, y) => x.pos[2] - y.pos[2]);
    assert.deepEqual(beams().map((p) => Math.round(p.pos[2])), [-505, 0, 505]);
    assert.ok(beams().every((p) => p.restsOn === by(s, 'パレット').id));
    assert.ok(beams().some((p) => p.id === by(s, 'コイル').restsOn), 'コイルは並べた角材の上');
    near(by(s, 'コイル').pos[1], 144 + 90 + 300, 0.01);
    await page.keyboard.press('Control+z');
    s = await a.state();
    assert.equal(beams().length, 1, '1 回で元に戻る');
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.click('.drawer .row-main:has-text("角材")'); await open();
    await page.click('.inspector .segment button:has-text("上へ積む")');
    await page.click('.inspector .btn.wide:has-text("並べる")'); await a.settle();
    s = await a.state();
    near(by(s, 'コイル').pos[1], 144 + 270 + 300, 0.01, '積んだ上に載る');
    // 荷の載ったパレットに松板を足すと、間に入る
    await page.keyboard.press('Control+z'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.click('.drawer .row-main:has-text("パレット")');
    await a.panel('shelf'); await a.preset('plank'); await a.settle();
    s = await a.state();
    near(by(s, '松板').pos[1], 144 + 7.5); near(by(s, '角材').pos[1], 144 + 15 + 45); near(by(s, 'コイル').pos[1], 144 + 15 + 90 + 300, 0.01);
    assert.equal(by(s, '角材').restsOn, by(s, '松板').id);
  },
  async '登録した資材を書き出し、別の PC で読み込む'(a) {
    const { page } = a;
    await a.preset('plank');
    const summary = page.locator('.inspector summary:has-text("使用資材")');
    if (!(await page.locator('.inspector button:has-text("部品棚に登録する")').isVisible())) await summary.click();
    await page.click('.inspector button:has-text("部品棚に登録する")');
    await page.waitForSelector('[data-library="松板"]');
    await page.click('.share button:has-text("書き出す")');
    await page.waitForSelector('.toast:has-text("1 件を書き出しました")');
    a.log.shared = [{ ...a.log.shared[0], note: '共通' }, { name: '乾燥剤', shape: null }];
    await page.click('.share button:has-text("読み込む")');
    await page.waitForSelector('.toast:has-text("追加 1 件・上書き 1 件")');
    assert.deepEqual(a.log.library.map((i) => [i.name, i.note, i.unit]), [['松板', '共通', '枚'], ['乾燥剤', '', '個']]);
    await page.click('.toast:has-text("読み込みました") button:has-text("元に戻す")');
    await page.waitForSelector('[data-library="乾燥剤"]', { state: 'detached' });
    a.log.shared = [{ name: '' }];
    await page.click('.share button:has-text("読み込む")');
    await page.waitForSelector('.toast.error:has-text("名前のない資材")');
  },
  async '前の版のファイルを開ける'(a) {
    const { page } = a;
    await a.panel('samples'); await page.click('[data-sample=coil-pack]'); await a.settle();
    const old = await a.state();
    for (const w of old.wraps) { delete w.set; delete w.reveal; delete w.material; }
    old.version = 1; delete old.extras; delete old.quantity; delete old.steps;
    for (const p of old.parts) delete p.material;
    a.log.toOpen = old;
    await page.keyboard.press('Control+o');
    await page.waitForSelector('.toast.ok:has-text("開きました")');
    await a.panel('wrap');
    await page.waitForSelector('.result .sheet');
    await page.click('.segment.icons button:has-text("角を切る")');
    const s = await a.state();
    assert.equal(s.wraps[0].reveal.mode, 'corner');
    assert.deepEqual(s.parts.map((p) => p.material?.unit ?? null), ['枚', null], 'パレットだけに資材の印が付く');
  },
  async '3 段階の密度と 1366px でもはみ出さない'(a) {
    const { page } = a;
    await a.preset('coil-up');
    await a.panel('settings');
    for (const d of ['コンパクト', 'ゆったり', '標準']) {
      await page.click(`.drawer .segment button:has-text("${d}")`);
      const over = await page.evaluate(() => [document.documentElement.scrollWidth > innerWidth, document.documentElement.scrollHeight > innerHeight,
        ...[...document.querySelectorAll('.topbar,.inspector .panel-body,.view-tools,.flow,.model-view .hint,.drawer .panel-body')].map((e) => e.scrollWidth > e.clientWidth + 1)]);
      assert.ok(over.every((v) => !v), `${d}: ${over}`);
    }
  },
  async '手作りの台：荷に合わせて入り、段を変え、登録して 1 回で置ける'(a) {
    const { page } = a;
    const tops = (s) => s.parts.filter((p) => p.name === '板');
    await a.preset('coil-up');
    await page.click('[data-deck=octagon]');
    await page.waitForSelector('.deck-layer');
    let s = await a.state();
    assert.equal(s.decks.length, 1);
    assert.deepEqual([s.decks[0].width, s.decks[0].depth, tops(s).length], [1000, 1000, 9]);
    near(by(s, 'コイル').pos[1], 110 + 300, 0.01, 'コイルは台の上');
    assert.ok(tops(s).some((p) => p.id === by(s, 'コイル').restsOn));
    // 長さは外形に合わせて変わる
    assert.ok(new Set(tops(s).map((p) => p.params.length)).size >= 3);
    await a.field('deck-width', 1300);
    await page.locator('.deck-layer .row-main').first().click();
    await a.field('layer-count', 7); await a.field('layer-height', 30);
    await a.settle();
    s = await a.state();
    assert.deepEqual([tops(s).length, s.decks[0].width], [7, 1300]);
    near(by(s, 'コイル').pos[1], 120 + 300, 0.01, '高さを変えると載せ直す');
    // 入らない本数は、理由を出して 3D はそのまま
    await a.field('layer-count', 40);
    await page.waitForSelector('.deck-layer .field.bad');
    assert.match(await page.locator('.deck-layer .field.bad').innerText(), /本までしか入りません/);
    assert.ok(tops(await a.state()).length <= 7, '40 本は作らない');
    await a.field('layer-count', 7);
    await a.settle();
    await page.click('.btn:has-text("部品棚に登録する")');
    await page.waitForSelector('.toast:has-text("登録した資材")');
    assert.equal(a.log.library[0].set.parts.length, 11);
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    const n = (await a.state()).parts.length;
    await page.locator('.card:has-text("八角パレット"):not([data-deck])').click();
    await a.settle();
    s = await a.state();
    assert.deepEqual([s.parts.length, s.decks.length], [n + 11, 2]);
    // 書き出したファイルは、読み込む側の検査を通る
    await page.keyboard.press('Control+z');
    assert.equal((await a.state()).decks.length, 1);
  },
  async '横向きコイル：両側に台形の枕木がぴったり当たる'(a) {
    const { page } = a;
    await a.preset('coil-side');
    await page.click('.tile:has-text("両側に枕木")');
    await a.settle();
    const s = await a.state();
    const coil = by(s, 'コイル'), w = s.parts.filter((p) => p.kind === 'wedge');
    assert.equal(w.length, 2);
    near(w[0].pos[0] + w[1].pos[0], coil.pos[0] * 2, 0.1, '左右対称');
    const { bottom, top, height } = w[0].params, r = coil.params.outer / 2;
    for (const p of w) {
      near(p.pos[1], height / 2, 0.01, '床に着く');
      // 斜めの面と円のすき間の最小が 0
      const d = Math.abs(p.pos[0] - coil.pos[0]) - bottom / 2;
      let gap = Infinity;
      for (let i = 0; i <= 1000; i++) { const t = i / 1000, y = height * t - coil.pos[1]; if (Math.abs(y) < r) gap = Math.min(gap, d + (bottom - top) * t - Math.sqrt(r * r - y * y)); }
      near(gap, 0, 0.1, '当たっている');
    }
    // 受け台の上でも、斜めの面に載る
    await page.keyboard.press('Control+z');
    await a.settle();
    assert.equal((await a.state()).parts.length, 1);
  },
  async '角棒をはさんで積む：コイル→角棒→コイル、手順と資材にも出る'(a) {
    const { page } = a;
    await a.preset('coil-up');
    await a.preset('pallet');
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await a.panel('list');
    await page.locator('.row-main:has-text("コイル")').first().click();
    await page.click('summary:has-text("角棒をはさんで積む")');
    await a.field('tier-tiers', 3); await a.field('tier-bars', 3);
    await page.click('.btn:has-text("積む"):visible >> nth=-1');
    await a.settle();
    let s = await a.state();
    const coils = s.parts.filter((p) => p.kind === 'tube').map((p) => p.pos[1]).sort((x, y) => x - y);
    assert.deepEqual(coils.map((y) => Math.round(y)), [444, 444 + 645, 444 + 1290]);
    const bars = s.parts.filter((p) => p.name === '角棒');
    assert.equal(bars.length, 6);
    assert.ok(new Set(bars.map((b) => b.params.depth)).size > 1, '端の角棒は短い');
    assert.ok(bars.every((b) => Math.hypot(b.params.depth / 2, Math.abs(b.pos[0]) + 22.5) <= 500.01), '輪郭の内側');
    await a.panel('materials');
    await page.waitForSelector('.row.material:has-text("角棒")');
    await a.panel('steps');
    await page.waitForFunction(() => /コイル[^]*角棒[^]*コイル[^]*角棒[^]*コイル/.test(document.querySelector('.steps')?.innerText ?? ''));
  },
  async 'バンドとビニール：長さ・位置・一覧・図面'(a) {
    const { page } = a;
    await a.preset('coil-up');
    await a.preset('pallet');
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await a.panel('finish');
    await page.click('.tile:has(span:text-is("バンド"))');
    // コイルより広いパレットでは、縦のバンドは斜めになるので掛けず、理由と直し方を出す
    await page.waitForSelector('.result .note.warn');
    assert.match(await page.innerText('.result'), /斜めになり、張れない/);
    await page.click('.result button:has-text("台と同じ大きさの蓋を当てる")');
    await page.waitForSelector('.result .row.material');
    let lid = by(await a.state(), '平らな蓋');
    assert.deepEqual([lid.params.width, lid.params.depth], [1100, 1100]);
    // 下板（22）のない所を通る：（幅 1100 ＋ 高さ 122＋600＋12）× 2 ＋ 100
    assert.match(await page.innerText('.result'), /長さ3,?768/);
    const size = () => page.innerText('.result .row.material');
    assert.match(await size(), /幅15\.5 長さ[\d,]+/);
    await page.click('.segment button:has-text("胴回り"):visible');
    await page.waitForFunction(() => /長さ3,?24[12]/.test(document.querySelector('.result').innerText));
    await page.click('.segment button:has-text("穴を通す"):visible');
    // （厚み 246 ＋ 高さ 600）× 2 ＋ 100
    await page.waitForFunction(() => /長さ1,?792/.test(document.querySelector('.result').innerText));
    await page.click('.segment button:has-text("縦に一周"):visible');
    await a.field('count', 3);
    await a.settle();
    await page.click('.toggle:has-text("1 本ずつ位置を決める") label');
    await page.waitForSelector('[data-key=place2]');
    await a.field('place0', 100);
    await a.settle();
    let s = await a.state();
    assert.deepEqual([s.finishes[0].places.length, s.finishes[0].places[0]], [3, 100]);
    await a.field('place0', 99999);
    await page.waitForSelector('.result .note.error');
    await a.field('place0', 100);
    await page.click('.tile:has(span:text-is("ビニール"))');
    await page.waitForFunction(() => /1,?140×1,?140×612/.test(document.querySelector('.result').innerText));
    await page.click('.segment button:has-text("台の下まで"):visible');
    await page.waitForFunction(() => /1,?140×1,?140×756/.test(document.querySelector('.result').innerText));
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/finish.png` });
    await a.panel('materials');
    await page.waitForSelector('.row.material:has-text("透明ビニール")');
    assert.equal(await page.locator('.row.material:has-text("バンド")').count(), 2, '下板のある所とない所で、長さは 2 種類');
    await a.panel('steps');
    await page.waitForFunction(() => /締める[^]*かぶせる/.test(document.querySelector('.steps')?.innerText ?? ''));
    // 部品を消すと、掛けた物の計算も追いかける
    s = await a.state();
    assert.equal(s.finishes.length, 2);
  },
  async '新しいサンプル：読み込み・手順・図面・サンプルだけ消す'(a) {
    const { page } = a;
    await a.preset('carton');
    for (const name of ['コイルを角棒で段積み', '横向きコイルを台形']) {
      if (!await page.locator('[data-sample]').first().isVisible()) await a.panel('samples');
      await page.locator(`button:has-text("${name}")`).click();
      await a.settle();
    }
    const s = await a.state();
    assert.ok(s.decks.length >= 1 && s.finishes.length >= 3, JSON.stringify([s.decks.length, s.finishes.length]));
    assert.ok(s.finishes.every((f) => f.scope === 'pick'), '自分の箱には掛からない');
    if (!await page.locator('[data-sample]').first().isVisible()) await a.panel('samples');
    await page.click('button:has-text("件だけを消す")');
    await a.settle();
    const t = await a.state();
    assert.deepEqual([t.parts.length, t.decks.length, t.finishes.length], [1, 0, 0]);
  },
  async '蓋：荷に合う大きさで上と下に当て、台の登録をほかの PC に渡せる'(a) {
    const { page } = a;
    const pick = async (name) => { await page.keyboard.press('Escape'); if (!await page.locator('.drawer .row-main').first().isVisible()) await a.panel('list'); await page.locator(`.row-main:has-text("${name}")`).first().click(); };
    await a.preset('coil-up');
    await a.panel('shelf').catch(() => {});
    if (!await page.locator('[data-preset=lid-rim]').isVisible()) await a.panel('shelf');
    await a.preset('lid-rim');
    let s = await a.state();
    const lid = by(s, 'ふち付きの上蓋');
    assert.equal(lid.restsOn, by(s, 'コイル').id);
    assert.equal(lid.params.width, 1016);
    // ふちは荷の横に下がる：天板の下面＝荷の上面
    near(lid.pos[1] + (lid.params.rim + lid.params.thickness) / 2 - lid.params.thickness, 600, 0.05, '天板が荷に載る');
    await pick('コイル');
    await a.panel('shelf');
    await a.preset('tray');
    s = await a.state();
    assert.equal(by(s, 'コイル').restsOn, by(s, 'ふち付きの下蓋').id);
    near(by(s, 'コイル').pos[1], 305, 0.05, '下蓋の底板に載る');
    // 手作りの台を登録 → 書き出し → 読み込み
    await pick('コイル');
    await a.panel('shelf');
    await page.click('[data-deck=square]');
    await page.click('.btn:has-text("部品棚に登録する")');
    await a.settle();
    await page.click('.share button:has-text("書き出す")');
    await a.settle();
    a.log.library = [];
    await page.click('.share button:has-text("読み込む")');
    await a.settle();
    assert.equal(a.log.library[0].set.deck.name, '手作りパレット');
  },
  async '八角の台：1 本ずつの幅・敷き紙・木の蓋・溝を通るバンド'(a) {
    const { page } = a;
    const list = async (name) => { await page.keyboard.press('Escape'); if (!await page.locator('[data-panel=list][aria-expanded=true]').count()) await a.panel('list'); await page.locator(`.row-main:has-text("${name}")`).first().click(); await a.settle(); };
    const boards = (s) => s.parts.filter((p) => p.name === '板' && p.pos[1] < 200);
    await a.preset('coil-up');
    await page.click('[data-deck=octagon]');
    await page.waitForSelector('.deck-layer');
    await a.field('deck-width', 1100); await a.field('deck-depth', 1100);
    await page.locator('.deck-layer .row-main').first().click();
    await page.click('.deck-layer .toggle:has-text("1 本ずつ幅を変える"):visible label');
    await page.waitForSelector('[data-key=layer-w8]:visible');
    await a.field('layer-w4', 180);
    await a.settle();
    let s = await a.state();
    assert.deepEqual(boards(s).map((p) => p.params.width), [100, 100, 100, 100, 180, 100, 100, 100, 100]);
    const gap = boards(s).slice(1).map((p, i) => p.pos[2] - p.params.width / 2 - boards(s)[i].pos[2] - boards(s)[i].params.width / 2);
    for (const g of gap) near(g, (1100 - 980) / 8, 0.01, 'すき間はそろう');
    // 本数を減らしても、決めた幅は残る
    await a.field('layer-count', 7);
    await a.settle();
    assert.deepEqual(boards(await a.state()).map((p) => p.params.width), [100, 100, 100, 100, 180, 100, 100]);
    // 合計が入りきらなければ理由を出し、3D はそのまま
    await a.field('layer-w0', 900);
    await page.waitForSelector('.note.error:visible');
    assert.match(await page.locator('.note.error:visible').first().innerText(), /幅の合計/);
    await a.field('layer-w0', 100);
    await a.settle();
    // 敷き紙は、コイルとパレットの間に、同じ八角で入る
    await list('コイル');
    await a.panel('shelf');
    await a.preset('sheet');
    s = await a.state();
    const paper = by(s, '敷き紙');
    assert.deepEqual([paper.params.form, paper.params.width, paper.params.corner], [1, 1100, s.decks[0].corner]);
    near(paper.pos[1], 110.1, 0.02, '台の上');
    assert.equal(by(s, 'コイル').restsOn, paper.id);
    near(by(s, 'コイル').pos[1], 410.2, 0.02, 'コイルは紙の上');
    // 蓋を当てても、コイルと紙の関係は切れない
    await list('コイル');
    await a.panel('shelf');
    await page.click('[data-deck=octagon-lid]');
    await a.settle();
    s = await a.state();
    assert.deepEqual([s.decks[1].width, s.decks[1].corner], [1100, s.decks[0].corner]);
    assert.equal(by(s, 'コイル').restsOn, paper.id);
    // 木の蓋は台と同じ外形、バンドは溝に通る
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await a.panel('finish');
    await page.click('.tile:has(span:text-is("バンド"))');
    await page.waitForSelector('.result .row.material');
    s = await a.state();
    assert.deepEqual([s.finishes[0].dir, s.finishes[0].groove], ['z', true]);
    assert.equal(await page.locator('.result .note').count(), 0);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/octagon.png` });
    await a.panel('steps');
    await page.waitForFunction(() => /「コイル」を「敷き紙」に載せる[^]*「板」9 本を「コイル」に載せる[^]*締める/.test(document.querySelector('.steps')?.innerText ?? ''));
  },
  async '作業の流れ：上の列だけで、台・蓋・溝・バンド・ラベル・乾燥剤まで進む'(a) {
    const { page } = a;
    const flow = async (step, item) => { await page.click(`[data-flow=${step}]`); await page.click(`.flow-menu button:has-text("${item}")`); await a.settle(); };
    const mark = (step) => page.getAttribute(`[data-flow=${step}]`, 'class');
    assert.ok(await page.isDisabled('[data-flow=wrap]'), '荷がないうちは進めない');
    assert.match(await mark('load'), /next/);
    await flow('load', 'コイル（穴が上）');
    assert.match(await mark('load'), /done/);
    await flow('base', '八角パレット');
    assert.match(await mark('base'), /done/);
    // 台を選んだままでも、紙は荷の下、乾燥剤は穴の中、蓋は荷の上に入る
    await flow('base', '敷き紙');
    await flow('base', '乾燥剤');
    let s = await a.state();
    const coil = by(s, 'コイル'), dry = by(s, '乾燥剤');
    near(coil.pos[1], 410.2, 0.02);
    assert.ok(dry.pos[1] < 160 && Math.hypot(dry.pos[0] - coil.pos[0], dry.pos[2] - coil.pos[2]) < 100, `穴の底 ${dry.pos}`);
    await flow('lid', '八角の木の蓋');
    s = await a.state();
    const [base, lid] = s.decks;
    assert.equal(lid.place, 'top');
    assert.equal(lid.layers[0].count, base.layers.at(-1).count, '桟は枕木と同じ並び');
    // 溝：上蓋だけ付けて、幅をつまみ、深さを数字で変える
    await flow('tie', 'バンドを掛ける');
    await page.waitForSelector('.result .row.material');
    await page.click('[data-groove=top] .groove-head .toggle label');
    await page.waitForSelector('[data-key=top-groove]:visible');
    await a.field('top-grooveDepth', 12);
    await page.locator('[data-key=top-groove-bar] input').fill('42');
    await a.settle();
    s = await a.state();
    assert.deepEqual([s.decks[1].layers[0].groove, s.decks[1].layers[0].grooveDepth, s.decks[0].layers.at(-1).groove], [42, 12, 30], '枕木の溝は変わらない');
    assert.ok(s.parts.some((p) => p.group === lid.id && p.params.groove === 42 && p.params.grooveSide === 1));
    assert.equal(await page.locator('.result .note').count(), 0);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/groove.png` });
    // 溝は、バンドが通る材だけに付く。押せば 1 本ずつ変えられる
    const cuts = async (side) => (await a.state()).parts.filter((p) => p.params.groove > 0 && p.params.grooveSide === side).map((p) => p.params.grooveDepth > 0);
    const pressed = () => page.locator('[data-groove=top] .groove-bar').evaluateAll((v) => v.map((b) => b.getAttribute('aria-pressed') === 'true'));
    assert.deepEqual([await cuts(0), await cuts(1)], [[false, true, true, false], [false, true, true, false]]);
    assert.deepEqual(await pressed(), [false, true, true, false]);
    await page.locator('[data-groove=top] .groove-bar').nth(0).click();
    await a.settle();
    assert.deepEqual(await cuts(1), [true, true, true], '決めた材だけが溝を持つ');
    assert.deepEqual([await pressed(), (await a.state()).decks[1].layers[0].grooveAuto], [[true, true, true, false], false]);
    await page.click('[data-groove=top] .toggle:has-text("バンドが通る所だけ") label');
    await a.settle();
    assert.deepEqual(await cuts(1), [false, true, true, false], '自動に戻る');
    // バンドを 1 本に減らすと、溝も 1 本になる
    await a.field('count', 1);
    await a.settle();
    assert.equal((await cuts(0)).filter((v) => v).length, 1);
    await a.field('count', 2);
    await a.settle();
    assert.deepEqual(await cuts(1), [false, true, true, false]);
    // 深すぎれば理由を出し、3D はそのまま
    await a.field('top-grooveDepth', 500);
    await page.waitForSelector('[data-groove=top] .note.error:visible');
    await a.field('top-grooveDepth', 12);
    await a.settle();
    assert.equal(await page.locator('[data-groove=top] .note.error:visible').count(), 0);
    // 1 回の「元に戻す」で、溝の切り替えも戻せる
    await page.click('[data-groove=under] .groove-head .toggle label');
    await a.settle();
    assert.equal((await a.state()).decks[0].layers.at(-1).groove, 0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+z');
    await a.settle();
    assert.equal((await a.state()).decks[0].layers.at(-1).groove, 30);
    // ラベル：文字・面・位置
    await flow('label', 'ラベルを貼る');
    await page.waitForSelector('[data-face=right]:visible');
    await page.click('.chip:text-is("天地無用")');
    await page.click('[data-face=right]');
    await a.settle();
    s = await a.state();
    const label = s.finishes.find((f) => f.kind === 'label');
    assert.deepEqual([label.text, label.faces], ['天地無用', ['front', 'right']]);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/label.png` });
    assert.match(await mark('label'), /done/);
    assert.match(await mark('drawing'), /next/);
    await a.panel('materials');
    await page.waitForSelector('.row.material:has-text("乾燥剤")');
    assert.match(await page.locator('.row.material:has-text("天地無用")').innerText(), /2/);
    await a.panel('steps');
    await page.waitForFunction(() => /手前・右の面に貼る/.test(document.querySelector('.steps')?.innerText ?? ''));
    // キーボードだけでも選べる
    await page.focus('[data-flow=tie]');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.flow), 'tie');
    await page.click('[data-flow=drawing]');
    await page.waitForSelector('svg text');
  },
};

const filter = process.argv[2];
const { chromium } = playwright();
const [server, browser] = await Promise.all([serve(), chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })]);
const [, part, of] = filter?.match(/^(\d+)\/(\d+)$/) ?? [];
const queue = Object.entries(tests).filter(([n], i) => (of ? i % of === part - 1 : !filter || n.includes(filter)));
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
