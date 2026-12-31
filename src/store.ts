import { create } from 'zustand';
import { DEFAULT_PARAMS, buildBodyModel, PARAM_META, type BodyModel, type ParamKey } from './core/body';
import { DEFAULT_MATERIALS } from './core/materials';
import { defaultPartStates, diagnoseParts, getAeroBoxes, PART_META_MAP, type Diagnostic } from './core/parts';
import { BODY_PRESETS } from './core/presets';
import { buildAnalysisMesh, inspectMesh, type AnalysisMesh, type MeshLevel, type MeshReport } from './core/mesh';
import { CFD_PRESETS, buildCfdDomain, runLbm, type CfdResult, type CfdSettings } from './core/solvers/cfd';
import { solveThermal, type ThermalResult, type ThermalSettings } from './core/solvers/thermal';
import { LOAD_CASE_INFO, solveStructural, type FrameMaterialId, type LoadCase, type StructuralResult } from './core/solvers/structural';
import { digestParams, type BodyParams, type ControlPoint, type MaterialDef, type PartId, type Project, type RunKind, type RunRecord } from './core/types';

export type BottomTab = 'cfd' | 'thermal' | 'structural' | 'mesh' | 'compare';
export type LeftTab = 'body' | 'parts' | 'materials';
export interface Selection {
  type: 'part' | 'cp' | 'material' | 'none';
  partId?: PartId;
  cp?: { station: number; ctrl: number };
  materialId?: string;
}

interface DesignDoc {
  name: string;
  params: BodyParams;
  overrides: Record<number, (ControlPoint | null)[]>;
  parts: Record<string, { id: string; enabled: boolean; materialId?: string }>;
  materials: MaterialDef[];
  bodyMaterialId: string;
}

export interface LogEntry {
  time: number;
  kind: 'info' | 'warn' | 'error' | 'ok';
  text: string;
}

export interface AnalysisState {
  cfdSettings: CfdSettings;
  thermalSettings: ThermalSettings;
  structSettings: { loadCase: LoadCase; material: FrameMaterialId };
  meshLevel: MeshLevel;
}

interface StoreState {
  // design document
  name: string;
  params: BodyParams;
  overrides: Record<number, (ControlPoint | null)[]>;
  parts: Record<string, { id: string; enabled: boolean; materialId?: string }>;
  materials: MaterialDef[];
  bodyMaterialId: string;
  // history
  past: DesignDoc[];
  future: DesignDoc[];
  // ui
  selection: Selection;
  leftTab: LeftTab;
  bottomTab: BottomTab;
  bottomOpen: boolean;
  cpEditMode: boolean;
  showControls: boolean;
  showParts: boolean;
  /** Ghost the outer body shell so interior parts (seats, steering, dashboard…) are visible. */
  xray: boolean;
  // results
  model: BodyModel;
  diagnostics: Diagnostic[];
  cfdResult: CfdResult | null;
  cfdBusy: boolean;
  cfdProgress: number;
  cfdDragNow: number;
  thermalResult: ThermalResult | null;
  structResult: StructuralResult | null;
  meshLevel: MeshLevel;
  analysisMesh: AnalysisMesh | null;
  meshReport: MeshReport | null;
  visits: { stations: number[]; ctrl: number | null };
  // settings
  cfdSettings: CfdSettings;
  thermalSettings: ThermalSettings;
  structSettings: { loadCase: LoadCase; material: FrameMaterialId };
  // history of runs
  runs: RunRecord[];
  logs: LogEntry[];
  // undo/redo/version counter
  version: number;

