// ============================================================================
// 确定性随机与噪声 —— 相同种子必须逐字节复现，禁止使用 Math.random / Date.now
// ============================================================================

/** mulberry32：32 位状态的确定性 PRNG，返回 [0,1) */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a 字符串哈希 → uint32 */
export function hashString(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** 多通道数值哈希 → uint32，用于把仿真参数折叠成种子 */
export function hashNumbers(values: number[]): number {
  let h = 0x811c9dc5;
  for (const v of values) {
    const buf = new ArrayBuffer(8);
    new DataView(buf).setFloat64(0, v, true);
    const u32 = new Uint32Array(buf);
    for (let k = 0; k < 2; k++) {
      h ^= u32[k];
      h = Math.imul(h, 0x01000193);
    }
  }
  return h >>> 0;
}

/** 组合多个 uint32 种子 */
export function mixSeed(...seeds: number[]): number {
  let h = 0x811c9dc5;
  for (const s of seeds) {
    h ^= s >>> 0;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** 确定性一维值噪声，x 可为任意实数，输出 [0,1) */
export function valueNoise1D(randAt: (i: number) => number, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const a = randAt(i);
  const b = randAt(i + 1);
  const t = f * f * (3 - 2 * f);
  return a + (b - a) * t;
}

/** 确定性二维值噪声，输出 [0,1)；grid 控制单元尺寸 */
export function valueNoise2D(
  randAt: (ix: number, iy: number) => number,
  x: number,
  y: number,
): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = randAt(ix, iy);
  const b = randAt(ix + 1, iy);
  const c = randAt(ix, iy + 1);
  const d = randAt(ix + 1, iy + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** 多频叠加分形噪声（二维值噪声），输出约 [0,1) */
export function fbm2D(
  randAt: (ix: number, iy: number) => number,
  x: number,
  y: number,
  octaves = 4,
): number {
  let amp = 0.5;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise2D(randAt, x * freq, y * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.07; // 非整数倍避免网格对齐
  }
  return sum / norm;
}

/** 平滑限幅：把 x 压到 [0,1] */
export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** 平滑阶梯 */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}
