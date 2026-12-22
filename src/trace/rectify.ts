/** ななめから撮った写真の補正。長方形の 4 すみと実寸から、真正面の写真に直す。 */
export type P = [number, number];

/** 左上・右上・右下・左下の順に並べ替える */
export function sortCorners(p: P[]): P[] {
  const c: P = [p.reduce((s, q) => s + q[0], 0) / 4, p.reduce((s, q) => s + q[1], 0) / 4];
  const round = [...p].sort((a, b) => Math.atan2(a[1] - c[1], a[0] - c[0]) - Math.atan2(b[1] - c[1], b[0] - c[0]));
  const start = round.reduce((m, q, i) => (q[0] + q[1] < round[m][0] + round[m][1] ? i : m), 0);
  return [...round.slice(start), ...round.slice(0, start)];
}

export function isConvex(p: P[]): boolean {
  const s = p.map((_, i) => {
    const [a, b, c] = [p[i], p[(i + 1) % 4], p[(i + 2) % 4]];
    return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
  });
  return s.every((v) => v > 1) || s.every((v) => v < -1);
}

/** 4 点の対応 from → to を満たす射影変換（8 元連立方程式） */
export function homography(from: P[], to: P[]): number[] {
  const m: number[][] = [];
  from.forEach(([x, y], i) => {
    const [u, v] = to[i];
    m.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    [m[c], m[p]] = [m[p], m[c]];
    if (Math.abs(m[c][c]) < 1e-12) throw new Error('4 つのすみを、別々の場所に置いてください');
    for (let r = 0; r < 8; r++) if (r !== c) {
      const k = m[r][c] / m[c][c];
      for (let j = c; j < 9; j++) m[r][j] -= k * m[c][j];
    }
  }
  return [...m.map((r, i) => r[8] / r[i]), 1];
}

const MARGIN = 0.5;
const MAX_PX = 1500;

export function rectify(src: HTMLCanvasElement, corners: P[], width: number, height: number): { canvas: HTMLCanvasElement; mmPerPx: number } {
  const c = sortCorners(corners);
  if (!isConvex(c)) throw new Error('4 つのすみが四角形になっていません');
  const h = homography([[0, 0], [width, 0], [width, height], [0, height]], c);
  const pad = Math.max(width, height) * MARGIN;
  const full: P = [width + pad * 2, height + pad * 2];
  const mmPerPx = Math.max(...full) / MAX_PX;
  const [w, ht] = full.map((v) => Math.max(1, Math.round(v / mmPerPx)));
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [w, ht];
  const g = canvas.getContext('2d')!;
  const from = src.getContext('2d')!.getImageData(0, 0, src.width, src.height);
  const out = g.createImageData(w, ht);
  for (let y = 0; y < ht; y++) for (let x = 0; x < w; x++) {
    const X = (x + 0.5) * mmPerPx - pad, Y = (y + 0.5) * mmPerPx - pad;
    const d = h[6] * X + h[7] * Y + h[8];
    const o = (y * w + x) * 4;
    out.data.fill(255, o, o + 4);
    if (d <= 1e-9) continue;
    const u = (h[0] * X + h[1] * Y + h[2]) / d - 0.5, v = (h[3] * X + h[4] * Y + h[5]) / d - 0.5;
    const i = Math.floor(u), j = Math.floor(v);
    if (i < 0 || j < 0 || i + 1 >= from.width || j + 1 >= from.height) continue;
    const [fu, fv] = [u - i, v - j];
    const at = (j * from.width + i) * 4, below = at + from.width * 4;
    for (let k = 0; k < 3; k++) {
      out.data[o + k] = (from.data[at + k] * (1 - fu) + from.data[at + 4 + k] * fu) * (1 - fv) + (from.data[below + k] * (1 - fu) + from.data[below + 4 + k] * fu) * fv;
    }
  }
  g.putImageData(out, 0, 0);
  return { canvas, mmPerPx };
}