  // actions
  _commit: (partial: Partial<DesignDoc>, pushHistory?: boolean) => void;
  beginInteraction: () => void;
  log: (kind: LogEntry['kind'], text: string) => void;
  clearLogs: () => void;
  setParam: (key: ParamKey, value: number, commit?: boolean) => void;
  applyPreset: (id: string) => void;
  resetBody: () => void;
  setOverride: (station: number, ctrl: number, pt: ControlPoint | null, push?: boolean) => void;
  clearStationOverrides: (station: number) => void;
  clearAllOverrides: () => void;
  togglePart: (id: PartId) => void;
  setPartMaterial: (id: PartId, materialId: string | undefined) => void;
  setBodyMaterial: (id: string) => void;
  addMaterial: () => void;
  updateMaterial: (id: string, patch: Partial<MaterialDef>) => void;
  deleteMaterial: (id: string) => void;
  select: (sel: Selection) => void;
  setLeftTab: (t: LeftTab) => void;
  setBottomTab: (t: BottomTab) => void;
  setBottomOpen: (open: boolean) => void;
  setCpEditMode: (v: boolean) => void;
  setShowControls: (v: boolean) => void;
  setShowParts: (v: boolean) => void;
  setXray: (v: boolean) => void;
  setCfdSettings: (patch: Partial<CfdSettings>) => void;
  setThermalSettings: (patch: Partial<ThermalSettings>) => void;
  setStructSettings: (patch: Partial<{ loadCase: LoadCase; material: FrameMaterialId }>) => void;
  setActiveStation: (station: number | null) => void;
  setActiveCtrl: (ctrl: number | null) => void;
  undo: () => void;
  redo: () => void;
  newProject: () => void;
  loadProject: (p: Project) => void;
  exportProject: () => Project;
  runCfd: () => Promise<void>;
  cancelCfd: () => void;
  runThermal: () => void;
  runStructural: () => void;
  runMesh: (level?: MeshLevel) => void;
  addRun: (kind: RunKind, label: string, metrics: Record<string, number>, meta?: Record<string, string | number>) => void;
}

const LS_KEY = 'aeroforge.project.v1';

function defaultDoc(): DesignDoc {
  return {
    name: '新規プロジェクト',
    params: { ...DEFAULT_PARAMS },
    overrides: {},
    parts: defaultPartStates(),
    materials: DEFAULT_MATERIALS.map((m) => ({ ...m })),
    bodyMaterialId: 'paint_blue',
  };
}

export function computeDiagnostics(params: BodyParams, overrides: Record<number, (ControlPoint | null)[]>, parts: Record<string, { id: string; enabled: boolean; materialId?: string }>): { model: BodyModel; diagnostics: Diagnostic[] } {
  const model = buildBodyModel(params, overrides);
  const diags = diagnoseParts(model, DEFAULT_MATERIALS, parts);
  // Geometry sanity checks.
  const { dims, bounds, frames } = model;
  const roofH = bounds.max[1];
  if (Math.abs(roofH - params.height) > 0.09) {
    diags.push({ partId: 'body', level: 'warn', message: `ルーフ高さが指定値とずれています（指定 ${(params.height * 1000).toFixed(0)} mm / 実測 ${(roofH * 1000).toFixed(0)} mm）。寸法の整合を確認してください` });
  }
  if (dims.roofFront - dims.roofRear < 0.6) {
    diags.push({ partId: 'body', level: 'warn', message: 'ルーフ前後が近すぎます。キャビンが成立しません' });
  }
  if (dims.axleF > dims.L2 - 0.35 || dims.axleR < -dims.L2 + 0.35) {
    diags.push({ partId: 'body', level: 'error', message: 'ホイールベースが全長に対して長すぎます' });
  }
  // Non-monotonic or collapsed section check.
  let collapsed = 0;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (f.yt - f.yb < 0.03) collapsed++;
  }
  if (collapsed > 0) {
    diags.push({ partId: 'body', level: 'error', message: `断面が潰れているステーションが ${collapsed} 個あります（ルーフ高・ベルトライン・地上高を確認）` });
  }
  return { model, diagnostics: diags };
}

export function defaultAnalysis(): AnalysisState {
  return {
    cfdSettings: { preset: 'coarse', speedKmh: 100 },
    thermalSettings: { engineLoad: 1, coolantFlow: 1, fanOn: true, ambientC: 25 },
    structSettings: { loadCase: 'torsion', material: 'steel' },
    meshLevel: 'standard',
  };
}

