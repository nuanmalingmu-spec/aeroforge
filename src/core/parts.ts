// AeroForge part catalog. Each part builds its own THREE.Object3D from the
// body model so parts follow the surface when dimensions / sections change.

import * as THREE from 'three';
import {
  STATIONS,
  HALF_N,
  SUBDIV,
  RING_N,
  frameAtX,
  mirrorRingIndex,
  pointInSection,
  type BodyModel,
} from './body';
import { createThreeMaterial, getMaterialDef } from './materials';
import type { MaterialDef, PartId, PartState } from './types';

export type PartGroup = 'ホイール' | 'ガラス' | 'ライト' | '外装' | '内装' | '冷却・電装';

export interface PartMeta {
  id: PartId;
  name: string;
  group: PartGroup;
  defaultMaterial: string;
  defaultEnabled: boolean;
  aero: boolean;
}

export const PART_METAS: PartMeta[] = [
  { id: 'wheel_fl', name: '前輪 左', group: 'ホイール', defaultMaterial: 'alloy', defaultEnabled: true, aero: true },
  { id: 'wheel_fr', name: '前輪 右', group: 'ホイール', defaultMaterial: 'alloy', defaultEnabled: true, aero: true },
  { id: 'wheel_rl', name: '後輪 左', group: 'ホイール', defaultMaterial: 'alloy', defaultEnabled: true, aero: true },
  { id: 'wheel_rr', name: '後輪 右', group: 'ホイール', defaultMaterial: 'alloy', defaultEnabled: true, aero: true },
  { id: 'brake_fl', name: 'ブレーキ 左前', group: 'ホイール', defaultMaterial: 'steel', defaultEnabled: true, aero: false },
  { id: 'brake_fr', name: 'ブレーキ 右前', group: 'ホイール', defaultMaterial: 'steel', defaultEnabled: true, aero: false },
  { id: 'brake_rl', name: 'ブレーキ 左後', group: 'ホイール', defaultMaterial: 'steel', defaultEnabled: true, aero: false },
  { id: 'brake_rr', name: 'ブレーキ 右後', group: 'ホイール', defaultMaterial: 'steel', defaultEnabled: true, aero: false },
  { id: 'glass_windshield', name: 'フロントガラス', group: 'ガラス', defaultMaterial: 'glass', defaultEnabled: true, aero: false },
  { id: 'glass_rear', name: 'リヤガラス', group: 'ガラス', defaultMaterial: 'glass', defaultEnabled: true, aero: false },
  { id: 'glass_left', name: 'サイドガラス 左', group: 'ガラス', defaultMaterial: 'glass', defaultEnabled: true, aero: false },
  { id: 'glass_right', name: 'サイドガラス 右', group: 'ガラス', defaultMaterial: 'glass', defaultEnabled: true, aero: false },
  { id: 'light_head_l', name: 'ヘッドライト 左', group: 'ライト', defaultMaterial: 'emissive_head', defaultEnabled: true, aero: false },
  { id: 'light_head_r', name: 'ヘッドライト 右', group: 'ライト', defaultMaterial: 'emissive_head', defaultEnabled: true, aero: false },
  { id: 'light_tail_l', name: 'テールライト 左', group: 'ライト', defaultMaterial: 'emissive_tail', defaultEnabled: true, aero: false },
  { id: 'light_tail_r', name: 'テールライト 右', group: 'ライト', defaultMaterial: 'emissive_tail', defaultEnabled: true, aero: false },
  { id: 'grille', name: 'フロントグリル', group: '外装', defaultMaterial: 'plastic', defaultEnabled: true, aero: false },
  { id: 'mirror_l', name: 'ドアミラー 左', group: '外装', defaultMaterial: 'paint_black', defaultEnabled: true, aero: false },
  { id: 'mirror_r', name: 'ドアミラー 右', group: '外装', defaultMaterial: 'paint_black', defaultEnabled: true, aero: false },
  { id: 'spoiler', name: 'リヤウイング', group: '外装', defaultMaterial: 'carbon', defaultEnabled: false, aero: true },
  { id: 'seat_fl', name: 'フロントシート 左', group: '内装', defaultMaterial: 'leather', defaultEnabled: true, aero: false },
  { id: 'seat_fr', name: 'フロントシート 右', group: '内装', defaultMaterial: 'leather', defaultEnabled: true, aero: false },
  { id: 'seat_rear', name: 'リヤシート', group: '内装', defaultMaterial: 'leather', defaultEnabled: true, aero: false },
  { id: 'steering', name: 'ステアリング', group: '内装', defaultMaterial: 'plastic', defaultEnabled: true, aero: false },
  { id: 'dashboard', name: 'ダッシュボード', group: '内装', defaultMaterial: 'plastic', defaultEnabled: true, aero: false },
  { id: 'radiator', name: 'ラジエター', group: '冷却・電装', defaultMaterial: 'radiator', defaultEnabled: true, aero: false },
  { id: 'fan', name: '冷却ファン', group: '冷却・電装', defaultMaterial: 'plastic', defaultEnabled: true, aero: false },
  { id: 'battery', name: 'バッテリーパック', group: '冷却・電装', defaultMaterial: 'battery', defaultEnabled: true, aero: false },
];

