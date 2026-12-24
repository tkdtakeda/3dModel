/** 選んだ物を、間に角棒をはさんで積む入力 */
import type { Context } from '../app/context';
import { place } from '../core/geometry';
import type { Part } from '../core/types';
import { MAX_TIERS, type TierSpec } from '../ops/arrange';
import { partById } from '../ops/parts';
import { button, h, mm } from './dom';
import { NumberField, Segment } from './fields';
import type { Form } from './packform';

export function tierForm(c: Context, part: Part): Form {
  const s: TierSpec = { tiers: 2, bars: 3, width: 45, height: 45, dir: 'z' };
  const num = (key: 'tiers' | 'bars' | 'width' | 'height', label: string, unit: string, min: number, max: number): NumberField =>
    new NumberField({ key: `tier-${key}`, label, unit, min, max, integer: key === 'tiers' || key === 'bars', hint: key === 'bars' ? '0 で、はさまず積む' : '', onInput: (v) => { s[key] = v; update(); } });
  const f = { tiers: num('tiers', '全部の段数', '段', 2, MAX_TIERS), bars: num('bars', '角棒（1 段の間）', '本', 0, 20), width: num('width', '角棒の幅', 'mm', 1, 1000), height: num('height', '角棒の高さ', 'mm', 1, 1000) };
  const dir = new Segment<'x' | 'z'>('角棒の向き', [{ value: 'z', label: '前後' }, { value: 'x', label: '左右' }], (v) => { s.dir = v; });
  const preview = h('p', { class: 'tip', 'aria-live': 'polite' });
  const go = button('積む', 'fa-bars-staggered', () => void c.actions.stackTiers(part.id, { ...s }), 'btn wide');
  const update = (): void => {
    const q = partById(c.store.project, part.id);
    if (!q) return;
    for (const k of ['tiers', 'bars', 'width', 'height'] as const) f[k].set(s[k]);
    dir.set(s.dir);
    f.width.el.hidden = f.height.el.hidden = dir.el.hidden = s.bars === 0;
    const b = place(q);
    preview.textContent = `積んだ高さ ${mm((b.max[1] - b.min[1]) * s.tiers + (s.bars ? s.height : 0) * (s.tiers - 1))} mm`;
  };
  return { el: h('div', {}, h('div', { class: 'grid2' }, f.tiers.el, f.bars.el, f.width.el, f.height.el), dir.el, preview, go), update };
}
