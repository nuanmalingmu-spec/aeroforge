// AeroForge thermal solver — steady 3D finite-volume energy balance on the
// engine-bay volume.
//
//   • solid conduction (k per region) + solid↔air surface film resistance (h)
//   • air advection front → rear through the bay (upwind, link-conservative)
//   • heat sources: engine block, exhaust, battery
//   • radiator as a thermostat to coolant (conductance UA → T_coolant)
//   • convective losses through the bay / hood / underbody boundaries
//
// Solved with Gauss–Seidel until the temperature field converges.

import type { BodyModel } from '../body';
import type { PartState } from '../types';

export interface ThermalSettings {
  /** Engine load factor 0.2..1.6 (scales heat generation). */
  engineLoad: number;
  /** Coolant flow / radiator effectiveness 0..1.5. */
  coolantFlow: number;
  fanOn: boolean;
  ambientC: number;
}

export interface ThermalMetrics {
  tMaxC: number;
  tMaxRegion: string;
  tAvgC: number;
  tEngineC: number;
  tExhaustC: number;
  tBatteryC: number;
  tRadiatorC: number;
  tCoolantC: number;
  qEngineW: number;
  qExhaustW: number;
  qBatteryW: number;
  /** Heat rejected by the coolant through the radiator into the bay air (W, positive = heats the bay air). */
  qRadiatorW: number;
  heatOutW: number;
  advectiveOutW: number;
  healthOk: boolean;
  iterations: number;
  converged: boolean;
  residual: number;
}

export interface ThermalRegionSummary {
  key: string;
  label: string;
  qW: number;
  tAvgC: number;
  tMaxC: number;
  cells: number;
}

export interface ThermalResult {
  metrics: ThermalMetrics;
  T: Float32Array;
  kField: Float32Array;
  regionField: Uint8Array;
  grid: { nx: number; ny: number; nz: number; origin: [number, number, number]; dx: number; dy: number; dz: number };
  convergence: number[];
  regions: ThermalRegionSummary[];
}

export const REGION_NAMES = ['空気（ベイ内）', 'エンジンブロック', '排気系', 'ラジエター', 'バッテリー'];
const AIR = 0, ENGINE = 1, EXHAUST = 2, RADIATOR = 3, BATTERY = 4;

/** Temperature at a physical point by trilinear interpolation of the result. */
export function sampleThermal(T: Float32Array, grid: ThermalResult['grid'], x: number, y: number, z: number): number {
  const { nx, ny, nz, origin, dx, dy, dz } = grid;
  // x decreases with the i index (i = 0 is the car front).
  const gx = (origin[0] - x) / dx;
  const gy = (y - origin[1]) / dy;
  const gz = (z - origin[2]) / dz;
  if (gx < 0 || gy < 0 || gz < 0 || gx > nx - 1 || gy > ny - 1 || gz > nz - 1) return NaN;
  const x0 = Math.floor(gx), y0 = Math.floor(gy), z0 = Math.floor(gz);
  const x1 = Math.min(nx - 1, x0 + 1), y1 = Math.min(ny - 1, y0 + 1), z1 = Math.min(nz - 1, z0 + 1);
  const fx = gx - x0, fy = gy - y0, fz = gz - z0;
  const idx = (i: number, j: number, k: number) => (i * ny + j) * nz + k;
  const c00 = T[idx(x0, y0, z0)] * (1 - fz) + T[idx(x0, y0, z1)] * fz;
  const c01 = T[idx(x0, y1, z0)] * (1 - fz) + T[idx(x0, y1, z1)] * fz;
  const c10 = T[idx(x1, y0, z0)] * (1 - fz) + T[idx(x1, y0, z1)] * fz;
  const c11 = T[idx(x1, y1, z0)] * (1 - fz) + T[idx(x1, y1, z1)] * fz;
  return (c00 * (1 - fy) + c01 * fy) * (1 - fx) + (c10 * (1 - fy) + c11 * fy) * fx;
}

