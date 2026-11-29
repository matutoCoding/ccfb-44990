// ============================================================================
// 窑变釉场仿真（CPU 烘焙，确定性）
//
// 设计原则：
// 1. 所有随机来自整数格点哈希 + mulberry32，格点值只由 (坐标, 通道种子) 决定，
//    与遍历顺序无关，相同输入逐字节复现
// 2. 颜色只输出"发育度"标量场，真正的呈色在 WGSL 中按 Beer–Lambert 积分，
//    因此厚度翻倍时透射率按平方衰减，颜色走向天然合理
// 3. 流淌用显式下行扩散迭代（步数固定），底部聚釉
// ============================================================================

import type {
  FiringCurve,
  FiringStats,
  GlazeField,
  GlazeRecipe,
  KilnPosition,
  MeshData,
  SimulationConfig,
  SimulationResult,
  VesselShape,
} from './types';
import { clamp01, fbm2D, hashNumbers, mixSeed, mulberry32, smoothstep } from './rng';
import { buildColorModel, toSeger } from './chemistry';
import { integrateCurve } from './kiln';
import { buildMesh } from './geometry';

export interface SimulationInput {
  config: SimulationConfig;
  recipe: GlazeRecipe;
  shape: VesselShape;
  mesh: MeshData;
  position: KilnPosition;
  curve: FiringCurve;
}

/**
 * 格点哈希噪声：纯整数运算，无对象分配。
 * 值只由 (channelSeed, ix, iy) 决定，与调用顺序无关，保证确定性。
 */
function latticeRand(channelSeed: number, ix: number, iy: number): number {
  let h = channelSeed | 0;
  h = Math.imul(h ^ (ix | 0), 0x27d4eb2d);
  h = Math.imul(h ^ (iy | 0), 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * 环回接缝平滑：纹理首列与末列对应旋转体同一物理周向位置。
 * 在边缘 band 内按到接缝的距离做双向加权混合，消除 u=0/1 处的可见接缝。
 * 纯确定性，只依赖数组自身。
 */
function wrapSeam(f: Float32Array, W: number, H: number): void {
  const band = Math.max(2, Math.floor(W * 0.04));
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let k = 0; k < band; k++) {
      const left = row + k;
      const right = row + (W - 1 - k);
      const t = k / band; // 0 在接缝处，向内部趋 1
      const avg = (f[left] + f[right]) * 0.5;
      const blended = avg * (1 - t) + f[left] * t;
      const blendedR = avg * (1 - t) + f[right] * t;
      f[left] = blended;
      f[right] = blendedR;
    }
  }
}

