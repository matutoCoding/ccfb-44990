import type { FiringCurve, KilnSlot, TempFieldSample } from './types';
import { clamp, valueNoise2D } from './random';

/** 曲线峰值温度 */
export function peakTemperature(curve: FiringCurve): number {
  return curve.segments.reduce((m, s) => Math.max(m, s.toTemp), 0);
}

/**
 * 还原强度积分：只统计 950℃ 以上的气氛段（低温段不产生还原反应）。
 * 返回 0..1，负值（氧化焰）归 0。
 */
export function reductionIndex(curve: FiringCurve): number {
  let acc = 0;
  let totalMin = 0;
  for (const s of curve.segments) {
    const mid = (s.fromTemp + s.toTemp) * 0.5;
    if (mid < 950) continue;
    acc += Math.max(0, -s.atmosphere) * s.durationMin;
    totalMin += s.durationMin;
  }
  return totalMin > 0 ? clamp(acc / (totalMin * 0.85), 0, 1) : 0;
}

export function reductionWindow(curve: FiringCurve): { startTemp: number; endTemp: number; depth: number } {
  const red = curve.segments.filter((s) => s.atmosphere < -0.05 && s.toTemp > 900);
  if (!red.length) return { startTemp: 0, endTemp: 0, depth: 0 };
  return {
    startTemp: red[0].fromTemp,
    endTemp: red[red.length - 1].toTemp,
    depth: clamp(-red.reduce((a, s) => a + s.atmosphere * s.durationMin, 0) /
      red.reduce((a, s) => a + s.durationMin, 0), 0, 1),
  };
}

/** 某窑位的实际峰值温度（含确定性空间扰动，种子固定所以可复现） */
export function localPeakTemp(curve: FiringCurve, slot: KilnSlot, seed: number): number {
  const n = valueNoise2D(slot.x * 3.1 + 7, slot.z * 3.1 - 2, seed) - 0.5;
  return peakTemperature(curve) + slot.tempBias + n * 8;
}

/** 某窑位的实际还原指数（窑位气氛偏差 + 曲线还原积分） */
export function localReduction(curve: FiringCurve, slot: KilnSlot, scale: number): number {
  return clamp(reductionIndex(curve) * scale * clamp(1 - slot.atmosphereBias, 0.35, 1.4), 0, 1);
}

/** 窑内温度场俯视采样（装窑页 2D 热图用），网格 nx × nz */
export function sampleTempField(curve: FiringCurve, nx = 28, nz = 24, seed = 1234): TempFieldSample[] {
  const out: TempFieldSample[] = [];
  const peak = peakTemperature(curve);
  const halfX = 0.95, halfZ = 1.05;
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const x = -halfX + (2 * halfX * ix) / (nx - 1);
      const z = -halfZ + (2 * halfZ * iz) / (nz - 1);
      const center = 1 - Math.min(1, Math.hypot(x / 0.95, (z - 0.12) / 1.15));
      const noise = valueNoise2D(x * 2.6 + 3, z * 2.6 - 1, seed) - 0.5;
      const doorDrop = z < -0.7 ? (z + halfZ) * 40 : 0;
      const temp = peak - 36 + center * 68 + noise * 9 + doorDrop;
      const reduction = clamp(reductionIndex(curve) * (1 - (z * 0.3 - Math.abs(x) * 0.1)) * 1.25, 0.02, 1);
      out.push({ x, z, temp: +temp.toFixed(1), reduction: +reduction.toFixed(3) });
    }
  }
  return out;
}
