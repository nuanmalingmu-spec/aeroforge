import * as THREE from 'three';
import type { MaterialDef } from './types';

export const DEFAULT_MATERIALS: MaterialDef[] = [
  { id: 'paint_blue', name: 'メタリックブルー塗装', baseColor: '#1e5bb8', metalness: 0.72, roughness: 0.26, opacity: 1, transparent: false, density: 1250, conductivity: 0.3, clearcoat: 1 },
  { id: 'paint_red', name: 'ソリッドレッド塗装', baseColor: '#c01d2b', metalness: 0.45, roughness: 0.28, opacity: 1, transparent: false, density: 1250, conductivity: 0.3, clearcoat: 1 },
  { id: 'paint_white', name: 'パールホワイト塗装', baseColor: '#e6e8ec', metalness: 0.3, roughness: 0.24, opacity: 1, transparent: false, density: 1250, conductivity: 0.3, clearcoat: 1 },
  { id: 'paint_black', name: 'マットブラック', baseColor: '#14161a', metalness: 0.4, roughness: 0.55, opacity: 1, transparent: false, density: 1250, conductivity: 0.3, clearcoat: 0.2 },
  { id: 'paint_yellow', name: 'レーシングイエロー', baseColor: '#e2a913', metalness: 0.4, roughness: 0.3, opacity: 1, transparent: false, density: 1250, conductivity: 0.3, clearcoat: 1 },
  { id: 'carbon', name: 'カーボン(CFRP)', baseColor: '#15161a', metalness: 0.35, roughness: 0.3, opacity: 1, transparent: false, density: 1550, conductivity: 5, clearcoat: 1 },
  { id: 'glass', name: '合わせガラス', baseColor: '#6f9ab8', metalness: 0.15, roughness: 0.04, opacity: 0.34, transparent: true, density: 2500, conductivity: 1.0, clearcoat: 1 },
  { id: 'rubber', name: 'タイヤゴム', baseColor: '#17181b', metalness: 0, roughness: 0.93, opacity: 1, transparent: false, density: 1150, conductivity: 0.25 },
  { id: 'alloy', name: 'アルミ合金 (A6061)', baseColor: '#b8bec7', metalness: 0.9, roughness: 0.32, opacity: 1, transparent: false, density: 2700, conductivity: 160, clearcoat: 0.4 },
  { id: 'steel', name: '高張力鋼 (590MPa)', baseColor: '#868d97', metalness: 0.85, roughness: 0.42, opacity: 1, transparent: false, density: 7850, conductivity: 45 },
  { id: 'chrome', name: 'クロムメッキ', baseColor: '#dfe3e8', metalness: 1.0, roughness: 0.07, opacity: 1, transparent: false, density: 7900, conductivity: 15 },
  { id: 'plastic', name: 'エンジニアリング樹脂', baseColor: '#24262b', metalness: 0.0, roughness: 0.62, opacity: 1, transparent: false, density: 1200, conductivity: 0.2 },
  { id: 'leather', name: '本革', baseColor: '#3a2a1e', metalness: 0.0, roughness: 0.72, opacity: 1, transparent: false, density: 900, conductivity: 0.15 },
  { id: 'copper', name: '銅', baseColor: '#b87333', metalness: 1.0, roughness: 0.3, opacity: 1, transparent: false, density: 8960, conductivity: 400 },
  { id: 'battery', name: 'リチウムイオン電池', baseColor: '#3a4a5e', metalness: 0.25, roughness: 0.5, opacity: 1, transparent: false, density: 2400, conductivity: 3 },
  { id: 'emissive_head', name: 'LEDヘッドライト', baseColor: '#ffffff', metalness: 0.1, roughness: 0.1, opacity: 1, transparent: false, emissive: '#fff1cf', emissiveIntensity: 1.5, density: 1200, conductivity: 0.25 },
  { id: 'emissive_tail', name: 'LEDテールランプ', baseColor: '#ff2a2a', metalness: 0.1, roughness: 0.15, opacity: 1, transparent: false, emissive: '#ff1414', emissiveIntensity: 1.4, density: 1200, conductivity: 0.25 },
  { id: 'radiator', name: 'ラジエターコア (Al)', baseColor: '#a3abb5', metalness: 0.82, roughness: 0.38, opacity: 1, transparent: false, density: 2700, conductivity: 200 },
  { id: 'engine', name: 'エンジン鋳鉄ブロック', baseColor: '#5e636c', metalness: 0.65, roughness: 0.58, opacity: 1, transparent: false, density: 7200, conductivity: 52 },
];

export function createThreeMaterial(m: MaterialDef): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(m.baseColor),
    metalness: m.metalness,
    roughness: m.roughness,
    transparent: m.transparent,
    opacity: m.opacity,
    depthWrite: !m.transparent,
    side: m.transparent ? THREE.DoubleSide : THREE.FrontSide,
    clearcoat: m.clearcoat ?? 0,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.1,
  });
  if (m.emissive) {
    mat.emissive = new THREE.Color(m.emissive);
    mat.emissiveIntensity = m.emissiveIntensity ?? 1;
  }
  return mat;
}

export function getMaterialDef(materials: MaterialDef[], id: string): MaterialDef {
  return materials.find((m) => m.id === id) ?? materials[0];
}