export const PART_META_MAP: Record<string, PartMeta> = Object.fromEntries(PART_METAS.map((p) => [p.id, p]));

export function defaultPartStates(): Record<string, PartState> {
  const out: Record<string, PartState> = {};
  for (const m of PART_METAS) out[m.id] = { id: m.id, enabled: m.defaultEnabled };
  return out;
}

export interface BuildCtx {
  model: BodyModel;
  materials: MaterialDef[];
  parts: Record<string, PartState>;
  matCache: Map<string, THREE.MeshPhysicalMaterial>;
  resolved: Map<string, THREE.MeshPhysicalMaterial>;
  getNormals(): Float32Array;
}

function resolveMat(ctx: BuildCtx, matId: string, partId?: PartId, defaultMatId?: string): THREE.MeshPhysicalMaterial {
  let id = matId;
  if (partId && defaultMatId) {
    const override = ctx.parts[partId]?.materialId;
    if (override) id = override;
  }
  const key = id + '|' + (partId ?? '');
  let mat = ctx.resolved.get(key);
  if (!mat) {
    mat = createThreeMaterial(getMaterialDef(ctx.materials, id));
    ctx.resolved.set(key, mat);
  }
  return mat;
}

function mk(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  partId: PartId,
  x = 0,
  y = 0,
  z = 0,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = !mat.transparent;
  m.receiveShadow = true;
  m.userData.partId = partId;
  return m;
}

const alongZ = <T extends THREE.BufferGeometry>(g: T): T => {
  g.rotateX(Math.PI / 2);
  return g;
};
const alongX = <T extends THREE.BufferGeometry>(g: T): T => {
  g.rotateY(Math.PI / 2);
  return g;
};
const alongXFromY = <T extends THREE.BufferGeometry>(g: T): T => {
  g.rotateZ(Math.PI / 2);
  return g;
};

function wheelCenter(ctx: BuildCtx, axle: 'F' | 'R', side: 1 | -1): [number, number, number] {
  const { model, params, dims } = { model: ctx.model, params: ctx.model.params, dims: ctx.model.dims };
  const ax = axle === 'F' ? dims.axleF : dims.axleR;
  const fr = frameAtX(model, ax);
  return [ax, params.wheelRadius, side * (fr.hw - params.tireWidth * 0.5 + 0.035)];
}