export const useStore = create<StoreState>((set, get) => ({
  ...defaultDoc(),
  past: [],
  future: [],
  selection: { type: 'none' },
  leftTab: 'body',
  bottomTab: 'cfd',
  bottomOpen: true,
  cpEditMode: true,
  showControls: true,
  showParts: true,
  xray: false,
  model: buildBodyModel(DEFAULT_PARAMS),
  diagnostics: [],
  cfdResult: null,
  cfdBusy: false,
  cfdProgress: 0,
  cfdDragNow: 0,
  thermalResult: null,
  structResult: null,
  meshLevel: 'standard',
  analysisMesh: null,
  meshReport: null,
  visits: { stations: [], ctrl: null },
  cfdSettings: { preset: 'coarse', speedKmh: 100 },
  thermalSettings: { engineLoad: 1, coolantFlow: 1, fanOn: true, ambientC: 25 },
  structSettings: { loadCase: 'torsion', material: 'steel' },
  runs: [],
  logs: [],
  version: 0,

  log(kind, text) {
    set((s) => ({ logs: [...s.logs.slice(-120), { time: Date.now(), kind, text }] }));
  },
  beginInteraction() {
    const s = get();
    const doc: DesignDoc = { name: s.name, params: s.params, overrides: s.overrides, parts: s.parts, materials: s.materials, bodyMaterialId: s.bodyMaterialId };
    set({ past: [...s.past.slice(-49), doc], future: [] });
  },
  clearLogs() {
    set({ logs: [] });
  },

  _commit(partial: Partial<DesignDoc>, pushHistory = true) {
    const s = get();
    const doc: DesignDoc = {
      name: s.name,
      params: s.params,
      overrides: s.overrides,
      parts: s.parts,
      materials: s.materials,
      bodyMaterialId: s.bodyMaterialId,
    };
    const past = pushHistory ? [...s.past.slice(-49), doc] : s.past;
    const next: Partial<DesignDoc> = { ...doc, ...partial };
    const { model, diagnostics } = computeDiagnostics(next.params!, next.overrides!, next.parts!);
    // Invalidate results that depend on the geometry when the shape changed.
    const geometryChanged = JSON.stringify(next.params) !== JSON.stringify(s.params) || JSON.stringify(next.overrides) !== JSON.stringify(s.overrides);
    const partsChanged = JSON.stringify(next.parts) !== JSON.stringify(s.parts);
    set({
      ...next,
      past,
      future: [],
      model,
      diagnostics,
      version: s.version + 1,
      ...(geometryChanged ? { cfdResult: null, thermalResult: null, structResult: null, meshReport: null } : {}),
      ...(partsChanged ? { cfdResult: null, thermalResult: null } : {}),
    } as Partial<StoreState>);
  },

  setParam(key, value, commit = true) {
    const meta = PARAM_META.find((m) => m.key === key);
    if (meta) value = Math.min(meta.max, Math.max(meta.min, value));
    const s = get();
    if (s.params[key] === value) return;
    const params = { ...s.params, [key]: value };
    // Wheelbase must stay within the overall length.
    if (key === 'length' && params.wheelbase > params.length - 1.0) params.wheelbase = Math.round((params.length - 1.0) * 1000) / 1000;
    if (key === 'wheelbase' && params.wheelbase > params.length - 1.0) params.wheelbase = Math.max(2.0, params.length - 1.0);
    // Direct-edit overrides for the affected controls would fight the slider; clear them on slider edit so the slider wins.
    const overrides = key === 'tumblehome' || key === 'hoodCrown' || key === 'roofCrown' ? s.overrides : {};
    get()._commit({ params, overrides } as Partial<DesignDoc>, commit);
  },
  applyPreset(id) {
    const preset = BODY_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    get()._commit({ params: { ...preset.params }, overrides: {} });
    get().log('info', `プリセット「${preset.name}」を適用`);
  },
  resetBody() {
    get()._commit({ params: { ...DEFAULT_PARAMS }, overrides: {} });
    get().log('info', '車体寸法を基準値にリセット');
  },
  setOverride(station, ctrl, pt, push = true) {
    const s = get();
    const cur = s.overrides[station] ? s.overrides[station].slice() : new Array(7).fill(null);
    while (cur.length < 7) cur.push(null);
    cur[ctrl] = pt;
    const overrides = { ...s.overrides, [station]: cur };
    get()._commit({ overrides } as Partial<DesignDoc>, push);
  },
  clearStationOverrides(station) {
    const s = get();
    const overrides = { ...s.overrides };
    delete overrides[station];
    get()._commit({ overrides } as Partial<DesignDoc>);
  },
  clearAllOverrides() {
    get()._commit({ overrides: {} } as Partial<DesignDoc>);
    get().log('info', '制御点の上書きをすべて解除');
  },
  togglePart(id) {
    const s = get();
    const cur = s.parts[id] ?? { id, enabled: false };
    const enabling = !cur.enabled;
    get()._commit({ parts: { ...s.parts, [id]: { ...cur, enabled: enabling } } });
    // Turning on an interior part makes the shell see-through so the change is visible.
    if (enabling && PART_META_MAP[id]?.group === '内装' && !get().xray) set({ xray: true });
  },
  setPartMaterial(id, materialId) {
    const s = get();
    const cur = s.parts[id] ?? { id, enabled: true };
    const next = { ...s.parts, [id]: { ...cur, materialId } };
    if (materialId === undefined) delete (next[id] as { materialId?: string }).materialId;
    get()._commit({ parts: next });
  },
  setBodyMaterial(id) {
    get()._commit({ bodyMaterialId: id });
  },
  addMaterial() {
    const s = get();
    const id = `custom_${Date.now().toString(36)}`;
    const m: MaterialDef = { id, name: 'カスタム素材', baseColor: '#7a8a99', metalness: 0.5, roughness: 0.4, opacity: 1, transparent: false, density: 1500, conductivity: 10 };
    get()._commit({ materials: [...s.materials, m] });
    set({ selection: { type: 'material', materialId: id } });
    get().log('info', 'カスタム素材を追加');
  },
  updateMaterial(id, patch) {
    const s = get();
    get()._commit({ materials: s.materials.map((m) => (m.id === id ? { ...m, ...patch } : m)) });
  },
  deleteMaterial(id) {
    const s = get();
    if (s.materials.length <= 2) {
      get().log('warn', '素材はこれ以上削除できません');
      return;
    }
    const fallback = s.materials.find((m) => m.id !== id)!.id;
    const parts: DesignDoc['parts'] = {};
    for (const [k, v] of Object.entries(s.parts)) parts[k] = v.materialId === id ? { id: v.id, enabled: v.enabled } : v;
    get()._commit({ materials: s.materials.filter((m) => m.id !== id), parts, bodyMaterialId: s.bodyMaterialId === id ? fallback : s.bodyMaterialId });
  },
  select(sel) {
    // Selecting an interior part automatically ghosts the body so it can be seen.
    if (sel.type === 'part' && sel.partId && PART_META_MAP[sel.partId]?.group === '内装') set({ selection: sel, xray: true });
    else set({ selection: sel });
  },
  setLeftTab(t) {
    set({ leftTab: t });
  },
  setBottomTab(t) {
    set({ bottomTab: t, bottomOpen: true });
  },
  setBottomOpen(open) {
    set({ bottomOpen: open });
  },
  setCpEditMode(v) {
    set({ cpEditMode: v });
  },
  setShowControls(v) {
    set({ showControls: v });
  },
  setShowParts(v) {
    set({ showParts: v });
  },
  setXray(v) {
    set({ xray: v });
  },
  setCfdSettings(patch) {
    set((s) => ({ cfdSettings: { ...s.cfdSettings, ...patch }, cfdResult: null }));
  },
  setThermalSettings(patch) {
    set((s) => ({ thermalSettings: { ...s.thermalSettings, ...patch } }));
  },
  setStructSettings(patch) {
    set((s) => ({ structSettings: { ...s.structSettings, ...patch } }));
  },
  setActiveStation(station) {
    set((s) => ({ visits: { stations: station === null ? s.visits.stations : [station], ctrl: s.visits.ctrl } }));
  },
  setActiveCtrl(ctrl) {
    set((s) => ({ visits: { stations: s.visits.stations, ctrl } }));
  },
  undo() {
    const s = get();
    if (!s.past.length) return;
    const prev = s.past[s.past.length - 1];
    const cur: DesignDoc = { name: s.name, params: s.params, overrides: s.overrides, parts: s.parts, materials: s.materials, bodyMaterialId: s.bodyMaterialId };
    const { model, diagnostics } = computeDiagnostics(prev.params, prev.overrides, prev.parts);
    set({ ...prev, past: s.past.slice(0, -1), future: [cur, ...s.future].slice(0, 50), model, diagnostics, version: s.version + 1, cfdResult: null, thermalResult: null, structResult: null, meshReport: null } as Partial<StoreState>);
  },
  redo() {
    const s = get();
    if (!s.future.length) return;
    const next = s.future[0];
    const cur: DesignDoc = { name: s.name, params: s.params, overrides: s.overrides, parts: s.parts, materials: s.materials, bodyMaterialId: s.bodyMaterialId };
    const { model, diagnostics } = computeDiagnostics(next.params, next.overrides, next.parts);
    set({ ...next, past: [...s.past, cur].slice(-50), future: s.future.slice(1), model, diagnostics, version: s.version + 1, cfdResult: null, thermalResult: null, structResult: null, meshReport: null } as Partial<StoreState>);
  },
  newProject() {
    const d = defaultDoc();
    const { model, diagnostics } = computeDiagnostics(d.params, d.overrides, d.parts);
    set({ ...d, past: [], future: [], runs: [], cfdResult: null, thermalResult: null, structResult: null, meshReport: null, model, diagnostics, version: get().version + 1, selection: { type: 'none' } } as Partial<StoreState>);
    get().log('info', '新規プロジェクトを作成');
  },
  loadProject(p) {
    const doc: DesignDoc = {
      name: p.name || '読み込みプロジェクト',
      params: { ...DEFAULT_PARAMS, ...p.params },
      overrides: p.overrides ?? {},
      parts: { ...defaultPartStates(), ...(p.parts ?? {}) },
      materials: p.materials?.length ? p.materials : DEFAULT_MATERIALS.map((m) => ({ ...m })),
      bodyMaterialId: p.bodyMaterialId || 'paint_blue',
    };
    const { model, diagnostics } = computeDiagnostics(doc.params, doc.overrides, doc.parts);
    set({ ...doc, past: [], future: [], runs: p.runs ?? [], model, diagnostics, version: get().version + 1, cfdResult: null, thermalResult: null, structResult: null, meshReport: null, cfdBusy: false } as Partial<StoreState>);
    get().log('ok', `プロジェクト「${doc.name}」を読み込みました`);
  },
  exportProject() {
    const s = get();
    const proj: Project = {
      format: 'aeroforge-project',
      version: 1,
      name: s.name,
      params: s.params,
      overrides: s.overrides,
      parts: s.parts,
      materials: s.materials,
      bodyMaterialId: s.bodyMaterialId,
      runs: s.runs,
      notes: `digest ${digestParams(s.params, s.overrides)}`,
    };
    return proj;
  },
  runCfd: async () => {
    const s = get();
    if (s.cfdBusy) return;
    const settings = s.cfdSettings;
    const solidAtStart = JSON.stringify(s.parts);
    const paramsAtStart = JSON.stringify(s.params);
    const overridesAtStart = JSON.stringify(s.overrides);
    const preset = CFD_PRESETS[settings.preset];
    set({ cfdBusy: true, cfdProgress: 0, cfdDragNow: 0, bottomTab: 'cfd', bottomOpen: true });
    get().log('info', `CFD 解析を開始（${preset.label} / ${settings.speedKmh} km/h / ボクセル ${(preset.h * 1000).toFixed(0)} mm / ${preset.steps} ステップ）`);
    const t0 = performance.now();
    try {
      const partsSnapshot = s.parts;
      const domain = buildCfdDomain(s.model, partsSnapshot, settings, getAeroBoxes(s.model, partsSnapshot));
      const bodyPositions = s.model.positions.slice();
      // Run in a worker for responsiveness; fall back to the main thread if workers are unavailable.
      let result: CfdResult;
      if (typeof Worker !== 'undefined') {
        result = await new Promise<CfdResult>((resolve, reject) => {
          const worker = new Worker(new URL('./workers/cfd.worker.ts', import.meta.url), { type: 'module' });
          worker.onmessage = (ev: MessageEvent) => {
            const msg = ev.data as { type: string; frac?: number; dragN?: number; result?: CfdResult; message?: string };
            if (msg.type === 'progress') set({ cfdProgress: msg.frac ?? 0, cfdDragNow: msg.dragN ?? 0 });
            else if (msg.type === 'done' && msg.result) {
              worker.terminate();
              resolve(msg.result);
            } else if (msg.type === 'error') {
              worker.terminate();
              reject(new Error(msg.message || 'worker error'));
            }
          };
          worker.onerror = (e) => {
            worker.terminate();
            reject(new Error(e.message || 'worker failed'));
          };
          worker.postMessage({ type: 'run', domain, bodyPositions });
        });
      } else {
        result = runLbm(domain, bodyPositions, (frac, dragN) => set({ cfdProgress: frac, cfdDragNow: dragN }));
      }
      const cur = get();
      // Discard the result if the design changed while the solver was running.
      const stale = JSON.stringify(cur.params) !== paramsAtStart || JSON.stringify(cur.overrides) !== overridesAtStart || JSON.stringify(cur.parts) !== solidAtStart;
      if (stale) {
        get().log('warn', '解析中に設計が変更されたため、CFD 結果は破棄しました');
        set({ cfdBusy: false });
        return;
      }
      const m = result.metrics;
      const secs = ((performance.now() - t0) / 1000).toFixed(1);
      set({ cfdResult: result, cfdBusy: false, cfdProgress: 1, bottomTab: 'cfd' });
      get().log('ok', `CFD 完了（${secs} 秒）: Cd=${m.cd.toFixed(3)} Cl=${m.cl.toFixed(3)} 抗力=${m.dragN.toFixed(0)} N`);
      if (!m.converged) get().log('warn', `CFD は収束判定に達しませんでした（変動 ${m.dragVariationPct.toFixed(1)}%）。メッシュを確認してください`);
      get().addRun('cfd', `CFD ${preset.label} ${settings.speedKmh}km/h`, {
        cd: m.cd, cl: m.cl, cdA: m.cdA, dragN: m.dragN, liftN: m.liftN, powerKw: m.powerKw, frontalArea: m.frontalArea, latticeRe: m.latticeRe, voxelSizeMm: m.voxelSizeMm,
      }, { preset: settings.preset, speedKmh: settings.speedKmh, grid: `${m.nx}x${m.ny}x${m.nz}`, steps: m.steps });
    } catch (e) {
      set({ cfdBusy: false });
      const msg = e instanceof Error ? e.message : String(e);
      if (!/cancel/i.test(msg)) {
        get().log('error', `CFD エラー: ${msg}`);
      } else {
        get().log('info', 'CFD 解析をキャンセルしました');
      }
    }
  },
  cancelCfd() {
    // The worker is terminated by the caller via window event; here we just clear busy.
    const s = get();
    if (s.cfdBusy) {
      set({ cfdBusy: false, cfdProgress: 0 });
      window.dispatchEvent(new CustomEvent('aeroforge-cancel-cfd'));
    }
  },
  runThermal: () => {
    const s = get();
    const t0 = performance.now();
    try {
      const res = solveThermal(s.model, s.parts, s.thermalSettings);
      const m = res.metrics;
      const secs = ((performance.now() - t0) / 1000).toFixed(2);
      set({ thermalResult: res, bottomTab: 'thermal' });
      get().log(m.healthOk ? 'ok' : 'warn', `熱解析完了（${secs} 秒）: 最高 ${m.tMaxC.toFixed(1)} ℃ (${m.tMaxRegion}) / エンジン平均 ${m.tEngineC.toFixed(1)} ℃ / ラジエター放熱 ${m.qRadiatorW.toFixed(0)} W`);
      get().addRun('thermal', `熱解析 負荷${s.thermalSettings.engineLoad.toFixed(1)} ファン${s.thermalSettings.fanOn ? 'ON' : 'OFF'}`, {
        tMaxC: m.tMaxC, tEngineC: m.tEngineC, tExhaustC: m.tExhaustC, tRadiatorC: m.tRadiatorC, tBatteryC: m.tBatteryC, qEngineW: m.qEngineW, qRadiatorW: m.qRadiatorW, advectiveOutW: m.advectiveOutW, heatOutW: m.heatOutW,
      }, { ambientC: s.thermalSettings.ambientC, load: s.thermalSettings.engineLoad, fan: s.thermalSettings.fanOn ? 'on' : 'off' });
    } catch (e) {
      get().log('error', `熱解析エラー: ${e instanceof Error ? e.message : String(e)}`);
    }
  },
  runStructural: () => {
    const s = get();
    const t0 = performance.now();
    try {
      const res = solveStructural(s.model, s.parts, s.structSettings);
      const m = res.metrics;
      const secs = ((performance.now() - t0) / 1000).toFixed(2);
      set({ structResult: res, bottomTab: 'structural' });
      const info = LOAD_CASE_INFO[s.structSettings.loadCase];
      get().log('ok', `構造解析（${info.label}）完了（${secs} 秒）: 最大応力 ${m.maxStressMPa.toFixed(1)} MPa / 安全率 ${m.minSafetyFactor.toFixed(2)} / ${m.stiffnessLabel} ${m.stiffnessValue.toFixed(0)} ${m.stiffnessUnit}`);
      get().addRun('structural', `構造 ${info.label}`, {
        maxStressMPa: m.maxStressMPa, minSafetyFactor: m.minSafetyFactor, maxDispMm: m.maxDispMm, stiffnessValue: m.stiffnessValue, torsionalStiffnessNmPerDeg: m.torsionalStiffnessNmPerDeg, bendingStiffnessNPerMm: m.bendingStiffnessNPerMm, frameMassKg: m.frameMassKg,
      }, { loadCase: s.structSettings.loadCase, material: s.structSettings.material });
    } catch (e) {
      get().log('error', `構造解析エラー: ${e instanceof Error ? e.message : String(e)}`);
    }
  },
  runMesh: (level) => {
    const s = get();
    const lv = level ?? s.meshLevel;
    try {
      const t0 = performance.now();
      const mesh = buildAnalysisMesh(s.model, lv);
      const report = inspectMesh(mesh);
      set({ analysisMesh: mesh, meshReport: report, meshLevel: lv, bottomTab: 'mesh', bottomOpen: true });
      const secs = ((performance.now() - t0) / 1000).toFixed(2);
      get().log(report.watertight && report.degenerate === 0 ? 'ok' : 'warn', `解析メッシュ生成（${report.levelLabel}）: ${report.vertices} 節点 / ${report.triangles} 三角形 / 最小角 ${report.minAngle.toFixed(1)}° / 最大アスペクト比 ${report.maxAspect.toFixed(1)} / 水密 ${report.watertight ? 'OK' : 'NG'}（${secs} 秒）`);
      get().addRun('mesh', `メッシュ ${report.levelLabel}`, {
        vertices: report.vertices, triangles: report.triangles, minAngle: report.minAngle, maxAspect: report.maxAspect, maxSkew: report.maxSkew, degenerate: report.degenerate, nonManifoldEdges: report.nonManifoldEdges, boundaryEdges: report.boundaryEdges, volume: report.volume, surfaceArea: report.surfaceArea, frontalArea: report.frontalArea,
      }, { level: lv, watertight: report.watertight ? 1 : 0 });
    } catch (e) {
      get().log('error', `メッシュ生成エラー: ${e instanceof Error ? e.message : String(e)}`);
    }
  },
  addRun(kind, label, metrics, meta = {}) {
    const s = get();
    const rec: RunRecord = {
      id: `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      kind,
      label,
      timestamp: Date.now(),
      metrics,
      meta,
      paramsDigest: digestParams(s.params, s.overrides),
    };
    set({ runs: [...s.runs, rec].slice(-80) });
  },
}));

// Keep localStorage backup of the latest project (best-effort).
useStore.subscribe((s, prev) => {
  if (s.version !== prev.version) {
    try {
      const proj = useStore.getState().exportProject();
      localStorage.setItem(LS_KEY, JSON.stringify(proj));
    } catch {
      /* ignore quota errors */
    }
  }
});

if (typeof window !== 'undefined') (window as unknown as { __afStore?: unknown }).__afStore = useStore;

export function loadSavedProject(): Project | null {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Project;
    if (p && p.format === 'aeroforge-project') return p;
  } catch {
    /* ignore */
  }
  return null;
}

export { PART_META_MAP, BODY_PRESETS };
