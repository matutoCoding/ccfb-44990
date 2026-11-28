import type { GlazeRecipe, Vessel, KilnSlot, FiringCurve } from './types';
import { uid } from './random';

/** 12 个测试釉方：wt% 口径，SiO2 作为余量凑至 100% */
function recipe(
  name: string,
  comment: string,
  application: GlazeRecipe['application'],
  baseThicknessMm: number,
  oxides: GlazeRecipe['oxides'],
  extra?: Partial<GlazeRecipe>,
): GlazeRecipe {
  const now = 1_764_000_000_000;
  const rest = Object.values(oxides).reduce((a, b) => a + (b ?? 0), 0);
  const full = { ...oxides, SiO2: +(100 - rest).toFixed(2) };
  return {
    id: uid('rz'),
    name, comment,
    oxides: full,
    application,
    baseThicknessMm,
    underLayer: null,
    createdAt: now,
    updatedAt: now,
    ...extra,
  };
}

export function seedRecipes(): GlazeRecipe[] {
  return [
    recipe('宋钧天青', '石灰碱釉，弱还原下的经典天蓝', 'dip', 0.9, {
      Al2O3: 11.2, Fe2O3: 1.8, CuO: 0.12, TiO2: 0.3, CaO: 9.5, MgO: 1.8,
      K2O: 3.2, Na2O: 1.6, P2O5: 0.5, ZnO: 0.9, SnO2: 0.3, MnO: 0.08,
    }),
    recipe('玫瑰紫', '铜红挂紫，还原要足、釉要厚', 'dip', 1.05, {
      Al2O3: 10.8, Fe2O3: 2.2, CuO: 0.85, TiO2: 0.25, CaO: 10.2, MgO: 2.0,
      K2O: 3.5, Na2O: 1.4, P2O5: 0.6, ZnO: 0.5, SnO2: 0.5, MnO: 0.2,
    }),
    recipe('海棠红', '高铜高钙，窑位偏热时红得匀', 'pour', 1.1, {
      Al2O3: 10.5, Fe2O3: 1.6, CuO: 1.0, TiO2: 0.2, CaO: 10.8, MgO: 2.2,
      K2O: 3.0, Na2O: 1.5, P2O5: 0.7, ZnO: 0.4, SnO2: 0.3, MnO: 0.15,
    }),
    recipe('葡萄紫', '铜钴联用，紫色深沉', 'dip', 1.0, {
      Al2O3: 11.0, Fe2O3: 2.0, CuO: 1.1, CoO: 0.12, TiO2: 0.2, CaO: 9.8,
      MgO: 1.9, K2O: 3.4, Na2O: 1.3, P2O5: 0.8, SnO2: 0.6, MnO: 0.3,
    }),
    recipe('月白乳浊', '锡钛复合乳浊，着色剂压到最低', 'spray', 0.65, {
      Al2O3: 12.5, Fe2O3: 0.6, CuO: 0.05, TiO2: 1.2, SnO2: 2.5, CaO: 8.8,
      MgO: 1.5, K2O: 3.8, Na2O: 1.8, P2O5: 0.9, ZnO: 1.2, MnO: 0.05,
    }),
    recipe('雨过天青', '铜量极低，靠铁钛发蓝', 'spray', 0.55, {
      Al2O3: 11.5, Fe2O3: 1.2, CuO: 0.28, TiO2: 0.25, CaO: 10.0, MgO: 2.0,
      K2O: 3.3, Na2O: 1.7, P2O5: 0.55, ZnO: 0.8, SnO2: 0.4,
    }),
    recipe('朱砂红', '铜量顶到常用上限，强还原烧成', 'dip', 1.15, {
      Al2O3: 10.2, Fe2O3: 1.4, CuO: 1.25, TiO2: 0.15, CaO: 11.0, MgO: 2.3,
      K2O: 2.8, Na2O: 1.2, P2O5: 0.8, ZnO: 0.3, SnO2: 0.2, MnO: 0.1,
    }),
    recipe('胭脂红', '高磷高钾，红色偏向粉胭脂', 'brush', 0.75, {
      Al2O3: 11.8, Fe2O3: 0.9, CuO: 0.6, TiO2: 0.4, P2O5: 1.6, CaO: 9.2,
      MgO: 1.7, K2O: 4.0, Na2O: 2.0, ZnO: 1.0, SnO2: 0.8,
    }),
    recipe('窑变花釉', '铜铁锰混杂，天然花釉路线', 'pour', 1.2, {
      Al2O3: 10.6, Fe2O3: 2.8, CuO: 0.7, TiO2: 0.5, MnO: 0.6, CaO: 10.5,
      MgO: 2.1, K2O: 3.1, Na2O: 1.4, P2O5: 1.0, ZnO: 0.6, SnO2: 0.9,
    }),
    recipe('豆青釉', '高铁低铜，还原不足也站得住', 'dip', 0.85, {
      Al2O3: 12.0, Fe2O3: 2.6, CuO: 0.08, TiO2: 0.35, CaO: 9.0, MgO: 1.6,
      K2O: 3.6, Na2O: 1.9, P2O5: 0.5, ZnO: 0.7, SnO2: 0.3,
    }),
    recipe('炉钧釉', '低温炉烧，磷高、流淌重、斑点多', 'brush', 0.8, {
      Al2O3: 11.6, Fe2O3: 1.9, CuO: 0.5, TiO2: 0.3, P2O5: 2.2, CaO: 10.6,
      MgO: 2.4, K2O: 2.6, Na2O: 1.1, ZnO: 0.4, SnO2: 1.0, MnO: 0.25,
    }),
    recipe('乌金墨釉', '铁锰双高，故意压着报警线配的对照样', 'spray', 0.6, {
      Al2O3: 10.0, Fe2O3: 5.8, CuO: 0.3, MnO: 2.2, CoO: 0.4, TiO2: 0.4,
      CaO: 9.6, MgO: 1.8, K2O: 3.0, Na2O: 1.5, P2O5: 0.6, ZnO: 0.5, SnO2: 0.2,
    }),
  ];
}

