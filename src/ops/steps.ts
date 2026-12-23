/** 作業手順の直し方。順番と文の割り出しは Rust（guide.rs）にあり、ここは人の変更だけを扱う。 */
import { newId, type Project, type Step, type StepView } from '../core/types';

export const titleOf = (s: StepView): string => s.text.trim() || s.auto;

/** 1 つでも直したら、今の並び全部を覚える（順番を保つため） */
export function saveSteps(p: Project, views: StepView[]): Project {
  const steps: Step[] = views.map(({ id, members, text, note, sample }) => ({ id, members, text, note, sample }));
  return { ...p, steps };
}

/** 前後に動かせない理由（動かせるなら null）。`by` は −1 か ＋1。 */
export function moveProblem(views: StepView[], i: number, by: -1 | 1): string | null {
  const me = views[i], other = views[i + by];
  if (!me || !other) return by < 0 ? 'いちばん前です' : 'いちばん後です';
  const [first, second] = by < 0 ? [other, me] : [me, other];
  return second.needs.includes(first.id) ? '中身がそろう前には包めません' : null;
}
export function moveStep(views: StepView[], i: number, by: -1 | 1): StepView[] {
  const out = [...views];
  [out[i], out[i + by]] = [out[i + by], out[i]];
  return out;
}
export const patchStep = (views: StepView[], id: string, patch: Partial<StepView>): StepView[] => views.map((s) => (s.id === id ? { ...s, ...patch } : s));

export function addStep(views: StepView[], after: number): { views: StepView[]; id: string } {
  const id = newId();
  const made: StepView = { id, members: [], auto: '', text: '新しい作業', note: '', sample: false, uses: [], needs: [] };
  return { views: [...views.slice(0, after + 1), made, ...views.slice(after + 1)], id };
}

/** その手順まで進んだときに見えるものと、その手順で加えたもの */
export function focusAt(views: StepView[], i: number): { shown: Set<string>; fresh: Set<string> } {
  return { shown: new Set(views.slice(0, i + 1).flatMap((s) => s.members)), fresh: new Set(views[i]?.members) };
}
