// AeroForge structural solver — 3D frame FEM (Euler–Bernoulli beam elements,
// 6 DOF per node) on a body-in-white style frame derived from the body
// dimensions. Load cases: torsion, bending, frontal. Outputs nodal
// displacement, element stress, torsional / bending stiffness and mass.

import { frameAtX, type BodyModel } from '../body';
import type { PartState } from '../types';

export type FrameMaterialId = 'steel' | 'aluminum' | 'carbon';
export type LoadCase = 'torsion' | 'bending' | 'frontal';

export interface StructuralSettings {
  loadCase: LoadCase;
  material: FrameMaterialId;
}

export const FRAME_MATERIALS: Record<FrameMaterialId, { name: string; E: number; nu: number; yieldStress: number; rho: number; gauge: number; note: string }> = {
  steel: { name: '高張力鋼 (590MPa級)', E: 210e9, nu: 0.3, yieldStress: 350e6, rho: 7850, gauge: 1.0, note: '基準の鋼製モノコックフレーム' },
  aluminum: { name: 'アルミ合金 (6061-T6)', E: 69e9, nu: 0.33, yieldStress: 240e6, rho: 2700, gauge: 1.4, note: '軽量だが剛性は低下（板厚増しで補償）' },
  carbon: { name: 'CFRP モノコック相当', E: 95e9, nu: 0.3, yieldStress: 520e6, rho: 1550, gauge: 1.6, note: '高比剛性・高比強度（等価板厚で近似）' },
};

export const LOAD_CASE_INFO: Record<LoadCase, { label: string; desc: string }> = {
  torsion: { label: 'ねじり', desc: '後部固定・前部ストラットタワーに左右逆向きの上下荷重（±1000 N）→ ねじり剛性 (Nm/deg)' },
  bending: { label: '曲げ', desc: '前後サスペンション点支持・中央（Bピラー下部）に左右 2000 N の下向き荷重 → 曲げ剛性 (N/mm)' },
  frontal: { label: '前面衝突', desc: '後部固定・前部レール/タワーに合計 16 kN の後ろ向き荷重 → 最大応力・安全率' },
};

export interface StructuralMetrics {
  maxStressMPa: number;
  minSafetyFactor: number;
  maxDispMm: number;
  stiffnessValue: number;
  stiffnessUnit: string;
  stiffnessLabel: string;
  torsionalStiffnessNmPerDeg: number;
  bendingStiffnessNPerMm: number;
  frameMassKg: number;
  totalLoadN: number;
  torqueNm: number;
  nodes: number;
  elements: number;
}

export interface StructuralMember {
  n1: number;
  n2: number;
  section: string;
  stressMPa: number;
  utilization: number;
}

export interface StructuralResult {
  nodes: Float32Array;
  disp: Float32Array;
  members: StructuralMember[];
  metrics: StructuralMetrics;
  settings: StructuralSettings;
  deformScale: number;
}

interface Section {
  w: number;
  h: number;
  t: number;
}

const SECTIONS: Record<string, Section> = {
  rocker: { w: 0.1, h: 0.16, t: 0.003 },
  pillar: { w: 0.06, h: 0.1, t: 0.0022 },
  rail: { w: 0.05, h: 0.07, t: 0.002 },
  cross: { w: 0.06, h: 0.09, t: 0.002 },
  brace: { w: 0.045, h: 0.045, t: 0.0035 },
};

interface FrameElement {
  n1: number;
  n2: number;
  secName: string;
}

