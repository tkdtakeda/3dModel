/** 表をコピーする。Excel には表として、メモ帳などにはタブ区切りの文字として貼れる。 */
export function copyTable(rows: (string | number)[][]): void {
  const table = document.createElement('table');
  for (const r of rows) {
    const tr = table.insertRow();
    for (const v of r) {
      const td = tr.insertCell();
      td.textContent = String(v);
      // 品番の先頭の 0 が消えないよう、数量以外は文字として貼る
      if (typeof v === 'string') td.setAttribute('style', "mso-number-format:'\\@'");
    }
  }
  const plain = rows.map((r) => r.map((v) => String(v).replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\r\n');
  const fill = (e: ClipboardEvent): void => {
    e.preventDefault();
    e.stopImmediatePropagation();
    e.clipboardData?.setData('text/plain', plain);
    e.clipboardData?.setData('text/html', table.outerHTML);
  };
  addEventListener('copy', fill, { capture: true, once: true });
  const ok = document.execCommand('copy');
  removeEventListener('copy', fill, { capture: true });
  if (!ok) throw new Error('コピーできませんでした。「Excel に保存」を使ってください');
}
