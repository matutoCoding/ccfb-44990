// ============================================================================
// 窑炉：默认窑位布局、窑内温度场采样、烧成曲线积分
// ============================================================================

import type {
  FiringCurve,
  FiringStats,
  KilnLayout,
  KilnPosition,
} from './types';
import { clamp, lerp } from './rng';

/** 默认梭式窑：6 个窑位，上下两层 × 前后三列 */
export function defaultKilnLayout(): KilnLayout {
  const raw: Array<Omit<KilnPosition, 'id'>> = [
    { name: '上层·前（近窑门）', x: 0.2, y: 0.72, z: 0.18, tempOffsetC: -18, atmosphereMul: 0.82, zone: 'oxidizing' },
    { name: '上层·中', x: 0.5, y: 0.74, z: 0.5, tempOffsetC: 6, atmosphereMul: 1.05, zone: 'reducing' },
    { name: '上层·后（近火膛）', x: 0.8, y: 0.76, z: 0.82, tempOffsetC: 22, atmosphereMul: 1.18, zone: 'reducing' },
    { name: '下层·前', x: 0.2, y: 0.28, z: 0.18, tempOffsetC: -30, atmosphereMul: 0.7, zone: 'oxidizing' },
    { name: '下层·中', x: 0.5, y: 0.26, z: 0.5, tempOffsetC: -8, atmosphereMul: 0.95, zone: 'neutral' },
    { name: '下层·后', x: 0.8, y: 0.3, z: 0.82, tempOffsetC: 10, atmosphereMul: 1.1, zone: 'reducing' },
  ];
  return {
    id: 'kiln_default',
    name: '8m³ 梭式窑（默认）',
    peakTempC: 1290,
    positions: raw.map((p, i) => ({ ...p, id: `kp_${i + 1}` })),
  };
}

/**
 * 窑内归一化坐标处的相对温度偏差（℃）。
 * 经验场：火膛在后上方偏热，窑门前下方偏冷，叠加左右弱不对称。
 */
export function sampleTempOffset(layout: KilnLayout, x: number, y: number, z: number): number {
  // 锚点：后上角 +35，前下角 -40
  const anchor = lerp(-40, 35, clamp(0.45 * z + 0.4 * y + 0.15 * x, 0, 1));
  const asymmetry = 6 * (x - 0.5) * (0.4 + 0.6 * z);
  const stratified = 8 * (y - 0.5);
  return anchor + asymmetry + stratified;
}

/** 窑内归一化坐标处的还原气氛倍率（还原期相对浓度） */
export function sampleAtmosphere(layout: KilnLayout, x: number, y: number, z: number): number {
  void layout;
  const base = lerp(0.65, 1.25, clamp(0.6 * z + 0.25 * y + 0.15 * x, 0, 1));
  const swirl = 0.08 * Math.sin(x * Math.PI * 2) * Math.sin(z * Math.PI);
  return clamp(base + swirl, 0.4, 1.4);
}

/** 温度场切片（z 固定），供装窑页画等温热力图 */
export function tempFieldSlice(
  layout: KilnLayout,
  z: number,
  resolution = 24,
): Float32Array {
  const out = new Float32Array(resolution * resolution);
  for (let j = 0; j < resolution; j++) {
    for (let i = 0; i < resolution; i++) {
      const x = (i + 0.5) / resolution;
      const y = 1 - (j + 0.5) / resolution;
      out[j * resolution + i] = layout.peakTempC + sampleTempOffset(layout, x, y, z);
    }
  }
  return out;
}

/**
 * 烧成曲线积分。
 * @param curve 曲线
 * @param position 窑位（可选）；给定时把温偏与气氛倍率计入结果
 */
export function integrateCurve(
  curve: FiringCurve,
  position?: KilnPosition,
): FiringStats {
  const tempOffset = position?.tempOffsetC ?? 0;
  const atmoMul = position?.atmosphereMul ?? 1;

  let peak = -Infinity;
  let reductionDose = 0;
  let soakMin = 0;
  let reductionStart: number | null = null;
  let reductionEnd: number | null = null;
  let t = 0;
  let totalRamp = 0;
  let rampSamples = 0;

  let prevTemp = 20; // 室温起点
  for (const seg of curve.segments) {
    const segStart = t;
    const segEnd = t + seg.durationMin;
    const endTemp = seg.endTempC + tempOffset;
    if (endTemp > peak) peak = endTemp;

    // 高温保温时长：按段内温度 ≥1150℃ 的比例近似
    if (endTemp >= 1150) soakMin += seg.durationMin;
    else if (prevTemp >= 1150) soakMin += seg.durationMin * 0.5;

    if (seg.atmosphere === 'reducing' && seg.durationMin > 0) {
      reductionDose += seg.durationMin * seg.reductionStrength * atmoMul;
      if (reductionStart === null) reductionStart = segStart;
      reductionEnd = segEnd;
    }

    if (seg.durationMin > 0) {
      totalRamp += Math.max(0, endTemp - prevTemp);
      rampSamples += seg.durationMin;
    }
    prevTemp = endTemp;
    t = segEnd;
  }

  return {
    peakTempC: peak === -Infinity ? 0 : peak,
    reductionDose,
    soakMin,
    avgRampRate: rampSamples > 0 ? totalRamp / rampSamples : 0,
    reductionWindow:
      reductionStart !== null && reductionEnd !== null
        ? { startMin: reductionStart, endMin: reductionEnd }
        : null,
  };
}

/** 曲线上 t 分钟时刻的瞬时温度（线性插值，含窑位温偏） */
export function tempAt(curve: FiringCurve, tMin: number, tempOffsetC = 0): number {
  let t = 0;
  let prevTemp = 20;
  for (const seg of curve.segments) {
    if (tMin <= t + seg.durationMin) {
      const k = seg.durationMin > 0 ? clamp((tMin - t) / seg.durationMin, 0, 1) : 1;
      return lerp(prevTemp, seg.endTempC, k) + tempOffsetC;
    }
    t += seg.durationMin;
    prevTemp = seg.endTempC;
  }
  const last = curve.segments[curve.segments.length - 1];
  return (last?.endTempC ?? 20) + tempOffsetC;
}

/** 默认钧瓷烧成曲线：氧化升温 → 强还原 → 弱还原 → 中性保温 → 降温 */
export function defaultFiringCurve(): FiringCurve {
  const segs = [
    { name: '低温氧化升温', endTempC: 980, durationMin: 220, atmosphere: 'oxidizing' as const, reductionStrength: 0 },
    { name: '强还原期', endTempC: 1180, durationMin: 90, atmosphere: 'reducing' as const, reductionStrength: 0.85 },
    { name: '弱还原期', endTempC: 1270, durationMin: 120, atmosphere: 'reducing' as const, reductionStrength: 0.4 },
    { name: '中性高温保温', endTempC: 1290, durationMin: 40, atmosphere: 'neutral' as const, reductionStrength: 0.1 },
    { name: '焖窑降温', endTempC: 900, durationMin: 180, atmosphere: 'neutral' as const, reductionStrength: 0 },
  ];
  return {
    id: 'curve_jun_default',
    name: '钧瓷标准还原烧曲线',
    segments: segs.map((s, i) => ({ ...s, id: `fs_${i + 1}` })),
  };
}
