/**
 * CPU 镜像推演：与 sim.wgsl 同式同参，用于
 * 1) WebGPU 不可用时的兜底（Canvas2D 画色板）
 * 2) GPU/CPU 确定性自检（预览页一键比对）
 * 3) 报告统计（顶点均值、厚度-颜色走向）
 * 噪声函数与 WGSL 端保持同一数学形式（random.ts 内的 hash/valueNoise/fbm）。
 */
import type { GlazeRecipe, SimVertex, SegerFormula } from './types';
import { computeSegerFormula } from './seger';
import { clamp, lerp, mixSeed, hash32, smoothstep } from './random';
import type { MeshData } from './geometry';
import { thicknessFactor } from './geometry';
import { localPeakTemp, localReduction, reductionWindow } from './kiln';
import type { FiringCurve, KilnSlot } from './types';

export interface CpuSimInput {
  mesh: MeshData;
  recipe: GlazeRecipe;
  underRecipe: GlazeRecipe | null;
  curve: FiringCurve;
  slot: KilnSlot;
  seed: number;
  thicknessScale: number;
  reductionScale: number;
}

const C = {
  celadon: [0.42, 0.66, 0.68],
  red: [0.78, 0.18, 0.15],
  purple: [0.50, 0.22, 0.42],
  amber: [0.68, 0.46, 0.20],
  clear: [0.88, 0.92, 0.90],
  opal: [0.93, 0.95, 0.97],
  crack: [0.22, 0.14, 0.10],
  worm: [0.32, 0.18, 0.11],
} as const;

function h2(ix: number, iy: number, seed: number): number {
  return hash32(mixSeed(mixSeed(seed, ix), iy)) / 4294967296;
}

