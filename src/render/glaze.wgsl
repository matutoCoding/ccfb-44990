// ============================================================================
// 钧瓷釉面 WGSL 着色器
// 光照分层：胎体漫反射 → 釉层 Beer–Lambert 吸收 → 次表面散射 → 釉面清漆高光
// 所有纹理为 rgba8unorm 数据场，0..1
// ============================================================================

struct CameraUniforms {
  viewProj : mat4x4<f32>,
  model    : mat4x4<f32>,
  eyePos   : vec3<f32>,
  _pad0    : f32,
  lightDir : vec3<f32>,
  _pad1    : f32,
};

struct MaterialUniforms {
  bodyAbsorption : vec3<f32>,   // 每毫米吸收系数
  _p0            : f32,
  redAbsorption  : vec3<f32>,
  _p1            : f32,
  cyanAbsorption : vec3<f32>,
  _p2            : f32,
  scatterTint    : vec3<f32>,
  thicknessScale : f32,         // 厚度场(0..1)→毫米的标定
  roughness      : f32,
  _p3            : f32,
  _p4            : f32,
  _p5            : f32,
};

@group(0) @binding(0) var<uniform> camera : CameraUniforms;
@group(0) @binding(1) var<uniform> material : MaterialUniforms;
@group(0) @binding(2) var fieldTex : texture_2d<f32>;   // 厚度/铜红/天青/乳浊
@group(0) @binding(3) var detailTex : texture_2d<f32>;  // 气泡/蚯蚓/开片/流淌
@group(0) @binding(4) var samplerLin : sampler;

struct VertexIn {
  @location(0) position : vec3<f32>,
  @location(1) normal   : vec3<f32>,
  @location(2) uv       : vec2<f32>,
};

struct VertexOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) worldPos : vec3<f32>,
  @location(1) normal   : vec3<f32>,
  @location(2) uv       : vec2<f32>,
};

@vertex
fn vs_main(in : VertexIn) -> VertexOut {
  var out : VertexOut;
  let world = camera.model * vec4<f32>(in.position, 1.0);
  out.worldPos = world.xyz;
  out.clipPos = camera.viewProj * world;
  out.normal = normalize((camera.model * vec4<f32>(in.normal, 0.0)).xyz);
  // 纹理 v 翻转：CPU 场数据首行是器身底部
  out.uv = vec2<f32>(in.uv.x, 1.0 - in.uv.y);
  return out;
}

// GGX 微面高光（釉面清漆层，低粗糙度）
fn distributionGGX(nDotH : f32, roughness : f32) -> f32 {
  let a = roughness * roughness;
  let a2 = a * a;
  let d = nDotH * nDotH * (a2 - 1.0) + 1.0;
  return a2 / max(3.14159265 * d * d, 1e-7);
}

fn schlickFresnel(cosTheta : f32, f0 : vec3<f32>) -> vec3<f32> {
  return f0 + (vec3<f32>(1.0) - f0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

@fragment
fn fs_main(in : VertexOut) -> @location(0) vec4<f32> {
  let fields = textureSample(fieldTex, samplerLin, in.uv);
  let details = textureSample(detailTex, samplerLin, in.uv);
  let thickness01 = fields.r;
  let copperRed   = fields.g;
  let skyCyan     = fields.b;
  let opacity     = fields.a;
  let bubbles     = details.r;
  let earthworm   = details.g;
  let crackle     = details.b;
  let flow        = details.a;

  let N = normalize(in.normal);
  let V = normalize(camera.eyePos - in.worldPos);
  let L = normalize(-camera.lightDir);
  let H = normalize(V + L);
  let nDotL = max(dot(N, L), 0.0);
  let nDotV = max(dot(N, V), 0.0);
  let nDotH = max(dot(N, H), 0.0);

  // ---- 1. 胎体：高温烧结的暖灰陶胎，受釉层乳浊遮挡 ----
  let clayColor = vec3<f32>(0.36, 0.27, 0.2);
  let clayDiffuse = clayColor * (0.28 + 0.72 * nDotL);

  // ---- 2. 釉层吸收（Beer–Lambert，厚度单位 mm）----
  let thicknessMm = max(thickness01 * material.thicknessScale, 0.02);
  var absorption = material.bodyAbsorption
                 + material.redAbsorption * copperRed
                 + material.cyanAbsorption * skyCyan;
  // 流淌聚釉处吸收加深
  absorption *= 1.0 + flow * 0.35;
  let transmission = exp(-absorption * thicknessMm);

  // ---- 3. 次表面散射：乳浊相 + 气泡的背向散射，染色随主呈色 ----
  let wrap = clamp((dot(N, L) + 0.45) / 1.45, 0.0, 1.0);
  let backV = clamp(dot(-N, L), 0.0, 1.0);
  let sssStrength = opacity * 0.55 + bubbles * 0.3;
  let scatter = material.scatterTint * sssStrength
              * (0.5 * wrap + 0.5 * backV * backV);

  // 釉下颜色：透射看到的胎体 + 体积散射，薄层自然透出胎色（脱口）
  let underGlaze = clayDiffuse * transmission * (1.0 - opacity * 0.75)
                 + scatter * vec3<f32>(0.95, 0.97, 1.0);

  // ---- 4. 纹理细节调制 ----
  // 蚯蚓走泥纹：痕心压暗、边缘提亮（填釉脊）
  let wormDark = vec3<f32>(0.32, 0.22, 0.24);
  var surface = mix(underGlaze, underGlaze * wormDark + 0.04, earthworm * 0.8);
  // 开片：深色细线 + 极弱高光槽
  let crackColor = vec3<f32>(0.18, 0.15, 0.16);
  surface = mix(surface, crackColor, crackle * 0.32);
  // 气泡：柔和的次表面气幕，极低强度避免可见灰点
  surface += material.scatterTint * bubbles * 0.06;

  // ---- 5. 釉面清漆高光（与釉下颜色分离的独立层）----
  let f0 = vec3<f32>(0.045);
  let D = distributionGGX(nDotH, max(material.roughness, 0.08));
  let F = schlickFresnel(max(dot(H, V), 0.0), f0);
  let k = (material.roughness + 1.0);
  let k2 = k * k / 8.0;
  let ggxV = nDotV / (nDotV * (1.0 - k2) + k2);
  let ggxL = nDotL / (nDotL * (1.0 - k2) + k2);
  let specular = D * F * ggxV * ggxL * nDotL;

  // 环境补光（天光冷色 + 地面暖色反弹），保证旋转时暗部不死黑
  let sky = vec3<f32>(0.32, 0.4, 0.52) * (0.4 + 0.6 * nDotV);
  let bounce = vec3<f32>(0.24, 0.18, 0.13) * (1.0 - nDotV) * 0.5;
  let ambient = (sky + bounce) * transmission + scatter * 0.35;

  var color = surface + ambient + vec3<f32>(specular);
  // 开片槽略降高光
  color *= 1.0 - crackle * 0.12;

  // 线性 → sRGB（输出视图默认是 sRGB 编码目标时由管线格式处理，这里输出线性，
  // 管线使用 rgba16float 再由 tonemap pass 统一转换）
  return vec4<f32>(clamp(color, vec3<f32>(0.0), vec3<f32>(4.0)), 1.0);
}
