// AeroForge CFD solver — 3D Lattice Boltzmann (D3Q19, BGK) on a voxelised
// body. Runs on CPU with typed arrays (works in a Web Worker or the main
// thread). Coarse research-grade prototype: drag / lift / pressure field /
// velocity field / streamlines. No turbulence model (laminar BGK).

import { HALF_N, STATIONS, frameAtX, type BodyModel } from '../body';
import type { PartState } from '../types';

export type CfdPreset = 'coarse' | 'standard' | 'fine';

export const CFD_PRESETS: Record<CfdPreset, { label: string; h: number; steps: number; desc: string }> = {
  coarse: { label: '粗い', h: 0.17, steps: 300, desc: '高速・低解像度（数秒）' },
  standard: { label: '標準', h: 0.135, steps: 440, desc: '精度と時間のバランス（10〜15秒）' },
  fine: { label: '細かい', h: 0.12, steps: 520, desc: '高解像度・計算時間長め（20〜30秒）' },
};

export interface CfdSettings {
  preset: CfdPreset;
  speedKmh: number;
}

export interface CfdDomain {
  nx: number;
  ny: number;
  nz: number;
  h: number;
  x0: number;
  y0: number;
  z0: number;
  solid: Uint8Array;
  /** Lattice speed magnitude. */
  u0: number;
  /** Flow direction along x in the domain: 1 = +x, -1 = -x. */
  flowDir: number;
  tau: number;
  steps: number;
  speedKmh: number;
  frontalArea: number;
  length: number;
}

export interface CfdMetrics {
  cd: number;
  cl: number;
  cdA: number;
  dragN: number;
  liftN: number;
  downforceN: number;
  powerKw: number;
  frontalArea: number;
  latticeRe: number;
  physicalRe: number;
  voxelSizeMm: number;
  nx: number;
  ny: number;
  nz: number;
  cells: number;
  fluidCells: number;
  steps: number;
  avgRho: number;
  tau: number;
  converged: boolean;
  dragVariationPct: number;
}

export interface CfdResult {
  metrics: CfdMetrics;
  grid: { nx: number; ny: number; nz: number; h: number; x0: number; y0: number; z0: number; u0: number };
  /** Cp per display vertex of the body grid (same order as BodyModel.positions). */
  cp: Float32Array;
  rho: Float32Array;
  ux: Float32Array;
  uy: Float32Array;
  uz: Float32Array;
  streamPositions: Float32Array;
  streamColors: Float32Array;
  dragHistory: number[];
}

export interface AirObstacle {
  min: [number, number, number];
  max: [number, number, number];
}

// D3Q19 lattice.
const CX = new Int8Array([0, 1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0]);
const CY = new Int8Array([0, 0, 0, 1, -1, 0, 0, 1, -1, -1, 1, 0, 0, 0, 0, 1, -1, 1, -1]);
const CZ = new Int8Array([0, 0, 0, 0, 0, 1, -1, 0, 0, 0, 0, 1, -1, -1, 1, 1, -1, -1, 1]);
const OPP = new Int8Array([0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15, 18, 17]);
const W = new Float32Array([1 / 3, 1 / 18, 1 / 18, 1 / 18, 1 / 18, 1 / 18, 1 / 18, 1 / 36, 1 / 36, 1 / 36, 1 / 36, 1 / 36, 1 / 36, 1 / 36, 1 / 36, 1 / 36, 1 / 36, 1 / 36, 1 / 36]);

function pointInRing(rz: Float32Array, ry: Float32Array, az: number, y: number): boolean {
  let inside = false;
  const n = rz.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const zi = rz[i], yi = ry[i], zj = rz[j], yj = ry[j];
    if (yi > y !== yj > y && az < ((zj - zi) * (y - yi)) / (yj - yi) + zi) inside = !inside;
  }
  return inside;
}

