// AeroForge body surface engine.
//
// The car body is a lofted surface: 60 cross-sections along X, each a closed
// spline ring described by 7 control points per half (mirrored). Global
// dimension parameters drive monotone cubic (PCHIP) master curves for the roof
// line, plan-view width and beltline; per-station control-point overrides
// enable direct manipulation in the viewport. Editing shape and analysis mesh
// are intentionally separated (analysis refines / voxelises this surface).

import { catmullRom, clamp, cleanKeys, lerp, pchip, smoothstep, type Key } from './spline';
import type { BodyParams, ControlPoint, SectionOverrides } from './types';

export const STATIONS = 60;
export const SUBDIV = 3;
export const N_CTRL = 7;
export const HALF_N = (N_CTRL - 1) * SUBDIV + 1; // 19
export const RING_N = HALF_N * 2 - 2; // 36

export const DEFAULT_PARAMS: BodyParams = {
  length: 4.5,
  width: 1.86,
  height: 1.38,
  wheelbase: 2.72,
  wheelRadius: 0.33,
  tireWidth: 0.25,
  groundClearance: 0.14,
  hoodHeight: 0.9,
  beltline: 0.95,
  trunkHeight: 0.99,
  noseHeight: 0.72,
  tailHeight: 0.9,
  roofFront: 0.1,
  roofRear: -0.62,
  tumblehome: 0.55,
  hoodCrown: 0.022,
  roofCrown: 0.045,
  archGap: 0.055,
};

export type ParamKey = keyof BodyParams;
export type ParamGroup = '主要寸法' | '曲面・断面' | '足回り';

export interface ParamMeta {
  key: ParamKey;
  label: string;
  group: ParamGroup;
  unit: 'mm' | '';
  /** Display scale: internal metres -> shown unit. */
  scale: number;
  min: number;
  max: number;
  step: number;
}

export const PARAM_META: ParamMeta[] = [
  { key: 'length', label: '全長', group: '主要寸法', unit: 'mm', scale: 1000, min: 3.4, max: 5.6, step: 0.01 },
  { key: 'width', label: '全幅', group: '主要寸法', unit: 'mm', scale: 1000, min: 1.55, max: 2.25, step: 0.01 },
  { key: 'height', label: '全高（ルーフ）', group: '主要寸法', unit: 'mm', scale: 1000, min: 1.12, max: 2.0, step: 0.01 },
  { key: 'wheelbase', label: 'ホイールベース', group: '主要寸法', unit: 'mm', scale: 1000, min: 2.0, max: 3.6, step: 0.01 },

  { key: 'hoodHeight', label: 'フード高', group: '曲面・断面', unit: 'mm', scale: 1000, min: 0.72, max: 1.25, step: 0.005 },
  { key: 'beltline', label: 'ベルトライン高', group: '曲面・断面', unit: 'mm', scale: 1000, min: 0.75, max: 1.35, step: 0.005 },
  { key: 'trunkHeight', label: 'トランク高', group: '曲面・断面', unit: 'mm', scale: 1000, min: 0.7, max: 1.35, step: 0.005 },
  { key: 'noseHeight', label: 'ノーズ高', group: '曲面・断面', unit: 'mm', scale: 1000, min: 0.45, max: 1.05, step: 0.005 },
  { key: 'tailHeight', label: 'テール高', group: '曲面・断面', unit: 'mm', scale: 1000, min: 0.6, max: 1.3, step: 0.005 },
  { key: 'roofFront', label: 'ルーフ前端 X', group: '曲面・断面', unit: 'mm', scale: 1000, min: -0.6, max: 0.95, step: 0.01 },
  { key: 'roofRear', label: 'ルーフ後端 X', group: '曲面・断面', unit: 'mm', scale: 1000, min: -1.6, max: 0.3, step: 0.01 },
  { key: 'tumblehome', label: 'テーパー（キャビン窄み）', group: '曲面・断面', unit: '', scale: 1, min: 0.15, max: 0.95, step: 0.01 },
  { key: 'hoodCrown', label: 'フードクラウン', group: '曲面・断面', unit: 'mm', scale: 1000, min: 0.0, max: 0.08, step: 0.001 },
  { key: 'roofCrown', label: 'ルーフクラウン', group: '曲面・断面', unit: 'mm', scale: 1000, min: 0.0, max: 0.1, step: 0.001 },

  { key: 'wheelRadius', label: 'タイヤ半径', group: '足回り', unit: 'mm', scale: 1000, min: 0.24, max: 0.48, step: 0.005 },
  { key: 'tireWidth', label: 'タイヤ幅', group: '足回り', unit: 'mm', scale: 1000, min: 0.16, max: 0.36, step: 0.005 },
  { key: 'groundClearance', label: '最低地上高', group: '足回り', unit: 'mm', scale: 1000, min: 0.09, max: 0.3, step: 0.005 },
  { key: 'archGap', label: 'ホイールアーチ余裕', group: '足回り', unit: 'mm', scale: 1000, min: 0.015, max: 0.15, step: 0.005 },
];