/** 由完整参数集执行一次仿真（纯函数；相同输入逐字节复现） */
export function runSimulation(input: SimulationInput): SimulationResult {
  const { config, recipe, mesh, position, curve } = input;
  const W = config.resolution;
  const H = config.resolution;
  const stats: FiringStats = integrateCurve(curve, position);
  const seger = toSeger(recipe);
  const colorModel = buildColorModel({
    massPct: seger.massPct,
    peakTempC: stats.peakTempC,
    reductionDose: stats.reductionDose,
    soakMin: stats.soakMin,
  });

  const seed = config.seed >>> 0;
  // 每个纹理效果使用独立通道种子，避免参数微调改变效果间的随机对应关系
  const SEED_THICK = mixSeed(seed, 101);
  const SEED_RED = mixSeed(seed, 202);
  const SEED_CYAN = mixSeed(seed, 303);
  const SEED_ATMO = mixSeed(seed, 404);
  const SEED_WORM = mixSeed(seed, 505);
  const SEED_WARP = mixSeed(seed, 606);
  const SEED_OPAL = mixSeed(seed, 707);
  const SEED_FLOW = mixSeed(seed, 808);
  const SEED_BUBBLE = mixSeed(seed, 909);

  // ---- 1. 顶点属性 → 纹理网格（按 UV 光栅化） ----
  const thicknessFactor = rasterizeVertexChannel(mesh, mesh.thicknessFactor, W, H);
  const height01 = rasterizeVertexChannel(mesh, mesh.height01, W, H);

  // ---- 2. 厚度场（mm）：基础厚度 × 器型分布 × 倍率 × 施釉噪声 ----
  const thickness = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const n = fbm2D((ix, iy) => latticeRand(SEED_THICK, ix, iy), (x / W) * 6, (y / H) * 6, 3);
      const uneven = 0.88 + 0.24 * n;
      thickness[i] = recipe.baseThicknessMm * config.thicknessMul * thicknessFactor[i] * uneven;
    }
  }

  // ---- 3. 流淌：高温粘度下降，釉向下行并在底部积聚 ----
  const flow = new Float32Array(W * H);
  simulateFlow(thickness, flow, height01, stats, W, H, SEED_FLOW);

  // ---- 4. 呈色发育场 ----
  const copperRed = new Float32Array(W * H);
  const skyCyan = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const d = thickness[i];
      // 光程调制：薄层发育不全（脱口），厚层趋于饱和，特征厚度 0.55mm
      const optical = 1 - Math.exp(-d / 0.55);
      const redNoise = fbm2D(
        (ix, iy) => latticeRand(SEED_RED, ix, iy),
        (x / W) * 4.5,
        (y / H) * 7,
        4,
      );
      const cyanNoise = fbm2D(
        (ix, iy) => latticeRand(SEED_CYAN, ix, iy),
        (x / W) * 3.2,
        (y / H) * 5,
        4,
      );
      // 还原气氛的周向波动（火焰舔舐不均）
      const atmoWave =
        0.75 +
        0.35 *
          fbm2D(
            (ix, iy) => latticeRand(SEED_ATMO, ix, iy),
            (x / W) * 2.2,
            (y / H) * 3.1,
            3,
          );
      const localRed = clamp01(colorModel.redPotential * atmoWave * (0.4 + 0.6 * optical));
      const localCyan = clamp01(
        colorModel.cyanPotential * (0.85 + 0.3 * cyanNoise) * (0.5 + 0.5 * optical),
      );
      // 红斑聚团：噪声阈值化，形成钧瓷斑块而非均匀色
      const patch = smoothstep(0.42, 0.72, redNoise);
      copperRed[i] = clamp01(localRed * (0.25 + 0.95 * patch));
      // 铜红与天青此消彼长
      skyCyan[i] = clamp01(localCyan * (1 - 0.7 * copperRed[i]) * (0.7 + 0.5 * cyanNoise));
    }
  }

  // ---- 5. 蚯蚓走泥纹 ----
  const earthworm = generateEarthworm(W, H, SEED_WORM, SEED_WARP, stats, thickness);

  // ---- 6. 开片：抖动网格 Voronoi，冷却越快纹越密 ----
  const crackle = generateCrackle(W, H, stats, thickness);

  // ---- 7. 气泡与乳浊 ----
  const bubbles = generateBubbles(W, H, SEED_BUBBLE, stats, thickness);
  const opacity = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const cloud = fbm2D(
        (ix, iy) => latticeRand(SEED_OPAL, ix, iy),
        (x / W) * 3.5,
        (y / H) * 5.5,
        4,
      );
      opacity[i] = clamp01(
        (0.2 + 0.55 * cloud) * clamp01(thickness[i] / 1.1) + bubbles[i] * 0.25,
      );
    }
  }

  // ---- 8. 环回接缝平滑：u=0 与 u=W-1 是同一物理位置，强制边缘列一致 ----
  const fields = [thickness, copperRed, skyCyan, opacity, bubbles, earthworm, crackle, flow];
  for (const f of fields) wrapSeam(f, W, H);

  const field: GlazeField = {
    width: W,
    height: H,
    thickness,
    copperRed,
    skyCyan,
    opacity,
    bubbles,
    earthworm,
    crackle,
    flow,
  };

  return {
    config,
    field,
    stats,
    bodyAbsorption: colorModel.bodyAbsorption,
    redAbsorption: colorModel.redAbsorption,
    cyanAbsorption: colorModel.cyanAbsorption,
    scatterTint: colorModel.scatterTint,
    createdAt: 0,
  };
}

