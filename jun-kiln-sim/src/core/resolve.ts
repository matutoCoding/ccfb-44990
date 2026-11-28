/** 把 SimParams 解析成 GPU/CPU 推演所需的完整上下文 */
import { computeSegerFormula } from './seger';
import { localPeakTemp, localReduction } from './kiln';
import { mixSeed } from './random';
import type { SimParams } from './types';
import { store } from './store';
import type { SimUniformData } from '../webgpu/engine';

export interface ResolvedSim {
  params: SimParams;
  recipe: NonNullable<ReturnType<typeof store.findRecipe>>;
  underRecipe: ReturnType<typeof store.findRecipe> | null;
  vessel: NonNullable<ReturnType<typeof store.findVessel>>;
  slot: NonNullable<ReturnType<typeof store.findSlot>>;
  curve: NonNullable<ReturnType<typeof store.findCurve>>;
  uniform: SimUniformData;
}

const APP_CODE: Record<string, number> = { dip: 0, spray: 1, brush: 2, pour: 3 };

export function resolveSim(params: SimParams): ResolvedSim | null {
  const recipe = store.findRecipe(params.recipeId);
  const vessel = store.findVessel(params.vesselId);
  const slot = store.findSlot(params.slotId);
  const curve = store.findCurve(params.curveId);
  if (!recipe || !vessel || !slot || !curve) return null;

  const f = computeSegerFormula(recipe);
  const underRecipe = recipe.underLayer?.recipeId ? store.findRecipe(recipe.underLayer.recipeId) ?? null : null;
  const uniform: SimUniformData = {
    seed: params.seed >>> 0,
    application: APP_CODE[recipe.application] ?? 0,
    thicknessScale: params.thicknessScale,
    baseThickness: recipe.baseThicknessMm,
    peakTemp: localPeakTemp(curve, slot, mixSeed(params.seed, 991)),
    reduction: localReduction(curve, slot, params.reductionScale),
    cuo: f.flux.CuO ?? 0,
    fe2o3: f.flux.Fe2O3 ?? 0,
    sio2: f.acid.SiO2 ?? 0,
    p2o5: f.acid.P2O5 ?? 0,
    sno2: f.acid.SnO2 ?? 0,
    tio2: f.acid.TiO2 ?? 0,
    hasUnder: underRecipe ? 1 : 0,
    underMix: underRecipe ? 0.45 : 0,
    flowStrength: 0.9,
  };
  return { params, recipe, underRecipe, vessel, slot, curve, uniform };
}