export interface BodyDims {
  L: number;
  L2: number;
  hwMax: number;
  axleF: number;
  axleR: number;
  wb: number;
  roofFront: number;
  roofRear: number;
  cabinFront: number;
  cabinRear: number;
}

export function getDims(p: BodyParams): BodyDims {
  const L = Math.max(2.8, p.length);
  const L2 = L / 2;
  const wb = clamp(p.wheelbase, 1.8, L - 1.0);
  const axleF = wb / 2;
  const axleR = -wb / 2;
  const roofRear = clamp(p.roofRear, -L2 + 0.95, L2 - 1.35);
  const roofFront = clamp(p.roofFront, roofRear + 0.45, L2 - 0.8);
  const cabinRear = Math.max(roofRear - 0.78, -L2 + 0.22);
  const cabinFront = Math.min(roofFront + 0.88, L2 - 0.45);
  return { L, L2, hwMax: p.width / 2, axleF, axleR, wb, roofFront, roofRear, cabinFront, cabinRear };
}

interface Curves {
  top: Key[];
  width: Key[];
  belt: Key[];
}

function buildCurves(p: BodyParams, d: BodyDims): Curves {
  const { L2, axleF, axleR, hwMax } = d;
  const top = cleanKeys([
    [-L2, p.tailHeight - 0.07],
    [-L2 + 0.09, p.tailHeight],
    [d.roofRear - 0.52, p.trunkHeight],
    [d.roofRear - 0.04, p.trunkHeight + 0.012],
    [d.roofRear + 0.09, p.height - 0.045],
    [d.roofRear + 0.42 * (d.roofFront - d.roofRear), p.height],
    [d.roofFront - 0.06, p.height - 0.022],
    [d.roofFront + 0.09, p.height - 0.095],
    [d.cabinFront - 0.26, p.hoodHeight + 0.075],
    [d.cabinFront + 0.04, p.hoodHeight + 0.02],
    [Math.min(axleF + 0.22, L2 - 0.75), p.hoodHeight],
    [L2 - 0.6, p.hoodHeight - 0.055],
    [L2 - 0.22, p.noseHeight + 0.045],
    [L2, p.noseHeight],
  ]);
  const width = cleanKeys(
    (
      [
        [-L2, 0.74],
        [-L2 + 0.1, 0.87],
        [-L2 + 0.35, 0.93],
        [axleR - 0.42, 0.955],
        [axleR - 0.14, 0.985],
        [axleR + 0.14, 0.985],
        [-L2 * 0.15, 1.0],
        [L2 * 0.18, 0.995],
        [axleF - 0.14, 0.972],
        [axleF + 0.14, 0.965],
        [L2 - 0.52, 0.895],
        [L2 - 0.14, 0.8],
        [L2, 0.66],
      ] as Key[]
    ).map(([x, f]) => [x, f * hwMax] as Key),
  );
  const belt = cleanKeys([
    [-L2, p.tailHeight - 0.16],
    [-L2 + 0.13, p.tailHeight - 0.045],
    [d.roofRear - 0.38, p.trunkHeight - 0.04],
    [d.roofRear - 0.03, p.beltline - 0.02],
    [d.roofRear + 0.4, p.beltline],
    [d.roofFront, p.beltline - 0.01],
    [d.cabinFront - 0.08, p.beltline - 0.045],
    [d.cabinFront + 0.2, p.hoodHeight - 0.055],
    [Math.min(axleF + 0.32, L2 - 0.5), p.hoodHeight - 0.075],
    [L2 - 0.36, p.noseHeight - 0.005],
    [L2, p.noseHeight - 0.16],
  ]);
  return { top, width, belt };
}

