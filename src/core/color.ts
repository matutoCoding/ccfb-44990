// ============================================================================
// 颜色工具：线性 sRGB 转换、吸收系数呈色、数据纹理打包
// ============================================================================

export type RGB = [number, number, number];

export function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/** sRGB 通道 → 线性光 */
export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** 线性光 → sRGB 通道 */
export function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/**
 * Beer–Lambert 定律：厚度 d（mm）的吸收层透射率
 * T = exp(-absorption * d)
 * 厚度翻倍时 T(d*2) = T(d)^2 —— 颜色加深且向吸收最强通道的互补色方向走
 */
export function beerLambert(absorption: RGB, thicknessMm: number): RGB {
  return [
    Math.exp(-absorption[0] * thicknessMm),
    Math.exp(-absorption[1] * thicknessMm),
    Math.exp(-absorption[2] * thicknessMm),
  ];
}

/** 线性 RGB → RGBA8（rgba8unorm 存储用） */
export function linearToRGBA8(r: number, g: number, b: number, a = 1): Uint8ClampedArray {
  return new Uint8ClampedArray([
    clampByte(linearToSrgb(r) * 255),
    clampByte(linearToSrgb(g) * 255),
    clampByte(linearToSrgb(b) * 255),
    clampByte(a * 255),
  ]);
}

/** 0..1 标量场 → RGBA8 灰度纹理（仅红通道有效） */
export function scalarFieldToRGBA8(field: Float32Array): Uint8ClampedArray {
  const out = new Uint8ClampedArray(field.length * 4);
  for (let i = 0; i < field.length; i++) {
    const v = clampByte(field[i] * 255);
    out[i * 4] = v;
    out[i * 4 + 1] = v;
    out[i * 4 + 2] = v;
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** 多标量场打包为纹理（最多 4 个场 → RGBA），用于一次性上传 */
export function fieldsToRGBA8(
  fields: Array<Float32Array | undefined>,
  width: number,
  height: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let ch = 0; ch < 4; ch++) {
    const f = fields[ch];
    if (!f) continue;
    for (let i = 0; i < f.length; i++) {
      out[i * 4 + ch] = clampByte(f[i] * 255);
    }
  }
  return out;
}

/** 简易热力色带（低温蓝 → 高温红黄），温度场可视化用，输入输出均为 sRGB 0..1 */
export function heatColor(t: number): RGB {
  const stops: Array<[number, RGB]> = [
    [0.0, [0.13, 0.22, 0.55]],
    [0.35, [0.2, 0.55, 0.75]],
    [0.6, [0.9, 0.75, 0.35]],
    [0.82, [0.9, 0.4, 0.15]],
    [1.0, [0.8, 0.12, 0.08]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (t <= t1) {
      const k = (t - t0) / (t1 - t0);
      return [
        c0[0] + (c1[0] - c0[0]) * k,
        c0[1] + (c1[1] - c0[1]) * k,
        c0[2] + (c1[2] - c0[2]) * k,
      ];
    }
  }
  return stops[stops.length - 1][1];
}
