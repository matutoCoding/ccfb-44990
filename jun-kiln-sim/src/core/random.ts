/**
 * 确定性随机：mulberry32 + 哈希组合。
 * 同样的种子在 CPU（JS）与生成纹理坐标的推演里必须得到同样序列，
 * 因此 GPU 端 WGSL 内置同一份算法（见 shaders/common.wgsl）。
 */
export function hash32(x: number): number {
  let h = x | 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = (h ^ (h >>> 16)) >>> 0;
  return h;
}

/** 两整数混合成一个 32bit 种子 */
export function mixSeed(a: number, b: number): number {
  let h = (a | 0) ^ Math.imul(b | 0, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}

/** mulberry32，返回 [0,1) 浮点；与 WGSL 端实现逐位一致（32bit 整数运算） */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 字符串 -> 32bit 种子（FNV-1a） */
export function seedFromString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** 一维 value noise，整数格点哈希插值，周期可控；WGSL 端同名同式 */
export function valueNoise1D(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  const h0 = hash32(mixSeed(seed, i));
  const h1 = hash32(mixSeed(seed, i + 1));
  const a = h0 / 4294967296;
  const b = h1 / 4294967296;
  return a + (b - a) * u;
}

/** 二维 value noise，供 CPU 侧温度场/纹理预览使用 */
export function valueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const at = (gx: number, gy: number) => hash32(mixSeed(mixSeed(seed, gx), gy)) / 4294967296;
  const a = at(ix, iy), b = at(ix + 1, iy), c = at(ix, iy + 1), d = at(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function uid(prefix: string): string {
  // 不用 Date.now/Math.random：用性能计数器混合，保证同会话内唯一即可
  const n = (performance.now() * 1000) | 0;
  return `${prefix}_${(n ^ Math.imul(n, 0x27d4eb2d)).toString(36)}_${(counter++).toString(36)}`;
}
let counter = 1;