function buildWheel(ctx: BuildCtx, id: PartId, axle: 'F' | 'R', side: 1 | -1): THREE.Group {
  const r = ctx.model.params.wheelRadius;
  const tw = ctx.model.params.tireWidth;
  const g = new THREE.Group();
  g.position.set(...wheelCenter(ctx, axle, side));
  const tire = resolveMat(ctx, 'rubber', id, 'alloy');
  const rim = resolveMat(ctx, 'alloy', id, 'alloy');
  const dark = resolveMat(ctx, 'plastic', id, 'alloy');
  // Tire body + rounded shoulders.
  g.add(mk(alongZ(new THREE.CylinderGeometry(r, r, tw * 0.8, 40, 1)), tire, id));
  for (const s of [-1, 1]) {
    g.add(mk(new THREE.TorusGeometry(r * 0.84, r * 0.16, 12, 40), tire, id, 0, 0, s * tw * 0.3));
  }
  // Dark rim lip + rim face on the outer side.
  const face = side * tw * 0.44;
  g.add(mk(alongZ(new THREE.CylinderGeometry(r * 0.7, r * 0.7, tw * 0.1, 32)), dark, id, 0, 0, side * tw * 0.4));
  g.add(mk(alongZ(new THREE.CylinderGeometry(r * 0.64, r * 0.64, tw * 0.1, 32)), rim, id, 0, 0, face));
  // Five spokes.
  const spokeHolder = new THREE.Group();
  spokeHolder.position.z = side * tw * 0.5;
  for (let k = 0; k < 5; k++) {
    const holder = new THREE.Group();
    holder.rotation.z = (k * Math.PI * 2) / 5 + 0.31;
    holder.add(mk(new THREE.BoxGeometry(r * 0.13, r * 0.62, tw * 0.08), rim, id, 0, r * 0.31, 0));
    spokeHolder.add(holder);
  }
  spokeHolder.add(mk(alongZ(new THREE.CylinderGeometry(r * 0.17, r * 0.17, tw * 0.12, 20)), rim, id));
  g.add(spokeHolder);
  return g;
}

function buildBrake(ctx: BuildCtx, id: PartId, axle: 'F' | 'R', side: 1 | -1): THREE.Group {
  const r = ctx.model.params.wheelRadius;
  const tw = ctx.model.params.tireWidth;
  const g = new THREE.Group();
  const [x, y, z] = wheelCenter(ctx, axle, side);
  const inward = side * (tw * 0.5 - 0.13);
  const discMat = resolveMat(ctx, 'steel', id, 'steel');
  const calMat = resolveMat(ctx, 'paint_red', id, 'steel');
  g.position.set(x, y, z + inward);
  g.add(mk(alongZ(new THREE.CylinderGeometry(r * 0.54, r * 0.54, 0.032, 28)), discMat, id));
  g.add(mk(alongZ(new THREE.CylinderGeometry(r * 0.2, r * 0.2, 0.05, 18)), discMat, id));
  const cal = mk(new THREE.BoxGeometry(0.13, 0.075, 0.06), calMat, id, -r * 0.42, r * 0.22, side * 0.01);
  cal.rotation.z = 0.48;
  g.add(cal);
  return g;
}

