/** CPU 侧网格，与 WGSL 顶点输入布局严格对齐 */
export interface MeshData {
  positions: Float32Array; // xyz * vertexCount
  normals: Float32Array;
  uvs: Float32Array;
  /** 归一化高度 0..1（口沿=1，底足=0），用于釉厚分布 */
  heightNorm: Float32Array;
  indices: Uint32Array;
  vertexCount: number;
  indexCount: number;
  /** 模型包围尺寸 */
  radius: number;
  height: number;
}

function catmullRom(p0: { r: number; y: number }, p1: { r: number; y: number },
                    p2: { r: number; y: number }, p3: { r: number; y: number }, t: number) {
  const t2 = t * t, t3 = t2 * t;
  const r = 0.5 * ((2 * p1.r) + (-p0.r + p2.r) * t +
    (2 * p0.r - 5 * p1.r + 4 * p2.r - p3.r) * t2 +
    (-p0.r + 3 * p1.r - 3 * p2.r + p3.r) * t3);
  const y = 0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t +
    (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
    (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
  return { r, y };
}

/** 轮廓线 Catmull-Rom 插值后旋转成体；单位毫米，y=0 为底足 */
export function buildLathe(profile: { r: number; y: number }[], radialSegments: number, height: number): MeshData {
  const ring: { r: number; y: number }[] = [];
  const perSpan = 6;
  const p = [profile[0], ...profile, profile[profile.length - 1]];
  for (let i = 1; i < p.length - 2; i++) {
    for (let s = 0; s < perSpan; s++) {
      ring.push(catmullRom(p[i - 1], p[i], p[i + 1], p[i + 2], s / perSpan));
    }
  }
  ring.push(profile[profile.length - 1]);

  const rows = ring.length;
  const cols = radialSegments;
  const vertexCount = rows * cols;
  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const heightNorm = new Float32Array(vertexCount);
  let radius = 0;

  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const idx = j * cols + i;
      const theta = (i / cols) * Math.PI * 2;
      const r = Math.max(0, ring[j].r);
      radius = Math.max(radius, r);
      positions[idx * 3] = Math.cos(theta) * r;
      positions[idx * 3 + 1] = ring[j].y - height * 0.5; // 居中
      positions[idx * 3 + 2] = Math.sin(theta) * r;
      uvs[idx * 2] = i / cols;
      uvs[idx * 2 + 1] = j / (rows - 1);
      heightNorm[idx] = ring[j].y / height;
    }
  }

  const indices: number[] = [];
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * cols + i;
      const b = j * cols + ((i + 1) % cols);
      const c = (j + 1) * cols + i;
      const d = (j + 1) * cols + ((i + 1) % cols);
      indices.push(a, c, b, b, c, d);
    }
  }
  const normals = computeNormals(positions, new Uint32Array(indices));
  return {
    positions, normals, uvs, heightNorm,
    indices: new Uint32Array(indices),
    vertexCount, indexCount: indices.length,
    radius, height,
  };
}

export function computeNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const n = positions.length / 3;
  const normals = new Float32Array(positions.length);
  for (let k = 0; k < indices.length; k += 3) {
    const ia = indices[k] * 3, ib = indices[k + 1] * 3, ic = indices[k + 2] * 3;
    const ux = positions[ib] - positions[ia], uy = positions[ib + 1] - positions[ia + 1], uz = positions[ib + 2] - positions[ia + 2];
    const vx = positions[ic] - positions[ia], vy = positions[ic + 1] - positions[ia + 1], vz = positions[ic + 2] - positions[ia + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const i of [ia, ib, ic]) {
      normals[i] += nx; normals[i + 1] += ny; normals[i + 2] += nz;
    }
  }
  for (let i = 0; i < n; i++) {
    const x = normals[i * 3], y = normals[i * 3 + 1], z = normals[i * 3 + 2];
    const len = Math.hypot(x, y, z) || 1;
    normals[i * 3] = x / len; normals[i * 3 + 1] = y / len; normals[i * 3 + 2] = z / len;
  }
  return normals;
}

/** 极简 OBJ 解析：v / f（三角扇化），忽略 vt/vn/mtllib，自动重算法线 */
export function parseObj(text: string): { mesh: MeshData; summary: string } {
  const v: number[] = [];
  const faceCount0 = { n: 0 };
  const idx: number[] = [];
  let minY = Infinity, maxY = -Infinity, maxR = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const tok = line.split(/\s+/);
    if (tok[0] === 'v') {
      const x = +tok[1], y = +tok[2], z = +tok[3];
      v.push(x, y, z);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      maxR = Math.max(maxR, Math.hypot(x, z));
    } else if (tok[0] === 'f') {
      const ids = tok.slice(1).map((t) => parseInt(t.split('/')[0], 10) - 1);
      for (let i = 1; i < ids.length - 1; i++) idx.push(ids[0], ids[i], ids[i + 1]);
      faceCount0.n++;
    }
  }
  if (!v.length || !idx.length) throw new Error('OBJ 中没有可用的 v/f 数据');
  const height = maxY - minY || 1;
  const positions = new Float32Array(v);
  // 居中到底部 y=0 基准再整体居中
  for (let i = 0; i < positions.length / 3; i++) positions[i * 3 + 1] -= minY + height * 0.5;
  const normals = computeNormals(positions, new Uint32Array(idx));
  const vc = positions.length / 3;
  const uvs = new Float32Array(vc * 2);
  const heightNorm = new Float32Array(vc);
  for (let i = 0; i < vc; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    uvs[i * 2] = 0.5 + Math.atan2(z, x) / (Math.PI * 2);
    uvs[i * 2 + 1] = (y + height * 0.5) / height;
    heightNorm[i] = (y + height * 0.5) / height;
  }
  return {
    mesh: {
      positions, normals, uvs, heightNorm,
      indices: new Uint32Array(idx), vertexCount: vc, indexCount: idx.length,
      radius: maxR, height,
    },
    summary: `${v.length / 3} 顶点 / ${faceCount0.n} 面，高 ${height.toFixed(1)}mm，最大半径 ${maxR.toFixed(1)}mm`,
  };
}

/**
 * 釉层厚度分布（CPU 镜像版，GPU 在 WGSL 里同式计算）。
 * 口沿（heightNorm→1）和底足（→0）各薄一圈，施釉方式决定整体均匀度。
 */
export function thicknessFactor(heightN: number, application: string): number {
  const rim = Math.exp(-Math.pow((1 - heightN) / 0.09, 2));       // 口沿薄
  const foot = Math.exp(-Math.pow(heightN / 0.07, 2));            // 底足薄
  let f = 1 - 0.42 * rim - 0.35 * foot;
  if (application === 'spray') f *= 0.82 + 0.18 * heightN;        // 喷釉上厚下薄
  if (application === 'brush') f *= 0.9 + 0.08 * Math.sin(heightN * Math.PI * 6);
  if (application === 'pour') f *= 1.06 - 0.1 * rim;              // 浇釉口沿略挂
  return f;
}
