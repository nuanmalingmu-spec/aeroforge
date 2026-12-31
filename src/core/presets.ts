import { DEFAULT_PARAMS } from './body';
import type { BodyParams } from './types';

export interface BodyPreset {
  id: string;
  name: string;
  description: string;
  params: BodyParams;
}

export const BODY_PRESETS: BodyPreset[] = [
  {
    id: 'sedan',
    name: 'セダン（基準形状）',
    description: '4ドアセダンの標準的なプロポーション',
    params: { ...DEFAULT_PARAMS },
  },
  {
    id: 'coupe',
    name: 'クーペ',
    description: '低く伸びやかなルーフラインとファストバック',
    params: {
      ...DEFAULT_PARAMS,
      length: 4.62,
      width: 1.9,
      height: 1.3,
      wheelbase: 2.76,
      wheelRadius: 0.34,
      tireWidth: 0.27,
      groundClearance: 0.13,
      hoodHeight: 0.88,
      beltline: 0.92,
      trunkHeight: 0.95,
      noseHeight: 0.68,
      tailHeight: 0.86,
      roofFront: 0.16,
      roofRear: -0.78,
      tumblehome: 0.62,
      hoodCrown: 0.03,
      roofCrown: 0.05,
      archGap: 0.05,
    },
  },
  {
    id: 'suv',
    name: 'SUV',
    description: '高い視界とゆとりある室内高、大径タイヤ',
    params: {
      ...DEFAULT_PARAMS,
      length: 4.78,
      width: 1.98,
      height: 1.72,
      wheelbase: 2.86,
      wheelRadius: 0.385,
      tireWidth: 0.275,
      groundClearance: 0.21,
      hoodHeight: 1.05,
      beltline: 1.12,
      trunkHeight: 1.22,
      noseHeight: 0.9,
      tailHeight: 1.06,
      roofFront: 0.26,
      roofRear: -1.05,
      tumblehome: 0.45,
      hoodCrown: 0.03,
      roofCrown: 0.04,
      archGap: 0.07,
    },
  },
  {
    id: 'sports',
    name: 'スポーツカー',
    description: 'ワイド＆ロー、短いオーバーハング',
    params: {
      ...DEFAULT_PARAMS,
      length: 4.36,
      width: 1.93,
      height: 1.18,
      wheelbase: 2.6,
      wheelRadius: 0.335,
      tireWidth: 0.3,
      groundClearance: 0.11,
      hoodHeight: 0.78,
      beltline: 0.86,
      trunkHeight: 0.89,
      noseHeight: 0.6,
      tailHeight: 0.82,
      roofFront: 0.0,
      roofRear: -0.55,
      tumblehome: 0.68,
      hoodCrown: 0.035,
      roofCrown: 0.055,
      archGap: 0.045,
    },
  },
];
