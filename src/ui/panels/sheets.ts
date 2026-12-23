/** 必要な紙の寸法と合計の表示 */
import type { Sheet, WrapInfo } from '../../core/types';
import { h, icon, mm } from '../dom';

export interface Pack { title: string; info: WrapInfo; times: number }

/** 足りなくならないよう 1 mm 単位に切り上げる（計算の誤差までは切り上げない） */
const up = (v: number): string => mm(Math.ceil(v - 1e-6));
const row = (s: Sheet, times: number): HTMLElement => h('details', { class: 'sheet' },
  h('summary', {}, h('span', {}, s.name), h('b', {}, `${up(s.length)} × ${up(s.width)}`), h('small', {}, `mm × ${s.count * s.strips * times} 枚`)),
  h('p', {}, s.basis), s.strips > 1 ? h('p', {}, `幅が紙に入らないため ${s.strips} 枚を継ぎます`) : null);

const total = (label: string, v: string, unit: string): HTMLElement => h('div', {}, h('small', {}, label), h('b', {}, v), h('small', {}, unit));
const sum = (packs: Pack[], key: 'areaM2' | 'rollLengthM' | 'massKg'): number => packs.reduce((n, p) => n + p.info[key] * p.times, 0);
const totals = (packs: Pack[]): HTMLElement => h('div', { class: 'totals' },
  total('面積', sum(packs, 'areaM2').toFixed(2), 'm²'), total('巻き出す長さ', sum(packs, 'rollLengthM').toFixed(1), 'm'), total('重さ', sum(packs, 'massKg').toFixed(2), 'kg'));

/** `mine`：いま開いている包紙（小分けなら寸法の種類ごと）、`all`：プロジェクト全部 */
export function resultRows(mine: Pack[], all: Pack[]): HTMLElement[] {
  const warnings = [...new Set(mine.flatMap((p) => p.info.warnings))];
  const more = all.reduce((n, p) => n + p.times, 0) > mine.reduce((n, p) => n + p.times, 0);
  return [
    h('h3', {}, '必要な紙'),
    ...mine.flatMap((p) => [p.title ? h('p', { class: 'pack-title' }, p.title) : null, ...p.info.sheets.map((s) => row(s, p.times))]).filter((e) => e !== null),
    totals(mine),
    more ? h('div', { class: 'all-totals' }, h('small', {}, '表示中のすべての紙の合計'), totals(all)) : null,
    ...warnings.map((w) => h('div', { class: 'note warn' }, icon('fa-triangle-exclamation'), h('span', {}, `注意：${w}`))),
  ].filter((e) => e !== null);
}