function patchGeometry(
  ctx: BuildCtx,
  stations: number[],
  rings: number[],
  offset: number,
): THREE.BufferGeometry | null {
  if (stations.length < 2 || rings.length < 2) return null;
  const { model } = ctx;
  const normals = ctx.getNormals();
  const rows = stations.length;
  const cols = rings.length;
  const pos = new Float32Array(rows * cols * 3);
  for (let i = 0; i < rows; i++) {
    for (let c = 0; c < cols; c++) {
      const vi = stations[i] * RING_N + rings[c];
      const o = (i * cols + c) * 3;
      pos[o] = model.positions[vi * 3] + normals[vi * 3] * offset;
      pos[o + 1] = model.positions[vi * 3 + 1] + normals[vi * 3 + 1] * offset;
      pos[o + 2] = model.positions[vi * 3 + 2] + normals[vi * 3 + 2] * offset;
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < rows - 1; i++) {
    for (let c = 0; c < cols - 1; c++) {
      const A = i * cols + c;
      const B = i * cols + c + 1;
      const C = (i + 1) * cols + c + 1;
      const D = (i + 1) * cols + c;
      idx.push(A, C, B, A, D, C);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function topRingCols(): number[] {
  const start = 5 * SUBDIV; // p5 = roof shoulder
  const cols: number[] = [];
  for (let j = start; j < HALF_N; j++) cols.push(j);
  for (let j = HALF_N - 2; j >= start; j--) cols.push(mirrorRingIndex(j));
  return cols;
}

function buildRoofGlass(ctx: BuildCtx, id: PartId, kind: 'windshield' | 'rear'): THREE.Mesh | null {
  const { model } = ctx;
  const { dims } = model;
  const xs = model.xs;
  const stations: number[] = [];
  for (let i = 0; i < STATIONS; i++) {
    const x = xs[i];
    if (kind === 'windshield') {
      if (x >= dims.roofFront - 0.045 && x <= dims.cabinFront - 0.14) stations.push(i);
    } else {
      if (x >= dims.cabinRear + 0.1 && x <= dims.roofRear + 0.04) stations.push(i);
    }
  }
  const geo = patchGeometry(ctx, stations, topRingCols(), 0.009);
  if (!geo) return null;
  const mat = resolveMat(ctx, 'glass', id, 'glass');
  const m = mk(geo, mat, id);
  m.renderOrder = 2;
  return m;
}

function buildSideGlass(ctx: BuildCtx, id: PartId, side: 1 | -1): THREE.Mesh | null {
  const { model } = ctx;
  const { dims } = model;
  const start = 4 * SUBDIV;
  const end = 5 * SUBDIV;
  const rings: number[] = [];
  if (side > 0) for (let r = start; r <= end; r++) rings.push(r);
  else for (let j = end; j >= start; j--) rings.push(mirrorRingIndex(j));
  const stations: number[] = [];
  for (let i = 0; i < STATIONS; i++) {
    const x = model.xs[i];
    const fr = model.frames[i];
    if (fr.cabinT > 0.55 && x >= dims.roofRear - 0.56 && x <= dims.roofFront + 0.72) stations.push(i);
  }
  const geo = patchGeometry(ctx, stations, rings, 0.009);
  if (!geo) return null;
  const mat = resolveMat(ctx, 'glass', id, 'glass');
  const m = mk(geo, mat, id);
  m.renderOrder = 2;
  return m;
}

function buildHeadlight(ctx: BuildCtx, id: PartId, side: 1 | -1): THREE.Group {
  const { model } = ctx;
  const { L2 } = model.dims;
  const fr = frameAtX(model, L2 - 0.09);
  const g = new THREE.Group();
  const lensMat = resolveMat(ctx, 'emissive_head', id, 'emissive_head');
  const lens = mk(new THREE.SphereGeometry(1, 20, 14), lensMat, id, L2 - 0.07, fr.yt - 0.13, side * fr.hw * 0.7);
  lens.scale.set(0.075, 0.058, 0.15);
  g.add(lens);
  const drl = mk(new THREE.BoxGeometry(0.03, 0.016, fr.hw * 0.52), lensMat, id, L2 - 0.05, fr.yt - 0.19, side * fr.hw * 0.52);
  drl.rotation.x = side * 0.0;
  g.add(drl);
  return g;
}

function buildTaillight(ctx: BuildCtx, id: PartId, side: 1 | -1): THREE.Group {
  const { model } = ctx;
  const { L2 } = model.dims;
  const fr = frameAtX(model, -L2 + 0.08);
  const g = new THREE.Group();
  const mat = resolveMat(ctx, 'emissive_tail', id, 'emissive_tail');
  const bar = mk(new THREE.BoxGeometry(0.045, 0.075, fr.hw * 0.78), mat, id, -L2 + 0.015, fr.yt - 0.1, side * fr.hw * 0.55);
  g.add(bar);
  const sideMark = mk(new THREE.BoxGeometry(0.05, 0.085, 0.05), mat, id, -L2 + 0.07, fr.yt - 0.1, side * fr.hw * 0.86);
  g.add(sideMark);
  return g;
}

/** Highest y inside the body cross-section at (x, z): keeps interior parts under the roof / glass. */
function ceilingAt(model: BodyModel, x: number, z: number): number {
  const fr = frameAtX(model, x);
  const az = Math.abs(z);
  for (let y = fr.yt; y > fr.yb; y -= 0.01) {
    if (pointInSection(fr, az, y)) return y;
  }
  return fr.yb;
}

function buildSeat(ctx: BuildCtx, id: PartId, x: number, z: number, width = 0.5): THREE.Group {
  const { model } = ctx;
  const mat = resolveMat(ctx, 'leather', id, 'leather');
  const fr = frameAtX(model, x);
  const g = new THREE.Group();
  const cushionY = fr.ys - 0.27;
  g.add(mk(new THREE.BoxGeometry(0.5, 0.12, width), mat, id, x, cushionY, z));
  // Backrest sits behind the cushion and shrinks to stay under the roof at the seat's outer edge.
  const backX = x - 0.28;
  const outerZ = Math.abs(z) + width * 0.48;
  const roofEdge = Math.min(ceilingAt(model, backX, outerZ), ceilingAt(model, backX - 0.06, outerZ)) - 0.04;
  const backH = Math.max(0.26, Math.min(0.54, roofEdge - (cushionY - 0.01)));
  const back = mk(new THREE.BoxGeometry(0.11, backH, width * 0.96), mat, id, backX, cushionY - 0.01 + backH / 2, z);
  back.rotation.z = 0.2;
  g.add(back);
  const rail = mk(new THREE.BoxGeometry(0.42, 0.05, width * 0.7), resolveMat(ctx, 'steel'), id, x, cushionY - 0.085, z);
  g.add(rail);
  return g;
}

const FRONT_SEAT_X = -0.02;

/** Rear bench: its backrest hugs the rear end of the roof so it never pokes through the rear deck. */
function buildRearSeat(ctx: BuildCtx, id: PartId): THREE.Group {
  const { model } = ctx;
  const mat = resolveMat(ctx, 'leather', id, 'leather');
  const g = new THREE.Group();
  const backX = model.params.roofRear + 0.03;
  const cushionY = frameAtX(model, backX + 0.2).ys - 0.27;
  const outerZ = Math.min(0.6, Math.max(0.35, frameAtX(model, backX).hw - 0.14));
  const width = outerZ * 2;
  const roofEdge = Math.min(ceilingAt(model, backX, outerZ), ceilingAt(model, backX - 0.04, outerZ)) - 0.04;
  const backH = Math.max(0.26, Math.min(0.52, roofEdge - (cushionY - 0.01)));
  const back = mk(new THREE.BoxGeometry(0.1, backH, width * 0.96), mat, id, backX, cushionY - 0.01 + backH / 2, 0);
  back.rotation.z = 0.18;
  g.add(back);
  // Cushion extends forward from the backrest but stops short of the front seat backrests.
  const frontSeatBackX = FRONT_SEAT_X - 0.28 - 0.055;
  const backFace = backX + 0.05;
  const len = Math.max(0.2, Math.min(0.46, frontSeatBackX - backFace + 0.14));
  const cx = backFace + len / 2;
  g.add(mk(new THREE.BoxGeometry(len, 0.12, width), mat, id, cx, cushionY, 0));
  g.add(mk(new THREE.BoxGeometry(len * 0.8, 0.05, width * 0.7), resolveMat(ctx, 'steel'), id, cx, cushionY - 0.085, 0));
  return g;
}

function buildSpoiler(ctx: BuildCtx, id: PartId): THREE.Group {
  const { model } = ctx;
  const { L2 } = model.dims;
  const x = -L2 + 0.3;
  const fr = frameAtX(model, x);
  const mat = resolveMat(ctx, 'carbon', id, 'carbon');
  const g = new THREE.Group();
  const width = fr.hw * 1.5;
  const wing = mk(new THREE.BoxGeometry(0.23, 0.022, width), mat, id, x, fr.yt + 0.09, 0);
  wing.rotation.z = -0.09;
  g.add(wing);
  for (const s of [-1, 1]) {
    g.add(mk(new THREE.BoxGeometry(0.05, 0.1, 0.03), mat, id, x - 0.01, fr.yt + 0.04, s * fr.hw * 0.55));
    g.add(mk(new THREE.BoxGeometry(0.25, 0.075, 0.014), mat, id, x, fr.yt + 0.085, s * (width * 0.5 + 0.007)));
  }
  return g;
}

function buildPart(ctx: BuildCtx, id: PartId): THREE.Object3D | null {
  const { model } = ctx;
  const { params, dims, L2 } = { params: model.params, dims: model.dims, L2: model.dims.L2 };
  switch (id) {
    case 'wheel_fl': return buildWheel(ctx, id, 'F', -1);
    case 'wheel_fr': return buildWheel(ctx, id, 'F', 1);
    case 'wheel_rl': return buildWheel(ctx, id, 'R', -1);
    case 'wheel_rr': return buildWheel(ctx, id, 'R', 1);
    case 'brake_fl': return buildBrake(ctx, id, 'F', -1);
    case 'brake_fr': return buildBrake(ctx, id, 'F', 1);
    case 'brake_rl': return buildBrake(ctx, id, 'R', -1);
    case 'brake_rr': return buildBrake(ctx, id, 'R', 1);
    case 'glass_windshield': return buildRoofGlass(ctx, id, 'windshield');
    case 'glass_rear': return buildRoofGlass(ctx, id, 'rear');
    case 'glass_left': return buildSideGlass(ctx, id, -1);
    case 'glass_right': return buildSideGlass(ctx, id, 1);
    case 'light_head_l': return buildHeadlight(ctx, id, -1);
    case 'light_head_r': return buildHeadlight(ctx, id, 1);
    case 'light_tail_l': return buildTaillight(ctx, id, -1);
    case 'light_tail_r': return buildTaillight(ctx, id, 1);
    case 'grille': {
      const fr = frameAtX(model, L2 - 0.03);
      const g = new THREE.Group();
      const plastic = resolveMat(ctx, 'plastic', id, 'plastic');
      const chrome = resolveMat(ctx, 'chrome');
      const w = fr.hw * 1.22;
      g.add(mk(new THREE.BoxGeometry(0.055, 0.15, w), plastic, id, L2 - 0.018, fr.ys - 0.19, 0));
      g.add(mk(new THREE.BoxGeometry(0.02, 0.022, w * 1.02), chrome, id, L2 + 0.012, fr.ys - 0.125, 0));
      g.add(mk(new THREE.BoxGeometry(0.05, 0.05, w * 0.6), plastic, id, L2 - 0.02, fr.yb + 0.06, 0));
      return g;
    }
    case 'mirror_l':
    case 'mirror_r': {
      const side = id === 'mirror_l' ? -1 : 1;
      const x = dims.cabinFront - 0.12;
      const fr = frameAtX(model, x);
      const g = new THREE.Group();
      const mat = resolveMat(ctx, 'paint_black', id, 'paint_black');
      const housing = mk(new THREE.SphereGeometry(1, 20, 14), mat, id, x, fr.ys + 0.075, side * (fr.hw + 0.105));
      housing.scale.set(0.085, 0.058, 0.105);
      g.add(housing);
      const glassFace = mk(new THREE.PlaneGeometry(0.085, 0.1), resolveMat(ctx, 'chrome'), id, x - 0.06, fr.ys + 0.075, side * (fr.hw + 0.105));
      glassFace.rotation.y = -Math.PI / 2;
      glassFace.scale.set(1, 1, 1);
      g.add(glassFace);
      g.add(mk(new THREE.BoxGeometry(0.055, 0.03, 0.11), mat, id, x - 0.02, fr.ys + 0.02, side * (fr.hw + 0.035)));
      return g;
    }
    case 'spoiler': return buildSpoiler(ctx, id);
    case 'seat_fl': return buildSeat(ctx, id, FRONT_SEAT_X, -0.37);
    case 'seat_fr': return buildSeat(ctx, id, FRONT_SEAT_X, 0.37);
    case 'seat_rear': return buildRearSeat(ctx, id);
    case 'steering': {
      const x = dims.cabinFront - 0.44;
      const fr = frameAtX(model, x);
      const g = new THREE.Group();
      const mat = resolveMat(ctx, 'plastic', id, 'plastic');
      const wheel = mk(alongX(new THREE.TorusGeometry(0.165, 0.021, 10, 30)), mat, id, x, fr.ys - 0.11, -0.37);
      g.add(wheel);
      g.add(mk(alongXFromY(new THREE.CylinderGeometry(0.028, 0.028, 0.2, 14)), mat, id, x + 0.11, fr.ys - 0.11, -0.37));
      g.add(mk(new THREE.BoxGeometry(0.02, 0.05, 0.3), mat, id, x, fr.ys - 0.11, -0.37));
      return g;
    }
    case 'dashboard': {
      const x = dims.cabinFront - 0.2;
      const fr = frameAtX(model, x);
      const g = new THREE.Group();
      const mat = resolveMat(ctx, 'plastic', id, 'plastic');
      const width = Math.max(1.0, fr.hw * 2 * 0.86);
      g.add(mk(new THREE.BoxGeometry(0.36, 0.12, width), mat, id, x, fr.ys - 0.045, 0));
      g.add(mk(new THREE.BoxGeometry(0.05, 0.2, width * 0.98), mat, id, x + 0.15, fr.ys - 0.05, 0));
      return g;
    }
    case 'radiator': {
      const x = L2 - 0.42;
      const fr = frameAtX(model, x);
      const g = new THREE.Group();
      const core = resolveMat(ctx, 'radiator', id, 'radiator');
      const alloy = resolveMat(ctx, 'alloy');
      const top = Math.min(fr.yt - 0.07, 0.72);
      const h = Math.max(0.24, top - fr.yb - 0.16);
      const cy = fr.yb + 0.1 + h / 2;
      const w = Math.max(0.5, fr.hw * 1.45);
      g.add(mk(new THREE.BoxGeometry(0.045, h, w), core, id, x, cy, 0));
      g.add(mk(new THREE.BoxGeometry(0.07, 0.05, w + 0.03), alloy, id, x, cy + h / 2 + 0.03, 0));
      g.add(mk(new THREE.BoxGeometry(0.07, 0.05, w + 0.03), alloy, id, x, cy - h / 2 - 0.03, 0));
      // Vertical fins for a radiator look.
      const finMat = resolveMat(ctx, 'steel');
      const fins = 9;
      for (let k = 0; k < fins; k++) {
        const z = -w / 2 + (w * (k + 0.5)) / fins;
        g.add(mk(new THREE.BoxGeometry(0.058, h * 0.96, 0.012), finMat, id, x, cy, z));
      }
      return g;
    }
    case 'fan': {
      const x = L2 - 0.5;
      const fr = frameAtX(model, x);
      const g = new THREE.Group();
      const mat = resolveMat(ctx, 'plastic', id, 'plastic');
      const alloy = resolveMat(ctx, 'alloy');
      const top = Math.min(fr.yt - 0.07, 0.72);
      const cy = fr.yb + 0.1 + Math.max(0.24, top - fr.yb - 0.16) / 2;
      const rad = Math.min(0.2, fr.hw * 0.42);
      g.add(mk(alongX(new THREE.TorusGeometry(rad, 0.022, 10, 36)), mat, id, x, cy, 0));
      const blades = new THREE.Group();
      blades.position.set(x, cy, 0);
      for (let k = 0; k < 6; k++) {
        const holder = new THREE.Group();
        holder.rotation.x = (k * Math.PI * 2) / 6;
        const b = mk(new THREE.BoxGeometry(0.014, rad * 0.86, rad * 0.3), mat, id, 0, rad * 0.45, 0);
        b.rotation.y = 0.45;
        holder.add(b);
        blades.add(holder);
      }
      g.add(blades);
      g.add(mk(alongX(new THREE.CylinderGeometry(rad * 0.2, rad * 0.2, 0.06, 16)), alloy, id, x, cy, 0));
      return g;
    }
    case 'battery': {
      const mat = resolveMat(ctx, 'battery', id, 'battery');
      const g = new THREE.Group();
      const y = params.groundClearance + 0.085;
      const w = Math.min(1.25, params.width * 0.68);
      g.add(mk(new THREE.BoxGeometry(1.95, 0.095, w), mat, id, -0.1, y, 0));
      for (const s of [-1, 1]) {
        g.add(mk(new THREE.BoxGeometry(2.0, 0.04, 0.05), resolveMat(ctx, 'alloy'), id, -0.1, y, s * w * 0.42));
      }
      return g;
    }
  }
  return null;
}

export interface BuiltParts {
  root: THREE.Group;
  boxes: Map<PartId, THREE.Box3>;
}

export function buildParts(model: BodyModel, materials: MaterialDef[], parts: Record<string, PartState>): BuiltParts {
  let normals: Float32Array | null = null;
  const ctx: BuildCtx = {
    model,
    materials,
    parts,
    matCache: new Map(),
    resolved: new Map(),
    getNormals() {
      if (normals) return normals;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(model.positions.slice(), 3));
      geo.setIndex(new THREE.BufferAttribute(model.indices.slice(), 1));
      geo.computeVertexNormals();
      const attr = geo.getAttribute('normal');
      normals = new Float32Array(attr.count * 3);
      for (let i = 0; i < attr.count; i++) {
        normals[i * 3] = attr.getX(i);
        normals[i * 3 + 1] = attr.getY(i);
        normals[i * 3 + 2] = attr.getZ(i);
      }
      geo.dispose();
      return normals;
    },
  };
  const root = new THREE.Group();
  root.name = 'Parts';
  const boxes = new Map<PartId, THREE.Box3>();
  for (const meta of PART_METAS) {
    const st = parts[meta.id];
    if (!st?.enabled) continue;
    const obj = buildPart(ctx, meta.id);
    if (!obj) continue;
    obj.name = meta.id;
    obj.userData.partId = meta.id;
    root.add(obj);
    obj.updateMatrixWorld(true);
    const box = new THREE.Box3();
    // Compute from geometry world bounds (position attributes only).
    obj.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && mesh.geometry) {
        mesh.geometry.computeBoundingBox();
        const b = mesh.geometry.boundingBox!.clone();
        b.applyMatrix4(mesh.matrixWorld);
        box.union(b);
      }
    });
    boxes.set(meta.id, box);
  }
  return { root, boxes };
}

