/** 画像の受け取り（貼り付け・ドロップ・ファイル選択で共通）。 */
const MAX = 3000;

export function imageFrom(data: DataTransfer | null): File | null {
  const files = [...(data?.files ?? [])];
  return files.find((f) => f.type.startsWith('image/')) ?? files[0] ?? null;
}

export async function loadImage(file: File): Promise<HTMLCanvasElement> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    throw new Error('PDF は直接読めません。PDF を開いて Win+Shift+S で切り取り、ここで Ctrl+V してください');
  }
  if (!file.type.startsWith('image/')) throw new Error('画像ファイル（PNG・JPEG など）を選んでください');
  const url = await new Promise<string>((ok, ng) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => ng(new Error('画像を読めませんでした'));
    r.readAsDataURL(file);
  });
  const img = new Image();
  img.src = url;
  await img.decode().catch(() => { throw new Error('この画像は開けません。PNG か JPEG に変えてください'); });
  const k = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * k));
  c.height = Math.max(1, Math.round(img.naturalHeight * k));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

/** 画像なしで描くための方眼紙（1 マス 10 mm） */
export function gridPaper(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  [c.width, c.height] = [1200, 800];
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  for (let i = 0; i <= 120; i++) {
    g.fillStyle = i % 10 ? '#e6edf3' : '#b9c9d8';
    g.fillRect(i * 10, 0, 1, c.height);
    if (i <= 80) g.fillRect(0, i * 10, c.width, 1);
  }
  return c;
}