export function solveThermal(model: BodyModel, parts: Record<string, PartState>, settings: ThermalSettings): ThermalResult {
  const { dims, params } = model;
  const L2 = dims.L2;
  const xRear = dims.cabinFront - 0.12;
  const xFront = L2 - 0.02;
  const yBot = params.groundClearance;
  const yTop = params.hoodHeight - 0.06;
  const zHalf = dims.hwMax * 0.82;
  const nx = 26, ny = 14, nz = 18;
  const dx = (xFront - xRear) / nx;
  const dy = (yTop - yBot) / ny;
  const dz = (2 * zHalf) / nz;
  const n = nx * ny * nz;
  const nYZ = ny * nz;
  const idx = (i: number, j: number, k: number) => (i * ny + j) * nz + k;
  // i = 0 is the car FRONT (bumper / radiator side) so the upwind advection
  // blows front → rear through the bay. x therefore decreases with i.
  const cx = (i: number) => xFront - (i + 0.5) * dx;
  const cy = (j: number) => yBot + (j + 0.5) * dy;
  const cz = (k: number) => -zHalf + (k + 0.5) * dz;

  const load = Math.max(0.05, settings.engineLoad);
  const ambient = settings.ambientC;
  const fanEff = settings.fanOn ? 1.0 : 0.55;
  const qEngine = 5200 * load;
  const qExhaust = 1300 * load;
  const hasBattery = !!parts['battery']?.enabled;
  const qBattery = hasBattery ? 260 * load : 0;
  const hasRadiator = parts['radiator']?.enabled !== false;
  const tCoolant = ambient + 45 + 14 * load; // thermostat-regulated coolant temperature
  const uaRadiator = hasRadiator ? 170 * settings.coolantFlow * fanEff : 0; // W/K
  const uAir = settings.fanOn ? 0.9 : 0.25; // m/s through the bay
  const rhoAir = 1.225;
  const cpAir = 1005;
  const hFilm = 40; // W/m²K solid ↔ air film coefficient

  const region = new Uint8Array(n);
  const kField = new Float32Array(n);
  const cellsOf = [0, 0, 0, 0, 0];

  const engX0 = dims.axleF - 0.3, engX1 = dims.axleF + 0.3;
  const engY1 = Math.min(yTop - 0.03, params.hoodHeight - 0.12);
  const engY0 = yBot + 0.1;
  const radX = L2 - 0.42;
  const batY1 = yBot + 0.15;

  for (let i = 0; i < nx; i++) {
    const x = cx(i);
    for (let j = 0; j < ny; j++) {
      const y = cy(j);
      for (let k = 0; k < nz; k++) {
        const z = cz(k);
        const c = idx(i, j, k);
        let r: number = AIR;
        let kk = 0.09;
        if (hasRadiator && Math.abs(x - radX) <= dx * 1.05 && y >= engY0 && y <= engY1 + 0.02 && Math.abs(z) <= zHalf * 0.62) {
          r = RADIATOR;
          kk = 45;
        } else if (x >= engX0 && x <= engX1 && y >= engY0 && y <= engY1 && Math.abs(z) <= 0.34) {
          r = ENGINE;
          kk = 50;
        } else if (x >= engX0 - 0.05 && x <= engX1 + 0.06 && y >= engY0 && y <= engY0 + 0.14 && Math.abs(z) >= 0.36 && Math.abs(z) <= 0.52) {
          r = EXHAUST;
          kk = 28;
        } else if (hasBattery && y <= batY1 && x >= -0.1 * L2 && x <= L2 * 0.4 && Math.abs(z) <= params.width * 0.31) {
          r = BATTERY;
          kk = 3.0;
        }
        region[c] = r;
        kField[c] = kk;
        cellsOf[r]++;
      }
    }
  }

  // Conductances (per cell) and RHS.
  const Gxm = new Float32Array(n), Gxp = new Float32Array(n);
  const Gym = new Float32Array(n), Gyp = new Float32Array(n);
  const Gzm = new Float32Array(n), Gzp = new Float32Array(n);
  const Gcool = new Float32Array(n);
  // Upwind advection links: for every air cell, the nearest upstream AIR cell in
  // the same (y,z) column (air is treated as passing around obstacles), or -1
  // when the cell draws from the free stream.
  const advUp = new Int32Array(n).fill(-1);
  for (let j = 0; j < ny; j++) {
    for (let k = 0; k < nz; k++) {
      let prev = -1;
      for (let i = 0; i < nx; i++) {
        const c = idx(i, j, k);
        if (region[c] !== AIR) continue;
        advUp[c] = prev;
        prev = c;
      }
    }
  }
  const diag = new Float32Array(n);
  const rhs = new Float32Array(n);
  const areaX = dy * dz, areaY = dx * dz, areaZ = dx * dy;
  const filmR = 1 / hFilm;

  const faceConductance = (a: number, b: number, area: number, dist: number): number => {
    const ka = kField[a], kb = kField[b];
    const airA = region[a] === AIR;
    const airB = region[b] === AIR;
    let R: number;
    if (airA !== airB) {
      // The film coefficient already represents convection from the solid surface
      // into the bulk air, so the air-side half-cell conduction is not added.
      const kSolid = airA ? kb : ka;
      R = dist / (2 * kSolid) + filmR;
    } else {
      R = dist / (2 * ka) + dist / (2 * kb);
    }
    return area / R;
  };

  const addSource = (r: number, q: number) => {
    if (cellsOf[r] > 0) {
      for (let c = 0; c < n; c++) if (region[c] === r) rhs[c] += q / cellsOf[r];
    }
  };
  addSource(ENGINE, qEngine);
  addSource(EXHAUST, qExhaust);
  addSource(BATTERY, qBattery);
  if (cellsOf[RADIATOR] > 0) {
    for (let c = 0; c < n; c++) if (region[c] === RADIATOR) Gcool[c] = uaRadiator / cellsOf[RADIATOR];
  }

  // Boundary convection coefficients (W/m²K) and advection per air link.
  const hFront = 22, hRearB = 14, hBottom = 14, hTopB = 16, hSideB = 18;
  const Gadv = rhoAir * uAir * dy * dz * cpAir; // W/K per (y,z) column

  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      for (let k = 0; k < nz; k++) {
        const c = idx(i, j, k);
        let d = Gcool[c];
        let r = rhs[c] + Gcool[c] * tCoolant;
        if (i > 0) {
          Gxm[c] = faceConductance(c, c - nYZ, areaX, dx);
          d += Gxm[c];
        } else {
          Gxm[c] = hFront * areaX;
          d += Gxm[c];
          r += Gxm[c] * ambient;
        }
        if (i < nx - 1) {
          Gxp[c] = faceConductance(c, c + nYZ, areaX, dx);
          d += Gxp[c];
        } else {
          Gxp[c] = hRearB * areaX;
          d += Gxp[c];
          r += Gxp[c] * ambient;
        }
        if (j > 0) {
          Gym[c] = faceConductance(c, c - nz, areaY, dy);
          d += Gym[c];
        } else {
          Gym[c] = hBottom * areaY;
          d += Gym[c];
          r += Gym[c] * ambient;
        }
        if (j < ny - 1) {
          Gyp[c] = faceConductance(c, c + nz, areaY, dy);
          d += Gyp[c];
        } else {
          Gyp[c] = hTopB * areaY;
          d += Gyp[c];
          r += Gyp[c] * ambient;
        }
        if (k > 0) {
          Gzm[c] = faceConductance(c, c - 1, areaZ, dz);
          d += Gzm[c];
        } else {
          Gzm[c] = hSideB * areaZ;
          d += Gzm[c];
          r += Gzm[c] * ambient;
        }
        if (k < nz - 1) {
          Gzp[c] = faceConductance(c, c + 1, areaZ, dz);
          d += Gzp[c];
        } else {
          Gzp[c] = hSideB * areaZ;
          d += Gzp[c];
          r += Gzp[c] * ambient;
        }
        // Every air cell has one outflow (Gadv on its diagonal) and one inflow
        // (from its upstream air cell in the column, or the free stream).
        if (region[c] === AIR) {
          d += Gadv;
          if (advUp[c] < 0) r += Gadv * ambient;
        }
        diag[c] = d;
        rhs[c] = r;
      }
    }
  }

  const T = new Float32Array(n).fill(ambient);
  const convergence: number[] = [];
  let iterations = 0;
  let lastDelta = 1;
  const maxIter = 1600;
  for (let it = 0; it < maxIter; it++) {
    let maxDelta = 0;
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        for (let k = 0; k < nz; k++) {
          const c = idx(i, j, k);
          let sum = rhs[c];
          if (advUp[c] >= 0) sum += Gadv * T[advUp[c]];
          if (i > 0) sum += Gxm[c] * T[c - nYZ];
          if (i < nx - 1) sum += Gxp[c] * T[c + nYZ];
          if (j > 0) sum += Gym[c] * T[c - nz];
          if (j < ny - 1) sum += Gyp[c] * T[c + nz];
          if (k > 0) sum += Gzm[c] * T[c - 1];
          if (k < nz - 1) sum += Gzp[c] * T[c + 1];
          const tOld = T[c];
          const tNew = sum / diag[c];
          const delta = tNew - tOld;
          const d = Math.abs(delta);
          if (d > maxDelta) maxDelta = d;
          T[c] = tNew;
        }
      }
    }
    iterations = it + 1;
    if (it % 10 === 0 || it === maxIter - 1 || maxDelta < 1e-4) convergence.push(maxDelta);
    lastDelta = maxDelta;
    if (maxDelta < 1e-4) break;
  }

  // Post-processing.
  let heatOut = 0, advNet = 0, coolantHeat = 0;
  let tMax = -1e9, tMaxIdx = 0;
  const sumT = [0, 0, 0, 0, 0];
  const maxT = [-1e9, -1e9, -1e9, -1e9, -1e9];
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      for (let k = 0; k < nz; k++) {
        const c = idx(i, j, k);
        const t = T[c];
        if (i === 0) heatOut += Gxm[c] * (t - ambient);
        if (i === nx - 1) heatOut += Gxp[c] * (t - ambient);
        if (j === 0) heatOut += Gym[c] * (t - ambient);
        if (j === ny - 1) heatOut += Gyp[c] * (t - ambient);
        if (k === 0) heatOut += Gzm[c] * (t - ambient);
        if (k === nz - 1) heatOut += Gzp[c] * (t - ambient);
        // Net advective heat delivered to the domain (negative = carried out).
        if (region[c] === AIR) advNet += Gadv * ((advUp[c] >= 0 ? T[advUp[c]] : ambient) - t);
        if (Gcool[c] > 0) coolantHeat += Gcool[c] * (t - tCoolant);
        if (t > tMax) {
          tMax = t;
          tMaxIdx = c;
        }
        const r = region[c];
        sumT[r] += t;
        if (t > maxT[r]) maxT[r] = t;
      }
    }
  }
  const avg = (r: number) => (cellsOf[r] > 0 ? sumT[r] / cellsOf[r] : ambient);
  let total = 0;
  for (let c = 0; c < n; c++) total += T[c];
  const regions: ThermalRegionSummary[] = REGION_NAMES.map((label, r) => ({
    key: String(r),
    label,
    qW: r === ENGINE ? qEngine : r === EXHAUST ? qExhaust : r === RADIATOR ? -coolantHeat : r === BATTERY ? qBattery : 0,
    tAvgC: avg(r),
    tMaxC: cellsOf[r] > 0 ? maxT[r] : ambient,
    cells: cellsOf[r],
  }));
  const metrics: ThermalMetrics = {
    tMaxC: tMax,
    tMaxRegion: REGION_NAMES[region[tMaxIdx]],
    tAvgC: total / n,
    tEngineC: avg(ENGINE),
    tExhaustC: avg(EXHAUST),
    tBatteryC: hasBattery ? avg(BATTERY) : ambient,
    tRadiatorC: avg(RADIATOR),
    tCoolantC: tCoolant,
    qEngineW: qEngine,
    qExhaustW: qExhaust,
    qBatteryW: qBattery,
    qRadiatorW: -coolantHeat,
    heatOutW: heatOut,
    advectiveOutW: -advNet,
    healthOk: Number.isFinite(tMax) && tMax < 160 && (!hasBattery || avg(BATTERY) < 70),
    iterations,
    converged: lastDelta < 1e-4,
    residual: lastDelta,
  };
  return {
    metrics,
    T,
    kField,
    regionField: region,
    grid: { nx, ny, nz, origin: [xFront, yBot, -zHalf], dx, dy, dz },
    convergence,
    regions,
  };
}
