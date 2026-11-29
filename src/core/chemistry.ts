// ============================================================================
// 釉化学：氧化物常量、塞格式（Seger formula）换算、超范围预警、呈色吸收模型
// 本模块为纯函数，输入相同则输出严格一致
// ============================================================================

import type {
  ChemistryWarning,
  GlazeRecipe,
  OxideId,
  OxideMeta,
  SegerFormula,
} from './types';
import { clamp, clamp01 } from './rng';

/** 氧化物摩尔质量（g/mol）与塞格式角色；normalPct 为钧釉常用质量分数区间 */
export const OXIDE_META: Record<OxideId, OxideMeta> = {
  SiO2: { id: 'SiO2', name: '二氧化硅', molarMass: 60.08, group: 'acid', normalPct: [45, 75] },
  Al2O3: { id: 'Al2O3', name: '三氧化二铝', molarMass: 101.96, group: 'amphoteric', normalPct: [6, 18] },
  Fe2O3: { id: 'Fe2O3', name: '三氧化二铁', molarMass: 159.69, group: 'flux', normalPct: [0.3, 5] },
  TiO2: { id: 'TiO2', name: '二氧化钛', molarMass: 79.87, group: 'acid', normalPct: [0, 1.2] },
  CaO: { id: 'CaO', name: '氧化钙', molarMass: 56.08, group: 'flux', normalPct: [6, 22] },
  MgO: { id: 'MgO', name: '氧化镁', molarMass: 40.3, group: 'flux', normalPct: [0.5, 6] },
  K2O: { id: 'K2O', name: '氧化钾', molarMass: 94.2, group: 'flux', normalPct: [1, 8] },
  Na2O: { id: 'Na2O', name: '氧化钠', molarMass: 61.98, group: 'flux', normalPct: [0.3, 6] },
  CuO: { id: 'CuO', name: '氧化铜', molarMass: 79.55, group: 'flux', normalPct: [0.1, 3.5] },
  P2O5: { id: 'P2O5', name: '五氧化二磷', molarMass: 141.94, group: 'acid', normalPct: [0, 2.5] },
  SnO2: { id: 'SnO2', name: '二氧化锡', molarMass: 150.71, group: 'amphoteric', normalPct: [0, 8] },
  MnO: { id: 'MnO', name: '氧化锰', molarMass: 70.94, group: 'flux', normalPct: [0, 2] },
  CoO: { id: 'CoO', name: '氧化钴', molarMass: 74.93, group: 'flux', normalPct: [0, 1] },
};

/** 归一化质量百分比到 100%，返回新对象 */
export function normalizeMassPct(
  oxides: Partial<Record<OxideId, number>>,
): Partial<Record<OxideId, number>> {
  const entries = Object.entries(oxides).filter(
    ([, v]) => typeof v === 'number' && v > 0,
  ) as Array<[OxideId, number]>;
  const sum = entries.reduce((s, [, v]) => s + v, 0);
  const out: Partial<Record<OxideId, number>> = {};
  if (sum <= 0) return out;
  for (const [id, v] of entries) out[id] = (v / sum) * 100;
  return out;
}

/**
 * 塞格式换算：
 * 1. 质量% → 摩尔数（除以摩尔质量）
 * 2. 助熔剂（flux）摩尔数之和归一化为 1
 */
export function toSeger(recipe: GlazeRecipe): SegerFormula {
  const massPct = normalizeMassPct(recipe.oxides);
  const moles: Partial<Record<OxideId, number>> = {};
  let fluxSum = 0;
  for (const [idStr, pct] of Object.entries(massPct)) {
    const id = idStr as OxideId;
    const m = (pct as number) / OXIDE_META[id].molarMass;
    moles[id] = m;
    if (OXIDE_META[id].group === 'flux') fluxSum += m;
  }
  const normalized: Partial<Record<OxideId, number>> = {};
  if (fluxSum > 0) {
    for (const [id, m] of Object.entries(moles)) {
      normalized[id as OxideId] = (m as number) / fluxSum;
    }
  }
  const get = (id: OxideId): number => normalized[id] ?? 0;
  const silicaAlumina = get('Al2O3') > 0 ? get('SiO2') / get('Al2O3') : Infinity;
  const alkali = get('K2O') + get('Na2O');
  const calciaAlkali = alkali > 0 ? get('CaO') / alkali : Infinity;
  return {
    moles,
    normalized,
    fluxSum,
    ratios: { silicaAlumina, calciaAlkali },
    massPct,
  };
}

