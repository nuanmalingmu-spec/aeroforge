// Builders for analysis result visuals (streamlines, slices, thermal maps,
// structural frame) and shared colour maps.

import * as THREE from 'three';
import type { CfdResult } from '../core/solvers/cfd';
import { sampleThermal, type ThermalResult } from '../core/solvers/thermal';
import type { StructuralResult } from '../core/solvers/structural';
import { buildBodyModel, RING_N, STATIONS, SUBDIV, HALF_N, type BodyModel } from '../core/body';

export type RGB = [number, number, number];

/** Turbo-like colormap 0..1 -> RGB 0..1. */
export function turbo(t: number): RGB {
  const x = Math.max(0, Math.min(1, t));
  const r = Math.max(0, Math.min(1, 0.1357 + 4.6154 * x - 42.66 * x * x + 132.13 * x ** 3 - 152.94 * x ** 4 + 59.28 * x ** 5));
  const g = Math.max(0, Math.min(1, 0.0914 + 2.2645 * x + 14.72 * x * x - 79.87 * x ** 3 + 131.2 * x ** 4 - 66.24 * x ** 5));
  const b = Math.max(0, Math.min(1, 0.1067 + 12.6444 * x - 57.45 * x * x + 116.3 * x ** 3 - 97.6 * x ** 4 + 28.3 * x ** 5));
  return [r, g, b];
}

export function cssTurbo(t: number): string {
  const [r, g, b] = turbo(t);
  return `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)})`;
}

/** cp lo..hi -> rgb, blue (suction) → red (high pressure). */
export function cpColor(cp: number, lo = -1.5, hi = 1.0): RGB {
  const t = (cp - lo) / Math.max(1e-6, hi - lo);
  const [r, g, b] = turbo(t);
  return [r, g, b];
}

/**
 * Robust display range for the Cp map: 2nd–98th percentile of the surface values,
 * widened to at least ±0.5 and rounded outward to 0.1. Typical production-car
 * bodies cluster between about −0.5 and +0.25, so a fixed −1.5..+1 scale would
 * paint almost the whole car one pale colour.
 */
export function cpDisplayRange(cp: Float32Array): { lo: number; hi: number } {
  const vals = Array.from(cp).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!vals.length) return { lo: -1.5, hi: 1.0 };
  const q = (p: number) => vals[Math.min(vals.length - 1, Math.max(0, Math.floor(p * (vals.length - 1))))];
  let lo = Math.min(q(0.02), -0.5);
  let hi = Math.max(q(0.98), 0.5);
  lo = Math.min(-0.5, Math.floor(lo / 0.25) * 0.25); // outward to 0.25 steps
  hi = Math.max(0.5, Math.ceil(hi / 0.25) * 0.25);
  lo = Math.max(lo, -2.5);
  hi = Math.min(hi, 2.0);
  return { lo, hi };
}

export interface CpRange {
  min: number;
  max: number;
}

export function cpRange(cp: Float32Array): CpRange {
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < cp.length; i++) {
    if (cp[i] < mn) mn = cp[i];
    if (cp[i] > mx) mx = cp[i];
  }
  if (!Number.isFinite(mn)) { mn = -1; mx = 1; }
  return { min: mn, max: mx };
}

export function applyCpColors(geometry: THREE.BufferGeometry, cp: Float32Array, lo = -1.5, hi = 1.0): void {
  const n = geometry.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const v = cp[i] ?? 0;
    // range lo (suction, blue) … hi (stagnation, red), see cpDisplayRange
    const [r, g, b] = cpColor(v, lo, hi);
    // The renderer works in linear space; convert the sRGB colormap to linear so it matches the legend.
    col[i * 3] = Math.pow(r, 2.2);
    col[i * 3 + 1] = Math.pow(g, 2.2);
    col[i * 3 + 2] = Math.pow(b, 2.2);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

export function buildStreamlines(cfd: CfdResult): THREE.LineSegments {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(cfd.streamPositions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(cfd.streamColors, 3));
  const mat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9 });
  const lines = new THREE.LineSegments(geo, mat);
  lines.name = 'Lux_Streamlines';
  lines.renderOrder = 3;
  return lines;
}

