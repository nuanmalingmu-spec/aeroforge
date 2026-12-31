// Analysis mesh generation, quality inspection and STL/OBJ export.
// Editing shape (BodyModel) and analysis shape (AnalysisMesh) are kept
// separate: the analysis mesh resampled at a chosen density.

import {
  HALF_N,
  N_CTRL,
  RING_N,
  STATIONS,
  SUBDIV,
  computeFrame,
  getDims,
  ringHalfIndex,
  frameAtX,
  type BodyModel,
} from './body';
import { catmullRom, type Key } from './spline';

export type MeshLevel = 'coarse' | 'standard' | 'fine';

interface LevelCfg {
  label: string;
  rows: number;
  ringSub: number;
}

export const MESH_LEVELS: Record<MeshLevel, LevelCfg> = {
  coarse: { label: '粗い（高速）', rows: STATIONS, ringSub: SUBDIV },
  standard: { label: '標準', rows: 96, ringSub: 5 },
  fine: { label: '細かい', rows: 140, ringSub: 8 },
};

export interface AnalysisMesh {
  level: MeshLevel;
  rows: number;
  ringN: number;
  positions: Float32Array;
  indices: Uint32Array;
  normals: Float32Array;
  triangles: number;
  vertices: number;
}

export interface MeshReport {
  level: MeshLevel;
  levelLabel: string;
  rows: number;
  ringN: number;
  vertices: number;
  triangles: number;
  minAngle: number;
  maxAngle: number;
  avgAspect: number;
  maxAspect: number;
  maxSkew: number;
  degenerate: number;
  nonManifoldEdges: number;
  boundaryEdges: number;
  watertight: boolean;
  euler: number;
  volume: number;
  surfaceArea: number;
  frontalArea: number;
}

function sampleHalfN(ctrl: { z: number; y: number }[], ringSub: number): { z: number; y: number }[] {
  const out: { z: number; y: number }[] = [];
  for (let k = 0; k < N_CTRL - 1; k++) {
    const p0 = ctrl[Math.max(0, k - 1)];
    const p1 = ctrl[k];
    const p2 = ctrl[k + 1];
    const p3 = ctrl[Math.min(N_CTRL - 1, k + 2)];
    for (let s = 0; s < ringSub; s++) {
      const t = s / ringSub;
      const [z, y] = catmullRom(p0.z, p0.y, p1.z, p1.y, p2.z, p2.y, p3.z, p3.y, t);
      out.push({ z: Math.max(0, z), y });
    }
  }
  out.push({ z: Math.max(0, ctrl[N_CTRL - 1].z), y: ctrl[N_CTRL - 1].y });
  return out;
}

