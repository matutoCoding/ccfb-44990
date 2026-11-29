// ============================================================================
// 后处理：ACES 近似色调映射 + 线性→sRGB，全屏三角形
// ============================================================================

struct PostUniforms {
  exposure : f32,
  _pad : vec3<f32>,
};

@group(0) @binding(0) var hdrTex : texture_2d<f32>;
@group(0) @binding(1) var hdrSampler : sampler;
@group(0) @binding(2) var<uniform> uniforms : PostUniforms;

@vertex
fn vs_fullscreen(@builtin(vertex_index) vi : u32) -> @builtin(position) vec4<f32> {
  var pos = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -3.0),
    vec2<f32>(3.0, 1.0),
    vec2<f32>(-1.0, 1.0),
  );
  return vec4<f32>(pos[vi], 0.0, 1.0);
}

fn acesTone(x : vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs_main(@builtin(position) fragCoord : vec4<f32>) -> @location(0) vec4<f32> {
  let dims = vec2<f32>(textureDimensions(hdrTex));
  let uv = fragCoord.xy / dims;
  var hdr = textureSample(hdrTex, hdrSampler, uv).rgb * uniforms.exposure;
  let mapped = acesTone(hdr);
  let srgb = pow(mapped, vec3<f32>(1.0 / 2.2));
  return vec4<f32>(srgb, 1.0);
}
