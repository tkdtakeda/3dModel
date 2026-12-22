/** 画面上の知らせ。取り消せる操作には「元に戻す」を付ける。 */
import { h, icon } from './dom';

export type Tone = 'ok' | 'info' | 'warn' | 'error';
const ICONS: Record<Tone, string> = { ok: 'fa-circle-check', info: 'fa-circle-info', warn: 'fa-triangle-exclamation', error: 'fa-circle-xmark' };
const HEADS: Record<Tone, string> = { ok: '', info: '', warn: '注意：', error: 'できませんでした：' };

export class Toasts {
  private readonly el = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
  constructor(host: HTMLElement) { host.append(this.el); }

  /** 見せるのは最新の 1 件だけ。戻り値を呼ぶと消える。 */
  show(tone: Tone, text: string, action?: { label: string; run: () => void }): () => void {
    this.el.replaceChildren();
    const close = (): void => t.remove();
    const t = h('div', { class: `toast ${tone}` }, icon(ICONS[tone]), h('span', {}, HEADS[tone] + text),
      action ? h('button', { type: 'button', class: 'btn-link', onclick: () => { close(); action.run(); } }, action.label) : null,
      h('button', { type: 'button', class: 'icon-btn small', 'aria-label': '閉じる', onclick: close }, icon('fa-xmark')));
    this.el.append(t);
    if (tone !== 'error') setTimeout(close, action || tone === 'warn' ? 8000 : 4000);
    return close;
  }
}
