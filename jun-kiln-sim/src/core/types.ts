// 全局核心数据类型

/** 参与钧釉表达的氧化物（按塞格式常用集合） */
export type OxideId =
  | 'SiO2' | 'Al2O3' | 'Fe2O3' | 'CuO' | 'TiO2' | 'MnO' | 'P2O5'
  | 'CaO' | 'MgO' | 'K2O' | 'Na2O' | 'ZnO' | 'SnO2' | 'CoO';

export type OxideRole = 'acidic' | 'amphoteric' | 'flux' | 'colorant' | 'opacifier';

export interface OxideInfo {
  id: OxideId;
  name: string;
  /** 摩尔质量 g/mol */
  molarMass: number;
  role: OxideRole;
  /** 塞格式里归在哪个组 */
  segerGroup: 'acid' | 'amph' | 'flux';
}

/** 釉方：以氧化物质量百分比录入 */
export interface GlazeRecipe {
  id: string;
  name: string;
  comment: string;
  /** key: OxideId, value: wt%，可缺省为 0 */
  oxides: Partial<Record<OxideId, number>>;
  /** 施釉方式，决定釉层厚度分布 */
  application: GlazeApplication;
  /** 基础釉层厚度 mm（施釉量基准） */
  baseThicknessMm: number;
  /** 多层釉：内层配方 id + 厚度，可空 */
  underLayer?: { recipeId: string; thicknessMm: number } | null;
  createdAt: number;
  updatedAt: number;
}

export type GlazeApplication = 'dip' | 'spray' | 'brush' | 'pour';

/** 塞格式（实验式）计算结果 */
export interface SegerFormula {
  /** 各组摩尔数（已按熔剂和=1归一） */
  flux: Partial<Record<OxideId, number>>;
  amph: Partial<Record<OxideId, number>>;
  acid: Partial<Record<OxideId, number>>;
  /** 未归一的原始摩尔数 */
  rawMoles: Partial<Record<OxideId, number>>;
  /** 归一系数：1 / 熔剂摩尔和 */
  unityFactor: number;
  silicaAluminaRatio: number;
  totalInputPct: number;
  /** 关键着色氧化物 wt%（输入口径） */
  cuoWtPct: number;
  fe2o3WtPct: number;
}

export interface ChemistryWarning {
  level: 'info' | 'warn' | 'danger';
  message: string;
}

/** 器型：轮廓线旋转（lathe）或外部 OBJ */
export interface Vessel {
  id: string;
  name: string;
  kind: 'lathe' | 'obj';
  /** lathe：母线控制点 (r, y)，y 单位按归一化高度 0..height */
  profile?: { r: number; y: number }[];
  height: number;
  /** 壁厚（用于封口与内壁） */
  wallMm: number;
  radialSegments: number;
  /** obj 来源记录 */
  objName?: string;
  objSummary?: string;
  createdAt: number;
}

/** 窑位 */
export interface KilnSlot {
  id: string;
  name: string;
  /** 窑内坐标，单位 m，x 横向、z 纵深、y 高度 */
  x: number;
  y: number;
  z: number;
  /** 相对标准烧成温度的偏差 ℃（正=偏热） */
  tempBias: number;
  /** 气氛偏差：正=偏氧化，负=偏还原，范围约 -1..1 */
  atmosphereBias: number;
  occupied?: boolean;
}

/** 烧成曲线分段 */
export interface FiringSegment {
  id: string;
  name: string;
  /** 起始温度 ℃ */
  fromTemp: number;
  /** 目标温度 ℃ */
  toTemp: number;
  /** 用时 分钟 */
  durationMin: number;
  /** 气氛：1 强氧化 … -1 强还原，0 中性 */
  atmosphere: number;
}

export interface FiringCurve {
  id: string;
  name: string;
  comment: string;
  segments: FiringSegment[];
  createdAt: number;
  updatedAt: number;
}

/** 一次推演的输入参数（全部可序列化，决定输出） */
export interface SimParams {
  recipeId: string;
  vesselId: string;
  slotId: string;
  curveId: string;
  /** 全局随机种子：同参数同种子必须逐字节一致 */
  seed: number;
  /** 厚度倍率，默认 1；验证"釉厚翻倍颜色走向"用 2 */
  thicknessScale: number;
  /** 还原强度整体倍率 */
  reductionScale: number;
}

/** 每个顶点的推演结果（compute 写出，结构与 WGSL SimVertex 对齐） */
export interface SimVertex {
  /** 实际局部釉厚 mm */
  thickness: number;
  /** 该顶点实际烧成峰值温度 ℃ */
  localPeakTemp: number;
  /** 还原深度 0..1 */
  reduction: number;
  /** 铜红强度 0..1 */
  copperRed: number;
  /** 天青强度 0..1 */
  celadon: number;
  /** 乳浊度 0..1 */
  opalescence: number;
  /** 蚯蚓走泥纹 mask 0..1 */
  earthworm: number;
  /** 开片 mask 0..1 */
  crackle: number;
  /** 气泡密度 0..1 */
  bubble: number;
  /** 流淌后釉厚（向下堆积）mm */
  flowedThickness: number;
  /** 流动方向（模型空间 xy 分量） */
  flowX: number;
  flowY: number;
  /** 最终基础釉色线性 rgb 0..1（未含高光） */
  colorR: number;
  colorG: number;
  colorB: number;
  _pad: number;
}

/** 窑内温度场采样（用于 2D 可视化） */
export interface TempFieldSample {
  x: number;
  z: number;
  temp: number;
  reduction: number;
}

export type RouteName =
  | 'glazes'
  | 'vessels'
  | 'loading'
  | 'firing'
  | 'preview'
  | 'compare';