export function buildCfdDomain(
  model: BodyModel,
  parts: Record<string, PartState>,
  settings: CfdSettings,
  obstacles: AirObstacle[] = [],
): CfdDomain {
  const preset = CFD_PRESETS[settings.preset];
  const { dims, params, frames, halfPoints } = model;
  const h = preset.h;
  // Generous tunnel cross-section keeps blockage low (avoids fake downforce).
  const x0 = -(dims.L2 + 1.7);
  const X = dims.L + 4.4;
  const y0 = 0;
  const Y = params.height + 2.4;
  const z0 = -(dims.hwMax + 1.6);
  const Z = params.width + 3.2;
  const nx = Math.max(20, Math.ceil(X / h));
  const ny = Math.max(12, Math.ceil(Y / h));
  const nz = Math.max(14, Math.ceil(Z / h));
  const solid = new Uint8Array(nx * ny * nz);

  // Precompute closed section rings for point-in-polygon.
  const rings: { rz: Float32Array; ry: Float32Array }[] = [];
  for (let i = 0; i < STATIONS; i++) {
    const hp = halfPoints[i];
    const rz = new Float32Array(HALF_N * 2 - 2);
    const ry = new Float32Array(HALF_N * 2 - 2);
    for (let j = 0; j < HALF_N; j++) {
      rz[j] = hp[j * 2];
      ry[j] = hp[j * 2 + 1];
    }
    for (let k = 0; k < HALF_N - 2; k++) {
      const j = HALF_N - 2 - k;
      rz[HALF_N + k] = -hp[j * 2];
      ry[HALF_N + k] = hp[j * 2 + 1];
    }
    rings.push({ rz, ry });
  }

  // Wheels as cylinders.
  const wheels: { ax: number; r: number; zc: number; halfW: number }[] = [];
  for (const id of ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']) {
    if (!parts[id]?.enabled) continue;
    const front = id.endsWith('fl') || id.endsWith('fr');
    const side = id.endsWith('fl') || id.endsWith('rl') ? -1 : 1;
    const ax = front ? dims.axleF : dims.axleR;
    const fr = frameAtX(model, ax);
    const zc = side * (fr.hw - params.tireWidth * 0.5 + 0.035);
    wheels.push({ ax, r: params.wheelRadius, zc, halfW: params.tireWidth * 0.5 });
  }

  const L2 = dims.L2;
  const L = dims.L;
  let fluid = 0;
  for (let ix = 0; ix < nx; ix++) {
    const x = x0 + (ix + 0.5) * h;
    let si = -1;
    if (x >= -L2 && x <= L2) {
      si = Math.round(((x + L2) / L) * (STATIONS - 1));
      si = si < 0 ? 0 : si > STATIONS - 1 ? STATIONS - 1 : si;
    }
    for (let iy = 0; iy < ny; iy++) {
      const y = y0 + (iy + 0.5) * h;
      for (let iz = 0; iz < nz; iz++) {
        const z = z0 + (iz + 0.5) * h;
        let s = 0;
        if (si >= 0 && pointInRing(rings[si].rz, rings[si].ry, Math.abs(z), y)) s = 1;
        if (!s) {
          for (const w of wheels) {
            const dx = x - w.ax;
            const dy = y - w.r;
            const dz = z - w.zc;
            if (dx * dx + dy * dy <= w.r * w.r && Math.abs(dz) <= w.halfW) {
              s = 1;
              break;
            }
          }
        }
        if (!s) {
          for (const ob of obstacles) {
            if (x >= ob.min[0] && x <= ob.max[0] && y >= ob.min[1] && y <= ob.max[1] && z >= ob.min[2] && z <= ob.max[2]) {
              s = 1;
              break;
            }
          }
        }
        if (s) solid[(ix * ny + iy) * nz + iz] = 1;
        else fluid++;
      }
    }
  }
  void frames;
  return {
    nx,
    ny,
    nz,
    h,
    x0,
    y0,
    z0,
    solid,
    // u0 = 0.1 (lattice Ma ≈ 0.17), tau = 0.56: the lowest relaxation time
    // that stays steady with plain BGK on these grids (lattice Re ≈ 132).
    // The car's nose is at +x, so the wind enters at the +x boundary and
    // travels toward −x: the flat rear face sits in the wake, not into the wind.
    u0: 0.1,
    flowDir: -1,
    tau: 0.56,
    steps: preset.steps,
    speedKmh: settings.speedKmh,
    frontalArea: model.frontalArea,
    length: dims.L,
  };
}

function feqInlet(u0: number): Float32Array {
  const out = new Float32Array(19);
  for (let d = 0; d < 19; d++) {
    const cu = CX[d] * u0;
    out[d] = W[d] * (1 + 3 * cu + 4.5 * cu * cu - 1.5 * u0 * u0);
  }
  return out;
}