/** 质量百分比（归一化后）超常用范围预警；另含硅铝比经验检查 */
export function chemistryWarnings(recipe: GlazeRecipe): ChemistryWarning[] {
  const seger = toSeger(recipe);
  const warnings: ChemistryWarning[] = [];
  for (const [idStr, pct] of Object.entries(seger.massPct)) {
    const id = idStr as OxideId;
    const meta = OXIDE_META[id];
    if (!meta.normalPct) continue;
    const [lo, hi] = meta.normalPct;
    const v = pct as number;
    if (v < lo) {
      warnings.push({
        level: 'warn',
        oxide: id,
        message: `${meta.name}(${id}) 质量分数 ${v.toFixed(2)}% 低于常用下限 ${lo}%`,
      });
    } else if (v > hi) {
      warnings.push({
        level: 'warn',
        oxide: id,
        message: `${meta.name}(${id}) 质量分数 ${v.toFixed(2)}% 超出常用上限 ${hi}%`,
      });
    }
  }
  const { silicaAlumina } = seger.ratios;
  if (Number.isFinite(silicaAlumina)) {
    if (silicaAlumina < 4) {
      warnings.push({
        level: 'info',
        message: `硅铝摩尔比 ${silicaAlumina.toFixed(2)} 偏低，釉面易发木、易开裂`,
      });
    } else if (silicaAlumina > 12) {
      warnings.push({
        level: 'info',
        message: `硅铝摩尔比 ${silicaAlumina.toFixed(2)} 偏高，高温粘度大、流淌弱`,
      });
    }
  }
  const cuo = seger.massPct.CuO ?? 0;
  if (cuo > 2) {
    warnings.push({
      level: 'warn',
      oxide: 'CuO',
      message: `CuO 达 ${cuo.toFixed(2)}%，还原下易积黑发闷，钧红常用 0.3%~1.5%`,
    });
  }
  return warnings;
}

// ----------------------------------------------------------------------------
// 呈色模型（经验模型，校准到"厚度翻倍颜色走向合理"这一硬指标）
// 吸收系数单位：每毫米；渲染器按 Beer–Lambert 定律逐像素积分
// ----------------------------------------------------------------------------

/** 透明基础釉（钙碱灰釉）本体的弱吸收，略暖 */
export const BASE_GLAZE_ABSORPTION: [number, number, number] = [0.06, 0.075, 0.11];
/** 铜红：Cu 胶体颗粒对绿、蓝通道强吸收，呈现朱红/玫瑰紫 */
export const COPPER_RED_ABSORPTION: [number, number, number] = [0.28, 1.55, 1.95];
/** 天青：Fe²⁺ 对红端吸收，呈现蓝青 */
export const SKY_CYAN_ABSORPTION: [number, number, number] = [1.05, 0.34, 0.16];
/** 铁钛杂质的黄褐色调，氧化气氛下显著 */
export const IRON_AMBER_ABSORPTION: [number, number, number] = [0.5, 0.85, 1.35];

export interface ColorModelInput {
  /** 归一化质量百分比 */
  massPct: Partial<Record<OxideId, number>>;
  /** 峰值温度（℃，窑位偏差后） */
  peakTempC: number;
  /** 还原剂量 ∫还原浓度 dt */
  reductionDose: number;
  /** 高温保温分钟数 */
  soakMin: number;
}

export interface ColorModelOutput {
  /** 铜红整体发育潜能 0..1（不含厚度调制） */
  redPotential: number;
  /** 天青整体发育潜能 0..1 */
  cyanPotential: number;
  /** 氧化泛黄程度 0..1 */
  amberPotential: number;
  bodyAbsorption: [number, number, number];
  redAbsorption: [number, number, number];
  cyanAbsorption: [number, number, number];
  /** 次表面散射染色（线性 RGB 0..1） */
  scatterTint: [number, number, number];
}

/**
 * 还原剂量 → 还原程度 0..1。
 * 剂量 = Σ(还原段分钟数 × 还原浓度)，典型钧瓷曲线落在 30~130 区间，
 * 取 110 为饱和尺度：标准还原接近充分，弱还原/短还原能明显拉开差距。
 */
