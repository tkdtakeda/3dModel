// ビルド・開発実行・確認の手順。build.bat / dev.bat / test.bat から呼ばれる。
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WIN = process.platform === 'win32';
const EXE = WIN ? 'tsumiki3d.exe' : 'tsumiki3d';
const mode = process.argv[2] ?? 'exe';

const say = (t) => console.log(`\n■ ${t}`);
function stop(what, how) {
  console.error(`\n【中止】${what}`);
  for (const h of [how].flat()) console.error(`  → ${h}`);
  process.exit(1);
}
const run = (cmd, args, env = {}) => spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', shell: WIN, env: { ...process.env, ...env } }).status === 0;
const read = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8', shell: WIN }); return r.status === 0 ? r.stdout.trim() : null; };

function checkTools() {
  say('1/4 必要な道具を確かめています');
  const [major] = process.versions.node.split('.').map(Number);
  if (major < 22) stop(`Node.js ${process.versions.node} は古いため使えません（22 以上が必要）`, 'https://nodejs.org/ の LTS 版を入れてください');
  const cargo = read('cargo', ['--version']);
  if (!cargo) stop('Rust が見つかりません', ['https://rustup.rs/ から入れて、画面を開き直してください', 'Windows では「Visual Studio Build Tools」の「C++ によるデスクトップ開発」も必要です']);
  console.log(`  Node.js ${process.versions.node}\n  ${cargo}`);
}

function installPackages() {
  say('2/4 画面側の部品をそろえています');
  const mark = join(ROOT, 'node_modules', '.tsumiki-lock');
  const lock = createHash('sha256').update(readFileSync(join(ROOT, 'package-lock.json'))).digest('hex');
  if (existsSync(mark) && readFileSync(mark, 'utf8') === lock) { console.log('  前回から変わっていないので省きます'); return; }
  if (!run('npm', ['ci', '--no-fund', '--no-audit'])) stop('部品を取得できませんでした', ['ネットワークを確かめてください', '社内プロキシがある場合は npm config set proxy で設定してください']);
  writeFileSync(mark, lock);
}

function build(installer) {
  say(`3/4 アプリを作っています（初回は 5〜15 分ほどかかることがあります）`);
  const args = ['tauri', 'build', ...(installer ? [] : ['--no-bundle'])];
  if (!run('npx', args)) stop('ビルドに失敗しました', ['上に出ている最初の error を確かめてください', '「link.exe not found」のときは Visual Studio Build Tools の C++ が必要です', 'Tsumiki3D.exe が起動中なら、閉じてからやり直してください']);
  say('4/4 できあがりを release フォルダーに置いています');
  const target = process.env.CARGO_TARGET_DIR ?? join(ROOT, 'target');
  const out = join(ROOT, 'release');
  mkdirSync(out, { recursive: true });
  const put = (from, name) => {
    const to = join(out, name);
    try { copyFileSync(from, to); } catch (e) { stop(`${name} を置き換えられませんでした（${e.code}）`, '起動中の Tsumiki3D を閉じてからやり直してください'); }
    console.log(`  ${to}（${(statSync(to).size / 1048576).toFixed(1)} MB）`);
  };
  put(join(target, 'release', EXE), WIN ? 'Tsumiki3D.exe' : 'Tsumiki3D');
  if (installer && WIN) {
    const dir = join(target, 'release', 'bundle', 'nsis');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.exe'))) put(join(dir, f), f);
  }
  console.log('\n完了しました。上のファイルをダブルクリックすると起動します。');
}

function test() {
  say('3/4 計算部を確かめています');
  if (!run('cargo', ['test', '--workspace'])) stop('計算部の確認に失敗しました', '上の FAILED の行を確かめてください');
  say('4/4 画面を動かして確かめています');
  if (!run('npm', ['run', 'build']) || !run('cargo', ['build', '-p', 'tsumiki-core'])) stop('確認の準備に失敗しました', '上の error を確かめてください');
  if (!run('node', ['tests/e2e.mjs'])) stop('画面の確認に失敗しました', ['上の NG の行を確かめてください', 'ブラウザがない場合は npx playwright install chromium を実行してください']);
}

checkTools();
installPackages();
if (mode === 'dev') { say('開発用に起動します（終わるときは Ctrl+C）'); process.exit(run('npx', ['tauri', 'dev']) ? 0 : 1); }
else if (mode === 'test') test();
else if (mode === 'exe' || mode === 'installer') build(mode === 'installer');
else stop(`知らない指定です：${mode}`, 'build.bat または build.bat installer と入力してください');