function buildFrame(model: BodyModel): { nodes: number[][]; elements: FrameElement[]; roles: Record<string, number>; } {
  const { dims, params } = model;
  const L2 = dims.L2;
  const hw = dims.hwMax;
  const nodes: number[][] = [];
  const map = new Map<string, number>();
  const node = (x: number, y: number, z: number): number => {
    const key = `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
    const ex = map.get(key);
    if (ex !== undefined) return ex;
    const id = nodes.length;
    nodes.push([x, y, z]);
    map.set(key, id);
    return id;
  };
  const elements: FrameElement[] = [];
  const add = (a: number, b: number, secName: string) => {
    if (a !== b) elements.push({ n1: a, n2: b, secName });
  };
  const roles: Record<string, number> = {};

  const floorY = params.groundClearance + 0.2;
  const sillZ = hw * 0.84;
  const lowerXs = [-L2 + 0.22, dims.axleR, (dims.axleR + dims.axleF) * 0.5, dims.axleF, L2 - 0.22];
  const lowerL: number[] = [], lowerR: number[] = [];
  for (const x of lowerXs) {
    lowerL.push(node(x, floorY, -sillZ));
    lowerR.push(node(x, floorY, sillZ));
  }
  roles.lowerRearL = lowerL[0];
  roles.lowerRearR = lowerR[0];
  roles.lowerMidL = lowerL[2];
  roles.lowerMidR = lowerR[2];
  roles.lowerFrontL = lowerL[4];
  roles.lowerFrontR = lowerR[4];

  const towerZ = hw * 0.7;
  const fTowerL = node(dims.axleF, Math.max(floorY + 0.3, params.hoodHeight - 0.1), -towerZ);
  const fTowerR = node(dims.axleF, Math.max(floorY + 0.3, params.hoodHeight - 0.1), towerZ);
  const rTowerL = node(dims.axleR, Math.max(floorY + 0.28, params.trunkHeight - 0.09), -hw * 0.73);
  const rTowerR = node(dims.axleR, Math.max(floorY + 0.28, params.trunkHeight - 0.09), hw * 0.73);
  roles.fTowerL = fTowerL;
  roles.fTowerR = fTowerR;
  roles.rTowerL = rTowerL;
  roles.rTowerR = rTowerR;

  const cowlX = Math.min(L2 - 0.55, dims.cabinFront - 0.05);
  const cowlY = Math.min(params.height - 0.2, params.hoodHeight + 0.02);
  const cowlL = node(cowlX, cowlY, -hw * 0.76);
  const cowlR = node(cowlX, cowlY, hw * 0.76);

  const roofY = params.height - 0.05;
  const roofZ = Math.max(0.34, frameAtX(model, (dims.roofFront + dims.roofRear) * 0.5).hrw);
  const rfL = node(dims.roofFront, roofY, -roofZ);
  const rfR = node(dims.roofFront, roofY, roofZ);
  const btL = node((dims.roofFront + dims.roofRear) * 0.5, roofY - 0.005, -roofZ);
  const btR = node((dims.roofFront + dims.roofRear) * 0.5, roofY - 0.005, roofZ);
  const rrL = node(dims.roofRear, roofY, -roofZ);
  const rrR = node(dims.roofRear, roofY, roofZ);

  // Rockers & floor cross members.
  for (let i = 0; i < lowerXs.length - 1; i++) {
    add(lowerL[i], lowerL[i + 1], 'rocker');
    add(lowerR[i], lowerR[i + 1], 'rocker');
  }
  for (let i = 0; i < lowerXs.length; i++) add(lowerL[i], lowerR[i], 'cross');
  // Strut towers.
  add(fTowerL, fTowerR, 'brace');
  add(rTowerL, rTowerR, 'brace');
  add(fTowerL, lowerL[3], 'pillar');
  add(fTowerR, lowerR[3], 'pillar');
  add(rTowerL, lowerL[1], 'pillar');
  add(rTowerR, lowerR[1], 'pillar');
  add(fTowerL, cowlL, 'brace');
  add(fTowerR, cowlR, 'brace');
  add(cowlL, cowlR, 'cross');
  // Greenhouse.
  add(cowlL, rfL, 'pillar');
  add(cowlR, rfR, 'pillar');
  add(rfL, btL, 'rail');
  add(rfR, btR, 'rail');
  add(btL, rrL, 'rail');
  add(btR, rrR, 'rail');
  add(rfL, rfR, 'rail');
  add(btL, btR, 'cross');
  add(rrL, rrR, 'rail');
  add(rrL, rTowerL, 'pillar');
  add(rrR, rTowerR, 'pillar');
  add(btL, lowerL[2], 'pillar');
  add(btR, lowerR[2], 'pillar');

  return { nodes, elements, roles };
}

function sectionProps(sec: Section, gauge: number) {
  const t = sec.t * gauge;
  const w = Math.max(sec.w, t * 2.5);
  const h = Math.max(sec.h, t * 2.5);
  const wi = w - t, hi = h - t;
  const A = w * h - (w - 2 * t) * (h - 2 * t);
  const Iy = (h * w ** 3 - (h - 2 * t) * (w - 2 * t) ** 3) / 12;
  const Iz = (w * h ** 3 - (w - 2 * t) * (h - 2 * t) ** 3) / 12;
  const J = (2 * t * wi * wi * hi * hi) / (wi + hi);
  return { A, Iy, Iz, J, w, h, t };
}

function localStiffness(A: number, Iy: number, Iz: number, J: number, E: number, G: number, L: number): Float64Array {
  const k = new Float64Array(144);
  const set = (i: number, j: number, v: number) => {
    k[i * 12 + j] = v;
    k[j * 12 + i] = v;
  };
  set(0, 0, (E * A) / L);
  set(0, 6, (-E * A) / L);
  set(6, 6, (E * A) / L);
  set(3, 3, (G * J) / L);
  set(3, 9, (-G * J) / L);
  set(9, 9, (G * J) / L);
  // Bending about local z (v, θz).
  const ez = (E * Iz) / L ** 3;
  set(1, 1, 12 * ez);
  set(1, 5, 6 * ez * L);
  set(1, 7, -12 * ez);
  set(1, 11, 6 * ez * L);
  set(5, 5, 4 * ez * L * L);
  set(5, 7, -6 * ez * L);
  set(5, 11, 2 * ez * L * L);
  set(7, 7, 12 * ez);
  set(7, 11, -6 * ez * L);
  set(11, 11, 4 * ez * L * L);
  // Bending about local y (w, θy).
  const ey = (E * Iy) / L ** 3;
  set(2, 2, 12 * ey);
  set(2, 4, -6 * ey * L);
  set(2, 8, -12 * ey);
  set(2, 10, -6 * ey * L);
  set(4, 4, 4 * ey * L * L);
  set(4, 8, 6 * ey * L);
  set(4, 10, 2 * ey * L * L);
  set(8, 8, 12 * ey);
  set(8, 10, 6 * ey * L);
  set(10, 10, 4 * ey * L * L);
  return k;
}

/** Solve dense symmetric system with Gaussian elimination + partial pivoting (A is overwritten). */
function solveDense(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  for (let col = 0; col < n; col++) {
    let piv = col;
    let pv = Math.abs(A[col * n + col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(A[r * n + col]);
      if (v > pv) {
        pv = v;
        piv = r;
      }
    }
    if (pv < 1e-14) return null;
    if (piv !== col) {
      for (let c = col; c < n; c++) {
        const tmp = A[col * n + c];
        A[col * n + c] = A[piv * n + c];
        A[piv * n + c] = tmp;
      }
      const tb = b[col];
      b[col] = b[piv];
      b[piv] = tb;
    }
    const inv = 1 / A[col * n + col];
    for (let r = col + 1; r < n; r++) {
      const f = A[r * n + col] * inv;
      if (f === 0) continue;
      for (let c = col; c < n; c++) A[r * n + c] -= f * A[col * n + c];
      b[r] -= f * b[col];
    }
  }
  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let c = r + 1; c < n; c++) s -= A[r * n + c] * x[c];
    x[r] = s / A[r * n + r];
  }
  return x;
}

function solveOnce(model: BodyModel, parts: Record<string, PartState>, settings: StructuralSettings): StructuralResult {
  const mat = FRAME_MATERIALS[settings.material];
  const E = mat.E;
  const G = E / (2 * (1 + mat.nu));
  const frame = buildFrame(model);
  const { nodes, elements, roles } = frame;
  const nNodes = nodes.length;
  const ndof = nNodes * 6;
  const K = new Float64Array(ndof * ndof);
  const F = new Float64Array(ndof);
  const fixed = new Uint8Array(ndof);

  const elemData: { T: Float64Array; kLoc: Float64Array; props: ReturnType<typeof sectionProps>; L: number }[] = [];
  let frameMass = 0;

  for (const el of elements) {
    const p1 = nodes[el.n1];
    const p2 = nodes[el.n2];
    const dx = p2[0] - p1[0], dy = p2[1] - p1[1], dz = p2[2] - p1[2];
    const L = Math.hypot(dx, dy, dz);
    const d = [dx / L, dy / L, dz / L];
    // local z' = d × up (horizontal), local y' = z' × d
    let ez = [d[1] * 0 - d[2] * 1, d[2] * 0 - d[0] * 0, d[0] * 1 - d[1] * 0]; // d × (0,1,0)
    let ezLen = Math.hypot(ez[0], ez[1], ez[2]);
    if (ezLen < 1e-6) {
      // vertical member: use global X as reference
      ez = [d[1] * 0 - d[2] * 0, d[2] * 1 - d[0] * 0, d[0] * 0 - d[1] * 1]; // d × (1,0,0)
      ezLen = Math.hypot(ez[0], ez[1], ez[2]);
    }
    ez = [ez[0] / ezLen, ez[1] / ezLen, ez[2] / ezLen];
    const ey = [ez[1] * d[2] - ez[2] * d[1], ez[2] * d[0] - ez[0] * d[2], ez[0] * d[1] - ez[1] * d[0]];
    // R rows = [d; ey; ez]
    const R = [d, ey, ez];
    // T (12x12) block diagonal of R (4 blocks).
    const T = new Float64Array(144);
    for (let blk = 0; blk < 4; blk++) {
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) T[(blk * 3 + r) * 12 + (blk * 3 + c)] = R[r][c];
    }
    const props = sectionProps(SECTIONS[el.secName], mat.gauge);
    const kLoc = localStiffness(props.A, props.Iz, props.Iy, props.J, E, G, L);
    // kGlobal = T^T kLoc T  (T maps global -> local)
    const tmp = new Float64Array(144);
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) {
      let s = 0;
      for (let k = 0; k < 12; k++) s += T[k * 12 + i] * kLoc[k * 12 + j];
      tmp[i * 12 + j] = s;
    }
    const kG = new Float64Array(144);
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) {
      let s = 0;
      for (let k = 0; k < 12; k++) s += tmp[i * 12 + k] * T[k * 12 + j];
      kG[i * 12 + j] = s;
    }
    const dofs = [el.n1 * 6, el.n1 * 6 + 1, el.n1 * 6 + 2, el.n1 * 6 + 3, el.n1 * 6 + 4, el.n1 * 6 + 5, el.n2 * 6, el.n2 * 6 + 1, el.n2 * 6 + 2, el.n2 * 6 + 3, el.n2 * 6 + 4, el.n2 * 6 + 5];
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) K[dofs[i] * ndof + dofs[j]] += kG[i * 12 + j];
    frameMass += props.A * L * mat.rho;
    elemData.push({ T, kLoc, props, L });
  }
  // Heavy part masses add to frame mass estimate (battery, radiator).
  let payloadMass = 0;
  if (parts['battery']?.enabled) payloadMass += model.params.width * 0.68 * 1.95 * 0.095 * 2400 * 0.55;
  if (parts['radiator']?.enabled) payloadMass += 8;

  const fixAll = (nodeId: number) => {
    for (let d = 0; d < 6; d++) fixed[nodeId * 6 + d] = 1;
  };
  const fixDof = (nodeId: number, d: number) => {
    fixed[nodeId * 6 + d] = 1;
  };
  const trackZ = Math.abs(nodes[roles.fTowerR][2] - nodes[roles.fTowerL][2]);
  let totalLoad = 0;
  let torqueNm = 0;
  let stiffnessLabel = '';
  let stiffnessUnit = '';

  if (settings.loadCase === 'torsion') {
    fixAll(roles.rTowerL);
    fixAll(roles.rTowerR);
    fixAll(roles.lowerRearL);
    fixAll(roles.lowerRearR);
    const Fz = 1000;
    F[roles.fTowerL * 6 + 1] = Fz;
    F[roles.fTowerR * 6 + 1] = -Fz;
    totalLoad = 2 * Fz;
    torqueNm = Fz * trackZ;
    stiffnessLabel = 'ねじり剛性';
    stiffnessUnit = 'Nm/deg';
  } else if (settings.loadCase === 'bending') {
    fixAll(roles.lowerRearL);
    fixAll(roles.lowerRearR);
    fixDof(roles.lowerFrontL, 1);
    fixDof(roles.lowerFrontR, 1);
    fixDof(roles.lowerFrontL, 2);
    fixDof(roles.lowerFrontR, 2);
    const Fy = 2000;
    F[roles.lowerMidL * 6 + 1] = -Fy;
    F[roles.lowerMidR * 6 + 1] = -Fy;
    totalLoad = 2 * Fy;
    stiffnessLabel = '曲げ剛性';
    stiffnessUnit = 'N/mm';
  } else {
    fixAll(roles.rTowerL);
    fixAll(roles.rTowerR);
    fixAll(roles.lowerRearL);
    fixAll(roles.lowerRearR);
    const each = 4000;
    for (const id of [roles.lowerFrontL, roles.lowerFrontR, roles.fTowerL, roles.fTowerR]) F[id * 6 + 0] = -each;
    totalLoad = each * 4;
    stiffnessLabel = '衝突荷重';
    stiffnessUnit = 'N';
  }

  // Reduce system.
  const freeMap = new Int32Array(ndof).fill(-1);
  const freeDofs: number[] = [];
  for (let d = 0; d < ndof; d++) if (!fixed[d]) {
    freeMap[d] = freeDofs.length;
    freeDofs.push(d);
  }
  const nf = freeDofs.length;
  const Kr = new Float64Array(nf * nf);
  const Fr = new Float64Array(nf);
  for (let i = 0; i < nf; i++) {
    const gi = freeDofs[i];
    Fr[i] = F[gi];
    for (let j = 0; j < nf; j++) Kr[i * nf + j] = K[gi * ndof + freeDofs[j]];
  }
  const ur = solveDense(Kr, Fr, nf);
  const u = new Float64Array(ndof);
  if (ur) for (let i = 0; i < nf; i++) u[freeDofs[i]] = ur[i];

  // Displacements and stresses.
  const disp = new Float32Array(nNodes * 3);
  let maxDisp = 0;
  for (let i = 0; i < nNodes; i++) {
    for (let a = 0; a < 3; a++) disp[i * 3 + a] = u[i * 6 + a];
    const mag = Math.hypot(u[i * 6], u[i * 6 + 1], u[i * 6 + 2]);
    if (mag > maxDisp) maxDisp = mag;
  }

  const members: StructuralMember[] = [];
  let maxStress = 0;
  for (let e = 0; e < elements.length; e++) {
    const el = elements[e];
    const { T, kLoc, props } = elemData[e];
    const dofs = [el.n1 * 6, el.n1 * 6 + 1, el.n1 * 6 + 2, el.n1 * 6 + 3, el.n1 * 6 + 4, el.n1 * 6 + 5, el.n2 * 6, el.n2 * 6 + 1, el.n2 * 6 + 2, el.n2 * 6 + 3, el.n2 * 6 + 4, el.n2 * 6 + 5];
    const ug = new Float64Array(12);
    for (let i = 0; i < 12; i++) ug[i] = u[dofs[i]];
    const ul = new Float64Array(12);
    for (let i = 0; i < 12; i++) {
      let s = 0;
      for (let j = 0; j < 12; j++) s += T[i * 12 + j] * ug[j];
      ul[i] = s;
    }
    const fl = new Float64Array(12);
    for (let i = 0; i < 12; i++) {
      let s = 0;
      for (let j = 0; j < 12; j++) s += kLoc[i * 12 + j] * ul[j];
      fl[i] = s;
    }
    const N = Math.abs(fl[0]);
    const My = Math.max(Math.abs(fl[4]), Math.abs(fl[10]));
    const Mz = Math.max(Math.abs(fl[5]), Math.abs(fl[11]));
    const Tq = Math.max(Math.abs(fl[3]), Math.abs(fl[9]));
    const sigma = N / props.A + (My * (props.w / 2)) / props.Iy + (Mz * (props.h / 2)) / props.Iz;
    const tau = (Tq * props.t) / props.J;
    const vm = Math.sqrt(sigma * sigma + 3 * tau * tau);
    const stressMPa = vm / 1e6;
    if (stressMPa > maxStress) maxStress = stressMPa;
    members.push({ n1: el.n1, n2: el.n2, section: el.secName, stressMPa, utilization: vm / mat.yieldStress });
  }

  const yieldMPa = mat.yieldStress / 1e6;
  const minSafety = maxStress > 1e-9 ? yieldMPa / maxStress : Infinity;
  let stiffnessValue = 0;
  if (settings.loadCase === 'torsion') {
    const dyRel = u[roles.fTowerL * 6 + 1] - u[roles.fTowerR * 6 + 1];
    const thetaRad = Math.abs(dyRel) / trackZ;
    stiffnessValue = thetaRad > 1e-12 ? torqueNm / ((thetaRad * 180) / Math.PI) : Infinity;
  } else if (settings.loadCase === 'bending') {
    const defl = Math.max(Math.abs(u[roles.lowerMidL * 6 + 1]), Math.abs(u[roles.lowerMidR * 6 + 1]));
    stiffnessValue = defl > 1e-12 ? totalLoad / (defl * 1000) : Infinity;
  } else {
    stiffnessValue = totalLoad;
  }

  // 3D node array.
  const nodeArr = new Float32Array(nNodes * 3);
  for (let i = 0; i < nNodes; i++) for (let a = 0; a < 3; a++) nodeArr[i * 3 + a] = nodes[i][a];

  const metrics: StructuralMetrics = {
    maxStressMPa: ur ? maxStress : Infinity,
    minSafetyFactor: ur ? minSafety : 0,
    maxDispMm: maxDisp * 1000,
    stiffnessValue,
    stiffnessUnit,
    stiffnessLabel,
    torsionalStiffnessNmPerDeg: 0,
    bendingStiffnessNPerMm: 0,
    frameMassKg: frameMass + payloadMass,
    totalLoadN: totalLoad,
    torqueNm,
    nodes: nNodes,
    elements: elements.length,
  };

  // Suggested deformation exaggeration: ~4% of car length for the max displacement.
  const deformScale = maxDisp > 1e-12 ? (model.dims.L * 0.04) / maxDisp : 1;
  return {
    nodes: nodeArr,
    disp,
    members,
    metrics,
    settings,
    deformScale: Math.min(Math.max(deformScale, 1), 400),
  };
}

/** Public entry point: solves the requested load case and also reports the reference torsion / bending stiffness of the same frame. */
export function solveStructural(model: BodyModel, parts: Record<string, PartState>, settings: StructuralSettings): StructuralResult {
  const res = solveOnce(model, parts, settings);
  const m = res.metrics;
  m.torsionalStiffnessNmPerDeg =
    settings.loadCase === 'torsion' ? m.stiffnessValue : solveOnce(model, parts, { loadCase: 'torsion', material: settings.material }).metrics.stiffnessValue;
  m.bendingStiffnessNPerMm =
    settings.loadCase === 'bending' ? m.stiffnessValue : solveOnce(model, parts, { loadCase: 'bending', material: settings.material }).metrics.stiffnessValue;
  return res;
}
