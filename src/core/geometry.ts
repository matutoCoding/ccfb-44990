// ============================================================================
// 器型几何：轮廓线旋转成面、OBJ 解析、施釉厚度分布（口沿/底足薄一圈）
// ============================================================================

import type { MeshData, ProfilePoint, VesselShape } from './types';
import { clamp, smoothstep } from './rng';

/**
 * 轮廓线旋转生成封闭回转体。
 * profile 从底心 (r=0) 出发，沿外壁到口沿；首点 r 必须为 0（底心）。
 * 自动补底面与口沿封口。
 */
export function latheToMesh(
  profile: ProfilePoint[],
  radialSegments: number,
  nominalHeightCm: number,
): MeshData {
  if (profile.length < 2) throw new Error('轮廓至少需要 2 个点');
  const n = profile.length;
  // 周向 segments+1 列：最后一列复制首列位置但 u=1，保证每个三角形 UV 连续，
  // 彻底消除接缝处的纹理插值伪影
  const ring = radialSegments + 1;
  const vertexCount = n * ring;

  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const height01 = new Float32Array(vertexCount);
  const radius01 = new Float32Array(vertexCount);

  const maxY = Math.max(...profile.map((p) => p.y));
  const maxR = Math.max(...profile.map((p) => p.r));

  for (let i = 0; i < n; i++) {
    const { r, y } = profile[i];
    for (let j = 0; j < ring; j++) {
      // 最后一列（j=radialSegments）角度回到 0，与首列同位置
      const theta = (j / radialSegments) * Math.PI * 2;
      const idx = i * ring + j;
      positions[idx * 3] = r * Math.cos(theta);
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = r * Math.sin(theta);
      uvs[idx * 2] = j / radialSegments; // 0..1
      uvs[idx * 2 + 1] = i / (n - 1);
      height01[idx] = maxY > 0 ? y / maxY : 0;
      radius01[idx] = maxR > 0 ? r / maxR : 0;
    }
  }

  const indices: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * ring + j;
      const b = (i + 1) * ring + j;
      const c = (i + 1) * ring + j + 1;
      const d = i * ring + j + 1;
      indices.push(a, b, d, b, c, d);
    }
  }

  const mesh: MeshData = {
    positions,
    normals: new Float32Array(vertexCount * 3),
    uvs,
    indices: new Uint32Array(indices),
    height01,
    radius01,
    thicknessFactor: new Float32Array(vertexCount),
    bounds: { minY: 0, maxY, maxR },
  };
  recomputeNormals(mesh);
  return mesh;
}

/** 由面索引累加重新计算平滑法线（OBJ 导入与旋转体共用） */
export function recomputeNormals(mesh: MeshData): void {
  const { positions, normals, indices } = mesh;
  normals.fill(0);
  for (let k = 0; k < indices.length; k += 3) {
    const ia = indices[k] * 3;
    const ib = indices[k + 1] * 3;
    const ic = indices[k + 2] * 3;
    const ax = positions[ia];
    const ay = positions[ia + 1];
    const az = positions[ia + 2];
    const ux = positions[ib] - ax;
    const uy = positions[ib + 1] - ay;
    const uz = positions[ib + 2] - az;
    const vx = positions[ic] - ax;
    const vy = positions[ic + 1] - ay;
    const vz = positions[ic + 2] - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const vi of [indices[k], indices[k + 1], indices[k + 2]]) {
      normals[vi * 3] += nx;
      normals[vi * 3 + 1] += ny;
      normals[vi * 3 + 2] += nz;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    if (len > 1e-8) {
      normals[i] /= len;
      normals[i + 1] /= len;
      normals[i + 2] /= len;
    }
  }
  fixPoleNormals(mesh);
}

/**
 * 极点（r=0 的底心/封顶处）三角形退化、面法线累加为零，
 * 用同环相邻有效顶点的法线平均兜底。
 */
