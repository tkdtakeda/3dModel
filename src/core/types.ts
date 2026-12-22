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
}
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
}

export interface ParamDef {
  key: string; label: string; unit: string; default: number; min: number; max: number; integer: boolean; hint: string;
}
export interface Kind { kind: string; label: string; icon: string; params: ParamDef[] }
export interface Preset {
  id: string; label: string; icon: string; shelf: string; kind: string; params: Record<string, number>;
  color: string; lay: boolean; under: boolean; summary: string;
}
export interface SampleInfo { id: string; purpose: string; title: string; summary: string; icon: string }
export interface Catalog { kinds: Kind[]; presets: Preset[]; samples: SampleInfo[] }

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
  | { t: 'arrow'; p: [number, number, number, number, number, number] };
export interface Drawing { width: number; height: number; scaleText: string; items: DrawItem[]; warnings: string[] }
export interface DrawingOptions { paper: 'A4' | 'A3'; showWrap: boolean; hiddenLines: boolean; reveal: boolean; date: string }

export const FILE_VERSION = 1;
export const emptyProject = (): Project => ({
  version: FILE_VERSION, name: '無題', meta: { author: '', drawingNo: '', note: '' }, parts: [], wraps: [], measures: [],
});
export const newId = (): string => crypto.randomUUID().slice(0, 13);