export interface Frame {
  x: number;
  yb: number;
  ys: number;
  yt: number;
  hw: number;
  hrw: number;
  crown: number;
  /** 0 = hood/trunk style section, 1 = full cabin section. */
  cabinT: number;
  ctrl: ControlPoint[];
}

export function computeFrame(
  p: BodyParams,
  d: BodyDims,
  curves: Curves,
  x: number,
  override?: (ControlPoint | null)[],
): Frame {
  const ytRaw = pchip(curves.top, x);
  const hw = Math.max(0.2, pchip(curves.width, x));
  let yb = p.groundClearance;
  const R = p.wheelRadius + p.archGap;
  for (const ax of [d.axleF, d.axleR]) {
    const dx = x - ax;
    if (Math.abs(dx) < R) {
      const lift = p.wheelRadius + Math.sqrt(Math.max(0, R * R - dx * dx));
      if (lift > yb) yb = lift;
    }
  }
  const yt = Math.max(ytRaw, yb + 0.035);
  let ys = pchip(curves.belt, x);
  ys = clamp(ys, yb + 0.018, yt - 0.015);
  const dy = yt - ys;
  const cabinT = smoothstep(0.045, 0.17, dy);
  const cabinHrw = clamp(hw - p.tumblehome * Math.max(0, dy - 0.03), hw * 0.46, hw * 0.9);
  const hrw = lerp(hw * 0.84, cabinHrw, cabinT);
  const crown = lerp(p.hoodCrown, p.roofCrown, cabinT);
  const ctrl: ControlPoint[] = [
    { z: 0, y: yb },
    { z: hw * 0.62, y: yb },
    { z: hw * 0.955, y: yb + (ys - yb) * 0.1 },
    { z: hw, y: yb + (ys - yb) * 0.55 },
    { z: hw, y: ys - (ys - yb) * 0.05 },
    { z: hrw, y: yt },
    { z: 0, y: yt + crown },
  ];
  if (override) {
    for (let k = 0; k < N_CTRL; k++) {
      const o = override[k];
      if (o) ctrl[k] = { z: Math.max(0, o.z), y: o.y };
    }
  }
  return { x, yb, ys, yt, hw, hrw, crown, cabinT, ctrl };
}

/** Sample the half-section spline (z >= 0) -> HALF_N points ordered bottom-centre → top-centre. */
export function sampleHalf(ctrl: ControlPoint[]): { z: number; y: number }[] {
  const out: { z: number; y: number }[] = [];
  for (let k = 0; k < N_CTRL - 1; k++) {
    const p0 = ctrl[Math.max(0, k - 1)];
    const p1 = ctrl[k];
    const p2 = ctrl[k + 1];
    const p3 = ctrl[Math.min(N_CTRL - 1, k + 2)];
    for (let s = 0; s < SUBDIV; s++) {
      const t = s / SUBDIV;
      const [z, y] = catmullRom(p0.z, p0.y, p1.z, p1.y, p2.z, p2.y, p3.z, p3.y, t);
      out.push({ z: Math.max(0, z), y });
    }
  }
  const last = ctrl[N_CTRL - 1];
  out.push({ z: Math.max(0, last.z), y: last.y });
  return out;
}

export interface BodyModel {
  params: BodyParams;
  dims: BodyDims;
  frames: Frame[];
  xs: Float64Array;
  /** Grid vertices are STATIONS * RING_N + 2 (two cap centres). */
  positions: Float32Array;
  indices: Uint32Array;
  uvs: Float32Array;
  vertexCount: number;
  triangleCount: number;
  /** Half-ring points per station: HALF_N * 2 floats (z, y). */
  halfPoints: Float32Array[];
  volume: number;
  surfaceArea: number;
  frontalArea: number;
  planArea: number;
  sideArea: number;
  bounds: { min: [number, number, number]; max: [number, number, number] };
}

