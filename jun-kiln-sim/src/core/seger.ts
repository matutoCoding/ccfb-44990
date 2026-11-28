import { OXIDES, COLORANT_RANGE, SEGER_GUIDE } from './chemistry';
import type { GlazeRecipe, SegerFormula, ChemistryWarning, OxideId } from './types';

/**
 * 塞格式（釉式）换算：
 * wt% / 摩尔质量 -> 摩尔数 -> 以熔剂组（R2O+RO）摩尔和为 1 归一。
 * 纯函数，同样输入永远同样输出。
 */
export function computeSegerFormula(recipe: GlazeRecipe): SegerFormula {
  const rawMoles: Partial<Record<OxideId, number>> = {};
  let totalInputPct = 0;
  for (const id of Object.keys(recipe.oxides) as OxideId[]) {
    const wt = recipe.oxides[id] ?? 0;
    totalInputPct += wt;
    rawMoles[id] = wt / OXIDES[id].molarMass;
  }

  let fluxSum = 0;
  for (const id of Object.keys(rawMoles) as OxideId[]) {
    if (OXIDES[id].segerGroup === 'flux') fluxSum += rawMoles[id]!;
  }
  const unityFactor = fluxSum > 1e-9 ? 1 / fluxSum : 0;

  const flux: Partial<Record<OxideId, number>> = {};
  const amph: Partial<Record<OxideId, number>> = {};
  const acid: Partial<Record<OxideId, number>> = {};
  for (const id of Object.keys(rawMoles) as OxideId[]) {
    const v = rawMoles[id]! * unityFactor;
    const g = OXIDES[id].segerGroup;
    if (g === 'flux') flux[id] = v;
    else if (g === 'amph') amph[id] = v;
    else acid[id] = v;
  }

  const sio2 = acid.SiO2 ?? 0;
  const al2o3 = amph.Al2O3 ?? 0;
  const silicaAluminaRatio = al2o3 > 1e-9 ? sio2 / al2o3 : 0;

  return {
    flux, amph, acid, rawMoles, unityFactor,
    silicaAluminaRatio,
    totalInputPct,
    cuoWtPct: recipe.oxides.CuO ?? 0,
    fe2o3WtPct: recipe.oxides.Fe2O3 ?? 0,
  };
}

/** 配方化学告警：着色剂超常用范围、总量偏差、硅铝比异常 */
export function checkChemistry(recipe: GlazeRecipe): ChemistryWarning[] {
  const out: ChemistryWarning[] = [];
  const f = computeSegerFormula(recipe);

  if (Math.abs(f.totalInputPct - 100) > 1.0) {
    out.push({
      level: f.totalInputPct < 50 ? 'danger' : 'warn',
      message: `氧化物质量合计 ${f.totalInputPct.toFixed(1)}%，与 100% 偏差较大（塞格式按比例归一，不影响相对结果）`,
    });
  }

  for (const [id, r] of Object.entries(COLORANT_RANGE)) {
    const wt = recipe.oxides[id as OxideId] ?? 0;
    if (wt <= 0) continue;
    if (wt > r.hardMax) {
      out.push({ level: 'danger', message: `${r.label} ${wt.toFixed(2)}% 超过硬上限 ${r.hardMax}%，实际烧成大概率发黑、析晶或金属化` });
    } else if (wt > r.max) {
      out.push({ level: 'warn', message: `${r.label} ${wt.toFixed(2)}% 超出常用范围 ${r.min}~${r.max}%，窑变波动会明显放大` });
    } else if (wt < r.min) {
      out.push({ level: 'info', message: `${r.label} ${wt.toFixed(2)}% 低于常用下限 ${r.min}%，着色可能偏淡` });
    }
  }

  const r = SEGER_GUIDE.silicaAlumina;
  if (f.silicaAluminaRatio > 0 && (f.silicaAluminaRatio < r.min || f.silicaAluminaRatio > r.max)) {
    out.push({ level: 'info', message: `硅铝摩尔比 ${f.silicaAluminaRatio.toFixed(1)} 偏离钧釉常见区间 ${r.min}~${r.max}` });
  }
  if (!f.flux.CaO && !f.flux.MgO) {
    out.push({ level: 'warn', message: '缺少 CaO/MgO 碱土熔剂，高温黏度偏高，釉面流淌与铜红扩散都会受抑制' });
  }
  return out;
}

/** 塞格式分组的展示顺序 */
export function formatSegerTable(f: SegerFormula): { group: string; rows: [OxideId, number][] }[] {
  const pick = (m: Partial<Record<OxideId, number>>): [OxideId, number][] =>
    (Object.entries(m) as [OxideId, number][]).filter(([, v]) => v > 1e-6).sort((a, b) => b[1] - a[1]);
  return [
    { group: '熔剂 R₂O/RO（=1.000）', rows: pick(f.flux) },
    { group: '两性氧化物', rows: pick(f.amph) },
    { group: '酸性氧化物', rows: pick(f.acid) },
  ];
}
