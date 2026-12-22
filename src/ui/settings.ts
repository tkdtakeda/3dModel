/** 表示の設定。文字と余白を一体で 3 段階に切り替える（基本設計 1-9）。 */
import type { Panel } from '../app/context';
import { h } from './dom';
import { Segment } from './fields';

type Density = 'compact' | 'standard' | 'comfortable';

export function applySavedDensity(): Density {
  const v = localStorage.getItem('density');
  const d: Density = v === 'compact' || v === 'comfortable' ? v : 'standard';
  document.documentElement.dataset.density = d;
  return d;
}

export function settingsPanel(): Panel {
  const seg = new Segment<Density>('文字と余白', [{ value: 'compact', label: 'コンパクト' }, { value: 'standard', label: '標準' }, { value: 'comfortable', label: 'ゆったり' }], (v) => {
    localStorage.setItem('density', v);
    applySavedDensity();
  });
  seg.set(applySavedDensity());
  return { id: 'settings', icon: 'fa-sliders', label: '表示', title: '表示の設定', el: h('div', {}, seg.el, h('p', { class: 'tip' }, '設定はこの PC に保存され、次回も同じ表示になります。')) };
}