// ----------------------------------------------------------------------------
// 顶点通道 → 纹理网格
// 主路径：按三角形光栅化 + 重心插值；无 UV 时退化为按高度行填充
// ----------------------------------------------------------------------------

function rasterizeVertexChannel(
  mesh: MeshData,
  channel: Float32Array,
  W: number,
  H: number,
): Float32Array {
  const out = new Float32Array(W * H);
  const hasUV = mesh.uvs.some((v) => v !== 0);

  if (!hasUV) {
    for (let y = 0; y < H; y++) {
      const h = (y + 0.5) / H;
      let best = 0;
      let bestD = Infinity;
      for (let vi = 0; vi < channel.length; vi++) {
        const d = Math.abs(mesh.height01[vi] - h);
        if (d < bestD) {
          bestD = d;
          best = vi;
        }
      }
      for (let x = 0; x < W; x++) out[y * W + x] = channel[best];
    }
    return out;
  }

  // 屏幕空间（UV 空间）三角形光栅化，逐像素重心插值
  const { uvs, indices } = mesh;
  for (let t = 0; t < indices.length; t += 3) {
    const ia = indices[t];
    const ib = indices[t + 1];
    const ic = indices[t + 2];
    const u0 = uvs[ia * 2];
    const v0 = uvs[ia * 2 + 1];
    const u1 = uvs[ib * 2];
    const v1 = uvs[ib * 2 + 1];
    const u2 = uvs[ic * 2];
    const v2 = uvs[ic * 2 + 1];
    const area = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0);
    if (Math.abs(area) < 1e-10) continue;

    const minU = Math.min(u0, u1, u2);
    const maxU = Math.max(u0, u1, u2);
    const minV = Math.min(v0, v1, v2);
    const maxV = Math.max(v0, v1, v2);
    const x0 = Math.max(0, Math.floor(minU * W));
    const x1 = Math.min(W - 1, Math.ceil(maxU * W));
    const y0 = Math.max(0, Math.floor(minV * H));
    const y1 = Math.min(H - 1, Math.ceil(maxV * H));

    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const u = (px + 0.5) / W;
        const v = (py + 0.5) / H;
        const w0 = ((u1 - u) * (v2 - v) - (u2 - u) * (v1 - v)) / area;
        const w1 = ((u2 - u) * (v0 - v) - (u0 - u) * (v2 - v)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < -0.01 || w1 < -0.01 || w2 < -0.01) continue;
        const value =
          channel[ia] * Math.max(0, w0) +
          channel[ib] * Math.max(0, w1) +
          channel[ic] * Math.max(0, w2);
        const idx = py * W + px;
        // 重叠 UV（封口处）取平均，避免接缝跳变
        out[idx] = out[idx] === 0 ? value : (out[idx] + value) * 0.5;
      }
    }
  }

  // 兜底：未被三角形覆盖的像素用最近顶点填充
  let unfilled = 0;
  for (let i = 0; i < out.length; i++) if (out[i] === 0) unfilled++;
  if (unfilled > 0) fillNearest(mesh, channel, out, W, H);
  return out;
}

