// 窑变推演 compute：逐顶点计算釉厚 / 温度 / 还原 / 铜红 / 天青 / 乳浊 /
// 蚯蚓走泥纹 / 开片 / 气泡 / 流淌，并输出该顶点的基础线性釉色。
// 确定性：只用顶点属性 + uniforms + 哈希噪声，无时间、无线程内随机。
#include './common.wgsl'

struct SimUniforms {
  seed: u32,             // 整数种子，与 CPU 端 u32 同值
  application: u32,      // 0 dip 1 spray 2 brush 3 pour
  thicknessScale: f32,
  baseThickness: f32,
  peakTemp: f32,         // 本窑位实际峰值温度
  reduction: f32,        // 本窑位实际还原指数 0..1
  cuo: f32,              // CuO 塞格式摩尔（归一后）
  fe2o3: f32,
  sio2: f32,
  p2o5: f32,
  sno2: f32,
  tio2: f32,
  hasUnder: f32,         // 0/1
  underMix: f32,         // 内层透出权重
  flowStrength: f32,
  _p0: f32,
};

struct VIn {
  pos: vec3<f32>,
  _p0: f32,
  normal: vec3<f32>,
  _p1: f32,
  uv: vec2<f32>,
  heightN: f32,
  _pad: f32,
};

struct VOut {
  thickness: f32,
  localPeakTemp: f32,
  reduction: f32,
  copperRed: f32,
  celadon: f32,
  opalescence: f32,
  earthworm: f32,
  crackle: f32,
  bubble: f32,
  flowedThickness: f32,
  flowX: f32,
  flowY: f32,
  color: vec3<f32>,
  _pad: f32,
};

@group(0) @binding(0) var<uniform> U: SimUniforms;
@group(0) @binding(1) var<storage, read> Vin: array<VIn>;
@group(0) @binding(2) var<storage, read_write> Vout: array<VOut>;

// 线性空间基色（整体保持中高亮，渲染端只做 gamma，不重复压暗）
const C_CELADON  = vec3<f32>(0.42, 0.66, 0.68);   // 天青
const C_RED      = vec3<f32>(0.78, 0.18, 0.15);   // 铜红
const C_PURPLE   = vec3<f32>(0.50, 0.22, 0.42);   // 玫瑰紫（高还原铜红偏移）
const C_AMBER    = vec3<f32>(0.68, 0.46, 0.20);   // 氧化态铁黄褐
const C_CLEAR    = vec3<f32>(0.88, 0.92, 0.90);   // 透明釉底
const C_OPAL     = vec3<f32>(0.93, 0.95, 0.97);   // 乳浊青白
const C_CRACK    = vec3<f32>(0.22, 0.14, 0.10);   // 开片沁色
const C_WORM     = vec3<f32>(0.32, 0.18, 0.11);   // 蚯蚓走泥纹色

