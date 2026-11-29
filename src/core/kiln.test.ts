import { describe, expect, it } from 'vitest';
import { defaultFiringCurve, defaultKilnLayout, integrateCurve } from './kiln';
import type { FiringCurve } from './types';

describe('烧成曲线积分', () => {
  const curve = defaultFiringCurve();
  const kiln = defaultKilnLayout();

  it('识别还原期起止窗口', () => {
    const stats = integrateCurve(curve);
    expect(stats.reductionWindow).not.toBeNull();
    const { startMin, endMin } = stats.reductionWindow!;
    expect(startMin).toBe(220); // 第一段 220min 后进入强还原
    expect(endMin).toBe(220 + 90 + 120);
  });

  it('还原剂量 = Σ(还原段时长 × 浓度)', () => {
    const stats = integrateCurve(curve);
    const expected = 90 * 0.85 + 120 * 0.4;
    expect(stats.reductionDose).toBeCloseTo(expected, 5);
  });

  it('窑位气氛倍率线性缩放还原剂量', () => {
    const base = integrateCurve(curve);
    const pos = kiln.positions[0];
    const atPos = integrateCurve(curve, pos);
    expect(atPos.reductionDose).toBeCloseTo(base.reductionDose * pos.atmosphereMul, 5);
  });

  it('窑位温偏叠加到峰值温度', () => {
    const base = integrateCurve(curve);
    for (const pos of kiln.positions) {
      const atPos = integrateCurve(curve, pos);
      expect(atPos.peakTempC).toBeCloseTo(base.peakTempC + pos.tempOffsetC, 5);
    }
  });

  it('无还原段时还原窗口为 null、剂量为 0', () => {
    const oxidized: FiringCurve = {
      id: 'ox',
      name: 'ox',
      segments: [
        { id: '1', name: 'a', endTempC: 1000, durationMin: 100, atmosphere: 'oxidizing', reductionStrength: 0 },
        { id: '2', name: 'b', endTempC: 1280, durationMin: 100, atmosphere: 'neutral', reductionStrength: 0 },
      ],
    };
    const stats = integrateCurve(oxidized);
    expect(stats.reductionDose).toBe(0);
    expect(stats.reductionWindow).toBeNull();
  });
});
