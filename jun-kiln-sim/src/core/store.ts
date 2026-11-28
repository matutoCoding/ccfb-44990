/** 全局内存状态 + IndexedDB 同步；页面通过 subscribe 刷新 */
import { idb, STORES } from './db';
import { seedCurves, seedRecipes, seedSlots, seedVessels } from './seed';
import type { FiringCurve, GlazeRecipe, KilnSlot, Vessel, RouteName, SimParams } from './types';
import { seedFromString } from './random';

interface State {
  ready: boolean;
  recipes: GlazeRecipe[];
  vessels: Vessel[];
  curves: FiringCurve[];
  slots: KilnSlot[];
  route: RouteName;
  /** 当前推演参数（预览/对比共用） */
  params: SimParams;
  compareParams: SimParams;
}

type Listener = () => void;

const state: State = {
  ready: false,
  recipes: [],
  vessels: [],
  curves: [],
  slots: [],
  route: 'glazes',
  params: emptyParams(),
  compareParams: emptyParams(),
};

function emptyParams(): SimParams {
  return {
    recipeId: '', vesselId: '', slotId: '', curveId: '',
    seed: seedFromString('jun-kiln-default'),
    thicknessScale: 1,
    reductionScale: 1,
  };
}

const listeners = new Set<Listener>();

export const store = {
  get(): State {
    return state;
  },
  subscribe(fn: Listener): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  notify() {
    listeners.forEach((fn) => fn());
  },

  async init() {
    if (state.ready) return;
    const [recipes, vessels, curves, slots] = await Promise.all([
      idb.getAll<GlazeRecipe>(STORES.recipes),
      idb.getAll<Vessel>(STORES.vessels),
      idb.getAll<FiringCurve>(STORES.curves),
      idb.getAll<KilnSlot>(STORES.slots),
    ]);
    // 首次启动写入种子数据
    if (!recipes.length) {
      const r = seedRecipes();
      await idb.bulkPut(STORES.recipes, r);
      state.recipes = r;
    } else state.recipes = recipes;
    if (!vessels.length) {
      const v = seedVessels();
      await idb.bulkPut(STORES.vessels, v);
      state.vessels = v;
    } else state.vessels = vessels;
    if (!curves.length) {
      const c = seedCurves();
      await idb.bulkPut(STORES.curves, c);
      state.curves = c;
    } else state.curves = curves;
    state.slots = slots.length ? slots : seedSlots();
    if (!slots.length) await idb.bulkPut(STORES.slots, state.slots);

    const p = state.params;
    p.recipeId = state.recipes[0]?.id ?? '';
    p.vesselId = state.vessels[0]?.id ?? '';
    p.slotId = state.slots[5]?.id ?? state.slots[0]?.id ?? '';
    p.curveId = state.curves[0]?.id ?? '';
    state.compareParams = {
      ...p,
      slotId: state.slots[10]?.id ?? p.slotId,
      seed: p.seed + 1,
    };
    state.ready = true;
    this.notify();
  },

  setRoute(route: RouteName) {
    state.route = route;
    location.hash = route;
    this.notify();
  },

  async saveRecipe(r: GlazeRecipe) {
    r.updatedAt = Date.now();
    await idb.put(STORES.recipes, r);
    const i = state.recipes.findIndex((x) => x.id === r.id);
    if (i >= 0) state.recipes[i] = r; else state.recipes.push(r);
    this.notify();
  },
  async deleteRecipe(id: string) {
    await idb.remove(STORES.recipes, id);
    state.recipes = state.recipes.filter((r) => r.id !== id);
    this.notify();
  },
  async saveVessel(v: Vessel) {
    await idb.put(STORES.vessels, v);
    const i = state.vessels.findIndex((x) => x.id === v.id);
    if (i >= 0) state.vessels[i] = v; else state.vessels.push(v);
    this.notify();
  },
  async deleteVessel(id: string) {
    await idb.remove(STORES.vessels, id);
    state.vessels = state.vessels.filter((v) => v.id !== id);
    this.notify();
  },
  async saveCurve(c: FiringCurve) {
    c.updatedAt = Date.now();
    await idb.put(STORES.curves, c);
    const i = state.curves.findIndex((x) => x.id === c.id);
    if (i >= 0) state.curves[i] = c; else state.curves.push(c);
    this.notify();
  },
  async deleteCurve(id: string) {
    await idb.remove(STORES.curves, id);
    state.curves = state.curves.filter((c) => c.id !== id);
    this.notify();
  },
  async saveSlots(slots: KilnSlot[]) {
    await idb.bulkPut(STORES.slots, slots);
    state.slots = slots;
    this.notify();
  },

  patchParams(patch: Partial<SimParams>) {
    Object.assign(state.params, patch);
    this.notify();
  },
  patchCompare(patch: Partial<SimParams>) {
    Object.assign(state.compareParams, patch);
    this.notify();
  },

  findRecipe(id: string) { return state.recipes.find((r) => r.id === id); },
  findVessel(id: string) { return state.vessels.find((v) => v.id === id); },
  findCurve(id: string) { return state.curves.find((c) => c.id === id); },
  findSlot(id: string) { return state.slots.find((s) => s.id === id); },
};