/** Trilinear sample of a cell-centred scalar/vector field. Returns false if out of bounds. */
function sampleField(
  arr: Float32Array,
  nx: number,
  ny: number,
  nz: number,
  gx: number,
  gy: number,
  gz: number,
): number {
  if (gx < 0 || gy < 0 || gz < 0 || gx > nx - 1 || gy > ny - 1 || gz > nz - 1) return 0;
  const x0 = Math.floor(gx), y0 = Math.floor(gy), z0 = Math.floor(gz);
  const x1 = Math.min(nx - 1, x0 + 1), y1 = Math.min(ny - 1, y0 + 1), z1 = Math.min(nz - 1, z0 + 1);
  const fx = gx - x0, fy = gy - y0, fz = gz - z0;
  const idx = (ix: number, iy: number, iz: number) => (ix * ny + iy) * nz + iz;
  const c00 = arr[idx(x0, y0, z0)] * (1 - fz) + arr[idx(x0, y0, z1)] * fz;
  const c01 = arr[idx(x0, y1, z0)] * (1 - fz) + arr[idx(x0, y1, z1)] * fz;
  const c10 = arr[idx(x1, y0, z0)] * (1 - fz) + arr[idx(x1, y0, z1)] * fz;
  const c11 = arr[idx(x1, y1, z0)] * (1 - fz) + arr[idx(x1, y1, z1)] * fz;
  return (c00 * (1 - fy) + c01 * fy) * (1 - fx) + (c10 * (1 - fy) + c11 * fy) * fx;
}

function turbo(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t));
  // Polynomial approximation of the turbo colormap.
  const r = Math.max(0, Math.min(1, 0.1357 + 4.6154 * x - 42.66 * x * x + 132.13 * x ** 3 - 152.94 * x ** 4 + 59.28 * x ** 5));
  const g = Math.max(0, Math.min(1, 0.0914 + 2.2645 * x + 14.72 * x * x - 79.87 * x ** 3 + 131.2 * x ** 4 - 66.24 * x ** 5));
  const b = Math.max(0, Math.min(1, 0.1067 + 12.6444 * x - 57.45 * x * x + 116.3 * x ** 3 - 97.6 * x ** 4 + 28.3 * x ** 5));
  return [r, g, b];
}

