/** 取扱説明書。章は登録簿（CHAPTERS）に足すだけで、目次と検索に反映される。 */
import { h, icon } from './dom';

interface Chapter { id: string; group: string; title: string; body: string[] }
const CHAPTERS: Chapter[] = [
  { id: 'start', group: 'はじめに', title: '3 分で使う', body: [
    '1. 左の「部品」から「コイル（穴が上）」をクリックします。',
    '2. コイルが選ばれたまま「パレット」をクリックします。パレットがコイルの下に入ります。',
    '3. コイルをクリックし、右上の青いボタン「1 個を包む」を押します。左に必要な紙の寸法が出ます。',
    '4. 青いボタンが「図面にする」に変わるので押します。寸法入りの図面ができます。',
    '5. もう一度、青いボタン「PDF で保存」を押せば完成です。',
    '迷ったら、いつも右上の青いボタンが「次にすること」を示しています。間違えたら Ctrl+Z で戻せます。'] },
  { id: 'view', group: 'はじめに', title: '見る向きを変える', body: [
    '何もない所をドラッグ：回す　／　右ドラッグ：ずらす　／　ホイール：拡大・縮小',
    '右下の「ななめ・正面・上・右」で決まった向きに、「全体」で全部が入る大きさに戻ります。'] },
  { id: 'place', group: '組み立てる', title: '置く・動かす・重ねる', body: [
    '部品はドラッグで動かします。ほかの部品の上まで運ぶと、自動でその上に載ります。',
    '近くの部品の中心や端に吸い付きます。吸い付かせたくないときは Alt を押しながら動かします。',
    '載せた部品は土台と一緒に動き、土台の高さを変えると付いてきます。',
    '下に物を敷きたいときは、敷く部品を選んで「下に入れる」を押し、相手をクリックします。',
    'Shift を押しながらクリックすると、いくつも選べます。「まとめて動くようにする」で 1 つのまとまりになります。',
    '矢印キーで 10 mm（Shift で 1 mm）ずつ、PageUp / PageDown で上下に動きます。'] },
  { id: 'size', group: '組み立てる', title: '大きさを変える', body: [
    '部品をクリックすると右に「大きさ」が出ます。数字を入れて Enter を押すと、次の欄へ進みます。',
    '↑↓ キーでも増減できます。部品の底の高さと中心の位置は変わりません。',
    '内径を外径より大きくするなど、作れない寸法のときは、欄の下に理由が出ます。'] },
  { id: 'trace', group: '組み立てる', title: '写真・図面から部品を作る', body: [
    '「なぞる」を開き、画像を Ctrl+V・ドラッグ＆ドロップ・ファイル選択のどれかで入れます。',
    '長さが分かっている 2 点をクリックして実寸を入れます。これが画像の「ものさし」になります。',
    'ななめから撮った写真は「ななめの写真」を選び、写真の中の長方形の 4 すみと実寸を入れると、真正面の写真に直ります。',
    '輪郭をなぞり、厚みを入れると部品になります。写真には奥行きが写らないので、厚みは必ず人が入れます。',
    '寸法の正確さは、写真のゆがみと、なぞりの丁寧さで決まります。最後の手順で全体の幅と高さを実寸に直せます。'] },
  { id: 'wrap', group: '仕上げる', title: '紙で包む', body: [
    '包みたい部品を選んで「包む」を押します。選ばなければ、パレット以外の全部をまとめて包みます。',
    '外まわりの紙は「周長 × 巻き数 ＋ 厚み分 ＋ 重ね代」、幅は「高さ ＋ 折り込み × 2」で計算します。',
    '必要な紙の行をクリックすると、計算の内訳が見られます。',
    'へこみのある形や離れた部品は、ひもをピンと張ったような形で包んだものとして計算します。折りじわや端の無駄は含みません。',
    '紙の幅（原紙）に入らないときは、重ね代を取って継ぐ枚数を計算します。'] },
  { id: 'measure', group: '仕上げる', title: 'はかる', body: [
    '「はかる」を開き、2 点をクリックすると間の長さが付きます。「高さ」などを選ぶと、その向きだけを測ります。',
    '付けた寸法は図面にも載ります。ななめの長さなど、図面で実際の長さに見えないものは省かれます。'] },
  { id: 'drawing', group: '仕上げる', title: '図面にする', body: [
    '正面図・平面図・右側面図・立体図と、部品表・包紙の表を 1 枚に並べます（第三角法、単位は mm）。',
    '尺度は用紙に合わせて自動で決まります。中身を見せたいときは「包んだ姿で描く」を切ります。',
    'PDF と PNG は 300 dpi の画像です。拡大しても粗くならないものが必要なら SVG を使ってください。',
    '社内の説明・作業指示用です。公差や表面の指示が要る製作図には使えません。'] },
  { id: 'file', group: 'ファイル', title: '保存とサンプル', body: [
    '作業中の内容は自動で保存され、次に開いたときに続きから始められます。',
    '名前を付けて残すときは Ctrl+S、開くときは Ctrl+O です。',
    '「サンプル」で読み込んだものは「サンプルだけを消す」で一度に消せます。自分で作ったものは残ります。サンプルを複製したものは、自分のものとして扱います。'] },
  { id: 'keys', group: 'ファイル', title: 'キーの一覧', body: [
    'Ctrl+Z 元に戻す　／　Ctrl+Y やり直す　／　Ctrl+S 保存　／　Ctrl+O 開く', 'Ctrl+D 複製　／　Delete 削除　／　R 横に 90° 回す　／　Esc やめる・選択を外す', '矢印 10 mm 移動　／　Shift+矢印 1 mm 移動　／　PageUp・PageDown 上下'] },
];

export function helpDialog(): { open: () => void } {
  const article = h('article', { tabindex: '-1' });
  const toc = h('nav', { 'aria-label': '目次' });
  const search = h('input', { type: 'search', placeholder: '言葉で探す', 'aria-label': '説明書を言葉で探す' });
  let now = localStorage.getItem('help') ?? 'start';
  const close = (): void => el.close();
  const el = h('dialog', { class: 'help' },
    h('header', { class: 'panel-head' }, h('h2', {}, '使い方'), h('button', { type: 'button', class: 'icon-btn', 'aria-label': '閉じる', onclick: close }, icon('fa-xmark'))),
    h('div', { class: 'help-body' }, h('div', { class: 'help-side' }, search, toc), article));
  const draw = (): void => {
    const q = search.value.trim().toLowerCase();
    const hits = CHAPTERS.filter((c) => !q || (c.title + c.body.join()).toLowerCase().includes(q));
    if (hits.length && !hits.some((c) => c.id === now)) now = hits[0].id;
    toc.replaceChildren(...[...new Set(hits.map((c) => c.group))].flatMap((g) => [h('h3', {}, g), ...hits.filter((c) => c.group === g).map((c) =>
      h('button', { type: 'button', class: c.id === now ? 'on' : '', onclick: () => { now = c.id; localStorage.setItem('help', now); draw(); article.scrollTop = 0; } }, c.title))]),
    ...(hits.length ? [] : [h('p', { class: 'tip' }, '見つかりませんでした')]));
    const c = CHAPTERS.find((x) => x.id === now) ?? CHAPTERS[0];
    article.replaceChildren(h('h2', {}, c.title), ...c.body.map((t) => h('p', {}, t)));
  };
  search.addEventListener('input', draw);
  el.addEventListener('click', (e) => { if (e.target === el) close(); });
  document.body.append(el);
  return { open: () => { draw(); el.showModal(); } };
}