function sampleField3(field: Float32Array, g: CfdResult['grid'], x: number, y: number, z: number): number {
  const { nx, ny, nz, h, x0, y0, z0 } = g;
  const gx = (x - x0) / h - 0.5;
  const gy = (y - y0) / h - 0.5;
  const gz = (z - z0) / h - 0.5;
  if (gx < 0 || gy < 0 || gz < 0 || gx > nx - 1 || gy > ny - 1 || gz > nz - 1) return NaN;
  const x0i = Math.floor(gx), y0i = Math.floor(gy), z0i = Math.floor(gz);
  const x1i = Math.min(nx - 1, x0i + 1), y1i = Math.min(ny - 1, y0i + 1), z1i = Math.min(nz - 1, z0i + 1);
  const fx = gx - x0i, fy = gy - y0i, fz = gz - z0i;
  const at = (i: number, j: number, k: number) => field[(i * ny + j) * nz + k];
  const c00 = at(x0i, y0i, z0i) * (1 - fz) + at(x0i, y0i, z1i) * fz;
  const c01 = at(x0i, y1i, z0i) * (1 - fz) + at(x0i, y1i, z1i) * fz;
  const c10 = at(x1i, y0i, z0i) * (1 - fz) + at(x1i, y0i, z1i) * fz;
  const c11 = at(x1i, y1i, z0i) * (1 - fz) + at(x1i, y1i, z1i) * fz;
  return (c00 * (1 - fy) + c01 * fy) * (1 - fx) + (c10 * (1 - fy) + c11 * fy) * fx;
}

/** Centre-plane (z = 0) velocity-magnitude slice as a glowing texture plane. */
export function buildVelocitySlice(cfd: CfdResult, model: BodyModel, mode: 'speed' | 'cp'): THREE.Mesh {
  const g = cfd.grid;
  const nx = 160, ny = 90;
  const xMin = g.x0, xMax = g.x0 + g.nx * g.h;
  const yMax = g.y0 + g.ny * g.h;
  const data = new Uint8Array(nx * ny * 4);
  let maxSpeed = 1e-9;
  const speeds = new Float32Array(nx * ny);
  for (let iy = 0; iy < ny; iy++) {
    const y = (iy + 0.5) / ny * yMax;
    for (let ix = 0; ix < nx; ix++) {
      const x = xMin + ((ix + 0.5) / nx) * (xMax - xMin);
      if (mode === 'speed') {
        const ux = sampleField3(cfd.ux, g, x, y, 0), uy = sampleField3(cfd.uy, g, x, y, 0), uz = sampleField3(cfd.uz, g, x, y, 0);
        const sp = Number.isFinite(ux) && Number.isFinite(uy) ? Math.hypot(ux, uy, uz) / g.u0 : NaN;
        speeds[iy * nx + ix] = sp;
        if (Number.isFinite(sp) && sp > maxSpeed) maxSpeed = sp;
      }
    }
  }
  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      const idx = (iy * nx + ix) * 4;
      let v: number;
      if (mode === 'speed') {
        const sp = speeds[iy * nx + ix];
        v = Number.isFinite(sp) ? sp / (maxSpeed * 0.8) : 0;
        if (!Number.isFinite(sp)) {
          // inside body or out of domain: transparent dark
          data[idx] = 8; data[idx + 1] = 10; data[idx + 2] = 14; data[idx + 3] = 170;
          continue;
        }
      } else {
        const x = xMin + ((ix + 0.5) / nx) * (xMax - xMin);
        const y = (iy + 0.5) / ny * yMax;
        const r = sampleField3(cfd.rho, g, x, y, 0);
        v = Number.isFinite(r) ? (r - 1) / (2 / 3 * g.u0 * g.u0) : 0;
        v = (v + 1.5) / 2.5;
        if (!Number.isFinite(r)) {
          data[idx] = 8; data[idx + 1] = 10; data[idx + 2] = 14; data[idx + 3] = 170;
          continue;
        }
      }
      const [r, gg, b] = turbo(v);
      data[idx] = Math.round(r * 255);
      data[idx + 1] = Math.round(gg * 255);
      data[idx + 2] = Math.round(b * 255);
      data[idx + 3] = 215;
    }
  }
  const tex = new THREE.DataTexture(data, nx, ny, THREE.RGBAFormat);
  tex.flipY = true;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.92, depthWrite: false, side: THREE.DoubleSide });
  const geo = new THREE.PlaneGeometry(xMax - xMin, yMax, 1, 1);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set((xMin + xMax) / 2, yMax / 2, 0.02);
  mesh.name = 'Lux_Slice';
  mesh.renderOrder = 1;
  void model;
  return mesh;
}

