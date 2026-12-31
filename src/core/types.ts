// Shared project data model. Everything here is JSON-serialisable and forms
// the AeroForge project file (*.aeroforge).

export interface BodyParams {
  length: number;
  width: number;
  height: number;
  wheelbase: number;
  wheelRadius: number;
  tireWidth: number;
  groundClearance: number;
  hoodHeight: number;
  beltline: number;
  trunkHeight: number;
  noseHeight: number;
  tailHeight: number;
  roofFront: number;
  roofRear: number;
  tumblehome: number;
  hoodCrown: number;
  roofCrown: number;
  archGap: number;
}

export interface ControlPoint {
  z: number;
  y: number;
}

/** Per-station control-point overrides. Array index = control point (0..6). */
export type SectionOverrides = Record<number, (ControlPoint | null)[]>;

export interface MaterialDef {
  id: string;
  name: string;
  baseColor: string;
  metalness: number;
  roughness: number;
  opacity: number;
  transparent: boolean;
  emissive?: string;
  emissiveIntensity?: number;
  /** Bulk density kg/m^3 (used for mass / thermal estimates). */
  density: number;
  /** Thermal conductivity W/(m·K). */
  conductivity: number;
  /** 0..1 optional see-through for glass rendering in the viewport. */
  clearcoat?: number;
}

export interface PartState {
  id: string;
  enabled: boolean;
  /** Overrides the catalog default material when set. */
  materialId?: string;
}

export type RunKind = 'cfd' | 'thermal' | 'structural' | 'mesh';

export interface RunRecord {
  id: string;
  kind: RunKind;
  label: string;
  timestamp: number;
  /** Metric key -> { value, unit, label } snapshot. */
  metrics: Record<string, number>;
  meta: Record<string, string | number>;
  paramsDigest: string;
}

export interface Project {
  format: 'aeroforge-project';
  version: 1;
  name: string;
  params: BodyParams;
  overrides: SectionOverrides;
  parts: Record<string, PartState>;
  materials: MaterialDef[];
  bodyMaterialId: string;
  runs: RunRecord[];
  notes?: string;
}

export const ALL_PART_IDS = [
  'wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr',
  'glass_windshield', 'glass_rear', 'glass_left', 'glass_right',
  'light_head_l', 'light_head_r', 'light_tail_l', 'light_tail_r',
  'grille', 'mirror_l', 'mirror_r', 'spoiler',
  'seat_fl', 'seat_fr', 'seat_rear', 'steering', 'dashboard',
  'radiator', 'fan', 'battery', 'brake_fl', 'brake_fr', 'brake_rl', 'brake_rr',
] as const;
export type PartId = (typeof ALL_PART_IDS)[number];

export function digestParams(p: BodyParams, overrides: SectionOverrides): string {
  const s = JSON.stringify({ p, o: overrides });
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