@compute @workgroup_size(128)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let id = gid.x;
  if (id >= arrayLength(&Vin)) { return; }
  let vi = Vin[id];
  let seed = U.seed;
  let hn = clampf(vi.heightN, 0.0, 1.0);

  // ---- 1. 局部釉厚（口沿/底足薄圈 + 施釉方式） ----
  let tfac = thicknessFactor(hn, U.application);
  let thickness0 = U.baseThickness * U.thicknessScale * tfac;

  // ---- 2. 顶点级温度扰动（同种子逐点固定） ----
  let tNoise = fbm2(vi.pos.x * 0.012 + 3.1, vi.pos.y * 0.012 - 1.7, mixSeed(seed, 11u)) - 0.5;
  let localTemp = U.peakTemp + tNoise * 14.0;

  // 温度对铜红的窗口：1240~1285 最佳，过温发黑，欠温不发色
  let tempWindow = smoothstepf(1180.0, 1250.0, localTemp) *
                   (1.0 - smoothstepf(1300.0, 1335.0, localTemp));

  // ---- 3. 局部还原（厚度越厚还原渗透越深，加空间噪声） ----
  let rNoise = fbm2(vi.pos.x * 0.02 - 5.2, vi.pos.z * 0.02 + 8.4, mixSeed(seed, 23u));
  let thickRed = smoothstepf(0.35, 1.25, thickness0);
  let reduction = clampf(U.reduction * (0.65 + 0.45 * thickRed) * (0.78 + 0.44 * rNoise), 0.0, 1.0);

  // ---- 4. 铜红：铜含量 × 还原 × 温度窗口 × 釉厚 ----
  let cuPotential = smoothstepf(0.02, 0.55, U.cuo * 6.0);
  var copperRed = cuPotential * reduction * tempWindow *
                  smoothstepf(0.45, 1.15, thickness0);
  // 斑块化：窑变流纹
  let blotch = fbm2(vi.pos.x * 0.008 + 20.0, vi.pos.y * 0.01 + 4.0, mixSeed(seed, 37u));
  copperRed *= 0.45 + 1.1 * blotch;
  copperRed = clampf(copperRed, 0.0, 1.0);

  // ---- 5. 天青：铁在还原下 + 适度铜，弱于铜红时显现 ----
  let fePotential = smoothstepf(0.05, 0.9, U.fe2o3 * 4.0);
  var celadon = fePotential * (0.35 + 0.65 * reduction) * tempWindow *
                (1.0 - 0.75 * copperRed) * (0.6 + 0.8 * (1.0 - blotch));
  celadon = clampf(celadon, 0.0, 1.0);

  // 氧化焰兜底：铁发琥珀色，铜发绿褐（用 celadon 通道负值语义不合适，
  // 直接在混色阶段按 reduction 走 C_AMBER）
  let oxidation = 1.0 - reduction;

  // ---- 6. 乳浊：SnO2/TiO2/P2O5 主导，磷促分相 ----
  var opal = clampf(
    smoothstepf(0.02, 0.35, U.sno2 + U.tio2 * 0.8) * 0.85 +
    smoothstepf(0.1, 0.6, U.p2o5) * 0.45 +
    (fbm2(vi.pos.x * 0.03, vi.pos.z * 0.03, mixSeed(seed, 41u)) - 0.35) * 0.4,
    0.0, 1.0);

  // ---- 7. 蚯蚓走泥纹：冷却时高黏度釉层断裂爬移，需要一定厚度+温差 ----
  let wormBand = smoothstepf(0.6, 1.1, thickness0) * smoothstepf(1150.0, 1260.0, localTemp);
  let wormNoise = fbm2(vi.pos.x * 0.015 + 70.0, vi.pos.y * 0.05 - 30.0, mixSeed(seed, 53u));
  let wormLine = smoothstepf(0.56, 0.72, wormNoise) - smoothstepf(0.78, 0.9, wormNoise);
  let earthworm = clampf(wormBand * wormLine * (0.5 + reduction), 0.0, 1.0);

  // ---- 8. 开片：热失配，硅高、釉厚、冷却快时更密；cellular 裂纹 ----
  let crackDensity = 9.0 + 26.0 * smoothstepf(0.6, 1.3, thickness0) *
                            smoothstepf(2.5, 9.0, U.sio2);
  let crack = crackleField(vi.uv.x, vi.uv.y, crackDensity, mixSeed(seed, 67u));
  let crackle = crack * (0.35 + 0.65 * smoothstepf(0.55, 1.2, thickness0));

  // ---- 9. 气泡：厚度与温度促进逸出残留 ----
  let bubbleDensity = clampf(0.08 + 0.35 * smoothstepf(0.7, 1.3, thickness0) *
                             smoothstepf(1200.0, 1290.0, localTemp), 0.0, 0.55);
  let bubble = bubbleField(vi.uv.x, vi.uv.y, bubbleDensity, mixSeed(seed, 79u));

  // ---- 10. 流淌：高温低黏度，釉沿表面向下汇聚 ----
  let flowK = smoothstepf(1220.0, 1290.0, localTemp) * U.flowStrength *
              smoothstepf(0.5, 1.2, thickness0);
  // 向下（-y）迁移：高度越低承接越多；口沿流失
  let downward = (1.0 - hn) * (1.0 - hn);
  let flowNoise = fbm2(vi.pos.x * 0.01 + 9.0, vi.pos.y * 0.02, mixSeed(seed, 83u));
  var flowed = thickness0 * (1.0 - 0.35 * flowK * smoothstepf(0.55, 1.0, hn)) *
               (1.0 + flowK * (0.55 * downward + 0.3 * flowNoise));
  // 底足一圈不挂釉（工艺刮足）
  flowed *= 1.0 - 0.92 * exp(-pow(hn / 0.045, 2.0));
  flowed = max(flowed, 0.05);
  let flowX = (flowNoise - 0.5) * flowK * 0.4;
  let flowY = -flowK * (0.6 + 0.6 * downward);

  // ---- 11. 基础线性釉色混合 ----
  // 透明釉底随厚度做 Beer-Lambert 式加深
  let depth = clampf(flowed / 1.2, 0.0, 2.2);
  var base = C_CLEAR * exp(-0.32 * depth);

  // 天青层
  base = mix(base, C_CELADON, clampf(celadon * 0.85, 0.0, 0.92));
  // 铜红层：高还原向紫偏移
  let redTint = mix(C_RED, C_PURPLE, clampf(reduction * 0.7 * smoothstepf(0.6, 1.0, U.cuo * 6.0), 0.0, 1.0));
  base = mix(base, redTint, clampf(copperRed * 0.9, 0.0, 0.95));
  // 氧化焰铁色兜底
  base = mix(base, C_AMBER, oxidation * fePotential * 0.45 * (1.0 - copperRed));
  // 乳浊提亮、压饱和
  base = mix(base, C_OPAL, opal * 0.55);
  // 蚯蚓走泥纹压暗
  base = mix(base, C_WORM, earthworm * 0.8);
  // 开片沁色（片纹在片内留干净，线上走深色）
  base = mix(base, C_CRACK, crackle * 0.75);
  // 气泡：微亮凸点
  base = mix(base, clamp(base + vec3<f32>(0.12), vec3<f32>(0.0), vec3<f32>(1.0)), bubble * 0.5);

  // 过温烧枯整体压暗
  let overfire = smoothstepf(1310.0, 1345.0, localTemp);
  base *= 1.0 - overfire * 0.45;

  Vout[id] = VOut(
    thickness0, localTemp, reduction, copperRed, celadon, opal,
    earthworm, crackle, bubble, flowed, flowX, flowY,
    clamp(base, vec3<f32>(0.0), vec3<f32>(1.0)), 0.0
  );
}
