// ============================================================================
// 应用状态：实体缓存（IndexedDB 的内存镜像）+ 当前仿真参数 + 订阅通知
// ============================================================================

import { idb } from '../core/db';
import type {
  ComparisonRecord,
  FiringCurve,
  GlazeRecipe,
  KilnLayout,
  SimulationConfig,
  StoreName,
  VesselShape,
} from '../core/types';
import { defaultFiringCurve, defaultKilnLayout } from '../core/kiln';
import { seedRecipes, seedShapes } from '../core/seed';

type Listener = () => void;

class AppStore {
  recipes: GlazeRecipe[] = [];
  shapes: VesselShape[] = [];
  kiln: KilnLayout = defaultKilnLayout();
  curves: FiringCurve[] = [];
  comparisons: ComparisonRecord[] = [];

  config: SimulationConfig = {
    recipeId: 'recipe_jun_red_classic',
    shapeId: 'shape_meiping',
    kilnPositionId: 'kp_2',
    curveId: 'curve_jun_default',
    thicknessMul: 1,
    seed: 20240001,
    resolution: 512,
  };

  private listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  /** 首次启动写入种子数据；之后以 IndexedDB 为准 */
  async init(): Promise<void> {
    const existingRecipes = await idb.getAll<GlazeRecipe>('recipes');
    if (existingRecipes.length === 0) {
      await idb.bulkPut('recipes', seedRecipes());
      await idb.bulkPut('shapes', seedShapes());
      await idb.put('kilns', this.kiln);
      await idb.put('curves', defaultFiringCurve());
    }
    await this.reload();
  }

  async reload(): Promise<void> {
    this.recipes = await idb.getAll<GlazeRecipe>('recipes');
    this.shapes = await idb.getAll<VesselShape>('shapes');
    this.curves = await idb.getAll<FiringCurve>('curves');
    this.comparisons = await idb.getAll<ComparisonRecord>('comparisons');
    const kilns = await idb.getAll<KilnLayout>('kilns');
    if (kilns.length > 0) this.kiln = kilns[0];
    this.ensureConfigRefs();
    this.emit();
  }

  private ensureConfigRefs(): void {
    if (!this.recipes.some((r) => r.id === this.config.recipeId) && this.recipes[0]) {
      this.config.recipeId = this.recipes[0].id;
    }
    if (!this.shapes.some((s) => s.id === this.config.shapeId) && this.shapes[0]) {
      this.config.shapeId = this.shapes[0].id;
    }
    if (!this.kiln.positions.some((p) => p.id === this.config.kilnPositionId) && this.kiln.positions[0]) {
      this.config.kilnPositionId = this.kiln.positions[0].id;
    }
    if (!this.curves.some((c) => c.id === this.config.curveId) && this.curves[0]) {
      this.config.curveId = this.curves[0].id;
    }
  }

  async save<T extends { id: string }>(store: StoreName, value: T): Promise<void> {
    await idb.put(store, value);
    await this.reload();
  }

  async remove(store: StoreName, id: string): Promise<void> {
    await idb.delete(store, id);
    await this.reload();
  }

  patchConfig(patch: Partial<SimulationConfig>): void {
    Object.assign(this.config, patch);
    this.emit();
  }

  getRecipe(id: string): GlazeRecipe | undefined {
    return this.recipes.find((r) => r.id === id);
  }

  getShape(id: string): VesselShape | undefined {
    return this.shapes.find((s) => s.id === id);
  }

  getPosition(id: string) {
    return this.kiln.positions.find((p) => p.id === id);
  }

  getCurve(id: string): FiringCurve | undefined {
    return this.curves.find((c) => c.id === id);
  }
}

export const store = new AppStore();