/** Thermal slices (XZ at mid height + XY at z=0) coloured by temperature. */
export function buildThermalSlices(thermal: ThermalResult): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Lux_Thermal';
  const g = thermal.grid;
  const tMax = Math.max(60, thermal.metrics.tMaxC + 5);
  const tMin = 20;
  // XZ (horizontal) plane at mid bay height. PlaneGeometry lies in XY; rotating
  // -90° about X puts local +x on world +x and local +y on world -z.
  {
    const nx = 120, nz = 60;
    const data = new Uint8Array(nx * nz * 4);
    const yMid = g.origin[1] + Math.max(0.25, Math.min(0.45, g.dy * g.ny * 0.45));
    const xLen = (g.nx - 1) * g.dx, zLen = (g.nz - 1) * g.dz;
    const xCenter = g.origin[0] - xLen / 2;
    const zCenter = g.origin[2] + zLen / 2;
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const x = xCenter - xLen / 2 + ((ix + 0.5) / nx) * xLen;
        const z = zCenter + zLen / 2 - ((iz + 0.5) / nz) * zLen;
        const t = sampleThermal(thermal.T, g, x, yMid, z);
        const idx = (iz * nx + ix) * 4;
        if (!Number.isFinite(t)) { data[idx + 3] = 0; continue; }
        const [r, gg, b] = turbo((t - tMin) / (tMax - tMin));
        data[idx] = Math.round(r * 255); data[idx + 1] = Math.round(gg * 255); data[idx + 2] = Math.round(b * 255); data[idx + 3] = 200;
      }
    }
    const tex = new THREE.DataTexture(data, nx, nz, THREE.RGBAFormat);
    tex.flipY = false; tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(xLen, zLen), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(xCenter, yMid, zCenter);
    plane.renderOrder = 1;
    group.add(plane);
  }
  // XY plane at z = 0.
  {
    const nx = 120, ny = 56;
    const data = new Uint8Array(nx * ny * 4);
    const xLen = (g.nx - 1) * g.dx, yLen = (g.ny - 1) * g.dy;
    const xLeft = g.origin[0] - xLen;
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        const x = xLeft + ((ix + 0.5) / nx) * xLen;
        const y = g.origin[1] + (iy + 0.5) / ny * yLen;
        const t = sampleThermal(thermal.T, g, x, y, 0.02);
        const idx = (iy * nx + ix) * 4;
        if (!Number.isFinite(t)) { data[idx + 3] = 0; continue; }
        const [r, gg, b] = turbo((t - tMin) / (tMax - tMin));
        data[idx] = Math.round(r * 255); data[idx + 1] = Math.round(gg * 255); data[idx + 2] = Math.round(b * 255); data[idx + 3] = 210;
      }
    }
    const tex = new THREE.DataTexture(data, nx, ny, THREE.RGBAFormat);
    tex.flipY = true; tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(xLen, yLen), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    plane.position.set(g.origin[0] - xLen / 2, g.origin[1] + yLen / 2, 0.01);
    plane.renderOrder = 2;
    group.add(plane);
  }
  return group;
}