export function seedVessels(): Vessel[] {
  const now = 1_764_000_000_000;
  const mk = (name: string, height: number, profile: { r: number; y: number }[], wallMm = 4): Vessel => ({
    id: uid('vp'), name, kind: 'lathe', profile, height, wallMm, radialSegments: 96, createdAt: now,
  });
  return [
    mk('梅瓶', 320, [
      { r: 0, y: 0 }, { r: 52, y: 0 }, { r: 58, y: 14 }, { r: 62, y: 45 },
      { r: 96, y: 95 }, { r: 122, y: 150 }, { r: 129, y: 195 }, { r: 118, y: 228 },
      { r: 88, y: 252 }, { r: 46, y: 268 }, { r: 42, y: 292 }, { r: 48, y: 302 },
      { r: 52, y: 308 }, { r: 46, y: 314 }, { r: 0, y: 316 },
    ], 5),
    mk('敞口碗', 92, [
      { r: 0, y: 0 }, { r: 48, y: 0 }, { r: 52, y: 8 }, { r: 72, y: 22 },
      { r: 106, y: 46 }, { r: 136, y: 72 }, { r: 143, y: 86 }, { r: 138, y: 92 },
      { r: 0, y: 92 },
    ], 4),
    mk('鼓钉洗', 56, [
      { r: 0, y: 0 }, { r: 58, y: 0 }, { r: 62, y: 7 }, { r: 98, y: 16 },
      { r: 126, y: 34 }, { r: 136, y: 48 }, { r: 132, y: 56 }, { r: 0, y: 56 },
    ], 6),
  ];
}

/** 3 列 × 4 排共 12 个窑位；窑门在 z 负方向，烟囱在 z 正方向 */
export function seedSlots(): KilnSlot[] {
  const xs = [-0.62, 0, 0.62];
  const zs = [-0.78, -0.26, 0.26, 0.78];
  const slots: KilnSlot[] = [];
  zs.forEach((z, zi) => {
    xs.forEach((x, xi) => {
      // 中部偏后最热；靠门、靠侧壁偏冷
      const centerHot = 1 - Math.min(1, Math.hypot(x / 0.9, (z - 0.15) / 1.1));
      const tempBias = Math.round(-38 + centerHot * 72 + (zi === 0 ? -14 : 0));
      // 越靠烟囱（z+）还原越深，靠墙略氧化
      const atmosphereBias = +(z * 0.32 - Math.abs(x) * 0.12).toFixed(2);
      slots.push({
        id: uid('sl'),
        name: `${zi + 1}排${xi + 1}位`,
        x, y: 0.35 + (zi % 2) * 0.06, z,
        tempBias,
        atmosphereBias,
      });
    });
  });
  return slots;
}

function curve(name: string, comment: string, segments: FiringCurve['segments']): FiringCurve {
  const now = 1_764_000_000_000;
  return { id: uid('fc'), name, comment, segments, createdAt: now, updatedAt: now };
}

export function seedCurves(): FiringCurve[] {
  const seg = (name: string, fromTemp: number, toTemp: number, durationMin: number, atmosphere: number) =>
    ({ id: uid('sg'), name, fromTemp, toTemp, durationMin, atmosphere });
  return [
    curve('传统煤烧钧窑曲线', '强还原段长，适合铜红釉', [
      seg('低温烘干', 0, 300, 120, 0.6),
      seg('氧化升温', 300, 1050, 180, 0.5),
      seg('强还原期', 1050, 1180, 90, -0.85),
      seg('弱还原保温', 1180, 1260, 60, -0.4),
      seg('高火保温', 1260, 1285, 30, -0.15),
      seg('焖火冷却', 1285, 900, 150, -0.1),
    ]),
    curve('液化气快烧曲线', '升温快、还原温和，适合乳浊天青', [
      seg('小火烘干', 0, 400, 70, 0.5),
      seg('氧化升温', 400, 1020, 120, 0.45),
      seg('还原期', 1020, 1160, 55, -0.6),
      seg('中性升温', 1160, 1250, 55, -0.1),
      seg('高火保温', 1250, 1275, 20, 0),
      seg('自然冷却', 1275, 800, 180, 0.1),
    ]),
    curve('氧化焰对照曲线', '全程氧化，铜发绿、铁发黄，做对照实验', [
      seg('烘干', 0, 350, 90, 0.7),
      seg('氧化升温', 350, 1100, 160, 0.6),
      seg('强氧化保温', 1100, 1240, 70, 0.75),
      seg('高火保温', 1240, 1270, 25, 0.5),
      seg('敞窑冷却', 1270, 800, 140, 0.6),
    ]),
  ];
}