/** 未覆盖像素的最近邻兜底（分桶，避免 O(n²)） */
function fillNearest(
  mesh: MeshData,
  channel: Float32Array,
  out: Float32Array,
  W: number,
  H: number,
): void {
  const bucketSize = 16;
  const bx = Math.ceil(W / bucketSize);
  const by = Math.ceil(H / bucketSize);
  const buckets: number[][] = Array.from({ length: bx * by }, () => []);
  const vCount = channel.length;
  for (let vi = 0; vi < vCount; vi++) {
    const px = Math.min(bx - 1, Math.floor(mesh.uvs[vi * 2] * W));
    const py = Math.min(by - 1, Math.floor(mesh.uvs[vi * 2 + 1] * H));
    buckets[py * bx + px].push(vi);
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      if (out[idx] !== 0) continue;
      let best = 0;
      let bestD = Infinity;
      const cx = Math.floor(x / bucketSize);
      const cy = Math.floor(y / bucketSize);
      for (let ring = 0; ring <= Math.max(bx, by) && bestD === Infinity; ring++) {
        for (let dy = -ring; dy <= ring; dy++) {
          for (let dx = -ring; dx <= ring; dx++) {
            const gx = cx + dx;
            const gy = cy + dy;
            if (gx < 0 || gy < 0 || gx >= bx || gy >= by) continue;
            for (const vi of buckets[gy * bx + gx]) {
              const du = mesh.uvs[vi * 2] * W - x;
              const dv = mesh.uvs[vi * 2 + 1] * H - y;
              const d = du * du + dv * dv;
              if (d < bestD) {
                bestD = d;
                best = vi;
              }
            }
          }
        }
      }
      out[idx] = channel[best];
    }
  }
}

// ----------------------------------------------------------------------------
// 流淌：显式下行对流扩散，固定 26 步
// 纹理约定 v=0 为口沿、v 增大向器身下部（与 WGSL 中 1-uv.y 的翻转对应），
// 因此物理向下 = 索引增大方向（i+W）
// ----------------------------------------------------------------------------

function simulateFlow(
  thickness: Float32Array,
  flow: Float32Array,
  height01: Float32Array,
  stats: FiringStats,
  W: number,
  H: number,
  channelSeed: number,
): void {
  void channelSeed;
  const steps = 26;
  const heat =
    clamp01((stats.peakTempC - 1180) / 130) * (0.6 + clamp01(stats.soakMin / 50) * 0.7);
  const baseRate = 0.16 * heat;
  const original = Float32Array.from(thickness);

  for (let s = 0; s < steps; s++) {
    const prev = Float32Array.from(thickness);
    for (let y = 0; y < H - 1; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const below = i + W; // 下一行 = 器身更低处
        const grad = prev[i] - prev[below];
        if (grad <= 0) continue;
        const verticality =
          0.35 + 0.65 * clamp01(1 - Math.abs(height01[i] - height01[below]) * 8);
        const move = baseRate * grad * verticality;
        thickness[i] -= move;
        thickness[below] += move;
        flow[below] += move;
      }
    }
  }
  let maxFlow = 1e-6;
  for (let i = 0; i < flow.length; i++) maxFlow = Math.max(maxFlow, flow[i]);
  for (let i = 0; i < flow.length; i++) {
    flow[i] = clamp01(flow[i] / maxFlow);
    thickness[i] = Math.max(thickness[i], original[i] * 0.55);
  }
}

// ----------------------------------------------------------------------------
// 蚯蚓走泥纹：低频扭曲带阈值化 → 蜿蜒暗痕
// ----------------------------------------------------------------------------

function generateEarthworm(
  W: number,
  H: number,
  seedWorm: number,
  seedWarp: number,
  stats: FiringStats,
  thickness: Float32Array,
): Float32Array {
  const out = new Float32Array(W * H);
  const intensity =
    clamp01((stats.peakTempC - 1200) / 100) * (0.5 + 0.5 * clamp01(stats.soakMin / 45));
  if (intensity <= 0.01) return out;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const warp = fbm2D(
        (ix, iy) => latticeRand(seedWarp, ix, iy),
        (x / W) * 3,
        (y / H) * 3,
        3,
      );
      const band = fbm2D(
        (ix, iy) => latticeRand(seedWorm, ix, iy),
        (x / W) * 2.2 + warp * 1.6,
        (y / H) * 9 + warp * 2.2,
        4,
      );
      const line = 1 - smoothstep(0.02, 0.1, Math.abs(band - 0.5));
      out[i] = clamp01(line * intensity * clamp01(thickness[i] / 0.9));
    }
  }
  return out;
}

