import { describe, expect, it } from 'vitest';
import {
  OXIDE_META,
  chemistryWarnings,
  normalizeMassPct,
  toSeger,
  buildColorModel,
  reductionLevel,
} from './chemistry';
import { seedRecipes } from './seed';
import type { GlazeRecipe } from './types';

function recipe(over: Partial<GlazeRecipe> = {}): GlazeRecipe {
  return {
    id: 't',
    name: 't',
    note: '',
    oxides: {
      SiO2: 62, Al2O3: 12, Fe2O3: 1.5, CaO: 14, MgO: 2,
      K2O: 4, Na2O: 1.5, CuO: 0.8, P2O5: 1, SnO2: 1.2,
    },
    application: 'dip',
    baseThicknessMm: 0.9,
    secondLayerId: null,
    createdAt: 0,
    updatedAt: 0,
    ...over,
  };
}

describe('塞格式换算', () => {
  it('质量百分比自动归一化到 100', () => {
    const normalized = normalizeMassPct({ SiO2: 30, Al2O3: 20, CaO: 50 } as GlazeRecipe['oxides']);
    const sum = Object.values(normalized).reduce((s, v) => s + (v ?? 0), 0);
    expect(sum).toBeCloseTo(100, 6);
    expect(normalized.SiO2).toBeCloseTo(30, 6);
  });

  it('助熔剂摩尔数归一化后之和为 1', () => {
    const seger = toSeger(recipe());
    const fluxSum = Object.entries(seger.normalized)
      .filter(([id]) => OXIDE_META[id as keyof typeof OXIDE_META].group === 'flux')
      .reduce((s, [, v]) => s + (v ?? 0), 0);
    expect(fluxSum).toBeCloseTo(1, 5);
  });

  it('相同输入两次换算结果严格相等（纯函数）', () => {
    const a = toSeger(recipe());
    const b = toSeger(recipe());
    expect(JSON.stringify(a.normalized)).toBe(JSON.stringify(b.normalized));
  });

  it('硅铝比随 SiO2 升高而增大', () => {
    const low = toSeger(recipe({ oxides: { SiO2: 50, Al2O3: 20, CaO: 20, K2O: 10 } }));
    const high = toSeger(recipe({ oxides: { SiO2: 70, Al2O3: 10, CaO: 12, K2O: 8 } }));
    expect(high.ratios.silicaAlumina).toBeGreaterThan(low.ratios.silicaAlumina);
  });
});

describe('超常用范围预警', () => {
  it('种子数据中的高铜试验釉必须触发 CuO 预警', () => {
    const overload = seedRecipes().find((r) => r.id === 'recipe_overload_copper')!;
    const warnings = chemistryWarnings(overload);
    expect(warnings.some((w) => w.oxide === 'CuO')).toBe(true);
  });

  it('常规钧红釉不应有 CuO 超标预警', () => {
    const classic = seedRecipes().find((r) => r.id === 'recipe_jun_red_classic')!;
    const warnings = chemistryWarnings(classic);
    expect(warnings.some((w) => w.oxide === 'CuO')).toBe(false);
  });

  it('Fe2O3 超上限时给出预警', () => {
    const warnings = chemistryWarnings(
      recipe({ oxides: { SiO2: 55, Al2O3: 12, Fe2O3: 9, CaO: 16, K2O: 8 } }),
    );
    expect(warnings.some((w) => w.oxide === 'Fe2O3')).toBe(true);
  });
});

describe('呈色模型', () => {
  it('还原剂量越大，还原程度越高且有界', () => {
    expect(reductionLevel(0)).toBe(0);
    expect(reductionLevel(55)).toBeCloseTo(0.5, 5);
    expect(reductionLevel(110)).toBeCloseTo(1, 5);
    expect(reductionLevel(500)).toBe(1);
  });

  it('弱还原与标准还原能拉开还原程度（不被提前饱和）', () => {
    const weak = reductionLevel(30);
    const standard = reductionLevel(124);
    expect(standard - weak).toBeGreaterThan(0.5);
  });

  it('强还原 + 含铜配方的铜红潜能显著高于氧化气氛', () => {
    const base = recipe();
    const massPct = toSeger(base).massPct;
    const reduced = buildColorModel({ massPct, peakTempC: 1280, reductionDose: 8, soakMin: 40 });
    const oxidized = buildColorModel({ massPct, peakTempC: 1280, reductionDose: 0, soakMin: 40 });
    expect(reduced.redPotential).toBeGreaterThan(oxidized.redPotential * 2);
    expect(oxidized.amberPotential).toBeGreaterThan(reduced.amberPotential);
  });
});