/** Structural frame lines coloured by stress + deformed shape. */
export function buildStructuralFrame(res: StructuralResult, deform: boolean): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Lux_Frame';
  const n = res.nodes.length / 3;
  const pos = new Float32Array(res.members.length * 6);
  const col = new Float32Array(res.members.length * 6);
  const scale = deform ? res.deformScale * 0.35 : 0;
  let maxS = 1e-9;
  for (const m of res.members) if (m.stressMPa > maxS) maxS = m.stressMPa;
  res.members.forEach((m, i) => {
    for (let k = 0; k < 2; k++) {
      const node = k === 0 ? m.n1 : m.n2;
      const dx = deform ? res.disp[node * 3] * scale : 0;
      const dy = deform ? res.disp[node * 3 + 1] * scale : 0;
      const dz = deform ? res.disp[node * 3 + 2] * scale : 0;
      pos[i * 6 + k * 3] = res.nodes[node * 3] + dx;
      pos[i * 6 + k * 3 + 1] = res.nodes[node * 3 + 1] + dy;
      pos[i * 6 + k * 3 + 2] = res.nodes[node * 3 + 2] + dz;
    }
    const t = Math.min(1, m.stressMPa / Math.max(maxS, 1));
    const [r, gg, b] = turbo(t);
    col.set([r, gg, b, r, gg, b], i * 6);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true, linewidth: 2 }));
  lines.name = 'Lux_FrameLines';
  group.add(lines);
  void n;
  return group;
}

/** Control point handles of the body surface (editable spheres + section outline). */
export interface ControlHandles {
  group: THREE.Group;
  points: { mesh: THREE.Mesh; station: number; ctrl: number; mirror: boolean }[];
  selected: THREE.Mesh[];
}

export function ctrlColors(n: number): THREE.Color[] {
  const out: THREE.Color[] = [];
  for (let i = 0; i < n; i++) out.push(new THREE.Color().setHSL(i / n, 0.85, 0.55));
  return out;
}

export function buildControlHandles(model: BodyModel, mirror: boolean): ControlHandles {
  const group = new THREE.Group();
  group.name = 'Lux_Controls';
  const geo = new THREE.SphereGeometry(0.024, 16, 12);
  const pts: ControlHandles['points'] = [];
  for (let i = 0; i < STATIONS; i++) {
    const fr = model.frames[i];
    for (let k = 0; k < 7; k++) {
      const c = fr.ctrl[k];
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color().setHSL(k / 7, 0.9, 0.55), depthTest: false, transparent: true, opacity: 0.95 });
      const m = new THREE.Mesh(geo, mat);
      m.position.set(fr.x, c.y, c.z);
      m.renderOrder = 10;
      m.userData = { station: i, ctrl: k, mirror: false };
      group.add(m);
      pts.push({ mesh: m, station: i, ctrl: k, mirror: false });
      if (mirror && k > 0 && k < 6 && c.z > 0.02) {
        const m2 = new THREE.Mesh(geo, mat);
        m2.position.set(fr.x, c.y, -c.z);
        m2.renderOrder = 10;
        m2.userData = { station: i, ctrl: k, mirror: true };
        group.add(m2);
        pts.push({ mesh: m2, station: i, ctrl: k, mirror: true });
      }
    }
  }
  return { group, points: pts, selected: [] };
}

/** Section outline polyline for the active station. */
export function buildSectionOutline(model: BodyModel, station: number): THREE.Line | null {
  if (station < 0 || station >= STATIONS) return null;
  const fr = model.frames[station];
  const half = model.halfPoints[station];
  const pts: number[] = [];
  for (let j = 0; j < HALF_N; j++) pts.push(fr.x, half[j * 2 + 1], half[j * 2]);
  for (let j = HALF_N - 2; j >= 1; j--) pts.push(fr.x, half[j * 2 + 1], -half[j * 2]);
  pts.push(fr.x, half[0] * 2 + 1, half[0] * 2);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xffd54a, transparent: true, opacity: 0.95 }));
  line.name = 'Lux_SectionOutline';
  return line;
}

void RING_N;
void SUBDIV;
void buildBodyModel;
