/** 画面の部品に渡す道具一式。部品はここにあるものだけに頼る。 */
import type { Store } from '../core/store';
import type { Catalog } from '../core/types';
import type { Toasts } from '../ui/toast';
import type { Annotations } from '../view3d/annotations';
import type { Interaction } from '../view3d/interaction';
import type { FinishLayer, WrapLayer } from '../view3d/layers';
import type { Stage } from '../view3d/scene';
import type { Actions } from './actions';
import type { Library } from './library';

export interface Context {
  store: Store; catalog: Catalog; stage: Stage; notes: Annotations; wraps: WrapLayer; finishes: FinishLayer;
  interaction: Interaction; toasts: Toasts; library: Library; actions: Actions;
}

/** 左のアイコン列から開くパネル。足すときは main.ts の一覧に加えるだけでよい。 */
export interface Panel { id: string; icon: string; label: string; title: string; el: HTMLElement; onOpen?: () => void; onClose?: () => void }