export function reductionLevel(dose: number): number {
  return clamp01(dose / 110);
}

/** 温度窗：钧红最佳成胶温度约 1260~1300℃，过热则胶体回溶 */
export function tempWindow(tempC: number, lo: number, hi: number, rolloff: number): number {
  if (tempC < lo || tempC > hi) {
    const over = tempC < lo ? lo - tempC : tempC - hi;
    return Math.exp(-over / rolloff);
  }
  return 1;
}

export function buildColorModel(input: ColorModelInput): ColorModelOutput {
  const pct = input.massPct;
  const cuo = pct.CuO ?? 0;
  const fe2o3 = pct.Fe2O3 ?? 0;
  const p2o5 = p2o5Safe(pct);
  const sno2 = pct.SnO2 ?? 0;

  const redLevel = reductionLevel(input.reductionDose);
  const tempFit = tempWindow(input.peakTempC, 1240, 1305, 45);
  // 保温促进胶体 Cu⁰ 成核长大
  const soakFit = clamp01(input.soakMin / 40);

  // 铜红：CuO 含量 ~1% 接近饱和；SnO2/P2O5 作胶体保护剂促进呈红
  const cuSaturation = 1 - Math.exp(-cuo / 0.9);
  const protector = clamp01(0.6 + 0.25 * sno2 + 0.15 * p2o5);
  const redPotential = clamp01(
    cuSaturation * (0.35 * redLevel + 0.65 * Math.pow(redLevel, 1.5)) * tempFit *
      (0.55 + 0.45 * soakFit) * protector,
  );

  // 天青：Fe2O3 在还原下转 Fe²⁺；与铜红互斥，铜多则天青被压
  const feSaturation = 1 - Math.exp(-fe2o3 / 1.4);
  const cyanPotential = clamp01(
    feSaturation * (0.25 + 0.75 * redLevel) * tempWindow(input.peakTempC, 1220, 1310, 55) *
      (1 - 0.55 * cuSaturation),
  );

  // 氧化气氛 + 铁 → 酱黄/茶叶末
  const amberPotential = clamp01(feSaturation * (1 - redLevel) * 0.9);

  // 吸收系数随发色剂浓度放大（厚度效应由 Beer–Lambert 承担）
  const redScale = 0.35 + redPotential * 1.15;
  const cyanScale = 0.3 + cyanPotential * 1.1;
  const redAbs: [number, number, number] = [
    COPPER_RED_ABSORPTION[0] * redScale,
    COPPER_RED_ABSORPTION[1] * redScale,
    COPPER_RED_ABSORPTION[2] * redScale,
  ];
  const cyanAbs: [number, number, number] = [
    SKY_CYAN_ABSORPTION[0] * cyanScale,
    SKY_CYAN_ABSORPTION[1] * cyanScale,
    SKY_CYAN_ABSORPTION[2] * cyanScale,
  ];
  const bodyAbs: [number, number, number] = [
    BASE_GLAZE_ABSORPTION[0] + IRON_AMBER_ABSORPTION[0] * amberPotential * 0.5,
    BASE_GLAZE_ABSORPTION[1] + IRON_AMBER_ABSORPTION[1] * amberPotential * 0.5,
    BASE_GLAZE_ABSORPTION[2] + IRON_AMBER_ABSORPTION[2] * amberPotential * 0.5,
  ];

  // 乳浊散射：SnO2/P2O5 分相 + 还原气泡，染色偏向当时的主呈色
  const opal = clamp01(0.12 + sno2 * 0.06 + p2o5 * 0.1 + redLevel * 0.12);
  const scatterTint: [number, number, number] = [
    clamp(0.85 + redPotential * 0.15 - cyanPotential * 0.2, 0, 1),
    clamp(0.88 - redPotential * 0.25 + cyanPotential * 0.1, 0, 1),
    clamp(0.9 - redPotential * 0.1 + cyanPotential * 0.12, 0, 1),
  ];
  void opal;

  return {
    redPotential,
    cyanPotential,
    amberPotential,
    bodyAbsorption: bodyAbs,
    redAbsorption: redAbs,
    cyanAbsorption: cyanAbs,
    scatterTint,
  };
}

function p2o5Safe(pct: Partial<Record<OxideId, number>>): number {
  return pct.P2O5 ?? 0;
}