export const gridVertex = (station: number, ring: number) => station * RING_N + ring;
/** Ring index of a mirrored half-ring point j (1 <= j <= HALF_N-2) is RING_N + (HALF_N - 2 - j). */
export function mirrorRingIndex(j: number): number {
  return RING_N + (HALF_N - 2 - j);
}

export function ringHalfIndex(r: number): { j: number; sign: number } {
  if (r < HALF_N) return { j: r, sign: 1 };
  // r = HALF_N .. RING_N-1 maps to j = HALF_N-2 down to 1, mirrored.
  return { j: 2 * HALF_N - 2 - r, sign: -1 };
}

export function buildBodyModel(params: BodyParams, overrides: SectionOverrides = {}): BodyModel {
  const dims = getDims(params);
  const curves = buildCurves(params, dims);
  const xs = new Float64Array(STATIONS);
  const frames: Frame[] = [];
  const halfPoints: Float32Array[] = [];
  for (let i = 0; i < STATIONS; i++) {
    const x = -dims.L2 + (i / (STATIONS - 1)) * dims.L;
    xs[i] = x;
    const fr = computeFrame(params, dims, curves, x, overrides[i]);
    frames.push(fr);
    const half = sampleHalf(fr.ctrl);
    const arr = new Float32Array(HALF_N * 2);
    for (let j = 0; j < HALF_N; j++) {
      arr[j * 2] = half[j].z;
      arr[j * 2 + 1] = half[j].y;
    }
    halfPoints.push(arr);
  }
  const vTotal = STATIONS * RING_N + 2;
  const positions = new Float32Array(vTotal * 3);
  const uvs = new Float32Array(vTotal * 2);
  for (let i = 0; i < STATIONS; i++) {
    const arr = halfPoints[i];
    for (let r = 0; r < RING_N; r++) {
      const { j, sign } = ringHalfIndex(r);
      const z = arr[j * 2] * sign;
      const y = arr[j * 2 + 1];
      const vi = i * RING_N + r;
      positions[vi * 3] = xs[i];
      positions[vi * 3 + 1] = y;
      positions[vi * 3 + 2] = z;
      uvs[vi * 2] = i / (STATIONS - 1);
      uvs[vi * 2 + 1] = r / (RING_N - 1);
    }
  }
  const cR = STATIONS * RING_N;
  const cF = cR + 1;
  const f0 = frames[0];
  const f1 = frames[STATIONS - 1];
  positions[cR * 3] = xs[0];
  positions[cR * 3 + 1] = (f0.yb + f0.yt) * 0.5;
  positions[cR * 3 + 2] = 0;
  positions[cF * 3] = xs[STATIONS - 1];
  positions[cF * 3 + 1] = (f1.yb + f1.yt) * 0.5;
  positions[cF * 3 + 2] = 0;

  const idx: number[] = [];
  for (let i = 0; i < STATIONS - 1; i++) {
    for (let r = 0; r < RING_N; r++) {
      const r2 = (r + 1) % RING_N;
      const A = i * RING_N + r;
      const B = i * RING_N + r2;
      const C = (i + 1) * RING_N + r2;
      const D = (i + 1) * RING_N + r;
      idx.push(A, C, B, A, D, C);
    }
  }
  const last = (STATIONS - 1) * RING_N;
  for (let r = 0; r < RING_N; r++) {
    const r2 = (r + 1) % RING_N;
    idx.push(cF, last + r2, last + r); // front cap (+X)
    idx.push(cR, r, r2); // rear cap (-X)
  }
  const indices = new Uint32Array(idx);

  const metrics = computeMeshMetrics(positions, indices);
  if (metrics.volume < 0) {
    for (let t = 0; t < indices.length; t += 3) {
      const tmp = indices[t + 1];
      indices[t + 1] = indices[t + 2];
      indices[t + 2] = tmp;
    }
    const m2 = computeMeshMetrics(positions, indices);
    Object.assign(metrics, m2);
  }

  const bounds = {
    min: [Infinity, Infinity, Infinity] as [number, number, number],
    max: [-Infinity, -Infinity, -Infinity] as [number, number, number],
  };
  for (let v = 0; v < vTotal; v++) {
    for (let a = 0; a < 3; a++) {
      const val = positions[v * 3 + a];
      if (val < bounds.min[a]) bounds.min[a] = val;
      if (val > bounds.max[a]) bounds.max[a] = val;
    }
  }

  return {
    params,
    dims,
    frames,
    xs,
    positions,
    indices,
    uvs,
    vertexCount: vTotal,
    triangleCount: indices.length / 3,
    halfPoints,
    volume: metrics.volume,
    surfaceArea: metrics.surfaceArea,
    frontalArea: metrics.frontalArea,
    planArea: metrics.planArea,
    sideArea: metrics.sideArea,
    bounds,
  };
}

