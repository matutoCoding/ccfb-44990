// ============================================================================
// 种子数据：12 个测试釉方 + 梅瓶/碗/洗 三个器型 + 默认窑位与曲线
// 配方以氧化物质量百分比录入，覆盖钧红、天青、月白、窑变花釉及故意超范围样
// ============================================================================

import type { GlazeRecipe, VesselShape } from './types';
import { bowlProfile, meipingProfile, washProfile } from './geometry';
import { defaultFiringCurve, defaultKilnLayout } from './kiln';

function recipe(
  id: string,
  name: string,
  note: string,
  oxides: GlazeRecipe['oxides'],
  application: GlazeRecipe['application'] = 'dip',
  baseThicknessMm = 0.9,
): GlazeRecipe {
  const now = 0; // 种子数据时间戳固定，保证可复现
  return {
    id,
    name,
    note,
    oxides,
    application,
    baseThicknessMm,
    secondLayerId: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function seedRecipes(): GlazeRecipe[] {
  return [
    recipe(
      'recipe_jun_red_classic',
      '钧红·经典',
      '铜红基础釉，强还原下呈玫瑰紫/海棠红',
      {
        SiO2: 62.5, Al2O3: 11.2, Fe2O3: 1.6, CaO: 13.8, MgO: 2.4,
        K2O: 3.6, Na2O: 1.8, CuO: 0.9, P2O5: 1.1, TiO2: 0.3, SnO2: 0.8,
      },
    ),
    recipe(
      'recipe_sky_cyan',
      '天青·雨过',
      '低铜高铁还原釉，雨过天青色',
      {
        SiO2: 66.8, Al2O3: 13.4, Fe2O3: 2.8, CaO: 9.6, MgO: 1.8,
        K2O: 3.1, Na2O: 1.2, CuO: 0.15, P2O5: 0.7, TiO2: 0.45,
      },
    ),
    recipe(
      'recipe_moon_white',
      '月白·乳浊',
      '高磷锡分相乳浊釉，柔光月白',
      {
        SiO2: 61.2, Al2O3: 12.6, Fe2O3: 0.8, CaO: 12.4, MgO: 2.9,
        K2O: 3.4, Na2O: 1.5, P2O5: 2.2, SnO2: 3.0,
      },
    ),
    recipe(
      'recipe_rose_purple',
      '玫瑰紫',
      '铜量偏高、强还原，紫斑浓郁',
      {
        SiO2: 59.4, Al2O3: 10.8, Fe2O3: 1.9, CaO: 14.2, MgO: 2.1,
        K2O: 3.8, Na2O: 2.0, CuO: 1.8, P2O5: 1.4, SnO2: 2.0, TiO2: 0.6,
      },
    ),
    recipe(
      'recipe_furnace_flame',
      '窑变·火焰',
      '铜铁并重，还原波动下红蓝交织的花釉',
      {
        SiO2: 60.1, Al2O3: 11.5, Fe2O3: 3.4, CaO: 12.9, MgO: 2.2,
        K2O: 3.2, Na2O: 1.6, CuO: 1.2, P2O5: 1.5, SnO2: 1.4, MnO: 1.0,
      },
    ),
    recipe(
      'recipe_tea_dust',
      '茶叶末',
      '氧化烧成铁系结晶釉，黄绿茶末',
      {
        SiO2: 58.6, Al2O3: 14.8, Fe2O3: 4.6, CaO: 11.2, MgO: 4.2,
        K2O: 3.5, Na2O: 1.4, TiO2: 1.1, P2O5: 0.6,
      },
    ),
    recipe(
      'recipe_azure_blue',
      '天蓝·霁蓝',
      '钴微量调色，天蓝到霁蓝',
      {
        SiO2: 63.7, Al2O3: 12.9, Fe2O3: 1.1, CaO: 12.1, MgO: 2.0,
        K2O: 3.3, Na2O: 1.7, CoO: 0.6, CuO: 0.4, P2O5: 0.8, SnO2: 1.4,
      },
    ),
    recipe(
      'recipe_egg_blue',
      '蛋青·薄釉',
      '低铁薄施，淡青透明，适合观察脱口',
      {
        SiO2: 68.4, Al2O3: 13.8, Fe2O3: 1.2, CaO: 8.9, MgO: 1.5,
        K2O: 3.0, Na2O: 1.1, CuO: 0.1, P2O5: 0.5, TiO2: 0.3, SnO2: 1.2,
      },
      'spray',
      0.55,
    ),
    recipe(
      'recipe_iron_rust',
      '铁锈花',
      '高铁锰氧化釉，黑底褐斑',
      {
        SiO2: 54.2, Al2O3: 13.1, Fe2O3: 6.8, CaO: 10.4, MgO: 3.1,
        K2O: 3.9, Na2O: 1.8, MnO: 3.4, TiO2: 1.5, P2O5: 0.8, CuO: 1.0,
      },
    ),
    recipe(
      'recipe_celadon_jade',
      '仿龙泉·梅子青',
      '厚釉多层，石灰碱釉玉质感',
      {
        SiO2: 64.9, Al2O3: 13.6, Fe2O3: 2.1, CaO: 10.8, MgO: 1.9,
        K2O: 3.4, Na2O: 1.3, P2O5: 0.9, TiO2: 0.2,
      },
      'dip',
      1.35,
    ),
    recipe(
      'recipe_iridescent_splatter',
      '雨淋墙·流釉',
      '浇釉工艺，上下厚薄差大，流纹明显',
      {
        SiO2: 57.8, Al2O3: 11.0, Fe2O3: 3.9, CaO: 14.8, MgO: 2.6,
        K2O: 3.7, Na2O: 1.9, CuO: 1.5, P2O5: 1.7, SnO2: 0.6, MnO: 0.5,
      },
      'pour',
      1.1,
    ),
    recipe(
      'recipe_overload_copper',
      '高铜试验釉（超范围）',
      'CuO 4.2% 故意超出常用上限，验证配方预警',
      {
        SiO2: 56.5, Al2O3: 10.2, Fe2O3: 2.2, CaO: 14.5, MgO: 2.3,
        K2O: 3.5, Na2O: 1.8, CuO: 4.2, P2O5: 1.6, SnO2: 1.7, TiO2: 1.5,
      },
    ),
  ];
}

export function seedShapes(): VesselShape[] {
  const now = 0;
  return [
    {
      id: 'shape_meiping',
      name: '梅瓶（轮廓旋转）',
      source: { kind: 'lathe', profile: meipingProfile(), segments: 64 },
      nominalHeightCm: 30,
      createdAt: now,
    },
    {
      id: 'shape_bowl',
      name: '斗笠碗（轮廓旋转）',
      source: { kind: 'lathe', profile: bowlProfile(), segments: 64 },
      nominalHeightCm: 9.2,
      createdAt: now,
    },
    {
      id: 'shape_wash',
      name: '鼓钉洗（轮廓旋转）',
      source: { kind: 'lathe', profile: washProfile(), segments: 64 },
      nominalHeightCm: 3.9,
      createdAt: now,
    },
  ];
}

export { defaultKilnLayout, defaultFiringCurve };
