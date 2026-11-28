// 公共 WGSL：确定性哈希 / 噪声 / 釉厚分布。
// 不使用任何时间或管线局部状态，同种子同输入必出同结果。
// CPU 侧 src/core/simCpu.ts 为同式镜像，两份改动必须同步。

fn hash32u(x: u32) -> u32 {
  var h = x;
  h = (h ^ (h >> 16u)) * 0x45d9f3bu;
  h = (h ^ (h >> 16u)) * 0x45d9f3bu;
  return h ^ (h >> 16u);
}

fn mixSeed(a: u32, b: u32) -> u32 {
  var h = a ^ (b * 0x9e3779b9u);
  h = (h ^ (h >> 16u)) * 0x7feb352du;
  h = (h ^ (h >> 15u)) * 0x846ca68bu;
  return h ^ (h >> 16u);
}

fn rand2(p: vec2<u32>, seed: u32) -> f32 {
  let h = hash32u(mixSeed(mixSeed(seed, p.x), p.y));
  return f32(h) / 4294967296.0;
}

fn hash2(ix: i32, iy: i32, seed: u32) -> f32 {
  return rand2(vec2<u32>(u32(ix), u32(iy)), seed);
}

fn vnoise2(x: f32, y: f32, seed: u32) -> f32 {
  let ix = i32(floor(x));
  let iy = i32(floor(y));
  let fx = x - f32(ix);
  let fy = y - f32(iy);
  let ux = fx * fx * (3.0 - 2.0 * fx);
  let uy = fy * fy * (3.0 - 2.0 * fy);
  let a = hash2(ix, iy, seed);
  let b = hash2(ix + 1, iy, seed);
  let c = hash2(ix, iy + 1, seed);
  let d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

fn fbm2(x: f32, y: f32, seed: u32) -> f32 {
  var sum = 0.0;
  var amp = 0.5;
  var fx = x;
  var fy = y;
  for (var i = 0; i < 4; i++) {
    sum += amp * vnoise2(fx, fy, mixSeed(seed, u32(i) * 7919u + 17u));
    fx = fx * 2.03 + 11.7;
    fy = fy * 2.01 - 4.3;
    amp *= 0.5;
  }
  return sum;
}

// 施釉厚度分布：口沿、底足各薄一圈
fn thicknessFactor(heightN: f32, application: u32) -> f32 {
  let rim = exp(-pow((1.0 - heightN) / 0.09, 2.0));
  let foot = exp(-pow(heightN / 0.07, 2.0));
  var f = 1.0 - 0.42 * rim - 0.35 * foot;
  // 0 dip 1 spray 2 brush 3 pour
  if (application == 1u) { f *= 0.82 + 0.18 * heightN; }
  if (application == 2u) { f *= 0.9 + 0.08 * sin(heightN * 6.0 * 3.1415926); }
  if (application == 3u) { f *= 1.06 - 0.1 * rim; }
  return max(f, 0.15);
}

fn clampf(x: f32, lo: f32, hi: f32) -> f32 { return min(hi, max(lo, x)); }
fn smoothstepf(e0: f32, e1: f32, x: f32) -> f32 {
  let t = clampf((x - e0) / (e1 - e0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

// 开片：uv 网格 cellular，返回裂纹线强度 0..1
fn crackleField(u: f32, v: f32, scale: f32, seed: u32) -> f32 {
  let x = u * scale;
  let y = v * scale;
  let ix = floor(x);
  let iy = floor(y);
  var f1 = 8.0;
  var f2 = 8.0;
  for (var jy = -1; jy <= 1; jy++) {
    for (var jx = -1; jx <= 1; jx++) {
      let gx = ix + f32(jx);
      let gy = iy + f32(jy);
      let px = gx + hash2(i32(gx), i32(gy), mixSeed(seed, 101u));
      let py = gy + hash2(i32(gx), i32(gy), mixSeed(seed, 202u));
      let d = distance(vec2<f32>(x, y), vec2<f32>(px, py));
      if (d < f1) { f2 = f1; f1 = d; }
      else if (d < f2) { f2 = d; }
    }
  }
  let edge = f2 - f1;
  return 1.0 - smoothstepf(0.02, 0.11, edge);
}

// 气泡：uv 稀疏格点，返回 (气泡遮罩, 高光位置)
fn bubbleField(u: f32, v: f32, density: f32, seed: u32) -> f32 {
  let cells = 26.0;
  let x = u * cells;
  let y = v * cells;
  let ix = i32(floor(x));
  let iy = i32(floor(y));
  var hit = 0.0;
  for (var jy = -1; jy <= 1; jy++) {
    for (var jx = -1; jx <= 1; jx++) {
      let gx = ix + jx;
      let gy = iy + jy;
      let alive = hash2(gx, gy, mixSeed(seed, 303u));
      if (alive < density) {
        let cx = f32(gx) + hash2(gx, gy, mixSeed(seed, 404u));
        let cy = f32(gy) + hash2(gx, gy, mixSeed(seed, 505u));
        let rad = 0.06 + 0.16 * hash2(gx, gy, mixSeed(seed, 606u));
        let d = distance(vec2<f32>(x, y), vec2<f32>(cx, cy));
        hit = max(hit, 1.0 - smoothstepf(rad * 0.55, rad, d));
      }
    }
  }
  return hit;
}