/** Resample the body surface at the given analysis density. */
export function buildAnalysisMesh(model: BodyModel, level: MeshLevel): AnalysisMesh {
  const cfg = MESH_LEVELS[level];
  const rows = cfg.rows;
  const halfN = (N_CTRL - 1) * cfg.ringSub + 1;
  const ringN = halfN * 2 - 2;
  const { L, L2 } = model.dims;
  const positions = new Float32Array((rows * ringN + 2) * 3);
  const rowFrames = [];
  for (let i = 0; i < rows; i++) {
    const x = -L2 + (i / (rows - 1)) * L;
    const fr = frameAtX(model, x);
    rowFrames.push(fr);
    const half = sampleHalfN(fr.ctrl, cfg.ringSub);
    for (let r = 0; r < ringN; r++) {
      let j: number;
      let sign: number;
      if (r < halfN) {
        j = r;
        sign = 1;
      } else {
        j = 2 * halfN - 2 - r;
        sign = -1;
      }
      const vi = i * ringN + r;
      positions[vi * 3] = x;
      positions[vi * 3 + 1] = half[j].y;
      positions[vi * 3 + 2] = half[j].z * sign;
    }
  }
  const cR = rows * ringN;
  const cF = cR + 1;
  const f0 = rowFrames[0];
  const f1 = rowFrames[rows - 1];
  positions[cR * 3] = -L2;
  positions[cR * 3 + 1] = (f0.yb + f0.yt) * 0.5;
  positions[cF * 3] = L2;
  positions[cF * 3 + 1] = (f1.yb + f1.yt) * 0.5;

  const idx: number[] = [];
  for (let i = 0; i < rows - 1; i++) {
    for (let r = 0; r < ringN; r++) {
      const r2 = (r + 1) % ringN;
      const A = i * ringN + r;
      const B = i * ringN + r2;
      const C = (i + 1) * ringN + r2;
      const D = (i + 1) * ringN + r;
      idx.push(A, C, B, A, D, C);
    }
  }
  const last = (rows - 1) * ringN;
  for (let r = 0; r < ringN; r++) {
    const r2 = (r + 1) % ringN;
    idx.push(cF, last + r2, last + r);
    idx.push(cR, r, r2);
  }
  const indices = new Uint32Array(idx);
  // Winding check via signed volume (should match the body model).
  let vol = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
    vol +=
      (positions[a] * (positions[b + 1] * positions[c + 2] - positions[b + 2] * positions[c + 1]) +
        positions[a + 1] * (positions[b + 2] * positions[c] - positions[b] * positions[c + 2]) +
        positions[a + 2] * (positions[b] * positions[c + 1] - positions[b + 1] * positions[c])) /
      6;
  }
  if (vol < 0) {
    for (let t = 0; t < indices.length; t += 3) {
      const tmp = indices[t + 1];
      indices[t + 1] = indices[t + 2];
      indices[t + 2] = tmp;
    }
  }
  const normals = computeVertexNormals(positions, indices);
  return {
    level,
    rows,
    ringN,
    positions,
    indices,
    normals,
    triangles: indices.length / 3,
    vertices: positions.length / 3,
  };
}

export function computeVertexNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const n = new Float32Array(positions.length);
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    // area-weighted accumulation
    for (const base of [a, b, c]) {
      n[base] += nx;
      n[base + 1] += ny;
      n[base + 2] += nz;
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const len = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= len;
    n[i + 1] /= len;
    n[i + 2] /= len;
  }
  return n;
}

/** Quality inspection of a triangle mesh. */
export function inspectMesh(mesh: AnalysisMesh): MeshReport {
  const { positions: P, indices: I, vertices, triangles } = mesh;
  let minAngle = 180, maxAngle = 0, sumAspect = 0, maxAspect = 0, maxSkew = 0, degenerate = 0;
  let area = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const lAB = Math.hypot(P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]);
    const lBC = Math.hypot(P[c] - P[b], P[c + 1] - P[b + 1], P[c + 2] - P[b + 2]);
    const lCA = Math.hypot(P[a] - P[c], P[a + 1] - P[c + 1], P[a + 2] - P[c + 2]);
    if (lAB < 1e-9 || lBC < 1e-9 || lCA < 1e-9) {
      degenerate++;
      continue;
    }
    const angA = (Math.acos(clampCos((lAB * lAB + lCA * lCA - lBC * lBC) / (2 * lAB * lCA))) * 180) / Math.PI;
    const angB = (Math.acos(clampCos((lAB * lAB + lBC * lBC - lCA * lCA) / (2 * lAB * lBC))) * 180) / Math.PI;
    const angC = 180 - angA - angB;
    const mn = Math.min(angA, angB, angC);
    const mx = Math.max(angA, angB, angC);
    if (mn < 0.01) degenerate++;
    if (mn < minAngle) minAngle = mn;
    if (mx > maxAngle) maxAngle = mx;
    const lMax = Math.max(lAB, lBC, lCA);
    const lMin = Math.min(lAB, lBC, lCA);
    const aspect = lMax / lMin;
    sumAspect += aspect;
    if (aspect > maxAspect) maxAspect = aspect;
    const skew = Math.max((mx - 60) / 120, (60 - mn) / 120);
    if (skew > maxSkew) maxSkew = skew;
    // area
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    area += Math.hypot(nx, ny, nz) * 0.5;
  }
  // Edge manifold inspection.
  const edgeCount = new Map<number, number>();
  const V = vertices;
  for (let t = 0; t < I.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = I[t + k], b = I[t + ((k + 1) % 3)];
      const key = a < b ? a * V + b : b * V + a;
      edgeCount.set(key, (edgeCount.get(key) ?? 0) + 1);
    }
  }
  let nonManifold = 0, boundary = 0;
  for (const c of edgeCount.values()) {
    if (c > 2) nonManifold++;
    else if (c === 1) boundary++;
  }
  const E = edgeCount.size;
  const euler = V - E + triangles;

  // Projected areas via the divergence theorem on the closed surface.
  let frontal = 0, plan = 0, side = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    frontal += Math.abs(nx) * 0.5;
    plan += Math.abs(ny) * 0.5;
    side += Math.abs(nz) * 0.5;
  }
  let volume = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    volume +=
      (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) +
        P[a + 1] * (P[b + 2] * P[c] - P[b] * P[c + 2]) +
        P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) /
      6;
  }
  return {
    level: mesh.level,
    levelLabel: MESH_LEVELS[mesh.level].label,
    rows: mesh.rows,
    ringN: mesh.ringN,
    vertices,
    triangles,
    minAngle,
    maxAngle,
    avgAspect: sumAspect / Math.max(1, triangles),
    maxAspect,
    maxSkew,
    degenerate,
    nonManifoldEdges: nonManifold,
    boundaryEdges: boundary,
    watertight: nonManifold === 0 && boundary === 0,
    euler,
    volume: Math.abs(volume),
    surfaceArea: area,
    frontalArea: frontal * 0.5,
  };
}