function fixPoleNormals(mesh: MeshData): void {
  const { positions, normals } = mesh;
  const vertexCount = positions.length / 3;
  for (let i = 0; i < vertexCount; i++) {
    const len = Math.hypot(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]);
    if (len > 1e-8) continue;
    const y = positions[i * 3 + 1];
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let hits = 0;
    for (let k = 0; k < vertexCount; k++) {
      if (k === i) continue;
      const kLen = Math.hypot(normals[k * 3], normals[k * 3 + 1], normals[k * 3 + 2]);
      if (kLen < 1e-8) continue;
      if (Math.abs(positions[k * 3 + 1] - y) > 1e-4) continue;
      sx += normals[k * 3];
      sy += normals[k * 3 + 1];
      sz += normals[k * 3 + 2];
      hits++;
    }
    if (hits === 0) {
      sx = 0;
      sy = 1;
      sz = 0;
    }
    const l = Math.hypot(sx, sy, sz) || 1;
    normals[i * 3] = sx / l;
    normals[i * 3 + 1] = sy / l;
    normals[i * 3 + 2] = sz / l;
  }
}

/**
 * 极简 OBJ 解析器：支持 v / vt / vn / f（v、v/vt、v//vn、v/vt/vn），
 * 多个 group 合并为一个网格。
 */
export function parseObj(text: string, nominalHeightCm: number): MeshData {
  const pos: number[][] = [];
  const uv: number[][] = [];
  const nrm: number[][] = [];
  const outPos: number[] = [];
  const outUv: number[] = [];
  const outNrm: number[] = [];
  const indexMap = new Map<string, number>();
  const indices: number[] = [];

  const vertRef = (token: string): number => {
    const key = token;
    const hit = indexMap.get(key);
    if (hit !== undefined) return hit;
    const parts = token.split('/');
    const vi = parseIndex(parts[0], pos.length);
    const p = pos[vi];
    const idx = outPos.length / 3;
    outPos.push(p[0], p[1], p[2]);
    if (parts[1]) {
      const ti = parseIndex(parts[1], uv.length);
      outUv.push(uv[ti][0], uv[ti][1]);
    } else {
      outUv.push(0, 0);
    }
    if (parts[2]) {
      const ni = parseIndex(parts[2], nrm.length);
      outNrm.push(nrm[ni][0], nrm[ni][1], nrm[ni][2]);
    }
    indexMap.set(key, idx);
    return idx;
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const tokens = line.split(/\s+/);
    switch (tokens[0]) {
      case 'v':
        pos.push(tokens.slice(1, 4).map(Number));
        break;
      case 'vt':
        uv.push(tokens.slice(1, 3).map(Number));
        break;
      case 'vn':
        nrm.push(tokens.slice(1, 4).map(Number));
        break;
      case 'f': {
        const refs = tokens.slice(1).map(vertRef);
        for (let k = 1; k < refs.length - 1; k++) {
          indices.push(refs[0], refs[k], refs[k + 1]);
        }
        break;
      }
      default:
        break;
    }
  }

  if (outPos.length === 0) throw new Error('OBJ 中没有可用顶点');

  // 归一化到标称高度，底面落到 y=0
  let minY = Infinity;
  let maxY = -Infinity;
  let maxR = 0;
  for (let i = 0; i < outPos.length; i += 3) {
    minY = Math.min(minY, outPos[i + 1]);
    maxY = Math.max(maxY, outPos[i + 1]);
    maxR = Math.max(maxR, Math.hypot(outPos[i], outPos[i + 2]));
  }
  const scale = nominalHeightCm / Math.max(1e-6, maxY - minY);
  for (let i = 0; i < outPos.length; i += 3) {
    outPos[i] = (outPos[i] - 0) * scale;
    outPos[i + 1] = (outPos[i + 1] - minY) * scale;
    outPos[i + 2] = outPos[i + 2] * scale;
  }
  maxR *= scale;

  const vertexCount = outPos.length / 3;
  const positions = Float32Array.from(outPos);
  const uvs = Float32Array.from(outUv);
  const normals = Float32Array.from(outNrm);
  const mesh: MeshData = {
    positions,
    normals: normals.length === vertexCount * 3 ? normals : new Float32Array(vertexCount * 3),
    uvs: uvs.length === vertexCount * 2 ? uvs : new Float32Array(vertexCount * 2),
    indices: Uint32Array.from(indices),
    height01: new Float32Array(vertexCount),
    radius01: new Float32Array(vertexCount),
    thicknessFactor: new Float32Array(vertexCount),
    bounds: { minY: 0, maxY: nominalHeightCm, maxR },
  };

  for (let i = 0; i < vertexCount; i++) {
    mesh.height01[i] = nominalHeightCm > 0 ? positions[i * 3 + 1] / nominalHeightCm : 0;
    mesh.radius01[i] = maxR > 0 ? Math.hypot(positions[i * 3], positions[i * 3 + 2]) / maxR : 0;
  }
  if (!outNrm.length) recomputeNormals(mesh);
  return mesh;
}

