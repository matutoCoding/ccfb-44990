/**
 * Node 侧核心算法测试：esbuild 打包后执行。
 * 覆盖：塞格式换算、确定性（同参数两次完全一致）、釉厚翻倍走向、OBJ 解析。
 */
import { seedRecipes, seedVessels, seedSlots, seedCurves } from '../src/core/seed';
import { computeSegerFormula } from '../src/core/seger';
import { checkChemistry } from '../src/core/seger';
import { buildLathe, parseObj } from '../src/core/geometry';
import { runCpuSim, summarize } from '../src/core/simCpu';
import { localPeakTemp, localReduction } from '../src/core/kiln';
import { seedFromString } from '../src/core/random';

let failures = 0;
function assert(cond: boolean, msg: string) {
  if (cond) console.log(`  ✓ ${msg}`);
  else { failures++; console.error(`  ✗ ${msg}`); }
}

const recipes = seedRecipes();
const vessels = seedVessels();
const slots = seedSlots();
const curves = seedCurves();
const vessel = vessels[0]; // 梅瓶
const mesh = buildLathe(vessel.profile!, vessel.radialSegments, vessel.height);

console.log(`测试数据：${recipes.length} 配方 / ${vessels.length} 器型 / ${slots.length} 窑位 / ${curves.length} 曲线`);
console.log(`梅瓶网格：${mesh.vertexCount} 顶点，${mesh.indexCount / 3} 面`);

// 1. 塞格式
console.log('\n[1] 塞格式换算');
{
  const f = computeSegerFormula(recipes[0]);
  const fluxSum = Object.values(f.flux).reduce((a, b) => a + b, 0);
  assert(Math.abs(fluxSum - 1) < 1e-9, `熔剂组归一为 1（实际 ${fluxSum.toFixed(6)}）`);
  assert(f.silicaAluminaRatio > 5 && f.silicaAluminaRatio < 15, `硅铝比在合理区间（${f.silicaAluminaRatio.toFixed(2)}）`);
  assert(f.acid.SiO2! > 3, `SiO2 为最大酸性组分（${f.acid.SiO2!.toFixed(2)}）`);
  const f2 = computeSegerFormula(structuredClone(recipes[0]));
  assert(JSON.stringify(f) === JSON.stringify(f2), '同配方两次换算结果 JSON 完全一致');
}

// 2. 化学告警
console.log('\n[2] 着色剂超限提醒');
{
  const wj = recipes.find((r) => r.name === '乌金墨釉')!;
  const warns = checkChemistry(wj);
  assert(warns.some((w) => w.level === 'danger' || w.level === 'warn'), `乌金墨釉触发超限告警（${warns.length} 条）`);
  const normal = checkChemistry(recipes[0]);
  assert(!normal.some((w) => w.level === 'danger'), '宋钧天青无 danger 级告警');
}

// 3. 确定性
console.log('\n[3] 推演确定性（同参数两次必须一模一样）');
{
  const recipe = recipes[1]; // 玫瑰紫
  const slot = slots[5], curve = curves[0];
  const seed = seedFromString('determinism-test');
  const args = { mesh, recipe, underRecipe: null, curve, slot, seed, thicknessScale: 1, reductionScale: 1 };
  const a = runCpuSim(args);
  const b = runCpuSim({ ...args });
  assert(a.length === b.length, '两次顶点数相同');
  let maxDelta = 0, mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    const ka = Object.keys(a[i]) as (keyof typeof a[number])[];
    for (const k of ka) {
      const d = Math.abs((a[i][k] as number) - (b[i][k] as number));
      if (d > 0) mismatch++;
      maxDelta = Math.max(maxDelta, d);
    }
  }
  assert(mismatch === 0, `逐字段零偏差（${a.length} 顶点，最大偏差 ${maxDelta}）`);
  // 换种子必须不同
  const c = runCpuSim({ ...args, seed: seed + 999 });
  const diff = c.reduce((n, v, i) => n + (v.copperRed !== a[i].copperRed ? 1 : 0), 0);
  assert(diff > 0, `换种子后结果变化（${diff} 顶点铜红值不同）`);
}