export interface Diagnostic {
  partId: PartId | 'body';
  level: 'warn' | 'error';
  message: string;
}

/** Simplified interference / connection checks between body and parts. */
export function diagnoseParts(model: BodyModel, materials: MaterialDef[], parts: Record<string, PartState>): Diagnostic[] {
  const out: Diagnostic[] = [];
  const built = buildParts(model, materials, parts);
  const { params, dims, bounds } = model;
  const bbox = new THREE.Box3(new THREE.Vector3(...bounds.min), new THREE.Vector3(...bounds.max));
  for (const [id, box] of built.boxes) {
    const meta = PART_META_MAP[id];
    if (!meta) continue;
    if (box.min.y < -0.005) out.push({ partId: id, level: 'error', message: `${meta.name}: 地面と干渉しています (y=${(box.min.y * 1000).toFixed(0)} mm)` });
    if (id.startsWith('wheel_')) {
      const axle = id.endsWith('fl') || id.endsWith('fr') ? dims.axleF : dims.axleR;
      const fr = frameAtX(model, axle);
      if (params.wheelRadius * 2 > fr.yt - 0.015) {
        out.push({ partId: id, level: 'error', message: `${meta.name}: タイヤ外径がフェンダー高を超えています（${(params.wheelRadius * 2000).toFixed(0)} > ${((fr.yt - 0.015) * 1000).toFixed(0)} mm）` });
      }
      if (box.max.z > dims.hwMax + 0.09 || box.min.z < -dims.hwMax - 0.09) {
        out.push({ partId: id, level: 'warn', message: `${meta.name}: フェンダーから大きく張り出しています` });
      }
    }
    const interior = /^(seat_|steering|dashboard|battery|radiator|fan)/.test(id);
    const eps = 0.01;
    const insideBody =
      box.min.x >= bbox.min.x - eps && box.max.x <= bbox.max.x + eps &&
      box.min.y >= bbox.min.y - eps && box.max.y <= bbox.max.y + eps &&
      box.min.z >= bbox.min.z - eps && box.max.z <= bbox.max.z + eps;
    if (interior && !insideBody) {
      out.push({
        partId: id,
        level: /^(radiator|fan)/.test(id) ? 'error' : 'warn',
        message: `${meta.name}: 車体形状からはみ出しています（寸法・ルーフ高さを確認）`,
      });
    }
    if ((id === 'mirror_l' || id === 'mirror_r') && Math.abs(box.max.z) > dims.hwMax + 0.26) {
      out.push({ partId: id, level: 'warn', message: `${meta.name}: ミラーが車幅から大きく張り出しています` });
    }
    if (!interior && (box.min.x < bbox.min.x - 0.04 || box.max.x > bbox.max.x + 0.04)) {
      out.push({ partId: id, level: 'warn', message: `${meta.name}: 前後寸法からのはみ出し` });
    }
  }
  return out;
}

/** Axis-aligned boxes of parts that meaningfully disturb the airflow (spoiler). */
export function getAeroBoxes(model: BodyModel, parts: Record<string, PartState>): { min: [number, number, number]; max: [number, number, number] }[] {
  const out: { min: [number, number, number]; max: [number, number, number] }[] = [];
  if (parts['spoiler']?.enabled) {
    const x = -model.dims.L2 + 0.3;
    const fr = frameAtX(model, x);
    const halfW = fr.hw * 0.76;
    out.push({
      min: [x - 0.125, fr.yt + 0.01, -halfW],
      max: [x + 0.125, fr.yt + 0.13, halfW],
    });
  }
  return out;
}