function vnoise2(x: number, y: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = h2(ix, iy, seed), b = h2(ix + 1, iy, seed);
  const c = h2(ix, iy + 1, seed), d = h2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2(x: number, y: number, seed: number): number {
  let sum = 0, amp = 0.5;
  for (let i = 0; i < 4; i++) {
    sum += amp * vnoise2(x, y, mixSeed(seed, i * 7919 + 17));
    x = x * 2.03 + 11.7;
    y = y * 2.01 - 4.3;
    amp *= 0.5;
  }
  return sum;
}

function crackleField(u: number, v: number, scale: number, seed: number): number {
  const x = u * scale, y = v * scale;
  const ix = Math.floor(x), iy = Math.floor(y);
  let f1 = 8, f2 = 8;
  for (let jy = -1; jy <= 1; jy++) {
    for (let jx = -1; jx <= 1; jx++) {
      const gx = ix + jx, gy = iy + jy;
      const px = gx + h2(gx, gy, mixSeed(seed, 101));
      const py = gy + h2(gx, gy, mixSeed(seed, 202));
      const d = Math.hypot(x - px, y - py);
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
    }
  }
  return 1 - smoothstep(0.02, 0.11, f2 - f1);
}

function bubbleField(u: number, v: number, density: number, seed: number): number {
  const cells = 26;
  const x = u * cells, y = v * cells;
  const ix = Math.floor(x), iy = Math.floor(y);
  let hit = 0;
  for (let jy = -1; jy <= 1; jy++) {
    for (let jx = -1; jx <= 1; jx++) {
      const gx = ix + jx, gy = iy + jy;
      const alive = h2(gx, gy, mixSeed(seed, 303));
      if (alive < density) {
        const cx = gx + h2(gx, gy, mixSeed(seed, 404));
        const cy = gy + h2(gx, gy, mixSeed(seed, 505));
        const rad = 0.06 + 0.16 * h2(gx, gy, mixSeed(seed, 606));
        hit = Math.max(hit, 1 - smoothstep(rad * 0.55, rad, Math.hypot(x - cx, y - cy)));
      }
    }
  }
  return hit;
}

const APP_CODE: Record<string, number> = { dip: 0, spray: 1, brush: 2, pour: 3 };

export function runCpuSim(input: CpuSimInput): SimVertex[] {
  const { mesh, recipe, curve, slot, seed } = input;
  const f: SegerFormula = computeSegerFormula(recipe);
  const cuo = f.flux.CuO ?? 0;
  const fe2o3 = f.flux.Fe2O3 ?? 0;
  const sio2 = f.acid.SiO2 ?? 0;
  const p2o5 = f.acid.P2O5 ?? 0;
  const sno2 = f.acid.SnO2 ?? 0;
  const tio2 = f.acid.TiO2 ?? 0;

  const peak = localPeakTemp(curve, slot, mixSeed(seed, 991));
  const reductionBase = localReduction(curve, slot, input.reductionScale);
  const flowStrength = 0.9;
  const app = APP_CODE[recipe.application] ?? 0;

  const out: SimVertex[] = [];
  for (let id = 0; id < mesh.vertexCount; id++) {
    const px = mesh.positions[id * 3], py = mesh.positions[id * 3 + 1], pz = mesh.positions[id * 3 + 2];
    const u = mesh.uvs[id * 2], v = mesh.uvs[id * 2 + 1];
    const hn = clamp(mesh.heightNorm[id], 0, 1);

    const thickness0 = recipe.baseThicknessMm * input.thicknessScale * thicknessFactor(hn, recipe.application);
    const tNoise = fbm2(px * 0.012 + 3.1, py * 0.012 - 1.7, mixSeed(seed, 11)) - 0.5;
    const localTemp = peak + tNoise * 14;
    const tempWindow = smoothstep(1180, 1250, localTemp) * (1 - smoothstep(1300, 1335, localTemp));

    const rNoise = fbm2(px * 0.02 - 5.2, pz * 0.02 + 8.4, mixSeed(seed, 23));
    const thickRed = smoothstep(0.35, 1.25, thickness0);
    const reduction = clamp(reductionBase * (0.65 + 0.45 * thickRed) * (0.78 + 0.44 * rNoise), 0, 1);

    const cuPotential = smoothstep(0.02, 0.55, cuo * 6);
    let copperRed = cuPotential * reduction * tempWindow * smoothstep(0.45, 1.15, thickness0);
    const blotch = fbm2(px * 0.008 + 20, py * 0.01 + 4, mixSeed(seed, 37));
    copperRed = clamp(copperRed * (0.45 + 1.1 * blotch), 0, 1);

    const fePotential = smoothstep(0.05, 0.9, fe2o3 * 4);
    const celadon = clamp(fePotential * (0.35 + 0.65 * reduction) * tempWindow *
      (1 - 0.75 * copperRed) * (0.6 + 0.8 * (1 - blotch)), 0, 1);
    const oxidation = 1 - reduction;

    let opal = clamp(
      smoothstep(0.02, 0.35, sno2 + tio2 * 0.8) * 0.85 +
      smoothstep(0.1, 0.6, p2o5) * 0.45 +
      (fbm2(px * 0.03, pz * 0.03, mixSeed(seed, 41)) - 0.35) * 0.4, 0, 1);

    const wormBand = smoothstep(0.6, 1.1, thickness0) * smoothstep(1150, 1260, localTemp);
    const wormNoise = fbm2(px * 0.015 + 70, py * 0.05 - 30, mixSeed(seed, 53));
    const wormLine = smoothstep(0.56, 0.72, wormNoise) - smoothstep(0.78, 0.9, wormNoise);
    const earthworm = clamp(wormBand * wormLine * (0.5 + reduction), 0, 1);

    const crackDensity = 9 + 26 * smoothstep(0.6, 1.3, thickness0) * smoothstep(2.5, 9, sio2);
    const crack = crackleField(u, v, crackDensity, mixSeed(seed, 67));
    const crackle = crack * (0.35 + 0.65 * smoothstep(0.55, 1.2, thickness0));

    const bubbleDensity = clamp(0.08 + 0.35 * smoothstep(0.7, 1.3, thickness0) *
      smoothstep(1200, 1290, localTemp), 0, 0.55);
    const bubble = bubbleField(u, v, bubbleDensity, mixSeed(seed, 79));

    const flowK = smoothstep(1220, 1290, localTemp) * flowStrength * smoothstep(0.5, 1.2, thickness0);
    const downward = (1 - hn) ** 2;
    const flowNoise = fbm2(px * 0.01 + 9, py * 0.02, mixSeed(seed, 83));
    let flowed = thickness0 * (1 - 0.35 * flowK * smoothstep(0.55, 1, hn)) *
      (1 + flowK * (0.55 * downward + 0.3 * flowNoise));
    flowed *= 1 - 0.92 * Math.exp(-((hn / 0.045) ** 2));
    flowed = Math.max(flowed, 0.05);
    const flowX = (flowNoise - 0.5) * flowK * 0.4;
    const flowY = -flowK * (0.6 + 0.6 * downward);

    // 混色
    const depth = clamp(flowed / 1.2, 0, 2.2);
    let base = C.clear.map((c) => c * Math.exp(-0.32 * depth));
    const mix3 = (dst: number[], src: readonly number[], t: number) => dst.map((c, i) => lerp(c, src[i], clamp(t, 0, 1)));
    base = mix3(base, C.celadon, clamp(celadon * 0.85, 0, 0.92));
    const redTint = mix3([...C.red], C.purple, clamp(reduction * 0.7 * smoothstep(0.6, 1, cuo * 6), 0, 1));
    base = mix3(base, redTint, clamp(copperRed * 0.9, 0, 0.95));
    base = mix3(base, C.amber, oxidation * fePotential * 0.45 * (1 - copperRed));
    base = mix3(base, C.opal, opal * 0.55);
    base = mix3(base, C.worm, earthworm * 0.8);
    base = mix3(base, C.crack, crackle * 0.75);
    base = mix3(base, base.map((c) => clamp(c + 0.12, 0, 1)), bubble * 0.5);
    const overfire = smoothstep(1310, 1345, localTemp);
    base = base.map((c) => clamp(c * (1 - overfire * 0.45), 0, 1));

    out.push({
      thickness: thickness0, localPeakTemp: localTemp, reduction, copperRed, celadon,
      opalescence: opal, earthworm, crackle, bubble, flowedThickness: flowed,
      flowX, flowY, colorR: base[0], colorG: base[1], colorB: base[2], _pad: 0,
    });
  }
  return out;
}

export interface SimStats {
  avgThickness: number;
  avgFlow: number;
  avgRed: number;
  avgCeladon: number;
  avgOpal: number;
  avgTemp: number;
  avgReduction: number;
  crackleCoverage: number;
  wormCoverage: number;
  bubbleCoverage: number;
  avgColor: [number, number, number];
  reductionWindow: ReturnType<typeof reductionWindow>;
}

export function summarize(verts: SimVertex[], curve: FiringCurve): SimStats {
  const n = verts.length;
  const sum = (sel: (v: SimVertex) => number) => verts.reduce((a, v) => a + sel(v), 0) / n;
  const avgColor: [number, number, number] = [sum((v) => v.colorR), sum((v) => v.colorG), sum((v) => v.colorB)];
  return {
    avgThickness: sum((v) => v.thickness),
    avgFlow: sum((v) => v.flowedThickness),
    avgRed: sum((v) => v.copperRed),
    avgCeladon: sum((v) => v.celadon),
    avgOpal: sum((v) => v.opalescence),
    avgTemp: sum((v) => v.localPeakTemp),
    avgReduction: sum((v) => v.reduction),
    crackleCoverage: sum((v) => (v.crackle > 0.35 ? 1 : 0)),
    wormCoverage: sum((v) => (v.earthworm > 0.3 ? 1 : 0)),
    bubbleCoverage: sum((v) => (v.bubble > 0.4 ? 1 : 0)),
    avgColor,
    reductionWindow: reductionWindow(curve),
  };
}
