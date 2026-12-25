/** Rust 側（crates/core/src/model.rs）と同じ形のデータ。長さは mm、Y が上、Z が手前。 */
export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
export type Contours = [number, number][][];

export interface Part {
  id: string; name: string; kind: string;
  params: Record<string, number>;
  contours: Contours;
  pos: Vec3; rot: Quat; color: string;
  restsOn: string | null; group: string | null;
  hidden: boolean; sample: boolean;
  /** 使用資材なら、その情報。製品（包む中身）は null。 */
  material: Material | null;
}
/** 使用資材として数えるための情報 */
export interface Material { code: string; unit: string; note: string }
/** 図に描かない資材 */
export interface Extra { id: string; name: string; size: string; count: number; material: Material; sample: boolean }
/** 登録した資材。shape がないものは、一覧にだけ載せる。 */
export interface LibraryItem extends Material {
  id: string; name: string; size: string;
  shape: Pick<Part, 'kind' | 'params' | 'contours' | 'rot' | 'color'> | null;
  /** いくつかの部品のまとまり（手作りの台など） */
  set?: { parts: Part[]; deck: Deck | null } | null;
}
export interface BomLine extends Material { key: string; name: string; size: string; count: number; total: number; parts: string[]; extras: string[]; wraps: string[]; finishes: string[] }
export interface Bom { lines: BomLine[]; quantity: number; warnings: string[]; hidden: number }
export interface Wrap {
  id: string; name: string;
  /** 包む相手。部品か、別の包紙 */
  targets: string[];
  axis: 'auto' | 'x' | 'y' | 'z';
  thickness: number; gsm: number; overlap: number; turns: number; fold: number; rollWidth: number;
  coverStart: boolean; coverEnd: boolean; bore: boolean;
  color: string; hidden: boolean; sample: boolean;
  /** 小分け包みのひとそろい（部品の group と同じ値） */
  set: string | null;
  reveal: Reveal;
  material: Material;
}
export type FaceState = 'show' | 'clear' | 'off';
/** 中身の見せ方。紙の必要寸法には影響しない。 */
export interface Reveal {
  mode: 'none' | 'corner' | 'faces' | 'peel' | 'lift'; amount: number;
  corner: 'front-right' | 'front-left' | 'back-right' | 'back-left'; faces: Record<string, FaceState>;
}
export interface Measure { id: string; a: Vec3; b: Vec3; sample: boolean }
export interface Project {
  version: number; name: string;
  meta: { author: string; drawingNo: string; note: string };
  parts: Part[]; wraps: Wrap[]; measures: Measure[];
  extras: Extra[];
  /** 梱包数 */
  quantity: number;
  /** 作業手順のうち、人が直したもの */
  steps: Step[];
  /** 手作りの台・蓋の組み方（部品とは group でつながる） */
  decks: Deck[];
  /** バンドと、かぶせるビニール */
  finishes: Finish[];
}
export interface DeckLayer {
  id: string; name: string; dir: 'x' | 'z'; count: number; width: number; height: number;
  section: 'box' | 'wedge'; top: number; span: number;
  /** 1 本ずつの幅（空なら width でそろえる） */
  widths: number[];
  groove: number; grooveDepth: number; grooveAt: boolean[]; grooveAuto: boolean;
}
/** 手作りの台・蓋。組み立ての計算は Rust（deck.rs）が行う。 */
export interface Deck {
  id: string; name: string; form: 'rect' | 'octagon'; width: number; depth: number; corner: number; ends: 'bias' | 'square';
  layers: DeckLayer[]; place: 'under' | 'top'; asOne: boolean; material: Material; sample: boolean;
}
export interface DeckPreset { id: string; icon: string; summary: string; deck: Deck }
export interface Finish {
  id: string; name: string; kind: 'band' | 'cover' | 'label'; scope: 'all' | 'load' | 'pick'; targets: string[];
  way: 'over' | 'girth' | 'bore'; dir: 'x' | 'z' | 'both'; count: number; margin: number; places: number[]; groove: boolean; each: boolean; angle: number;
  width: number; thickness: number; overlap: number; ease: number; hem: 'load' | 'floor' | 'height'; hemAt: number;
  text: string; height: number; faces: LabelFace[]; spot: [number, number];
  color: string; hidden: boolean; sample: boolean; material: Material;
}
export type LabelFace = 'front' | 'right' | 'back' | 'left' | 'top';
export interface FinishResult {
  decals: { positions: number[]; uvs: number[]; indices: number[] }[];
  mesh: MeshData; pieces: { size: string; count: number }[]; notes: string[]; warnings: string[]; room: number; places: number[]; grooves: number; used: string[]; fix: '' | 'lid' | 'align' }
/** 人が直した手順。text が空なら割り出した文、members が空なら人が足した手順。 */
export interface Step { id: string; members: string[]; text: string; note: string; sample: boolean }
/** 画面と手順書に出す手順 */
export interface StepView extends Step { auto: string; uses: string[]; needs: string[] }

export interface ParamDef {
  key: string; label: string; unit: string; default: number; min: number; max: number; integer: boolean; hint: string; choices: string[];
}
export interface Kind { kind: string; label: string; icon: string; params: ParamDef[] }
export interface Preset {
  id: string; label: string; icon: string; shelf: string; kind: string; params: Record<string, number>;
  color: string; lay: boolean; under: boolean; over: boolean; material: Material | null; summary: string;
}
export interface SampleInfo { id: string; purpose: string; title: string; summary: string; icon: string }
export interface Catalog { kinds: Kind[]; presets: Preset[]; samples: SampleInfo[]; decks: DeckPreset[]; finishes: Finish[] }

export interface MeshData { positions: number[]; indices: number[]; edges: number[]; min: Vec3; max: Vec3 }
export interface Sheet { name: string; length: number; width: number; count: number; strips: number; basis: string }
export interface WrapInfo {
  axis: 'x' | 'y' | 'z'; endLabels: [string, string]; boreReason: string | null;
  sheets: Sheet[]; areaM2: number; rollLengthM: number; massKg: number; warnings: string[];
  faces: string[]; revealBlocked: boolean;
}

export type DrawItem =
  | { t: 'line'; c: string; p: [number, number, number, number] }
  | { t: 'text'; x: number; y: number; s: string; size: number; anchor: string; bold: boolean; rot: number }
  | { t: 'circle'; x: number; y: number; r: number; c: string }
  | { t: 'arrow'; p: [number, number, number, number, number, number] }
  | { t: 'image'; x: number; y: number; w: number; h: number; step: string | null };
export interface Page { width: number; height: number; items: DrawItem[] }
export interface Drawing { pages: Page[]; warnings: string[] }
export interface DrawingOptions { paper: 'A4' | 'A3'; style: 'drawing' | 'picture' | 'steps'; materials: boolean; showWrap: boolean; hiddenLines: boolean; reveal: boolean; date: string }

export const FILE_VERSION = 7;
export const emptyProject = (): Project => ({
  version: FILE_VERSION, name: '無題', meta: { author: '', drawingNo: '', note: '' }, parts: [], wraps: [], measures: [], extras: [], quantity: 1, steps: [], decks: [], finishes: [],
});
/** 今日の日付（例 2026-01-05） */
export const today = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const newId = (): string => crypto.randomUUID().slice(0, 13);