function parseIndex(token: string, count: number): number {
  const v = Number(token);
  return v > 0 ? v - 1 : count + v; // 负索引相对末尾
}

/**
 * 施釉厚度分布：
 * - 口沿（高度接近 1）薄一圈
 * - 底足（高度接近 0）薄一圈
 * - 蘸釉整体最匀；喷釉中部偏厚、口沿更薄；浇釉自上而下递减但底心积釉
 */
export function applyThicknessDistribution(
  mesh: MeshData,
  method: 'dip' | 'spray' | 'pour',
): void {
  const { height01, radius01, thicknessFactor } = mesh;
  for (let i = 0; i < thicknessFactor.length; i++) {
    const h = height01[i];
    const r = radius01[i];
    const rimThin = 1 - 0.65 * smoothstep(0.86, 1.0, h);
    const footThin = 1 - 0.7 * (1 - smoothstep(0.0, 0.12, h));
    let f = rimThin * footThin;

    if (method === 'spray') {
      // 喷釉：中部吃釉多，口沿飘釉更薄
      const midBoost = 0.85 + 0.3 * Math.sin(clamp(h, 0, 1) * Math.PI);
      f *= midBoost;
    } else if (method === 'pour') {
      // 浇釉：自上而下，底足圈内侧积釉（pool 增益独立叠加，盖过底足薄釉）
      const gradient = 1.15 - 0.45 * h;
      const bottomPool = h < 0.08 ? 1.9 : 1;
      f = f * gradient * bottomPool;
    }
    thicknessFactor[i] = clamp(f, 0.15, 1.6);
  }
}

/** 从器型记录构建网格并套上厚度分布 */
export function buildMesh(shape: VesselShape, application: 'dip' | 'spray' | 'pour'): MeshData {
  let mesh: MeshData;
  if (shape.source.kind === 'lathe') {
    mesh = latheToMesh(shape.source.profile, shape.source.segments, shape.nominalHeightCm);
  } else {
    mesh = parseObj(shape.source.text, shape.nominalHeightCm);
  }
  applyThicknessDistribution(mesh, application);
  return mesh;
}

// ----------------------------------------------------------------------------
// 测试用默认器型：梅瓶 / 碗 / 洗
// ----------------------------------------------------------------------------

export function meipingProfile(): ProfilePoint[] {
  // 底心 → 底足外撇 → 丰肩 → 束颈 → 小口口沿
  return [
    { r: 0, y: 0 },
    { r: 3.2, y: 0 },
    { r: 3.6, y: 0.6 },
    { r: 3.4, y: 2.5 },
    { r: 4.6, y: 8 },
    { r: 6.4, y: 15 },
    { r: 6.9, y: 19 },
    { r: 6.1, y: 22 },
    { r: 4.2, y: 25 },
    { r: 2.6, y: 27 },
    { r: 2.4, y: 29 },
    { r: 3.0, y: 29.6 },
    { r: 2.7, y: 30 },
  ];
}

export function bowlProfile(): ProfilePoint[] {
  return [
    { r: 0, y: 0 },
    { r: 3.4, y: 0 },
    { r: 3.8, y: 0.8 },
    { r: 5.2, y: 2.6 },
    { r: 7.4, y: 5.4 },
    { r: 9.2, y: 8.2 },
    { r: 9.6, y: 8.8 },
    { r: 9.1, y: 9.2 },
  ];
}

export function washProfile(): ProfilePoint[] {
  // 洗：扁矮、宽口、圈足
  return [
    { r: 0, y: 0 },
    { r: 4.2, y: 0 },
    { r: 4.6, y: 0.7 },
    { r: 6.8, y: 1.2 },
    { r: 8.6, y: 2.4 },
    { r: 9.2, y: 3.4 },
    { r: 9.0, y: 3.9 },
  ];
}
