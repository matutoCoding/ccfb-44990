// 渲染：透明釉面层的次表面散射近似 + 独立釉面高光（GGX），
// 底色（compute 输出）与釉面反射分开算，支持内层釉透色叠加。
#include './common.wgsl'

// 注意：每个 vec3 占 16 字节（WGSL uniform 对齐规则），CPU 侧按此布局写入
struct Camera {
  viewProj: mat4x4<f32>,   // offset 0
  eyePos: vec3<f32>,       // offset 64
  lightDir: vec3<f32>,     // offset 80
  lightColor: vec3<f32>,   // offset 96
  ambient: vec3<f32>,      // offset 112
  exposure: f32,           // offset 124
  underMix: f32,           // offset 128
  underColor: vec3<f32>,   // offset 132（块内 4 + vec3）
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

struct VOutSim {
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

struct VSOut {
  @builtin(position) clip: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) hn: f32,
  @location(4) @interpolate(flat) flatId: u32,
};

@group(0) @binding(0) var<uniform> cam: Camera;
@group(0) @binding(1) var<storage, read> vin: array<VIn>;
@group(0) @binding(2) var<storage, read> sim: array<VOutSim>;

struct VSConstants {
  model: mat4x4<f32>,
};
@group(1) @binding(0) var<uniform> vsc: VSConstants;

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> VSOut {
  let v = vin[vid];
  let world = vsc.model * vec4<f32>(v.pos, 1.0);
  var o: VSOut;
  o.clip = cam.viewProj * world;
  o.world = world.xyz;
  o.normal = normalize((vsc.model * vec4<f32>(v.normal, 0.0)).xyz);
  o.uv = v.uv;
  o.hn = v.heightN;
  o.flatId = vid;
  return o;
}

fn ggxSpecular(n: vec3<f32>, v: vec3<f32>, l: vec3<f32>, rough: f32, f0: vec3<f32>) -> vec3<f32> {
  let h = normalize(v + l);
  let a = rough * rough;
  let ndh = max(dot(n, h), 0.0);
  let ndv = max(dot(n, v), 0.001);
  let ndl = max(dot(n, l), 0.0);
  let vdh = max(dot(v, h), 0.0);
  let d = (a * a) / (3.1415926 * pow(ndh * ndh * (a * a - 1.0) + 1.0, 2.0));
  let k = (a * a) / 2.0;
  let smith = (1.0 / (ndv * (1.0 - k) + k)) * (1.0 / (ndl * (1.0 - k) + k));
  let f = f0 + (vec3<f32>(1.0) - f0) * pow(1.0 - vdh, 5.0);
  return f * d * smith * 0.25 * ndl;
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  let s = sim[in.flatId];
  let n = normalize(in.normal);
  let v = normalize(cam.eyePos - in.world);
  let l = normalize(cam.lightDir);
  let ndl = max(dot(n, l), 0.0);

  // ---- 底色：compute 推演色 ----
  var bodyColor = s.color;

  // 多层釉：内层颜色通过外釉厚度做透射混合（厚度越大内层越被吸收）
  if (cam.underMix > 0.001) {
    let under = cam.underColor;
    let transmit = exp(-0.55 * s.flowedThickness);
    bodyColor = mix(bodyColor, under * (0.35 + 0.65 * bodyColor), cam.underMix * transmit);
  }

  // ---- 次表面散射近似：背光面沿法线 -L 方向的铜红/天青回渗 ----
  let back = max(dot(-n, l), 0.0);
  let sssTint = mix(vec3<f32>(0.10, 0.22, 0.25), vec3<f32>(0.45, 0.06, 0.05), s.copperRed);
  let sss = back * (0.18 + 0.5 * s.thickness) * sssTint * (0.4 + s.opalescence * 0.6);

  // 漫反射（釉下体色，与高光分离）
  let diffuse = bodyColor * (cam.ambient + cam.lightColor * ndl * 0.85);
  var color = diffuse + sss;

  // ---- 釉面高光：光滑玻璃釉，粗糙度随开片/气泡上升 ----
  let rough = clampf(0.06 + s.crackle * 0.18 + s.bubble * 0.12 + s.earthworm * 0.08, 0.05, 0.5);
  let f0 = vec3<f32>(0.04);
  let spec = ggxSpecular(n, v, l, rough, f0) * cam.lightColor;
  color += spec;

  // 釉面菲涅尔边缘反射（环境亮边，强化玻璃感）
  let fres = pow(1.0 - max(dot(n, v), 0.0), 5.0);
  color += fres * vec3<f32>(0.55, 0.62, 0.68) * (0.35 + s.opalescence * 0.35);

  // 乳浊表面泛光
  color += s.opalescence * 0.06 * (0.5 + 0.5 * ndl) * vec3<f32>(0.85, 0.9, 0.95);

  // compute 已输出 0..1 线性釉色，这里只做钳制 + gamma，不再重复 tonemap
  let outc = pow(clamp(color, vec3<f32>(0.0), vec3<f32>(1.0)), vec3<f32>(1.0 / 2.2));
  return vec4<f32>(outc, 1.0);
}
