/** 動かしている部品を、近くの部品の中心や端へそろえる。 */
import type { Box } from '../core/geometry';

export interface SnapHit { shift: number; at: number; label: string }

/** 1 方向分の吸着。届く範囲になければ null。 */
export function snapAxis(me: Box, others: Box[], k: 0 | 2, reach: number): SnapHit | null {
  const mid = (b: Box): number => (b.min[k] + b.max[k]) / 2;
  let best: SnapHit | null = null;
  const consider = (mine: number, theirs: number, label: string, weight = 1): void => {
    const shift = theirs - mine;
    // 中心どうしを優先する（積むときに最もよく使うため）
    if (Math.abs(shift) <= reach && (!best || Math.abs(shift) * weight < Math.abs(best.shift) - 1e-9)) best = { shift, at: theirs, label };
  };
  for (const o of others) {
    consider(mid(me), mid(o), '中心', 0.5);
    consider(me.min[k], o.min[k], '端');
    consider(me.max[k], o.max[k], '端');
    consider(me.min[k], o.max[k], 'ぴったり');
    consider(me.max[k], o.min[k], 'ぴったり');
  }
  return best;
}