// ----------------------------------------------------------------------------
// 开片：抖动方格 Voronoi，距种子过近处为裂纹
// ----------------------------------------------------------------------------

function generateCrackle(
  W: number,
  H: number,
  stats: FiringStats,
  thickness: Float32Array,
): Float32Array {
  const out = new Float32Array(W * H);
  // 加大 cell 让裂纹稀疏；保温越久片纹越疏
  const density = 1 - clamp01(stats.soakMin / 60);
  const cell = Math.round(26 + density * 30);
  const jitter = cell * 0.42;

  const seedAt = (cx: number, cy: number): [number, number] => {
    const h = hashNumbers([cx * 13.13, cy * 7.77, cell]);
    const r = mulberry32(h);
    return [
      cx * cell + r() * jitter + (cell - jitter) / 2,
      cy * cell + r() * jitter + (cell - jitter) / 2,
    ];
  };

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const cx = Math.floor(x / cell);
      const cy = Math.floor(y / cell);
      // 取最近与次近种子距离，裂纹沿两者等距的 Voronoi 边界生成
      let minD = Infinity;
      let secondD = Infinity;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const [sx, sy] = seedAt(cx + dx, cy + dy);
          const d = Math.hypot(x - sx, y - sy);
          if (d < minD) {
            secondD = minD;
            minD = d;
          } else if (d < secondD) {
            secondD = d;
          }
        }
      }
      // 边界处 secondD-minD ≈ 0；差值越小越靠近裂纹
      const edgeGap = secondD - minD;
      const line = 1 - smoothstep(0.8, 2.4, edgeGap);
      const thinBoost = 1.15 - clamp01(thickness[i] / 1.2) * 0.4;
      out[i] = clamp01(line * thinBoost);
    }
  }
  return out;
}

// ----------------------------------------------------------------------------
// 气泡：稀疏确定性种子 + 高斯溅射
// ----------------------------------------------------------------------------

function generateBubbles(
  W: number,
  H: number,
  channelSeed: number,
  stats: FiringStats,
  thickness: Float32Array,
): Float32Array {
  const out = new Float32Array(W * H);
  const rand = mulberry32(channelSeed);
  // 稀疏气泡：还原剂量 0~130 映射到 20~70 个种子
  const count = Math.round(20 + clamp01(stats.reductionDose / 130) * 50);
  const radius = W / 70;
  for (let k = 0; k < count; k++) {
    const bx = rand() * W;
    const by = rand() * H;
    const br = radius * (0.6 + rand() * 1.8);
    const x0 = Math.max(0, Math.floor(bx - br * 2.5));
    const x1 = Math.min(W - 1, Math.ceil(bx + br * 2.5));
    const y0 = Math.max(0, Math.floor(by - br * 2.5));
    const y1 = Math.min(H - 1, Math.ceil(by + br * 2.5));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = Math.hypot(x - bx, y - by) / br;
        if (d > 2.5) continue;
        // 更宽更柔的高斯，弱化硬点
        const v = Math.exp(-d * d * 0.9) * 0.6;
        const i = y * W + x;
        out[i] = Math.max(out[i], v * clamp01(thickness[i] / 0.7));
      }
    }
  }
  return out;
}

/** 便捷封装：从存储实体直接构建仿真输入 */
export function makeSimulationInput(
  config: SimulationConfig,
  recipe: GlazeRecipe,
  shape: VesselShape,
  position: KilnPosition,
  curve: FiringCurve,
): SimulationInput {
  const mesh = buildMesh(shape, recipe.application);
  return { config, recipe, shape, mesh, position, curve };
}