const clampCos = (v: number) => (v < -1 ? -1 : v > 1 ? 1 : v);

/** Binary STL of the analysis mesh (millimetres, Z-up CAD convention? keep Y-up metres). */
export function exportBinarySTL(mesh: AnalysisMesh): Uint8Array {
  const tri = mesh.triangles;
  const buf = new ArrayBuffer(84 + tri * 50);
  const dv = new DataView(buf);
  const header = 'AeroForge binary STL (units: mm)';
  for (let i = 0; i < header.length && i < 80; i++) dv.setUint8(i, header.charCodeAt(i));
  dv.setUint32(80, tri, true);
  const P = mesh.positions;
  const I = mesh.indices;
  let o = 84;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    dv.setFloat32(o, nx, true);
    dv.setFloat32(o + 4, ny, true);
    dv.setFloat32(o + 8, nz, true);
    dv.setFloat32(o + 12, P[a] * 1000, true);
    dv.setFloat32(o + 16, P[a + 1] * 1000, true);
    dv.setFloat32(o + 20, P[a + 2] * 1000, true);
    dv.setFloat32(o + 24, P[b] * 1000, true);
    dv.setFloat32(o + 28, P[b + 1] * 1000, true);
    dv.setFloat32(o + 32, P[b + 2] * 1000, true);
    dv.setFloat32(o + 36, P[c] * 1000, true);
    dv.setFloat32(o + 40, P[c + 1] * 1000, true);
    dv.setFloat32(o + 44, P[c + 2] * 1000, true);
    dv.setUint16(o + 48, 0, true);
    o += 50;
  }
  return new Uint8Array(buf);
}

/** Wavefront OBJ text (units: mm). */
export function exportOBJ(mesh: AnalysisMesh): string {
  const lines: string[] = ['# AeroForge OBJ export (units: mm, Y-up)', '# vertices'];
  const P = mesh.positions;
  const N = mesh.normals;
  for (let i = 0; i < P.length; i += 3) {
    lines.push(`v ${(P[i] * 1000).toFixed(3)} ${(P[i + 1] * 1000).toFixed(3)} ${(P[i + 2] * 1000).toFixed(3)}`);
  }
  for (let i = 0; i < N.length; i += 3) {
    lines.push(`vn ${N[i].toFixed(5)} ${N[i + 1].toFixed(5)} ${N[i + 2].toFixed(5)}`);
  }
  const I = mesh.indices;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] + 1, b = I[t + 1] + 1, c = I[t + 2] + 1;
    lines.push(`f ${a}//${a} ${b}//${b} ${c}//${c}`);
  }
  return lines.join('\n');
}