// 4. 釉厚翻倍
console.log('\n[4] 釉厚翻倍颜色走向');
{
  const recipe = recipes.find((r) => r.name === '玫瑰紫')!;
  const slot = slots[5], curve = curves[0];
  const base = { mesh, recipe, underRecipe: null, curve, slot, seed: seedFromString('thickness'), reductionScale: 1 };
  const s1 = summarize(runCpuSim({ ...base, thicknessScale: 1 }), curve);
  const s2 = summarize(runCpuSim({ ...base, thicknessScale: 2 }), curve);
  console.log(`  ×1: 釉厚 ${s1.avgFlow.toFixed(3)} 铜红 ${(s1.avgRed * 100).toFixed(1)}% 天青 ${(s1.avgCeladon * 100).toFixed(1)}% 开片 ${(s1.crackleCoverage * 100).toFixed(1)}%`);
  console.log(`  ×2: 釉厚 ${s2.avgFlow.toFixed(3)} 铜红 ${(s2.avgRed * 100).toFixed(1)}% 天青 ${(s2.avgCeladon * 100).toFixed(1)}% 开片 ${(s2.crackleCoverage * 100).toFixed(1)}%`);
  assert(s2.avgFlow > s1.avgFlow * 1.5, '翻倍后平均釉厚显著增加（流淌堆积）');
  assert(s2.avgRed >= s1.avgRed - 0.02, '铜红不反常衰退');
  assert(s2.crackleCoverage >= s1.crackleCoverage - 0.02, '开片不反常减少');
  assert(s2.avgThickness > s1.avgThickness * 1.8, '未流淌前局部厚度近似翻倍');
}

// 5. 还原 vs 氧化
console.log('\n[5] 气氛对铜红的决定性');
{
  const recipe = recipes.find((r) => r.name === '朱砂红')!;
  const slot = slots[5];
  const redCurve = curves[0], oxCurve = curves[2];
  const base = { mesh, recipe, underRecipe: null, slot, seed: 12345, thicknessScale: 1, reductionScale: 1 };
  const red = summarize(runCpuSim({ ...base, curve: redCurve }), redCurve);
  const ox = summarize(runCpuSim({ ...base, curve: oxCurve }), oxCurve);
  console.log(`  还原焰铜红 ${(red.avgRed * 100).toFixed(1)}% vs 氧化焰 ${(ox.avgRed * 100).toFixed(1)}%`);
  assert(red.avgRed > ox.avgRed + 0.05, '强还原曲线铜红显著高于氧化焰');
}

// 6. 窑位温度差异
console.log('\n[6] 窑位差异');
{
  const curve = curves[0];
  const temps = slots.map((sl) => localPeakTemp(curve, sl, 777));
  console.log(`  峰温范围 ${Math.min(...temps).toFixed(0)} ~ ${Math.max(...temps).toFixed(0)} ℃`);
  assert(Math.max(...temps) - Math.min(...temps) > 30, '不同窑位峰温有显著差异');
  const reds = slots.map((sl) => localReduction(curve, sl, 1));
  assert(Math.max(...reds) > Math.min(...reds), '不同窑位还原指数有差异');
}

// 7. OBJ 解析
console.log('\n[7] OBJ 解析');
{
  const obj = `# test cube
v 0 0 0
v 10 0 0
v 10 20 0
v 0 20 0
f 1 2 3
f 1 3 4
`;
  const { mesh: m, summary } = parseObj(obj);
  assert(m.vertexCount === 4 && m.indexCount === 6, `四边形面三角扇化成功（${summary}）`);
  let threw = false;
  try { parseObj('garbage no data'); } catch { threw = true; }
  assert(threw, '无效 OBJ 抛错');
}

console.log(failures === 0 ? `\n全部通过 ✓` : `\n${failures} 项失败 ✗`);
if (failures) process.exit(1);