export interface MeshMetrics {
  volume: number;
  surfaceArea: number;
  /** Projected area seen from the front (+X). */
  frontalArea: number;
  planArea: number;
  sideArea: number;
}

export function computeMeshMetrics(positions: Float32Array, indices: Uint32Array): MeshMetrics {
  let vol = 0;
  let area = 0;
  let frontal = 0;
  let plan = 0;
  let side = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3;
    const b = indices[t + 1] * 3;
    const c = indices[t + 2] * 3;
    const ax = positions[a], ay = positions[a + 1], az = positions[a + 2];
    const bx = positions[b], by = positions[b + 1], bz = positions[b + 2];
    const cx = positions[c], cy = positions[c + 1], cz = positions[c + 2];
    vol += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const mag = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (mag < 1e-12) continue;
    area += mag * 0.5;
    frontal += Math.abs(nx) * 0.5;
    plan += Math.abs(ny) * 0.5;
    side += Math.abs(nz) * 0.5;
  }
  // Σ area·|cos| counts front + back faces of a closed surface, so the projected
  // area is half of it.
  return { volume: vol, surfaceArea: area, frontalArea: frontal * 0.5, planArea: plan * 0.5, sideArea: side * 0.5 };
}

/** Interpolated frame at an arbitrary x — used to attach parts to the surface. */
export function frameAtX(model: BodyModel, x: number): Frame {
  const { xs, frames } = model;
  const L2 = model.dims.L2;
  const t = clamp(((x + L2) / model.dims.L) * (STATIONS - 1), 0, STATIONS - 1);
  const i0 = Math.min(STATIONS - 2, Math.floor(t));
  const f = t - i0;
  const a = frames[i0];
  const b = frames[i0 + 1];
  const ctrl: ControlPoint[] = a.ctrl.map((c, k) => ({ z: lerp(c.z, b.ctrl[k].z, f), y: lerp(c.y, b.ctrl[k].y, f) }));
  void xs;
  return {
    x,
    yb: lerp(a.yb, b.yb, f),
    ys: lerp(a.ys, b.ys, f),
    yt: lerp(a.yt, b.yt, f),
    hw: lerp(a.hw, b.hw, f),
    hrw: lerp(a.hrw, b.hrw, f),
    crown: lerp(a.crown, b.crown, f),
    cabinT: lerp(a.cabinT, b.cabinT, f),
    ctrl,
  };
}

/** Point-in-polygon (z,y) test against the body cross-section at station frame. */
export function pointInSection(fr: Frame, z: number, y: number): boolean {
  const half = sampleHalf(fr.ctrl);
  // Build closed ring array.
  const ringZ: number[] = [];
  const ringY: number[] = [];
  for (let j = 0; j < HALF_N; j++) {
    ringZ.push(half[j].z);
    ringY.push(half[j].y);
  }
  for (let j = HALF_N - 2; j >= 1; j--) {
    ringZ.push(-half[j].z);
    ringY.push(half[j].y);
  }
  const az = Math.abs(z);
  let inside = false;
  const n = ringZ.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const zi = ringZ[i], yi = ringY[i], zj = ringZ[j], yj = ringY[j];
    if (yi > y !== yj > y && az < ((zj - zi) * (y - yi)) / (yj - yi) + zi) inside = !inside;
  }
  return inside;
}
