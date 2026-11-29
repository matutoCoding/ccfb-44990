import { describe, expect, it } from 'vitest';
import { parseObj, latheToMesh, bowlProfile } from './geometry';

describe('轮廓旋转', () => {
  it('生成封闭网格且法线为单位长度', () => {
    const mesh = latheToMesh(bowlProfile(), 48, 9.2);
    expect(mesh.indices.length).toBeGreaterThan(0);
    expect(mesh.positions.length / 3).toBe(mesh.normals.length / 3);
    for (let i = 0; i < mesh.normals.length; i += 3) {
      const len = Math.hypot(mesh.normals[i], mesh.normals[i + 1], mesh.normals[i + 2]);
      expect(len).toBeCloseTo(1, 5);
    }
    // 所有索引在顶点范围内
    expect(Math.max(...mesh.indices)).toBeLessThan(mesh.positions.length / 3);
  });

  it('分段数加倍顶点数近似加倍（ring=segments+1）', () => {
    const a = latheToMesh(bowlProfile(), 32, 9.2);
    const b = latheToMesh(bowlProfile(), 64, 9.2);
    const profileN = bowlProfile().length;
    expect(a.positions.length / 3).toBe(profileN * 33);
    expect(b.positions.length / 3).toBe(profileN * 65);
    // 高细分下趋近两倍
    expect(b.positions.length / a.positions.length).toBeGreaterThan(1.9);
    expect(b.positions.length / a.positions.length).toBeLessThan(2.0);
  });

  it('接缝复制列位置相同、UV 分别为 0 和 1，保证纹理连续', () => {
    const mesh = latheToMesh(bowlProfile(), 48, 9.2);
    const ring = 49;
    const layer = 3;
    const first = layer * ring;
    const last = layer * ring + ring - 1;
    for (let k = 0; k < 3; k++) {
      expect(mesh.positions[first * 3 + k]).toBeCloseTo(mesh.positions[last * 3 + k], 5);
    }
    expect(mesh.uvs[first * 2]).toBe(0);
    expect(mesh.uvs[last * 2]).toBeCloseTo(1, 6);
  });
});

describe('OBJ 解析', () => {
  const cubeObj = `
# cube
v 0 0 0
v 1 0 0
v 1 1 0
v 0 1 0
v 0 0 1
v 1 0 1
v 1 1 1
v 0 1 1
f 1 2 3 4
f 5 6 7 8
f 1 2 6 5
f 2 3 7 6
f 3 4 8 7
f 4 1 5 8
`;

  it('四边形面被三角扇拆分，8 顶点 12 三角形', () => {
    const mesh = parseObj(cubeObj, 10);
    expect(mesh.positions.length / 3).toBe(8);
    expect(mesh.indices.length / 3).toBe(12);
  });

  it('按标称高度缩放且底面落到 y=0', () => {
    const mesh = parseObj(cubeObj, 20);
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      minY = Math.min(minY, mesh.positions[i + 1]);
      maxY = Math.max(maxY, mesh.positions[i + 1]);
    }
    expect(minY).toBeCloseTo(0, 6);
    expect(maxY - minY).toBeCloseTo(20, 6);
  });

  it('支持 v/vt/vn 格式与负索引', () => {
    const obj = `
v 0 0 0
v 1 0 0
v 1 1 0
vt 0 0
vt 1 0
vt 1 1
vn 0 0 1
f 1/1/1 2/2/1 3/3/1
f -2/-2/-1 -1/-1/-1 -3/-3/-1
`;
    const mesh = parseObj(obj, 5);
    expect(mesh.indices.length / 3).toBe(2);
  });

  it('空 OBJ 抛出明确错误', () => {
    expect(() => parseObj('# only comment', 5)).toThrow(/没有可用顶点/);
  });
});
