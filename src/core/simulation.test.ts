import { describe, expect, it } from 'vitest';
import { makeSimulationInput, runSimulation } from './simulation';
import { beerLambert } from './color';
import { seedRecipes, seedShapes } from './seed';
import { defaultFiringCurve, defaultKilnLayout } from './kiln';
import type { SimulationConfig } from './types';
import { buildMesh } from './geometry';

const recipes = seedRecipes();
const shapes = seedShapes();
const kiln = defaultKilnLayout();
const curve = defaultFiringCurve();

function config(over: Partial<SimulationConfig> = {}): SimulationConfig {
  return {
    recipeId: 'recipe_jun_red_classic',
    shapeId: 'shape_meiping',
    kilnPositionId: 'kp_2',
    curveId: 'curve_jun_default',
    thicknessMul: 1,
    seed: 20240001,
    resolution: 128 as 256,
    ...over,
  };
}

function run(over: Partial<SimulationConfig> = {}) {
  const cfg = config(over);
  const recipe = recipes.find((r) => r.id === cfg.recipeId)!;
  const shape = shapes.find((s) => s.id === cfg.shapeId)!;
  const position = kiln.positions.find((p) => p.id === cfg.kilnPositionId)!;
  const input = makeSimulationInput(cfg, recipe, shape, position, curve);
  return runSimulation(input);
}

describe('确定性（同参数两次推演必须一模一样）', () => {
  it('全部釉场通道逐字节相等', () => {
    const a = run();
    const b = run();
    const channels: Array<keyof typeof a.field> = [
      'thickness', 'copperRed', 'skyCyan', 'opacity', 'bubbles', 'earthworm', 'crackle', 'flow',
    ];
    for (const ch of channels) {
      const fa = a.field[ch] as Float32Array;
      const fb = b.field[ch] as Float32Array;
      expect(fa.length).toBe(fb.length);
      for (let i = 0; i < fa.length; i++) {
        expect(fa[i]).toBe(fb[i]);
      }
    }
  });

  it('呈色吸收系数与统计也完全一致', () => {
    const a = run();
    const b = run();
    expect(a.bodyAbsorption).toEqual(b.bodyAbsorption);
    expect(a.redAbsorption).toEqual(b.redAbsorption);
    expect(a.stats).toEqual(b.stats);
  });

  it('不同种子产生不同结果（种子确实参与生成）', () => {
    const a = run({ seed: 111 });
    const b = run({ seed: 222 });
    let diff = 0;
    for (let i = 0; i < a.field.copperRed.length; i++) {
      if (a.field.copperRed[i] !== b.field.copperRed[i]) diff++;
    }
    expect(diff).toBeGreaterThan(a.field.copperRed.length / 4);
  });

  it('不同窑位产生不同结果', () => {
    const a = run({ kilnPositionId: 'kp_1' });
    const b = run({ kilnPositionId: 'kp_4' });
    expect(a.stats.peakTempC).not.toBe(b.stats.peakTempC);
  });
});

describe('厚度翻倍的颜色走向', () => {
  it('Beer–Lambert：厚度翻倍透射率等于原透射率的平方', () => {
    const absorption: [number, number, number] = [0.28, 1.55, 1.95];
    const t1 = beerLambert(absorption, 0.8);
    const t2 = beerLambert(absorption, 1.6);
    for (let c = 0; c < 3; c++) {
      expect(t2[c]).toBeCloseTo(t1[c] * t1[c], 6);
      expect(t2[c]).toBeLessThan(t1[c]);
    }
  });

  it('厚度翻倍后平均釉厚约为两倍（保留流淌误差容忍）', () => {
    const thin = run({ thicknessMul: 1 });
    const thick = run({ thicknessMul: 2 });
    const mean = (arr: Float32Array) => arr.reduce((s, v) => s + v, 0) / arr.length;
    const ratio = mean(thick.field.thickness) / mean(thin.field.thickness);
    expect(ratio).toBeGreaterThan(1.7);
    expect(ratio).toBeLessThan(2.1);
  });

  it('厚度翻倍后铜红/天青发育整体增强（光程更长，呈色加深）', () => {
    const thin = run({ thicknessMul: 1 });
    const thick = run({ thicknessMul: 2 });
    const mean = (arr: Float32Array) => arr.reduce((s, v) => s + v, 0) / arr.length;
    expect(mean(thick.field.copperRed)).toBeGreaterThan(mean(thin.field.copperRed));
    expect(mean(thick.field.opacity)).toBeGreaterThan(mean(thin.field.opacity));
  });

  it('口沿/底足薄釉区厚度明显低于器身中部（脱口物理基础）', () => {
    const recipe = recipes.find((r) => r.id === 'recipe_jun_red_classic')!;
    const shape = shapes.find((s) => s.id === 'shape_meiping')!;
    const mesh = buildMesh(shape, recipe.application);
    const rim: number[] = [];
    const foot: number[] = [];
    const middle: number[] = [];
    for (let i = 0; i < mesh.thicknessFactor.length; i++) {
      const h = mesh.height01[i];
      if (h > 0.9) rim.push(mesh.thicknessFactor[i]);
      else if (h < 0.08) foot.push(mesh.thicknessFactor[i]);
      else if (h > 0.4 && h < 0.7) middle.push(mesh.thicknessFactor[i]);
    }
    const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
    expect(avg(rim)).toBeLessThan(avg(middle) * 0.7);
    expect(avg(foot)).toBeLessThan(avg(middle) * 0.7);
  });
});

describe('施釉方式分布', () => {
  it('浇釉底心存在积釉增厚（显著高于同位置蘸釉）', () => {
    const pourRecipe = recipes.find((r) => r.id === 'recipe_iridescent_splatter')!;
    const dipRecipe = recipes.find((r) => r.id === 'recipe_jun_red_classic')!;
    const shape = shapes.find((s) => s.id === 'shape_meiping')!;
    const pourMesh = buildMesh(shape, pourRecipe.application); // pour
    const dipMesh = buildMesh(shape, dipRecipe.application); // dip
    const avgAt = (mesh: Float32Array[] | ReturnType<typeof buildMesh>) => {
      const m = mesh as ReturnType<typeof buildMesh>;
      const picked: number[] = [];
      for (let i = 0; i < m.thicknessFactor.length; i++) {
        if (m.height01[i] < 0.08 && m.radius01[i] < 0.4) picked.push(m.thicknessFactor[i]);
      }
      return picked.reduce((s, v) => s + v, 0) / picked.length;
    };
    expect(avgAt(pourMesh)).toBeGreaterThan(avgAt(dipMesh) * 1.4);
  });
});

describe('流淌方向', () => {
  it('釉量向下聚：底部 flow 场强于上部', () => {
    const result = run();
    const H = result.field.height;
    const W = result.field.width;
    let top = 0;
    let bottom = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const v = result.field.flow[y * W + x];
        if (y < H * 0.25) top += v;
        if (y > H * 0.75) bottom += v;
      }
    }
    expect(bottom).toBeGreaterThan(top);
  });
});