export function runLbm(
  domain: CfdDomain,
  bodyPositions: Float32Array,
  onProgress?: (frac: number, dragN: number) => void,
  shouldCancel?: () => boolean,
): CfdResult {
  const { nx, ny, nz, h, solid, u0, tau, steps } = domain;
  const n = nx * ny * nz;
  const nYZ = ny * nz;
  const OFF = new Int32Array(19);
  for (let d = 0; d < 19; d++) OFF[d] = CX[d] * nYZ + CY[d] * nz + CZ[d];

  const f = new Float32Array(19 * n);
  const ft = new Float32Array(19 * n);
  const dir = domain.flowDir < 0 ? -1 : 1;
  const eqIn = feqInlet(u0 * dir);
  for (let d = 0; d < 19; d++) f.fill(eqIn[d], d * n, (d + 1) * n);
  // Drag magnitude along the flow: fluid pushes the body in the direction of the wind.
  const dragAlongFlow = (fx: number) => fx * dir * forceScale;

  const rhoAir = 1.225;
  const uPhys = domain.speedKmh / 3.6;
  const forceScale = rhoAir * (uPhys / u0) * (uPhys / u0) * h * h; // lattice force -> N
  const dynamicPressure = 0.5 * rhoAir * uPhys * uPhys;
  const invTau = 1 / tau;

  const dragHistory: number[] = [];
  const recordEvery = Math.max(1, Math.floor(steps / 48));
  let Fx = 0, Fy = 0, Fz = 0;
  let avgRho = 1;
  let diverged = false;

  // Precomputed loop bounds per direction for pull streaming.
  const xStart = new Int32Array(19), xEnd = new Int32Array(19);
  const yStart = new Int32Array(19), yEnd = new Int32Array(19);
  const zStart = new Int32Array(19), zEnd = new Int32Array(19);
  for (let d = 0; d < 19; d++) {
    xStart[d] = CX[d] > 0 ? 1 : 0;
    xEnd[d] = CX[d] < 0 ? nx - 1 : nx;
    yStart[d] = CY[d] > 0 ? 1 : 0;
    yEnd[d] = CY[d] < 0 ? ny - 1 : ny;
    zStart[d] = CZ[d] > 0 ? 1 : 0;
    zEnd[d] = CZ[d] < 0 ? nz - 1 : nz;
  }

  for (let step = 0; step < steps; step++) {
    if (shouldCancel && step % 4 === 0 && shouldCancel()) throw new Error('解析をキャンセルしました');
    // ---- Collision (BGK) ----
    let rhoSum = 0;
    let fluidCount = 0;
    for (let idx = 0; idx < n; idx++) {
      if (solid[idx]) continue;
      let rho = 0, mx = 0, my = 0, mz = 0;
      for (let d = 0; d < 19; d++) {
        const v = f[d * n + idx];
        rho += v;
        mx += v * CX[d];
        my += v * CY[d];
        mz += v * CZ[d];
      }
      const inv = 1 / rho;
      const ux = mx * inv, uy = my * inv, uz = mz * inv;
      const usq = ux * ux + uy * uy + uz * uz;
      for (let d = 0; d < 19; d++) {
        const cu = CX[d] * ux + CY[d] * uy + CZ[d] * uz;
        const feq = W[d] * rho * (1 + 3 * cu + 4.5 * cu * cu - 1.5 * usq);
        const v = f[d * n + idx];
        ft[d * n + idx] = v - (v - feq) * invTau;
      }
      rhoSum += rho;
      fluidCount++;
    }
    avgRho = rhoSum / Math.max(1, fluidCount);
    if (!Number.isFinite(avgRho) || avgRho < 0.2 || avgRho > 5) {
      diverged = true;
    }

    // ---- Momentum-exchange force on solid cells (interior cells only) ----
    Fx = 0; Fy = 0; Fz = 0;
    if (!diverged) {
      // Include the ground row (y = 0): underbody faces live there. Skip links
      // that would leave the domain (only possible towards y = -1).
      const xa = 1, xb = nx - 1, za = 1, zb = nz - 1;
      for (let x = xa; x < xb; x++) {
        for (let y = 0; y < ny - 1; y++) {
          let idx = (x * ny + y) * nz + za;
          for (let z = za; z < zb; z++, idx++) {
            if (solid[idx]) continue;
            for (let d = 1; d < 19; d++) {
              if (y === 0 && CY[d] < 0) continue;
              if (solid[idx + OFF[d]]) {
                // Subtract the static p0 equilibrium weight (W[d]): for a closed
                // surface this cancels exactly, and it removes the spurious base
                // pressure from parts touching the domain floor (tires on ground).
                const v = 2 * (ft[d * n + idx] - W[d]);
                Fx += v * CX[d];
                Fy += v * CY[d];
                Fz += v * CZ[d];
              }
            }
          }
        }
      }
    }

    // ---- Streaming (pull) with bounce-back on solid / ground ----
    for (let d = 0; d < 19; d++) {
      const off = OFF[d];
      const opp = OPP[d];
      const dn = d * n;
      const on = opp * n;
      const cy = CY[d];
      const yStartD = cy < 0 ? Math.max(1, yStart[d]) : yStart[d];
      for (let x = xStart[d]; x < xEnd[d]; x++) {
        for (let y = yStartD; y < yEnd[d]; y++) {
          let idx = (x * ny + y) * nz + zStart[d];
          const zEndD = zEnd[d];
          for (let z = zStart[d]; z < zEndD; z++, idx++) {
            if (solid[idx]) continue;
            const src = idx - off;
            f[dn + idx] = solid[src] ? ft[on + idx] : ft[dn + src];
          }
        }
      }
      // Ground plane (y = 0): bounce-back for downward directions.
      if (cy < 0) {
        for (let x = xStart[d]; x < xEnd[d]; x++) {
          let idx = (x * ny) * nz + zStart[d];
          for (let z = zStart[d]; z < zEnd[d]; z++, idx++) {
            f[dn + idx] = ft[on + idx];
          }
        }
      }
    }

    // ---- Boundary conditions ----
    // Lateral & top: free-stream Dirichlet.
    {
      const yTop = ny - 1;
      for (let x = 0; x < nx; x++) {
        for (let z = 0; z < nz; z++) {
          const idx = (x * ny + yTop) * nz + z;
          if (!solid[idx]) for (let d = 0; d < 19; d++) f[d * n + idx] = eqIn[d];
        }
      }
      for (let x = 0; x < nx; x++) {
        for (let y = 0; y < ny; y++) {
          const i0 = (x * ny + y) * nz;
          const i1 = i0 + nz - 1;
          if (!solid[i0]) for (let d = 0; d < 19; d++) f[d * n + i0] = eqIn[d];
          if (!solid[i1]) for (let d = 0; d < 19; d++) f[d * n + i1] = eqIn[d];
        }
      }
    }
    // Inlet on the upwind side (flowDir < 0: x = nx - 1, the car's front side).
    const ixIn = dir < 0 ? nx - 1 : 0;
    const ixOut = dir < 0 ? 0 : nx - 1;
    for (let y = 0; y < ny; y++) {
      for (let z = 0; z < nz; z++) {
        const idx = (ixIn * ny + y) * nz + z;
        for (let d = 0; d < 19; d++) f[d * n + idx] = eqIn[d];
      }
    }
    // Outlet on the downwind side: zero gradient.
    const outSrcOff = ixOut === 0 ? nYZ : -nYZ;
    for (let y = 0; y < ny; y++) {
      for (let z = 0; z < nz; z++) {
        const idx = (ixOut * ny + y) * nz + z;
        for (let d = 0; d < 19; d++) f[d * n + idx] = f[d * n + idx + outSrcOff];
      }
    }

    if (step % recordEvery === 0 || step === steps - 1) {
      dragHistory.push(dragAlongFlow(Fx));
      if (onProgress) onProgress((step + 1) / steps, dragAlongFlow(Fx));
    }
    if (diverged) {
      dragHistory.push(NaN);
      break;
    }
  }

  // ---- Final fields ----
  const rhoF = new Float32Array(n);
  const uxF = new Float32Array(n);
  const uyF = new Float32Array(n);
  const uzF = new Float32Array(n);
  let fluidTotal = 0;
  for (let idx = 0; idx < n; idx++) {
    if (solid[idx]) continue;
    fluidTotal++;
    let rho = 0, mx = 0, my = 0, mz = 0;
    for (let d = 0; d < 19; d++) {
      const v = f[d * n + idx];
      rho += v;
      mx += v * CX[d];
      my += v * CY[d];
      mz += v * CZ[d];
    }
    rhoF[idx] = rho;
    uxF[idx] = mx / rho;
    uyF[idx] = my / rho;
    uzF[idx] = mz / rho;
  }

  // ---- Cp at body display vertices ----
  const cp = new Float32Array(bodyPositions.length / 3);
  const cpDen = (2 / 3) * u0 * u0;
  for (let v = 0; v < cp.length; v++) {
    const x = bodyPositions[v * 3], y = bodyPositions[v * 3 + 1], z = bodyPositions[v * 3 + 2];
    const gx = (x - domain.x0) / h - 0.5;
    const gy = (y - domain.y0) / h - 0.5;
    const gz = (z - domain.z0) / h - 0.5;
    const ci = Math.round(gx), cj = Math.round(gy), ck = Math.round(gz);
    let best = -1;
    let bestD = 1e9;
    for (let dx = -2; dx <= 2; dx++) {
      const i = ci + dx;
      if (i < 0 || i >= nx) continue;
      for (let dy = -2; dy <= 2; dy++) {
        const j = cj + dy;
        if (j < 0 || j >= ny) continue;
        for (let dz = -2; dz <= 2; dz++) {
          const k = ck + dz;
          if (k < 0 || k >= nz) continue;
          const idx = (i * ny + j) * nz + k;
          if (solid[idx]) continue;
          const dd = dx * dx + dy * dy + dz * dz;
          if (dd < bestD) {
            bestD = dd;
            best = idx;
          }
        }
      }
    }
    if (best >= 0) {
      const c = (rhoF[best] - 1) / cpDen;
      cp[v] = Math.max(-4, Math.min(1.5, c));
    }
  }

  // ---- Streamlines ----
  const seedLevelsY = 6;
  const seedLevelsZ = 5;
  const dt = h * 0.75;
  const maxSteps = 260;
  const linePos: number[] = [];
  const lineCol: number[] = [];
  const worldOf = (idx: number) => {
    const k = idx % nz;
    const j = Math.floor(idx / nz) % ny;
    const i = Math.floor(idx / (nz * ny));
    return [(domain.x0 + (i + 0.5) * h), (domain.y0 + (j + 0.5) * h), (domain.z0 + (k + 0.5) * h)] as [number, number, number];
  };
  const sampleVel = (p: [number, number, number], out: [number, number, number]): boolean => {
    const gx = (p[0] - domain.x0) / h - 0.5;
    const gy = (p[1] - domain.y0) / h - 0.5;
    const gz = (p[2] - domain.z0) / h - 0.5;
    if (gx < 0 || gy < 0 || gz < 0 || gx > nx - 1 || gy > ny - 1 || gz > nz - 1) return false;
    out[0] = sampleField(uxF, nx, ny, nz, gx, gy, gz);
    out[1] = sampleField(uyF, nx, ny, nz, gx, gy, gz);
    out[2] = sampleField(uzF, nx, ny, nz, gx, gy, gz);
    return true;
  };
  const vTmp: [number, number, number] = [0, 0, 0];
  for (let a = 0; a < seedLevelsY; a++) {
    for (let b = 0; b < seedLevelsZ; b++) {
      let p: [number, number, number] = [
        domain.x0 + h * (dir < 0 ? nx - 1.2 : 1.2),
        domain.y0 + h * (1.6 + a * ((ny - 4.2) / (seedLevelsY - 1))),
        domain.z0 + h * (2.2 + b * ((nz - 4.4) / (seedLevelsZ - 1))),
      ];
      const speedMax = u0 * 1.5;
      let prev = p;
      for (let s = 0; s < maxSteps; s++) {
        if (!sampleVel(p, vTmp)) break;
        const sp = Math.hypot(vTmp[0], vTmp[1], vTmp[2]);
        if (sp < u0 * 0.04) break;
        const mid: [number, number, number] = [p[0] + vTmp[0] * dt * 0.5, p[1] + vTmp[1] * dt * 0.5, p[2] + vTmp[2] * dt * 0.5];
        const v2: [number, number, number] = [0, 0, 0];
        if (!sampleVel(mid, v2)) break;
        const next: [number, number, number] = [p[0] + v2[0] * dt, p[1] + v2[1] * dt, p[2] + v2[2] * dt];
        const sp2 = Math.hypot(v2[0], v2[1], v2[2]);
        const col = turbo(Math.min(1, sp2 / speedMax));
        linePos.push(prev[0], prev[1], prev[2], next[0], next[1], next[2]);
        lineCol.push(col[0], col[1], col[2], col[0], col[1], col[2]);
        prev = next;
        p = next;
      }
    }
  }
  void worldOf;

  // ---- Metrics ----
  const dragN = dragAlongFlow(Fx);
  const liftN = Fy * forceScale;
  const latN = Fz * forceScale;
  void latN;
  const cd = dragN / Math.max(1e-9, dynamicPressure * domain.frontalArea);
  const cl = liftN / Math.max(1e-9, dynamicPressure * domain.frontalArea);
  let dragVar = 0;
  const tail = dragHistory.slice(Math.floor(dragHistory.length * 0.8)).filter((x) => Number.isFinite(x));
  if (tail.length >= 2) {
    const mean = tail.reduce((a, b) => a + b, 0) / tail.length;
    let vsum = 0;
    for (const t of tail) vsum += (t - mean) * (t - mean);
    dragVar = mean !== 0 ? (Math.sqrt(vsum / tail.length) / Math.abs(mean)) * 100 : 0;
  }
  const converged = !diverged && dragVar < 6;
  const nu = (tau - 0.5) / 3;
  const metrics: CfdMetrics = {
    cd,
    cl,
    cdA: cd * domain.frontalArea,
    dragN,
    liftN,
    downforceN: -liftN,
    powerKw: (dragN * uPhys) / 1000,
    frontalArea: domain.frontalArea,
    latticeRe: (u0 * (domain.length / h)) / nu,
    physicalRe: (uPhys * domain.length) / 1.5e-5,
    voxelSizeMm: h * 1000,
    nx,
    ny,
    nz,
    cells: n,
    fluidCells: fluidTotal,
    steps,
    avgRho,
    tau,
    converged,
    dragVariationPct: dragVar,
  };
  return {
    metrics,
    grid: { nx, ny, nz, h, x0: domain.x0, y0: domain.y0, z0: domain.z0, u0 },
    cp,
    rho: rhoF,
    ux: uxF,
    uy: uyF,
    uz: uzF,
    streamPositions: new Float32Array(linePos),
    streamColors: new Float32Array(lineCol),
    dragHistory,
  };
}
