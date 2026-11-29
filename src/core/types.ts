// ============================================================================
// 核心数据模型 —— 釉方 / 器型 / 装窑 / 烧成 / 仿真 / 项目
// ============================================================================

/** 参与塞格式换算的常见氧化物 */
export const OXIDE_IDS = [
  'SiO2',
  'Al2O3',
  'Fe2O3',
  'TiO2',
  'CaO',
  'MgO',
  'K2O',
  'Na2O',
  'CuO',
  'P2O5',
  'SnO2',
  'MnO',
  'CoO',
] as const;

export type OxideId = (typeof OXIDE_IDS)[number];

/** 塞格式中的角色分组 */
export type SegerGroup = 'flux' | 'amphoteric' | 'acid';

/** 氧化物物理常量：摩尔质量、塞格式角色、常用质量分数区间（%，用于预警） */
export interface OxideMeta {
  id: OxideId;
  name: string;
  molarMass: number;
  group: SegerGroup;
  /** 常用质量分数范围 [min, max]，超出即预警；null 表示不做范围检查 */
  normalPct: [number, number] | null;
}

/** 釉方：氧化物质量百分比 + 施釉方式 */
export interface GlazeRecipe {
  id: string;
  name: string;
  note: string;
  /** 各氧化物质量百分比（%），未列出按 0 处理；录入时自动归一化到 100 */
  oxides: Partial<Record<OxideId, number>>;
  application: ApplicationMethod;
  /** 基础施釉厚度（mm），实际厚度还要经器型分布函数调制 */
  baseThicknessMm: number;
  /** 多层釉时的第二层配方 id；null 表示单层釉 */
  secondLayerId: string | null;
  createdAt: number;
  updatedAt: number;
}

export type ApplicationMethod = 'dip' | 'spray' | 'pour';

export interface SegerFormula {
  /** 摩尔数，按氧化物 id 索引 */
  moles: Partial<Record<OxideId, number>>;
  /** 归一化后的塞格式：助熔剂之和 = 1 */
  normalized: Partial<Record<OxideId, number>>;
  fluxSum: number;
  /** 常用经验比值：硅铝比、钙/碱金属比等 */
  ratios: {
    silicaAlumina: number;
    calciaAlkali: number;
  };
  /** 归一化后实际使用的质量百分比 */
  massPct: Partial<Record<OxideId, number>>;
}

export interface ChemistryWarning {
  level: 'info' | 'warn';
  oxide?: OxideId;
  message: string;
}

/** 轮廓线上的一个点：r = 半径（cm），y = 高度（cm），自底足指向口沿 */
export interface ProfilePoint {
  r: number;
  y: number;
}

export type ShapeSource =
  | { kind: 'lathe'; profile: ProfilePoint[]; segments: number }
  | { kind: 'obj'; text: string; fileName: string };

export interface VesselShape {
  id: string;
  name: string;
  source: ShapeSource;
  /** 模型包围盒高度（cm），OBJ 导入时按标称高度缩放 */
  nominalHeightCm: number;
  createdAt: number;
}

/** 三角网格（CPU 侧） */
export interface MeshData {
  positions: Float32Array; // vec3
  normals: Float32Array; // vec3
  uvs: Float32Array; // vec2
  indices: Uint32Array;
  /** 每个顶点的归一化高度 0(底)→1(口) */
  height01: Float32Array;
  /** 每个顶点到中轴的归一化半径（用于口沿/底足识别） */
  radius01: Float32Array;
  /** 每个顶点的施釉厚度系数（1 = 基础厚度），口沿/底足处变薄 */
  thicknessFactor: Float32Array;
  bounds: { minY: number; maxY: number; maxR: number };
}

export type KilnZone = 'oxidizing' | 'neutral' | 'reducing';

/** 窑位：窑内空间坐标（0..1）+ 温气氛偏差 */
export interface KilnPosition {
  id: string;
  name: string;
  /** 0..1，x 横向、y 上下、z 前后（窑门方向） */
  x: number;
  y: number;
  z: number;
  /** 相对曲线设定温度的偏差（℃） */
  tempOffsetC: number;
  /** 还原期相对气氛强度倍率，1 = 标准 */
  atmosphereMul: number;
  zone: KilnZone;
}

export interface KilnLayout {
  id: string;
  name: string;
  /** 窑内标称最高温（℃） */
  peakTempC: number;
  positions: KilnPosition[];
}

/** 烧成曲线一段 */
export interface FiringSegment {
  id: string;
  name: string;
  /** 段末温度（℃） */
  endTempC: number;
  /** 段时长（分钟） */
  durationMin: number;
  atmosphere: KilnZone;
  /** 还原气氛浓度 0..1（仅还原段生效），CO 体积百分比的代理量 */
  reductionStrength: number;
}

export interface FiringCurve {
  id: string;
  name: string;
  segments: FiringSegment[];
}

/** 曲线积分结果：每个窑位实际经历的热历史 */
export interface FiringStats {
  peakTempC: number;
  /** 还原剂量：还原段 ∫浓度 dt（分钟·浓度单位） */
  reductionDose: number;
  /** 高温保温时长（≥1150℃ 的分钟数） */
  soakMin: number;
  /** 升温速率均值（℃/min） */
  avgRampRate: number;
  /** 还原起止时间（分钟） */
  reductionWindow: { startMin: number; endMin: number } | null;
}

/** 仿真输入：一次窑变推演的完整参数 */
export interface SimulationConfig {
  recipeId: string;
  shapeId: string;
  kilnPositionId: string;
  curveId: string;
  /** 厚度倍率，默认 1；用于验证厚度翻倍的颜色走向 */
  thicknessMul: number;
  /** 随机种子；相同输入 + 相同种子必须逐字节复现 */
  seed: number;
  resolution: 256 | 512 | 1024;
}

/** 烘焙后的釉场数据（CPU），再上传为 GPU 纹理 */
export interface GlazeField {
  width: number;
  height: number;
  /** 实际釉厚（mm） */
  thickness: Float32Array;
  /** 铜红发育度 0..1 */
  copperRed: Float32Array;
  /** 天青发育度 0..1 */
  skyCyan: Float32Array;
  /** 乳浊度 0..1 */
  opacity: Float32Array;
  /** 气泡密度 0..1 */
  bubbles: Float32Array;
  /** 蚯蚓走泥纹强度 0..1 */
  earthworm: Float32Array;
  /** 开片强度 0..1 */
  crackle: Float32Array;
  /** 流淌累积量（下聚）0..1 */
  flow: Float32Array;
}

export interface SimulationResult {
  config: SimulationConfig;
  field: GlazeField;
  stats: FiringStats;
  /** 配方在该工况下的本体吸收系数（RGB，每毫米），供渲染器使用 */
  bodyAbsorption: [number, number, number];
  /** 铜红/天青两种呈色的吸收系数（RGB，每毫米） */
  redAbsorption: [number, number, number];
  cyanAbsorption: [number, number, number];
  /** 散射染色（RGB，0..1） */
  scatterTint: [number, number, number];
  createdAt: number;
}

/** 持久化在 IndexedDB 中的对比快照 */
export interface ComparisonRecord {
  id: string;
  name: string;
  left: SimulationConfig;
  right: SimulationConfig;
  createdAt: number;
}

export type StoreName =
  | 'recipes'
  | 'shapes'
  | 'kilns'
  | 'curves'
  | 'comparisons';
